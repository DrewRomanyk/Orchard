//! The plugins that the owner attached: what they say about themselves, and the accounts of theirs
//! that the owner confirmed. A plugin's own words are never taken for Orchard's.

use std::{
    ffi::OsStr,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

use orchard_core::{AccountKind as Plan, RoutePolicy};
use orchard_packs::{Invalid, RunnerPlugin, load_runners};
use orchard_runner::{
    contract::{self, Ability, Bridge, Description, Limit, Pays, Reach as Reached, Ready, Runner},
    plain,
};
use orchard_store::{AccountView, Offered, PluginAccount, Reach, Tap};

use super::{Options, Orchard, Reply, SPACE, Store, lock, nothing_here, places::Places, plugins};
use crate::{
    hash,
    types::{self, Account, FolderKind, Refused, Starts},
};

/// How long a plugin may take to describe itself. It can have to ask its product first.
const DESCRIBE: Duration = Duration::from_secs(30);
/// An answer this young is not asked for again. The owner signs in elsewhere and then looks here.
const FRESH: Duration = Duration::from_secs(5);

const NOT_AGREED: &str = "You have not agreed to this plugin yet, or it needs something else since \
    then. It does not run before you do. Look at what it runs and gets on the Accounts page.";

/// The page shows this both before the owner confirms an account and before its first start.
pub const FULL_ACCESS: &str =
    "The agent can read and change everything that you can, not only its project.";

/// A plugin that the owner gave when they started Orchard.
pub(super) struct Attached {
    pub id: String,
    plugin: RunnerPlugin,
    /// Its own folder for good, with its sign-in.
    data: PathBuf,
    /// Stands for what it runs and what it gets.
    needs: String,
    agreed: Arc<Mutex<Agreed>>,
    told: Mutex<Told>,
}

/// What the owner agreed to last, and when.
type Agreed = Option<(String, String)>;

#[derive(Default)]
struct Told {
    asked: Option<Instant>,
    /// Its last answer, or why there is none.
    answer: Option<Result<Description, String>>,
}

/// Finds the plugins and gives each its ID and its folder. Runs nothing.
pub(super) async fn load(
    options: &Options,
    places: &Places,
    store: &Store,
) -> Reply<(Vec<Attached>, Vec<Invalid>)> {
    let loaded = load_runners(&options.runners);
    let mut refused = loaded.refused;
    let mut attached = vec![];
    for plugin in loaded.ready {
        let folder = plugin.folder().to_owned();
        if folder.starts_with(&options.data) || options.data.starts_with(&folder) {
            // Workers write there, and whoever can change the program acts as the owner.
            let why = "It overlaps with the folder where Orchard keeps its data. Move it.";
            refused.push(Invalid {
                path: folder,
                why: why.into(),
            });
            continue;
        }
        let needs = match needs(&plugin) {
            Ok(needs) => needs,
            Err(why) => {
                refused.push(why);
                continue;
            }
        };
        let place = folder.to_string_lossy();
        let known = store.know_plugin(SPACE, &plugin.name, &place).await?;
        let id = known.id;
        let data = places.plugin(&id);
        crate::data::private_folder(&data)?;
        attached.push(Attached {
            id,
            plugin,
            data,
            needs,
            agreed: Arc::new(Mutex::new(known.agreed.zip(known.agreed_at))),
            told: Mutex::default(),
        });
    }
    Ok((attached, refused))
}

/// The command with its files in full, and the names of the variables.
fn needs(plugin: &RunnerPlugin) -> Result<String, Invalid> {
    let command = plugin.command()?;
    let command: Vec<_> = command.iter().map(|part| part.to_string_lossy()).collect();
    let all = serde_json::json!([command, plugin.environment]);
    Ok(hash(&all.to_string()))
}

impl Attached {
    /// When the owner agreed to exactly what it needs now.
    fn agreed_at(&self) -> Option<String> {
        let agreed = lock(&self.agreed).clone();
        agreed.filter(|(to, _)| *to == self.needs).map(|(_, at)| at)
    }

    /// How to start it for one call. Its files are looked at each time. Nothing of it runs and it
    /// gets no variable before the owner agreed, whoever asks.
    pub fn starts(
        &self,
        path: &str,
    ) -> impl Fn() -> Result<Bridge, String> + Send + Sync + 'static {
        let (plugin, data, path) = (self.plugin.clone(), self.data.clone(), path.to_owned());
        let (needs, agreed) = (self.needs.clone(), self.agreed.clone());
        move || {
            if lock(&agreed).as_ref().is_none_or(|(to, _)| *to != needs) {
                return Err(NOT_AGREED.into());
            }
            let ready = plugin.command().and_then(|command| {
                let env = plugin.env(&path, |name| std::env::var(name).ok())?;
                Ok((command, env))
            });
            let (command, env) = ready.map_err(|refused| refused.why)?;
            Ok(Bridge {
                command,
                folder: plugin.folder().into(),
                env,
                data: data.clone(),
            })
        }
    }

    /// Without a true answer, it was asked a moment ago or somebody asks it now.
    fn is_due(&self) -> bool {
        if self.agreed_at().is_none() {
            return false;
        }
        let mut told = lock(&self.told);
        let due = told.asked.is_none_or(|at| at.elapsed() >= FRESH);
        if due {
            told.asked = Some(Instant::now() + DESCRIBE);
        }
        due
    }

    /// Returns whether that is news.
    fn hears(&self, answer: Result<Description, String>) -> bool {
        let mut told = lock(&self.told);
        told.asked = Some(Instant::now());
        let news = told.answer.as_ref() != Some(&answer);
        told.answer = Some(answer);
        news
    }

    fn description(&self) -> Result<Description, String> {
        if self.agreed_at().is_none() {
            return Err(NOT_AGREED.into());
        }
        let told = lock(&self.told).answer.clone();
        told.unwrap_or_else(|| Err(format!("Orchard is still asking the plugin {}.", self.id)))
    }

    /// What Orchard runs for each call, for the owner to read.
    fn command(&self) -> String {
        let parts = self.plugin.command().unwrap_or_default();
        let parts = parts.iter().map(|part| quoted(part));
        parts.collect::<Vec<_>>().join(" ")
    }

    /// The whole command, for the owner's terminal.
    fn sign_in(&self) -> Option<String> {
        let parts = self.plugin.sign_in().ok()??;
        let data = format!("ORCHARD_PLUGIN_DATA={}", quoted(self.data.as_os_str()));
        let parts = parts.iter().map(|part| quoted(part));
        Some(
            [data]
                .into_iter()
                .chain(parts)
                .collect::<Vec<_>>()
                .join(" "),
        )
    }
}

