//! The conversations that agents had with their models, as far as a tool keeps them, and which run
//! goes on in which one. What was said lies with the tool or in Orchard's private folder, never here.

use std::collections::BTreeSet;

use orchard_core::same_agent::{self, Agent, Facts, Why};
use sqlx::{Result, Row, SqliteConnection, sqlite::SqliteRow};

use crate::{
    Store,
    values::from_json,
    workers::{Worker, is_active},
};

/// A long text of one line counts only as far as an agent can have got it.
const MOST_OF_ONE: i64 = 40_000;

/// Begins with one run. Later runs of the same phase go on in it, and in a workflow with phases of several
/// steps also those of the other steps that the same agent does. What the store calls a phase is a step
/// there.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Conversation {
    pub space: String,
    pub phase: String,
    /// The run with which it began.
    pub began: i64,
    pub account: String,
    /// The tool's own ID for it. `None` as long as the tool did not say it.
    pub session: Option<String>,
    /// The model that its tool asks for, if the tool said it.
    pub model: Option<String>,
    /// Its agent got its whole assignment there, and its tool did not say that it left out any of it since.
    pub has_brief: bool,
}

/// What is true of the run that begins now.
#[derive(Clone, Copy, Debug, Default)]
pub struct Now<'a> {
    /// Its tool can go on with a conversation, and keeps this one.
    pub keeps: bool,
    /// Whoever is signed in there, in a form that tells nobody who that is.
    pub person: Option<&'a str>,
    /// The model that the last conversation had, if the tool knows more than [`Conversation::model`].
    pub had: Option<&'a str>,
}

/// What an agent has in its conversation from the runs before.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Known {
    /// Everything about the step of this run. Otherwise it is new to the agent.
    pub this_step: bool,
    /// It worked on this step already, whether or not all about it surely arrived.
    pub began_step: bool,
    /// By name.
    pub skills: BTreeSet<String>,
    /// By phase and generation. Whatever these handed in, the agent said itself.
    pub runs: BTreeSet<(String, i64)>,
}

/// Which conversation a run has. `conversation` is `None` if nothing of it is kept.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct WhoGoesOn {
    pub agent: Agent,
    pub conversation: Option<Conversation>,
}

/// The conversation of a run, as the step and the run with which it began.
const ITS: &str = "(SELECT coalesce(conversation_in,phase), conversation FROM runs
    WHERE space=?1 AND phase=?2 AND generation=?3)";

/// The run before this one that got as far as having an agent, of all whose agent this one could be. One
/// that never did changed nothing. Runs of several steps are in the order of their start. It stands alone,
/// so that whoever only wants to know this does not measure the conversation of each.
const LAST_RUN: &str = "(SELECT max(l.rowid) FROM runs l WHERE l.space=?1
    AND l.phase IN (SELECT step FROM one_agent WHERE space=?1 AND phase=?2)
    AND (l.phase<>?2 OR l.generation<?3) AND l.conversation IS NOT NULL)";

/// Nothing is left of the run `r` of `w`, and what it did not save was put aside.
const IS_OVER: &str = "w.stopped=1 AND (r.aside_files IS NOT NULL OR r.process_group IS NULL)";

/// How long the conversation of the run `r` is. It reads all that was said, so only a start asks.
const LENGTH: &str =
    "(SELECT coalesce(sum(min(length(l.text),?4)+min(length(coalesce(l.whole,l.step,'')),?4)),0)
    FROM log_lines l JOIN runs o USING(space,phase,generation)
    WHERE o.space=r.space AND o.conversation=r.conversation
    AND o.phase IN (SELECT step FROM one_agent WHERE space=?1 AND phase=?2)
    AND coalesce(o.conversation_in,o.phase)=coalesce(r.conversation_in,r.phase))";

