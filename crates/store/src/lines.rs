//! The changes of a task. Each has steps of its own that build it, one accepted result and one pull
//! request that counts. The data calls one a line, because a change there is anything that happened. See
//! decision 024.

use sqlx::{Result, SqliteConnection};

/// Whatever was built and sent for a task from before there were lines is of the one change that it always
/// had, which [`fill`] makes. A row that names one already keeps it.
pub(crate) async fn from_before(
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

/// Gives each task from before there were lines the one that it always had.
pub(crate) async fn fill(tx: &mut SqliteConnection) -> Result<()> {
    let sql = "INSERT INTO lines(space,id,task,number) SELECT space, id||'-1', id, 1 FROM tasks
        WHERE NOT EXISTS (SELECT 1 FROM lines l WHERE l.space=tasks.space AND l.task=tasks.id)";
    sqlx::query(sql).execute(tx).await?;
    Ok(())
}

/// Another change of this task, after those that it has. Gives its ID.
pub(crate) async fn add(tx: &mut SqliteConnection, space: &str, task: &str) -> Result<String> {
    // A line is never deleted, so no ID comes twice.
    sqlx::query_scalar(
        "INSERT INTO lines(space,id,task,number)
        SELECT ?1, ?2||'-'||(count(*)+1), ?2, coalesce(max(number),0)+1 FROM lines
        WHERE space=?1 AND task=?2 RETURNING id",
    )
    .bind(space)
    .bind(task)
    .fetch_one(tx)
    .await
}

/// The change that this result is the work of. `None` if there is no such result, or it is a design.
pub(crate) async fn of_result(
    tx: &mut SqliteConnection,
    space: &str,
    result: &str,
) -> Result<Option<String>> {
    let line: Option<Option<String>> = sqlx::query_scalar(
        "SELECT p.line FROM results r JOIN phases p ON p.space=r.space AND p.id=r.phase
        WHERE r.space=? AND r.id=?",
    )
    .bind(space)
    .bind(result)
    .fetch_optional(tx)
    .await?;
    Ok(line.flatten())
}

/// The change that this pull request is of, if that is one of this task.
pub(crate) async fn of_sending(
    tx: &mut SqliteConnection,
    space: &str,
    (task, id): (&str, &str),
) -> Result<Option<String>> {
    sqlx::query_scalar("SELECT line FROM sendings WHERE space=? AND task=? AND id=?")
        .bind(space)
        .bind(task)
        .bind(id)
        .fetch_optional(tx)
        .await
}

/// The change that this wish is for, if that is one of this task.
pub(crate) async fn of_wish(
    tx: &mut SqliteConnection,
    space: &str,
    (task, id): (&str, &str),
) -> Result<Option<String>> {
    sqlx::query_scalar("SELECT line FROM create_wishes WHERE space=? AND task=? AND id=?")
        .bind(space)
        .bind(task)
        .bind(id)
        .fetch_optional(tx)
        .await
}

/// The first change of a task, for whoever shows or asks about the task as a whole. A design cannot name
/// more than one yet, so this is all of them.
pub(crate) async fn first(
    tx: &mut SqliteConnection,
    space: &str,
    task: &str,
) -> Result<Option<String>> {
    sqlx::query_scalar("SELECT id FROM lines WHERE space=? AND task=? ORDER BY number LIMIT 1")
        .bind(space)
        .bind(task)
        .fetch_optional(tx)
        .await
}