/// As one word of a shell.
fn quoted(word: &OsStr) -> String {
    let word = word.to_string_lossy();
    let plain = |c: char| c.is_ascii_alphanumeric() || "/._-=+:,@".contains(c);
    match !word.is_empty() && word.chars().all(plain) {
        true => word.into(),
        false => format!("'{}'", word.replace('\'', r"'\''")),
    }
}

impl Orchard {
    /// Asks every plugin about itself, unless that was done a moment ago.
    pub(super) async fn ask_plugins(&self) {
        let asking: Vec<_> = (self.attached.iter().enumerate())
            .filter(|(_, one)| one.is_due())
            .map(|(n, one)| {
                let id = one.id.clone();
                self.spawn(move |orchard| async move {
                    let Some(answer) = orchard.describe(&id).await else {
                        return;
                    };
                    if orchard.attached[n].hears(answer) {
                        orchard.everything_changed();
                    }
                })
            })
            .collect();
        for one in asking {
            let _ = one.await;
        }
    }

    /// `None` if Orchard closes.
    async fn describe(&self, id: &str) -> Option<Result<Description, String>> {
        let plugin = self.plugins.get(id)?;
        let describe = move |limit: &Limit| plugin.describe(limit);
        let answer = self.call(DESCRIBE, describe).await.ok()?;
        Some(answer.map_err(|fault| {
            let why = plugins::fault_in_words(&fault);
            format!("The plugin {id} did not say what it offers. {why}")
        }))
    }

    pub(super) fn show_plugins(&self) -> types::Plugins {
        let refused = self.refused_plugins.iter().map(|refused| Refused {
            what: FolderKind::Runner,
            folder: refused.path.display().to_string(),
            why: refused.why.clone(),
        });
        types::Plugins {
            refused: refused.collect(),
            attached: self
                .attached
                .iter()
                .map(|one| self.show_plugin(one))
                .collect(),
        }
    }

    pub(super) fn show_plugin(&self, one: &Attached) -> types::Plugin {
        let description = one.description();
        let accounts = description.iter().flat_map(|told| {
            let accounts = told.accounts.iter();
            accounts.map(|account| self.show_offered(one, told, account))
        });
        types::Plugin {
            id: one.id.clone(),
            name: one.plugin.name.clone(),
            version: one.plugin.version.clone(),
            description: one.plugin.description.clone(),
            folder: one.plugin.folder().display().to_string(),
            data: one.data.display().to_string(),
            command: one.command(),
            environment: one.plugin.environment.clone(),
            needs: one.needs.clone(),
            agreed_at: one.agreed_at(),
            accounts: accounts.collect(),
            sign_in: one.sign_in(),
            why: description.err(),
        }
    }

