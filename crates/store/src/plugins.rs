use std::{
    borrow::Cow,
    collections::{BTreeMap, BTreeSet},
};

use serde::Serialize;
use sqlx::{Result, SqliteConnection, SqliteExecutor};

use orchard_core::AccountKind;

use crate::{
    LogKind, Store,
    commands::{Refusal, Tap, Tapped, Touches},
    projects::kind_name,
    runs::{AtWork, Of, add_lines, at_work, cut_off},
    values::json,
    who_accepts::end_with_account,
    workers::{Worker, is_active},
};

/// Which worker, as the first three values of a query.
const OF: &str = "space=?1 AND phase=?2 AND generation=?3";

/// A run that a plugin looks after instead of Orchard's own guard.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PluginRun {
    pub plugin: String,
    /// The name that every call to the plugin carries. Nothing ever gets it a second time.
    pub run: String,
    /// It was told `go`, so its agent can have run.
    pub let_go: bool,
    /// The last `next` whose lines are stored. The plugin may forget what came before it.
    pub after: Option<String>,
    /// The start of the computer in which a closed room of it was about to begin. `None` if it never
    /// had one, and then there is none to end.
    pub room: Option<String>,
}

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
    /// Its agent is not closed yet, so its plugin can still say it.
    NotYet,
}

/// The same for each result of a space, of one task, or just one, by its ID. The next run of a phase
/// goes on with the files of the one before, so they all count, up to the run that handed it in. A
/// run whose agent was never told to go has none to write to.
pub(crate) async fn steered(
    db: impl SqliteExecutor<'_>,
    space: &str,
    task: Option<&str>,
    result: Option<&str>,
) -> Result<BTreeMap<String, Steered>> {
    let runs: Vec<(String, String, Option<bool>, bool)> = sqlx::query_as(
        "SELECT r.id, u.plugin, u.steered, w.stopped FROM results r
        JOIN phases p ON p.space=r.space AND p.id=r.phase
        JOIN plugin_runs u ON u.space=r.space AND u.phase=r.phase
            AND u.generation>p.redo_after AND u.generation<=r.generation
        JOIN workers w ON w.space=u.space AND w.phase=u.phase AND w.generation=u.generation
        WHERE r.space=?1 AND (?2 IS NULL OR p.task=?2) AND (?3 IS NULL OR r.id=?3)
            AND r.superseded=0 AND u.go_at IS NOT NULL
            AND NOT (u.steered IS 0 AND w.stopped) ORDER BY u.generation",
    )
    .bind(space)
    .bind(task)
    .bind(result)
    .fetch_all(db)
    .await?;
    let mut all: BTreeMap<String, Steered> = BTreeMap::new();
    for (result, plugin, steered, stopped) in runs {
        let wrote = match (steered, stopped) {
            (Some(true), _) => Wrote::Yes,
            // Its plugin can still say something else.
            (_, false) => Wrote::NotYet,
            (_, true) => Wrote::Unknown,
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

/// A plugin that was attached before, or is now.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct KnownPlugin {
    pub id: String,
    /// What the owner agreed that it is, runs and gets. The Host reads it.
    pub agreed: Option<String>,
    pub agreed_at: Option<String>,
    /// How often they took such a yes back.
    pub taken_back: i64,
    /// What the last one of those was for.
    pub agreed_before: Option<String>,
}

/// What the owner says yes to, and can take back.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub enum Yes<'a> {
    /// With all of its accounts.
    Plugin(&'a str),
    /// By Orchard's own ID.
    Account(&'a str),
}

/// What is left after the owner took back a yes. It is all from the step that did so, because the
/// Host must not depend on another look.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TakenBack {
    /// The Host must stop these.
    pub cut_off: Vec<Worker>,
    /// If the yes was to a plugin.
    pub plugin: Option<KnownPlugin>,
    /// As [`Store::plugin_accounts`].
    pub accounts: Vec<PluginAccount>,
}

/// Where a plugin was when it was attached.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PluginFolder {
    pub id: String,
    pub name: String,
    pub folder: String,
    pub agreed_at: Option<String>,
}

/// An account as a plugin offers it and as the owner saw it.
#[derive(Clone, Copy, Debug)]
pub struct Offered<'a> {
    pub plugin: &'a str,
    /// The plugin's own ID for it.
    pub theirs: &'a str,
    pub name: &'a str,
    /// Whose rules hold for it. That depends on who pays.
    pub kind: AccountKind,
    pub pays: &'a str,
    pub reach: &'a str,
    /// All that the plugin says about it. The Host reads it.
    pub shown: &'a str,
    /// What the page sent for that.
    pub sent: &'a str,
}

