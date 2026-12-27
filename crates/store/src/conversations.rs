//! The conversations that agents had with their models, as far as a tool keeps them, and which run
//! goes on in which one. What was said lies with the tool or in Orchard's private folder, never here.

use orchard_core::same_agent::{self, Agent, Facts, Why};
use sqlx::{
    Result, Row, Sqlite, SqliteConnection,
    query::Query,
    sqlite::{SqliteArguments, SqliteRow},
};

use crate::{
    Store,
    workers::{Worker, is_active},
};

/// A long text of one line counts only as far as an agent can have got it.
const MOST_OF_ONE: i64 = 40_000;

/// Belongs to one phase, and begins with one run of it.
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

/// Which conversation a run has. `conversation` is `None` if nothing of it is kept.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct WhoGoesOn {
    pub agent: Agent,
    pub conversation: Option<Conversation>,
}

/// The run before this one that got as far as having an agent. One that never did changed nothing.
const LAST: &str = "SELECT r.*, c.person, c.state='kept' AND c.brief<>'none'
            AND c.session IS NOT NULL AS is_kept,
        c.session, p.redo_after>=r.generation AS begins_anew, w.stopped=1
            AND (r.aside_files IS NOT NULL OR r.process_group IS NULL) AS is_over,
        r.ending='failed' AND r.conversation<>r.generation
            AND coalesce(r.reason,'') NOT IN ('limit','signed_out','connection')
            AND NOT EXISTS (SELECT 1 FROM reached e WHERE e.space=r.space AND e.phase=r.phase
                AND e.generation=r.generation) AS was_stuck,
        c.model AS had, coalesce(c.brief='arrived',0) AS has_brief,
        (SELECT coalesce(sum(min(length(l.text),?4)+min(length(coalesce(l.whole,l.step,'')),?4)),0)
            FROM log_lines l JOIN runs o USING(space,phase,generation)
            WHERE o.space=r.space AND o.phase=r.phase AND o.conversation=r.conversation) AS length
    FROM runs r JOIN workers w USING(space,phase,generation)
    JOIN phases p ON p.space=r.space AND p.id=r.phase
    LEFT JOIN conversations c ON c.space=r.space AND c.phase=r.phase AND c.began=r.conversation
    WHERE r.space=?1 AND r.phase=?2 AND r.generation<?3 AND r.conversation IS NOT NULL
    ORDER BY r.generation DESC LIMIT 1";

async fn last(tx: &mut SqliteConnection, worker: &Worker) -> Result<Option<SqliteRow>> {
    let last = sqlx::query(LAST)
        .bind(&worker.space)
        .bind(&worker.phase)
        .bind(worker.generation)
        .bind(MOST_OF_ONE);
    last.fetch_optional(tx).await
}

