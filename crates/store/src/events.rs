use std::collections::{BTreeMap, BTreeSet};

use orchard_core::delivery::{
    Chosen, Content, Delivery, HEAD_CHANGED, Interest, RESYNC, addressed, host_only, is_result,
};
use sqlx::{Executor, Result, Row, Sqlite, SqliteConnection};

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
    /// The account that wrote it, as the source authenticated it. Never taken from the text.
    /// Empty if there is none.
    pub author: &'a str,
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

/// Two connections can report a check with the same name. They stay apart.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CheckResult {
    pub connection: String,
    pub key: String,
    /// `None` if the latest report is not a result Orchard knows. An earlier pass no longer
    /// counts then.
    pub value: Option<String>,
}

impl Store {
    /// Save a change once and hand it to every phase that asked for it.
    pub async fn record(&self, change: Change<'_>) -> Result<Recorded> {
        if host_only(change.kind) {
            return Ok(Recorded::HostOnly);
        }
        let mut tx = self.write().await?;
        let seq: Option<i64> = sqlx::query_scalar(
            "INSERT INTO events(space,connection,delivery,artifact,kind,revision,key,value,required,author)
            VALUES (?,?,?,?,?,?,?,?,?,?)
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
        .bind(change.author)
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

    /// The latest recorded result of each required check on the current head.
    ///
    /// Results for any other head are left out, so a new commit starts with none. These are
    /// reports in the order they arrived. Ask the source again before relying on them.
    pub async fn results(&self, space: &str, artifact: &str) -> Result<Vec<CheckResult>> {
        let rows: Vec<(String, String, String)> = sqlx::query_as(
            "SELECT connection,key,value FROM events WHERE space=?1 AND artifact=?2
            AND revision=(SELECT revision FROM heads WHERE space=?1 AND artifact=?2)
            AND kind='check_changed' AND required=1 ORDER BY seq",
        )
        .bind(space)
        .bind(artifact)
        .fetch_all(&self.0)
        .await?;
        let mut latest = BTreeMap::new();
        for (connection, key, value) in rows {
            latest.insert((connection, key), is_result(&value).then_some(value));
        }
        let latest = latest.into_iter();
        Ok(latest
            .map(|((connection, key), value)| CheckResult {
                connection,
                key,
                value,
            })
            .collect())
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
        let mut tx = self.write().await?;
        let current: Option<(String, i64)> =
            sqlx::query_as("SELECT revision,version FROM heads WHERE space=? AND artifact=?")
                .bind(space)
                .bind(artifact)
                .fetch_optional(&mut *tx)
                .await?;
        if current.as_ref().map_or(0, |(_, version)| *version) != after {
            return Ok(Saved::ReadAgain);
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
        if current.is_some_and(|(known, _)| known == revision) {
            // The new version still counts. A slower read may hold a head that is gone again.
            tx.commit().await?;
            return Ok(Saved::Unchanged);
        }
        let event = HostEvent {
            artifact,
            kind: HEAD_CHANGED,
            revision,
            ..HostEvent::default()
        };
        let seq = event.save(&mut tx, space).await?;
        route(&mut tx, space, artifact, seq, HEAD_CHANGED, true).await?;
        tx.commit().await?;
        Ok(Saved::Changed)
    }

    /// Subscribe a phase to an artifact, starting from a cursor the Host gave out.
    ///
    /// The cursor must come from [`Store::snapshot`] of the same space and artifact. This does
    /// not check that. One from another snapshot can be later than changes nobody showed here,
    /// and the phase then misses them.
    pub async fn watch(
        &self,
        space: &str,
        phase: &str,
        artifact: &str,
        interests: &[Interest],
        cursor: Option<i64>,
    ) -> Result<Watch> {
        let mut tx = self.write().await?;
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
            let event = HostEvent {
                artifact,
                kind: RESYNC,
                revision: &head,
                ..HostEvent::default()
            };
            event.send(&mut tx, space, phase).await?;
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

    /// Changes ready for the phase's worker, oldest first. For the Host, not for the worker.
    pub async fn waiting(&self, space: &str, phase: &str) -> Result<Vec<Delivery>> {
        deliveries(&self.0, space, phase, "pending", None).await
    }

    /// Changes nobody has cleared for the worker yet, oldest first.
    pub async fn held(&self, space: &str, phase: &str) -> Result<Vec<Delivery>> {
        deliveries(&self.0, space, phase, "held", None).await
    }
}

pub(crate) async fn deliveries(
    db: impl Executor<'_, Database = Sqlite>,
    space: &str,
    phase: &str,
    state: &str,
    generation: Option<i64>,
) -> Result<Vec<Delivery>> {
    let rows = sqlx::query(
        "SELECT d.id,e.connection,e.artifact,e.kind,e.revision,e.key,e.value,e.required,e.author,
        a.wording,a.response,o.consequence FROM deliveries d JOIN events e USING(space,seq)
        LEFT JOIN answers a ON e.connection IS NULL AND a.space=d.space AND a.request=e.artifact
            AND a.kind=e.kind
        LEFT JOIN responses o ON o.space=a.space AND o.id=a.response
        WHERE d.space=? AND d.phase=? AND d.state=? AND d.generation IS ? ORDER BY d.seq",
    )
    .bind(space)
    .bind(phase)
    .bind(state)
    .bind(generation)
    .fetch_all(db)
    .await?;
    rows.iter()
        .map(|row| {
            Ok(Delivery {
                id: row.try_get("id")?,
                connection: row.try_get("connection")?,
                artifact: row.try_get("artifact")?,
                kind: row.try_get("kind")?,
                revision: row.try_get("revision")?,
                key: row.try_get("key")?,
                value: row.try_get("value")?,
                required: row.try_get("required")?,
                author: row.try_get("author")?,
                chosen: match row.try_get("wording")? {
                    Some(wording) => Some(Chosen {
                        wording,
                        response: row.try_get("response")?,
                        consequence: row.try_get("consequence")?,
                    }),
                    None => None,
                },
            })
        })
        .collect()
}

/// Something the Host established itself, so no connection vouches for it.
#[derive(Clone, Copy, Default)]
pub(crate) struct HostEvent<'a> {
    pub artifact: &'a str,
    pub kind: &'a str,
    pub revision: &'a str,
    pub key: &'a str,
    pub value: &'a str,
    pub author: &'a str,
}

impl HostEvent<'_> {
    pub async fn save(self, tx: &mut SqliteConnection, space: &str) -> Result<i64> {
        sqlx::query_scalar(
            "INSERT INTO events(space,artifact,kind,revision,key,value,required,author)
            VALUES (?,?,?,?,?,?,1,?) RETURNING seq",
        )
        .bind(space)
        .bind(self.artifact)
        .bind(self.kind)
        .bind(self.revision)
        .bind(self.key)
        .bind(self.value)
        .bind(self.author)
        .fetch_one(tx)
        .await
    }

    /// Save it for one phase only.
    pub async fn send(self, tx: &mut SqliteConnection, space: &str, phase: &str) -> Result<()> {
        let seq = self.save(tx, space).await?;
        deliver(tx, space, phase, seq).await
    }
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
    let (kind, revision, key, value): (String, String, String, String) =
        sqlx::query_as("SELECT kind,revision,key,value FROM events WHERE seq=?")
            .bind(seq)
            .fetch_one(&mut *tx)
            .await?;
    let content = Content {
        kind: &kind,
        revision: &revision,
        key: &key,
        value: &value,
    };
    let state = if addressed(&kind) || content.states_a_fact() {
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
