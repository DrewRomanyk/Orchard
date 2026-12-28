//! The lines across the conversation of a project with its Leads: where the owner let the Lead begin
//! anew, and where they chose another one.

use orchard_core::lead::LastRun;
use serde::{Deserialize, Serialize};
use sqlx::{Result, SqliteConnection};

use crate::{
    Store,
    commands::{Refusal, Tap, Tapped, Touches},
    leads::{Lead, end_overdue},
    runs::stop_by_owner,
    talk::TalkShown,
    values::json,
    workers::Worker,
};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MarkKind {
    /// No later run gets what stands above, except what still has no answer.
    Refreshed,
    Changed,
}

/// Whom the owner chose as the Lead.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct MarkedLead {
    pub account: String,
    pub model: Option<String>,
    pub effort: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Mark {
    pub number: i64,
    pub at: String,
    pub what: MarkKind,
    /// Only for a change. `None` in it if the project had no Lead, or has none now.
    pub was: Option<MarkedLead>,
    pub now: Option<MarkedLead>,
    /// The run that this stopped.
    pub ended: Option<i64>,
}

impl Store {
    /// The Lead begins anew: its next run gets nothing of the conversation so far but what has no
    /// answer. Nothing starts. If the Lead is at work, the owner agreed to stop it, and the Host must
    /// stop the worker this returns.
    pub async fn refresh_lead(
        &self,
        tap: Tap<'_>,
        project: &str,
        shown: TalkShown,
    ) -> Result<Tapped<Option<Worker>>> {
        let space = tap.space;
        let what = json(&(
            ("refresh-lead", project),
            (shown.generation, shown.working, shown.newest, shown.mark),
        ));
        let mut tx = self.write().await?;
        if let Some(earlier) = tap
            .earlier(&mut tx, &what, Touches::Project(project))
            .await?
        {
            return Ok(earlier.into());
        }
        let Some(lead) = Lead::read(&mut tx, space, project).await? else {
            return Ok(Refusal::NoLead.into());
        };
        if end_overdue(&mut tx, space, Some(&lead.phase)).await?.fenced {
            tx.commit().await?;
            return Ok(Refusal::Outdated.into());
        }
        let last: i64 = sqlx::query_scalar(
            "SELECT coalesce(max(seq),0) FROM lead_messages WHERE space=? AND project=?",
        )
        .bind(space)
        .bind(project)
        .fetch_one(&mut *tx)
        .await?;
        let now = TalkShown {
            generation: lead.worker.as_ref().map_or(0, |last| last.generation),
            working: lead.last == LastRun::Working,
            newest: last,
            mark: below(&mut tx, last).await?,
        };
        // Without a message since the last time there is nothing to leave behind.
        let began = began_after(&mut tx, space, &lead.phase).await?;
        if now != shown || last == began && !now.working || last == 0 {
            return Ok(Refusal::Outdated.into());
        }
        let stopped = lead.worker.filter(|_| now.working);
        if let Some(worker) = &stopped {
            stop_by_owner(&mut tx, worker).await?;
        }
        sqlx::query(
            "INSERT INTO lead_marks(space,project,after,what,ended) VALUES (?,?,?,'refreshed',?)",
        )
        .bind(space)
        .bind(project)
        .bind(last)
        .bind(stopped.as_ref().map(|worker| worker.generation))
        .execute(&mut *tx)
        .await?;
        tap.record(&mut tx, &what, project, Some(project)).await?;
        tx.commit().await?;
        Ok(Tapped::Done(stopped))
    }
}

/// The newest one below this message, or 0. A new one always stands below the last message, so with
/// the number of that one it tells whether the owner saw all of them.
pub(crate) async fn below(tx: &mut SqliteConnection, message: i64) -> Result<i64> {
    sqlx::query_scalar("SELECT coalesce(max(number),0) FROM lead_marks WHERE after=?")
        .bind(message)
        .fetch_one(tx)
        .await
}

/// The last message that a Lead gets only if it has no answer, or 0.
pub(crate) async fn began_after(
    tx: &mut SqliteConnection,
    space: &str,
    phase: &str,
) -> Result<i64> {
    sqlx::query_scalar(
        "SELECT coalesce(max(k.after),0) FROM lead_marks k
        JOIN phases p ON p.space=k.space AND p.project=k.project
        WHERE k.space=? AND p.id=? AND k.what='refreshed'",
    )
    .bind(space)
    .bind(phase)
    .fetch_one(tx)
    .await
}

/// The owner chose another Lead, or none. Several choices without a word in between are one, and
/// leave nothing if the last one is what was there before. Nothing to divide is no line either.
pub(crate) async fn changed(
    tx: &mut SqliteConnection,
    space: &str,
    project: &str,
    was: Option<MarkedLead>,
    now: Option<MarkedLead>,
    ended: Option<i64>,
) -> Result<()> {
    if was == now {
        return Ok(());
    }
    let last: Option<i64> =
        sqlx::query_scalar("SELECT max(seq) FROM lead_messages WHERE space=? AND project=?")
            .bind(space)
            .bind(project)
            .fetch_one(&mut *tx)
            .await?;
    let Some(last) = last else {
        return Ok(());
    };
    let first: Option<(Option<String>, Option<i64>)> = sqlx::query_as(
        "DELETE FROM lead_marks WHERE after=?1 AND what='changed'
        AND number=(SELECT max(number) FROM lead_marks WHERE space=?2 AND project=?3)
        RETURNING was, ended",
    )
    .bind(last)
    .bind(space)
    .bind(project)
    .fetch_optional(&mut *tx)
    .await?;
    let now = now.map(|now| json(&now));
    let (was, ended) = match first {
        Some((first, before)) => (first, ended.or(before)),
        None => (was.map(|was| json(&was)), ended),
    };
    if was == now && ended.is_none() {
        // Its number is gone with it, so whoever still has it on screen is told.
        return Ok(());
    }
    sqlx::query(
        "INSERT INTO lead_marks(space,project,after,what,was,now,ended)
        VALUES (?,?,?,'changed',?,?,?)",
    )
    .bind(space)
    .bind(project)
    .bind(last)
    .bind(was)
    .bind(now)
    .bind(ended)
    .execute(tx)
    .await?;
    Ok(())
}
