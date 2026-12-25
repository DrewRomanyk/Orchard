//! A copy of the data of an earlier version, because nothing brings an upgrade back.

use std::path::Path;

use sqlx::{ConnectOptions, Connection, Error, Result, sqlite::SqliteConnectOptions};

use crate::FOR_OTHERS;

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

/// Changes nothing about how the file is kept.
fn there(file: &Path) -> SqliteConnectOptions {
    SqliteConnectOptions::new()
        .filename(file)
        .busy_timeout(FOR_OTHERS)
}
