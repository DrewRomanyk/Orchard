use std::collections::BTreeSet;

use orchard_core::delivery::{Content, HEAD_CHANGED, Interest, RESYNC, host_only};
use sqlx::{FromRow, Result, Row, SqliteConnection, sqlite::SqliteRow};

use crate::Store;

/// Something a connector says happened. `delivery` is the source's own ID for this message.
#[derive(Clone, Copy, Debug)]
pub struct Change<'a> {
    pub space: &'a str,
    pub connection: &'a str,
    pub delivery: &'a str,
    pub artifact: &'a str,
    pub kind: &'a str,
    pub revision: &'a str,
    pub key: &'a str,
    pub value: &'a str,
    pub required: bool,
}

#[derive(Debug, PartialEq, Eq)]
pub enum Recorded {
    New,
    Duplicate,
    /// Use [`Store::save_head`]. A connector's word is not enough for this kind.
    HostOnly,
}

#[derive(Debug, PartialEq, Eq)]
pub enum Saved {
    Changed,
    Unchanged,
    /// Someone saved a head after yours was read. Take a new snapshot, then ask the source again.
    ReadAgain,
}

#[derive(Debug, PartialEq, Eq)]
pub enum Watch {
    FromCursor,
    /// The cursor could not be placed, so the current state was sent.
    CurrentState,
}

#[derive(Debug, PartialEq, Eq)]
pub struct Head {
    pub revision: Option<String>,
    pub version: i64,
}

#[derive(Debug, PartialEq, Eq)]
pub struct Snapshot {
    pub head: Head,
    pub cursor: i64,
}

#[derive(Debug, PartialEq, Eq)]
pub struct Delivery {
    pub id: i64,
    pub artifact: String,
    pub kind: String,
    pub revision: String,
    pub key: String,
    pub value: String,
}

impl FromRow<'_, SqliteRow> for Delivery {
    fn from_row(row: &SqliteRow) -> Result<Self> {
        Ok(Self {
            id: row.try_get("id")?,
            artifact: row.try_get("artifact")?,
            kind: row.try_get("kind")?,
            revision: row.try_get("revision")?,
            key: row.try_get("key")?,
            value: row.try_get("value")?,
        })
    }
}

impl Store {
    /// Save a change once and hand it to every phase that asked for it.
    pub async fn record(&self, change: Change<'_>) -> Result<Recorded> {
        if host_only(change.kind) {
            return Ok(Recorded::HostOnly);
        }
        let mut tx = self.0.begin_with("BEGIN IMMEDIATE").await?;
        let seq: Option<i64> = sqlx::query_scalar(
            "INSERT INTO events(space,connection,delivery,artifact,kind,revision,key,value,required)
            VALUES (?,?,?,?,?,?,?,?,?)
            ON CONFLICT(space,connection,delivery) DO NOTHING RETURNING seq",
        )
        .bind(change.space)
        .bind(change.connection)
        .bind(change.delivery)
        .bind(change.artifact)
        .bind(change.kind)
        .bind(change.revision)
        .bind(change.key)
        .bind(change.value)
        .bind(change.required)
        .fetch_optional(&mut *tx)
        .await?;
        let Some(seq) = seq else {
            return Ok(Recorded::Duplicate);
        };
        let (space, artifact) = (change.space, change.artifact);
        route(&mut tx, space, artifact, seq, change.kind, change.required).await?;
        tx.commit().await?;
        Ok(Recorded::New)
    }

    /// The Host's view of an artifact, with a cursor for every change recorded after it.
    ///
    /// Take this before reading more from the source. A change in between is then delivered
    /// as well as seen, and never missed.
    pub async fn snapshot(&self, space: &str, artifact: &str) -> Result<Snapshot> {
        // One statement reads one moment.
        let (revision, version, cursor) = sqlx::query_as(
            "SELECT h.revision, coalesce(h.version,0), (SELECT coalesce(max(seq),0) FROM events)
            FROM (SELECT 1) LEFT JOIN heads h ON h.space=? AND h.artifact=?",
        )
        .bind(space)
        .bind(artifact)
        .fetch_one(&self.0)
        .await?;
        Ok(Snapshot {
            head: Head { revision, version },
            cursor,
        })
    }

    /// Save the head just read from the source. `after` is the version from a snapshot taken
    /// before that read, which is what stops a slow reader from restoring an old head.
    pub async fn save_head(
        &self,
        space: &str,
        artifact: &str,
        revision: &str,
        after: i64,
    ) -> Result<Saved> {
        let mut tx = self.0.begin_with("BEGIN IMMEDIATE").await?;
        let current: Option<(String, i64)> =
            sqlx::query_as("SELECT revision,version FROM heads WHERE space=? AND artifact=?")
                .bind(space)
                .bind(artifact)
                .fetch_optional(&mut *tx)
                .await?;
        if current.as_ref().map_or(0, |(_, version)| *version) != after {
            return Ok(Saved::ReadAgain);
        }
        if current.is_some_and(|(known, _)| known == revision) {
            return Ok(Saved::Unchanged);
        }
        sqlx::query(
            "INSERT INTO heads(space,artifact,revision,version) VALUES (?,?,?,?)
            ON CONFLICT(space,artifact)
            DO UPDATE SET revision=excluded.revision, version=excluded.version",
        )
        .bind(space)
        .bind(artifact)
        .bind(revision)
        .bind(after + 1)
        .execute(&mut *tx)
        .await?;
        let seq = host_event(&mut tx, space, artifact, HEAD_CHANGED, revision).await?;
        route(&mut tx, space, artifact, seq, HEAD_CHANGED, true).await?;
        tx.commit().await?;
        Ok(Saved::Changed)
    }

