//! What became of the owner's words to an agent, and what the owner can still do with them. Orchard
//! hands them over when the agent asks for its messages. Whether it then read them is known only if
//! it says so: it answers, or it names them as handled.

use orchard_core::delivery::NOTE;
use sqlx::{Result, SqliteConnection};

use crate::{
    Store,
    commands::{Refusal, Tap, Tapped, Touches},
    drafts,
    interrupts::{Interrupting, give, reworded},
    leads::end_overdue,
    pauses::For,
    talk::Talk,
    values::{PhaseFacts, json},
    workers::{Worker, is_active},
};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum FateState {
    /// No agent got it.
    Waits,
    /// The agent at work got it.
    Got,
    /// An agent said that it dealt with it.
    Read,
    /// An agent got it and said nothing about it. It waits for whoever works next.
    Unsure,
    /// The same, but nobody has confirmed that this agent has ended.
    MayWork,
    /// From before Orchard wrote down what an agent got. Nobody knows whether one got this.
    Unknown,
    TakenBack,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Fate {
    pub state: FateState,
    /// When an agent got it last, if anybody wrote that down.
    pub at: Option<String>,
    pub may_change: bool,
    pub may_take_back: bool,
}

impl Fate {
    /// By the word that a query has for it. `begins` waits too, and a thread begins with it. `stays`
    /// waits, and somebody else has it: it is the reason of a decision, or a Lead read it with its thread.
    pub(crate) fn named(name: &str, given: Option<String>) -> Self {
        Self {
            state: match name {
                "taken_back" => FateState::TakenBack,
                "read" => FateState::Read,
                "got" => FateState::Got,
                "unsure" => FateState::Unsure,
                "may_work" => FateState::MayWork,
                "unknown" => FateState::Unknown,
                _ => FateState::Waits,
            },
            at: given.filter(|at| !at.is_empty()),
            may_change: matches!(name, "waits" | "begins"),
            may_take_back: name == "waits",
        }
    }
}

/// Where the owner wrote them.
#[derive(Clone, Copy, Debug)]
pub enum OwnWords<'a> {
    /// To the Lead of this project.
    Lead(&'a str),
    Thread(&'a str),
    /// To whoever works on this phase of a task, under the approval on screen.
    Note {
        phase: &'a str,
        publication: i64,
    },
}

/// Another wording for a message, or none at all.
#[derive(Clone, Copy, Debug)]
pub struct NewWords<'a> {
    pub of: OwnWords<'a>,
    /// Its number in the talk, or its delivery.
    pub message: i64,
    /// As it was on screen.
    pub was: &'a str,
    /// `None` takes it back.
    pub says: Option<&'a str>,
}

/// Words that wait already, and the run at work that ends for them.
#[derive(Clone, Copy, Debug)]
pub struct WaitingWords<'a> {
    pub of: OwnWords<'a>,
    /// Its number in the talk, or its delivery.
    pub message: i64,
    /// As it was on screen.
    pub was: &'a str,
    pub generation: i64,
}

impl<'a> OwnWords<'a> {
    fn touches(self) -> (&'static str, &'a str, Touches<'a>) {
        match self {
            Self::Lead(id) => ("lead", id, Touches::Project(id)),
            Self::Thread(id) => ("thread", id, Touches::NoWork),
            Self::Note { phase, .. } => ("phase", phase, Touches::Phase(phase)),
        }
    }

    fn approval(self) -> Option<i64> {
        match self {
            Self::Note { publication, .. } => Some(publication),
            _ => None,
        }
    }

    /// The words of this message and what became of it.
    async fn find(
        self,
        tx: &mut SqliteConnection,
        space: &str,
        message: i64,
    ) -> Result<Option<(String, Fate)>> {
        match self {
            Self::Lead(id) => in_talk(tx, space, Talk::Lead, id, message).await,
            Self::Thread(id) => in_talk(tx, space, Talk::Thread, id, message).await,
            Self::Note { phase, .. } => in_phase(tx, space, phase, message).await,
        }
    }

    /// Whether the approval on screen is still the one of now. Other words need none.
    async fn is_approved(self, tx: &mut SqliteConnection, space: &str) -> Result<bool> {
        let Self::Note { phase, publication } = self else {
            return Ok(true);
        };
        let facts = PhaseFacts::read(tx, space, phase).await?;
        Ok(facts.is_some_and(|facts| facts.publication == publication))
    }

