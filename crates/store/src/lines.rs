//! The changes of a task. Each has steps of its own that build it, one accepted result and one pull
//! request that counts. The data calls one a line, because a change there is anything that happened. See
//! decision 024.

use std::collections::{BTreeMap, BTreeSet};

use orchard_core::{
    line::{self, Becomes, Change, Had},
    merging::Place,
};
use sqlx::{Result, SqliteConnection};

use crate::{
    Store,
    board::Board,
    commands::Refusal,
    values::{json, new_id},
};

/// Whatever was built and sent for a task from before there were lines is of the one change that it always
/// had, which [`crate::rebuild::lines`] makes. A row that names one already keeps it.
pub(crate) async fn from_before(
    tx: &mut SqliteConnection,
    is_there: impl Fn(&str) -> bool,
) -> Result<()> {
    for old in [
        // They were about the whole task.
        "INDEX IF EXISTS sent_once",
        "INDEX IF EXISTS one_wish",
        "TRIGGER IF EXISTS drafts_accepted",
        "TRIGGER IF EXISTS drafts_left_out",
        "TRIGGER IF EXISTS drafts_insert",
        "TRIGGER IF EXISTS draft_yes_sent_back",
        "TRIGGER IF EXISTS draft_yes_brought_back",
        // This is no news of any task, and would put all of them on top of the list.
        "TRIGGER IF EXISTS sendings_update",
        "TRIGGER IF EXISTS create_wishes_update",
        // Nothing here moves to another change, but it had none.
        "TRIGGER IF EXISTS a_step_stays_with_its_change",
        "TRIGGER IF EXISTS a_pull_request_stays_with_its_change",
        "TRIGGER IF EXISTS a_wish_stays_with_its_change",
    ] {
        sqlx::query(&format!("DROP {old}"))
            .execute(&mut *tx)
            .await?;
    }
    for (table, its) in [
        (
            "phases",
            "UPDATE phases SET line=task||'-1' WHERE line IS NULL AND task IS NOT NULL AND designs=0",
        ),
        (
            "sendings",
            "UPDATE sendings SET line=coalesce((SELECT p.line FROM results r
                    JOIN phases p ON p.space=r.space AND p.id=r.phase
                    WHERE r.space=sendings.space AND r.id=sendings.result), task||'-1')
                WHERE line IS NULL",
        ),
        (
            "create_wishes",
            "UPDATE create_wishes SET line=coalesce((SELECT p.line FROM phases p
                    WHERE p.space=create_wishes.space AND p.id=create_wishes.phase), task||'-1')
                WHERE line IS NULL",
        ),
    ] {
        if is_there(table) {
            sqlx::query(its).execute(&mut *tx).await?;
        }
    }
    Ok(())
}

/// Another change of this task, after those that it has. Gives its ID.
pub(crate) async fn add(tx: &mut SqliteConnection, space: &str, task: &str) -> Result<String> {
    // A line is never deleted, so no ID comes twice.
    sqlx::query_scalar(
        "INSERT INTO lines(space,id,task,number)
        SELECT ?1, ?2||'-'||(count(*)+1), ?2, coalesce(max(number),0)+1 FROM lines
        WHERE space=?1 AND task=?2 RETURNING id",
    )
    .bind(space)
    .bind(task)
    .fetch_one(tx)
    .await
}

/// The change that this result is the work of. `None` if there is no such result, or it is a design.
pub(crate) async fn of_result(
    tx: &mut SqliteConnection,
    space: &str,
    result: &str,
) -> Result<Option<String>> {
    let line: Option<Option<String>> = sqlx::query_scalar(
        "SELECT p.line FROM results r JOIN phases p ON p.space=r.space AND p.id=r.phase
        WHERE r.space=? AND r.id=?",
    )
    .bind(space)
    .bind(result)
    .fetch_optional(tx)
    .await?;
    Ok(line.flatten())
}

/// The change that this pull request is of, if that is one of this task.
pub(crate) async fn of_sending(
    tx: &mut SqliteConnection,
    space: &str,
    (task, id): (&str, &str),
) -> Result<Option<String>> {
    sqlx::query_scalar("SELECT line FROM sendings WHERE space=? AND task=? AND id=?")
        .bind(space)
        .bind(task)
        .bind(id)
        .fetch_optional(tx)
        .await
}

