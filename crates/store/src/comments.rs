use orchard_core::{
    Disposition, RoutePolicy, Trigger,
    delivery::{AUTOMATIC_BATCHES, written_by_a_person},
};
use sqlx::{Result, SqliteConnection};
use std::collections::BTreeSet;

use crate::{
    Store,
    commands::Touches,
    pauses::{For, pace},
    projects::dispatch,
};

/// Whose comments may send themselves on one connection.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Who<'a> {
    /// Every account the source names, including bots and strangers on a public repository.
    Everyone,
    Account(&'a str),
}

impl<'a> Who<'a> {
    fn stored(self) -> (&'a str, bool) {
        match self {
            Self::Everyone => ("", true),
            Self::Account(name) => (name, false),
        }
    }
}

impl Store {
    /// Let their future comments send themselves where policy allows it.
    pub async fn choose(&self, space: &str, connection: &str, who: Who<'_>) -> Result<()> {
        let (author, everyone) = who.stored();
        self.change(
            sqlx::query(
                "INSERT INTO chosen_people(space,connection,author,everyone,since)
            SELECT ?,?,?,?,coalesce(max(seq),0) FROM events WHERE true ON CONFLICT DO NOTHING",
            )
            .bind(space)
            .bind(connection)
            .bind(author)
            .bind(everyone),
        )
        .await?;
        Ok(())
    }

    /// Stop that. It covers every comment that no worker has taken yet.
    pub async fn unchoose(&self, space: &str, connection: &str, who: Who<'_>) -> Result<()> {
        let (author, everyone) = who.stored();
        self.change(
            sqlx::query(
                "DELETE FROM chosen_people
            WHERE space=? AND connection=? AND author=? AND everyone=?",
            )
            .bind(space)
            .bind(connection)
            .bind(author)
            .bind(everyone),
        )
        .await?;
        Ok(())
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
        let mut tx = self.write().await?;
        let pace = pace(&mut tx, space, For::Phase(phase)).await?;
        if policy.evaluate(Trigger::OwnerRequest, pace) != Disposition::EligibleForDispatch {
            return Ok(0);
        }
        if Touches::Phase(phase)
            .refused(&mut tx, space)
            .await?
            .is_some()
        {
            return Ok(0);
        }
        let mut sent = 0;
        for id in shown {
            sent += sqlx::query(
                "UPDATE deliveries SET state='pending', automatic=0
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

    /// Held comments the next lease takes without a tap. The owner need not be asked about them,
    /// and a phase without a worker may be started for them.
    ///
    /// `account` runs, or would run, the phase, and `policy` belongs to it.
    pub async fn sends_itself(
        &self,
        space: &str,
        phase: &str,
        account: &str,
        policy: RoutePolicy,
    ) -> Result<Vec<i64>> {
        let mut db = self.0.acquire().await?;
        let chosen = chosen(&mut db, space, phase, account, policy).await?;
        Ok(chosen.into_iter().map(|comment| comment.id).collect())
    }
}

struct Chosen {
    id: i64,
    artifact: String,
    /// Some worker already took it, and so it is part of an earlier batch.
    taken: bool,
}

async fn chosen(
    db: &mut SqliteConnection,
    space: &str,
    phase: &str,
    account: &str,
    policy: RoutePolicy,
) -> Result<Vec<Chosen>> {
    let (by, start) = (Trigger::ChosenComment, For::Phase(phase));
    let answer = dispatch(db, space, account, policy, by, start).await?;
    if answer != Some(Disposition::EligibleForDispatch) {
        return Ok(Vec::new());
    }
    let held: Vec<(i64, String, String, bool, i64)> = sqlx::query_as(
        "SELECT d.id, e.kind, e.artifact, d.automatic, (
            SELECT count(*) FROM automatic_batches b
            LEFT JOIN new_commits c USING(space,artifact)
            WHERE b.space=d.space AND b.phase=d.phase AND b.artifact=e.artifact
            AND b.at >= coalesce(c.seq,0))
        FROM deliveries d JOIN events e USING(space,seq) JOIN chosen_events USING(space,seq)
        WHERE d.space=? AND d.phase=? AND d.state='held' ORDER BY d.seq",
    )
    .bind(space)
    .bind(phase)
    .fetch_all(db)
    .await?;
    let may_go = held.into_iter().filter(|(_, kind, _, taken, batches)| {
        written_by_a_person(kind) && (*taken || *batches < AUTOMATIC_BATCHES)
    });
    Ok(may_go
        .map(|(id, _, artifact, taken, _)| Chosen {
            id,
            artifact,
            taken,
        })
        .collect())
}

/// Let through what may send itself. Everything taken together is one batch per artifact.
pub(crate) async fn take_chosen(
    tx: &mut SqliteConnection,
    space: &str,
    phase: &str,
    account: &str,
    policy: RoutePolicy,
) -> Result<()> {
    let mut new = BTreeSet::new();
    for comment in chosen(tx, space, phase, account, policy).await? {
        sqlx::query("UPDATE deliveries SET state='pending', automatic=1 WHERE id=?")
            .bind(comment.id)
            .execute(&mut *tx)
            .await?;
        if !comment.taken {
            new.insert(comment.artifact);
        }
    }
    for artifact in new {
        sqlx::query(
            "INSERT INTO automatic_batches(space,phase,artifact,at)
            SELECT ?,?,?,max(seq) FROM events",
        )
        .bind(space)
        .bind(phase)
        .bind(artifact)
        .execute(&mut *tx)
        .await?;
    }
    Ok(())
}