/// The model that the agent of the run `r` keeps, for whoever reads it: the one that its tool asked for, also
/// if another one stepped in. If only answers name any, that is certain only while they name the same one.
const MODEL: &str = "coalesce(c.model,
    (SELECT m.model FROM run_models m WHERE m.space=r.space AND m.phase=r.phase
        AND m.generation=r.generation AND m.answered=0 ORDER BY m.rowid LIMIT 1),
    (SELECT iif(count(DISTINCT m.model)=1,max(m.model),NULL) FROM run_models m WHERE m.space=r.space
        AND m.phase=r.phase AND m.generation=r.generation))";

async fn last(
    tx: &mut SqliteConnection,
    worker: &Worker,
    length: &str,
) -> Result<Option<SqliteRow>> {
    let last = format!(
        "SELECT r.*, coalesce(r.conversation_in,r.phase) AS talk_phase,
        c.person, c.state='kept' AND c.brief<>'none' AND c.session IS NOT NULL AS is_kept,
        c.session, r.phase=?2 AND p.redo_after>=r.generation AS begins_anew,
        w.state='active' AND c.state='kept' AS still_talks,
        EXISTS (SELECT 1 FROM runs o JOIN phases q ON q.space=o.space AND q.id=o.phase
            WHERE o.space=r.space AND o.conversation=r.conversation
            AND coalesce(o.conversation_in,o.phase)=coalesce(r.conversation_in,r.phase)
            AND o.phase IN (SELECT step FROM one_agent WHERE space=?1 AND phase=?2)
            AND q.redo_after>=o.generation) AS has_undone,
        {IS_OVER} AS is_over,
        r.ending='failed' AND (r.conversation_in IS NOT NULL OR r.conversation<>r.generation)
            AND coalesce(r.reason,'') NOT IN ('limit','signed_out','connection')
            AND NOT EXISTS (SELECT 1 FROM reached e WHERE e.space=r.space AND e.phase=r.phase
                AND e.generation=r.generation) AS was_stuck,
        c.model AS had, {MODEL} AS keeps_model,
        coalesce(c.brief='arrived',0) OR EXISTS (SELECT 1 FROM runs o WHERE o.space=r.space
            AND o.conversation=r.conversation AND o.conversation_in=coalesce(r.conversation_in,r.phase)
            AND o.read_step=1) AS has_brief,
        {length} AS length
    FROM runs r JOIN workers w USING(space,phase,generation)
    JOIN phases p ON p.space=r.space AND p.id=r.phase
    LEFT JOIN conversations c ON c.space=r.space AND c.phase=coalesce(r.conversation_in,r.phase)
        AND c.began=r.conversation
    WHERE r.rowid={LAST_RUN}"
    );
    let last = sqlx::query(&last)
        .bind(&worker.space)
        .bind(&worker.phase)
        .bind(worker.generation)
        .bind(MOST_OF_ONE);
    last.fetch_optional(tx).await
}

fn conversation(row: &SqliteRow, model: &str) -> Result<Conversation> {
    Ok(Conversation {
        space: row.try_get("space")?,
        phase: row.try_get("talk_phase")?,
        began: row.try_get("conversation")?,
        account: row.try_get("account")?,
        session: row.try_get("session")?,
        model: row.try_get(model)?,
        has_brief: row.try_get("has_brief")?,
    })
}

impl Store {
    /// The conversation that this run could go on with, for whoever wants to ask its tool about it.
    /// [`Store::decide_agent`] says whether it does.
    pub async fn last_conversation(&self, worker: &Worker) -> Result<Option<Conversation>> {
        let mut tx = self.0.begin().await?;
        let begins_anew: bool = sqlx::query_scalar(
            "SELECT EXISTS (SELECT 1 FROM phases WHERE space=?1 AND id=?2 AND task IS NULL)
            AND NOT EXISTS (SELECT 1 FROM interrupts WHERE space=?1 AND phase=?2 AND started=?3)",
        )
        .bind(&worker.space)
        .bind(&worker.phase)
        .bind(worker.generation)
        .fetch_one(&mut *tx)
        .await?;
        if begins_anew {
            return Ok(None);
        }
        let row = last(&mut tx, worker, LENGTH).await?;
        let kept = |row: &SqliteRow| row.try_get::<Option<bool>, _>("is_kept");
        match row {
            Some(row) if kept(&row)? == Some(true) => conversation(&row, "had").map(Some),
            _ => Ok(None),
        }
    }