    /// Where the agent works that gets them, and for which project.
    async fn place(
        self,
        tx: &mut SqliteConnection,
        space: &str,
    ) -> Result<Option<(String, Option<String>)>> {
        sqlx::query_as(match self {
            Self::Lead(_) => {
                "SELECT p.id, j.id FROM projects j JOIN phases p ON p.space=j.space
                AND p.project=j.id AND p.task IS NULL
                WHERE j.space=? AND j.id=? AND j.lead_account IS NOT NULL"
            }
            Self::Thread(_) => "SELECT phase, NULL FROM threads WHERE space=? AND id=?",
            Self::Note { .. } => "SELECT id, project FROM phases WHERE space=? AND id=?",
        })
        .bind(space)
        .bind(self.touches().1)
        .fetch_optional(tx)
        .await
    }
}

impl Store {
    /// The agent at work ends here and goes on once with words that wait for it already, see
    /// [`Store::start_interrupted`]. The Host still has to end its process, as with [`Store::stop`]. The
    /// words stay the same message, so nobody reads them twice.
    pub async fn interrupt_with_waiting(
        &self,
        tap: Tap<'_>,
        words: WaitingWords<'_>,
        now: Interrupting<'_>,
    ) -> Result<Tapped<Worker>> {
        let WaitingWords {
            of,
            message,
            was,
            generation,
        } = words;
        let (kind, id, touches) = of.touches();
        let approval = of.approval();
        let what = json(&(
            ("interrupt-with", kind, id, message),
            (was, generation, approval),
        ));
        let mut tx = self.write().await?;
        if let Some(earlier) = tap.earlier(&mut tx, &what, touches).await? {
            return Ok(earlier.into());
        }
        let Some((phase, project)) = of.place(&mut tx, tap.space).await? else {
            return Ok(Refusal::Missing.into());
        };
        if !matches!(of, OwnWords::Note { .. })
            && end_overdue(&mut tx, tap.space, Some(&phase)).await?.fenced
        {
            tx.commit().await?;
            return Ok(Refusal::Outdated.into());
        }
        let Some((says, fate)) = of.find(&mut tx, tap.space, message).await? else {
            return Ok(Refusal::Missing.into());
        };
        match fate.state {
            FateState::Waits if fate.may_change => {}
            FateState::Waits | FateState::TakenBack => return Ok(Refusal::Outdated.into()),
            _ => return Ok(Refusal::AlreadyGiven.into()),
        }
        if says != was || !of.is_approved(&mut tx, tap.space).await? {
            return Ok(Refusal::Outdated.into());
        }
        let worker = Worker {
            space: tap.space.into(),
            phase,
            generation,
        };
        let start = match of {
            OwnWords::Lead(project) => For::Lead(project),
            OwnWords::Thread(_) => For::Thread,
            OwnWords::Note { phase, .. } => For::Phase(phase),
        };
        if !is_active(&mut tx, &worker).await? {
            return Ok(Refusal::Outdated.into());
        }
        if let Err(why) = give(&mut tx, tap, &worker, message, start, now).await? {
            return Ok(why.into());
        }
        tap.record(&mut tx, &what, id, project.as_deref()).await?;
        tx.commit().await?;
        Ok(Tapped::Done(worker))
    }

