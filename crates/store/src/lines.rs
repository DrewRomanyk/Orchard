//! The changes of a task. Each has steps of its own that build it, one accepted result and one pull
//! request that counts. The data calls one a line, because a change there is anything that happened. See
//! decision 024.

use sqlx::{Result, SqliteConnection};

/// Gives each task from before there were lines the one that it always had. Everything that was built and
/// sent for it is of that one, and nothing else about it changes.
pub(crate) async fn fill(tx: &mut SqliteConnection) -> Result<()> {
    for sql in [
        "INSERT INTO lines(space,id,task,number) SELECT space, id||'-1', id, 1 FROM tasks
        WHERE NOT EXISTS (SELECT 1 FROM lines l WHERE l.space=tasks.space AND l.task=tasks.id)",
        "UPDATE phases SET line=task||'-1' WHERE line IS NULL AND task IS NOT NULL AND designs=0",
        "UPDATE sendings SET line=task||'-1' WHERE line IS NULL",
        "UPDATE create_wishes SET line=task||'-1' WHERE line IS NULL",
    ] {
        sqlx::query(sql).execute(&mut *tx).await?;
    }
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