    /// Says once for a run of a task whether the same agent goes on, right before its agent starts. From
    /// then on the conversation is this run's, and no other one gets it before this one is over: whoever
    /// comes next asks whether the end of this one is proven, also in a later step.
    ///
    /// `None` if the run is over already or this was decided before. Also if it `is_to_end`, or closing
    /// Orchard would take the conversation from a step that only waited. That is asked last, because
    /// everything before can take a while, also the place in the line of those who write.
    ///
    /// If the owner interrupted this agent and it cannot go on, nothing is written down: a new one would be
    /// somebody whom they did not mean, so this run has to end.
    pub async fn decide_agent(
        &self,
        worker: &Worker,
        now: Now<'_>,
        is_to_end: impl Fn() -> bool + Send,
    ) -> Result<Option<WhoGoesOn>> {
        let mut tx = self.write().await?;
        if is_to_end() {
            return Ok(None);
        }
        let own = sqlx::query(
            "SELECT r.*, EXISTS(SELECT 1 FROM beforehand_phases b WHERE b.space=r.space
                AND b.phase=r.phase AND b.keep_model=r.generation) OR
                (r.asked_model IS NOT NULL AND EXISTS (SELECT 1 FROM workers w WHERE w.space=r.space
                 AND w.phase=r.phase AND w.generation=r.generation AND w.automatic=0)) AS keep_model, p.task IS NULL AS stands_alone, EXISTS (SELECT 1 FROM interrupts i
                WHERE i.space=r.space AND i.phase=r.phase AND i.started=r.generation) AS interrupts
            FROM runs r JOIN phases p ON p.space=r.space AND p.id=r.phase
            WHERE r.space=? AND r.phase=? AND r.generation=?",
        )
        .bind(&worker.space)
        .bind(&worker.phase)
        .bind(worker.generation)
        .fetch_optional(&mut *tx)
        .await?;
        let undecided = |row: &SqliteRow| row.try_get::<Option<i64>, _>("conversation");
        let Some(own) = own.filter(|own| matches!(undecided(own), Ok(None))) else {
            return Ok(None);
        };
        if !is_active(&mut tx, worker).await? {
            return Ok(None);
        }
        let interrupts: bool = own.try_get("interrupts")?;
        // Each run of a Lead or in a thread begins anew, unless the owner interrupted the one before.
        let before = match own.try_get("stands_alone")? && !interrupts {
            true => None,
            false => last(&mut tx, worker, LENGTH).await?,
        };
        let agent = match &before {
            None if own.try_get("stands_alone")? => Agent::First,
            Some(last) => same_agent::next_with_model(
                Some(Facts {
                    begins_anew: last.try_get("begins_anew")?,
                    has_undone: last.try_get("has_undone")?,
                    same_design: is_same::<i64>(last, &own, "publication")?,
                    same_account: is_same::<String>(last, &own, "account")?,
                    people: (last.try_get("person")?, now.person),
                    chosen: (last.try_get("asked_model")?, own.try_get("asked_model")?),
                    had: match now.had {
                        Some(had) => Some(had),
                        None => last.try_get("had")?,
                    },
                    tool_can: now.keeps,
                    is_kept: last.try_get::<Option<bool>, _>("is_kept")? == Some(true),
                    is_over: last.try_get("is_over")?,
                    was_stuck: last.try_get::<Option<bool>, _>("was_stuck")? == Some(true),
                    length: last.try_get("length")?,
                }),
                own.try_get("keep_model")?,
            ),
            None if worker.generation == 1 => Agent::First,
            // From before Orchard kept any. No step before it has an agent either then.
            None => Agent::New(Why::NotKept),
        };
        if interrupts && agent != Agent::Same {
            // The owner's tap was for the same agent and for no other one.
            return Ok(Some(WhoGoesOn {
                agent,
                conversation: None,
            }));
        }
        let decided = match (agent, &before) {
            (Agent::Same, Some(last)) => {
                let mut goes_on = conversation(last, "had")?;
                goes_on.model = now.had.map(Into::into).or(goes_on.model);
                has(&mut tx, worker, (&goes_on.phase, goes_on.began), None).await?;
                WhoGoesOn {
                    agent,
                    conversation: Some(goes_on),
                }
            }
            _ => begin(&mut tx, worker, agent, now).await?,
        };
        tx.commit().await?;
        Ok(Some(decided))
    }

    /// The tool could not go on, and it is certain that its agent did nothing and that nothing of it is
    /// left. So a new one starts in the same run, by the same right. That happens once, because the
    /// run then has a conversation of its own. `None` if anything of this is not so, or if it `is_to_end`.
    /// That is asked once it is its turn to write, because the line can be long. Never for one that goes on
    /// because the owner interrupted it.
    pub async fn begin_anew(
        &self,
        worker: &Worker,
        why: Why,
        now: Now<'_>,
        is_to_end: impl Fn() -> bool + Send,
    ) -> Result<Option<WhoGoesOn>> {
        let mut tx = self.write().await?;
        if is_to_end() {
            return Ok(None);
        }
        let may: bool = sqlx::query_scalar(
            "SELECT EXISTS (SELECT 1 FROM runs r JOIN workers w USING(space,phase,generation)
                WHERE r.space=?1 AND r.phase=?2 AND r.generation=?3 AND w.state='active'
                AND (r.conversation_in IS NOT NULL OR r.conversation BETWEEN 1 AND r.generation-1)
                AND NOT EXISTS (SELECT 1 FROM reached e WHERE e.space=?1 AND e.phase=?2
                    AND e.generation=?3)
                AND NOT EXISTS (SELECT 1 FROM left_running l WHERE l.space=?1 AND l.phase=?2
                    AND l.generation=?3)
                AND NOT EXISTS (SELECT 1 FROM interrupts i WHERE i.space=?1 AND i.phase=?2
                    AND i.started=?3))",
        )
        .bind(&worker.space)
        .bind(&worker.phase)
        .bind(worker.generation)
        .fetch_one(&mut *tx)
        .await?;
        if !may {
            return Ok(None);
        }
        // The next process gets its place.
        sqlx::query(
            "UPDATE runs SET process_group=NULL, process_started=NULL
            WHERE space=? AND phase=? AND generation=?",
        )
        .bind(&worker.space)
        .bind(&worker.phase)
        .bind(worker.generation)
        .execute(&mut *tx)
        .await?;
        let decided = begin(&mut tx, worker, Agent::New(why), now).await?;
        tx.commit().await?;
        Ok(Some(decided))
    }

    /// Whoever was signed in when this conversation began may be another one by now. So nobody goes on
    /// with it later.
    pub async fn person_is_unknown(&self, worker: &Worker) -> Result<()> {
        let forget =
            format!("UPDATE conversations SET person=NULL WHERE space=?1 AND (phase,began)={ITS}");
        let forget = sqlx::query(&forget).bind(&worker.space).bind(&worker.phase);
        self.change(forget.bind(worker.generation)).await?;
        Ok(())
    }

    /// The tool said how it calls the conversation of this run. The first name holds.
    pub async fn name_conversation(&self, worker: &Worker, session: &str) -> Result<()> {
        let name = format!(
            "UPDATE conversations SET session=?4 WHERE space=?1 AND session IS NULL AND (phase,began)={ITS}"
        );
        let name = sqlx::query(&name).bind(&worker.space).bind(&worker.phase);
        self.change(name.bind(worker.generation).bind(session))
            .await?;
        Ok(())
    }

    /// The tool said which model it asks for in the conversation of this run. The first one holds,
    /// because another one gets another conversation.
    pub async fn conversation_asks_for(&self, worker: &Worker, model: &str) -> Result<()> {
        let name = format!(
            "UPDATE conversations SET model=?4 WHERE space=?1 AND model IS NULL AND (phase,began)={ITS}"
        );
        let name = sqlx::query(&name).bind(&worker.space).bind(&worker.phase);
        self.change(name.bind(worker.generation).bind(model))
            .await?;
        Ok(())
    }

    /// The agent asked for every part of its assignment in this conversation. Whoever never did has nothing to
    /// go on with. Whether the last part arrived is not known yet.
    pub async fn read_its_brief(&self, worker: &Worker) -> Result<()> {
        let given = format!(
            "UPDATE conversations SET brief='given' WHERE space=?1 AND brief='none' AND (phase,began)={ITS}"
        );
        let given = sqlx::query(&given).bind(&worker.space).bind(&worker.phase);
        self.change(given.bind(worker.generation)).await?;
        Ok(())
    }

    /// Everything about the step of this run came into this conversation, so a later run can leave out what its
    /// agent knows. Codex does not say if it shortened the conversation since. Then its agent has to ask
    /// again.
    pub async fn brief_arrived(&self, worker: &Worker) -> Result<()> {
        let mut tx = self.write().await?;
        let step = "UPDATE runs SET read_step=1 WHERE space=? AND phase=? AND generation=?
            AND conversation_in IS NOT NULL";
        let step = sqlx::query(step).bind(&worker.space).bind(&worker.phase);
        let other = step.bind(worker.generation).execute(&mut *tx).await?;
        if other.rows_affected() == 0 {
            let all = format!(
                "UPDATE conversations SET brief='arrived' WHERE space=?1 AND brief='given' AND (phase,began)={ITS}"
            );
            let all = sqlx::query(&all).bind(&worker.space).bind(&worker.phase);
            all.bind(worker.generation).execute(&mut *tx).await?;
        }
        tx.commit().await
    }

    /// The tool replaced a part of the conversation with a summary. Nobody knows of which step that was.
    /// Whoever only fears it for a run whose end is proven by now is too late, because its Host heard
    /// everything.
    pub async fn brief_may_be_gone(&self, worker: &Worker) -> Result<()> {
        let mut tx = self.write().await?;
        let can_still_talk: bool = sqlx::query_scalar(
            "SELECT EXISTS (SELECT 1 FROM workers
                WHERE space=? AND phase=? AND generation=? AND stopped=0)",
        )
        .bind(&worker.space)
        .bind(&worker.phase)
        .bind(worker.generation)
        .fetch_one(&mut *tx)
        .await?;
        if !can_still_talk {
            return Ok(());
        }
        for gone in [
            format!(
                "UPDATE runs SET read_step=0 WHERE space=?1 AND read_step=1
                AND (conversation_in,conversation)={ITS}"
            ),
            format!(
                "UPDATE conversations SET brief='given' WHERE space=?1 AND brief='arrived'
                AND (phase,began)={ITS}"
            ),
        ] {
            let gone = sqlx::query(&gone).bind(&worker.space).bind(&worker.phase);
            gone.bind(worker.generation).execute(&mut *tx).await?;
        }
        tx.commit().await
    }

    /// What the agent of this run has in its conversation from the runs before. `None` if it begins with
    /// this run.
    pub async fn known(&self, worker: &Worker) -> Result<Option<Known>> {
        let mut tx = self.0.begin().await?;
        let runs: Vec<(String, i64, bool, String, bool)> = sqlx::query_as(
            "SELECT r.phase, r.generation,
                r.read_step=1 OR r.conversation_in IS NULL AND c.brief='arrived', p.skills,
                EXISTS (SELECT 1 FROM reached e WHERE e.space=r.space AND e.phase=r.phase
                    AND e.generation=r.generation)
            FROM runs n JOIN runs r ON r.space=n.space AND r.conversation=n.conversation
                AND coalesce(r.conversation_in,r.phase)=coalesce(n.conversation_in,n.phase)
                AND r.phase IN (SELECT step FROM one_agent WHERE space=?1 AND phase=?2)
                AND (r.phase<>n.phase OR r.generation<n.generation)
            JOIN phases p ON p.space=r.space AND p.id=r.phase
            JOIN conversations c ON c.space=r.space AND c.began=r.conversation
                AND c.phase=coalesce(r.conversation_in,r.phase)
            WHERE n.space=?1 AND n.phase=?2 AND n.generation=?3 AND n.conversation>0",
        )
        .bind(&worker.space)
        .bind(&worker.phase)
        .bind(worker.generation)
        .fetch_all(&mut *tx)
        .await?;
        if runs.is_empty() {
            return Ok(None);
        }
        let mut known = Known::default();
        for (phase, generation, read, skills, reached) in runs {
            known.began_step |= reached && phase == worker.phase;
            if read {
                known.this_step |= phase == worker.phase;
                known.skills.extend(from_json::<Vec<String>>(&skills)?);
            }
            known.runs.insert((phase, generation));
        }
        Ok(Some(known))
    }

    /// Whether nothing is left of the run whose agent this one could be. True if there is none.
    pub async fn last_is_over(&self, worker: &Worker) -> Result<bool> {
        let is_over = format!(
            "SELECT {IS_OVER} FROM runs r JOIN workers w USING(space,phase,generation)
            WHERE r.rowid={LAST_RUN}"
        );
        let is_over = sqlx::query_scalar(&is_over).bind(&worker.space);
        let is_over = is_over.bind(&worker.phase).bind(worker.generation);
        Ok(is_over.fetch_optional(&self.0).await?.unwrap_or(true))
    }

    /// The conversations that no run can go on with any more. From here on none does. Remove what is kept
    /// of each and then call [`Store::conversation_gone`]. Until then it is listed again.
    pub async fn finished_conversations(&self, space: &str) -> Result<Vec<Conversation>> {
        const OVER: &str = "FROM conversations c JOIN phases p ON p.space=c.space AND p.id=c.phase
            WHERE c.space=?1 AND c.state='kept'
            AND NOT EXISTS (SELECT 1 FROM runs r JOIN workers w USING(space,phase,generation)
                WHERE r.space=c.space AND r.conversation=c.began
                AND r.phase IN (SELECT step FROM one_agent WHERE space=c.space AND phase=c.phase)
                AND coalesce(r.conversation_in,r.phase)=c.phase AND w.stopped=0)
            AND NOT EXISTS (SELECT 1 FROM interrupts i JOIN runs r USING(space,phase,generation)
                LEFT JOIN workers n ON n.space=i.space AND n.phase=i.phase AND n.generation=i.started
                WHERE i.space=c.space AND r.conversation=c.began AND i.ended IS NULL
                AND r.phase IN (SELECT step FROM one_agent WHERE space=c.space AND phase=c.phase)
                AND coalesce(r.conversation_in,r.phase)=c.phase
                AND (i.started IS NULL OR n.stopped=0))
            AND (EXISTS (SELECT 1 FROM runs r JOIN runs b
                        ON b.space=c.space AND b.phase=c.phase AND b.generation=c.began
                    WHERE r.space=c.space AND r.rowid>b.rowid AND r.conversation IS NOT NULL
                    AND r.phase IN (SELECT step FROM one_agent WHERE space=c.space AND phase=c.phase)
                    AND (coalesce(r.conversation_in,r.phase)<>c.phase OR r.conversation<>c.began))
                OR EXISTS (SELECT 1 FROM drops d WHERE d.space=c.space AND d.task=p.task
                    AND d.taken_up IS NULL)
                OR NOT EXISTS (SELECT 1 FROM phase_facts f WHERE f.space=c.space
                    AND f.task=p.task AND f.accepted=0 AND f.left_out=0))";
        // Most looks find nothing, and then nobody waits for the lock.
        let any: bool = sqlx::query_scalar(&format!("SELECT EXISTS (SELECT 1 {OVER})"))
            .bind(space)
            .fetch_one(&self.0)
            .await?;
        if any {
            let leave = format!(
                "UPDATE conversations SET state='leaves' WHERE rowid IN (SELECT c.rowid {OVER})"
            );
            self.change(sqlx::query(&leave).bind(space)).await?;
        }
        let rows = sqlx::query(
            "SELECT space, phase AS talk_phase, began AS conversation, account, session, NULL AS had,
                0 AS has_brief
            FROM conversations WHERE space=? AND state='leaves' ORDER BY rowid",
        )
        .bind(space)
        .fetch_all(&self.0)
        .await?;
        rows.iter().map(|row| conversation(row, "had")).collect()
    }

    pub async fn conversation_gone(&self, one: &Conversation) -> Result<()> {
        let gone = sqlx::query(
            "UPDATE conversations SET state='gone', session=NULL, person=NULL
            WHERE space=? AND phase=? AND began=? AND state='leaves'",
        );
        let gone = gone.bind(&one.space).bind(&one.phase).bind(one.began);
        self.change(gone).await?;
        Ok(())
    }
}

