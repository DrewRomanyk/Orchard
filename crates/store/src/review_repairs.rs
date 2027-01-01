//! A repair spends a try of the original build approval. Taking back the result and
//! reserving the next generation must succeed together, including after a restart.

use super::{Next, PendingReview, current, may_start, pending};
use crate::{
    OfKind, Order, Store, Worker,
    beforehand::{self, Beforehand},
    holds, initiatives, left_out,
    results::{self, Proposal},
    workers,
};
use orchard_core::{
    beforehand::{Decision, Moment},
    handoff::Asker,
};
use sqlx::{Result, Row, SqliteConnection};

pub(super) async fn allowance(
    tx: &mut SqliteConnection,
    space: &str,
    task: &str,
    phase: &str,
    number: i64,
) -> Result<Option<(Beforehand, i64)>> {
    let Some(yes) = beforehand::read(tx, space, Some(task)).await?.remove(task) else {
        return Ok(None);
    };
    if yes.number != number
        || yes.ended.is_some()
        || yes.working.is_some()
        || yes.decision(Moment::Retry) != Decision::Start
        || !yes.on(phase).may_spend
    {
        return Ok(None);
    }
    let Some(builder) = yes
        .begun
        .iter()
        .find(|p| p.id == phase && p.is_change && p.over && !p.unidentified)
    else {
        return Ok(None);
    };
    let left = yes.tries - builder.used;
    Ok(Some((yes, left)))
}

pub(crate) async fn merging(
    tx: &mut SqliteConnection,
    space: &str,
    artifact: &str,
) -> Result<bool> {
    let waiting: bool = sqlx::query_scalar(&format!(
        "SELECT EXISTS(SELECT 1 FROM artifact_actions WHERE space=?1 AND artifact IN {same}
            AND state='running' AND merge_send='waiting') OR EXISTS(
            SELECT 1 FROM artifacts WHERE space=?1 AND id IN {same} AND (queue_seen IS NOT NULL
              OR fields->>'in_queue'=1 OR fields->>'auto_merge'=1))",
        same = holds::SAME
    ))
    .bind(space)
    .bind(artifact)
    .fetch_one(&mut *tx)
    .await?;
    Ok(waiting
        || holds::waiting(tx, space, artifact).await?
        || holds::under_way(
            tx,
            space,
            artifact,
            ("orchard/pull-request", &OfKind::default()),
        )
        .await?)
}

/// Applies to both a tap and a rule, even on another card for the same change.
/// Only a fresh acceptance of the work in the draft lifts this stop.
pub(crate) async fn changing(
    tx: &mut SqliteConnection,
    space: &str,
    artifact: &str,
) -> Result<bool> {
    changing_after(tx, space, artifact, None).await
}

/// Only work_when can supply the matching sending and final result of a preview.
pub(crate) async fn changing_after(
    tx: &mut SqliteConnection,
    space: &str,
    artifact: &str,
    preview: Option<&(String, String)>,
) -> Result<bool> {
    sqlx::query_scalar(&format!("SELECT EXISTS (
        SELECT 1 FROM review_repairs f JOIN review_questions q ON q.space=f.space AND q.seq=f.seq
        JOIN review_batches b ON b.space=q.space AND b.id=q.batch
        JOIN sendings old ON old.space=b.space AND old.id=b.sending
        WHERE f.space=?1 AND old.artifact IN {} AND NOT EXISTS (
            SELECT 1 FROM sendings s JOIN artifacts a ON a.space=s.space AND a.id=s.artifact AND a.version=s.commit_id
            JOIN results r ON r.space=s.space AND r.phase=f.phase AND r.files=s.files AND r.generation>=f.generation
                AND NOT r.superseded AND (r.decision='accepted' OR (s.id=?3 AND r.id=?4 AND r.decision IS NULL))
            WHERE s.space=old.space AND s.task=old.task AND s.artifact=old.artifact AND s.line=old.line
                AND s.later IS NULL AND s.state='opened' AND s.as_sent AND s.verified
                AND (s.id=?3 OR EXISTS (
                    SELECT 1 FROM sending_results sr JOIN task_results t ON t.space=sr.space AND t.result=sr.result
                    WHERE sr.space=s.space AND sr.sending=s.id AND sr.commit_id=s.commit_id
                    AND t.task=s.task AND t.line=s.line AND t.files=s.files AND NOT t.is_out))))",holds::SAME))
        .bind(space).bind(artifact).bind(preview.map(|p|&p.0)).bind(preview.map(|p|&p.1)).fetch_one(tx).await
}

/// A repair's outcome always goes back to a person. A standing acceptance rule
/// cannot tell whether a review request was addressed.
pub(crate) async fn needs_acceptance(
    tx: &mut SqliteConnection,
    space: &str,
    phase: &str,
    generation: i64,
) -> Result<bool> {
    sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM review_repairs WHERE space=? AND phase=? AND generation=?)",
    )
    .bind(space)
    .bind(phase)
    .bind(generation)
    .fetch_one(tx)
    .await
}

