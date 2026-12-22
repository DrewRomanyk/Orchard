use std::collections::BTreeSet;

use orchard_core::{
    RoutePolicy, Trigger,
    delivery::{Line, digest},
    handoff::{Asker, Blocked, Fenced, may_replace},
};
use sqlx::{Executor, Result, Sqlite, SqliteConnection};

use crate::{Store, actions::has_unknown_outcome, comments::take_chosen, events::deliveries};

/// One worker of one phase. Take it from the worker's session, never from its messages.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Worker {
    pub space: String,
    pub phase: String,
    pub generation: i64,
}

/// What a worker can touch. This decides what must be checked before it is replaced.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Reach {
    /// Every outside action goes through [`Store::act`].
    HostOnly,
    /// It also has its own login somewhere, such as a GitHub token.
    OwnLogins,
}

#[derive(Debug, PartialEq, Eq)]
pub enum Replaced {
    /// Start from these files and build the next save on this number. `None` means nothing was
    /// saved. Anything the old worker left after that is unfinished, so set it aside.
    By(Worker, Option<(i64, String)>),
    Blocked(Blocked),
    /// Fence it first, or someone else already replaced it.
    NotFenced,
}

/// Everything the worker has been handed and not yet handled.
#[derive(Debug, PartialEq, Eq)]
pub struct Batch {
    pub ids: Vec<i64>,
    pub digest: Vec<Line>,
}

#[derive(Debug, PartialEq, Eq)]
pub enum Progress {
    /// The save's number. Pass it as `after` next time.
    Saved(i64),
    /// This does not follow the latest save. Nothing changed.
    OutOfOrder,
    /// It names a delivery this worker was not handed or already handled. Nothing changed.
    NotHanded,
    /// An action may or may not have happened. Settle it first. Nothing changed.
    UnknownOutcome,
    Fenced,
}

