use sqlx::{Executor, Result, Sqlite};

use crate::{
    Store,
    commands::{Refusal, Tap, Tapped, Touches},
    values::{PhaseFacts, json},
    workers::{Worker, is_active},
};

#[derive(Debug, PartialEq, Eq)]
pub enum Act {
    /// Send it now, once, and give the provider this ID. It is already marked sent, so a fence
    /// or a revoked grant no longer stops it.
    Send(i64),
    /// It was marked sent and nobody knows the result. Do not send it again. Find out.
    Unknown(i64),
    Landed(i64, String),
    /// A person chose to go on without knowing. It is never sent again.
    Abandoned(i64),
    /// Another action of this phase may or may not have happened. Settle that one first.
    OutcomeFirst,
    NoGrant,
    Fenced,
}

#[derive(Clone, Copy, Debug)]
pub enum Outcome<'a> {
    Landed(&'a str),
    /// Proof that it did not happen and no longer can. "Not found" alone is not proof.
    NeverLanded,
    /// A person accepts not knowing.
    Abandoned,
}

impl Store {
    /// The owner allows a phase one kind of outside action. A repeat of an earlier tap changes
    /// nothing, so it cannot bring back what was revoked since.
    pub async fn grant(&self, tap: Tap<'_>, phase: &str, kind: &str) -> Result<Tapped<()>> {
        let sql = "INSERT INTO grants(space,phase,kind) VALUES (?,?,?) ON CONFLICT DO NOTHING";
        self.change_grant(tap, "grant", sql, phase, kind).await
    }

    /// Stops every action of this kind that is not yet marked sent.
    pub async fn revoke(&self, tap: Tap<'_>, phase: &str, kind: &str) -> Result<Tapped<()>> {
        let sql = "DELETE FROM grants WHERE space=? AND phase=? AND kind=?";
        self.change_grant(tap, "revoke", sql, phase, kind).await
    }

    async fn change_grant(
        &self,
        tap: Tap<'_>,
        change: &str,
        sql: &'static str,
        phase: &str,
        kind: &str,
    ) -> Result<Tapped<()>> {
        let what = json(&(change, phase, kind));
        let mut tx = self.write().await?;
        if let Some(earlier) = tap.earlier(&mut tx, &what, Touches::Phase(phase)).await? {
            return Ok(earlier.into());
        }
        let facts = PhaseFacts::read(&mut tx, tap.space, phase).await?;
        // A Lead has no outside actions.
        let Some(facts) = facts.filter(|facts| facts.is_for.task().is_some()) else {
            return Ok(Refusal::Missing.into());
        };
        sqlx::query(sql)
            .bind(tap.space)
            .bind(phase)
            .bind(kind)
            .execute(&mut *tx)
            .await?;
        tap.record(&mut tx, &what, phase, facts.is_for.project())
            .await?;
        tx.commit().await?;
        Ok(Tapped::Done(()))
    }

    /// The only way to an outside effect. Asks for permission and marks the action sent.
    pub async fn act(&self, worker: &Worker, kind: &str, content: &str) -> Result<Act> {
        let mut tx = self.write().await?;
        if !is_active(&mut tx, worker).await? {
            return Ok(Act::Fenced);
        }
        let Worker { space, phase, .. } = worker;
        let known: Option<(i64, String, Option<String>)> = sqlx::query_as(
            "SELECT id,state,receipt FROM actions
            WHERE space=? AND phase=? AND kind=? AND content=? AND state<>'never_landed'",
        )
        .bind(space)
        .bind(phase)
        .bind(kind)
        .bind(content)
        .fetch_optional(&mut *tx)
        .await?;
        if let Some((id, state, receipt)) = known {
            return Ok(match (state.as_str(), receipt) {
                (_, Some(receipt)) => Act::Landed(id, receipt),
                ("abandoned", None) => Act::Abandoned(id),
                _ => Act::Unknown(id),
            });
        }
        let granted: bool = sqlx::query_scalar(
            "SELECT EXISTS (SELECT 1 FROM grants WHERE space=? AND phase=? AND kind=?)",
        )
        .bind(space)
        .bind(phase)
        .bind(kind)
        .fetch_one(&mut *tx)
        .await?;
        if !granted {
            return Ok(Act::NoGrant);
        }
        if has_unknown_outcome(&mut *tx, space, phase).await? {
            return Ok(Act::OutcomeFirst);
        }
        // Sending again takes a new ID, so a late result of the earlier send cannot settle it.
        let id = sqlx::query_scalar(
            "INSERT INTO actions(space,phase,kind,content,state) VALUES (?,?,?,?,'sent')
            ON CONFLICT(space,phase,kind,content) DO UPDATE
            SET state='sent', id=(SELECT 1 + max(id) FROM actions) RETURNING id",
        )
        .bind(space)
        .bind(phase)
        .bind(kind)
        .bind(content)
        .fetch_one(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(Act::Send(id))
    }

    /// The ID, kind and content of each action that may or may not have happened, oldest first.
    ///
    /// A Host that stopped after marking an action sent finds its ID here.
    pub async fn unknown(&self, space: &str, phase: &str) -> Result<Vec<(i64, String, String)>> {
        // A write lock waits for a cancelled call whose commit is still running.
        let mut tx = self.write().await?;
        sqlx::query_as(
            "SELECT id,kind,content FROM actions
            WHERE space=? AND phase=? AND state='sent' ORDER BY id",
        )
        .bind(space)
        .bind(phase)
        .fetch_all(&mut *tx)
        .await
    }

    /// Record what happened to one send. False means it was already settled or sent again since.
    ///
    /// Works after the worker is gone. A receipt can still arrive for an abandoned action.
    pub async fn settle(&self, space: &str, id: i64, outcome: Outcome<'_>) -> Result<bool> {
        let (state, receipt) = match outcome {
            Outcome::Landed(receipt) => ("landed", Some(receipt)),
            Outcome::NeverLanded => ("never_landed", None),
            Outcome::Abandoned => ("abandoned", None),
        };
        let settled = self
            .change(
                sqlx::query(
                    "UPDATE actions SET state=?1, receipt=?2 WHERE space=?3 AND id=?4
            AND (state='sent' OR (state='abandoned' AND ?1='landed'))",
                )
                .bind(state)
                .bind(receipt)
                .bind(space)
                .bind(id),
            )
            .await?;
        Ok(settled.rows_affected() == 1)
    }
}

/// True while any action of the phase may or may not have happened.
pub(crate) async fn has_unknown_outcome(
    db: impl Executor<'_, Database = Sqlite>,
    space: &str,
    phase: &str,
) -> Result<bool> {
    sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM actions WHERE space=? AND phase=? AND state='sent')",
    )
    .bind(space)
    .bind(phase)
    .fetch_one(db)
    .await
}