    /// Subscribe a phase to an artifact, starting from a cursor the Host gave out.
    pub async fn watch(
        &self,
        space: &str,
        phase: &str,
        artifact: &str,
        interests: &[Interest],
        cursor: Option<i64>,
    ) -> Result<Watch> {
        let mut tx = self.0.begin_with("BEGIN IMMEDIATE").await?;
        for interest in interests {
            sqlx::query(
                "INSERT INTO subscriptions(space,phase,artifact,kind,required_only)
                VALUES (?,?,?,?,?) ON CONFLICT DO NOTHING",
            )
            .bind(space)
            .bind(phase)
            .bind(artifact)
            .bind(&interest.kind)
            .bind(interest.required_only)
            .execute(&mut *tx)
            .await?;
        }
        let latest: i64 = sqlx::query_scalar("SELECT coalesce(max(seq),0) FROM events")
            .fetch_one(&mut *tx)
            .await?;
        let placed = cursor.filter(|cursor| (0..=latest).contains(cursor));
        let Some(cursor) = placed else {
            let head: Option<String> =
                sqlx::query_scalar("SELECT revision FROM heads WHERE space=? AND artifact=?")
                    .bind(space)
                    .bind(artifact)
                    .fetch_optional(&mut *tx)
                    .await?;
            let head = head.unwrap_or_default();
            let seq = host_event(&mut tx, space, artifact, RESYNC, &head).await?;
            deliver(&mut tx, space, phase, seq).await?;
            tx.commit().await?;
            return Ok(Watch::CurrentState);
        };
        let missed: Vec<(i64, String, bool)> = sqlx::query_as(
            "SELECT seq,kind,required FROM events
            WHERE space=? AND artifact=? AND seq>? ORDER BY seq",
        )
        .bind(space)
        .bind(artifact)
        .bind(cursor)
        .fetch_all(&mut *tx)
        .await?;
        for (seq, kind, required) in missed {
            if interests.iter().any(|i| i.wants(&kind, required)) {
                deliver(&mut tx, space, phase, seq).await?;
            }
        }
        tx.commit().await?;
        Ok(Watch::FromCursor)
    }

    /// Changes ready for the phase's worker, oldest first.
    pub async fn waiting(&self, space: &str, phase: &str) -> Result<Vec<Delivery>> {
        self.deliveries(space, phase, "pending").await
    }

    /// Changes nobody has cleared for the worker yet, oldest first.
    pub async fn held(&self, space: &str, phase: &str) -> Result<Vec<Delivery>> {
        self.deliveries(space, phase, "held").await
    }

    async fn deliveries(&self, space: &str, phase: &str, state: &str) -> Result<Vec<Delivery>> {
        sqlx::query_as(
            "SELECT d.id,e.artifact,e.kind,e.revision,e.key,e.value
            FROM deliveries d JOIN events e USING(space,seq)
            WHERE d.space=? AND d.phase=? AND d.state=? ORDER BY d.seq",
        )
        .bind(space)
        .bind(phase)
        .bind(state)
        .fetch_all(&self.0)
        .await
    }
}

async fn host_event(
    tx: &mut SqliteConnection,
    space: &str,
    artifact: &str,
    kind: &str,
    revision: &str,
) -> Result<i64> {
    sqlx::query_scalar(
        "INSERT INTO events(space,artifact,kind,revision,key,value,required)
        VALUES (?,?,?,?,'','',1) RETURNING seq",
    )
    .bind(space)
    .bind(artifact)
    .bind(kind)
    .bind(revision)
    .fetch_one(tx)
    .await
}

async fn route(
    tx: &mut SqliteConnection,
    space: &str,
    artifact: &str,
    seq: i64,
    kind: &str,
    required: bool,
) -> Result<()> {
    let watching: Vec<(String, String, bool)> = sqlx::query_as(
        "SELECT phase,kind,required_only FROM subscriptions WHERE space=? AND artifact=?",
    )
    .bind(space)
    .bind(artifact)
    .fetch_all(&mut *tx)
    .await?;
    let phases: BTreeSet<String> = watching
        .into_iter()
        .filter_map(|(phase, wanted, required_only)| {
            let interest = Interest {
                kind: wanted,
                required_only,
            };
            interest.wants(kind, required).then_some(phase)
        })
        .collect();
    for phase in phases {
        deliver(tx, space, &phase, seq).await?;
    }
    Ok(())
}

/// Decide from what was recorded, so every path to a worker applies the same check.
async fn deliver(tx: &mut SqliteConnection, space: &str, phase: &str, seq: i64) -> Result<()> {
    let (kind, revision, key, value, required): (String, String, String, String, bool) =
        sqlx::query_as("SELECT kind,revision,key,value,required FROM events WHERE seq=?")
            .bind(seq)
            .fetch_one(&mut *tx)
            .await?;
    let content = Content {
        kind: &kind,
        revision: &revision,
        key: &key,
        value: &value,
        required,
    };
    let state = if content.states_a_fact() {
        "pending"
    } else {
        "held"
    };
    sqlx::query(
        "INSERT INTO deliveries(space,phase,seq,state) VALUES (?,?,?,?)
        ON CONFLICT(space,phase,seq) DO NOTHING",
    )
    .bind(space)
    .bind(phase)
    .bind(seq)
    .bind(state)
    .execute(tx)
    .await?;
    Ok(())
}