impl Store {
    /// Start the phase's first worker, once dispatch policy has allowed it.
    ///
    /// `None` means the phase already has one, even if that one is fenced. Then use
    /// [`Store::replace`].
    pub async fn start(&self, space: &str, phase: &str, reach: Reach) -> Result<Option<Worker>> {
        // RETURNING answers before the commit, so commit here. Otherwise a worker whose commit
        // failed would look real.
        let mut tx = self.0.begin_with("BEGIN IMMEDIATE").await?;
        let generation: Option<i64> = sqlx::query_scalar(
            "INSERT INTO workers(space,phase,generation,state,automatic,own_logins)
            SELECT ?1, ?2, 1 + coalesce(max(generation),0), 'active', 0, ?3
            FROM workers WHERE space=?1 AND phase=?2
            ON CONFLICT DO NOTHING RETURNING generation",
        )
        .bind(space)
        .bind(phase)
        .bind(reach == Reach::OwnLogins)
        .fetch_optional(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(generation.map(|generation| Worker {
            space: space.into(),
            phase: phase.into(),
            generation,
        }))
    }

    /// The worker that holds the phase, active or fenced. A Host that restarted finds it here.
    pub async fn holder(&self, space: &str, phase: &str) -> Result<Option<Worker>> {
        // A write lock waits for a cancelled call whose commit is still running.
        let mut tx = self.0.begin_with("BEGIN IMMEDIATE").await?;
        let generation: Option<i64> = sqlx::query_scalar(
            "SELECT generation FROM workers WHERE space=? AND phase=? AND state<>'replaced'",
        )
        .bind(space)
        .bind(phase)
        .fetch_optional(&mut *tx)
        .await?;
        Ok(generation.map(|generation| Worker {
            space: space.into(),
            phase: phase.into(),
            generation,
        }))
    }

    /// Cut a worker off at once. False means it was already fenced or replaced.
    pub async fn fence(&self, worker: &Worker) -> Result<bool> {
        let fenced = sqlx::query(
            "UPDATE workers SET state='fenced'
            WHERE space=? AND phase=? AND generation=? AND state='active'",
        )
        .bind(&worker.space)
        .bind(&worker.phase)
        .bind(worker.generation)
        .execute(&self.0)
        .await?;
        Ok(fenced.rows_affected() == 1)
    }

    /// The runner confirmed that a fenced worker is no longer running.
    pub async fn confirm_stopped(&self, worker: &Worker) -> Result<bool> {
        let stopped = sqlx::query(
            "UPDATE workers SET stopped=1
            WHERE space=? AND phase=? AND generation=? AND state='fenced'",
        )
        .bind(&worker.space)
        .bind(&worker.phase)
        .bind(worker.generation)
        .execute(&self.0)
        .await?;
        Ok(stopped.rows_affected() == 1)
    }

    /// A person looked at what a stopped worker did with its own logins. Not before it stopped,
    /// because it could still do more.
    pub async fn confirm_reviewed(&self, worker: &Worker, person: &str) -> Result<bool> {
        let reviewed = sqlx::query(
            "UPDATE workers SET reviewed_by=?
            WHERE space=? AND phase=? AND generation=? AND state='fenced' AND stopped=1",
        )
        .bind(person)
        .bind(&worker.space)
        .bind(&worker.phase)
        .bind(worker.generation)
        .execute(&self.0)
        .await?;
        Ok(reviewed.rows_affected() == 1)
    }

    /// Hand a fenced worker's phase to a new one. Everything it had not handled moves over.
    ///
    /// `policy` belongs to the account that will run the new worker.
    pub async fn replace(
        &self,
        old: &Worker,
        asker: Asker,
        policy: RoutePolicy,
        reach: Reach,
    ) -> Result<Replaced> {
        let Worker {
            space,
            phase,
            generation,
        } = old;
        let mut tx = self.0.begin_with("BEGIN IMMEDIATE").await?;
        let facts: Option<(bool, bool, bool, bool)> = sqlx::query_as(
            "SELECT own_logins, stopped, reviewed_by IS NOT NULL, automatic
            FROM workers WHERE space=? AND phase=? AND generation=? AND state='fenced'",
        )
        .bind(space)
        .bind(phase)
        .bind(generation)
        .fetch_optional(&mut *tx)
        .await?;
        let Some((own_logins, stopped, reviewed, automatic)) = facts else {
            return Ok(Replaced::NotFenced);
        };
        let fenced = Fenced {
            unknown_outcome: has_unknown_outcome(&mut *tx, space, phase).await?,
            own_logins,
            stopped,
            reviewed,
            automatic,
        };
        let (by_owner, trigger) = match asker {
            Asker::Owner => (true, Trigger::OwnerRequest),
            Asker::Host => (false, Trigger::Replacement),
        };
        if let Err(blocked) = may_replace(fenced, policy.evaluate(trigger), by_owner) {
            return Ok(Replaced::Blocked(blocked));
        }
        // What sent itself to the old account is decided again for the new one.
        sqlx::query(
            "UPDATE workers SET state='replaced' WHERE space=? AND phase=? AND generation=?",
        )
        .bind(space)
        .bind(phase)
        .bind(generation)
        .execute(&mut *tx)
        .await?;
        sqlx::query(
            "UPDATE deliveries SET generation=NULL,
            state=CASE automatic WHEN 1 THEN 'held' ELSE 'pending' END
            WHERE space=? AND phase=? AND state='leased'",
        )
        .bind(space)
        .bind(phase)
        .execute(&mut *tx)
        .await?;
        let new = Worker {
            space: space.clone(),
            phase: phase.clone(),
            generation: generation + 1,
        };
        sqlx::query(
            "INSERT INTO workers(space,phase,generation,state,automatic,own_logins)
            VALUES (?,?,?,'active',?,?)",
        )
        .bind(space)
        .bind(phase)
        .bind(new.generation)
        .bind(!by_owner)
        .bind(reach == Reach::OwnLogins)
        .execute(&mut *tx)
        .await?;
        let save = latest_save(&mut *tx, space, phase).await?;
        tx.commit().await?;
        Ok(Replaced::By(new, save))
    }

    /// Hand over everything outstanding, with the comments that may send themselves. Safe to
    /// repeat. `None` means the worker was fenced.
    ///
    /// `policy` belongs to the account this worker runs on. Nothing sends itself before this
    /// point, so moving a phase to another account always applies that account's setting.
    pub async fn lease(&self, worker: &Worker, policy: RoutePolicy) -> Result<Option<Batch>> {
        let mut tx = self.0.begin_with("BEGIN IMMEDIATE").await?;
        if !is_active(&mut tx, worker).await? {
            return Ok(None);
        }
        let Worker {
            space,
            phase,
            generation,
        } = worker;
        take_chosen(&mut tx, space, phase, policy).await?;
        sqlx::query(
            "UPDATE deliveries SET state='leased', generation=?
            WHERE space=? AND phase=? AND state='pending'",
        )
        .bind(generation)
        .bind(space)
        .bind(phase)
        .execute(&mut *tx)
        .await?;
        let leased = deliveries(&mut *tx, space, phase, "leased", Some(*generation)).await?;
        tx.commit().await?;
        Ok(Some(Batch {
            ids: leased.iter().map(|delivery| delivery.id).collect(),
            digest: digest(&leased),
        }))
    }

    /// Save the files and mark deliveries handled, together or not at all.
    ///
    /// `after` is the save this one builds on, or 0. Repeating a save returns its number.
    pub async fn save(
        &self,
        worker: &Worker,
        after: i64,
        files: &str,
        handled: &[i64],
    ) -> Result<Progress> {
        let handled: BTreeSet<i64> = handled.iter().copied().collect();
        let list: Vec<String> = handled.iter().map(i64::to_string).collect();
        let list = list.join(",");
        let mut tx = self.0.begin_with("BEGIN IMMEDIATE").await?;
        if !is_active(&mut tx, worker).await? {
            return Ok(Progress::Fenced);
        }
        let Worker {
            space,
            phase,
            generation,
        } = worker;
        let latest = latest_save(&mut *tx, space, phase).await?;
        if after != latest.map_or(0, |(number, _)| number) {
            let repeated: bool = sqlx::query_scalar(
                "SELECT EXISTS (SELECT 1 FROM saves WHERE space=? AND phase=? AND number=?
                AND generation=? AND files=? AND handled=?)",
            )
            .bind(space)
            .bind(phase)
            .bind(after + 1)
            .bind(generation)
            .bind(files)
            .bind(&list)
            .fetch_one(&mut *tx)
            .await?;
            return Ok(if repeated {
                Progress::Saved(after + 1)
            } else {
                Progress::OutOfOrder
            });
        }
        if has_unknown_outcome(&mut *tx, space, phase).await? {
            return Ok(Progress::UnknownOutcome);
        }
        sqlx::query(
            "INSERT INTO saves(space,phase,number,generation,files,handled) VALUES (?,?,?,?,?,?)",
        )
        .bind(space)
        .bind(phase)
        .bind(after + 1)
        .bind(generation)
        .bind(files)
        .bind(&list)
        .execute(&mut *tx)
        .await?;
        for id in handled {
            let done = sqlx::query(
                "UPDATE deliveries SET state='done'
                WHERE id=? AND space=? AND phase=? AND generation=? AND state='leased'",
            )
            .bind(id)
            .bind(space)
            .bind(phase)
            .bind(generation)
            .execute(&mut *tx)
            .await?;
            if done.rows_affected() != 1 {
                return Ok(Progress::NotHanded);
            }
        }
        tx.commit().await?;
        Ok(Progress::Saved(after + 1))
    }

    /// The latest save's number and files.
    pub async fn latest_save(&self, space: &str, phase: &str) -> Result<Option<(i64, String)>> {
        latest_save(&self.0, space, phase).await
    }
}

async fn latest_save(
    db: impl Executor<'_, Database = Sqlite>,
    space: &str,
    phase: &str,
) -> Result<Option<(i64, String)>> {
    sqlx::query_as(
        "SELECT number,files FROM saves WHERE space=? AND phase=? ORDER BY number DESC LIMIT 1",
    )
    .bind(space)
    .bind(phase)
    .fetch_optional(db)
    .await
}

/// Check inside the transaction that acts on it, so a fence cannot land in between.
pub(crate) async fn is_active(tx: &mut SqliteConnection, worker: &Worker) -> Result<bool> {
    sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM workers
        WHERE space=? AND phase=? AND generation=? AND state='active')",
    )
    .bind(&worker.space)
    .bind(&worker.phase)
    .bind(worker.generation)
    .fetch_one(tx)
    .await
}
