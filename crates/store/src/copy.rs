//! A copy of the data of an earlier version, because nothing brings an upgrade back.

use std::path::Path;

use sqlx::{ConnectOptions, Connection, Error, Result, sqlite::SqliteConnectOptions};

use crate::{FOR_OTHERS, Worker};

/// A run that nobody has seen end.
pub struct NotStopped {
    pub worker: Worker,
    /// Empty for a thread.
    pub phase: String,
    /// The title of its task, or the project's name for a Lead.
    pub of: Option<String>,
    pub plugin: Option<String>,
}

/// The number of the data in this file. `None` if there is no data. Data from before there were
/// numbers has 0.
pub async fn data_number(file: &Path) -> Result<Option<i64>> {
    if !file.try_exists()? {
        return Ok(None);
    }
    let mut data = there(file).connect().await?;
    let number: i64 = sqlx::query_scalar("PRAGMA user_version")
        .fetch_one(&mut data)
        .await?;
    // An empty file has 0 too.
    let is_empty: bool = sqlx::query_scalar("SELECT NOT EXISTS(SELECT 1 FROM sqlite_master)")
        .fetch_one(&mut data)
        .await?;
    data.close().await?;
    Ok((!is_empty).then_some(number))
}

/// A moment in Unix seconds as the owner's clock shows it, for whoever has no [`crate::Store`] open.
pub async fn on_the_clock(at: i64) -> Result<String> {
    read_clock(
        "SELECT strftime('%Y-%m-%d %H:%M', ?, 'unixepoch', 'localtime')",
        Some(at),
    )
    .await
}

/// This moment with its seconds.
pub async fn now_on_the_clock() -> Result<String> {
    read_clock(
        "SELECT strftime('%Y-%m-%d %H:%M:%S', 'now', 'localtime')",
        None,
    )
    .await
}

async fn read_clock(question: &'static str, at: Option<i64>) -> Result<String> {
    let mut clock = SqliteConnectOptions::new()
        .in_memory(true)
        .connect()
        .await?;
    let question = sqlx::query_scalar(question);
    let question = match at {
        Some(at) => question.bind(at),
        None => question,
    };
    question.fetch_one(&mut clock).await
}

/// Every run in this file whose agent may still work, the oldest first.
pub async fn not_stopped(file: &Path) -> Result<Vec<NotStopped>> {
    type Row = (String, String, i64, String, Option<String>, Option<String>);
    let mut data = there(file).connect().await?;
    let rows: Vec<Row> = sqlx::query_as(
        "SELECT w.space, w.phase, w.generation, p.name, coalesce(t.title, j.name), o.plugin
        FROM workers w JOIN phases p ON p.space=w.space AND p.id=w.phase
        LEFT JOIN tasks t ON t.space=p.space AND t.id=p.task
        LEFT JOIN projects j ON j.space=p.space AND j.id=p.project
        LEFT JOIN plugin_runs o USING(space,phase,generation)
        WHERE w.stopped=0 ORDER BY w.rowid",
    )
    .fetch_all(&mut data)
    .await?;
    data.close().await?;
    let run = |(space, phase, generation, name, of, plugin)| NotStopped {
        worker: Worker {
            space,
            phase,
            generation,
        },
        phase: name,
        of,
        plugin,
    };
    Ok(rows.into_iter().map(run).collect())
}

/// Writes everything in this file into a new one, also what SQLite keeps beside it so far, and
/// reads the new one to see that it is whole. It needs nothing beside it.
pub async fn copy_data(file: &Path, to: &Path) -> Result<()> {
    let name = to.to_str().ok_or_else(|| {
        Error::Configuration(format!("{} is no name for a database", to.display()).into())
    })?;
    let mut data = there(file).connect().await?;
    sqlx::query("VACUUM INTO ?")
        .bind(name)
        .execute(&mut data)
        .await?;
    let number: i64 = sqlx::query_scalar("PRAGMA user_version")
        .fetch_one(&mut data)
        .await?;
    data.close().await?;

    let mut copy = there(to).read_only(true).connect().await?;
    let found: String = sqlx::query_scalar("PRAGMA integrity_check(1)")
        .fetch_one(&mut copy)
        .await?;
    let copied: i64 = sqlx::query_scalar("PRAGMA user_version")
        .fetch_one(&mut copy)
        .await?;
    copy.close().await?;
    if found != "ok" || copied != number {
        let why = format!("The copy of the database is not whole: {found}");
        return Err(Error::Configuration(why.into()));
    }
    Ok(())
}

/// Ends everything in this copy that the owner approved to start by itself. What became of it after the
/// copy was made is only in the newer data: it can have started, or the owner took it back. A copy of
/// an older version can be from before there was any of it.
pub async fn end_approvals(file: &Path) -> Result<()> {
    let mut copy = there(file).connect().await?;
    for (table, end) in [
        (
            "beforehand",
            "UPDATE beforehand SET ended='taken_back' WHERE ended IS NULL",
        ),
        // Later runs of the newer data went on in them, and nobody can take that out again.
        (
            "conversations",
            "UPDATE conversations SET state='leaves' WHERE state='kept'",
        ),
        // Its draft can be open already, and this copy knows nothing of it.
        (
            "draft_rights",
            "UPDATE draft_rights SET ended_by='went back',
                ended_at=CAST(unixepoch('subsec')*1000 AS INTEGER) WHERE ended_at IS NULL",
        ),
    ] {
        let has_some: bool = sqlx::query_scalar(
            "SELECT EXISTS (SELECT 1 FROM sqlite_master WHERE type='table' AND name=?)",
        )
        .bind(table)
        .fetch_one(&mut copy)
        .await?;
        if has_some {
            sqlx::query(end).execute(&mut copy).await?;
        }
    }
    copy.close().await
}

/// Changes nothing about how the file is kept.
fn there(file: &Path) -> SqliteConnectOptions {
    SqliteConnectOptions::new()
        .filename(file)
        .busy_timeout(FOR_OTHERS)
}
