//! What the owner's first page rests on beside the tasks themselves: how important something is, in
//! which order it stands, which answers of the Lead they looked at, and what each worker does now.

use std::collections::{BTreeMap, BTreeSet};

use orchard_core::priority::{Priority, Ranked, Sorted};
use sqlx::{Error, Result, SqliteConnection};

use crate::{
    Store,
    commands::{Refusal, Tap, Tapped, Touches},
    runs::LogKind,
    values::json,
};

/// What can have a priority of its own.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Ranks<'a> {
    Project(&'a str),
    Initiative(&'a str),
    Task(&'a str),
}

/// The last thing that an agent said or did.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Step {
    pub kind: LogKind,
    pub text: String,
    pub at: String,
}

const SORTED: [(Sorted, &str); 3] = [
    (Sorted::Blocking, "blocking"),
    (Sorted::Priority, "priority"),
    (Sorted::Oldest, "oldest"),
];

/// The priorities that the owner gave, or accepted with a list of the Lead. No two things have the same
/// ID, so it says enough.
pub(crate) struct Priorities(BTreeMap<String, Priority>);

impl Priorities {
    pub async fn read(tx: &mut SqliteConnection, space: &str) -> Result<Self> {
        let rows: Vec<(String, String)> =
            sqlx::query_as("SELECT about, level FROM priorities WHERE space=?")
                .bind(space)
                .fetch_all(tx)
                .await?;
        let known = rows.into_iter().map(|(about, level)| {
            let named = Priority::named(&level);
            let named = named.ok_or_else(|| Error::Decode(format!("no priority {level}").into()));
            Ok((about, named?))
        });
        Ok(Self(known.collect::<Result<_>>()?))
    }

    fn own(&self, id: &str) -> Option<Priority> {
        self.0.get(id).copied()
    }

    pub fn of_project(&self, id: &str) -> Ranked {
        Ranked::of(self.own(id), None, None)
    }

    pub fn of_initiative(&self, id: &str, project: &str) -> Ranked {
        Ranked::of(self.own(id), None, self.own(project))
    }

    pub fn of_task(&self, id: &str, initiative: Option<&str>, project: &str) -> Ranked {
        let initiative = initiative.and_then(|id| self.own(id));
        Ranked::of(self.own(id), initiative, self.own(project))
    }
}

/// `None` takes away what it says itself.
pub(crate) async fn rank(
    tx: &mut SqliteConnection,
    space: &str,
    about: &str,
    project: &str,
    new: Option<Priority>,
) -> Result<()> {
    sqlx::query("DELETE FROM priorities WHERE space=? AND about=?")
        .bind(space)
        .bind(about)
        .execute(&mut *tx)
        .await?;
    if let Some(new) = new {
        sqlx::query("INSERT INTO priorities(space,about,project,level) VALUES (?,?,?,?)")
            .bind(space)
            .bind(about)
            .bind(project)
            .bind(new.name())
            .execute(tx)
            .await?;
    }
    Ok(())
}

pub(crate) async fn sorted(tx: &mut SqliteConnection, space: &str) -> Result<Sorted> {
    let chosen: Option<String> = sqlx::query_scalar("SELECT sorted FROM homes WHERE space=?")
        .bind(space)
        .fetch_optional(tx)
        .await?;
    let known = SORTED
        .iter()
        .find(|(_, name)| chosen.as_deref() == Some(name));
    Ok(known.map_or_else(Sorted::default, |(sorted, _)| *sorted))
}

/// What the worker of each phase said or did last, for those that are at work. Words that still come
/// in are read from their beginning.
pub(crate) async fn steps(
    tx: &mut SqliteConnection,
    space: &str,
) -> Result<BTreeMap<String, Step>> {
    let rows: Vec<(String, String, String, String)> = sqlx::query_as(
        "SELECT l.phase, l.kind, l.text, l.at FROM workers w JOIN log_lines l
            ON l.space=w.space AND l.phase=w.phase AND l.n=(SELECT max(n) FROM log_lines m
                WHERE m.space=w.space AND m.phase=w.phase AND m.generation=w.generation
                AND m.goes_on=0 AND m.kind IN ('said','ran','edited'))
        WHERE w.space=? AND w.state='active'",
    )
    .bind(space)
    .fetch_all(tx)
    .await?;
    let steps = rows.into_iter().filter_map(|(phase, kind, text, at)| {
        let kind = LogKind::named(&kind)?;
        Some((phase, Step { kind, text, at }))
    });
    Ok(steps.collect())
}

/// The questions that a Lead answered and the owner looked at.
pub(crate) async fn looked_at(tx: &mut SqliteConnection, space: &str) -> Result<BTreeSet<String>> {
    let rows: Vec<String> = sqlx::query_scalar("SELECT request FROM looked_at WHERE space=?")
        .bind(space)
        .fetch_all(tx)
        .await?;
    Ok(rows.into_iter().collect())
}

impl Store {
    /// The owner says how important something is, or that what stands above it says so. `was` is what
    /// it said itself on screen. It starts nothing and stops nothing.
    pub async fn set_priority(
        &self,
        tap: Tap<'_>,
        of: Ranks<'_>,
        new: Option<Priority>,
        was: Option<Priority>,
    ) -> Result<Tapped<()>> {
        let (table, project, id, touches) = match of {
            Ranks::Project(id) => ("projects", "id", id, Touches::Project(id)),
            Ranks::Initiative(id) => ("initiatives", "project", id, Touches::Initiative(id)),
            Ranks::Task(id) => ("tasks", "project", id, Touches::Around(id)),
        };
        let what = json(&(
            "priority",
            table,
            id,
            new.map(Priority::name),
            was.map(Priority::name),
        ));
        let mut tx = self.write().await?;
        if let Some(earlier) = tap.earlier(&mut tx, &what, touches).await? {
            return Ok(earlier.into());
        }
        let found: Option<(String, Option<String>)> = sqlx::query_as(&format!(
            "SELECT t.{project}, p.level FROM {table} t
            LEFT JOIN priorities p ON p.space=t.space AND p.about=t.id
            WHERE t.space=? AND t.id=?"
        ))
        .bind(tap.space)
        .bind(id)
        .fetch_optional(&mut *tx)
        .await?;
        let Some((project, now)) = found else {
            return Ok(Refusal::Missing.into());
        };
        if now.as_deref() != was.map(Priority::name) {
            return Ok(Refusal::Outdated.into());
        }
        rank(&mut tx, tap.space, id, &project, new).await?;
        tap.record(&mut tx, &what, id, Some(&project)).await?;
        tx.commit().await?;
        Ok(Tapped::Done(()))
    }

    /// The owner chooses what stands first, on all of their devices.
    pub async fn sort_home(&self, tap: Tap<'_>, by: Sorted) -> Result<Tapped<()>> {
        let name = SORTED.iter().find(|(known, _)| *known == by);
        let name = name.expect("every order has a name").1;
        let what = json(&("sort home", name));
        let mut tx = self.write().await?;
        if let Some(earlier) = tap.earlier(&mut tx, &what, Touches::NoWork).await? {
            return Ok(earlier.into());
        }
        sqlx::query(
            "INSERT INTO homes(space,sorted) VALUES (?,?)
            ON CONFLICT(space) DO UPDATE SET sorted=excluded.sorted",
        )
        .bind(tap.space)
        .bind(name)
        .execute(&mut *tx)
        .await?;
        tap.record(&mut tx, &what, name, None).await?;
        tx.commit().await?;
        Ok(Tapped::Done(()))
    }

    /// The owner looked at what the Lead answered to these questions. That decides nothing. All of them
    /// count, or none if the Lead did not answer one.
    pub async fn look_at_answers(&self, tap: Tap<'_>, requests: &[String]) -> Result<Tapped<()>> {
        let what = json(&("looked at", requests));
        let mut tx = self.write().await?;
        if let Some(earlier) = tap.earlier(&mut tx, &what, Touches::NoWork).await? {
            return Ok(earlier.into());
        }
        for request in requests {
            let looked = sqlx::query(
                "INSERT INTO looked_at(space,request) SELECT space,request FROM answers
                WHERE space=? AND request=? AND kind='interpretation'
                ON CONFLICT(space,request) DO UPDATE SET at=at",
            )
            .bind(tap.space)
            .bind(request)
            .execute(&mut *tx)
            .await?;
            if looked.rows_affected() == 0 {
                return Ok(Refusal::Missing.into());
            }
        }
        tap.record(&mut tx, &what, "", None).await?;
        tx.commit().await?;
        Ok(Tapped::Done(()))
    }
}