/// An account of a plugin that the owner confirmed.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PluginAccount {
    /// Orchard's own ID, as every other account has one.
    pub account: String,
    pub plugin: String,
    pub theirs: String,
    pub pays: String,
    pub reach: String,
    pub shown: String,
    pub confirmed_at: String,
    /// False once the owner took it back. Then nothing starts on it, and only its earlier runs count.
    pub holds: bool,
    /// How often they did.
    pub taken_back: i64,
    /// Goes up when the owner changes what the next one says, and when they confirm the account
    /// again. See [`Store::accept_risk`].
    pub risk: i64,
    /// Since when they accept an end that nobody can prove.
    pub risk_accepted_at: Option<String>,
}

impl Store {
    /// The plugin called `name` in `folder`. Another name there is another plugin. Its ID is made up
    /// from `name` the first time and stays.
    pub async fn know_plugin(&self, space: &str, name: &str, folder: &str) -> Result<KnownPlugin> {
        let mut tx = self.write().await?;
        let id = sqlx::query_scalar("SELECT id FROM plugins WHERE space=? AND folder=? AND name=?")
            .bind(space)
            .bind(folder)
            .bind(name)
            .fetch_optional(&mut *tx)
            .await?;
        if let Some(id) = id {
            return known_plugin(&mut tx, space, id).await;
        }
        let ids: Vec<String> = sqlx::query_scalar("SELECT id FROM plugins WHERE space=?")
            .bind(space)
            .fetch_all(&mut *tx)
            .await?;
        let id = free(name, |id| ids.iter().any(|taken| taken == id));
        sqlx::query("INSERT INTO plugins(space,id,folder,name) VALUES (?,?,?,?)")
            .bind(space)
            .bind(&id)
            .bind(folder)
            .bind(name)
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(KnownPlugin {
            id,
            ..KnownPlugin::default()
        })
    }

    /// Every plugin that was ever attached.
    pub async fn plugin_folders(&self, space: &str) -> Result<Vec<PluginFolder>> {
        let rows: Vec<(String, String, String, Option<String>)> = sqlx::query_as(
            "SELECT id,name,folder,agreed_at FROM plugins WHERE space=? ORDER BY id",
        )
        .bind(space)
        .fetch_all(&self.0)
        .await?;
        let all = rows.into_iter();
        Ok(all
            .map(|(id, name, folder, agreed_at)| PluginFolder {
                id,
                name,
                folder,
                agreed_at,
            })
            .collect())
    }

    /// What came of this tap if it was made before, also if that was another one. The Host asks
    /// before it compares anything itself.
    pub async fn agreed_before(
        &self,
        tap: Tap<'_>,
        plugin: &str,
        sent: &str,
    ) -> Result<Option<Tapped<String>>> {
        self.before(tap, &json(&("agree", plugin, sent))).await
    }

    /// The same for [`Store::confirm_account`].
    pub async fn confirmed_before(
        &self,
        tap: Tap<'_>,
        plugin: &str,
        theirs: &str,
        sent: &str,
    ) -> Result<Option<Tapped<String>>> {
        let what = json(&("confirm", plugin, theirs, sent));
        self.before(tap, &what).await
    }

