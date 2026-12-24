//! What a connected tool writes down for the owner: a new task that is only a text. It is no task
//! and no message until the owner makes one of it, so no worker and no Lead ever reads it here.

use sqlx::{Result, Row, SqliteConnection, sqlite::SqliteRow};

use crate::{
    Store,
    commands::{Refusal, Tap, Tapped, Touches},
    values::json,
};

/// How many drafts of one tool can wait for the owner at once.
pub const MOST_DRAFTS: i64 = 5;

#[derive(Clone, Copy, Debug)]
pub struct NewDraft<'a> {
    pub project: &'a str,
    pub title: &'a str,
    pub outcome: &'a str,
    /// Empty if the tool wrote none.
    pub design: &'a str,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Left {
    /// Its number, also if the same call left it before.
    Here(i64),
    /// This token opens nothing any more.
    NoReader,
    /// The owner lets this tool read, and nothing else.
    NotAllowed,
    NoProject,
    /// [`MOST_DRAFTS`] of this tool wait already.
    TooMany,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DraftView {
    pub number: i64,
    pub reader: String,
    /// The owner's name for the tool.
    pub tool: String,
    pub project: String,
    pub title: String,
    pub outcome: String,
    pub design: String,
    pub at: String,
    /// When it is thrown away, if the owner does not open it before.
    pub goes_at: String,
}

/// How a draft ended. Its text goes in the same step.
#[derive(Clone, Copy, Debug)]
pub(crate) enum End<'a> {
    /// The owner made this task of it.
    Used(&'a str),
    ThrownAway,
}

/// Whether one is still there to be ended.
pub(crate) async fn end(
    tx: &mut SqliteConnection,
    space: &str,
    number: i64,
    how: End<'_>,
) -> Result<bool> {
    let (word, task) = match how {
        End::Used(task) => ("used", Some(task)),
        End::ThrownAway => ("thrown_away", None),
    };
    let ended = sqlx::query(
        "UPDATE drafts SET ended=?, task=?, ended_at=strftime('%Y-%m-%dT%H:%M:%fZ','now'),
            title='', outcome='', design=''
        WHERE number IN (SELECT number FROM open_drafts WHERE space=? AND number=?)",
    )
    .bind(word)
    .bind(task)
    .bind(space)
    .bind(number)
    .execute(tx)
    .await?;
    Ok(ended.rows_affected() > 0)
}

/// The owner takes the tool back, so nothing of it waits any more.
pub(crate) async fn end_all_of(tx: &mut SqliteConnection, space: &str, reader: &str) -> Result<()> {
    sqlx::query(
        "UPDATE drafts SET ended='tool_gone', ended_at=strftime('%Y-%m-%dT%H:%M:%fZ','now'),
            title='', outcome='', design=''
        WHERE space=? AND reader=? AND ended IS NULL",
    )
    .bind(space)
    .bind(reader)
    .execute(tx)
    .await?;
    Ok(())
}

/// `open_drafts` leaves these out from the moment they are too old. This takes their text away.
async fn end_old(tx: &mut SqliteConnection) -> Result<()> {
    sqlx::query(
        "UPDATE drafts SET ended='too_old', ended_at=strftime('%Y-%m-%dT%H:%M:%fZ','now'),
            title='', outcome='', design=''
        WHERE ended IS NULL AND number NOT IN (SELECT number FROM open_drafts)",
    )
    .execute(tx)
    .await?;
    Ok(())
}

fn view(row: &SqliteRow) -> Result<DraftView> {
    Ok(DraftView {
        number: row.try_get("number")?,
        reader: row.try_get("reader")?,
        tool: row.try_get("tool")?,
        project: row.try_get("project")?,
        title: row.try_get("title")?,
        outcome: row.try_get("outcome")?,
        design: row.try_get("design")?,
        at: row.try_get("at")?,
        goes_at: row.try_get("goes_at")?,
    })
}

impl Store {
    /// The owner lets a tool leave drafts, or not any more. Those that it left stay. `choice` is
    /// [`crate::ReaderView::choice`] as it was on screen.
    pub async fn let_draft(
        &self,
        tap: Tap<'_>,
        reader: &str,
        allow: bool,
        choice: i64,
    ) -> Result<Tapped<()>> {
        let what = json(&("reader drafts", reader, allow, choice));
        let mut tx = self.write().await?;
        if let Some(earlier) = tap.earlier(&mut tx, &what, Touches::NoWork).await? {
            return Ok(earlier.into());
        }
        let now: Option<(i64, bool)> =
            sqlx::query_as("SELECT choice, ended_at IS NULL FROM readers WHERE space=? AND id=?")
                .bind(tap.space)
                .bind(reader)
                .fetch_optional(&mut *tx)
                .await?;
        match now {
            None => return Ok(Refusal::Missing.into()),
            Some(now) if now != (choice, true) => return Ok(Refusal::Outdated.into()),
            Some(_) => {}
        }
        sqlx::query("UPDATE readers SET may_draft=?, choice=choice+1 WHERE space=? AND id=?")
            .bind(allow)
            .bind(tap.space)
            .bind(reader)
            .execute(&mut *tx)
            .await?;
        tap.record(&mut tx, &what, reader, None).await?;
        tx.commit().await?;
        Ok(Tapped::Done(()))
    }

