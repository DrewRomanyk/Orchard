//! What plugins left. Until version 74 a program of another product could start agents for Orchard, and
//! the rows about that stay: what ran the earlier runs, and who may have written to their agents. No
//! run is added to them any more.

use std::collections::BTreeMap;

use sqlx::{Result, SqliteExecutor};

use crate::{
    Store,
    commands::{Refusal, Tap, Tapped, Touches},
    values::json,
    workers::Worker,
};

/// Which worker, as the first three values of a query.
const OF: &str = "space=?1 AND phase=?2 AND generation=?3";

/// A run whose agent a plugin was to start, and of which nobody knows that nothing is left.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PluginRun {
    pub plugin: String,
    /// When the plugin was told to start its agent. `None` if it never was, so there is none.
    pub go_at: Option<String>,
}

/// A run whose agent a plugin started, and which waits until the owner looked for it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct LeftRun {
    pub worker: Worker,
    pub plugin: String,
    pub go_at: String,
    /// The name of its account.
    pub account: String,
    /// See [`OfPlugin::product`]. The owner can have confirmed the account once more since this run began, and
    /// then with another one.
    pub product: Option<String>,
    /// That last confirmation: when it was, a space, and all that it said.
    pub confirmed: Option<String>,
    /// A mark of the confirmation that the run worked for, if one was kept.
    pub signed_in: Option<String>,
    /// Where the plugin was attached from, if that is known.
    pub folder: Option<String>,
}

/// An account whose agents a plugin started.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct OfPlugin {
    pub account: String,
    pub plugin: String,
    /// The product that the owner read when they confirmed this account. The name of the plugin says nothing
    /// about that, because anyone can give a plugin any name.
    pub product: Option<String>,
}

/// The product in `shown` of `plugin_accounts p`. That text is a plugin's own, so it can be anything.
const PRODUCT: &str = "CASE WHEN json_valid(p.shown) AND json_type(p.shown,'$.product')='text'
    THEN nullif(trim(json_extract(p.shown,'$.product')),'') END";

/// A model that a tool or a plugin named for a run.
#[derive(Clone, Debug, PartialEq, Eq, serde::Deserialize)]
pub struct Named {
    pub model: String,
    /// It worked. Otherwise it was only asked for.
    pub answered: bool,
}

/// How many models of one run are kept. A tool could name another one with each look.
const MOST_MODELS: i64 = 10;

/// What Orchard knows of somebody who wrote to the agents of a result in the product of a plugin.
/// That nobody did is no news, so it has no word.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Steered {
    pub wrote: Wrote,
    /// The IDs of the plugins that this is about, each once.
    pub plugins: Vec<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum Wrote {
    Yes,
    Unknown,
}

/// The same for each result of a space, or of one task, by its ID. The next run of a phase
/// goes on with the files of the one before, so they all count, up to the run that handed it in. A
/// run whose agent was never told to go has none to write to.
pub(crate) async fn steered(
    db: impl SqliteExecutor<'_>,
    space: &str,
    task: Option<&str>,
) -> Result<BTreeMap<String, Steered>> {
    let runs: Vec<(String, String, Option<bool>)> = sqlx::query_as(
        "SELECT r.id, u.plugin, u.steered FROM results r
        JOIN phases p ON p.space=r.space AND p.id=r.phase
        JOIN plugin_runs u ON u.space=r.space AND u.phase=r.phase
            AND u.generation>p.redo_after AND u.generation<=r.generation
        WHERE r.space=?1 AND (?2 IS NULL OR p.task=?2)
            AND r.superseded=0 AND u.go_at IS NOT NULL
            AND u.steered IS NOT 0 ORDER BY u.generation",
    )
    .bind(space)
    .bind(task)
    .fetch_all(db)
    .await?;
    let mut all: BTreeMap<String, Steered> = BTreeMap::new();
    for (result, plugin, steered) in runs {
        let wrote = match steered {
            Some(true) => Wrote::Yes,
            _ => Wrote::Unknown,
        };
        let new = Steered {
            wrote,
            plugins: vec![],
        };
        let one = all.entry(result).or_insert_with(|| new.clone());
        // What is certain says more than what is not.
        if wrote < one.wrote {
            *one = new;
        }
        if wrote == one.wrote && !one.plugins.contains(&plugin) {
            one.plugins.push(plugin);
        }
    }
    Ok(all)
}

impl Store {
    /// Every account that the owner ever confirmed for a plugin.
    pub async fn of_plugins(&self, space: &str) -> Result<Vec<OfPlugin>> {
        let sql = format!(
            "SELECT account,plugin,{PRODUCT} FROM plugin_accounts p WHERE space=? ORDER BY account"
        );
        let all: Vec<(String, String, Option<String>)> =
            sqlx::query_as(&sql).bind(space).fetch_all(&self.0).await?;
        let known = |(account, plugin, product)| OfPlugin {
            account,
            plugin,
            product,
        };
        Ok(all.into_iter().map(known).collect())
    }

