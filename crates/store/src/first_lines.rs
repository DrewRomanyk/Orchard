//! The step of an update that gives each task from before there were lines the one change that it had.

use sqlx::{Result, SqliteConnection};

/// Whatever was built and sent for a task from before there were lines is of the one change that it always
/// had, which [`crate::rebuild::lines`] makes. A row that names one already keeps it.
pub(crate) async fn of_each_task(
    tx: &mut SqliteConnection,
    is_there: impl Fn(&str) -> bool,
) -> Result<()> {
    for old in [
        // They were about the whole task.
        "INDEX IF EXISTS sent_once",
        "INDEX IF EXISTS one_wish",
        "TRIGGER IF EXISTS drafts_accepted",
        "TRIGGER IF EXISTS drafts_left_out",
        "TRIGGER IF EXISTS drafts_insert",
        "TRIGGER IF EXISTS draft_yes_sent_back",
        "TRIGGER IF EXISTS draft_yes_brought_back",
        // This is no news of any task, and would put all of them on top of the list.
        "TRIGGER IF EXISTS sendings_update",
        "TRIGGER IF EXISTS create_wishes_update",
        // Nothing here moves to another change, but it had none.
        "TRIGGER IF EXISTS a_step_stays_with_its_change",
        "TRIGGER IF EXISTS a_pull_request_stays_with_its_change",
        "TRIGGER IF EXISTS a_wish_stays_with_its_change",
    ] {
        sqlx::query(&format!("DROP {old}"))
            .execute(&mut *tx)
            .await?;
    }
    for (table, its) in [
        (
            "phases",
            "UPDATE phases SET line=task||'-1' WHERE line IS NULL AND task IS NOT NULL AND designs=0",
        ),
        (
            "sendings",
            "UPDATE sendings SET line=coalesce((SELECT p.line FROM results r
                    JOIN phases p ON p.space=r.space AND p.id=r.phase
                    WHERE r.space=sendings.space AND r.id=sendings.result), task||'-1')
                WHERE line IS NULL",
        ),
        (
            "create_wishes",
            "UPDATE create_wishes SET line=coalesce((SELECT p.line FROM phases p
                    WHERE p.space=create_wishes.space AND p.id=create_wishes.phase), task||'-1')
                WHERE line IS NULL",
        ),
    ] {
        if is_there(table) {
            sqlx::query(its).execute(&mut *tx).await?;
        }
    }
    Ok(())
}