    /// The tool behind `token` writes down a task for the owner. It changes nothing else. The same
    /// `call` again leaves nothing new.
    pub async fn leave_draft(
        &self,
        space: &str,
        token: &str,
        call: &str,
        new: NewDraft<'_>,
    ) -> Result<Left> {
        let mut tx = self.write().await?;
        let reader: Option<(String, bool)> = sqlx::query_as(
            "SELECT id, may_draft FROM readers WHERE space=? AND token=? AND ended_at IS NULL",
        )
        .bind(space)
        .bind(token)
        .fetch_optional(&mut *tx)
        .await?;
        let Some((reader, may)) = reader else {
            return Ok(Left::NoReader);
        };
        let before: Option<i64> =
            sqlx::query_scalar("SELECT number FROM drafts WHERE space=? AND reader=? AND call=?")
                .bind(space)
                .bind(&reader)
                .bind(call)
                .fetch_optional(&mut *tx)
                .await?;
        if let Some(before) = before {
            return Ok(Left::Here(before));
        }
        if !may {
            return Ok(Left::NotAllowed);
        }
        let known: bool =
            sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM projects WHERE space=? AND id=?)")
                .bind(space)
                .bind(new.project)
                .fetch_one(&mut *tx)
                .await?;
        if !known {
            return Ok(Left::NoProject);
        }
        end_old(&mut tx).await?;
        let waiting: i64 =
            sqlx::query_scalar("SELECT count(*) FROM open_drafts WHERE space=? AND reader=?")
                .bind(space)
                .bind(&reader)
                .fetch_one(&mut *tx)
                .await?;
        if waiting >= MOST_DRAFTS {
            tx.commit().await?;
            return Ok(Left::TooMany);
        }
        let number = sqlx::query_scalar(
            "INSERT INTO drafts(space,reader,call,project,title,outcome,design)
            VALUES (?,?,?,?,?,?,?) RETURNING number",
        )
        .bind(space)
        .bind(&reader)
        .bind(call)
        .bind(new.project)
        .bind(new.title)
        .bind(new.outcome)
        .bind(new.design)
        .fetch_one(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(Left::Here(number))
    }

    /// Those that wait for the owner, the oldest first.
    pub async fn drafts(&self, space: &str) -> Result<Vec<DraftView>> {
        let rows = sqlx::query(
            "SELECT d.*, r.name AS tool FROM open_drafts d
            JOIN readers r ON r.space=d.space AND r.id=d.reader
            WHERE d.space=? ORDER BY d.number",
        )
        .bind(space)
        .fetch_all(&self.0)
        .await?;
        rows.iter().map(view).collect()
    }

    /// The owner has it before them, so its time begins again.
    pub async fn opened_draft(&self, tap: Tap<'_>, number: i64) -> Result<Tapped<()>> {
        let what = json(&("draft opened", number));
        self.draft_tap(tap, &what, number, async |tx| {
            let opened = sqlx::query(
                "UPDATE drafts SET opened_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
                WHERE number IN (SELECT number FROM open_drafts WHERE space=? AND number=?)",
            );
            let opened = opened.bind(tap.space).bind(number).execute(tx).await?;
            Ok(opened.rows_affected() > 0)
        })
        .await
    }

    pub async fn throw_away_draft(&self, tap: Tap<'_>, number: i64) -> Result<Tapped<()>> {
        let what = json(&("draft thrown away", number));
        self.draft_tap(tap, &what, number, async |tx| {
            end(tx, tap.space, number, End::ThrownAway).await
        })
        .await
    }

    async fn draft_tap(
        &self,
        tap: Tap<'_>,
        what: &str,
        number: i64,
        change: impl AsyncFnOnce(&mut SqliteConnection) -> Result<bool>,
    ) -> Result<Tapped<()>> {
        let mut tx = self.write().await?;
        if let Some(earlier) = tap.earlier(&mut tx, what, Touches::NoWork).await? {
            return Ok(earlier.into());
        }
        if !change(&mut tx).await? {
            let known: bool = sqlx::query_scalar(
                "SELECT EXISTS (SELECT 1 FROM drafts WHERE space=? AND number=?)",
            )
            .bind(tap.space)
            .bind(number)
            .fetch_one(&mut *tx)
            .await?;
            return Ok(match known {
                true => Refusal::Outdated.into(),
                false => Refusal::Missing.into(),
            });
        }
        let about = number.to_string();
        tap.record(&mut tx, what, &about, None).await?;
        tx.commit().await?;
        Ok(Tapped::Done(()))
    }

    /// At a start, so that the text of an old one does not stay until another one comes.
    pub async fn end_old_drafts(&self) -> Result<()> {
        let mut tx = self.write().await?;
        end_old(&mut tx).await?;
        tx.commit().await
    }

    /// The tasks whose first text a connected tool wrote, although the owner made them.
    pub async fn drafted_tasks(&self, space: &str) -> Result<Vec<String>> {
        sqlx::query_scalar("SELECT task FROM drafts WHERE space=? AND task IS NOT NULL")
            .bind(space)
            .fetch_all(&self.0)
            .await
    }
}
