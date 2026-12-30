//! The right to open a draft for one task without a tap, which the owner gives with the approval of its
//! design. It says nothing about starting, accepting, making ready or merging. See decision 014.

use orchard_core::{
    artifact::Who,
    may_create::{Bound, Right},
};
use sqlx::{Result, Row, SqliteConnection};

use crate::{
    Store,
    commands::{Refusal, Tap, Tapped, Touches},
    tasks::project_of,
    values::{from_json, json},
    wishes::{self, CreateRule, Gives, Stops, StoredBound, ToCreate},
};

/// What the owner says yes to beside the design: the place, the kind that opens one there with the digest
/// of how, and the whole sentence.
#[derive(Clone, Copy, Debug)]
pub struct DraftRight<'a> {
    pub bound: &'a Bound,
    pub kind: &'a str,
    pub digest: &'a str,
    pub says: &'a str,
}

/// The newest one of a task, for the page.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DraftRightView {
    pub number: i64,
    pub says: String,
    pub by: String,
    pub at: i64,
}

const KEPT_BEFORE: &str = "This was handed in while pushing or opening a pull request needed a person here, \
    so it stays with you.";

/// Those that count, whatever became of them so far. One that is out of this list never comes back,
/// because each number in it only goes up.
const COUNT: &str = "a.ended_at IS NULL
    AND a.publication=(SELECT max(b.number) FROM publications b WHERE b.space=a.space AND b.task=a.task)
    AND a.revision=(SELECT max(v.number) FROM revisions v WHERE v.space=a.space AND v.task=a.task)
    AND NOT EXISTS (SELECT 1 FROM pauses p JOIN tasks t ON t.space=p.space AND t.project=p.project
        WHERE t.space=a.space AND t.id=a.task AND p.number>a.pause)";

/// The project is paused since before the right was given, so it waits until the project goes on.
const PAUSED: &str = "EXISTS (SELECT 1 FROM pauses p JOIN tasks t ON t.space=p.space
    AND t.project=p.project WHERE t.space=a.space AND t.id=a.task AND p.ended_at IS NULL)";

/// In the transaction that approved the design, for that approval. Every earlier one ends with an
/// approval, also with one that gives none.
pub(crate) async fn give(
    tx: &mut SqliteConnection,
    tap: Tap<'_>,
    task: &str,
    right: DraftRight<'_>,
) -> Result<()> {
    sqlx::query(
        "INSERT INTO draft_rights(space,task,publication,revision,pause,kind,digest,binds,says,set_by,
            set_at)
        SELECT ?1, ?2, (SELECT max(number) FROM publications WHERE space=?1 AND task=?2),
            (SELECT max(number) FROM revisions WHERE space=?1 AND task=?2),
            (SELECT coalesce(max(p.number),0) FROM pauses p JOIN tasks t ON t.space=p.space
                AND t.project=p.project WHERE t.space=?1 AND t.id=?2),
            ?3, ?4, ?5, ?6, ?7, CAST(unixepoch('subsec')*1000 AS INTEGER)",
    )
    .bind(tap.space)
    .bind(task)
    .bind(right.kind)
    .bind(right.digest)
    .bind(json(&StoredBound::from(right.bound)))
    .bind(right.says)
    .bind(tap.owner)
    .execute(tx)
    .await?;
    Ok(())
}

/// The owner takes it back, or said no to a pull request of this task.
pub(crate) async fn end(
    tx: &mut SqliteConnection,
    (space, task): (&str, &str),
    by: &str,
) -> Result<()> {
    sqlx::query(
        "UPDATE draft_rights SET ended_by=?, ended_at=CAST(unixepoch('subsec')*1000 AS INTEGER)
        WHERE space=? AND task=? AND ended_at IS NULL",
    )
    .bind(by)
    .bind(space)
    .bind(task)
    .execute(tx)
    .await?;
    Ok(())
}

/// What a tap that also gives this has to compare. Empty without it, as it was before.
pub(crate) fn told(right: Option<DraftRight<'_>>) -> String {
    right.map_or_else(String::new, |right| json(&("drafts", right.says)))
}