/// Where the change of this pull request is among those of its task, and the title of the one that it
/// waits for. `version` is the commit that is there now. See [`Place`].
pub(crate) async fn place(
    tx: &mut SqliteConnection,
    (space, artifact): (&str, &str),
    version: &str,
) -> Result<(Place, String)> {
    let rows: Vec<(String, bool, Option<String>, Option<String>, bool, bool)> = sqlx::query_as(
        "WITH own AS (SELECT c.line FROM changes_of_artifacts c WHERE c.space=?1 AND c.artifact=?2
            -- Nobody linked it yet.
            UNION SELECT s.line FROM sendings s WHERE s.space=?1 AND s.commit_id=?3 AND ?3<>''
                AND s.artifact IS NULL),
        -- If somebody else put another commit there, what was sent last says it.
        it AS (SELECT l.*, (SELECT s.stands_on FROM sendings s WHERE s.space=l.space AND s.line=l.id
                ORDER BY s.commit_id=?3 DESC, s.rowid DESC LIMIT 1) AS built_on
            FROM own JOIN lines l ON l.space=?1 AND l.id=own.line)
        SELECT it.task, it.out_by IS NOT NULL, b.id, b.title, it.built_on IS NOT NULL,
            EXISTS (SELECT 1 FROM sendings s JOIN task_results t ON t.space=s.space AND t.line=s.line
                AND t.files=s.files WHERE s.space=it.space AND s.line=b.id AND s.commit_id=it.built_on
                AND s.state='opened' AND s.later IS NULL)
        -- Revising a design cannot remove a commit that already went into the upper pull request.
        FROM it LEFT JOIN lines b ON b.space=it.space AND b.task=it.task AND b.id<>it.id
            AND (b.id=it.stands_on OR EXISTS (SELECT 1 FROM sendings lower
                WHERE lower.space=it.space AND lower.line=b.id AND lower.commit_id=it.built_on))",
    )
    .bind(space)
    .bind(artifact)
    .bind(version)
    .fetch_all(&mut *tx)
    .await?;
    let board = match rows.iter().any(|(_, _, below, ..)| below.is_some()) {
        true => Some(Board::read(tx, space).await?),
        false => None,
    };
    let places = rows
        .into_iter()
        .map(|(task, is_out, below, title, brings, same)| {
            let merged = |below| {
                let board = board.as_ref();
                board.is_some_and(|board| board.merged_lines(&task).contains(below))
            };
            let place = Place::of(is_out, below.as_ref().map(merged), brings.then_some(same));
            (place, title.unwrap_or_default())
        });
    // Two changes can have one pull request, and then what stops one of them stops it.
    let order = |place| match place {
        Place::OnOpen => 0,
        Place::Out => 1,
        Place::OnAnother => 2,
        Place::Free => 3,
    };
    let first = places.min_by_key(|(place, _)| order(*place));
    Ok(first.unwrap_or_default())
}

/// The change that this wish is for, if that is one of this task.
pub(crate) async fn of_wish(
    tx: &mut SqliteConnection,
    space: &str,
    (task, id): (&str, &str),
) -> Result<Option<String>> {
    sqlx::query_scalar("SELECT line FROM create_wishes WHERE space=? AND task=? AND id=?")
        .bind(space)
        .bind(task)
        .bind(id)
        .fetch_optional(tx)
        .await
}

/// The changes of a task in the order in which they are built, without those that the design left out.
pub(crate) async fn of_task(
    tx: &mut SqliteConnection,
    space: &str,
    task: &str,
) -> Result<Vec<String>> {
    sqlx::query_scalar(
        "SELECT id FROM lines WHERE space=? AND task=? AND out_by IS NULL ORDER BY number",
    )
    .bind(space)
    .bind(task)
    .fetch_all(tx)
    .await
}

/// One change of the design as it was on screen, with the line that goes on with it, or `None` for a new
/// one.
pub type ChangeShown = (String, Option<String>);

/// What the owner read about the changes of the design that they approve.
#[derive(Clone, Copy, Debug, Default)]
pub struct ChangesShown<'a> {
    /// In the order of the design. Empty if it names none.
    pub named: &'a [ChangeShown],
    /// The lines on which nobody works any more, in any order.
    pub out: &'a [String],
    /// What the owner went on without in those that are not merged, see [`crate::LeftOut`]. It ends with
    /// this.
    pub left_out: &'a [String],
}

/// What an approval of this revision makes of the changes of its task.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Named {
    pub changes: Vec<Change>,
    /// The line of each of them, or `None` for a new one.
    pub lines: Vec<Option<String>>,
    pub out: Vec<String>,
    /// The line that no design named before, and that the first change goes on with.
    pub goes_on: Option<String>,
    /// Those of the lines that are there already and merged. Nothing more is built for them.
    pub merged: Vec<String>,
}

/// What a tap says about them. Empty without any, as it was before a design could name some.
pub(crate) fn told(shown: ChangesShown<'_>) -> String {
    if shown.named.is_empty() && shown.left_out.is_empty() {
        return String::new();
    }
    let out: BTreeSet<_> = shown.out.iter().collect();
    let left_out: BTreeSet<_> = shown.left_out.iter().collect();
    json(&("changes", shown.named, out, left_out))
}

