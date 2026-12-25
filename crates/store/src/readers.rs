//! Connected tools: any tool that the owner lets read what needs them and how every project
//! stands. A reader is no run: nothing here has a phase, a project or a right to change anything. If
//! the owner allows it, one also leaves [`drafts`](crate::drafts) for them.

use sqlx::{Result, Row};

use crate::{
    Store,
    commands::{Refusal, Tap, Tapped, Touches},
    drafts::end_all_of,
    values::{json, new_id},
};

/// The only thing that a reader can see today. See `readers` in `host.sql`.
const EVERY_PROJECT: &str = "every_project";

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ReaderView {
    pub id: String,
    pub name: String,
    pub allowed_at: String,
    /// The owner lets it leave drafts.
    pub may_draft: bool,
    /// Goes up with each tap about that.
    pub choice: i64,
    /// How many of its drafts wait for the owner.
    pub drafts: i64,
}

impl Store {
    /// The owner lets a tool read. `token` is the SHA-256 of the token that it gets.
    pub async fn allow_reader(
        &self,
        tap: Tap<'_>,
        name: &str,
        token: &str,
    ) -> Result<Tapped<String>> {
        // Without the token, because each try makes another one.
        let what = json(&("reader", name));
        let mut tx = self.write().await?;
        if let Some(earlier) = tap.earlier(&mut tx, &what, Touches::NoWork).await? {
            return Ok(earlier.into());
        }
        let id = new_id(&mut tx, "e").await?;
        sqlx::query(
            "INSERT INTO readers(space,id,name,token,sees,allowed_by) VALUES (?,?,?,?,?,?)",
        )
        .bind(tap.space)
        .bind(&id)
        .bind(name)
        .bind(token)
        .bind(EVERY_PROJECT)
        .bind(tap.owner)
        .execute(&mut *tx)
        .await?;
        tap.record(&mut tx, &what, &id, None).await?;
        tx.commit().await?;
        Ok(Tapped::Done(id))
    }

    /// From now on it is let in with this token and not with the one before. False if it ended.
    pub async fn renew_reader(&self, space: &str, id: &str, token: &str) -> Result<bool> {
        let renewed = self.change(
            sqlx::query("UPDATE readers SET token=? WHERE space=? AND id=? AND ended_at IS NULL")
                .bind(token)
                .bind(space)
                .bind(id),
        );
        Ok(renewed.await?.rows_affected() > 0)
    }

    /// From now on its token opens nothing, and its drafts are gone. That stays so: whoever may read
    /// again gets a new one.
    pub async fn take_back_reader(&self, tap: Tap<'_>, id: &str) -> Result<Tapped<()>> {
        let what = json(&("reader taken back", id));
        let mut tx = self.write().await?;
        if let Some(earlier) = tap.earlier(&mut tx, &what, Touches::NoWork).await? {
            return Ok(earlier.into());
        }
        let ended = sqlx::query(
            "UPDATE readers SET ended_by=?, ended_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
            WHERE space=? AND id=? AND ended_at IS NULL",
        )
        .bind(tap.owner)
        .bind(tap.space)
        .bind(id)
        .execute(&mut *tx)
        .await?;
        if ended.rows_affected() == 0 {
            let known: bool =
                sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM readers WHERE space=? AND id=?)")
                    .bind(tap.space)
                    .bind(id)
                    .fetch_one(&mut *tx)
                    .await?;
            return Ok(match known {
                true => Refusal::Outdated.into(),
                false => Refusal::Missing.into(),
            });
        }
        end_all_of(&mut tx, tap.space, id).await?;
        tap.record(&mut tx, &what, id, None).await?;
        tx.commit().await?;
        Ok(Tapped::Done(()))
    }

    /// Those that may read now, the oldest first.
    pub async fn readers(&self, space: &str) -> Result<Vec<ReaderView>> {
        let rows = sqlx::query(
            "SELECT id,name,allowed_at,may_draft,choice,
                (SELECT count(*) FROM open_drafts d WHERE d.space=r.space AND d.reader=r.id) AS drafts
            FROM readers r WHERE space=? AND ended_at IS NULL ORDER BY rowid",
        )
        .bind(space)
        .fetch_all(&self.0)
        .await?;
        let views = rows.iter().map(|row| {
            Ok(ReaderView {
                id: row.try_get("id")?,
                name: row.try_get("name")?,
                allowed_at: row.try_get("allowed_at")?,
                may_draft: row.try_get("may_draft")?,
                choice: row.try_get("choice")?,
                drafts: row.try_get("drafts")?,
            })
        });
        views.collect()
    }

    /// The reader behind a token, if it may read every project now.
    pub async fn reader(&self, space: &str, token: &str) -> Result<Option<String>> {
        sqlx::query_scalar(
            "SELECT id FROM readers WHERE space=? AND token=? AND sees=? AND ended_at IS NULL",
        )
        .bind(space)
        .bind(token)
        .bind(EVERY_PROJECT)
        .fetch_optional(&self.0)
        .await
    }

    /// The tasks that a Lead proposed. Their titles are its words, although the owner accepted them.
    pub async fn proposed_tasks(&self, space: &str) -> Result<Vec<String>> {
        sqlx::query_scalar("SELECT task FROM proposal_tasks WHERE space=?")
            .bind(space)
            .fetch_all(&self.0)
            .await
    }
}