    async fn before(&self, tap: Tap<'_>, what: &str) -> Result<Option<Tapped<String>>> {
        let mut store = self.0.acquire().await?;
        let earlier = tap.earlier(&mut store, what, Touches::NoWork).await?;
        Ok(earlier.map(Into::into))
    }

    /// The owner saw what the plugin runs and gets, and lets Orchard start it with that. `sent` is
    /// what the page sent for it. Returns when that was.
    pub async fn agree_to_plugin(
        &self,
        tap: Tap<'_>,
        plugin: &str,
        needs: &str,
        sent: &str,
    ) -> Result<Tapped<String>> {
        let what = json(&("agree", plugin, sent));
        let mut tx = self.write().await?;
        if let Some(earlier) = tap.earlier(&mut tx, &what, Touches::NoWork).await? {
            return Ok(earlier.into());
        }
        let at: Option<String> = sqlx::query_scalar(
            "UPDATE plugins SET agreed=?, agreed_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
            WHERE space=? AND id=? RETURNING agreed_at",
        )
        .bind(needs)
        .bind(tap.space)
        .bind(plugin)
        .fetch_optional(&mut *tx)
        .await?;
        let Some(at) = at else {
            return Ok(Refusal::Missing.into());
        };
        tap.record(&mut tx, &what, &at, None).await?;
        tx.commit().await?;
        Ok(Tapped::Done(at))
    }

    /// The owner confirmed exactly this. Returns Orchard's ID of the account. It never starts by
    /// itself and has no budget at first. If the plugin says something else about it since, or they
    /// took their yes back, they can confirm it again, and the ID stays. What they accepted about the
    /// risk then counts only for the runs that are there. The budget is gone if somebody else pays
    /// now, and after a yes that was taken back.
    pub async fn confirm_account(
        &self,
        tap: Tap<'_>,
        offered: Offered<'_>,
    ) -> Result<Tapped<String>> {
        let Offered {
            plugin,
            theirs,
            name,
            kind,
            pays,
            reach,
            shown,
            sent,
        } = offered;
        let kind = kind_name(kind);
        let what = json(&("confirm", plugin, theirs, sent));
        let mut tx = self.write().await?;
        if let Some(earlier) = tap.earlier(&mut tx, &what, Touches::NoWork).await? {
            return Ok(earlier.into());
        }
        let known: Option<(String, String, String, bool)> = sqlx::query_as(
            "SELECT account,shown,pays,holds FROM plugin_accounts
            WHERE space=? AND plugin=? AND theirs=?",
        )
        .bind(tap.space)
        .bind(plugin)
        .bind(theirs)
        .fetch_optional(&mut *tx)
        .await?;
        let stands = |(_, before, _, holds): &(_, String, _, bool)| *holds && before == shown;
        if known.as_ref().is_some_and(stands) {
            return Ok(Refusal::Outdated.into());
        }
        let others: Vec<(String, String)> =
            sqlx::query_as("SELECT id,name FROM accounts WHERE space=?")
                .bind(tap.space)
                .fetch_all(&mut *tx)
                .await?;
        let is_other = known.is_some();
        // A budget is about one bill, and about one yes, although it can be set without any.
        let keeps_budget = known
            .as_ref()
            .is_none_or(|(_, _, before, holds)| *holds && before == pays);
        let id = known.map(|(id, ..)| id).unwrap_or_else(|| {
            // So it never takes the ID of a tool that Orchard starts itself.
            free(&format!("plugin-{plugin}"), |id| {
                others.iter().any(|(taken, _)| taken == id)
            })
        });
        // Two sign-ins of one product can have one name, and the owner has to tell them apart.
        let name = free(name, |name| {
            let mut others = others.iter();
            others.any(|(other, taken)| *other != id && taken == name)
        });
        sqlx::query(
            "INSERT INTO accounts(space,id,name,kind,balanced) VALUES (?,?,?,?,0)
            ON CONFLICT(space,id) DO UPDATE SET name=excluded.name, kind=excluded.kind,
                budget=iif(?,budget,'not_set')",
        )
        .bind(tap.space)
        .bind(&id)
        .bind(name)
        .bind(kind)
        .bind(keeps_budget)
        .execute(&mut *tx)
        .await?;
        sqlx::query(
            "INSERT INTO plugin_accounts(space,account,plugin,theirs,pays,reach,shown)
            VALUES (?,?,?,?,?,?,?)
            ON CONFLICT(space,account) DO UPDATE SET pays=excluded.pays, reach=excluded.reach,
                shown=excluded.shown, holds=1, confirmed_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')",
        )
        .bind(tap.space)
        .bind(&id)
        .bind(plugin)
        .bind(theirs)
        .bind(pays)
        .bind(reach)
        .bind(shown)
        .execute(&mut *tx)
        .await?;
        if is_other {
            // Whoever pays or works there now, the owner accepted nothing about them yet.
            let risk = risk_of(&mut tx, tap.space, &id).await?;
            change_risk(&mut tx, tap.space, &id, risk.unwrap_or_default(), false).await?;
        }
        tap.record(&mut tx, &what, &id, None).await?;
        tx.commit().await?;
        Ok(Tapped::Done(id))
    }