    /// The owner changes what they wrote, or takes it back, as long as no agent got it. Handing over
    /// and this are each one change of the data, so an agent gets the old words or the new ones, and
    /// never words that were taken back. It starts nothing, and it undoes nothing that the words did
    /// when they were written.
    pub async fn change_words(&self, tap: Tap<'_>, change: NewWords<'_>) -> Result<Tapped<()>> {
        let NewWords {
            of,
            message,
            was,
            says,
        } = change;
        let says = says.map(str::trim);
        let (kind, id, touches) = of.touches();
        let approval = of.approval();
        let what = json(&("change-words", kind, id, message, was, says, approval));
        let mut tx = self.write().await?;
        if let Some(earlier) = tap.earlier(&mut tx, &what, touches).await? {
            return Ok(earlier.into());
        }
        let Some((now, fate)) = of.find(&mut tx, tap.space, message).await? else {
            return Ok(Refusal::Missing.into());
        };
        match fate.state {
            FateState::Waits => {}
            FateState::TakenBack => return Ok(Refusal::Outdated.into()),
            _ => return Ok(Refusal::AlreadyGiven.into()),
        }
        if now != was {
            return Ok(Refusal::Outdated.into());
        }
        match says {
            Some("") => return Ok(Refusal::NoteNeeded.into()),
            None if fate.may_change && !fate.may_take_back => {
                return Ok(Refusal::ThreadBegins.into());
            }
            _ if !fate.may_change && fate.at.is_some() => return Ok(Refusal::AlreadyGiven.into()),
            _ if !fate.may_change => return Ok(Refusal::Outdated.into()),
            _ => {}
        }
        match (of, says) {
            (OwnWords::Note { phase, publication }, says) => {
                if !of.is_approved(&mut tx, tap.space).await? {
                    return Ok(Refusal::Outdated.into());
                }
                let now = match says {
                    Some(says) => {
                        let words = (says, publication);
                        Some(note_again(&mut tx, tap, phase, message, words).await?)
                    }
                    None => None,
                };
                reworded(&mut tx, tap.space, phase, message, now).await?;
                sqlx::query("UPDATE deliveries SET state='withdrawn' WHERE space=? AND id=?")
                    .bind(tap.space)
                    .bind(message)
                    .execute(&mut *tx)
                    .await?;
            }
            (OwnWords::Lead(_), says) => reword(&mut tx, Talk::Lead, message, says).await?,
            (OwnWords::Thread(_), says) => reword(&mut tx, Talk::Thread, message, says).await?,
        }
        let project: Option<String> = match of {
            OwnWords::Lead(id) => Some(id.into()),
            OwnWords::Thread(_) => None,
            OwnWords::Note { .. } => {
                sqlx::query_scalar("SELECT project FROM phases WHERE space=? AND id=?")
                    .bind(tap.space)
                    .bind(id)
                    .fetch_one(&mut *tx)
                    .await?
            }
        };
        tap.record(&mut tx, &what, id, project.as_deref()).await?;
        tx.commit().await?;
        Ok(Tapped::Done(()))
    }
}

/// The place of the delivery `d` among the others.
macro_rules! place {
    () => {
        "coalesce((SELECT f.seq FROM deliveries f WHERE f.id=d.first), d.seq)"
    };
}
pub(crate) use place;

/// The words of this message of the owner, and what became of it.
async fn in_talk(
    tx: &mut SqliteConnection,
    space: &str,
    talk: Talk,
    of: &str,
    message: i64,
) -> Result<Option<(String, Fate)>> {
    let line = sqlx::query_as(&format!(
        "{} WHERE m.space=?1 AND {} AND m.seq=?3",
        talk.lines(),
        talk.whose()
    ))
    .bind(space)
    .bind(of)
    .bind(message)
    .fetch_optional(tx)
    .await?;
    let line = line.map(crate::talk::view);
    Ok(line.and_then(|line| Some((line.says, line.fate?))))
}

async fn reword(
    tx: &mut SqliteConnection,
    talk: Talk,
    message: i64,
    says: Option<&str>,
) -> Result<()> {
    let table = talk.table();
    match says {
        Some(says) => {
            sqlx::query(&format!("UPDATE {table} SET says=? WHERE seq=?"))
                .bind(says)
                .bind(message)
                .execute(tx)
                .await?;
        }
        None => {
            let (space, phase): (String, Option<String>) = sqlx::query_as(&format!(
                "UPDATE {table} SET answer=seq WHERE seq=? RETURNING space, phase"
            ))
            .bind(message)
            .fetch_one(&mut *tx)
            .await?;
            if let Some(phase) = phase {
                reworded(tx, &space, &phase, message, None).await?;
            }
            if talk == Talk::Lead {
                // What came with it was not handed over then, nor wished for, nor is anything about it.
                for with in [
                    "DELETE FROM lead_abouts WHERE message=?",
                    "DELETE FROM thread_handovers WHERE message=?",
                    "DELETE FROM wished_in WHERE message=?",
                ] {
                    sqlx::query(with).bind(message).execute(&mut *tx).await?;
                }
                drafts::give_back(tx, message).await?;
            }
        }
    }
    Ok(())
}

/// What became of a note to a phase, as a query says it of the delivery `d` and its event `e`.
/// Everything else in there is not the owner's to change, and gets `NULL`. Beside it stands when it was
/// given, which delivery it took the place of, and of every message whether the agent at work has it.
///
/// A delivery does not keep whom it was given to once that run was cut off. It was the last run if it was
/// given since that one began.
macro_rules! note_fate {
    () => {
        "iif(e.kind='note' AND e.connection IS NULL, CASE
            WHEN d.state='withdrawn' THEN 'taken_back'
            WHEN d.state='done' THEN 'read'
            WHEN d.state='leased' AND EXISTS (SELECT 1 FROM workers v WHERE v.space=d.space
                AND v.phase=d.phase AND v.generation=d.generation AND v.state='active') THEN 'got'
            WHEN EXISTS (SELECT 1 FROM workers v JOIN runs n USING(space,phase,generation)
                WHERE v.space=d.space AND v.phase=d.phase AND v.state<>'active' AND v.stopped=0
                AND (d.generation=v.generation OR d.given>=n.started_at)) THEN 'may_work'
            WHEN d.state='pending' AND d.given='' THEN 'unknown'
            WHEN d.state='leased' OR d.given IS NOT NULL THEN 'unsure'
            WHEN e.key<>'' THEN 'stays' ELSE 'waits' END, NULL) AS fate, d.given, d.first, d.receipt,
        d.state='leased' AND EXISTS (SELECT 1 FROM workers v WHERE v.space=d.space
            AND v.phase=d.phase AND v.generation=d.generation AND v.state='active') AS has_it"
    };
}
pub(crate) use note_fate;

