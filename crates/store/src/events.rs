use orchard_core::delivery::{Chosen, Delivery};
use sqlx::{Executor, Result, Row, Sqlite, SqliteConnection};

use crate::own_words::place;

/// The messages for one phase in this state, oldest first.
pub(crate) async fn deliveries(
    db: impl Executor<'_, Database = Sqlite>,
    space: &str,
    phase: &str,
    state: &str,
    generation: Option<i64>,
) -> Result<Vec<Delivery>> {
    let rows = sqlx::query(concat!(
        "SELECT d.id,e.artifact,e.kind,e.revision,e.key,e.value,e.author,
        a.wording,a.response,o.consequence FROM deliveries d JOIN events e USING(space,seq)
        LEFT JOIN answers a ON e.connection IS NULL AND a.space=d.space AND a.request=e.artifact
            AND a.kind=e.kind
        LEFT JOIN responses o ON o.space=a.space AND o.id=a.response
        WHERE d.space=? AND d.phase=? AND d.state=? AND d.generation IS ? ORDER BY ",
        place!(),
    ))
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
                about: row.try_get("artifact")?,
                kind: row.try_get("kind")?,
                revision: row.try_get("revision")?,
                key: row.try_get("key")?,
                value: row.try_get("value")?,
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

/// Something that Orchard says itself, or that it knows from the owner or a Lead.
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
        sqlx::query("INSERT INTO deliveries(space,phase,seq,state) VALUES (?,?,?,'pending')")
            .bind(space)
            .bind(phase)
            .bind(seq)
            .execute(tx)
            .await?;
        Ok(())
    }
}
