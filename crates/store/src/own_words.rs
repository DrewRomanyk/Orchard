//! What became of the owner's words to an agent, and what the owner can still do with them. Orchard
//! hands them over when the agent asks for its messages. Whether it then read them is known only if
//! it says so: it answers, or it names them as handled.

use orchard_core::delivery::NOTE;
use sqlx::{Result, SqliteConnection};

use crate::{
    Store,
    commands::{Refusal, Tap, Tapped, Touches},
    talk::Talk,
    values::json,
};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum FateState {
    /// No agent got it.
    Waits,
    /// The agent at work got it.
    Got,
    /// An agent said that it dealt with it.
    Read,
    /// An agent got it and ended without a word about it. The next one gets it again.
    Unsure,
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
    /// waits, and is the reason of a decision.
    pub(crate) fn named(name: &str, given: Option<String>) -> Self {
        Self {
            state: match name {
                "taken_back" => FateState::TakenBack,
                "read" => FateState::Read,
                "got" => FateState::Got,
                "unsure" => FateState::Unsure,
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
    /// To whoever works on this phase of a task.
    Phase(&'a str),
}

/// Another wording for a message, or none at all.
#[derive(Clone, Copy, Debug)]
pub struct Change<'a> {
    pub of: OwnWords<'a>,
    /// Its number in the talk, or its delivery.
    pub message: i64,
    /// As it was on screen.
    pub was: &'a str,
    /// `None` takes it back.
    pub says: Option<&'a str>,
}

impl Store {
    /// The owner changes what they wrote, or takes it back, as long as no agent got it. Handing over
    /// and this are each one change of the data, so an agent gets the old words or the new ones, and
    /// never words that were taken back. It starts nothing, and it undoes nothing that the words did
    /// when they were written.
    pub async fn change_words(&self, tap: Tap<'_>, change: Change<'_>) -> Result<Tapped<()>> {
        let Change {
            of,
            message,
            was,
            says,
        } = change;
        let says = says.map(str::trim);
        let (kind, id, touches) = match of {
            OwnWords::Lead(id) => ("lead", id, Touches::Project(id)),
            OwnWords::Thread(id) => ("thread", id, Touches::NoWork),
            OwnWords::Phase(id) => ("phase", id, Touches::Phase(id)),
        };
        let what = json(&("change-words", kind, id, message, was, says));
        let mut tx = self.write().await?;
        if let Some(earlier) = tap.earlier(&mut tx, &what, touches).await? {
            return Ok(earlier.into());
        }
        let found = match of {
            OwnWords::Lead(_) => in_talk(&mut tx, tap.space, Talk::Lead, id, message).await?,
            OwnWords::Thread(_) => in_talk(&mut tx, tap.space, Talk::Thread, id, message).await?,
            OwnWords::Phase(_) => in_phase(&mut tx, tap.space, id, message).await?,
        };
        let Some((now, fate)) = found else {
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
            _ if !fate.may_change => return Ok(Refusal::Outdated.into()),
            _ => {}
        }
        match (of, says) {
            (OwnWords::Phase(_), Some(says)) => {
                reword_note(&mut tx, tap.space, message, says).await?;
            }
            (OwnWords::Phase(_), None) => {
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
            OwnWords::Phase(id) => {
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
            sqlx::query(&format!("UPDATE {table} SET answer=seq WHERE seq=?"))
                .bind(message)
                .execute(&mut *tx)
                .await?;
            if talk == Talk::Lead {
                // The thread that came with it was not handed over then.
                sqlx::query("DELETE FROM thread_handovers WHERE message=?")
                    .bind(message)
                    .execute(tx)
                    .await?;
            }
        }
    }
    Ok(())
}

/// What became of a note to a phase, as a query says it of the delivery `d` and its event `e`.
/// Everything else in there is not the owner's to change, and gets `NULL`.
macro_rules! note_fate {
    () => {
        "iif(e.kind='note' AND e.connection IS NULL, CASE
            WHEN d.state='withdrawn' THEN 'taken_back'
            WHEN d.state='done' THEN 'read'
            WHEN d.state='leased' AND EXISTS (SELECT 1 FROM workers v WHERE v.space=d.space
                AND v.phase=d.phase AND v.generation=d.generation AND v.state='active') THEN 'got'
            WHEN d.state='leased' OR d.given IS NOT NULL THEN 'unsure'
            WHEN e.key<>'' THEN 'stays' ELSE 'waits' END, NULL) AS fate, d.given"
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
        "SELECT e.value, ",
        note_fate!(),
        " FROM deliveries d JOIN events e USING(space,seq)
        WHERE d.space=? AND d.phase=? AND d.id=? AND e.kind=? AND e.connection IS NULL",
    ))
    .bind(space)
    .bind(phase)
    .bind(message)
    .bind(NOTE)
    .fetch_optional(tx)
    .await?;
    Ok(found.map(|(says, fate, given)| (says, Fate::named(&fate, given))))
}

/// The page hears of a change of its delivery and not of one of the event.
async fn reword_note(
    tx: &mut SqliteConnection,
    space: &str,
    delivery: i64,
    says: &str,
) -> Result<()> {
    sqlx::query(
        "UPDATE events SET value=? WHERE space=? AND seq=(SELECT seq FROM deliveries WHERE id=?)",
    )
    .bind(says)
    .bind(space)
    .bind(delivery)
    .execute(&mut *tx)
    .await?;
    sqlx::query("UPDATE deliveries SET state=state WHERE id=?")
        .bind(delivery)
        .execute(tx)
        .await?;
    Ok(())
}

/// Data from before Orchard wrote down when an agent got a message. What an agent can have got
/// already is not the owner's to change any more. For a note that waits again nobody knows, so every
/// run that ended after it was written counts.
pub(crate) async fn given_before(tx: &mut SqliteConnection, table: &str) -> Result<()> {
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
        _ => "UPDATE thread_messages SET given='' WHERE speaker='owner' AND generation IS NOT NULL",
    })
    .execute(tx)
    .await?;
    Ok(())
}
