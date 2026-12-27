//! Whether an artifact contains the changes of the tasks that it is linked to, such as whether what
//! runs somewhere has a merge in it. See [`orchard_core::artifact::Contained`].

use orchard_core::artifact::{ARRIVED, Contained, Contains, LEFT, News, Value};
use serde::{Deserialize, Serialize};
use sqlx::{Result, Row, SqliteConnection, sqlite::SqliteRow};

use crate::{
    Store,
    artifact_links::Link,
    values::{from_json, json},
};

#[derive(Serialize, Deserialize)]
struct Stored {
    version: String,
    is: String,
    says: String,
    link: Option<String>,
    last: Option<bool>,
    asked: bool,
}

/// A change of a task that was merged, which something else can contain.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Change {
    pub task: String,
    /// The commit that has the work since the merge.
    pub version: String,
}

/// The tasks that are not done come first, and then the newest merge. Of finished ones those come
/// later whose last clear answer was a yes, so each gets its turn until then. `?1` is the space and
/// `?2` the artifact.
const CHANGES: &str = "SELECT l.task, s.merged_as FROM artifact_links l
    JOIN sendings s ON s.space=l.space AND s.task=l.task AND s.merged_as IS NOT NULL
    LEFT JOIN plans p ON p.space=l.space AND p.task=l.task
    WHERE l.space=?1 AND l.artifact=?2 AND l.ended IS NULL
    GROUP BY l.task, s.merged_as ORDER BY p.done IS NOT NULL,
        p.done IS NOT NULL AND EXISTS (SELECT 1 FROM artifacts a, json_each(a.contains) c
            WHERE a.space=?1 AND a.id=?2 AND c.value->>'version'=s.merged_as
            AND c.value->>'last'=1),
        max(s.merge) DESC, max(s.rowid) DESC";

/// Part of the condition of [`Store::to_look`]: the task `l.task` is finished, and nobody says now
/// that the artifact `a` contains its change, or that is still new. `?2` is how old it can be then.
/// One that had its yes and is left out since then counts as said, because no look would ask about it.
/// Nobody knows whether one can tell it that nobody ever read.
pub(crate) const STILL_WANTED: &str = "(a.contains IS NOT NULL OR a.digest='')
    AND EXISTS (SELECT 1 FROM sendings s
    WHERE s.space=l.space AND s.task=l.task AND s.merged_as IS NOT NULL
    AND (a.changed_at>?2 OR a.gone OR a.why IS NOT NULL OR NOT EXISTS (SELECT 1 FROM json_each(a.contains) c
        WHERE c.value->>'version'=s.merged_as AND (c.value->>'is'='yes'
            OR c.value->>'asked'=0 AND c.value->>'last'=1))))";

pub(crate) fn to_text(all: Option<&[Contained]>) -> Option<String> {
    let stored = |one: &Contained| Stored {
        version: one.version.clone(),
        is: one.is.name().into(),
        says: one.says.clone(),
        link: one.link.clone(),
        last: one.last,
        asked: one.asked,
    };
    Some(json(&all?.iter().map(stored).collect::<Vec<_>>()))
}

/// As the last reading said it. That can be long ago, see [`Contained::unread`].
pub(crate) fn of(row: &SqliteRow) -> Result<Option<Vec<Contained>>> {
    let Some(text) = row.try_get::<Option<&str>, _>("contains")? else {
        return Ok(None);
    };
    let all: Vec<Stored> = from_json(text)?;
    let read = |one: Stored| {
        let other = || sqlx::Error::Decode("contains has an answer that is none".into());
        Ok(Contained {
            is: Contains::named(&one.is).ok_or_else(other)?,
            version: one.version,
            says: one.says,
            link: one.link,
            last: one.last,
            asked: one.asked,
        })
    };
    all.into_iter().map(read).collect::<Result<_>>().map(Some)
}

async fn changes(tx: &mut SqliteConnection, space: &str, artifact: &str) -> Result<Vec<Change>> {
    let rows: Vec<(String, String)> = sqlx::query_as(CHANGES)
        .bind(space)
        .bind(artifact)
        .fetch_all(tx)
        .await?;
    let change = |(task, version)| Change { task, version };
    Ok(rows.into_iter().map(change).collect())
}

/// Those that `now` has no answer for, with the last clear one. A look asks about a few at a time, and
/// one that it left out is no news once somebody asks about it again.
pub(crate) async fn left_out(
    tx: &mut SqliteConnection,
    (space, artifact): (&str, &str),
    before: &[Contained],
    now: &[Contained],
) -> Result<Vec<Contained>> {
    let mut all: Vec<Contained> = vec![];
    for Change { version, .. } in changes(tx, space, artifact).await? {
        if now.iter().chain(&all).all(|one| one.version != version) {
            let known = before.iter().find(|one| one.version == version);
            all.push(Contained {
                last: known.and_then(|one| one.last),
                asked: false,
                ..Contained::cannot_tell(&version, "The last look did not ask about it.")
            });
        }
    }
    Ok(all)
}

/// The change that this news is about. Only the tasks that made it hear of it.
pub(crate) async fn those_of<'a>(
    tx: &mut SqliteConnection,
    (space, artifact): (&str, &str),
    news: &News,
    links: &'a [Link],
) -> Result<Vec<&'a Link>> {
    let (ARRIVED | LEFT, Some(Value::Text(version))) = (&*news.event, &news.is) else {
        return Ok(links.iter().collect());
    };
    let changes = changes(tx, space, artifact).await?;
    let is_theirs = |link: &&Link| {
        let mut all = changes.iter();
        all.any(|one| one.task == link.task && one.version == *version)
    };
    Ok(links.iter().filter(is_theirs).collect())
}

impl Store {
    /// What the tasks merged that this artifact is linked to.
    pub async fn changes_for(&self, space: &str, artifact: &str) -> Result<Vec<Change>> {
        changes(&mut *self.0.acquire().await?, space, artifact).await
    }
}
