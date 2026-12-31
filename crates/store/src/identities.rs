//! How a project looks, the key that it gives its tasks, and their numbers. Everybody gets one of these
//! without being asked, and the owner can change it.

use std::collections::{BTreeMap, BTreeSet};

use orchard_core::identity::{COLORS, ICONS, least_used, suggest_key};
use serde::Serialize;
use sqlx::{Error, Result, SqliteConnection};

use crate::{
    Store,
    commands::{Refusal, Tap, Tapped, Touches},
    values::json,
};

/// What the owner can choose. The Host checks each part before it comes here.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Identity {
    /// One of [`ICONS`].
    pub icon: String,
    /// Shown in the place of the icon.
    pub emoji: Option<String>,
    /// `#rrggbb`
    pub color: String,
    pub key: String,
}

impl Store {
    /// The owner changes how a project looks and what its tasks are called. `was` is what the screen
    /// showed. The old key goes on finding its tasks, and no other project ever gets it.
    pub async fn set_identity(
        &self,
        tap: Tap<'_>,
        project: &str,
        new: &Identity,
        was: &Identity,
    ) -> Result<Tapped<()>> {
        let space = tap.space;
        let what = json(&("identity", project, new, was));
        let mut tx = self.write().await?;
        let touches = Touches::Project(project);
        if let Some(earlier) = tap.earlier(&mut tx, &what, touches).await? {
            return Ok(earlier.into());
        }
        let now: Option<Row> = sqlx::query_as(
            "SELECT project, icon, emoji, color, key FROM identities WHERE space=? AND project=?",
        )
        .bind(space)
        .bind(project)
        .fetch_optional(&mut *tx)
        .await?;
        let Some((_, now)) = now.map(read) else {
            return Ok(Refusal::Missing.into());
        };
        // An emoji and its fallback icon are one choice. Only compare and replace
        // fields the owner changed. A stale no-op is still no confirmation.
        let mark = new.icon != was.icon || new.emoji != was.emoji;
        let color = new.color != was.color;
        let key = new.key != was.key;
        if (mark && (was.icon != now.icon || was.emoji != now.emoji))
            || (color && was.color != now.color)
            || (key && was.key != now.key)
            || (new == was && now != *was)
        {
            return Ok(Refusal::Outdated.into());
        }
        let mut new = new.clone();
        if !mark {
            new.icon = now.icon;
            new.emoji = now.emoji;
        }
        if !color {
            new.color = now.color;
        }
        if !key {
            new.key = now.key;
        }
        let taken: Option<(Option<String>, Option<String>, bool)> = sqlx::query_as(
            "SELECT k.project, j.name, i.key IS NOT NULL FROM project_keys k
            LEFT JOIN projects j ON j.space=k.space AND j.id=k.project
            LEFT JOIN identities i ON i.space=k.space AND i.key=k.key
            WHERE k.space=? AND k.key=?",
        )
        .bind(space)
        .bind(&new.key)
        .fetch_optional(&mut *tx)
        .await?;
        match taken {
            None => take_key(&mut tx, space, project, &new.key).await?,
            // It can have one back that it had before.
            Some((of, ..)) if of.as_deref() == Some(project) => {}
            Some((_, by, now)) => {
                let key = new.key.clone();
                return Ok(Refusal::KeyTaken { key, by, now }.into());
            }
        }
        sqlx::query(
            "UPDATE identities SET icon=?, emoji=?, color=?, key=? WHERE space=? AND project=?",
        )
        .bind(&new.icon)
        .bind(&new.emoji)
        .bind(&new.color)
        .bind(&new.key)
        .bind(space)
        .bind(project)
        .execute(&mut *tx)
        .await?;
        tap.record(&mut tx, &what, project, Some(project)).await?;
        tx.commit().await?;
        Ok(Tapped::Done(()))
    }

    /// The task with this number in the project that has this key or had it, archived or not.
    pub async fn task_called(&self, space: &str, key: &str, number: i64) -> Result<Option<String>> {
        sqlx::query_scalar(
            "SELECT t.id FROM project_keys k JOIN tasks t ON t.space=k.space AND t.project=k.project
            WHERE k.space=? AND k.key=? AND t.number=?",
        )
        .bind(space)
        .bind(key)
        .bind(number)
        .fetch_optional(&self.0)
        .await
    }
}

async fn take_key(tx: &mut SqliteConnection, space: &str, project: &str, key: &str) -> Result<()> {
    sqlx::query("INSERT INTO project_keys(space,key,project) VALUES (?,?,?)")
        .bind(space)
        .bind(key)
        .bind(project)
        .execute(tx)
        .await?;
    Ok(())
}

