//! Making a table anew, for a change that `ALTER TABLE` cannot do. Everything here is part of the
//! upgrade's own transaction, so it happened as a whole or not at all.

use std::collections::BTreeSet;

use sqlx::{Error, Executor, Result, SqliteConnection};

/// Before this, `phases` allowed none without a project, and a thread has none. The table itself says
/// whether this has to happen. A number could come from a build that never got this far.
pub(crate) async fn phases(tx: &mut SqliteConnection) -> Result<()> {
    let required = "SELECT \"notnull\" FROM pragma_table_info('phases') WHERE name='project'";
    let required: Option<bool> = sqlx::query_scalar(required)
        .fetch_optional(&mut *tx)
        .await?;
    if required != Some(true) {
        return Ok(());
    }
    // They took it for granted that a phase has a project.
    let old = [
        "DROP VIEW IF EXISTS phase_owners",
        "DROP TRIGGER IF EXISTS results_update",
        "DROP TRIGGER IF EXISTS kept_insert",
        "DROP TRIGGER IF EXISTS feedback_insert",
    ];
    anew(tx, "phases", &old).await
}

/// Before this, an action was done or not. Now it can have asked for something that comes later.
pub(crate) async fn actions(tx: &mut SqliteConnection) -> Result<()> {
    let old = "SELECT EXISTS (SELECT 1 FROM sqlite_master WHERE type='table'
        AND name='artifact_actions' AND sql NOT LIKE '%''asked''%')";
    if !sqlx::query_scalar(old).fetch_one(&mut *tx).await? {
        return Ok(());
    }
    anew(
        tx,
        "artifact_actions",
        &["DROP VIEW IF EXISTS open_actions"],
    )
    .await
}

/// Before this, a run asked one question. Each of those keeps everything and is the first of its run.
pub(crate) async fn requests(tx: &mut SqliteConnection) -> Result<()> {
    let has = columns(tx, "requests").await?;
    if has.is_empty() || has.iter().any(|column| column == "place") {
        return Ok(());
    }
    anew(tx, "requests", &[]).await
}

/// Before this, whatever started by itself came with the approval of a design. Each of those still does.
pub(crate) async fn beforehand(tx: &mut SqliteConnection) -> Result<()> {
    let has = columns(tx, "beforehand").await?;
    if has.is_empty() || has.iter().any(|column| column == "designs") {
        return Ok(());
    }
    anew(tx, "beforehand", &[]).await
}

/// Before this, only an agent that designs answered a finding, always with a version of its design.
pub(crate) async fn finding_answers(tx: &mut SqliteConnection) -> Result<()> {
    anew(tx, "finding_answers", &[]).await
}

/// Before this, only the owner or the Lead decided about a result. Each of those stays as it is.
pub(crate) async fn decisions(tx: &mut SqliteConnection) -> Result<()> {
    let has = columns(tx, "result_decisions").await?;
    if has.is_empty() || has.iter().any(|column| column == "beforehand") {
        return Ok(());
    }
    anew(tx, "result_decisions", &[]).await
}

/// A page can still have a file by number after another page deleted its project.
pub(crate) async fn evidence_files(tx: &mut SqliteConnection) -> Result<()> {
    let old = "SELECT EXISTS (SELECT 1 FROM sqlite_master WHERE type='table'
        AND name='evidence_files' AND sql NOT LIKE '%AUTOINCREMENT%')";
    if !sqlx::query_scalar(old).fetch_one(&mut *tx).await? {
        return Ok(());
    }
    anew(tx, "evidence_files", &[]).await?;
    // An open page may still have pictures whose numbers the old table forgot on deletion.
    let moved = tx
        .execute(
            "UPDATE sqlite_sequence SET seq=seq+(1<<40)
             WHERE name='evidence_files' AND seq+(1<<40)+1 < (1<<53)",
        )
        .await?;
    if moved.rows_affected() != 1 {
        return Err(not_moved("no safe number for the next picture"));
    }
    Ok(())
}

/// `schema.sql` and `host.sql` make again whatever is in `old`.
///
/// The connection needs foreign keys off, or dropping the old table would delete what refers to it,
/// and `legacy_alter_table` on, or everything that refers to it would follow the old one to its new
/// name. So this looks itself whether a reference got lost.
async fn anew(tx: &mut SqliteConnection, name: &str, old: &[&str]) -> Result<()> {
    let before = broken(tx).await?;
    for old in old {
        tx.execute(*old).await?;
    }
    let had = columns(tx, name).await?;
    let rename = format!("ALTER TABLE {name} RENAME TO {name}_before");
    tx.execute(&*rename).await?;
    step(&format!("{name} renamed"));
    tx.execute(table(name)).await?;
    step(&format!("{name} made"));
    let has = columns(tx, name).await?;
    if let Some(lost) = had.iter().find(|column| !has.contains(column)) {
        return Err(not_moved(&format!(
            "this version does not know `{lost}` in `{name}`"
        )));
    }
    let all: String = had.iter().map(|one| format!(", \"{one}\"")).collect();
    let copy = format!("INSERT INTO {name}(rowid{all}) SELECT rowid{all} FROM {name}_before");
    tx.execute(&*copy).await?;
    keep_numbers(tx, name).await?;
    step(&format!("{name} copied"));
    // It takes its indexes and triggers along, and `schema.sql` makes them again.
    let drop = format!("DROP TABLE {name}_before");
    tx.execute(&*drop).await?;
    step(&format!("{name} dropped"));
    if let Some((child, _, parent, _)) = broken(tx).await?.difference(&before).next() {
        return Err(not_moved(&format!(
            "something in `{child}` would lose what it refers to in `{parent}`"
        )));
    }
    step(&format!("{name} checked"));
    Ok(())
}

/// A number that was given once is never given again, also if its row is gone. SQLite remembers the last
/// one of a table with `AUTOINCREMENT`, but the new table only knows of the rows that were copied.
async fn keep_numbers(tx: &mut SqliteConnection, name: &str) -> Result<()> {
    // Copying an empty table creates a zero counter even if it never had one.
    // Keep the copy's counter only when AUTOINCREMENT itself is new.
    let counted: bool = sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM sqlite_master WHERE type='table'
            AND name=?||'_before' AND sql LIKE '%AUTOINCREMENT%')",
    )
    .bind(name)
    .fetch_one(&mut *tx)
    .await?;
    if !counted {
        return Ok(());
    }
    sqlx::query("DELETE FROM sqlite_sequence WHERE name=?")
        .bind(name)
        .execute(&mut *tx)
        .await?;
    sqlx::query(
        "INSERT INTO sqlite_sequence(name,seq)
        SELECT ?1, seq FROM sqlite_sequence WHERE name=?1||'_before'",
    )
    .bind(name)
    .execute(tx)
    .await?;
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
