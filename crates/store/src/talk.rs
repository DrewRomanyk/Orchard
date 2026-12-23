//! What the owner and a project's Lead write to each other. It belongs to the project, so it
//! outlives every run of the Lead.

use std::collections::BTreeSet;

use orchard_core::{Disposition, Trigger, handoff::Blocked, lead::may_start_for_owner};
use sqlx::{Result, SqliteConnection};

use crate::{
    Store,
    commands::{Refusal, Tap, Tapped, Touches},
    leads::{Lead, allow_time, end_overdue, may_act},
    projects::dispatch,
    values::json,
    workers::{Handed, Order, Worker, review},
};

/// How often one run may write to the owner.
const MOST: i64 = 10;

/// What the owner saw of the Lead and of the conversation when they wrote.
#[derive(Clone, Copy, Debug, Default)]
pub struct TalkShown {
    /// Its newest run's, or 0.
    pub generation: i64,
    /// That run was going on. The message then waits for it, and nothing starts now.
    pub working: bool,
    /// They say they looked at what that run did with its own logins.
    pub reviewed: bool,
    /// The last message on screen, or 0. "Yes, do that" is about that one.
    pub newest: i64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TalkState {
    /// For the Lead's next look, or for its next run.
    Waits,
    /// The run that goes on has it.
    WithLead,
    Answered,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TalkView {
    pub seq: i64,
    /// The owner's name, or the account that the Lead ran on.
    pub by: String,
    pub says: String,
    pub at: String,
    /// `None` for what a Lead wrote.
    pub state: Option<TalkState>,
}

/// What came of a Lead's message to the owner.
#[derive(Debug, PartialEq, Eq)]
pub enum Said {
    /// Its number.
    Kept(i64),
    /// The owner wrote nothing that this run has, so there is nothing to answer.
    NotAsked,
    TooMany,
    Fenced,
}

const TALK: &str = "SELECT m.seq, m.written_by, m.says, m.at, CASE
        WHEN m.speaker='lead' THEN NULL
        WHEN m.answer IS NOT NULL THEN 'answered'
        WHEN w.state='active' THEN 'with_lead'
        ELSE 'waits' END
    FROM lead_messages m LEFT JOIN workers w USING(space,phase,generation)";

type Row = (i64, String, String, String, Option<String>);

fn view((seq, by, says, at, state): Row) -> TalkView {
    TalkView {
        seq,
        by,
        says,
        at,
        state: state.map(|state| match &*state {
            "answered" => TalkState::Answered,
            "with_lead" => TalkState::WithLead,
            _ => TalkState::Waits,
        }),
    }
}

impl Store {
    /// The owner writes to the project's Lead, and starts it with the same tap if it is not at
    /// work. `None` means that it is: the message waits until it looks again, and starts its next
    /// run if this one never got it. See [`Store::start_lead`].
    ///
    /// Without `says` the tap only starts the Lead for the messages that have no answer yet.
    pub async fn write_to_lead(
        &self,
        tap: Tap<'_>,
        project: &str,
        says: Option<&str>,
        shown: TalkShown,
        base: &str,
        order: Order<'_>,
    ) -> Result<Tapped<Option<Handed>>> {
        let says = says.map(str::trim).filter(|says| !says.is_empty());
        let what = json(&(
            ("write-to-lead", project, says, order.account),
            (
                shown.generation,
                shown.working,
                shown.reviewed,
                shown.newest,
            ),
        ));
        let space = tap.space;
        let mut tx = self.write().await?;
        if let Some(earlier) = tap.earlier(&mut tx, &what, Touches::NoWork).await? {
            return Ok(earlier.into());
        }
        let known: bool =
            sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM projects WHERE space=? AND id=?)")
                .bind(space)
                .bind(project)
                .fetch_one(&mut *tx)
                .await?;
        if !known {
            return Ok(Refusal::Missing.into());
        }
        let Some(mut lead) = Lead::read(&mut tx, space, project).await? else {
            return Ok(Refusal::NoLead.into());
        };
        if end_overdue(&mut tx, space, Some(&lead.phase)).await?.fenced {
            tx.commit().await?;
            return Ok(Refusal::Outdated.into());
        }
        let (newest, unanswered): (i64, bool) = sqlx::query_as(
            "SELECT coalesce(max(seq),0), coalesce(max(speaker='owner' AND answer IS NULL),0)
            FROM lead_messages WHERE space=? AND project=?",
        )
        .bind(space)
        .bind(project)
        .fetch_one(&mut *tx)
        .await?;
        let generation = lead.worker.as_ref().map_or(0, |last| last.generation);
        let working = lead.last == orchard_core::lead::LastRun::Working;
        let now = (generation, working, newest);
        if now != (shown.generation, shown.working, shown.newest) || lead.account != order.account {
            return Ok(Refusal::Outdated.into());
        }
        if says.is_none() && (working || !unanswered) {
            return Ok(Refusal::NoteNeeded.into());
        }
        let owner = Trigger::OwnerRequest;
        let answer = dispatch(&mut tx, space, &lead.account, order.policy, owner).await?;
        let answer = answer.unwrap_or(Disposition::Block);
        if working && answer != Disposition::EligibleForDispatch {
            return Ok(Refusal::Handoff(Blocked::Denied).into());
        }
        if let Some(says) = says {
            sqlx::query(
                "INSERT INTO lead_messages(space,project,speaker,written_by,account,says,phase)
                VALUES (?,?,'owner',?,?,?,?)",
            )
            .bind(space)
            .bind(project)
            .bind(tap.owner)
            .bind(&lead.account)
            .bind(says)
            .bind(&lead.phase)
            .execute(&mut *tx)
            .await?;
        }
        let mut handed = None;
        if !working {
            if let Some(old) = lead.worker.as_ref().filter(|_| shown.reviewed) {
                review(&mut tx, old, tap.owner).await?;
                let again = Lead::read(&mut tx, space, project).await?;
                lead = again.expect("found above");
            }
            if let Err(why) = may_start_for_owner(answer, lead.last, lead.settled) {
                return Ok(Refusal::Handoff(why).into());
            }
            let start = lead.start(&mut tx, base, order.policy, order.reach, false);
            handed = Some(start.await?);
        }
        tap.record(&mut tx, &what, project, Some(project)).await?;
        tx.commit().await?;
        Ok(Tapped::Done(handed))
    }

    /// The Lead answers the owner. That settles every message of the owner that this run has. It
    /// is a word and nothing more: it approves, answers and starts nothing. The same call again
    /// writes nothing new.
    pub async fn reply_to_owner(&self, lead: &Worker, call: &str, says: &str) -> Result<Said> {
        let Worker {
            space,
            phase,
            generation,
        } = lead;
        let mut tx = self.write().await?;
        if !may_act(&mut tx, lead).await? {
            tx.commit().await?;
            return Ok(Said::Fenced);
        }
        let before: Option<i64> = sqlx::query_scalar(
            "SELECT seq FROM lead_messages WHERE space=? AND phase=? AND generation=? AND call=?",
        )
        .bind(space)
        .bind(phase)
        .bind(generation)
        .bind(call)
        .fetch_optional(&mut *tx)
        .await?;
        if let Some(before) = before {
            return Ok(Said::Kept(before));
        }
        let (asked, wrote): (bool, i64) = sqlx::query_as(
            "SELECT coalesce(max(speaker='owner'),0), coalesce(sum(speaker='lead'),0)
            FROM lead_messages WHERE space=? AND phase=? AND generation=?",
        )
        .bind(space)
        .bind(phase)
        .bind(generation)
        .fetch_one(&mut *tx)
        .await?;
        if !asked {
            return Ok(Said::NotAsked);
        }
        if wrote >= MOST {
            return Ok(Said::TooMany);
        }
        let seq: i64 = sqlx::query_scalar(
            "INSERT INTO lead_messages
                (space,project,speaker,written_by,account,says,phase,generation,call)
            SELECT r.space, p.project, 'lead', r.account, r.account, ?, r.phase, r.generation, ?
            FROM runs r JOIN phases p ON p.space=r.space AND p.id=r.phase
            WHERE r.space=? AND r.phase=? AND r.generation=? RETURNING seq",
        )
        .bind(says.trim())
        .bind(call)
        .bind(space)
        .bind(phase)
        .bind(generation)
        .fetch_one(&mut *tx)
        .await?;
        sqlx::query(
            "UPDATE lead_messages SET answer=? WHERE space=? AND phase=? AND generation=?
            AND speaker='owner' AND answer IS NULL",
        )
        .bind(seq)
        .bind(space)
        .bind(phase)
        .bind(generation)
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(Said::Kept(seq))
    }

    /// What a Lead reads: the last `limit` messages and every one without an answer, oldest first,
    /// and how many it does not get. From now on this run has them. `None` means it was fenced.
    pub async fn talk_for_lead(
        &self,
        lead: &Worker,
        limit: i64,
    ) -> Result<Option<(Vec<TalkView>, i64)>> {
        let mut tx = self.write().await?;
        if !may_act(&mut tx, lead).await? {
            tx.commit().await?;
            return Ok(None);
        }
        gets_talk(&mut tx, lead).await?;
        allow_time(&mut tx, lead).await?;
        let all: i64 =
            sqlx::query_scalar("SELECT count(*) FROM lead_messages WHERE space=? AND phase=?")
                .bind(&lead.space)
                .bind(&lead.phase)
                .fetch_one(&mut *tx)
                .await?;
        let rows: Vec<Row> = sqlx::query_as(&format!(
            "{TALK} WHERE m.space=?1 AND m.phase=?2 AND ((m.speaker='owner' AND m.answer IS NULL)
                OR m.seq IN (SELECT seq FROM lead_messages WHERE space=?1 AND phase=?2
                    ORDER BY seq DESC LIMIT ?3))
            ORDER BY m.seq"
        ))
        .bind(&lead.space)
        .bind(&lead.phase)
        .bind(limit.max(0))
        .fetch_all(&mut *tx)
        .await?;
        tx.commit().await?;
        let left_out = all - rows.len() as i64;
        Ok(Some((rows.into_iter().map(view).collect(), left_out)))
    }