/// Reads the changes that this revision names, beside those that are there. The error says what is wrong
/// with the design.
pub(crate) async fn named(
    tx: &mut SqliteConnection,
    space: &str,
    (task, revision): (&str, i64),
) -> Result<std::result::Result<Named, String>> {
    let design: String =
        sqlx::query_scalar("SELECT text FROM revisions WHERE space=? AND task=? AND number=?")
            .bind(space)
            .bind(task)
            .bind(revision)
            .fetch_one(&mut *tx)
            .await?;
    let changes = match line::named(&design) {
        Ok(changes) => changes,
        Err(why) => return Ok(Err(why)),
    };
    let rows: Vec<(String, Option<String>, bool)> = sqlx::query_as(
        "SELECT id, name, out_by IS NOT NULL FROM lines WHERE space=? AND task=? ORDER BY number",
    )
    .bind(space)
    .bind(task)
    .fetch_all(&mut *tx)
    .await?;
    // Most tasks have one change that nobody named, and nothing about it depends on what is merged.
    if changes.is_empty() && rows.len() == 1 {
        return Ok(Ok(Named {
            changes,
            lines: vec![],
            out: vec![],
            goes_on: None,
            merged: vec![],
        }));
    }
    let board = Board::read(tx, space).await?;
    let merged_now = board.merged_lines(task);
    let had: Vec<_> = rows
        .iter()
        .map(|(id, name, is_out)| Had {
            id,
            name: name.as_deref(),
            is_merged: merged_now.contains(id),
            is_out: *is_out,
        })
        .collect();
    let named = line::becomes(&changes, &had).map(
        |Becomes {
             lines,
             out,
             goes_on,
         }| {
            let own = |id: &str| id.to_owned();
            Named {
                lines: lines.into_iter().map(|id| id.map(own)).collect(),
                out: out.into_iter().map(own).collect(),
                goes_on: goes_on.map(own),
                changes: vec![],
                merged: vec![],
            }
        },
    );
    let merged = rows.into_iter().map(|(id, ..)| id);
    let merged = merged.filter(|id| merged_now.contains(id)).collect();
    Ok(named.map(|named| Named {
        changes,
        merged,
        ..named
    }))
}

impl Store {
    /// What the page shows beside the tap that approves this revision, or what is wrong with it.
    pub async fn changes_named(
        &self,
        space: &str,
        task: &str,
        revision: i64,
    ) -> Result<std::result::Result<Named, String>> {
        named(&mut *self.0.begin().await?, space, (task, revision)).await
    }
}

/// The same for the tap itself, if the owner saw exactly this. Ask it before the approval is saved: a
/// result whose last steps were left out counts only under the one before.
pub(crate) async fn as_shown(
    tx: &mut SqliteConnection,
    space: &str,
    of: (&str, i64),
    shown: ChangesShown<'_>,
) -> Result<std::result::Result<Named, Refusal>> {
    let now = match named(tx, space, of).await? {
        Ok(now) => now,
        Err(why) => return Ok(Err(Refusal::Changes(why))),
    };
    let names = now.changes.iter().map(|one| one.name.clone());
    let list: Vec<ChangeShown> = names.zip(now.lines.iter().cloned()).collect();
    let mut out = shown.out.to_vec();
    out.sort();
    out.dedup();
    let mut is_out = now.out.clone();
    is_out.sort();
    if list != shown.named || is_out != out {
        return Ok(Err(Refusal::Outdated));
    }
    Ok(Ok(now))
}

