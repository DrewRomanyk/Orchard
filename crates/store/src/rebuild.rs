//! Making a table anew, for a change that `ALTER TABLE` cannot do. Everything here is part of the
//! upgrade's own transaction, so it happened as a whole or not at all.

use sqlx::{Error, Executor, Result, Row, SqliteConnection};

/// Before this, `phases` allowed none without a project, and a thread has none.
///
/// The connection needs foreign keys off, or dropping the old table would delete what refers to it,
/// and `legacy_alter_table` on, or everything that refers to it would follow the old one to its new
/// name. So this checks what refers to a phase itself.
pub(crate) async fn phases(tx: &mut SqliteConnection) -> Result<()> {
    let required = "SELECT \"notnull\" FROM pragma_table_info('phases') WHERE name='project'";
    let required: Option<bool> = sqlx::query_scalar(required)
        .fetch_optional(&mut *tx)
        .await?;
    if required != Some(true) {
        return Ok(());
    }
    tx.execute("ALTER TABLE phases RENAME TO phases_before")
        .await?;
    step("phases renamed");
    tx.execute(table("phases")).await?;
    step("phases made");
    let columns = "rowid,space,id,project,task,position,name,purpose,proof,read_only,skills,\
                   redo_after";
    let copy = format!("INSERT INTO phases({columns}) SELECT {columns} FROM phases_before");
    tx.execute(&*copy).await?;
    step("phases copied");
    // It takes its index along, and `schema.sql` makes that again.
    tx.execute("DROP TABLE phases_before").await?;
    step("phases dropped");
    for row in tx.fetch_all("PRAGMA foreign_key_check").await? {
        let (child, parent): (&str, &str) = (row.try_get(0)?, row.try_get(2)?);
        if child == "phases" || parent == "phases" {
            let why = format!(
                "Orchard could not bring its data up to this version: something in `{child}` \
                 refers to something in `{parent}` that is not there. Nothing was changed."
            );
            return Err(Error::Configuration(why.into()));
        }
    }
    step("phases checked");
    Ok(())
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