    /// Every account of a plugin that the owner confirmed.
    pub async fn plugin_accounts(&self, space: &str) -> Result<Vec<PluginAccount>> {
        confirmed_accounts(&self.0, space).await
    }

    /// Every worker that is at work on it, the Leads and threads last, also one whose agent the Host still
    /// prepares. The page shows them before the tap, and [`Store::take_back`] gets them.
    pub async fn running_on(&self, space: &str, yes: Yes<'_>) -> Result<Vec<AtWork>> {
        at_work(&self.0, space, Of::Yes(yes)).await
    }

    /// The owner takes back their yes from `said_at`. From here on every start on it is refused in
    /// its own transaction. `stops` are the workers on screen, each phase with its generation. If
    /// another one began since, nothing changes.
    pub async fn take_back(
        &self,
        tap: Tap<'_>,
        yes: Yes<'_>,
        said_at: &str,
        stops: &[(String, i64)],
    ) -> Result<Tapped<TakenBack>> {
        let space = tap.space;
        let shown: BTreeSet<_> = stops.iter().map(|(id, g)| (&**id, *g)).collect();
        let what = json(&("take back", yes, said_at, &shown));
        let mut tx = self.write().await?;
        if let Some(earlier) = tap.earlier(&mut tx, &what, Touches::NoWork).await? {
            return Ok(earlier.into());
        }
        let (sql, id) = match yes {
            Yes::Plugin(id) => ("SELECT agreed_at FROM plugins WHERE space=? AND id=?", id),
            Yes::Account(id) => (
                "SELECT iif(holds,confirmed_at,NULL) FROM plugin_accounts
                WHERE space=? AND account=?",
                id,
            ),
        };
        let since: Option<Option<String>> = sqlx::query_scalar(sql)
            .bind(space)
            .bind(id)
            .fetch_optional(&mut *tx)
            .await?;
        match since {
            None => return Ok(Refusal::Missing.into()),
            Some(since) if since.as_deref() != Some(said_at) => {
                return Ok(Refusal::Outdated.into());
            }
            Some(_) => {}
        }
        let cut_off = cut_off(&mut tx, space, Of::Yes(yes)).await?;
        let seen = |one: &Worker| shown.contains(&(&*one.phase, one.generation));
        if !cut_off.iter().all(seen) {
            return Ok(Refusal::Outdated.into());
        }
        let (plugin, account) = match yes {
            Yes::Plugin(id) => (Some(id), None),
            Yes::Account(id) => (None, Some(id)),
        };
        let ended: Vec<String> = sqlx::query_scalar(
            "INSERT INTO taken_back(space,plugin,account,allowed,allowed_at,by)
            SELECT space,plugin,account,shown,confirmed_at,?4 FROM plugin_accounts
            WHERE space=?1 AND holds=1 AND (plugin=?2 OR account=?3) RETURNING account",
        )
        .bind(space)
        .bind(plugin)
        .bind(account)
        .bind(tap.owner)
        .fetch_all(&mut *tx)
        .await?;
        for account in ended {
            // As with a new one, the owner accepted nothing about it and it may spend nothing.
            sqlx::query("UPDATE plugin_accounts SET holds=0 WHERE space=? AND account=?")
                .bind(space)
                .bind(&account)
                .execute(&mut *tx)
                .await?;
            sqlx::query("UPDATE accounts SET budget='not_set' WHERE space=? AND id=?")
                .bind(space)
                .bind(&account)
                .execute(&mut *tx)
                .await?;
            let risk = risk_of(&mut tx, space, &account).await?;
            change_risk(&mut tx, space, &account, risk.unwrap_or_default(), false).await?;
            let why = "You took back your yes to the Lead's account.";
            end_with_account(&mut tx, space, &account, why).await?;
        }
        if let Some(plugin) = plugin {
            sqlx::query(
                "INSERT INTO taken_back(space,plugin,allowed,allowed_at,by)
                SELECT space,id,agreed,agreed_at,? FROM plugins WHERE space=? AND id=?",
            )
            .bind(tap.owner)
            .bind(space)
            .bind(plugin)
            .execute(&mut *tx)
            .await?;
            sqlx::query("UPDATE plugins SET agreed=NULL, agreed_at=NULL WHERE space=? AND id=?")
                .bind(space)
                .bind(plugin)
                .execute(&mut *tx)
                .await?;
        }
        tap.record(&mut tx, &what, id, None).await?;
        let plugin = match plugin {
            Some(id) => Some(known_plugin(&mut tx, space, id.into()).await?),
            None => None,
        };
        let accounts = confirmed_accounts(&mut *tx, space).await?;
        tx.commit().await?;
        Ok(Tapped::Done(TakenBack {
            cut_off,
            plugin,
            accounts,
        }))
    }