async fn in_phase(
    tx: &mut SqliteConnection,
    space: &str,
    phase: &str,
    message: i64,
) -> Result<Option<(String, Fate)>> {
    let found: Option<(String, String, Option<String>)> = sqlx::query_as(concat!(
        "SELECT value, fate, given FROM (SELECT e.value, ",
        note_fate!(),
        " FROM deliveries d JOIN events e USING(space,seq)
        WHERE d.space=? AND d.phase=? AND d.id=? AND e.kind=? AND e.connection IS NULL)",
    ))
    .bind(space)
    .bind(phase)
    .bind(message)
    .bind(NOTE)
    .fetch_optional(tx)
    .await?;
    Ok(found.map(|(says, fate, given)| (says, Fate::named(&fate, given))))
}

/// Another wording is another note at the same place, so an agent still reads them in their order. A tap
/// that starts a worker names the notes that were on screen, so one from a page with the old words is
/// refused. The owner says these words under the approval of now, whenever they wrote the earlier ones.
async fn note_again(
    tx: &mut SqliteConnection,
    tap: Tap<'_>,
    phase: &str,
    delivery: i64,
    (says, publication): (&str, i64),
) -> Result<i64> {
    let seq: i64 = sqlx::query_scalar(
        "INSERT INTO events(space,artifact,kind,revision,key,value,required,author,at)
        SELECT e.space, e.artifact, e.kind, ?, e.key, ?, e.required, ?, e.at
        FROM deliveries d JOIN events e USING(space,seq) WHERE d.space=? AND d.id=? RETURNING seq",
    )
    .bind(publication)
    .bind(says)
    .bind(tap.owner)
    .bind(tap.space)
    .bind(delivery)
    .fetch_one(&mut *tx)
    .await?;
    sqlx::query_scalar(
        "INSERT INTO deliveries(space,phase,seq,state,first,receipt)
        SELECT space, ?, ?, 'pending', coalesce(first,id), receipt FROM deliveries WHERE id=? RETURNING id",
    )
    .bind(phase)
    .bind(seq)
    .bind(delivery)
    .fetch_one(tx)
    .await
}

/// Earlier notes gave this key to a decision. New ones name the result itself. Either way a
/// nonempty key keeps the owner from changing words already on record with a decision.
pub(crate) const DECIDED: &str = "decided";

/// Data from before Orchard wrote down when an agent got a message. What an agent can have got
/// already is not the owner's to change any more. For a note that waits again nobody knows, so every
/// run that ended after it was written counts. Nor does it say which notes were the reason of a decision,
/// so all that wait stay as they are.
pub(crate) async fn given_before(tx: &mut SqliteConnection, table: &str) -> Result<()> {
    if table == "deliveries" {
        sqlx::query(
            "UPDATE events SET key=? WHERE kind=? AND connection IS NULL AND key='' AND seq IN (
                SELECT seq FROM deliveries WHERE state='pending')",
        )
        .bind(DECIDED)
        .bind(NOTE)
        .execute(&mut *tx)
        .await?;
    }
    sqlx::query(match table {
        "deliveries" => {
            "UPDATE deliveries SET given='' WHERE state IN ('leased','done')
            OR state='pending' AND EXISTS (SELECT 1 FROM runs r JOIN events e
                ON e.space=r.space AND e.seq=deliveries.seq WHERE r.space=deliveries.space
                AND r.phase=deliveries.phase AND r.ended_at>=e.at)"
        }
        "lead_messages" => {
            "UPDATE lead_messages SET given='' WHERE speaker='owner' AND generation IS NOT NULL"
        }
        // A Lead can have got each of them with its thread, and what says so goes with its project.
        _ => "UPDATE thread_messages SET given='' WHERE speaker='owner'",
    })
    .execute(tx)
    .await?;
    Ok(())
}