    /// Whether a message of the owner waits for the Lead's next run on this account.
    pub async fn is_lead_written_to(
        &self,
        space: &str,
        project: &str,
        account: &str,
    ) -> Result<bool> {
        is_written_to(&self.0, space, project, account).await
    }

    /// The projects in which a message of the owner has no answer yet.
    pub async fn unanswered(&self, space: &str) -> Result<BTreeSet<String>> {
        let projects: Vec<String> = sqlx::query_scalar(
            "SELECT DISTINCT project FROM lead_messages
            WHERE space=? AND speaker='owner' AND answer IS NULL",
        )
        .bind(space)
        .fetch_all(&self.0)
        .await?;
        Ok(projects.into_iter().collect())
    }

    /// The last `limit` messages of a project before one of them, or of all, oldest first.
    pub async fn talk_before(
        &self,
        space: &str,
        project: &str,
        before: Option<i64>,
        limit: i64,
    ) -> Result<Vec<TalkView>> {
        let mut rows: Vec<Row> = sqlx::query_as(&format!(
            "{TALK} WHERE m.space=? AND m.project=? AND m.seq<? ORDER BY m.seq DESC LIMIT ?"
        ))
        .bind(space)
        .bind(project)
        .bind(before.unwrap_or(i64::MAX))
        .bind(limit.max(0))
        .fetch_all(&self.0)
        .await?;
        rows.reverse();
        Ok(rows.into_iter().map(view).collect())
    }

