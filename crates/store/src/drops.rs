use std::collections::BTreeSet;

use sqlx::{Result, SqliteConnection};

use crate::{
    Store, Worker, artifact_links,
    board::{Board, New, settle, tick},
    came_back,
    commands::{Refusal, Tap, Tapped, Touches},
    holds,
    initiatives::open_for,
    lead_accepts::{Which, not_offered, to_owner},
    rollouts::{self, RolloutEnd, RolloutsOf, watched},
    runs::{Of, cut_off},
    tasks::project_of,
    values::json,
};

const DROPPED: &str = "You dropped the task meanwhile.";

/// The owner drops a task, with what was on screen. Lists come in any order.
#[derive(Clone, Copy, Debug, Default)]
pub struct Dropping<'a> {
    /// The newest approval, or 0.
    pub publication: i64,
    /// The accepted result of the whole task.
    pub result: Option<&'a str>,
    /// The workers that it stops, each phase with its generation.
    pub stops: &'a [(String, i64)],
    /// The tasks that wait for this one, see [`crate::PlanView::waited_for_by`].
    pub waited_for_by: &'a [String],
    pub note: &'a str,
}

/// The owner takes a dropped task up again, with what was on screen.
#[derive(Clone, Copy, Debug, Default)]
pub struct TakingUp<'a> {
    pub publication: i64,
    pub result: Option<&'a str>,
    /// The completed initiative that it opens again, with its version.
    pub opens: Option<(&'a str, i64)>,
}

impl Store {
    /// Drop a task. Its work is kept, and nothing of it can start until it is taken up again. The
    /// Host must stop the workers that this gives.
    pub async fn drop_task(
        &self,
        tap: Tap<'_>,
        task: &str,
        shown: Dropping<'_>,
    ) -> Result<Tapped<Vec<Worker>>> {
        let space = tap.space;
        let note = shown.note.trim();
        let stops: BTreeSet<_> = shown.stops.iter().map(|(id, g)| (&**id, *g)).collect();
        let waited: BTreeSet<_> = shown.waited_for_by.iter().map(String::as_str).collect();
        let what = json(&(
            ("drop", task, shown.publication, shown.result),
            (&stops, &waited, note),
        ));
        let mut tx = self.write().await?;
        if let Some(earlier) = tap.earlier(&mut tx, &what, Touches::Task(task)).await? {
            return Ok(earlier.into());
        }
        let board = Board::read(&mut tx, space).await?;
        let Some(known) = board.find(task) else {
            return Ok(Refusal::Missing.into());
        };
        let working: Vec<(String, i64)> = sqlx::query_as(
            "SELECT w.phase, w.generation FROM workers w JOIN phases p
            ON p.space=w.space AND p.id=w.phase
            WHERE w.space=? AND p.task=? AND w.state='active'",
        )
        .bind(space)
        .bind(task)
        .fetch_all(&mut *tx)
        .await?;
        let working: BTreeSet<_> = working.iter().map(|(id, g)| (&**id, *g)).collect();
        let words = board.words();
        let look = board.look(&words);
        let waiters: BTreeSet<_> = look.waiters(task).map(|known| &*known.id).collect();
        let current = known.dropped.is_none()
            && known.publication == shown.publication
            && known.result() == shown.result
            && (working, waiters) == (stops, waited);
        if !current {
            return Ok(Refusal::Outdated.into());
        }
        if let Some(title) = watched(&mut tx, space, RolloutsOf::Task(task)).await? {
            return Ok(Refusal::FlagIsOpen(title).into());
        }
        let at = tick(&mut tx).await?;
        let cut_off = cancel(&mut tx, tap, task, at, note, None).await?;
        settle(&mut tx, space, &[task], New::DROPPED).await?;
        let project = project_of(&mut tx, space, task).await?;
        if let Some(project) = &project {
            crate::requests_outside::reconsider(&mut tx, space, project, at).await?;
        }
        tap.record(&mut tx, &what, task, project.as_deref()).await?;
        tx.commit().await?;
        Ok(Tapped::Done(cut_off))
    }

