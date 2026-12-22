use orchard_core::delivery::{Line, digest};
use sqlx::{Result, SqliteConnection};

use crate::{Store, events::deliveries};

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
}

/// Check inside the transaction that acts on it, so a fence cannot land in between.
async fn is_active(tx: &mut SqliteConnection, worker: &Worker) -> Result<bool> {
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
