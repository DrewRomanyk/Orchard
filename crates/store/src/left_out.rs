//! The owner goes on without the last phases of a task, if those only read.

use std::collections::BTreeSet;

use orchard_core::point::Point;
use sqlx::{Result, SqliteConnection};

use crate::{
    Store,
    artifact_links::ends_waits,
    board::{Board, New, settle, tick},
    commands::{Refusal, Tap, Tapped, Touches},
    tasks::project_of,
    values::json,
};

/// Why an agent of such a phase waits for nothing any more.
pub(crate) const WENT_ON: &str = "You went on without this phase meanwhile.";
pub(crate) const OPENED: &str = "You opened earlier work again meanwhile.";
pub(crate) const APPROVED: &str = "You approved another brief meanwhile.";

/// The last phases of a task, with the accepted result that is then the one of the whole task.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Rest {
    /// The approval it is for.
    pub publication: i64,
    pub result: String,
    /// All after the phase of that result, in order.
    pub phases: Vec<String>,
    /// The newest [`LeftOut::id`] of the task, also if it was taken back. So a page from before the
    /// owner took it back does not undo that.
    pub last: Option<String>,
}

/// What the owner said. It ends if that result is reopened or a design is approved again.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct LeftOut {
    pub id: String,
    pub rest: Rest,
    pub by: String,
    /// In Unix milliseconds.
    pub at: i64,
    /// Some of its work left this computer, or can have. So it cannot be taken back.
    pub sent: bool,
}

impl Store {
    /// The owner goes on without `rest`, which has to be what [`rest`] gives now. No phase of it
    /// gets a result, so whoever asks for a review of the change finds none.
    pub async fn leave_out(&self, tap: Tap<'_>, task: &str, shown: &Rest) -> Result<Tapped<()>> {
        self.leave_out_after(tap, task, shown, "[]", |_| std::future::ready(true))
            .await
    }

    /// Compare the effects of making an earlier result final before committing the tap.
    pub async fn leave_out_after<F: Future<Output = bool>>(
        &self,
        tap: Tap<'_>,
        task: &str,
        shown: &Rest,
        effects: &str,
        agrees: impl FnOnce(Option<(String, Option<crate::ToCreate>)>) -> F,
    ) -> Result<Tapped<()>> {
        let space = tap.space;
        let phases: BTreeSet<_> = shown.phases.iter().collect();
        let on = (shown.publication, &shown.result, &shown.last);
        let what = json(&("leave out", task, on, &phases));
        let what = if effects == "[]" {
            what
        } else {
            json(&(what, effects))
        };
        let mut tx = self.write().await?;
        if let Some(earlier) = tap.earlier(&mut tx, &what, Touches::Task(task)).await? {
            return Ok(earlier.into());
        }
        let before = crate::wishes::whole(&mut tx, space, task).await?;
        let Some(project) = project_of(&mut tx, space, task).await? else {
            return Ok(Refusal::Missing.into());
        };
        let same = |now: &Rest| {
            let all: BTreeSet<_> = now.phases.iter().collect();
            ((now.publication, &now.result, &now.last), all) == (on, phases)
        };
        if !rest(&mut tx, space, task).await?.as_ref().is_some_and(same) {
            return Ok(Refusal::Outdated.into());
        }
        let at = tick(&mut tx).await?;
        // One tap, one of these.
        sqlx::query(
            "INSERT INTO left_out(space,id,task,result,publication,at,by) VALUES (?,?,?,?,?,?,?)",
        )
        .bind(space)
        .bind(tap.request)
        .bind(task)
        .bind(&shown.result)
        .bind(shown.publication)
        .bind(at)
        .bind(tap.owner)
        .execute(&mut *tx)
        .await?;
        settle(&mut tx, space, &[task], New::default()).await?;
        let ending = crate::wishes::ending(&mut tx, space, task, before).await?;
        if !agrees(ending).await {
            return Ok(Refusal::EffectsChanged.into());
        }
        tap.record(&mut tx, &what, task, Some(&project)).await?;
        tx.commit().await?;
        Ok(Tapped::Done(()))
    }

    /// The owner wants these phases after all. Nothing starts by itself with that.
    pub async fn bring_back(&self, tap: Tap<'_>, task: &str, id: &str) -> Result<Tapped<()>> {
        self.bring_back_with_links(tap, task, id, &Default::default())
            .await
    }