    fn show_offered(
        &self,
        one: &Attached,
        told: &Description,
        account: &contract::Account,
    ) -> types::PluginAccount {
        let confirmed = self.confirmed();
        let confirmed = confirmed
            .iter()
            .find(|known| known.plugin == one.id && known.theirs == *account.id);
        let mut shown = types::PluginAccount {
            theirs: account.id.to_string(),
            name: account_name(told, account),
            product: format!("{} {}", said(&told.name), said(&told.version)),
            pays: pays(account.pays).into(),
            reach: reach(account.reach),
            about: said(&account.about),
            notes: notes(account),
            shown: String::new(),
            tool: account.version.as_ref().map(|version| said(version)),
            why: unfit(account).or_else(|| not_ready(&one.id, account)),
            account: confirmed.map(|known| known.account.clone()),
            confirmed_at: confirmed.map(|known| known.confirmed_at.clone()),
        };
        let all = [
            &shown.theirs,
            &shown.name,
            &shown.product,
            &shown.pays,
            &shown.reach,
            &shown.about,
            shown.tool.as_deref().unwrap_or_default(),
        ];
        // Each with its length, so that no two of them can look like another two.
        let all = all
            .into_iter()
            .chain(shown.notes.iter().map(|note| &**note));
        let all: String = all.map(|text| format!("{}:{text}", text.len())).collect();
        shown.shown = hash(&all);
        shown
    }

    pub(super) fn plugin_called(&self, id: &str) -> Reply<&Attached> {
        let found = self.attached.iter().find(|one| one.id == id);
        found.ok_or_else(|| nothing_here("plugin"))
    }

    /// The owner agreed that Orchard runs this plugin, with what was on screen.
    pub(super) async fn agree(&self, tap: Tap<'_>, plugin: &str, needs: &str) -> Reply<()> {
        let one = self.plugin_called(plugin)?;
        if one.needs != needs {
            return Err(super::owner::outdated("This plugin changed meanwhile."));
        }
        super::owner::did(self.store.agree_to_plugin(tap, plugin, needs).await?)?;
        // Also for a tap that comes again: what counts is in the store.
        let place = one.plugin.folder().to_string_lossy();
        let known = self.store.know_plugin(SPACE, &one.plugin.name, &place);
        let known = known.await?;
        *lock(&one.agreed) = known.agreed.zip(known.agreed_at);
        Ok(())
    }

    /// What the owner confirms, if it still is what they saw.
    pub(super) fn to_confirm(
        &self,
        plugin: &str,
        confirm: &types::ConfirmAccount,
    ) -> Reply<ToConfirm> {
        let one = self.plugin_called(plugin)?;
        let changed = || super::owner::outdated("This account changed meanwhile.");
        let told = one.description().map_err(|_| changed())?;
        let mut accounts = told.accounts.iter();
        let account = accounts.find(|account| *account.id == *confirm.theirs);
        let account = account.ok_or_else(changed)?;
        let shown = self.show_offered(one, &told, account);
        if shown.shown != confirm.shown {
            return Err(changed());
        }
        let blocked = |why| crate::types::Refusal::new(types::Problem::Blocked, why);
        if let Some(why) = shown.why {
            return Err(blocked(why));
        }
        let kind = plan(account.pays).ok_or_else(|| blocked(String::new()))?;
        Ok(ToConfirm {
            theirs: shown.theirs,
            name: shown.name,
            kind,
            pays: word(&account.pays),
            reach: word(&account.reach),
        })
    }

    /// Reads them again, after one was confirmed.
    pub(super) async fn read_confirmed(&self) -> Reply<()> {
        let confirmed = self.store.plugin_accounts(SPACE).await?;
        *lock(&self.confirmed) = confirmed;
        Ok(())
    }

    fn confirmed(&self) -> Vec<PluginAccount> {
        lock(&self.confirmed).clone()
    }

    /// `None` if Orchard starts this account's tool itself.
    pub(super) fn of_plugin(&self, account: &str) -> Option<PluginAccount> {
        let known = lock(&self.confirmed);
        known.iter().find(|one| one.account == account).cloned()
    }

    /// The name of the product behind a confirmed account, and the account as it is offered now.
    pub(super) fn offers_now(&self, known: &PluginAccount) -> Reply<(String, contract::Account)> {
        let blocked = |why| types::Refusal::new(types::Problem::Blocked, why);
        if let Some(why) = self.why_no_plugin(known) {
            return Err(blocked(why));
        }
        let told = self.plugin_called(&known.plugin)?.description();
        let told = told.map_err(blocked)?;
        let mut accounts = told.accounts.iter();
        let account = accounts.find(|account| *account.id == *known.theirs);
        let account = account.ok_or_else(|| nothing_here("account"))?;
        Ok((said(&told.name), account.clone()))
    }

