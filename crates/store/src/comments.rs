use orchard_core::{
    Disposition, RoutePolicy, Trigger,
    delivery::{AUTOMATIC_BATCHES, written_by_a_person},
};
use sqlx::Result;

use crate::Store;

impl Store {
    /// Let this person's future comments send themselves where policy allows it.
    pub async fn choose(&self, space: &str, connection: &str, author: &str) -> Result<()> {
        sqlx::query(
            "INSERT INTO chosen_people(space,connection,author,since)
            SELECT ?,?,?,coalesce(max(seq),0) FROM events WHERE true ON CONFLICT DO NOTHING",
        )
        .bind(space)
        .bind(connection)
        .bind(author)
        .execute(&self.0)
        .await?;
        Ok(())
    }

    /// Stop that. Comments no worker has taken yet go back to waiting for the owner.
    pub async fn unchoose(&self, space: &str, connection: &str, author: &str) -> Result<()> {
        let mut tx = self.0.begin_with("BEGIN IMMEDIATE").await?;
        sqlx::query("DELETE FROM chosen_people WHERE space=? AND connection=? AND author=?")
            .bind(space)
            .bind(connection)
            .bind(author)
            .execute(&mut *tx)
            .await?;
        sqlx::query(
            "UPDATE deliveries SET state='held', automatic=0
            WHERE state='pending' AND automatic=1 AND batch IS NULL AND space=?1 AND seq IN (
                SELECT seq FROM events WHERE space=?1 AND connection=?2 AND author=?3)",
        )
        .bind(space)
        .bind(connection)
        .bind(author)
        .execute(&mut *tx)
        .await?;
        tx.commit().await
    }

    /// The owner sends the held changes they were shown, and nothing that arrived since.
    ///
    /// Returns how many were sent now. `policy` belongs to the account that runs the phase.
    pub async fn send_shown(
        &self,
        space: &str,
        phase: &str,
        shown: &[i64],
        policy: RoutePolicy,
    ) -> Result<u64> {
        if policy.evaluate(Trigger::OwnerRequest) != Disposition::EligibleForDispatch {
            return Ok(0);
        }
        let mut tx = self.0.begin_with("BEGIN IMMEDIATE").await?;
        let mut sent = 0;
        for id in shown {
            sent += sqlx::query(
                "UPDATE deliveries SET state='pending'
                WHERE id=? AND space=? AND phase=? AND state='held'",
            )
            .bind(id)
            .bind(space)
            .bind(phase)
            .execute(&mut *tx)
            .await?
            .rows_affected();
        }
        tx.commit().await?;
        Ok(sent)
    }

    /// Send held comments from chosen people, where policy allows it. Safe to repeat, so the
    /// Host calls it after recording and again after a restart.
    pub async fn send_chosen(&self, space: &str, phase: &str, policy: RoutePolicy) -> Result<u64> {
        if policy.evaluate(Trigger::ChosenComment) != Disposition::EligibleForDispatch {
            return Ok(0);
        }
        let mut tx = self.0.begin_with("BEGIN IMMEDIATE").await?;
        // A batch is everything a worker first took together, so a long review counts once.
        let held: Vec<(i64, String, i64)> = sqlx::query_as(
            "SELECT d.id, e.kind, (
                SELECT count(DISTINCT taken.batch)
                FROM deliveries taken JOIN events t USING(space,seq)
                WHERE taken.space=d.space AND taken.phase=d.phase AND taken.automatic=1
                AND t.artifact=e.artifact AND t.seq > (
                    SELECT coalesce(max(seq),0) FROM events h WHERE h.space=e.space
                    AND h.artifact=e.artifact AND h.kind='head_changed'))
            FROM deliveries d JOIN events e USING(space,seq)
            JOIN chosen_people p ON p.space=e.space AND p.connection=e.connection
                AND p.author=e.author AND e.seq>p.since
            WHERE d.space=? AND d.phase=? AND d.state='held'",
        )
        .bind(space)
        .bind(phase)
        .fetch_all(&mut *tx)
        .await?;
        let mut sent = 0;
        for (id, kind, batches) in held {
            if !written_by_a_person(&kind) || batches >= AUTOMATIC_BATCHES {
                continue;
            }
            sent += sqlx::query("UPDATE deliveries SET state='pending', automatic=1 WHERE id=?")
                .bind(id)
                .execute(&mut *tx)
                .await?
                .rows_affected();
        }
        tx.commit().await?;
        Ok(sent)
    }
}