    /// The owner accepts for this account that a run's place is given away once all that its plugin
    /// ever saw has ended, although something could have got away unseen. Or they take that back,
    /// and then it still counts for the runs that are there now. `number` is the change that the
    /// screen showed, so an old screen changes nothing.
    pub async fn accept_risk(
        &self,
        tap: Tap<'_>,
        account: &str,
        accept: bool,
        number: i64,
    ) -> Result<Tapped<()>> {
        let what = json(&("risk", account, accept, number));
        let mut tx = self.write().await?;
        if let Some(earlier) = tap.earlier(&mut tx, &what, Touches::NoWork).await? {
            return Ok(earlier.into());
        }
        let Some(now) = risk_of(&mut tx, tap.space, account).await? else {
            return Ok(Refusal::Missing.into());
        };
        if now.0 != number || accept == now.1.is_some() {
            return Ok(Refusal::Outdated.into());
        }
        change_risk(&mut tx, tap.space, account, now, accept).await?;
        tap.record(&mut tx, &what, account, None).await?;
        tx.commit().await?;
        Ok(Tapped::Done(()))
    }

    /// When the owner accepted an end of this run that nobody can prove, if they did.
    pub async fn accepted_risk(&self, worker: &Worker) -> Result<Option<String>> {
        let at: Option<Option<String>> = sqlx::query_scalar(&format!(
            "SELECT coalesce(risk_accepted_at,accepted_at) FROM runs
            LEFT JOIN risks USING(space,account)
            LEFT JOIN covered_runs USING(space,phase,generation) WHERE {OF}"
        ))
        .bind(&worker.space)
        .bind(&worker.phase)
        .bind(worker.generation)
        .fetch_optional(&self.0)
        .await?;
        Ok(at.flatten())
    }

