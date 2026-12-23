use orchard_core::phase::{Facts, Outcome, Status, Worker, status};
use serde::{Serialize, de::DeserializeOwned};
use sqlx::{Error, Result, Row, SqliteConnection, sqlite::SqliteRow};

/// A new ID. The letter says what it names, so an ID used in the wrong place finds nothing.
pub(crate) async fn new_id(tx: &mut SqliteConnection, letter: &str) -> Result<String> {
    let number: i64 = sqlx::query_scalar(
        "INSERT INTO ids(only,last) VALUES (1,1)
        ON CONFLICT(only) DO UPDATE SET last=last+1 RETURNING last",
    )
    .fetch_one(tx)
    .await?;
    Ok(format!("{letter}{number}"))
}

/// Lists and commands are stored as JSON text.
pub(crate) fn json<T: Serialize + ?Sized>(value: &T) -> String {
    serde_json::to_string(value).expect("strings, numbers and lists always have a JSON form")
}

pub(crate) fn from_json<T: DeserializeOwned>(text: &str) -> Result<T> {
    serde_json::from_str(text).map_err(|error| Error::Decode(error.into()))
}

/// The first line of a text, short enough for a list.
pub(crate) fn one_line(text: &str) -> &str {
    first(text.trim().lines().next().unwrap_or_default(), 300)
}

/// At most this many bytes from the start, without splitting a character.
pub(crate) fn first(text: &str, bytes: usize) -> &str {
    &text[..text.floor_char_boundary(bytes)]
}

/// At most this many bytes from the end.
pub(crate) fn last(text: &str, bytes: usize) -> &str {
    &text[text.ceil_char_boundary(text.len().saturating_sub(bytes))..]
}

/// A row of the `phase_facts` view.
pub(crate) struct PhaseFacts {
    pub project: String,
    /// `None` for a project's Lead.
    pub task: Option<String>,
    pub publication: i64,
    /// The commit the previous phase was accepted at. `None` for the first phase.
    pub base: Option<String>,
    /// The newest worker's, or 0.
    pub generation: i64,
    /// The latest save that counts, or 0.
    pub save: i64,
    pub files: Option<String>,
    /// Where the work that counts started, or will if the previous phase decides that. This is
    /// what the owner sees beside Start and Continue.
    pub started_from: Option<String>,
    pub status: Status,
}

impl PhaseFacts {
    pub async fn read(tx: &mut SqliteConnection, space: &str, phase: &str) -> Result<Option<Self>> {
        let row = sqlx::query("SELECT * FROM phase_facts WHERE space=? AND phase=?")
            .bind(space)
            .bind(phase)
            .fetch_optional(tx)
            .await?;
        row.map(|row| Self::from(&row)).transpose()
    }

    pub fn from(row: &SqliteRow) -> Result<Self> {
        let publication: i64 = row.try_get("publication")?;
        let base: Option<String> = row.try_get("base")?;
        let generation = row.try_get::<Option<i64>, _>("generation")?.unwrap_or(0);
        // Earlier work was reopened and accepted again since the last worker here.
        let new_base = generation > 0 && generation == row.try_get::<i64, _>("redo_after")?;
        let facts = Facts {
            approved: publication > 0,
            previous_done: row.try_get::<i64, _>("position")? <= 1 || base.is_some(),
            // Nothing stores what a task waits for or was designed against yet.
            held: false,
            read_again: false,
            worker: if generation == 0 {
                Worker::Never
            } else if row.try_get("active")? {
                Worker::Active
            } else {
                Worker::Ended
            },
            open_question: row.try_get("open_question")?,
            news: new_base || row.try_get("has_message")?,
            outcome: if row.try_get("accepted")? {
                Outcome::Accepted
            } else if row.try_get("proposed")? {
                Outcome::Proposed
            } else {
                Outcome::Nothing
            },
        };
        Ok(Self {
            project: row.try_get("project")?,
            task: row.try_get("task")?,
            publication,
            started_from: row
                .try_get::<Option<_>, _>("started_from")?
                .or(base.clone()),
            base,
            generation,
            save: row.try_get::<Option<i64>, _>("save")?.unwrap_or(0),
            files: row.try_get("files")?,
            status: status(facts),
        })
    }
}