    /// The first `limit` messages of a project after one of them, oldest first.
    pub async fn talk_after(
        &self,
        space: &str,
        project: &str,
        after: i64,
        limit: i64,
    ) -> Result<Vec<TalkView>> {
        let rows: Vec<Row> = sqlx::query_as(&format!(
            "{TALK} WHERE m.space=? AND m.project=? AND m.seq>? ORDER BY m.seq LIMIT ?"
        ))
        .bind(space)
        .bind(project)
        .bind(after)
        .bind(limit.max(0))
        .fetch_all(&self.0)
        .await?;
        Ok(rows.into_iter().map(view).collect())
    }
}

pub(crate) async fn is_written_to<'a>(
    data: impl sqlx::SqliteExecutor<'a>,
    space: &str,
    project: &str,
    account: &str,
) -> Result<bool> {
    sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM lead_messages WHERE space=? AND project=?
        AND speaker='owner' AND generation IS NULL AND account=?)",
    )
    .bind(space)
    .bind(project)
    .bind(account)
    .fetch_one(data)
    .await
}

/// From now on this run has every message of the owner that nobody answered.
pub(crate) async fn gets_talk(tx: &mut SqliteConnection, lead: &Worker) -> Result<()> {
    sqlx::query(
        "UPDATE lead_messages SET generation=?1 WHERE space=?2 AND phase=?3 AND speaker='owner'
        AND answer IS NULL AND generation IS NOT ?1",
    )
    .bind(lead.generation)
    .bind(&lead.space)
    .bind(&lead.phase)
    .execute(tx)
    .await?;
    Ok(())
}

/// This run has a message of the owner and wrote nothing back.
pub(crate) async fn owes_answer(tx: &mut SqliteConnection, lead: &Worker) -> Result<bool> {
    sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM lead_messages WHERE space=? AND phase=? AND generation=?
        AND speaker='owner' AND answer IS NULL)",
    )
    .bind(&lead.space)
    .bind(&lead.phase)
    .bind(lead.generation)
    .fetch_one(tx)
    .await
}
