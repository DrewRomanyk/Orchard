use std::collections::BTreeSet;

use orchard_core::delivery::{Line, digest};
use sqlx::{Executor, Result, Sqlite, SqliteConnection};

use crate::{Store, actions::has_unknown_outcome, events::deliveries};

/// One worker of one phase. Take it from the worker's session, never from its messages.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Worker {
    pub space: String,
    pub phase: String,
    pub generation: i64,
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
    /// Start the phase's worker. `None` means it already has one, even if that one is fenced.
    pub async fn start(&self, space: &str, phase: &str) -> Result<Option<Worker>> {
        let generation: Option<i64> = sqlx::query_scalar(
            "INSERT INTO workers(space,phase,generation,state)
            SELECT ?1, ?2, 1 + coalesce(max(generation),0), 'active'
            FROM workers WHERE space=?1 AND phase=?2
            ON CONFLICT DO NOTHING RETURNING generation",
        )
        .bind(space)
        .bind(phase)
        .fetch_optional(&self.0)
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

    /// Hand over everything outstanding. Safe to repeat. `None` means the worker was fenced.
    pub async fn lease(&self, worker: &Worker) -> Result<Option<Batch>> {
        let mut tx = self.0.begin_with("BEGIN IMMEDIATE").await?;
        if !is_active(&mut tx, worker).await? {
            return Ok(None);
        }
        let Worker {
            space,
            phase,
            generation,
        } = worker;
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
