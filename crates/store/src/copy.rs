//! A copy of the data of an earlier version, because nothing brings an upgrade back.

use std::path::Path;

use sqlx::{ConnectOptions, Connection, Error, Result, sqlite::SqliteConnectOptions};

use crate::{FOR_OTHERS, VERSION};

/// The number of the data in this file, if [`crate::Store::open`] would change it to a newer one.
pub async fn older_data(file: &Path) -> Result<Option<i64>> {
    if !file.try_exists()? {
        return Ok(None);
    }
    let mut data = there(file).connect().await?;
    let number: i64 = sqlx::query_scalar("PRAGMA user_version")
        .fetch_one(&mut data)
        .await?;
    // Data from before there were numbers has 0, as an empty file does.
    let is_empty: bool = sqlx::query_scalar("SELECT NOT EXISTS(SELECT 1 FROM sqlite_master)")
        .fetch_one(&mut data)
        .await?;
    data.close().await?;
    Ok((number < VERSION && !is_empty).then_some(number))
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
