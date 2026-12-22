use sqlx::Result;

use crate::{
    Store,
    workers::{Worker, is_active},
};

/// What a worker may do. The store refuses the other role's operations.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Role {
    /// It works on one phase of a task.
    Phase,
    /// It answers questions for one project.
    Lead,
}

impl Store {
    /// Give a worker its token, once. `hash` is the token's SHA-256 in lowercase hex.
    ///
    /// False means it is no longer active or already has one.
    pub async fn admit(&self, worker: &Worker, hash: &str) -> Result<bool> {
        let mut tx = self.write().await?;
        if !is_active(&mut tx, worker).await? {
            return Ok(false);
        }
        let admitted = sqlx::query(
            "INSERT INTO worker_sessions(hash,space,phase,generation) VALUES (?,?,?,?)
            ON CONFLICT(space,phase,generation) DO NOTHING",
        )
        .bind(hash)
        .bind(&worker.space)
        .bind(&worker.phase)
        .bind(worker.generation)
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(admitted.rows_affected() == 1)
    }

    /// The worker behind a token. `None` once that worker is fenced.
    pub async fn admitted(&self, hash: &str) -> Result<Option<(Worker, Role)>> {
        let found: Option<(String, String, i64, bool)> = sqlx::query_as(
            "SELECT s.space, s.phase, s.generation, p.task IS NULL FROM worker_sessions s
            JOIN workers w USING(space,phase,generation)
            JOIN phases p ON p.space=s.space AND p.id=s.phase
            WHERE s.hash=? AND w.state='active'",
        )
        .bind(hash)
        .fetch_optional(&self.0)
        .await?;
        Ok(found.map(|(space, phase, generation, leads)| {
            let worker = Worker {
                space,
                phase,
                generation,
            };
            (worker, if leads { Role::Lead } else { Role::Phase })
        }))
    }
}