/// A repeat review must not inherit permission from a different draft or an owner tap.
/// No row means that this start has nothing to do with a repair.
pub(crate) async fn recheck(
    tx: &mut SqliteConnection,
    space: &str,
    number: i64,
    phase: &str,
    follows: i64,
) -> Result<Option<(String, bool)>> {
    sqlx::query_as("SELECT old.artifact, a.ended IS NULL AND EXISTS(
        SELECT 1 FROM sendings s JOIN artifacts d ON d.space=s.space AND d.id=s.artifact
          AND d.version=s.commit_id AND d.fields->>'draft'=1 AND d.fields->>'state'='open'
          AND NOT d.gone AND d.why IS NULL AND d.kept=d.looks AND d.hold IN ('none','no')
        JOIN artifact_links l ON l.space=s.space AND l.id=b.link AND l.task=a.task AND l.artifact=d.id AND l.ended IS NULL AND l.confirmed
        JOIN results r ON r.space=f.space AND r.phase=f.phase AND r.generation=f.generation
          AND r.decision='accepted' AND NOT r.superseded AND r.publication=a.publication
        WHERE s.space=a.space AND s.task=a.task AND s.by_design=a.draft AND s.artifact=old.artifact
          AND s.state='opened' AND s.stood='open' AND s.later IS NULL AND s.as_sent AND s.is_draft
          AND s.verified AND s.by_us AND NOT s.let_be AND s.unsure_since IS NULL)
        FROM repair_rechecks c JOIN review_repairs f ON f.space=c.space AND f.seq=c.seq
        JOIN review_questions q ON q.space=c.space AND q.seq=c.seq
        JOIN review_batches b ON b.space=q.space AND b.id=q.batch
        JOIN review_rights a ON a.number=b.allowed_by JOIN sendings old ON old.space=b.space AND old.id=b.sending
        WHERE c.space=? AND a.starts_with=? AND c.phase=? AND c.follows=? ORDER BY f.generation DESC LIMIT 1")
        .bind(space).bind(number).bind(phase).bind(follows).fetch_optional(tx).await
}

/// The owner can accept despite a failed check or review. That choice alone
/// must never tell the reviewer that the repair was verified.
pub(super) async fn checked(
    tx: &mut SqliteConnection,
    space: &str,
    task: &str,
    phase: &str,
    files: &str,
    seq: i64,
) -> Result<orchard_core::review_requests::Progress> {
    use crate::checks::CheckState;
    use orchard_core::{request_checks::Stands, review_requests::Progress};
    let checks = crate::checks::required_checks(tx, space, phase, files).await?;
    let outside = crate::request_checks::of_result(tx, space, task, phase).await?;
    let reviewed: bool = sqlx::query_scalar(
        "SELECT NOT EXISTS (
            SELECT 1 FROM repair_rechecks c JOIN phases p ON p.space=c.space AND p.id=c.phase
            WHERE c.space=? AND c.seq=? AND p.review AND NOT EXISTS (
                SELECT 1 FROM results r WHERE r.space=c.space AND r.phase=c.phase
                  AND r.generation>c.follows AND r.files=? AND NOT r.superseded
                  AND r.decision='accepted' AND r.review='clear' AND json_array_length(r.outside)=0))")
        .bind(space).bind(seq).bind(files).fetch_one(tx).await?;
    Ok(
        if !reviewed
            || outside.doubt().is_some()
            || checks.iter().any(|(_, state, _)| {
                !matches!(
                    state,
                    CheckState::Pass | CheckState::Waiting | CheckState::Running
                )
            })
        {
            Progress::UnconfirmedRepair
        } else if outside == Stands::Waits
            || checks
                .iter()
                .any(|(_, state, _)| *state != CheckState::Pass)
        {
            Progress::Evaluating
        } else {
            Progress::Repaired
        },
    )
}

pub struct RepairHistory {
    pub phase: String,
    pub generation: i64,
    pub accepted_at: String,
    pub owner: bool,
    pub head: String,
    pub attempt: i64,
    pub writer: String,
    pub request: String,
    pub state: String,
    pub draft: Option<String>,
}