    /// Why this account cannot be used now, in plain words.
    pub(super) fn why_not(&self, account: &str) -> Option<String> {
        match self.of_plugin(account) {
            Some(known) => self.why_no_plugin(&known),
            None => self.tools.why_not(account),
        }
    }

    fn why_no_plugin(&self, known: &PluginAccount) -> Option<String> {
        let id = &known.plugin;
        let Ok(one) = self.plugin_called(id) else {
            return Some(format!(
                "The plugin {id} is not attached. Start Orchard with `--runner` and its folder."
            ));
        };
        let told = match one.description() {
            Ok(told) => told,
            Err(why) => return Some(why),
        };
        let mut accounts = told.accounts.iter();
        let Some(account) = accounts.find(|account| *account.id == *known.theirs) else {
            return Some(format!(
                "The plugin {id} does not offer this account now. If somebody else is signed in, \
                 or somebody else pays, confirm that account on its own."
            ));
        };
        let same = word(&account.pays) == known.pays && word(&account.reach) == known.reach;
        let changed = (!same).then(|| {
            "It pays or reaches something else than what you confirmed, so nothing starts with it."
                .to_owned()
        });
        changed
            .or_else(|| unfit(account))
            .or_else(|| not_ready(id, account))
    }

    /// What the Host itself allows. An account of a plugin never starts by itself.
    pub(super) fn policy(&self, account: &AccountView) -> RoutePolicy {
        let policy = self.tools.policy(account);
        match self.of_plugin(&account.id) {
            None => policy,
            Some(known) => RoutePolicy {
                provider_allowed: self.why_no_plugin(&known).is_none(),
                balanced: false,
                ..policy
            },
        }
    }

    /// Orchard cannot check what a plugin's agent reaches, whatever it says.
    pub(super) fn reach(&self, account: &AccountView) -> Reach {
        match self.of_plugin(&account.id) {
            None => self.tools.reach(account),
            Some(_) => Reach::OwnLogins,
        }
    }

    /// What nobody can prove about the end of a run on this account.
    fn risk(&self, known: &PluginAccount) -> Option<types::Risk> {
        let told = self.plugin_called(&known.plugin).ok();
        let told = told.and_then(|one| one.description().ok());
        let account = told.as_ref().and_then(|told| {
            let mut accounts = told.accounts.iter();
            accounts.find(|account| *account.id == *known.theirs)
        });
        let proves = account.is_none_or(|account| account.can.confirm_stop == Ability::Yes);
        if proves && known.risk_accepted_at.is_none() {
            return None;
        }
        let product = told.map_or_else(|| known.plugin.clone(), |told| said(&told.name));
        Some(types::Risk {
            says: format!(
                "{product} closes the agent's thread, but can't prove that every program it \
                 started has ended."
            ),
            accepted_at: known.risk_accepted_at.clone(),
        })
    }

    pub(super) fn show_account(&self, account: &AccountView) -> Account {
        let Some(known) = self.of_plugin(&account.id) else {
            return self.tools.show(account);
        };
        let mut shown = self.tools.show(account);
        let reached = [Reached::OrchardOnly, Reached::OwnLogins, Reached::Unknown];
        let reached = reached.into_iter().find(|one| word(one) == known.reach);
        shown.reach = reach(reached.unwrap_or(Reached::Unknown));
        shown.pays = PAYS
            .into_iter()
            .find(|one| word(one) == known.pays)
            .map_or("", pays)
            .into();
        shown.starts = Starts::Ask;
        shown.risk = self.risk(&known);
        let broken = self.why_no_plugin(&known);
        // Waiting does not help against anything else.
        let limit = account.limit.as_ref().filter(|_| broken.is_none());
        shown.why = broken.or_else(|| limit.map(|limit| limit.said.clone()));
        shown.available = shown.why.is_none();
        shown.limit = limit.map(|limit| types::UsageLimit {
            until: limit.until.clone(),
            guessed: limit.guessed,
        });
        shown
    }
}

/// What goes to the store when the owner confirms an account.
pub(super) struct ToConfirm {
    theirs: String,
    name: String,
    kind: Plan,
    pays: String,
    reach: String,
}

impl ToConfirm {
    pub fn of<'a>(&'a self, plugin: &'a str) -> Offered<'a> {
        Offered {
            plugin,
            theirs: &self.theirs,
            name: &self.name,
            kind: self.kind,
            pays: &self.pays,
            reach: &self.reach,
        }
    }
}

