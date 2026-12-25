use std::borrow::Cow;

use sqlx::{Result, SqliteConnection};

use orchard_core::AccountKind;

use crate::{
    LogKind, Store,
    commands::{Refusal, Tap, Tapped, Touches},
    projects::kind_name,
    runs::add_lines,
    values::json,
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
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Named {
    pub model: String,
    /// It worked. Otherwise it was only asked for.
    pub answered: bool,
}

/// How many models of one run are kept. A tool could name another one with each look.
const MOST_MODELS: i64 = 10;

/// A plugin that was attached before, or is now.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct KnownPlugin {
    pub id: String,
    /// What the owner agreed that it is, runs and gets. The Host reads it.
    pub agreed: Option<String>,
    pub agreed_at: Option<String>,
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
        let known: Option<(String, Option<String>, Option<String>)> = sqlx::query_as(
            "SELECT id,agreed,agreed_at FROM plugins WHERE space=? AND folder=? AND name=?",
        )
        .bind(space)
        .bind(folder)
        .bind(name)
        .fetch_optional(&mut *tx)
        .await?;
        if let Some((id, agreed, agreed_at)) = known {
            return Ok(KnownPlugin {
                id,
                agreed,
                agreed_at,
            });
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
            agreed: None,
            agreed_at: None,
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
    /// itself and has no budget at first. If the plugin says something else about it since, they
    /// can confirm it again, and the ID stays. What they accepted about the risk then counts only for
    /// the runs that are there. If somebody else pays now, the budget is gone.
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
        let known: Option<(String, String, String)> = sqlx::query_as(
            "SELECT account,shown,pays FROM plugin_accounts WHERE space=? AND plugin=? AND theirs=?",
        )
        .bind(tap.space)
        .bind(plugin)
        .bind(theirs)
        .fetch_optional(&mut *tx)
        .await?;
        if known.as_ref().is_some_and(|(_, before, _)| before == shown) {
            return Ok(Refusal::Outdated.into());
        }
        let others: Vec<(String, String)> =
            sqlx::query_as("SELECT id,name FROM accounts WHERE space=?")
                .bind(tap.space)
                .fetch_all(&mut *tx)
                .await?;
        let is_other = known.is_some();
        // A budget is about one bill.
        let same_bill = known.as_ref().is_none_or(|(_, _, before)| before == pays);
        let id = known.map(|(id, _, _)| id).unwrap_or_else(|| {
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
        .bind(same_bill)
        .execute(&mut *tx)
        .await?;
        sqlx::query(
            "INSERT INTO plugin_accounts(space,account,plugin,theirs,pays,reach,shown)
            VALUES (?,?,?,?,?,?,?)
            ON CONFLICT(space,account) DO UPDATE SET pays=excluded.pays, reach=excluded.reach,
                shown=excluded.shown, confirmed_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')",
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
        type Row = (
            String,
            String,
            String,
            String,
            String,
            String,
            String,
            i64,
            Option<String>,
        );
        let rows: Vec<Row> = sqlx::query_as(
            "SELECT account,plugin,theirs,pays,reach,shown,confirmed_at,risk,risk_accepted_at
            FROM plugin_accounts JOIN risks USING(space,account)
            WHERE space=? ORDER BY account",
        )
        .bind(space)
        .fetch_all(&self.0)
        .await?;
        let accounts = rows.into_iter().map(
            |(account, plugin, theirs, pays, reach, shown, confirmed_at, risk, accepted_at)| {
                PluginAccount {
                    account,
                    plugin,
                    theirs,
                    pays,
                    reach,
                    shown,
                    confirmed_at,
                    risk,
                    risk_accepted_at: accepted_at,
                }
            },
        );
        Ok(accounts.collect())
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

    /// Keeps a model that was named for this run. Returns whether that is news.
    pub async fn name_model(&self, worker: &Worker, named: &Named) -> Result<bool> {
        let sql = format!(
            "INSERT OR IGNORE INTO run_models(space,phase,generation,model,answered)
            SELECT ?1,?2,?3,?4,?5 WHERE (SELECT count(*) FROM run_models WHERE {OF}) < ?6"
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
        let lines: Vec<_> = gap.chain(named).chain(full.iter().copied()).collect();
        add_lines(&mut tx, worker, &lines).await?;
        tx.commit().await?;
        Ok(true)
    }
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