    /// Take a dropped task up again. Its work is where it was, and nothing starts by itself. Whatever would let an
    /// agent go on without a tap ended with the drop or ends here, see decision 009.
    pub async fn take_up(
        &self,
        tap: Tap<'_>,
        task: &str,
        shown: TakingUp<'_>,
    ) -> Result<Tapped<()>> {
        let space = tap.space;
        let what = json(&(
            "take up",
            task,
            shown.publication,
            shown.result,
            shown.opens,
        ));
        let mut tx = self.write().await?;
        if let Some(earlier) = tap.earlier(&mut tx, &what, Touches::Around(task)).await? {
            return Ok(earlier.into());
        }
        let board = Board::read(&mut tx, space).await?;
        let Some(known) = board.find(task) else {
            return Ok(Refusal::Missing.into());
        };
        let current = known.dropped.is_some()
            && known.publication == shown.publication
            && known.result() == shown.result;
        if !current || !open_for(&mut tx, space, task, shown.opens).await? {
            return Ok(Refusal::Outdated.into());
        }
        let at = tick(&mut tx).await?;
        sqlx::query(
            "UPDATE drops SET taken_up=?, taken_up_by=?
            WHERE space=? AND task=? AND taken_up IS NULL",
        )
        .bind(at)
        .bind(tap.owner)
        .bind(space)
        .bind(task)
        .execute(&mut *tx)
        .await?;
        crate::flag_ends::changed(&mut tx, space, Some(task), None).await?;
        settle(&mut tx, space, &[task], New::default()).await?;
        let project = project_of(&mut tx, space, task).await?;
        artifact_links::ends_waits(&mut tx, space, task, None, DROPPED).await?;
        came_back::rest(&mut tx, space, task, at).await?;
        starts_no_lead(&mut tx, space, task).await?;
        if let Some(project) = &project {
            crate::requests_outside::reconsider(&mut tx, space, project, at).await?;
        }
        tap.record(&mut tx, &what, task, project.as_deref()).await?;
        tx.commit().await?;
        Ok(Tapped::Done(()))
    }
}

/// Mark a task as dropped and cut its workers off, as if the owner had stopped each. The caller
/// settles it once everything that the same tap drops is marked.
pub(crate) async fn cancel(
    tx: &mut SqliteConnection,
    tap: Tap<'_>,
    task: &str,
    at: i64,
    note: &str,
    initiative: Option<&str>,
) -> Result<Vec<Worker>> {
    crate::draft_rights::end(tx, (tap.space, task), tap.owner).await?;
    // Afterwards the queue has none of them, and the task can come back.
    to_owner(tx, tap.space, Which::OfTask(task), DROPPED).await?;
    holds::mark_work(tx, tap.space, ("t.id", task)).await?;
    sqlx::query("INSERT INTO drops(space,task,at,by,note,initiative) VALUES (?,?,?,?,?,?)")
        .bind(tap.space)
        .bind(task)
        .bind(at)
        .bind(tap.owner)
        .bind(note)
        .bind(initiative)
        .execute(&mut *tx)
        .await?;
    // Nobody has its flag, or the owner would have had to turn that off first.
    let of = RolloutsOf::Task(task);
    rollouts::end(tx, tap.space, of, RolloutEnd::Over, Some(tap.owner), None).await?;
    cut_off(tx, tap.space, Of::Task(task)).await
}

/// What no Lead has read of a task that is taken up goes to the owner. Otherwise a Lead would start for it. It is
/// done here and not with the drop, because an older Orchard can have dropped the task.
async fn starts_no_lead(tx: &mut SqliteConnection, space: &str, task: &str) -> Result<()> {
    sqlx::query(
        "UPDATE requests SET version=version+1, with_lead=0, owner_because=?1
        WHERE space=?2 AND task=?3
        AND id IN (SELECT request FROM lead_queue WHERE space=?2 AND taken=0)",
    )
    .bind(DROPPED)
    .bind(space)
    .bind(task)
    .execute(&mut *tx)
    .await?;
    not_offered(tx, space, task, DROPPED).await
}