    pub async fn bring_back_with_links(
        &self,
        tap: Tap<'_>,
        task: &str,
        id: &str,
        links: &crate::ApprovalLinks,
    ) -> Result<Tapped<()>> {
        let space = tap.space;
        let what = json(&("bring back", task, id)) + &links.told();
        let mut tx = self.write().await?;
        if let Some(earlier) = tap.earlier(&mut tx, &what, Touches::Task(task)).await? {
            return Ok(earlier.into());
        }
        let now = left_out(&mut tx, space, task).await?;
        let Some(now) = now.filter(|now| now.id == id) else {
            return Ok(Refusal::Outdated.into());
        };
        if now.sent {
            return Ok(Refusal::AlreadySent.into());
        }
        let board = Board::read(&mut tx, space).await?;
        // Somebody can have merged the branch in the owner's folder.
        let known = board.find(task).ok_or(sqlx::Error::RowNotFound)?;
        if known.task(&known.words()).stands(Point::Merged) {
            return Ok(Refusal::AlreadyMerged.into());
        }
        let Some(access) = links.checked(&mut tx, space, task).await? else {
            return Ok(Refusal::Outdated.into());
        };
        let at = tick(&mut tx).await?;
        crate::artifact_access::give(&mut tx, tap, access, at).await?;
        sqlx::query("UPDATE left_out SET taken_back=? WHERE space=? AND id=?")
            .bind(at)
            .bind(space)
            .bind(id)
            .execute(&mut *tx)
            .await?;
        ends_waits(&mut tx, space, task, None, WENT_ON).await?;
        settle(&mut tx, space, &[task], New::default()).await?;
        let project = project_of(&mut tx, space, task).await?;
        tap.record(&mut tx, &what, task, project.as_deref()).await?;
        tx.commit().await?;
        Ok(Tapped::Done(()))
    }
}

/// What the owner can go on without now: every phase that is left, if each only reads and nobody
/// works on one or waits for an answer about it. Then the accepted files are the same either way. Never
/// on a design alone, because it has no files.
pub(crate) async fn rest(
    tx: &mut SqliteConnection,
    space: &str,
    task: &str,
) -> Result<Option<Rest>> {
    let phases: Vec<(String, i64, Option<String>, bool)> = sqlx::query_as(
        "SELECT f.phase, f.publication, (SELECT r.id FROM results r WHERE r.space=f.space
            AND r.phase=f.phase AND r.decision='accepted' AND r.superseded=0),
        p.read_only AND NOT (f.active OR f.proposed OR f.open_question OR f.left_out)
        FROM phase_facts f JOIN phases p ON p.space=f.space AND p.id=f.phase
        WHERE f.space=?1 AND f.task=?2 AND p.designs=0 AND NOT EXISTS (SELECT 1 FROM drops d
            WHERE d.space=?1 AND d.task=?2 AND d.taken_up IS NULL)
        ORDER BY f.position",
    )
    .bind(space)
    .bind(task)
    .fetch_all(&mut *tx)
    .await?;
    let done = phases
        .iter()
        .take_while(|(_, _, result, _)| result.is_some());
    let (done, left) = phases.split_at(done.count());
    let Some((_, publication, Some(result), _)) = done.last() else {
        return Ok(None);
    };
    if left.is_empty() || !left.iter().all(|(.., can)| *can) {
        return Ok(None);
    }
    Ok(Some(Rest {
        publication: *publication,
        result: result.clone(),
        phases: left.iter().map(|(phase, ..)| phase.clone()).collect(),
        last: sqlx::query_scalar(
            "SELECT id FROM left_out WHERE space=? AND task=? ORDER BY at DESC LIMIT 1",
        )
        .bind(space)
        .bind(task)
        .fetch_optional(tx)
        .await?,
    }))
}

/// What the owner went on without, if that still counts.
pub(crate) async fn left_out(
    tx: &mut SqliteConnection,
    space: &str,
    task: &str,
) -> Result<Option<LeftOut>> {
    type Row = (String, i64, String, String, i64, bool);
    let row: Option<Row> = sqlx::query_as(
        "SELECT o.id, o.publication, o.result, o.by, o.at, EXISTS (SELECT 1 FROM sendings s
            WHERE s.space=o.space AND s.result=o.result AND NOT (s.state IN ('half','set_aside')
                AND s.branch_there='no' AND s.request_there='no'))
        FROM left_out_now o WHERE o.space=? AND o.task=?",
    )
    .bind(space)
    .bind(task)
    .fetch_optional(&mut *tx)
    .await?;
    let Some((id, publication, result, by, at, sent)) = row else {
        return Ok(None);
    };
    let phases = sqlx::query_scalar(
        "SELECT phase FROM phase_facts WHERE space=? AND task=? AND left_out ORDER BY position",
    )
    .bind(space)
    .bind(task)
    .fetch_all(tx)
    .await?;
    Ok(Some(LeftOut {
        rest: Rest {
            publication,
            result,
            phases,
            last: Some(id.clone()),
        },
        id,
        by,
        at,
        sent,
    }))
}

/// What a tap that ends it has to compare. Empty without one, as it was before there were any.
pub(crate) fn ends(shown: Option<&str>) -> String {
    shown.map_or_else(String::new, |id| json(&("ends", id)))
}

/// Whether what the owner saw is what counts now, for a tap that brings back what they had left out. If it also
/// goes back to earlier work, it says `why`. None of that starts anything, so no later phase goes on by itself with
/// what it waited for.
pub(crate) async fn back_to_earlier(
    tx: &mut SqliteConnection,
    space: &str,
    task: &str,
    (shown, why): (Option<&str>, Option<&str>),
) -> Result<bool> {
    let now = left_out(tx, space, task).await?;
    if now.as_ref().map(|now| &*now.id) != shown {
        return Ok(false);
    }
    if let Some(why) = shown.map(|_| WENT_ON).or(why) {
        ends_waits(tx, space, task, None, why).await?;
    }
    Ok(true)
}