/// Writes them down with the approval `publication`. Gives the changes that are new or come back, which
/// nobody worked on until now.
pub(crate) async fn approve(
    tx: &mut SqliteConnection,
    space: &str,
    (task, publication): (&str, i64),
    now: Named,
) -> Result<Vec<String>> {
    if now.changes.is_empty() {
        return Ok(Vec::new());
    }
    // What is merged stays as it was, also what the owner went on without. An approval ends that for the
    // others, because it holds only for the one that it was said under.
    sqlx::query(
        "UPDATE left_out SET publication=?3 WHERE space=?1 AND task=?2 AND taken_back IS NULL
        AND publication=(SELECT max(number) FROM publications WHERE space=?1 AND task=?2 AND number<?3)
        AND result IN (SELECT r.id FROM results r JOIN phases p ON p.space=r.space AND p.id=r.phase
            WHERE r.space=?1 AND p.line IN (SELECT value FROM json_each(?4)))",
    )
    .bind(space)
    .bind(task)
    .bind(publication)
    .bind(json(&now.merged))
    .execute(&mut *tx)
    .await?;
    sqlx::query(
        "UPDATE phases SET place=position
        WHERE space=? AND task=? AND place IS NULL AND line IS NOT NULL",
    )
    .bind(space)
    .bind(task)
    .execute(&mut *tx)
    .await?;
    for id in &now.out {
        sqlx::query("UPDATE lines SET out_by=? WHERE space=? AND id=?")
            .bind(publication)
            .bind(space)
            .bind(id)
            .execute(&mut *tx)
            .await?;
    }
    let mut ids: BTreeMap<&str, String> = BTreeMap::new();
    let mut added = Vec::new();
    for (change, line) in now.changes.iter().zip(&now.lines) {
        let id = match line {
            Some(id) => id.clone(),
            None => {
                let id = add(tx, space, task).await?;
                copy_steps(tx, space, task, &id).await?;
                id
            }
        };
        let was_out: bool =
            sqlx::query_scalar("SELECT out_by IS NOT NULL FROM lines WHERE space=? AND id=?")
                .bind(space)
                .bind(&id)
                .fetch_one(&mut *tx)
                .await?;
        if line.is_none() || was_out {
            added.push(id.clone());
        }
        let below = change.stands_on.as_deref().map(|on| &ids[on]);
        sqlx::query(
            "UPDATE lines SET name=?, title=?, stands_on=?, out_by=NULL WHERE space=? AND id=?",
        )
        .bind(&change.name)
        .bind(&change.title)
        .bind(below)
        .bind(space)
        .bind(&id)
        .execute(&mut *tx)
        .await?;
        ids.insert(&change.name, id);
    }
    let order: Vec<_> = now.changes.iter().map(|one| &ids[&*one.name]).collect();
    lay_out(tx, space, task, &order).await?;
    Ok(added)
}

/// The steps of these changes on which somebody can work, each with its newest worker.
pub(crate) async fn to_start(
    tx: &mut SqliteConnection,
    space: &str,
    lines: &[String],
) -> Result<Vec<(String, i64)>> {
    sqlx::query_as(
        "SELECT phase, coalesce(generation,0) FROM phase_facts WHERE space=?1
        AND line IN (SELECT value FROM json_each(?2)) AND accepted=0 AND left_out=0 ORDER BY position",
    )
    .bind(space)
    .bind(json(&lines))
    .fetch_all(tx)
    .await
}

/// The steps of the workflow once more, for a change that is new. Each is as the task got it when it was
/// made, whatever its pack says since.
async fn copy_steps(tx: &mut SqliteConnection, space: &str, task: &str, line: &str) -> Result<()> {
    let first: Vec<String> = sqlx::query_scalar(
        "SELECT id FROM phases WHERE space=?1 AND task=?2 AND line=?2||'-1' ORDER BY position",
    )
    .bind(space)
    .bind(task)
    .fetch_all(&mut *tx)
    .await?;
    for step in first {
        let id = new_id(tx, "p").await?;
        sqlx::query(
            "INSERT INTO phases(space,id,project,task,position,name,purpose,proof,read_only,skills,
                review,part_of,shares_agent,line,place)
            SELECT space,?1,project,task,
                (SELECT max(position)+1 FROM phases WHERE space=?2 AND task=p.task),
                name,purpose,proof,read_only,skills,review,part_of,shares_agent,?3,place
            FROM phases p WHERE space=?2 AND id=?4",
        )
        .bind(&id)
        .bind(space)
        .bind(line)
        .bind(&step)
        .execute(&mut *tx)
        .await?;
    }
    Ok(())
}

/// The changes in the order in which they are built, and their steps after each other. First comes what
/// the design does not name any more because it is merged, and last what it left out.
async fn lay_out(
    tx: &mut SqliteConnection,
    space: &str,
    task: &str,
    order: &[&String],
) -> Result<()> {
    let order = json(&order);
    // Both numbers are there only once, so everything moves away first.
    for sql in [
        "UPDATE lines SET number=number+100000 WHERE space=?1 AND task=?2 AND ?3=?3",
        "UPDATE lines SET number=n.new FROM (SELECT l.id, row_number() OVER (ORDER BY
                iif(o.key IS NULL, iif(l.out_by IS NULL, 0, 2), 1), o.key, l.number) AS new
            FROM lines l LEFT JOIN json_each(?3) o ON o.value=l.id
            WHERE l.space=?1 AND l.task=?2) n
        WHERE lines.space=?1 AND lines.id=n.id",
        "UPDATE phases SET position=position+100000 WHERE space=?1 AND task=?2 AND ?3=?3",
        "UPDATE phases SET position=n.new FROM (SELECT p.id, row_number() OVER (ORDER BY
                coalesce(l.number,0), p.position) AS new
            FROM phases p LEFT JOIN lines l ON l.space=p.space AND l.id=p.line
            WHERE p.space=?1 AND p.task=?2) n
        WHERE phases.space=?1 AND phases.id=n.id",
    ] {
        let sql = sqlx::query(sql).bind(space).bind(task).bind(&order);
        sql.execute(&mut *tx).await?;
    }
    Ok(())
}