/// Each result that a draft can be opened for now, or that goes onto the one that is open, with its files.
/// Only the newest one of the last phase that changes files, handed in under the same approval, and not
/// sent back. If somebody closed or merged that draft, changed it, or the owner sent something themselves,
/// nothing goes there without them.
pub(crate) async fn due(
    tx: &mut SqliteConnection,
    space: &str,
    task: Option<&str>,
) -> Result<Vec<(ToCreate, String)>> {
    find(tx, space, task, "s.state<>'opened'").await
}

/// What will be due once the draft that is on its way now is open.
pub(crate) async fn due_then(
    tx: &mut SqliteConnection,
    space: &str,
    task: &str,
) -> Result<Vec<(ToCreate, String)>> {
    find(tx, space, Some(task), "0").await
}

/// `keeps` says which states of a sending keep the next one away.
async fn find(
    tx: &mut SqliteConnection,
    space: &str,
    task: Option<&str>,
    keeps: &str,
) -> Result<Vec<(ToCreate, String)>> {
    let rows = sqlx::query(&format!(
        "SELECT p.project, p.task, r.id AS result, r.files, a.number
        FROM draft_rights a
        JOIN phases p ON p.space=a.space AND p.task=a.task AND p.read_only=0
            AND NOT EXISTS (SELECT 1 FROM phases l WHERE l.space=p.space AND l.task=p.task
                AND l.position>p.position AND l.read_only=0
                AND NOT EXISTS (SELECT 1 FROM steps_off x WHERE x.space=l.space AND x.phase=l.id))
            AND NOT EXISTS (SELECT 1 FROM steps_off x WHERE x.space=p.space AND x.phase=p.id)
        JOIN results r ON r.space=p.space AND r.phase=p.id AND r.superseded=0
            AND r.publication=a.publication AND r.decision IS NOT 'sent_back'
        WHERE a.space=?1 AND (?2 IS NULL OR a.task=?2) AND {COUNT} AND NOT {PAUSED}
        AND NOT EXISTS (SELECT 1 FROM phase_facts f JOIN phases b ON b.space=f.space AND b.id=f.phase
            WHERE f.space=p.space AND f.task=p.task AND f.is_first AND b.designs=0
            AND f.started_from IS r.files)
        AND NOT EXISTS (SELECT 1 FROM create_wishes n WHERE n.space=a.space AND n.task=a.task
            AND n.state='declined' AND n.back IS NULL)
        AND NOT EXISTS (SELECT 1 FROM drops d WHERE d.space=a.space AND d.task=a.task
            AND d.taken_up IS NULL)
        AND NOT EXISTS (SELECT 1 FROM sendings s WHERE s.space=a.space AND s.task=a.task
            AND s.state<>'set_aside' AND s.later IS NULL
            AND (s.by_design IS NULL OR {keeps} OR s.files=r.files
                OR s.state='opened' AND (s.stood<>'open' OR s.as_sent=0)))
        ORDER BY r.rowid"
    ))
    .bind(space)
    .bind(task)
    .fetch_all(&mut *tx)
    .await?;
    let mut all = Vec::new();
    for row in &rows {
        let (task, result): (String, String) = (row.try_get("task")?, row.try_get("result")?);
        let one = ToCreate {
            project: row.try_get("project")?,
            needs: needs(tx, space, (&task, &result)).await?,
            task,
            result,
            rule: Gives::Design(row.try_get("number")?),
            wish: None,
            is_new: true,
        };
        all.push((one, row.try_get("files")?));
    }
    Ok(all)
}

/// Why a draft of this result is for a person: a setting of now, or one that ended when the result was
/// there already. The owner lets nothing go by ending it.
pub(crate) async fn needs(
    tx: &mut SqliteConnection,
    space: &str,
    (task, result): (&str, &str),
) -> Result<Option<String>> {
    if let Some(now) = wishes::needs(tx, space, task).await? {
        return Ok(Some(now.says()));
    }
    let before: bool = sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM results WHERE space=? AND id=? AND draft_kept_by IS NOT NULL)",
    )
    .bind(space)
    .bind(result)
    .fetch_one(tx)
    .await?;
    Ok(before.then(|| KEPT_BEFORE.into()))
}