impl Store {
    pub async fn repair_history(&self, space: &str, task: &str) -> Result<Vec<RepairHistory>> {
        let rows=sqlx::query("SELECT f.phase,f.generation,b.head, f.attempt, old.decided_at, d.role='owner' AS owner,
          coalesce(n.by_name,n.by_id) AS writer, n.text, a.version AS draft,
          CASE WHEN w.state='active' THEN 'Changing the work'
               WHEN made.id IS NULL THEN 'Repair stopped'
               WHEN made.files=old.files THEN 'No change'
               WHEN made.superseded OR made.decision='sent_back' THEN 'Set aside'
               WHEN made.decision='accepted' THEN 'New work accepted'
               ELSE 'New work proposed' END AS state
          FROM review_repairs f
          JOIN workers w ON w.space=f.space AND w.phase=f.phase AND w.generation=f.generation
          JOIN review_questions q ON q.space=f.space AND q.seq=f.seq
          JOIN review_batches b ON b.space=q.space AND b.id=q.batch
          JOIN results old ON old.space=f.space AND old.id=b.result
          JOIN result_decisions d ON d.space=f.space AND d.result=old.id
          JOIN artifact_news n ON n.space=f.space AND n.seq=f.seq
          JOIN sendings s ON s.space=b.space AND s.id=b.sending
          LEFT JOIN artifacts a ON a.space=s.space AND a.id=s.artifact AND a.gone=0 AND a.why IS NULL AND a.fields->>'draft'=1 AND a.fields->>'state'='open'
          LEFT JOIN results made ON made.space=f.space AND made.phase=f.phase AND made.generation=f.generation
          WHERE f.space=? AND s.task=? ORDER BY f.at DESC,f.seq DESC").bind(space).bind(task).fetch_all(&self.0).await?;
        rows.into_iter()
            .map(|r| {
                Ok(RepairHistory {
                    phase: r.try_get("phase")?,
                    generation: r.try_get("generation")?,
                    accepted_at: r.try_get("decided_at")?,
                    owner: r.try_get("owner")?,
                    head: r.try_get("head")?,
                    attempt: r.try_get("attempt")?,
                    writer: r.try_get("writer")?,
                    request: r.try_get("text")?,
                    state: r.try_get("state")?,
                    draft: r.try_get("draft")?,
                })
            })
            .collect()
    }

    pub async fn begin_review_repair(
        &self,
        space: &str,
        one: &PendingReview,
        order: Order<'_>,
        now: i64,
    ) -> Result<Option<Worker>> {
        let mut tx = self.write().await?;
        let phase = &one.builder;
        if one.next != Next::Repair
            || one.account != order.account
            || &one.asks != order.asks
            || !pending(&mut tx, space, Some(&one.task), now)
                .await?
                .contains(one)
            || !may_start(&mut tx, space, one, order.policy).await?
            || !initiatives::open_for(&mut tx, space, &one.task, None).await?
            || !left_out::back_to_earlier(&mut tx, space, &one.task, &one.result, None).await?
        {
            return Ok(None);
        }
        let Some((yes, left)) =
            allowance(&mut tx, space, &one.task, phase, one.starts_with).await?
        else {
            return Ok(None);
        };
        let Some(result) = Proposal::read(&mut tx, space, &one.result).await? else {
            return Ok(None);
        };
        if left <= 0
            || !result.is_accepted
            || result.phase != *phase
            || result.generation != result.facts.generation
            || Some(&result.files) != result.facts.files.as_ref()
            || result.publication != order.publication
            || !results::open_later(&mut tx, space, phase).await?.is_empty()
        {
            return Ok(None);
        }
        let later = results::later(&mut tx, space, phase).await?;
        if later
            .iter()
            .any(|(_, running, _, accepted)| *running || accepted.is_none())
        {
            return Ok(None);
        }
        for (id, ..) in &later {
            if !yes
                .begun
                .iter()
                .any(|p| p.id == *id && p.over && !p.unidentified)
            {
                return Ok(None);
            }
            let saved=sqlx::query("UPDATE beforehand_phases SET follows=(SELECT max(generation) FROM workers WHERE space=?1 AND phase=?2)
                WHERE space=?1 AND phase=?2 AND number=?3 AND retired=0 AND unidentified=0 AND request_stop IS NULL")
                .bind(space).bind(id).bind(yes.number).execute(&mut *tx).await?;
            if saved.rows_affected() != 1 {
                return Ok(None);
            }
        }
        result.withdraw(&mut tx, space, &later).await?;
        let Ok(facts) = workers::startable(&mut tx, space, phase, &order).await? else {
            return Ok(None);
        };
        let old = Worker {
            space: space.into(),
            phase: phase.clone(),
            generation: result.generation,
        };
        let workers::Next::Handed(handed) =
            workers::hand_over(&mut tx, &old, Asker::Approval, &order, facts).await?
        else {
            return Ok(None);
        };
        if handed.files != result.files {
            return Ok(None);
        }
        let worker = handed.worker;
        sqlx::query("UPDATE runs SET approved_by=?, allowed_as=(SELECT known_as FROM review_rights WHERE number=?)
            WHERE space=? AND phase=? AND generation=?")
            .bind(yes.number).bind(one.permission).bind(space).bind(phase).bind(worker.generation).execute(&mut *tx).await?;
        sqlx::query(
            "UPDATE beforehand_phases SET review_rounds=review_rounds+1,
            keep_model=CASE WHEN keep_model IS NOT NULL THEN ? END WHERE number=? AND phase=?",
        )
        .bind(worker.generation)
        .bind(yes.number)
        .bind(phase)
        .execute(&mut *tx)
        .await?;
        sqlx::query("INSERT INTO review_repairs(space,seq,phase,generation,attempt,at) VALUES (?,?,?,?,?,?)")
            .bind(space).bind(one.seq).bind(phase).bind(worker.generation).bind(yes.tries-left+1).bind(now).execute(&mut *tx).await?;
        for (id, ..) in &later {
            sqlx::query(
                "INSERT INTO repair_rechecks(space,seq,phase,follows)
                SELECT space,?,phase,follows FROM beforehand_phases WHERE number=? AND phase=?",
            )
            .bind(one.seq)
            .bind(yes.number)
            .bind(id)
            .execute(&mut *tx)
            .await?;
        }
        tx.commit().await?;
        Ok(Some(worker))
    }

    /// Only this generation receives the request, as outside content in its brief.
    pub async fn repair_request(&self, worker: &Worker) -> Result<Option<crate::ReviewToAssess>> {
        let found: Option<(String,String)> = sqlx::query_as("SELECT coalesce(n.place,''),q.conversation FROM review_repairs f
          JOIN review_questions q ON q.space=f.space AND q.seq=f.seq JOIN artifact_news n ON n.space=f.space AND n.seq=f.seq
          WHERE f.space=? AND f.phase=? AND f.generation=?").bind(&worker.space).bind(&worker.phase).bind(worker.generation).fetch_optional(&self.0).await?;
        found
            .map(|(place, comments)| {
                Ok(crate::ReviewToAssess {
                    number: 1,
                    place,
                    comments: crate::values::from_json(&comments)?,
                })
            })
            .transpose()
    }

    pub async fn repair_artifact(&self, worker: &Worker) -> Result<Option<String>> {
        sqlx::query_scalar("SELECT s.artifact FROM review_repairs f JOIN review_questions q ON q.space=f.space AND q.seq=f.seq
            JOIN review_batches b ON b.space=q.space AND b.id=q.batch JOIN sendings s ON s.space=b.space AND s.id=b.sending
            WHERE f.space=?1 AND f.phase=?2 AND f.generation=?3
            UNION ALL SELECT s.artifact FROM repair_rechecks c JOIN review_questions q ON q.space=c.space AND q.seq=c.seq
            JOIN review_batches b ON b.space=q.space AND b.id=q.batch JOIN sendings s ON s.space=b.space AND s.id=b.sending
            JOIN review_rights a ON a.number=b.allowed_by
            JOIN runs r ON r.space=c.space AND r.phase=c.phase AND r.generation=c.follows+1 AND r.approved_by=a.starts_with
            WHERE c.space=?1 AND c.phase=?2 AND r.generation=?3").bind(&worker.space).bind(&worker.phase).bind(worker.generation).fetch_optional(&self.0).await
    }

    /// A worker may have waited for disk space after taking back the result.
    pub async fn repair_still_allowed(
        &self,
        worker: &Worker,
        policy: orchard_core::RoutePolicy,
    ) -> Result<bool> {
        let mut tx = self.0.begin().await?;
        let found:Option<(i64,String)>=sqlx::query_as("SELECT f.seq,p.task FROM review_repairs f JOIN phases p ON p.space=f.space AND p.id=f.phase
            WHERE f.space=? AND f.phase=? AND f.generation=?").bind(&worker.space).bind(&worker.phase).bind(worker.generation).fetch_optional(&mut *tx).await?;
        let Some((seq, task)) = found else {
            let number:i64=sqlx::query_scalar("SELECT coalesce(approved_by,0) FROM runs WHERE space=? AND phase=? AND generation=?")
                .bind(&worker.space).bind(&worker.phase).bind(worker.generation).fetch_one(&mut *tx).await?;
            let Some((artifact, true)) = recheck(
                &mut tx,
                &worker.space,
                number,
                &worker.phase,
                worker.generation - 1,
            )
            .await?
            else {
                return Ok(false);
            };
            return Ok(!merging(&mut tx, &worker.space, &artifact).await?
                && policy.evaluate(
                    orchard_core::Trigger::ReviewRequest,
                    orchard_core::Pace::Runs,
                ) == orchard_core::Disposition::EligibleForDispatch);
        };
        let Some(one) = current(&mut tx, &worker.space, Some(&task), 0, Some(seq))
            .await?
            .pop()
        else {
            return Ok(false);
        };
        Ok(!merging(&mut tx, &worker.space, &one.artifact).await?
            && may_start(&mut tx, &worker.space, &one, policy).await?)
    }
}