/// Whose agent goes on with a step.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SameAgent {
    pub account: String,
    pub person: Option<String>,
    pub phase: String,
    pub generation: i64,
    /// The model that it keeps, if anybody knows it.
    pub model: Option<String>,
}

/// The run whose agent goes on with the next run of this step, as far as that can be known before anybody
/// starts it: whatever is still open, such as the account, is taken as the same. A run at work is taken as one
/// that ends well, and its conversation is not measured. `None` if a new agent begins whoever it is.
pub(crate) async fn could_go_on(
    tx: &mut SqliteConnection,
    (space, phase): (&str, &str),
    publication: i64,
) -> Result<Option<SameAgent>> {
    let next = Worker {
        space: space.into(),
        phase: phase.into(),
        generation: i64::MAX,
    };
    let Some(last) = last(tx, &next, "0*?4").await? else {
        return Ok(None);
    };
    let holds = |fact| -> Result<bool> { Ok(last.try_get::<Option<bool>, _>(fact)? == Some(true)) };
    let person: Option<&str> = last.try_get("person")?;
    let agent = same_agent::next(Some(Facts {
        begins_anew: last.try_get("begins_anew")?,
        has_undone: last.try_get("has_undone")?,
        same_design: last.try_get::<i64, _>("publication")? == publication,
        same_account: true,
        // If nobody knew who that was, nobody can say later that it is the same one.
        people: (person, person),
        chosen: (None, None),
        had: Some(""),
        tool_can: true,
        is_kept: holds("is_kept")? || holds("still_talks")?,
        is_over: true,
        was_stuck: holds("was_stuck")?,
        length: 0,
    }));
    match agent {
        Agent::Same => Ok(Some(SameAgent {
            account: last.try_get("account")?,
            person: person.map(str::to_owned),
            phase: last.try_get("phase")?,
            generation: last.try_get("generation")?,
            model: last.try_get("keeps_model")?,
        })),
        _ => Ok(None),
    }
}