    pub async fn account_of(&self, worker: &Worker) -> Result<String> {
        sqlx::query_scalar(&format!("SELECT account FROM runs WHERE {OF}"))
            .bind(&worker.space)
            .bind(&worker.phase)
            .bind(worker.generation)
            .fetch_one(&self.0)
            .await
    }

    /// The owner looked for the agent of this one run, whose end nobody can confirm, and gives its place
    /// away. What they accepted for the account does not count here, and this does not count there.
    /// `is_lost` is false if the run waits for nothing like that.
    pub async fn accept_lost(
        &self,
        tap: Tap<'_>,
        account: &str,
        worker: &Worker,
        is_lost: bool,
    ) -> Result<Tapped<()>> {
        let what = json(&("lost", account, &worker.phase, worker.generation));
        let mut tx = self.write().await?;
        if let Some(earlier) = tap.earlier(&mut tx, &what, Touches::NoWork).await? {
            return Ok(earlier.into());
        }
        let sql = format!(
            "INSERT INTO unproven_ends(space,phase,generation,accepted_at,why)
            SELECT space,phase,generation,strftime('%Y-%m-%dT%H:%M:%fZ','now'),?5
            FROM workers JOIN runs USING(space,phase,generation)
            WHERE {OF} AND account=?4 AND stopped=0 AND ?6 ON CONFLICT DO NOTHING"
        );
        let accepted = sqlx::query(&sql)
            .bind(&worker.space)
            .bind(&worker.phase)
            .bind(worker.generation)
            .bind(account)
            .bind("Its start broke off, and the plugin never showed its agent at work")
            .bind(is_lost)
            .execute(&mut *tx)
            .await?;
        if accepted.rows_affected() == 0 {
            return Ok(Refusal::Outdated.into());
        }
        tap.record(&mut tx, &what, account, None).await?;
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

    /// Record that this run's place is given away because of that. `why` is what the plugin said.
    pub async fn record_unproven_end(
        &self,
        worker: &Worker,
        accepted_at: &str,
        why: &str,
    ) -> Result<()> {
        let ended = sqlx::query(
            "INSERT INTO unproven_ends(space,phase,generation,accepted_at,why)
            VALUES (?,?,?,?,?) ON CONFLICT DO NOTHING",
        )
        .bind(&worker.space)
        .bind(&worker.phase)
        .bind(worker.generation)
        .bind(accepted_at)
        .bind(why);
        self.change(ended).await?;
        Ok(())
    }

    /// Record which plugin gets a worker, before the plugin hears of it. Without a true answer,
    /// ask it nothing: the worker was fenced meanwhile, or something else is recorded for it.
    pub async fn record_plugin(&self, worker: &Worker, plugin: &str, run: &str) -> Result<bool> {
        let mut tx = self.write().await?;
        if !is_active(&mut tx, worker).await? {
            return Ok(false);
        }
        sqlx::query(
            "INSERT INTO plugin_runs(space,phase,generation,plugin,run)
            SELECT space,phase,generation,?,? FROM runs
            WHERE space=? AND phase=? AND generation=? AND process_group IS NULL
            ON CONFLICT DO NOTHING",
        )
        .bind(plugin)
        .bind(run)
        .bind(&worker.space)
        .bind(&worker.phase)
        .bind(worker.generation)
        .execute(&mut *tx)
        .await?;
        let recorded = sqlx::query_scalar(&format!(
            "SELECT EXISTS (SELECT 1 FROM plugin_runs WHERE {OF} AND plugin=?4 AND run=?5)"
        ))
        .bind(&worker.space)
        .bind(&worker.phase)
        .bind(worker.generation)
        .bind(plugin)
        .bind(run)
        .fetch_one(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(recorded)
    }

    /// Record that the plugin is about to be told `go`. From here on its agent may run, whatever
    /// the plugin answers. True only once, and only then may Orchard send it. If the agent gets a
    /// closed room, `room` names this start of the computer, and the room may begin only after this.
    pub async fn record_go(&self, worker: &Worker, room: Option<&str>) -> Result<bool> {
        let mut tx = self.write().await?;
        if !is_active(&mut tx, worker).await? {
            return Ok(false);
        }
        let recorded = sqlx::query(&format!(
            "UPDATE plugin_runs SET go_at=strftime('%Y-%m-%dT%H:%M:%fZ','now'), room=?4
            WHERE {OF} AND go_at IS NULL"
        ))
        .bind(&worker.space)
        .bind(&worker.phase)
        .bind(worker.generation)
        .bind(room)
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(recorded.rows_affected() == 1)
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

    /// Keeps what a plugin said about whether a person wrote to the agent in its product. A yes
    /// stays for good. Anything else counts only if it came with the end of the agent, because
    /// somebody can write until then. Returns whether that is news.
    pub async fn record_steered(
        &self,
        worker: &Worker,
        steered: Option<bool>,
        is_over: bool,
    ) -> Result<bool> {
        if steered != Some(true) && !is_over {
            return Ok(false);
        }
        let sql = format!(
            "UPDATE plugin_runs SET steered=?4
            WHERE {OF} AND steered IS NOT 1 AND steered IS NOT ?4"
        );
        let change = sqlx::query(&sql)
            .bind(&worker.space)
            .bind(&worker.phase)
            .bind(worker.generation)
            .bind(steered);
        Ok(self.change(change).await?.rows_affected() == 1)
    }

    /// What is known now about the agents of this result, see [`Steered`].
    pub async fn steered(&self, space: &str, result: &str) -> Result<Option<Steered>> {
        Ok(steered(&self.0, space, None, Some(result))
            .await?
            .remove(result))
    }

    /// Add what a plugin said since `after` to the log, together with the place to go on from. So
    /// no line is lost or there twice. False, with nothing added, if that place has moved, or if
    /// there are lines and it stays: the next call would bring them again.
    ///
    /// Lines that look like Orchard's own get the plugin's name here, so that nobody forgets it.
    /// `gap` is really Orchard's own and stands before them. Afterwards nobody would hear again
    /// that something is missing there. `full` is Orchard's own too and stands after them.
    pub async fn log_from_plugin(
        &self,
        worker: &Worker,
        after: Option<&str>,
        next: &str,
        gap: Option<&str>,
        lines: &[(LogKind, &str)],
        full: &[(LogKind, &str)],
    ) -> Result<bool> {
        if !lines.is_empty() && after == Some(next) {
            return Ok(false);
        }
        let mut tx = self.write().await?;
        let moved: Option<String> = sqlx::query_scalar(&format!(
            "UPDATE plugin_runs SET after=?4 WHERE {OF} AND after IS ?5 RETURNING plugin"
        ))
        .bind(&worker.space)
        .bind(&worker.phase)
        .bind(worker.generation)
        .bind(next)
        .bind(after)
        .fetch_optional(&mut *tx)
        .await?;
        let Some(plugin) = moved else {
            return Ok(false);
        };
        let named = lines.iter().map(|&(kind, text)| match kind {
            LogKind::Orchard | LogKind::Problem => {
                (kind, format!("The plugin {plugin} says: {text}").into())
            }
            _ => (kind, Cow::Borrowed(text)),
        });
        let named: Vec<_> = named.collect();
        let gap = gap.map(|gap| (LogKind::Problem, gap)).into_iter();
        let named = named.iter().map(|(kind, text)| (*kind, &**text));
        let lines = gap.chain(named).chain(full.iter().copied());
        let lines: Vec<_> = lines.map(Into::into).collect();
        add_lines(&mut tx, worker, &lines).await?;
        tx.commit().await?;
        Ok(true)
    }
}

/// What the store knows of the plugin with this ID, which is there.
async fn known_plugin(tx: &mut SqliteConnection, space: &str, id: String) -> Result<KnownPlugin> {
    type Known = (Option<String>, Option<String>, i64, Option<String>);
    let (agreed, agreed_at, taken_back, agreed_before): Known = sqlx::query_as(
        "SELECT p.agreed,p.agreed_at,
            (SELECT count(*) FROM taken_back b
            WHERE b.space=p.space AND b.plugin=p.id AND b.account IS NULL),
            (SELECT allowed FROM taken_back b
            WHERE b.space=p.space AND b.plugin=p.id AND b.account IS NULL
            ORDER BY number DESC LIMIT 1)
        FROM plugins p WHERE p.space=? AND p.id=?",
    )
    .bind(space)
    .bind(&id)
    .fetch_one(tx)
    .await?;
    Ok(KnownPlugin {
        id,
        agreed,
        agreed_at,
        taken_back,
        agreed_before,
    })
}

/// See [`Store::plugin_accounts`].
async fn confirmed_accounts(
    store: impl SqliteExecutor<'_>,
    space: &str,
) -> Result<Vec<PluginAccount>> {
    type Row = (
        String,
        String,
        String,
        String,
        String,
        String,
        String,
        bool,
        i64,
        i64,
        Option<String>,
    );
    let rows: Vec<Row> = sqlx::query_as(
        "SELECT account,plugin,theirs,pays,reach,shown,confirmed_at,holds,
            (SELECT count(*) FROM taken_back b WHERE b.space=a.space AND b.account=a.account),
            risk,risk_accepted_at
        FROM plugin_accounts a JOIN risks USING(space,account)
        WHERE space=? ORDER BY account",
    )
    .bind(space)
    .fetch_all(store)
    .await?;
    let accounts = rows.into_iter().map(
        |(
            account,
            plugin,
            theirs,
            pays,
            reach,
            shown,
            confirmed_at,
            holds,
            taken_back,
            risk,
            accepted_at,
        )| {
            PluginAccount {
                account,
                plugin,
                theirs,
                pays,
                reach,
                shown,
                confirmed_at,
                holds,
                taken_back,
                risk,
                risk_accepted_at: accepted_at,
            }
        },
    );
    Ok(accounts.collect())
}

/// The number of the newest change, and since when the owner accepts the risk, if they do.
type Risk = (i64, Option<String>);

/// Nothing if this is no account of a plugin.
async fn risk_of(db: &mut SqliteConnection, space: &str, account: &str) -> Result<Option<Risk>> {
    sqlx::query_as("SELECT risk,risk_accepted_at FROM risks WHERE space=? AND account=?")
        .bind(space)
        .bind(account)
        .fetch_optional(db)
        .await
}

/// Raises the number, so a screen from before changes nothing. A yes that ends still counts for the
/// runs that are there now.
async fn change_risk(
    db: &mut SqliteConnection,
    space: &str,
    account: &str,
    (newest, accepted_at): Risk,
    accept: bool,
) -> Result<()> {
    if let Some(at) = accepted_at {
        sqlx::query(
            "INSERT INTO covered_runs(space,phase,generation,accepted_at)
            SELECT space,phase,generation,? FROM runs WHERE space=? AND account=?
            ON CONFLICT DO NOTHING",
        )
        .bind(at)
        .bind(space)
        .bind(account)
        .execute(&mut *db)
        .await?;
    }
    sqlx::query(
        "INSERT INTO accepted_risks(space,account,number,accepts,at)
        VALUES (?,?,?,?,strftime('%Y-%m-%dT%H:%M:%fZ','now'))",
    )
    .bind(space)
    .bind(account)
    .bind(newest + 1)
    .bind(accept)
    .execute(db)
    .await?;
    Ok(())
}

/// `name`, or `name-2` and so on if that is taken.
fn free(name: &str, is_taken: impl Fn(&str) -> bool) -> String {
    let mut id = name.to_owned();
    let mut number = 2;
    while is_taken(&id) {
        id = format!("{name}-{number}");
        number += 1;
    }
    id
}