/// The setting with this number does not hold these tasks any more. What is handed in already stays with
/// the owner, also if the Host never came to it.
pub(crate) async fn keep(
    tx: &mut SqliteConnection,
    space: &str,
    number: i64,
    tasks: &[String],
) -> Result<()> {
    sqlx::query(
        "UPDATE results SET draft_kept_by=?1 WHERE space=?2 AND draft_kept_by IS NULL
        AND phase IN (SELECT p.id FROM phases p JOIN draft_rights a ON a.space=p.space AND a.task=p.task
            WHERE p.space=?2 AND p.task IN (SELECT value FROM json_each(?3)))",
    )
    .bind(number)
    .bind(space)
    .bind(json(&tasks))
    .execute(tx)
    .await?;
    Ok(())
}

/// Why this one does nothing now, or `None` if it counts.
pub(crate) async fn rests(
    tx: &mut SqliteConnection,
    space: &str,
    task: &str,
    number: i64,
) -> Result<Option<Stops>> {
    let found: Option<(bool, bool)> = sqlx::query_as(&format!(
        "SELECT {COUNT}, {PAUSED} FROM draft_rights a WHERE a.space=? AND a.task=? AND a.number=?"
    ))
    .bind(space)
    .bind(task)
    .bind(number)
    .fetch_optional(tx)
    .await?;
    Ok(match found {
        Some((true, false)) => None,
        Some((_, true)) => Some(Stops::Paused),
        _ => Some(Stops::RuleEnded),
    })
}

pub(crate) async fn rule(
    tx: &mut SqliteConnection,
    space: &str,
    task: &str,
    number: i64,
) -> Result<Option<CreateRule>> {
    let row = sqlx::query(&format!(
        "SELECT a.* FROM draft_rights a WHERE a.space=? AND a.task=? AND a.number=? AND {COUNT}"
    ))
    .bind(space)
    .bind(task)
    .bind(number)
    .fetch_optional(tx)
    .await?;
    let Some(row) = row else { return Ok(None) };
    let bound: StoredBound = from_json(row.try_get("binds")?)?;
    Ok(Some(CreateRule {
        number,
        kind: row.try_get("kind")?,
        right: Right {
            who: Who::ByItself,
            draft: true,
            words: false,
            bound: bound.into(),
        },
        says: row.try_get("says")?,
        digest: row.try_get("digest")?,
        by: row.try_get("set_by")?,
        at: row.try_get("set_at")?,
    }))
}

/// The one that counts for this task.
pub(crate) async fn view(
    tx: &mut SqliteConnection,
    space: &str,
    task: &str,
) -> Result<Option<DraftRightView>> {
    let row: Option<(i64, String, String, i64)> = sqlx::query_as(&format!(
        "SELECT a.number, a.says, a.set_by, a.set_at FROM draft_rights a
        WHERE a.space=? AND a.task=? AND {COUNT} ORDER BY a.number DESC LIMIT 1"
    ))
    .bind(space)
    .bind(task)
    .fetch_optional(tx)
    .await?;
    Ok(row.map(|(number, says, by, at)| DraftRightView {
        number,
        says,
        by,
        at,
    }))
}

impl Store {
    /// The one that counts for this task now.
    pub async fn draft_right(&self, space: &str, task: &str) -> Result<Option<DraftRightView>> {
        view(&mut *self.0.begin().await?, space, task).await
    }

    /// From now on nothing of this task goes to its place without the owner. What is there stays.
    /// `number` is what they saw.
    pub async fn end_drafts(&self, tap: Tap<'_>, task: &str, number: i64) -> Result<Tapped<()>> {
        let what = json(&("end drafts", task, number));
        let mut tx = self.write().await?;
        if let Some(earlier) = tap.earlier(&mut tx, &what, Touches::Task(task)).await? {
            return Ok(earlier.into());
        }
        let there = view(&mut tx, tap.space, task).await?;
        if there.is_none_or(|one| one.number != number) {
            return Ok(Refusal::Outdated.into());
        }
        end(&mut tx, (tap.space, task), tap.owner).await?;
        let project = project_of(&mut tx, tap.space, task).await?;
        tap.record(&mut tx, &what, task, project.as_deref()).await?;
        tx.commit().await?;
        Ok(Tapped::Done(()))
    }
}