    /// Every run that has ended for Orchard, and whose agent a plugin started, so that it may work on. The
    /// one that waits longest comes first.
    pub async fn left_by_plugins(&self, space: &str) -> Result<Vec<LeftRun>> {
        type Row = (
            String,
            i64,
            String,
            String,
            String,
            Option<String>,
            Option<String>,
            Option<String>,
            Option<String>,
        );
        let sql = format!(
            "SELECT phase,generation,o.plugin,o.go_at,a.name,{PRODUCT},p.confirmed_at||' '||p.shown,
                r.signed_in,g.folder
            FROM workers w JOIN plugin_runs o USING(space,phase,generation)
            JOIN runs r USING(space,phase,generation)
            LEFT JOIN unproven_ends u USING(space,phase,generation)
            JOIN accounts a ON a.space=r.space AND a.id=r.account
            LEFT JOIN plugin_accounts p ON p.space=r.space AND p.account=r.account AND p.plugin=o.plugin
            LEFT JOIN plugins g ON g.space=o.space AND g.id=o.plugin
            WHERE w.space=? AND state<>'active' AND stopped=0 AND o.go_at IS NOT NULL
                AND u.accepted_at IS NULL ORDER BY o.go_at, phase"
        );
        let rows: Vec<Row> = sqlx::query_as(&sql).bind(space).fetch_all(&self.0).await?;
        let left = rows.into_iter().map(
            |(phase, generation, plugin, go_at, account, product, confirmed, signed_in, folder)| {
                LeftRun {
                    worker: Worker {
                        space: space.into(),
                        phase,
                        generation,
                    },
                    plugin,
                    go_at,
                    account,
                    product,
                    confirmed,
                    signed_in,
                    folder,
                }
            },
        );
        Ok(left.collect())
    }

    /// The owner looked for the agent of this one run, which a plugin started, and says that it does not
    /// work any more. So its place is given away. It counts for no other run.
    pub async fn accept_end(&self, tap: Tap<'_>, worker: &Worker) -> Result<Tapped<()>> {
        let what = json(&("looked", &worker.phase, worker.generation));
        let mut tx = self.write().await?;
        if let Some(earlier) = tap.earlier(&mut tx, &what, Touches::NoWork).await? {
            return Ok(earlier.into());
        }
        let sql = format!(
            "INSERT INTO unproven_ends(space,phase,generation,accepted_at,why)
            SELECT space,phase,generation,strftime('%Y-%m-%dT%H:%M:%fZ','now'),?4
            FROM workers JOIN plugin_runs USING(space,phase,generation)
            WHERE {OF} AND state<>'active' AND stopped=0 AND go_at IS NOT NULL
            ON CONFLICT DO NOTHING"
        );
        let accepted = sqlx::query(&sql)
            .bind(&worker.space)
            .bind(&worker.phase)
            .bind(worker.generation)
            .bind("A plugin started its agent, and the owner looked for it")
            .execute(&mut *tx)
            .await?;
        if accepted.rows_affected() == 0 {
            return Ok(Refusal::Outdated.into());
        }
        tap.record(&mut tx, &what, &worker.phase, None).await?;
        tx.commit().await?;
        Ok(Tapped::Done(()))
    }

    /// When the owner accepted the end of exactly this run, if they did.
    pub async fn accepted_end(&self, worker: &Worker) -> Result<Option<String>> {
        sqlx::query_scalar(&format!("SELECT accepted_at FROM unproven_ends WHERE {OF}"))
            .bind(&worker.space)
            .bind(&worker.phase)
            .bind(worker.generation)
            .fetch_optional(&self.0)
            .await
    }

    /// Whether the log of this run has exactly this line already, also from before a restart.
    pub async fn has_logged(&self, worker: &Worker, line: &str) -> Result<bool> {
        let sql = format!("SELECT EXISTS (SELECT 1 FROM log_lines WHERE {OF} AND text=?4)");
        sqlx::query_scalar(&sql)
            .bind(&worker.space)
            .bind(&worker.phase)
            .bind(worker.generation)
            .bind(line)
            .fetch_one(&self.0)
            .await
    }

    /// Keeps a model that was named for this run. One that answers again after another one moves to
    /// the end, so the last one that answered is the one at work. Returns whether that is news.
    pub async fn name_model(&self, worker: &Worker, named: &Named) -> Result<bool> {
        let or = if named.answered { "REPLACE" } else { "IGNORE" };
        let sql = format!(
            "INSERT OR {or} INTO run_models(space,phase,generation,model,answered)
            SELECT ?1,?2,?3,?4,?5 WHERE ((SELECT count(*) FROM run_models WHERE {OF}) < ?6
                OR EXISTS (SELECT 1 FROM run_models WHERE {OF} AND model=?4 AND answered=?5))
            AND (?4,?5) IS NOT (SELECT model,answered FROM run_models WHERE {OF}
                ORDER BY rowid DESC LIMIT 1)"
        );
        let add = sqlx::query(&sql)
            .bind(&worker.space)
            .bind(&worker.phase)
            .bind(worker.generation)
            .bind(&named.model)
            .bind(named.answered)
            .bind(MOST_MODELS);
        Ok(self.change(add).await?.rows_affected() == 1)
    }
}
