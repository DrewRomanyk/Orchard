//! A repair spends a try of the original build approval. Taking back the result and
//! reserving the next generation must succeed together, including after a restart.

use super::{Looking, Next, PendingReview, current, may_start, pending};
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

/// The budget tap must include a repair it would release, just like an ordinary retry.
pub(crate) async fn after_budget(
    tx: &mut SqliteConnection,
    space: &str,
    account: &str,
) -> Result<Vec<beforehand::ToStart>> {
    use crate::needs_person::{About, held};
    use orchard_core::{needs_person::Action, review_requests::Owner};
    let mut out = Vec::new();
    let now = sqlx::query_scalar("SELECT CAST(unixepoch('subsec')*1000 AS INTEGER)")
        .fetch_one(&mut *tx)
        .await?;
    for one in current(tx, space, None, now, Looking::Budget).await? {
        if one.account != account
            || !matches!(
                one.next,
                Next::Ask(Owner::BudgetSpent | Owner::BudgetMissing)
            )
            || out
                .iter()
                .any(|s: &beforehand::ToStart| s.phase == one.builder)
            || held(tx, space, Action::Start, About::Phase(&one.builder))
                .await?
                .is_some()
        {
            continue;
        }
        let Some((yes, 1..)) =
            allowance(tx, space, &one.task, &one.builder, one.starts_with).await?
        else {
            continue;
        };
        let Some(step) = yes.begun.iter().find(|s| s.id == one.builder) else {
            continue;
        };
        out.push(beforehand::ToStart {
            task: one.task,
            phase: one.builder,
            account: one.account,
            asks: one.asks,
            signed_in: one.person,
            approval: yes.number,
            at: yes.at,
            exact_models: yes.exact_models,
            same_model: one.same_model,
            follows: step.follows,
            again: true,
            answers: false,
            after_files: false,
            without: yes.without,
            limited: false,
            needs: None,
            paused: false,
            away: false,
        });
    }
    Ok(out)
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
        WHERE NOT f.taken_over AND c.space=? AND a.starts_with=? AND c.phase=? AND c.follows=? ORDER BY f.generation DESC LIMIT 1")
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
    pub previous: String,
    pub taken_over: bool,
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

pub(crate) enum Carry {
    Unrelated,
    Repair,
    Owner,
    Blocked,
}

// The reservation follows a continuation, never an independent start after
// acceptance or a new publication. The last check before launch also reads the source.
pub(crate) async fn carry_repair(
    tx: &mut SqliteConnection,
    old: &Worker,
    order: &Order<'_>,
) -> Result<Carry> {
    let found: Option<(i64, bool)> = sqlx::query_as(
        "SELECT f.seq,f.taken_over FROM review_repairs f JOIN runs r USING(space,phase,generation)
         WHERE f.space=? AND f.phase=? AND f.generation=? AND r.publication=?
         AND NOT EXISTS(SELECT 1 FROM results x WHERE x.space=f.space AND x.phase=f.phase
            AND x.generation=f.generation AND x.decision='accepted')",
    )
    .bind(&old.space)
    .bind(&old.phase)
    .bind(old.generation)
    .bind(order.publication)
    .fetch_optional(&mut *tx)
    .await?;
    let Some((seq, taken)) = found else {
        return Ok(Carry::Unrelated);
    };
    if taken {
        return Ok(Carry::Owner);
    }
    Ok(
        if Box::pin(authorized(tx, old, seq, order.policy, Some(order.account))).await? {
            Carry::Repair
        } else {
            Carry::Blocked
        },
    )
}

/// Use the launch decision for a waiting repair too. The reason explains a refusal,
/// never grants permission. A reset can be in the future, so it is not itself a stop.
pub(crate) async fn repair_stop(
    tx: &mut SqliteConnection,
    space: &str,
    task: &str,
    seq: Option<i64>,
    account: Option<&str>,
) -> Result<Option<&'static str>> {
    let Some(seq) = seq else { return Ok(None) };
    let row=sqlx::query("SELECT a.ended IS NOT NULL AS ended, d.gone OR d.fields->>'state' IS NOT 'open' OR d.fields->>'draft' IS NOT 1 AS closed,
        EXISTS (SELECT 1 FROM pauses z JOIN tasks t ON t.project=z.project AND t.space=z.space
          WHERE t.space=a.space AND t.id=a.task AND z.number>a.pause) AS paused,
        EXISTS (SELECT 1 FROM json_each(iif(json_valid(d.data),d.data,'{}'),'$.conversations') c WHERE c.value->>'id'=q.thread AND c.value->>'resolved'=1) AS resolved,
        NOT EXISTS (SELECT 1 FROM json_each(iif(json_valid(d.data),d.data,'{}'),'$.conversations') c WHERE c.value->>'id'=q.thread
          AND c.value->>'$.request.updated'=q.updated AND c.value->>'outdated'=0) AS edited,
        payer.budget,payer.signed_out IS 1 OR (a.sign_outs IS NOT NULL AND payer.sign_outs<>a.sign_outs) AS signed_out
        FROM review_questions q JOIN review_batches b ON b.space=q.space AND b.id=q.batch
        JOIN review_rights a ON a.number=b.allowed_by
        JOIN sendings s ON s.space=q.space AND s.id=b.sending
        JOIN artifacts d ON d.space=s.space AND d.id=s.artifact
        JOIN review_repairs f ON f.space=q.space AND f.seq=q.seq
        JOIN runs r ON r.space=f.space AND r.phase=f.phase AND r.generation=f.generation
        JOIN accounts payer ON payer.space=r.space AND payer.id=r.account
        WHERE q.space=? AND q.seq=?").bind(space).bind(seq).fetch_one(&mut *tx).await?;
    let one = current(tx, space, Some(task), 0, Looking::Launch(seq))
        .await?
        .pop();
    Ok(Some(if row.try_get("closed")? {
        "The draft is no longer open for repairs."
    } else if row.try_get("paused")? {
        "Pausing the project ended the repair permission."
    } else if row.try_get("resolved")? {
        "The conversation was resolved."
    } else if row.try_get("edited")? {
        "The review request changed."
    } else if row.try_get("signed_out")? {
        "The sign-in changed."
    } else if row.try_get("ended")? {
        "Review permission ended."
    } else if row.try_get::<&str, _>("budget")? == "spent" {
        "The budget is spent."
    } else if row.try_get::<&str, _>("budget")? == "not_set" {
        "No budget is set."
    } else if let Some(one) = one {
        if account.is_some_and(|a| a != one.account) {
            "The repair was approved for another account."
        } else if merging(tx, space, &one.artifact).await? {
            "A merge is already under way."
        } else {
            return Ok(None);
        }
    } else {
        "The review request or its permission changed."
    }))
}

async fn authorized(
    tx: &mut SqliteConnection,
    worker: &Worker,
    seq: i64,
    policy: orchard_core::RoutePolicy,
    next: Option<&str>,
) -> Result<bool> {
    let task: String = sqlx::query_scalar("SELECT task FROM phases WHERE space=? AND id=?")
        .bind(&worker.space)
        .bind(&worker.phase)
        .fetch_one(&mut *tx)
        .await?;
    let Some(one) = current(tx, &worker.space, Some(&task), 0, Looking::Launch(seq))
        .await?
        .pop()
    else {
        return Ok(false);
    };
    let matches:bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM runs r JOIN accounts a ON a.space=r.space AND a.id=r.account
        WHERE r.space=? AND r.phase=? AND r.generation=? AND r.account=? AND EXISTS (SELECT 1 FROM review_rights y WHERE y.number=? AND y.publication=r.publication
            AND y.starts_with=r.approved_by AND (y.known_as IS NULL OR y.known_as=r.allowed_as))
        AND a.budget NOT IN ('spent','not_set'))")
        .bind(&worker.space).bind(&worker.phase).bind(worker.generation).bind(&one.account).bind(one.permission)
        .fetch_one(&mut *tx).await?;
    Ok(matches
        && next.is_none_or(|id| id == one.account)
        && !merging(tx, &worker.space, &one.artifact).await?
        && may_start(tx, &worker.space, &one, policy).await?)
}