/// Whether the agent of this run, which is at work, could go on in its conversation if somebody ended the
/// run now. Its tool then still has the last word.
pub(crate) async fn goes_on_after(tx: &mut SqliteConnection, worker: &Worker) -> Result<bool> {
    let next = Worker {
        generation: i64::MAX,
        ..worker.clone()
    };
    let Some(last) = last(tx, &next, LENGTH).await? else {
        return Ok(false);
    };
    let of = (last.try_get("phase")?, last.try_get("generation")?);
    if of != (worker.phase.as_str(), worker.generation) {
        // Its own agent has not started yet.
        return Ok(false);
    }
    let person: Option<&str> = last.try_get("person")?;
    let agent = same_agent::next(Some(Facts {
        begins_anew: last.try_get("begins_anew")?,
        has_undone: last.try_get("has_undone")?,
        same_design: true,
        same_account: true,
        people: (person, person),
        chosen: (None, None),
        had: Some(""),
        tool_can: true,
        is_kept: last.try_get::<Option<bool>, _>("is_kept")? == Some(true),
        is_over: true,
        was_stuck: false,
        length: last.try_get("length")?,
    }));
    Ok(agent == Agent::Same)
}

fn is_same<'r, T>(one: &'r SqliteRow, other: &'r SqliteRow, column: &str) -> Result<bool>
where
    T: PartialEq + sqlx::Decode<'r, sqlx::Sqlite> + sqlx::Type<sqlx::Sqlite>,
{
    Ok(one.try_get::<T, _>(column)? == other.try_get::<T, _>(column)?)
}