const PAYS: [Pays; 6] = [
    Pays::ClaudePlan,
    Pays::ChatgptPlan,
    Pays::GooglePlan,
    Pays::ApiKey,
    Pays::Nobody,
    Pays::Unknown,
];

/// As the contract writes it.
fn word(value: &impl serde::Serialize) -> String {
    let value = serde_json::to_value(value).unwrap_or_default();
    value.as_str().unwrap_or_default().into()
}

fn said(text: &str) -> String {
    plain(text.as_bytes(), 1000)
}

fn account_name(told: &Description, account: &contract::Account) -> String {
    format!("{} through {}", said(&account.name), said(&told.name))
}

/// Whose rules hold for it. Whoever pays decides that.
fn plan(pays: Pays) -> Option<Plan> {
    match pays {
        Pays::ClaudePlan => Some(Plan::Claude),
        Pays::ChatgptPlan => Some(Plan::Codex),
        Pays::GooglePlan => Some(Plan::Antigravity),
        Pays::Nobody => Some(Plan::StandIn),
        Pays::ApiKey | Pays::Unknown => None,
    }
}

fn pays(pays: Pays) -> &'static str {
    match pays {
        Pays::ClaudePlan => {
            "Your Claude plan, within its limits. It never starts by itself, and each run needs \
             your own tap."
        }
        Pays::ChatgptPlan => "Your ChatGPT plan, within its limits.",
        Pays::GooglePlan => "Your Google plan, within its limits.",
        Pays::ApiKey => "An API key, which is billed for what each run uses.",
        Pays::Nobody => "Nobody. It costs nothing.",
        Pays::Unknown => "The plugin does not know who pays.",
    }
}

fn reach(reach: Reached) -> String {
    match reach {
        Reached::OwnLogins => FULL_ACCESS.into(),
        Reached::Unknown => format!("{FULL_ACCESS} The plugin does not know what holds it back."),
        Reached::OrchardOnly => "The plugin says that it reaches only its project and Orchard's \
            tools. Orchard cannot check that, so count on more."
            .into(),
    }
}

/// What about it cannot change by a sign-in.
fn unfit(account: &contract::Account) -> Option<String> {
    let why = match (account.pays, account.can.own_tools) {
        (Pays::ApiKey, _) => "Orchard starts nothing yet that an API key pays for.",
        (Pays::Unknown, _) => "Orchard starts nothing if nobody knows who pays.",
        (_, Ability::Yes) => return None,
        _ => "It cannot give its agent the tools that hand work to Orchard.",
    };
    Some(why.into())
}

fn not_ready(plugin: &str, account: &contract::Account) -> Option<String> {
    match &account.ready {
        Ready::Yes => None,
        Ready::No { why } => Some(format!(
            "It is not ready. The plugin {plugin} says: {}",
            said(why)
        )),
        Ready::Unknown { why } => Some(format!(
            "Nobody knows whether it is ready. The plugin {plugin} says: {}",
            said(why)
        )),
    }
}

/// What the owner should know before they confirm it, in Orchard's words.
fn notes(account: &contract::Account) -> Vec<String> {
    let mut notes = vec![];
    if account.can.goes_on != Ability::No {
        notes.push(
            "Its product may let the agent go on by itself after an interruption, for example \
             when that product starts again. Orchard's log says when it did.",
        );
    }
    if account.can.confirm_stop != Ability::Yes {
        notes.push("After a stop it cannot prove that every program of the agent has ended.");
    }
    if account.can.sees_sent != Ability::Yes {
        notes.push("It cannot tell when the agent sends something out.");
    }
    notes.into_iter().map(String::from).collect()
}

/// For the terminal.
pub(super) fn tell(attached: &[Attached], refused: &[Invalid], shown: impl Fn(&Path) -> String) {
    for refused in refused {
        let (folder, why) = (shown(&refused.path), &refused.why);
        eprintln!("The plugin in {folder} was left out. {why}");
    }
    for one in attached {
        let RunnerPlugin { name, version, .. } = &one.plugin;
        let folder = shown(one.plugin.folder());
        println!("The plugin {name} {version} is attached from {folder}");
        if one.agreed_at().is_none() {
            let gets = match &one.plugin.environment[..] {
                [] => "none of your variables".into(),
                names => format!("these variables of yours: {}", names.join(", ")),
            };
            println!("  It does not run before you agree to it on the page. It gets {gets}.");
        }
        println!("  It starts no agent before you confirm an account of it there.");
    }
}