impl Store {
    pub async fn repair_history(&self, space: &str, task: &str) -> Result<Vec<RepairHistory>> {
        let rows=sqlx::query("SELECT f.phase,f.generation,b.result AS previous,f.taken_over,b.head, f.attempt, old.decided_at, d.role='owner' AS owner,
          coalesce(n.by_name,n.by_id) AS writer, n.text, a.version AS draft,
          CASE WHEN f.taken_over THEN 'Repair set aside'
               WHEN w.state='active' THEN 'Changing the work'
               WHEN made.id IS NULL AND EXISTS (SELECT 1 FROM requests req WHERE req.space=f.space
                    AND req.phase=f.phase AND req.generation=f.generation AND req.state='open' AND req.blocking)
                    THEN 'Waiting for an answer'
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
                    previous: r.try_get("previous")?,
                    taken_over: r.try_get("taken_over")?,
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

    /// Put the earlier files up for a new decision. The old decision stays in history,
    /// with its original checks and evidence. Nothing here accepts, publishes or starts.
    pub async fn leave_repair(
        &self,
        tap: crate::Tap<'_>,
        task: &str,
        previous: &str,
        generation: i64,
        save: i64,
    ) -> Result<crate::Tapped<()>> {
        use crate::{
            Refusal,
            commands::Touches,
            values::{json, new_id},
        };
        use orchard_core::phase::Status;
        let space = tap.space;
        let what = json(&("leave repair", task, previous, generation, save));
        let mut tx = self.write().await?;
        if let Some(earlier) = tap.earlier(&mut tx, &what, Touches::Task(task)).await? {
            return Ok(earlier.into());
        }
        let Some(old) = Proposal::read(&mut tx, space, previous).await? else {
            return Ok(Refusal::Missing.into());
        };
        let phase = &old.phase;
        let facts = &old.facts;
        if old.task() != task
            || facts.generation != generation
            || facts.save != save
            || old.publication != facts.publication
            || !matches!(facts.status, Status::Stopped | Status::Continue)
            || !initiatives::open_for(&mut tx, space, task, None).await?
        {
            return Ok(Refusal::Outdated.into());
        }
        let worker = Worker {
            space: space.into(),
            phase: phase.clone(),
            generation,
        };
        let Some(old_worker) = workers::fenced(&mut tx, &worker).await? else {
            return Ok(Refusal::Outdated.into());
        };
        if let Err(why) = orchard_core::handoff::may_replace(
            old_worker,
            orchard_core::Disposition::EligibleForDispatch,
            Asker::Owner,
        ) {
            return Ok(Refusal::Handoff(why).into());
        }
        let changed=sqlx::query("UPDATE review_repairs AS f SET taken_over=1
            WHERE f.space=?1 AND f.phase=?2 AND f.generation=?3 AND NOT f.taken_over
            AND EXISTS(SELECT 1 FROM review_questions q JOIN review_batches b ON b.space=q.space AND b.id=q.batch
                JOIN results old ON old.space=b.space AND old.id=b.result AND old.decision='accepted' AND old.superseded
                JOIN phases p ON p.space=old.space AND p.id=old.phase AND old.generation>p.redo_after
                WHERE q.space=f.space AND q.seq=f.seq AND b.result=?4)
            AND NOT EXISTS(SELECT 1 FROM results r WHERE r.space=f.space AND r.phase=f.phase AND r.generation=f.generation)")
            .bind(space).bind(phase).bind(generation).bind(previous).execute(&mut *tx).await?;
        if changed.rows_affected() != 1 {
            return Ok(Refusal::Outdated.into());
        }
        // Sending the restored work back must not revive the repair's scheduled start.
        sqlx::query(
            "UPDATE after_limits SET asked_by=? WHERE space=? AND phase=? AND generation=?
            AND next IS NULL AND asked_by IS NULL AND asks IS NULL",
        )
        .bind(tap.owner)
        .bind(space)
        .bind(phase)
        .bind(generation)
        .execute(&mut *tx)
        .await?;
        let id = new_id(&mut tx, "r").await?;
        sqlx::query(
            "INSERT INTO saves(space,phase,number,generation,files,handled,note)
            VALUES(?,?,?,?,?,'[]','The owner chose the earlier result for review.')",
        )
        .bind(space)
        .bind(phase)
        .bind(save + 1)
        .bind(generation)
        .bind(&old.files)
        .execute(&mut *tx)
        .await?;
        sqlx::query("INSERT INTO results(space,id,phase,generation,save,files,publication,summary,gaps,review,outside,findings,how_to_try)
            SELECT space,?,phase,?,?,files,publication,summary,gaps,review,outside,findings,how_to_try
            FROM results WHERE space=? AND id=?")
            .bind(&id).bind(generation).bind(save+1).bind(space).bind(previous).execute(&mut *tx).await?;
        crate::checks::expect_checks(&mut tx, space, phase, &old.files).await?;
        tap.record(&mut tx, &what, task, facts.is_for.project())
            .await?;
        tx.commit().await?;
        Ok(crate::Tapped::Done(()))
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
        let due = pending(&mut tx, space, Some(&one.task), now).await?;
        if one.next != Next::Repair
            || one.account != order.account
            || &one.asks != order.asks
            || !due.contains(one)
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
        if !yes.on(phase).may_spend {
            return Ok(None);
        }
        let Some(result) = Proposal::read(&mut tx, space, &one.result).await? else {
            return Ok(None);
        };
        if !result.is_accepted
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
        // Reopening retires this version for every conversation. Never let
        // one repair appear to cover a second request that was not in its brief.
        for other in due.iter().filter(|other| {
            other.permission == one.permission && other.seq != one.seq && other.next == Next::Repair
        }) {
            super::refer(
                &mut tx,
                space,
                other,
                orchard_core::review_requests::Owner::AnotherRepair,
            )
            .await?;
        }
        sqlx::query("DELETE FROM review_referrals WHERE space=? AND allowed_by=? AND seq=? AND waiting IS NOT NULL")
            .bind(space).bind(one.permission).bind(one.seq).execute(&mut *tx).await?;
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
        if !spend(&mut tx, &worker, yes.number, left).await? {
            return Ok(None);
        }
        sqlx::query("INSERT INTO review_repairs(space,seq,phase,generation,attempt,at) VALUES (?,?,?,?,?,?)")
            .bind(space).bind(one.seq).bind(phase).bind(worker.generation).bind(yes.tries-left+1).bind(now).execute(&mut *tx).await?;
        let complete:bool=sqlx::query_scalar(
            "SELECT NOT EXISTS (SELECT 1 FROM review_questions q
                JOIN review_batches b ON b.space=q.space AND b.id=q.batch
                LEFT JOIN review_repairs f ON f.space=q.space AND f.seq=q.seq
                LEFT JOIN review_referrals o ON o.space=q.space AND o.allowed_by=b.allowed_by AND o.seq=q.seq
                WHERE q.space=?1 AND q.batch=(SELECT batch FROM review_questions WHERE space=?1 AND seq=?2)
                AND q.ended IS NULL AND NOT EXISTS (SELECT 1 FROM link_news n WHERE n.space=q.space AND n.link=b.link AND n.seq=q.seq AND n.state='dismissed')
                AND (f.seq IS NOT NULL)+(o.seq IS NOT NULL)+(q.action IS NOT NULL AND o.seq IS NULL)<>1)"
        ).bind(space).bind(one.seq).fetch_one(&mut *tx).await?;
        if !complete {
            return Ok(None);
        }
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
          WHERE NOT f.taken_over AND f.space=? AND f.phase=? AND f.generation=?").bind(&worker.space).bind(&worker.phase).bind(worker.generation).fetch_optional(&self.0).await?;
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
            WHERE NOT f.taken_over AND f.space=?1 AND f.phase=?2 AND f.generation=?3
            UNION ALL SELECT s.artifact FROM repair_rechecks c JOIN review_repairs f ON f.space=c.space AND f.seq=c.seq JOIN review_questions q ON q.space=c.space AND q.seq=c.seq
            JOIN review_batches b ON b.space=q.space AND b.id=q.batch JOIN sendings s ON s.space=b.space AND s.id=b.sending
            JOIN review_rights a ON a.number=b.allowed_by
            JOIN runs r ON r.space=c.space AND r.phase=c.phase AND r.generation=c.follows+1 AND r.approved_by=a.starts_with
            WHERE NOT f.taken_over AND c.space=?1 AND c.phase=?2 AND r.generation=?3").bind(&worker.space).bind(&worker.phase).bind(worker.generation).fetch_optional(&self.0).await
    }

    /// A worker may have waited for disk space after taking back the result.
    pub async fn repair_still_allowed(
        &self,
        worker: &Worker,
        policy: orchard_core::RoutePolicy,
    ) -> Result<bool> {
        let mut tx = self.0.begin().await?;
        let found: Option<i64> = sqlx::query_scalar(
            "SELECT f.seq FROM review_repairs f
            WHERE f.space=? AND f.phase=? AND f.generation=?",
        )
        .bind(&worker.space)
        .bind(&worker.phase)
        .bind(worker.generation)
        .fetch_optional(&mut *tx)
        .await?;
        let Some(seq) = found else {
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
        authorized(&mut tx, worker, seq, policy, None).await
    }
}

async fn spend(
    tx: &mut SqliteConnection,
    worker: &Worker,
    approval: i64,
    left: i64,
) -> Result<bool> {
    if left <= 0 {
        return Ok(false);
    }
    let saved=sqlx::query("UPDATE beforehand_phases SET review_rounds=review_rounds+1,
        keep_model=CASE WHEN keep_model IS NOT NULL THEN ? END WHERE number=? AND space=? AND phase=?
        AND retired=0 AND request_stop IS NULL AND unidentified=0")
        .bind(worker.generation).bind(approval).bind(&worker.space).bind(&worker.phase).execute(tx).await?;
    Ok(saved.rows_affected() == 1)
}

#[cfg(test)]
mod tests {
    use super::*;
    use sqlx::{Connection, Executor, sqlite::SqliteConnectOptions};
    async fn database() -> Result<SqliteConnection> {
        let mut db =
            SqliteConnection::connect_with(&SqliteConnectOptions::new().foreign_keys(false))
                .await?;
        db.execute(sqlx::raw_sql(include_str!("schema.sql")))
            .await?;
        Ok(db)
    }

    #[tokio::test]
    async fn the_current_repair_generation_always_needs_the_owner() -> Result<()> {
        let mut db = database().await?;
        db.execute("INSERT INTO review_repairs(space,seq,phase,generation,attempt,at) VALUES('s',1,'build',3,1,1)").await?;
        assert!(needs_acceptance(&mut db, "s", "build", 3).await?);
        assert!(!needs_acceptance(&mut db, "s", "build", 2).await?);
        assert!(!needs_acceptance(&mut db, "s", "review", 3).await?);
        Ok(())
    }

    #[tokio::test]
    async fn a_merge_already_sent_wins_over_a_repair() -> Result<()> {
        let mut db = database().await?;
        db.execute("INSERT INTO artifacts(space,id,kind,theirs,title,version,changed_at) VALUES('s','a','orchard/pull-request','1','Change','v',1)").await?;
        assert!(!merging(&mut db, "s", "a").await?);
        db.execute(r#"INSERT INTO artifact_actions(space,id,artifact,action,input,version,digest,words,state,by,at,operation,decided_by,does,merge_send)
            VALUES ('s','x','a','merge','{}','v','d','{}','running','owner',1,'merge','owner','["merge"]','sent')"#).await?;
        assert!(merging(&mut db, "s", "a").await?);
        Ok(())
    }

    #[tokio::test]
    async fn the_reservation_refuses_to_spend_an_exhausted_try() -> Result<()> {
        let mut db = database().await?;
        let worker = Worker {
            space: "s".into(),
            phase: "build".into(),
            generation: 2,
        };
        db.execute(sqlx::raw_sql(
            "INSERT INTO publications(space,task,number,revision,by) VALUES('s','t',1,1,'owner');
            INSERT INTO lines(space,id,task,number) VALUES('s','change','t',1);
            INSERT INTO phases(space,id,project,task,position,name,purpose,proof,read_only,skills,line)
            VALUES ('s','build','p','t',1,'Build','','',0,'[]','change');
            INSERT INTO beforehand(space,task,at,by,account,publication,revision,plan,tries)
            VALUES ('s','t',1,'owner','a',1,1,0,1);
            INSERT INTO beforehand_phases(space,number,phase) VALUES('s',1,'build')",
        ))
        .await?;
        assert!(!spend(&mut db, &worker, 1, 0).await?);
        assert!(spend(&mut db, &worker, 1, 1).await?);
        let spent: i64 = sqlx::query_scalar("SELECT review_rounds FROM beforehand_phases")
            .fetch_one(&mut db)
            .await?;
        assert_eq!(spent, 1);
        Ok(())
    }
}