/// The run has a conversation of its own, if its tool keeps one.
async fn begin(
    tx: &mut SqliteConnection,
    worker: &Worker,
    agent: Agent,
    now: Now<'_>,
) -> Result<WhoGoesOn> {
    let why = match agent {
        Agent::New(why) => Some(why),
        Agent::First | Agent::Same => None,
    };
    if !now.keeps {
        has(tx, worker, (&worker.phase, 0), why).await?;
        return Ok(WhoGoesOn {
            agent,
            conversation: None,
        });
    }
    has(tx, worker, (&worker.phase, worker.generation), why).await?;
    let account = sqlx::query_scalar(
        "INSERT INTO conversations(space,phase,began,account,person)
        SELECT space,phase,generation,account,?4 FROM runs
            WHERE space=?1 AND phase=?2 AND generation=?3 RETURNING account",
    )
    .bind(&worker.space)
    .bind(&worker.phase)
    .bind(worker.generation)
    .bind(now.person)
    .fetch_one(tx)
    .await?;
    let conversation = Conversation {
        space: worker.space.clone(),
        phase: worker.phase.clone(),
        began: worker.generation,
        account,
        session: None,
        model: None,
        has_brief: false,
    };
    Ok(WhoGoesOn {
        agent,
        conversation: Some(conversation),
    })
}