fn conversation(row: &SqliteRow, model: &str) -> Result<Conversation> {
    Ok(Conversation {
        space: row.try_get("space")?,
        phase: row.try_get("phase")?,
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
        let row = last(&mut tx, worker).await?;
        let kept = |row: &SqliteRow| row.try_get::<Option<bool>, _>("is_kept");
        match row {
            Some(row) if kept(&row)? == Some(true) => conversation(&row, "had").map(Some),
            _ => Ok(None),
        }
    }

    /// Says once for a run of a task whether the same agent goes on, right before its agent starts. From
    /// then on the conversation is this run's, and no other one gets it before this one is over: a phase
    /// has one worker at a time, and the next one can come only after its end is proven.
    ///
    /// `None` if the run is over already or this was decided before.
    pub async fn decide_agent(&self, worker: &Worker, now: Now<'_>) -> Result<Option<WhoGoesOn>> {
        let mut tx = self.write().await?;
        let own = sqlx::query("SELECT * FROM runs WHERE space=? AND phase=? AND generation=?")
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
        let before = last(&mut tx, worker).await?;
        let agent = match &before {
            Some(last) => same_agent::next(Some(Facts {
                begins_anew: last.try_get("begins_anew")?,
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
            })),
            None if worker.generation == 1 => Agent::First,
            // From before Orchard kept any.
            None => Agent::New(Why::NotKept),
        };
        let decided = match (agent, &before) {
            (Agent::Same, Some(last)) => {
                let mut goes_on = conversation(last, "had")?;
                goes_on.model = now.had.map(Into::into).or(goes_on.model);
                has(&mut tx, worker, goes_on.began, None).await?;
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
    /// That is asked once it is its turn to write, because the line can be long.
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
                AND r.conversation BETWEEN 1 AND r.generation-1
                AND NOT EXISTS (SELECT 1 FROM reached e WHERE e.space=?1 AND e.phase=?2
                    AND e.generation=?3)
                AND NOT EXISTS (SELECT 1 FROM left_running l WHERE l.space=?1 AND l.phase=?2
                    AND l.generation=?3))",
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
        let forget = sqlx::query(
            "UPDATE conversations SET person=NULL WHERE space=?1 AND phase=?2
            AND began=(SELECT conversation FROM runs WHERE space=?1 AND phase=?2 AND generation=?3)",
        );
        let forget = forget.bind(&worker.space).bind(&worker.phase);
        self.change(forget.bind(worker.generation)).await?;
        Ok(())
    }

    /// The tool said how it calls the conversation of this run. The first name holds.
    pub async fn name_conversation(&self, worker: &Worker, session: &str) -> Result<()> {
        let name = sqlx::query(
            "UPDATE conversations SET session=?1 WHERE space=?2 AND phase=?3 AND session IS NULL
            AND began=(SELECT conversation FROM runs WHERE space=?2 AND phase=?3 AND generation=?4)",
        );
        let name = name.bind(session).bind(&worker.space).bind(&worker.phase);
        self.change(name.bind(worker.generation)).await?;
        Ok(())
    }

    /// The tool said which model it asks for in the conversation of this run. The first one holds,
    /// because another one gets another conversation.
    pub async fn conversation_asks_for(&self, worker: &Worker, model: &str) -> Result<()> {
        let name = sqlx::query(
            "UPDATE conversations SET model=?1 WHERE space=?2 AND phase=?3 AND model IS NULL
            AND began=(SELECT conversation FROM runs WHERE space=?2 AND phase=?3 AND generation=?4)",
        );
        let name = name.bind(model).bind(&worker.space).bind(&worker.phase);
        self.change(name.bind(worker.generation)).await?;
        Ok(())
    }

    /// The agent asked for every part of its whole assignment in this conversation. Whoever never did has
    /// nothing to go on with. Whether the last part arrived is not known yet.
    pub async fn read_its_brief(&self, worker: &Worker) -> Result<()> {
        self.change(brief_is(worker, "given", "none")).await?;
        Ok(())
    }

    /// All of it came into this conversation, so the next run can leave out what its agent knows. Codex does
    /// not say if it shortened the conversation since. Then its agent has to ask again.
    pub async fn brief_arrived(&self, worker: &Worker) -> Result<()> {
        self.change(brief_is(worker, "arrived", "given")).await?;
        Ok(())
    }

    /// The tool replaced a part of the conversation with a summary. Whoever only fears it for a run whose
    /// end is proven by now is too late, because its Host heard everything.
    pub async fn brief_may_be_gone(&self, worker: &Worker) -> Result<()> {
        let gone = sqlx::query(
            "UPDATE conversations SET brief='given' WHERE space=?1 AND phase=?2 AND brief='arrived'
            AND began=(SELECT conversation FROM runs JOIN workers USING(space,phase,generation)
                WHERE space=?1 AND phase=?2 AND generation=?3 AND stopped=0)",
        );
        let gone = gone.bind(&worker.space).bind(&worker.phase);
        self.change(gone.bind(worker.generation)).await?;
        Ok(())
    }

    /// Whether the agent of this run knows its assignment from a run before.
    pub async fn goes_on_in_one(&self, worker: &Worker) -> Result<bool> {
        sqlx::query_scalar(
            "SELECT EXISTS (SELECT 1 FROM runs WHERE space=? AND phase=? AND generation=?
                AND conversation BETWEEN 1 AND generation-1)",
        )
        .bind(&worker.space)
        .bind(&worker.phase)
        .bind(worker.generation)
        .fetch_one(&self.0)
        .await
    }

    /// The conversations that no run can go on with any more. From here on none does. Remove what is kept
    /// of each and then call [`Store::conversation_gone`]. Until then it is listed again.
    pub async fn finished_conversations(&self, space: &str) -> Result<Vec<Conversation>> {
        const OVER: &str = "FROM conversations c JOIN phases p ON p.space=c.space AND p.id=c.phase
            WHERE c.space=?1 AND c.state='kept'
            AND NOT EXISTS (SELECT 1 FROM runs r JOIN workers w USING(space,phase,generation)
                WHERE r.space=c.space AND r.phase=c.phase AND r.conversation=c.began
                AND w.stopped=0)
            AND (EXISTS (SELECT 1 FROM runs r WHERE r.space=c.space AND r.phase=c.phase
                    AND r.generation>c.began AND r.conversation<>c.began)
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
            "SELECT space, phase, began AS conversation, account, session, NULL AS had,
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

fn brief_is<'q>(
    worker: &'q Worker,
    now: &'q str,
    before: &'q str,
) -> Query<'q, Sqlite, SqliteArguments<'q>> {
    sqlx::query(
        "UPDATE conversations SET brief=?4 WHERE space=?1 AND phase=?2 AND brief=?5
        AND began=(SELECT conversation FROM runs WHERE space=?1 AND phase=?2 AND generation=?3)",
    )
    .bind(&worker.space)
    .bind(&worker.phase)
    .bind(worker.generation)
    .bind(now)
    .bind(before)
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
        has(tx, worker, 0, why).await?;
        return Ok(WhoGoesOn {
            agent,
            conversation: None,
        });
    }
    has(tx, worker, worker.generation, why).await?;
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
    began: i64,
    why: Option<Why>,
) -> Result<()> {
    sqlx::query(
        "UPDATE runs SET conversation=?, new_agent=? WHERE space=? AND phase=? AND generation=?",
    )
    .bind(began)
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
    Ok(Some(match why.and_then(Why::named) {
        Some(why) => Agent::New(why),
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