/// The first identity of a project, as different from the others as possible.
pub(crate) async fn give(
    tx: &mut SqliteConnection,
    space: &str,
    project: &str,
    name: &str,
) -> Result<()> {
    let taken: Vec<String> = sqlx::query_scalar("SELECT key FROM project_keys WHERE space=?")
        .bind(space)
        .fetch_all(&mut *tx)
        .await?;
    let looks: Vec<(String, String)> =
        sqlx::query_as("SELECT icon, color FROM identities WHERE space=?")
            .bind(space)
            .fetch_all(&mut *tx)
            .await?;
    let (icons, colors): (Vec<_>, Vec<_>) = looks.into_iter().unzip();
    let key = suggest_key(name, &BTreeSet::from_iter(taken));
    take_key(tx, space, project, &key).await?;
    sqlx::query("INSERT INTO identities(space,project,icon,color,key) VALUES (?,?,?,?,?)")
        .bind(space)
        .bind(project)
        .bind(least_used(&ICONS, &icons))
        .bind(least_used(&COLORS, &colors))
        .bind(key)
        .execute(tx)
        .await?;
    Ok(())
}

/// The number for the next task of a project. Nobody gets it again, also not once the task is gone.
pub(crate) async fn next_number(
    tx: &mut SqliteConnection,
    space: &str,
    project: &str,
) -> Result<i64> {
    sqlx::query_scalar(
        "UPDATE identities SET tasks=tasks+1 WHERE space=? AND project=? RETURNING tasks",
    )
    .bind(space)
    .bind(project)
    .fetch_one(tx)
    .await
}

/// Projects and tasks from before there were keys and numbers get theirs, in the order in which they were
/// made. What has one keeps it.
pub(crate) async fn fill(tx: &mut SqliteConnection) -> Result<()> {
    let without: Vec<(String, String, String)> = sqlx::query_as(
        "SELECT space, id, name FROM projects j WHERE NOT EXISTS
            (SELECT 1 FROM identities i WHERE i.space=j.space AND i.project=j.id) ORDER BY j.rowid",
    )
    .fetch_all(&mut *tx)
    .await?;
    for (space, project, name) in without {
        give(tx, &space, &project, &name).await?;
    }
    for statement in [
        "UPDATE tasks SET number=n.number FROM (
            SELECT t.rowid AS row, i.tasks + row_number()
                OVER (PARTITION BY t.space, t.project ORDER BY t.rowid) AS number
            FROM tasks t JOIN identities i ON i.space=t.space AND i.project=t.project
            WHERE t.number IS NULL) n
        WHERE tasks.rowid=n.row",
        "UPDATE identities SET tasks=n.last FROM (
            SELECT space, project, max(number) AS last FROM tasks GROUP BY space, project) n
        WHERE identities.space=n.space AND identities.project=n.project AND n.last>identities.tasks",
    ] {
        sqlx::query(statement).execute(&mut *tx).await?;
    }
    Ok(())
}

type Row = (String, String, Option<String>, String, String);

fn read((project, icon, emoji, color, key): Row) -> (String, Identity) {
    let identity = Identity {
        icon,
        emoji,
        color,
        key,
    };
    (project, identity)
}

/// The identity of each project with the keys that it had before.
type All = BTreeMap<String, (Identity, Vec<String>)>;

pub(crate) async fn all(tx: &mut SqliteConnection, space: &str) -> Result<All> {
    let rows: Vec<Row> =
        sqlx::query_as("SELECT project, icon, emoji, color, key FROM identities WHERE space=?")
            .bind(space)
            .fetch_all(&mut *tx)
            .await?;
    let rows = rows.into_iter().map(read);
    let mut all: All = rows
        .map(|(id, identity)| (id, (identity, vec![])))
        .collect();
    let keys: Vec<(String, String)> = sqlx::query_as(
        "SELECT project, key FROM project_keys WHERE space=? AND project IS NOT NULL ORDER BY rowid",
    )
    .bind(space)
    .fetch_all(tx)
    .await?;
    for (project, key) in keys {
        if let Some((identity, earlier)) = all.get_mut(&project)
            && identity.key != key
        {
            earlier.push(key);
        }
    }
    Ok(all)
}

pub(crate) fn of(all: &All, project: &str) -> Result<(Identity, Vec<String>)> {
    all.get(project).cloned().ok_or(Error::RowNotFound)
}
