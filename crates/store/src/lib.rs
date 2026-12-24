mod actions;
mod beforehand;
mod board;
mod checks;
mod commands;
mod comments;
mod drops;
mod events;
mod host;
mod initiatives;
mod leads;
mod plugins;
mod projects;
mod read;
mod requests;
mod results;
mod runs;
mod sessions;
mod talk;
mod tasks;
mod values;
mod waits;
mod words;
mod workers;

pub use actions::{Act, Outcome as ActionOutcome};
pub use beforehand::{ByItself, StartsByItself, StartsShown, StartsView, ToStart};
pub use board::{Dropped, NewsView, PlanView, Speaker, WaitView, WordView};
pub use checks::{CheckOn, CheckState, OUTPUT_BYTES, ProjectCheck};
pub use commands::{Refusal, Tap, Tapped};
pub use comments::Who;
pub use drops::{Dropping, TakingUp};
pub use events::{Change, CheckResult, Head, Recorded, Saved, Snapshot, Watch};
pub use host::{
    Begun, Call, FeedbackView, Given, Handling, MOST_FEEDBACK, Made, NextCheck, Owed, Reported,
    Standing,
};
pub use initiatives::{Aim, Completing, InitiativeView, Told, WarningView};
pub use leads::{LeadShown, LeadStarted, Moved, Rewording};
pub use plugins::{KnownPlugin, Offered, PluginAccount, PluginRun};
pub use projects::{NewProject, Settings};
pub use read::*;
pub use requests::{Answered, Asked, Asking, Choice, Receipt, Wording};
pub use results::{
    Attached, CheckShown, Decide, Finished, MOST_EVIDENCE, Receiver, Undoes, Verdict,
};
pub use runs::{Ending, LogKind, NO_RESET, Process, SetAside};
pub use sessions::Role;
pub use sqlx::Error;
pub use talk::{Said as LeadSaid, TalkForLead, TalkShown, TalkState, TalkView};
pub use tasks::{Approve, NewPhase, NewTask, Published};
pub use waits::{Impossible, NewWait, Plan, Planned};
pub use words::{AcceptedCommit, Report, Says, Taken};
pub use workers::{Batch, Handed, Order, Progress, Reach, Replaced, Saving, Shown, Worker};

use std::path::Path;

use sqlx::{
    Connection, Executor, Result, Sqlite, SqliteConnection, SqlitePool, Transaction,
    sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePoolOptions},
};

pub struct Store(SqlitePool);

/// Of everything in `schema.sql` and `host.sql`. Raise it with every change there. What
/// `CREATE … IF NOT EXISTS` cannot do, such as another column, is a step in [`Store::upgrade`].
const VERSION: i64 = 9;

#[derive(Debug, Clone, Copy)]
pub struct Approval<'a> {
    pub space: &'a str,
    pub task: &'a str,
    pub revision: i64,
    pub actor: &'a str,
    pub command: &'a str,
}

#[derive(Debug, PartialEq, Eq)]
pub enum Outcome {
    Created(i64),
    Replay(i64),
    CommandConflict,
    AlreadyApproved,
    StaleOrMissing,
}

impl Store {
    pub async fn open(path: &Path) -> Result<Self> {
        let options = SqliteConnectOptions::new()
            .filename(path)
            .create_if_missing(true)
            .journal_mode(SqliteJournalMode::Wal)
            .foreign_keys(true);
        let pool = SqlitePoolOptions::new()
            .after_release(|conn, _| Box::pin(holds_no_lock(conn)))
            .connect_with(options)
            .await?;
        let store = Self(pool);
        store.upgrade().await?;
        Ok(store)
    }

    /// Bring data from an earlier version up to this one, as a whole or not at all. Data of this
    /// version stays as it is. The error for a newer one is a [`Error::Configuration`] that says
    /// what to do.
    async fn upgrade(&self) -> Result<()> {
        let mut tx = self.write().await?;
        let version: i64 = sqlx::query_scalar("PRAGMA user_version")
            .fetch_one(&mut *tx)
            .await?;
        if version > VERSION {
            let why = "A newer Orchard has used this data, and this one could damage it. Nothing \
                       was changed. Start the newer Orchard instead.";
            return Err(Error::Configuration(why.into()));
        }
        if version < 2 {
            // It leaves out dropped tasks since then. A view holds no data.
            tx.execute("DROP VIEW IF EXISTS lead_queue").await?;
        }
        if version < 4 {
            // It moved a task up whenever its merge was read again.
            tx.execute("DROP TRIGGER IF EXISTS words_update").await?;
        }
        // Also for this version. One from before there were numbers can have used the data since.
        tx.execute(sqlx::raw_sql(include_str!("schema.sql")))
            .await?;
        tx.execute(sqlx::raw_sql(include_str!("host.sql"))).await?;
        let number = format!("PRAGMA user_version = {VERSION}");
        tx.execute(&*number).await?;
        tx.commit().await
    }