async fn has(
    tx: &mut SqliteConnection,
    worker: &Worker,
    (phase, began): (&str, i64),
    why: Option<Why>,
) -> Result<()> {
    sqlx::query(
        "UPDATE runs SET conversation=?, conversation_in=?, new_agent=?
        WHERE space=? AND phase=? AND generation=?",
    )
    .bind(began)
    .bind((phase != worker.phase).then_some(phase))
    .bind(why.map(Why::name))
    .bind(&worker.space)
    .bind(&worker.phase)
    .bind(worker.generation)
    .execute(tx)
    .await?;
    Ok(())
}

/// Which agent the run `row` has, from its columns. `None` if that was never decided.
pub(crate) fn agent(row: &SqliteRow) -> Result<Option<Agent>> {
    let Some(began) = row.try_get::<Option<i64>, _>("conversation")? else {
        return Ok(None);
    };
    let why: Option<&str> = row.try_get("new_agent")?;
    let of_another_step = row.try_get::<Option<&str>, _>("conversation_in")?.is_some();
    Ok(Some(match why.and_then(Why::named) {
        Some(why) => Agent::New(why),
        None if of_another_step => Agent::Same,
        None if (1..row.try_get("generation")?).contains(&began) => Agent::Same,
        None => Agent::First,
    }))
}

/// Something of these may still be kept, for whoever deletes the project.
pub(crate) async fn left_of(
    tx: &mut SqliteConnection,
    space: &str,
    project: &str,
) -> Result<Vec<(String, i64, String, Option<String>)>> {
    sqlx::query_as(
        "SELECT c.phase, c.began, c.account, c.session FROM conversations c
        JOIN phases p ON p.space=c.space AND p.id=c.phase
        LEFT JOIN tasks t ON t.space=p.space AND t.id=p.task
        WHERE c.space=? AND coalesce(p.project,t.project)=? AND c.state<>'gone' ORDER BY c.rowid",
    )
    .bind(space)
    .bind(project)
    .fetch_all(tx)
    .await
}
