//! Making a table anew, for a change that `ALTER TABLE` cannot do. Everything here is part of the
//! upgrade's own transaction, so it happened as a whole or not at all.

use std::collections::BTreeSet;

use sqlx::{Error, Executor, Result, SqliteConnection};

/// Before this, `phases` allowed none without a project, and a thread has none. The table itself says
/// whether this has to happen. A number could come from a build that never got this far.
///
/// The connection needs foreign keys off, or dropping the old table would delete what refers to it,
/// and `legacy_alter_table` on, or everything that refers to it would follow the old one to its new
/// name. So this looks itself whether a reference got lost.
pub(crate) async fn phases(tx: &mut SqliteConnection) -> Result<()> {
    let required = "SELECT \"notnull\" FROM pragma_table_info('phases') WHERE name='project'";
    let required: Option<bool> = sqlx::query_scalar(required)
        .fetch_optional(&mut *tx)
        .await?;
    if required != Some(true) {
        return Ok(());
    }
    let before = broken(tx).await?;
    // They took it for granted that a phase has a project. `schema.sql` and `host.sql` make them again.
    for old in [
        "DROP VIEW IF EXISTS phase_owners",
        "DROP TRIGGER IF EXISTS results_update",
        "DROP TRIGGER IF EXISTS kept_insert",
        "DROP TRIGGER IF EXISTS feedback_insert",
    ] {
        tx.execute(old).await?;
    }
    let had = columns(tx, "phases").await?;
    tx.execute("ALTER TABLE phases RENAME TO phases_before")
        .await?;
    step("phases renamed");
    tx.execute(table("phases")).await?;
    step("phases made");
    let has = columns(tx, "phases").await?;
    if let Some(lost) = had.iter().find(|column| !has.contains(column)) {
        return Err(not_moved(&format!(
            "this version does not know `{lost}` in `phases`"
        )));
    }
    let all: String = had.iter().map(|name| format!(", \"{name}\"")).collect();
    let copy = format!("INSERT INTO phases(rowid{all}) SELECT rowid{all} FROM phases_before");
    tx.execute(&*copy).await?;
    step("phases copied");
    // It takes its index along, and `schema.sql` makes that again.
    tx.execute("DROP TABLE phases_before").await?;
    step("phases dropped");
    if let Some((child, _, parent, _)) = broken(tx).await?.difference(&before).next() {
        return Err(not_moved(&format!(
            "something in `{child}` would lose what it refers to in `{parent}`"
        )));
    }
    step("phases checked");
    Ok(())
}

/// No Host ever wrote these rows, only the tests of that time did, so nothing knows what one of them
/// would mean today. Should there be one after all, it is not thrown away without a word.
pub(crate) async fn is_empty(tx: &mut SqliteConnection) -> Result<()> {
    for old in [
        "heads",
        "subscriptions",
        "automatic_batches",
        "grants",
        "actions",
        "chosen_people",
        "events",
    ] {
        if columns(tx, old).await?.is_empty() {
            continue;
        }
        let which = match old {
            "events" => "WHERE connection IS NOT NULL",
            _ => "",
        };
        let some = format!("SELECT EXISTS (SELECT 1 FROM {old} {which})");
        if sqlx::query_scalar(&some).fetch_one(&mut *tx).await? {
            return Err(not_moved(&format!(
                "`{old}` has something in it that this version does not know"
            )));
        }
    }
    Ok(())
}

fn not_moved(why: &str) -> Error {
    let why =
        format!("Orchard could not bring its data up to this version: {why}. Nothing was changed.");
    Error::Configuration(why.into())
}

async fn columns(tx: &mut SqliteConnection, table: &str) -> Result<Vec<String>> {
    sqlx::query_scalar("SELECT name FROM pragma_table_info(?) ORDER BY cid")
        .bind(table)
        .fetch_all(tx)
        .await
}

/// A row that refers to something that is not there: its table, its number, the other table, and
/// which of its references it is. The rebuild keeps all four.
type Broken = (String, Option<i64>, String, i64);

/// Data can have some for a reason of its own. That is no reason not to start.
async fn broken(tx: &mut SqliteConnection) -> Result<BTreeSet<Broken>> {
    let all: Vec<Broken> = sqlx::query_as("PRAGMA foreign_key_check")
        .fetch_all(tx)
        .await?;
    Ok(all.into_iter().collect())
}

/// The statement in `schema.sql` that makes a table, so that there is only one.
fn table(name: &str) -> &'static str {
    let all = include_str!("schema.sql");
    let start = all.find(&format!("CREATE TABLE IF NOT EXISTS {name} ("));
    let from = &all[start.expect("schema.sql makes it")..];
    let end = from.find(") STRICT;").expect("every table is strict");
    &from[..end + ") STRICT;".len()]
}

/// Dies here if `ORCHARD_DIE_AT` names this step, the way a power cut would. Only debug builds have
/// it.
pub(crate) fn step(name: &str) {
    if cfg!(debug_assertions) && std::env::var("ORCHARD_DIE_AT").is_ok_and(|at| at == name) {
        let own = std::process::id().to_string();
        let _ = std::process::Command::new("/bin/kill")
            .args(["-9", &own])
            .status();
        loop {
            std::thread::park();
        }
    }
}