    /// Nobody has looked since the last Host. What a source said counts again once it says it
    /// again. Only for a Host that starts and has the data for itself, or it would take this away
    /// from the one that runs.
    pub async fn forget_reads(&self) -> Result<()> {
        sqlx::query("UPDATE words SET fresh=0 WHERE fresh=1 AND source<>'owner'")
            .execute(&self.0)
            .await?;
        Ok(())
    }

    pub async fn close(self) {
        self.0.close().await;
    }

    /// Every write takes the lock first, so what it checked still holds when it commits.
    async fn write(&self) -> Result<Transaction<'static, Sqlite>> {
        self.0.begin_with("BEGIN IMMEDIATE").await
    }

    pub async fn advance_design(&self, space: &str, task: &str, revision: i64) -> Result<bool> {
        let changed = sqlx::query(
            "INSERT INTO designs(space,task,revision) VALUES (?,?,?)
            ON CONFLICT(space,task) DO UPDATE SET revision = excluded.revision
            WHERE excluded.revision > designs.revision",
        )
        .bind(space)
        .bind(task)
        .bind(revision)
        .execute(&self.0)
        .await?;
        Ok(changed.rows_affected() == 1)
    }

    pub async fn approve_implementation(&self, a: Approval<'_>) -> Result<Outcome> {
        let mut tx = self.write().await?;
        let previous: Option<(i64, String, i64, String)> = sqlx::query_as(
            "SELECT id, task, revision, actor FROM implementation_requests
                WHERE space = ? AND command = ?",
        )
        .bind(a.space)
        .bind(a.command)
        .fetch_optional(&mut *tx)
        .await?;
        if let Some((id, task, revision, actor)) = previous {
            tx.commit().await?;
            return Ok(
                if (task.as_str(), revision, actor.as_str()) == (a.task, a.revision, a.actor) {
                    Outcome::Replay(id)
                } else {
                    Outcome::CommandConflict
                },
            );
        }

        let current: Option<i64> =
            sqlx::query_scalar("SELECT revision FROM designs WHERE space=? AND task=?")
                .bind(a.space)
                .bind(a.task)
                .fetch_optional(&mut *tx)
                .await?;
        if current != Some(a.revision) {
            tx.commit().await?;
            return Ok(Outcome::StaleOrMissing);
        }

        let id: Option<i64> = sqlx::query_scalar(
            "INSERT INTO implementation_requests
            (space,task,revision,actor,command) VALUES (?,?,?,?,?)
            ON CONFLICT(space,task,revision) DO NOTHING RETURNING id",
        )
        .bind(a.space)
        .bind(a.task)
        .bind(a.revision)
        .bind(a.actor)
        .bind(a.command)
        .fetch_optional(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(id.map_or(Outcome::AlreadyApproved, Outcome::Created))
    }

    pub async fn pending(&self, space: &str) -> Result<Vec<i64>> {
        sqlx::query_scalar(
            "SELECT r.id FROM implementation_requests r
           JOIN designs d USING(space,task,revision)
           WHERE r.space=? AND r.acknowledged=0 ORDER BY r.id",
        )
        .bind(space)
        .fetch_all(&self.0)
        .await
    }

    pub async fn acknowledge(&self, space: &str, id: i64) -> Result<bool> {
        let changed = sqlx::query(
            "UPDATE implementation_requests SET acknowledged=1
            WHERE space=? AND id=? AND acknowledged=0",
        )
        .bind(space)
        .bind(id)
        .execute(&self.0)
        .await?;
        Ok(changed.rows_affected() == 1)
    }
}

/// False closes the connection instead of returning it to the pool.
///
/// In sqlx 0.8.6 a caller cancelled just after `begin_with` takes the write lock leaves the
/// transaction open, and every later write then fails as locked. Remove this once
/// `a_crash_while_saving_leaves_all_or_nothing` passes without it on a newer sqlx.
async fn holds_no_lock(conn: &mut SqliteConnection) -> Result<bool> {
    // Lets an ordinary rollback that is already queued finish first.
    conn.ping().await?;
    Ok(!conn.is_in_transaction())
}
