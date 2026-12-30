//! The plugins that the owner attached: what they say about themselves, and the accounts of theirs
//! that the owner confirmed. A plugin's own words are never taken for Orchard's.

use std::{
    collections::{BTreeMap, BTreeSet, HashMap},
    ffi::{OsStr, OsString},
    os::unix::fs::PermissionsExt,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

use orchard_core::{AccountKind as Plan, ExecutionRoute, RoutePolicy};
use orchard_packs::{Invalid, RunnerPlugin, load_runners};
use orchard_runner::contract::{
    self, Ability, Bridge, Description, Limit, ListedModel, ModelList, ModelsOf, Pays,
    Reach as Reached, Ready, Request, Runner,
};
use orchard_store::{
    AccountView, KnownPlugin, Offered, PluginAccount, PluginFolder, Reach, Refusal, TakenBack, Tap,
    Tapped, Yes,
};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tokio::task::JoinHandle;

use super::{
    Options, Orchard, Reply, SPACE, Store,
    accounts::LISTED,
    blocking, fault, limits, lock, nothing_here,
    places::Places,
    plugins::{self, said},
    rooms,
};
use crate::{
    hash, secret,
    types::{self, Account, Billed, FolderKind, Models, OfferedModel, Refused, Starts},
};

/// How long a plugin may take to describe itself. It can have to ask its product first.
const DESCRIBE: Duration = Duration::from_secs(30);
/// And to list its models, while the owner waits for that. The one for T3 Code gives up after 20 s and
/// says why.
const LIST: Duration = Duration::from_secs(25);
/// An answer this young is not asked for again. The owner signs in elsewhere and then looks here.
const FRESH: Duration = Duration::from_secs(5);
/// How long a plugin is not asked for its models again after it did not say them.
const UNLISTED: Duration = Duration::from_secs(60);

/// Also a reason for the runs of a plugin, see [`plugins`].
pub(super) const NOT_AGREED: &str = "You have not agreed to this plugin yet, or it is another one \
    since then. It does not run before you do. Look at it on the Agents and plans page.";
/// The same after the owner took their yes back.
pub(super) const TAKEN_BACK: &str = "You took back your yes to this plugin. It does not run before \
    you agree to it again. Look at it on the Agents and plans page.";

/// Why nothing starts on an account after the owner took their yes to it back.
const NO_YES: &str = "You took back your yes to this account. Nothing starts on it before you confirm \
    it again on the Agents and plans page.";

/// The page shows this both before the owner confirms an account and before its first start.
pub const FULL_ACCESS: &str =
    "The agent can read and change everything that you can, not only its project.";
/// And this before they agree to the plugin itself.
const PLUGIN_ACCESS: &str = "This program runs as you, outside of any sandbox. It can read and \
    change everything that you can.";

/// A plugin that the owner gave when they started Orchard.
pub(super) struct Attached {
    pub id: String,
    /// Another name in its folder is another plugin.
    name: String,
    /// Its real path.
    folder: PathBuf,
    /// Its own folder for good, with its sign-in.
    data: PathBuf,
    /// Orchard's data. Workers write there.
    orchard: PathBuf,
    path: String,
    agreed: Mutex<Agreed>,
    /// Another one of this name, which the owner agreed to and which is not attached now.
    elsewhere: Option<PluginFolder>,
    state: Mutex<State>,
    told: Mutex<Told>,
    /// Held while it is asked about itself and its rooms, so an older answer never comes last.
    asking: tokio::sync::Mutex<()>,
    /// Held while it is asked for models, so that never happens twice at a time.
    listing: tokio::sync::Mutex<()>,
    listed: Mutex<Lists>,
}

/// What it said about its models.
#[derive(Default)]
struct Lists {
    /// By the plugin's own ID of the account.
    kept: HashMap<String, Listed>,
    /// How often the owner asked the plugin about itself. An answer from before counts no longer.
    asked_again: u64,
}

/// What it said about the models of an account.
struct Listed {
    /// Its files, and the version of the account's tool. Whoever is signed in is part of the ID.
    by: (String, Option<String>),
    asked: Instant,
    /// Or why it did not say.
    told: Result<ModelList, String>,
}

impl Listed {
    /// The page reads the list again after each change, as long as the owner has it open. That must
    /// not ask the plugin each time.
    fn counts(&self, by: &(String, Option<String>)) -> bool {
        let most = if self.told.is_ok() { LISTED } else { UNLISTED };
        self.by == *by && self.asked.elapsed() < most
    }
}

/// What the owner said about it.
#[derive(Default)]
struct Agreed {
    /// What they agreed to last, and when, unless they took that back.
    to: Option<(String, String)>,
    /// How often they took one back.
    taken_back: i64,
    /// What the last one of those was for.
    before: Option<String>,
}

impl Agreed {
    fn of(known: KnownPlugin) -> Self {
        Self {
            to: known.agreed.zip(known.agreed_at),
            taken_back: known.taken_back,
            before: known.agreed_before,
        }
    }
}

/// What Orchard starts a plugin for.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Purpose {
    Any,
    /// To end a run and to read its last lines, which starts nothing. Without that an agent would
    /// work on after the owner took back their yes to its plugin.
    End,
}

impl Purpose {
    pub fn of(request: &Request) -> Self {
        match request {
            Request::Stop(_) | Request::Look(_) => Self::End,
            _ => Self::Any,
        }
    }
}

/// What the page sends with a yes. Once one was taken back it is another one, so that a page from
/// before cannot bring it back.
fn mark(what: &str, taken_back: i64) -> String {
    match taken_back {
        0 => hash(what),
        often => hash(&format!("{what} {often}")),
    }
}

/// What was in its folder at the last look.
struct State {
    found: Found,
    /// Why nothing of it can run now, whatever the owner agreed to.
    wrong: Option<String>,
}

#[derive(Clone)]
struct Found {
    plugin: RunnerPlugin,
    /// With the full path of its program.
    command: Vec<OsString>,
    needs: Needs,
}

/// What the owner agrees to: this plugin as it is, with what it runs and gets. The digest is one of
/// all files in its folder, also of the manifest with its name and its sign-in.
#[derive(Clone, PartialEq, Serialize, Deserialize)]
struct Needs {
    version: String,
    command: Vec<String>,
    environment: Vec<String>,
    files: String,
}

#[derive(Default)]
struct Told {
    /// When it was asked for that answer, and when that ended.
    asked: Option<(Instant, Instant)>,
    /// Its last answer, or why there is none.
    answer: Option<Result<Answer, String>>,
}

impl Told {
    /// Whether it was asked for its answer after somebody `called` for one. What it says to an older
    /// question can be old, also if it comes later.
    fn answers(&self, called: Instant) -> bool {
        self.asked.is_some_and(|(began, _)| called <= began)
    }
}

/// What it says about itself, and the closed rooms of its accounts as they are now.
#[derive(Clone, PartialEq)]
struct Answer {
    told: Description,
    /// By the plugin's own ID of the account, for each that needs one.
    rooms: HashMap<String, rooms::Found>,
}

impl Answer {
    fn room(&self, account: &contract::Account) -> Option<&rooms::Facts> {
        self.rooms.get(&*account.id)?.as_ref().ok()
    }

    /// What about an account cannot change by a sign-in.
    fn unfit(&self, account: &contract::Account) -> Option<String> {
        if rooms::needs_one(account) {
            match self.rooms.get(&*account.id) {
                Some(Ok(_)) => {}
                Some(Err(why)) => return Some(why.clone()),
                None => return Some("Nobody knows what belongs in its closed room.".into()),
            }
        }
        unfit(account)
    }
}

pub(super) struct Loaded {
    pub attached: Vec<Arc<Attached>>,
    pub refused: Vec<Invalid>,
    /// The ones that were attached before and are not now.
    pub missing: Vec<PluginFolder>,
}

/// Finds the plugins and gives each its ID and its folder. Runs nothing.
pub(super) async fn load(options: &Options, places: &Places, store: &Store) -> Reply<Loaded> {
    let loaded = load_runners(&options.runners);
    let mut refused = loaded.refused;
    let mut attached = vec![];
    let now: Vec<_> = (loaded.ready.iter())
        .map(|plugin| plugin.folder().to_owned())
        .collect();
    let mut before = store.plugin_folders(SPACE).await?;
    before.retain(|known| {
        known.agreed_at.is_some() && now.iter().all(|folder| *folder != Path::new(&known.folder))
    });
    before.sort_by(|one, other| other.agreed_at.cmp(&one.agreed_at));
    for plugin in loaded.ready {
        let (name, folder) = (plugin.name.clone(), plugin.folder().to_owned());
        let (from, path, orchard) = (folder.clone(), options.path.clone(), options.data.clone());
        let found = blocking(move || Found::new(plugin, &from, &path, &orchard)).await?;
        let (found, place) = match (found, folder.to_str()) {
            (Ok(found), Some(place)) => (found, place),
            (found, _) => {
                let why = found.err();
                let why = why.unwrap_or_else(|| "The name of its folder is not UTF-8.".into());
                refused.push(Invalid { path: folder, why });
                continue;
            }
        };
        let known = store.know_plugin(SPACE, &name, place).await?;
        let data = places.plugin(&known.id);
        crate::data::private_folder(&data)?;
        let elsewhere = before.iter().find(|one| one.name == name);
        attached.push(Arc::new(Attached {
            id: known.id.clone(),
            elsewhere: elsewhere.cloned(),
            name,
            folder,
            data,
            orchard: options.data.clone(),
            path: options.path.clone(),
            agreed: Mutex::new(Agreed::of(known)),
            state: Mutex::new(State { found, wrong: None }),
            told: Mutex::default(),
            asking: tokio::sync::Mutex::default(),
            listing: tokio::sync::Mutex::default(),
            listed: Mutex::default(),
        }));
    }
    let mut missing = store.plugin_folders(SPACE).await?;
    missing.retain(|known| attached.iter().all(|one| one.id != known.id));
    Ok(Loaded {
        attached,
        refused,
        missing,
    })
}

impl Found {
    fn new(
        plugin: RunnerPlugin,
        folder: &Path,
        path: &str,
        orchard: &Path,
    ) -> Result<Self, String> {
        if plugin.folder() != folder {
            return Err("Its folder is a link to another one now.".into());
        }
        if folder.starts_with(orchard) || orchard.starts_with(folder) {
            // Workers write there, and whoever can change the program acts as the owner.
            let why = "It overlaps with the folder where Orchard keeps its data. Move it.";
            return Err(why.into());
        }
        let files = plugin.files().map_err(|refused| told(&refused))?;
        let mut digest = Sha256::new();
        for (name, content) in &files {
            for part in [name.as_os_str().as_encoded_bytes(), content] {
                digest.update(part.len().to_le_bytes());
                digest.update(part);
            }
        }
        let mut command = plugin.command().map_err(|refused| told(&refused))?;
        let program = &mut command[0];
        *program = program_on(path, program)?;
        let needs = Needs {
            version: plugin.version.clone(),
            command: command.iter().map(|part| words(part)).collect(),
            environment: plugin.environment.clone(),
            files: secret::hex(&digest.finalize()),
        };
        Ok(Self {
            plugin,
            command,
            needs,
        })
    }
}

fn told(refused: &Invalid) -> String {
    super::sentence(&refused.to_string())
}

fn words(part: &OsStr) -> String {
    part.to_string_lossy().into()
}

/// The program that a bare name stands for. So another one on `PATH` is no longer the same.
fn program_on(path: &str, program: &OsStr) -> Result<OsString, String> {
    let program = Path::new(program);
    if program.is_absolute() {
        return Ok(program.into());
    }
    let folders = std::env::split_paths(path).filter(|folder| folder.is_absolute());
    let runs = |place: &PathBuf| {
        let about = place.metadata();
        about.is_ok_and(|about| about.is_file() && about.permissions().mode() & 0o111 != 0)
    };
    let mut places = folders.map(|folder| folder.join(program));
    let found = places.find(runs).map(PathBuf::into_os_string);
    let name = program.display();
    found.ok_or_else(|| format!("It needs the program {name}, which is not on Orchard's PATH."))
}

impl Attached {
    /// The one way to its program: looks at what is in its folder now, and gives that only if it is
    /// what the owner agreed to. So nothing of it runs and it gets no variable before, whoever asks.
    /// After they took their yes back, it still runs to [end](Purpose::End) what it had started, as
    /// long as it is what they had agreed to.
    /// What somebody with the owner's rights changes between this and the start is not covered.
    fn look(&self, purpose: Purpose) -> Result<Found, String> {
        let found = RunnerPlugin::load(&self.folder).map_err(|refused| told(&refused));
        let found = found.and_then(|plugin| {
            if plugin.name != self.name {
                let why =
                    "Another plugin is in its folder now. Start Orchard again to attach that.";
                return Err(why.into());
            }
            Found::new(plugin, &self.folder, &self.path, &self.orchard)
        });
        let mut state = lock(&self.state);
        match found {
            Ok(found) => {
                *state = State {
                    found: found.clone(),
                    wrong: None,
                };
                drop(state);
                // About exactly this one, because another look can have found something else since.
                let ends = || purpose == Purpose::End && self.had_agreed_to(&found.needs);
                match self.agreed_to(&found.needs).is_some() || ends() {
                    true => Ok(found),
                    false => Err(self.not_agreed().into()),
                }
            }
            Err(why) => {
                state.wrong = Some(why.clone());
                Err(why)
            }
        }
    }

    /// What is in its folder, and whether that works.
    fn found(&self) -> (Found, Option<String>) {
        let state = lock(&self.state);
        (state.found.clone(), state.wrong.clone())
    }

    /// When the owner agreed to exactly what it is now.
    fn agreed_at(&self) -> Option<String> {
        let now = lock(&self.state).found.needs.clone();
        self.agreed_to(&now)
    }

    fn agreed_to(&self, needs: &Needs) -> Option<String> {
        let needs = needs.text();
        let agreed = lock(&self.agreed);
        let agreed = agreed.to.as_ref().filter(|(to, _)| *to == needs);
        agreed.map(|(_, at)| at.clone())
    }

    /// The owner took back their yes to exactly this, and gave none since.
    fn had_agreed_to(&self, needs: &Needs) -> bool {
        let agreed = lock(&self.agreed);
        agreed.to.is_none() && agreed.before.as_ref() == Some(&needs.text())
    }

    /// Why nothing of it runs, if there is no yes to what it is now.
    fn not_agreed(&self) -> &'static str {
        match self.is_taken_back() {
            true => TAKEN_BACK,
            false => NOT_AGREED,
        }
    }

    /// The store changed what the owner said about it.
    async fn read_agreed(&self, store: &Store) -> Reply<()> {
        let place = self.folder.to_string_lossy();
        let known = store.know_plugin(SPACE, &self.name, &place).await?;
        self.now_agreed(known);
        Ok(())
    }

    fn now_agreed(&self, known: KnownPlugin) {
        *lock(&self.agreed) = Agreed::of(known);
        *lock(&self.told) = Told::default();
    }

    /// The owner took their yes to the plugin back and gave none since, also not to another one.
    fn is_taken_back(&self) -> bool {
        let agreed = lock(&self.agreed);
        agreed.to.is_none() && agreed.taken_back > 0
    }

    /// What is different from what the owner agreed to before.
    fn changed(&self) -> Vec<String> {
        let now = lock(&self.state).found.needs.clone();
        let before = lock(&self.agreed).to.clone();
        let before = before.and_then(|(to, _)| serde_json::from_str::<Needs>(&to).ok());
        let Some(before) = before else {
            // A folder that moved, or an update beside the old one. Nothing tells which plugin has
            // a right to that sign-in, so it stays where it is.
            let elsewhere = self.elsewhere.as_ref().map(|other| {
                format!(
                    "This is not the {} from {}, and it does not get the sign-in of that \
                     one. Connect it again, or start Orchard with that folder after --runner.",
                    self.name, other.folder
                )
            });
            return elsewhere.into_iter().collect();
        };
        let version =
            (before.version != now.version).then(|| format!("Its version was {}.", before.version));
        let command = (before.command != now.command)
            .then(|| format!("It ran {}.", shell(before.command.iter().map(OsStr::new))));
        let environment = (before.environment != now.environment).then(|| {
            let names = before.environment.join(", ");
            match &*names {
                "" => "It got none of your variables.".into(),
                names => format!("It got only these variables of yours: {names}."),
            }
        });
        let files = (before.files != now.files).then(|| "Its files are others.".into());
        let all = [version, command, environment, files];
        all.into_iter().flatten().collect()
    }

    /// When the owner agreed to it last, whatever is in its folder by now.
    fn yes_at(&self) -> Option<String> {
        let agreed = lock(&self.agreed);
        agreed.to.as_ref().map(|(_, at)| at.clone())
    }

    fn taken_back(&self) -> i64 {
        lock(&self.agreed).taken_back
    }

    /// Its real path.
    pub(super) fn folder(&self) -> &Path {
        &self.folder
    }

    /// How to start it for one call.
    pub fn start(&self, purpose: Purpose) -> Result<Bridge, String> {
        let Found {
            plugin, command, ..
        } = self.look(purpose)?;
        fault::point("plugin compared");
        let env = plugin.env(&self.path, |name| std::env::var(name).ok());
        Ok(Bridge {
            command,
            folder: self.folder.clone(),
            env: env.map_err(|refused| told(&refused))?,
            data: self.data.clone(),
            mark: None,
        })
    }

    /// Whether it answered a moment ago.
    pub(super) fn is_fresh(&self) -> bool {
        !self.is_due(None) && !fault::answers_age()
    }

    /// Whether its last answer is too old. Somebody who wants to know it anew takes only one to a
    /// question from after they `called`.
    fn is_due(&self, called: Option<Instant>) -> bool {
        let told = lock(&self.told);
        match called {
            Some(called) => !told.answers(called),
            None => told.asked.is_none_or(|(_, ended)| {
                ended.elapsed() >= fault::limit("ask a plugin again", FRESH)
            }),
        }
    }

    /// Returns whether that is news.
    fn hears(&self, answer: Result<Answer, String>, began: Instant) -> bool {
        let mut told = lock(&self.told);
        told.asked = Some((began, Instant::now()));
        let news = told.answer.as_ref() != Some(&answer);
        told.answer = Some(answer);
        news
    }

    fn answer(&self) -> Result<Answer, String> {
        if let (_, Some(wrong)) = self.found() {
            return Err(wrong);
        }
        if self.agreed_at().is_none() {
            return Err(self.not_agreed().into());
        }
        let told = lock(&self.told).answer.clone();
        told.unwrap_or_else(|| Err(format!("Orchard is still asking the plugin {}.", self.id)))
    }

    /// The whole command, for the owner's terminal.
    fn sign_in(&self) -> Option<String> {
        let mut parts = self.found().0.plugin.sign_in().ok()??;
        // The same program that Orchard would start, whatever the terminal finds.
        parts[0] = program_on(&self.path, &parts[0]).ok()?;
        let data = format!("ORCHARD_PLUGIN_DATA={}", quoted(self.data.as_os_str()));
        Some(format!(
            "{data} {}",
            shell(parts.iter().map(|part| &**part))
        ))
    }
}

impl Needs {
    /// As the store keeps it.
    fn text(&self) -> String {
        serde_json::to_string(self).expect("a few words are JSON")
    }
}

fn shell<'a>(parts: impl Iterator<Item = &'a OsStr>) -> String {
    parts.map(quoted).collect::<Vec<_>>().join(" ")
}

/// As one word of a shell.
pub(super) fn quoted(word: &OsStr) -> String {
    let word = word.to_string_lossy();
    let plain = |c: char| c.is_ascii_alphanumeric() || "/._-=+:,@".contains(c);
    match !word.is_empty() && word.chars().all(plain) {
        true => word.into(),
        false => format!("'{}'", word.replace('\'', r"'\''")),
    }
}

impl Orchard {
    /// Asks every plugin about itself, unless that was done a moment ago or somebody does it now.
    pub(super) async fn ask_plugins(&self) {
        let due = self.attached.iter().filter(|one| one.is_due(None));
        let asking: Vec<_> = due.map(|one| self.ask_plugin(one.clone(), None)).collect();
        for one in asking {
            let _ = one.await;
        }
    }

    /// Asks this one, also if that was done a moment ago.
    pub(super) fn ask_plugin_again(&self, id: &str) {
        if let Ok(one) = self.plugin_called(id) {
            drop(self.ask_plugin(one.clone(), Some(Instant::now())));
        }
    }

    /// If somebody asks it now, whoever `called` waits for that to end and then asks anew.
    fn ask_plugin(&self, one: Arc<Attached>, called: Option<Instant>) -> JoinHandle<()> {
        self.spawn(move |orchard| async move {
            let _alone = match called {
                Some(_) => one.asking.lock().await,
                None => match one.asking.try_lock() {
                    Ok(alone) => alone,
                    Err(_) => return,
                },
            };
            if !one.is_due(called) {
                return;
            }
            let began = Instant::now();
            let was = one.found();
            // Nothing of it runs for this.
            let looked = one.clone();
            let looked = blocking(move || looked.look(Purpose::Any)).await;
            let answer = match looked {
                Ok(Ok(_)) => orchard.describe(&one.id).await,
                Ok(Err(why)) => Some(Err(why)),
                Err(_) => None,
            };
            let Some(answer) = answer else {
                return;
            };
            let now = one.found();
            let is_other = (was.0.needs, was.1) != (now.0.needs, now.1);
            if is_other {
                // A run of it may wait until it can be started again.
                orchard.plugins.look_again();
            }
            if one.hears(answer, began) || is_other {
                orchard.everything_changed();
            }
        })
    }

    /// Asks one plugin now, also if that was done a moment ago, and waits as long as a page does.
    /// Returns whether it answered a question from after `called`.
    pub(super) async fn ask_plugin_in_time(&self, id: &str, called: Instant) -> bool {
        let Ok(one) = self.plugin_called(id).cloned() else {
            return false;
        };
        let asked = self.ask_plugin(one.clone(), Some(called));
        let _ = tokio::time::timeout(super::PATIENCE, asked).await;
        lock(&one.told).answers(called)
    }

    /// `None` if Orchard closes.
    async fn describe(&self, id: &str) -> Option<Result<Answer, String>> {
        let plugin = self.plugins.get(id)?;
        let describe = move |limit: &Limit| plugin.describe(limit);
        let told = match self.call(DESCRIBE, describe).await.ok()? {
            Ok(told) => told,
            Err(fault) => {
                let why = plugins::fault_in_words(&fault);
                let why = format!("The plugin {id} did not say what it offers. {why}");
                return Some(Err(why));
            }
        };
        let rooms = self.find_rooms(id, told.accounts.iter()).await?;
        Some(Ok(Answer { told, rooms }))
    }

    /// The owner asked this plugin about itself, so its lists are asked for anew as well.
    pub(super) fn forget_models(&self, id: &str) {
        if let Ok(one) = self.plugin_called(id) {
            let mut listed = lock(&one.listed);
            listed.kept.clear();
            listed.asked_again += 1;
        }
    }

    /// Which models there are on this account. Only for an owner who looks at the choice.
    pub(super) async fn models_of_plugin(&self, known: &PluginAccount) -> Reply<Models> {
        let unknown = |why: String| Models {
            models: vec![],
            why: Some(why),
            cut_by: None,
        };
        let (product, account) = match self.fitting(known) {
            Ok(offered) => offered,
            Err(why) => return Ok(unknown(why)),
        };
        if !account.calls.iter().any(|call| **call == *MODELS) {
            let why = "Its plugin does not tell Orchard which models it has.";
            return Ok(unknown(why.into()));
        }
        let one = self.plugin_called(&known.plugin)?;
        let _alone = one.listing.lock().await;
        let version = account.version.clone().map(String::from);
        let by = (one.found().0.needs.files, version);
        let (kept, before) = {
            let listed = lock(&one.listed);
            let kept = listed.kept.get(&known.theirs);
            let kept = kept.filter(|listed| listed.counts(&by));
            (kept.map(|listed| listed.told.clone()), listed.asked_again)
        };
        let told = match kept {
            Some(told) => told,
            None => {
                let asked = Instant::now();
                let told = self.list(&known.plugin, account.id.clone()).await?;
                let new = Listed {
                    by,
                    asked,
                    told: told.clone(),
                };
                let mut listed = lock(&one.listed);
                if listed.asked_again == before {
                    listed.kept.insert(known.theirs.clone(), new);
                }
                told
            }
        };
        Ok(match told {
            Ok(list) => Models {
                models: list.models.iter().map(offered).collect(),
                why: None,
                cut_by: (!list.all).then_some(product),
            },
            Err(why) => unknown(why),
        })
    }

    async fn list(&self, id: &str, account: contract::Id) -> Reply<Result<ModelList, String>> {
        let Some(plugin) = self.plugins.get(id) else {
            return Ok(Err(format!("The plugin {id} is not attached.")));
        };
        let ask = ModelsOf { account };
        let answer = self.call(LIST, move |limit| plugin.models(&ask, limit));
        let why = match answer.await? {
            Ok(contract::Listed::Models(list)) => return Ok(Ok(list)),
            Ok(contract::Listed::Unknown { why }) => plugins::its_words(&why),
            Err(fault) => plugins::fault_in_words(&fault),
        };
        Ok(Err(format!(
            "The plugin {id} did not say which models it has. {why}"
        )))
    }

    pub(super) fn show_plugins(&self) -> types::Plugins {
        let refused = self.refused_plugins.iter().map(|refused| Refused {
            what: FolderKind::Runner,
            folder: refused.path.display().to_string(),
            why: refused.why.clone(),
        });
        // Only for a run that waits. Whoever leaves a plugin out otherwise may want that.
        let missing = self.missing.iter();
        let missing = missing.filter(|one| self.plugins.holds_agent(&one.id));
        types::Plugins {
            refused: refused.collect(),
            missing: missing
                .map(|one| types::MissingPlugin {
                    id: one.id.clone(),
                    name: one.name.clone(),
                    folder: one.folder.clone(),
                })
                .collect(),
            attached: self
                .attached
                .iter()
                .map(|one| self.show_plugin(one))
                .collect(),
        }
    }

    /// How many of them only the owner can bring back to an agent that may still be working.
    pub(super) fn holding_plugins(&self) -> usize {
        self.plugins.holding()
    }

    pub(super) fn show_plugin(&self, one: &Attached) -> types::Plugin {
        let answer = one.answer();
        let accounts = answer.iter().flat_map(|answer| {
            let accounts = answer.told.accounts.iter();
            accounts.map(|account| self.show_offered(one, answer, account))
        });
        let (found, blocked) = one.found();
        types::Plugin {
            id: one.id.clone(),
            name: one.name.clone(),
            version: found.plugin.version.clone(),
            description: found.plugin.description.clone(),
            reach: PLUGIN_ACCESS.into(),
            folder: one.folder.display().to_string(),
            data: one.data.display().to_string(),
            command: shell(found.command.iter().map(|part| &**part)),
            environment: found.plugin.environment.clone(),
            needs: mark(&found.needs.text(), one.taken_back()),
            changed: one.changed(),
            holds_agent: self.plugins.holds_agent(&one.id),
            agreed_at: one.agreed_at(),
            yes_at: one.yes_at(),
            accounts: accounts.collect(),
            sign_in: one.sign_in(),
            why: answer.err(),
            blocked,
        }
    }

    fn show_offered(
        &self,
        one: &Attached,
        answer: &Answer,
        account: &contract::Account,
    ) -> types::PluginAccount {
        let confirmed = self.confirmed();
        let confirmed = confirmed
            .iter()
            .find(|known| known.plugin == one.id && known.theirs == *account.id);
        let taken_back = confirmed.map_or(0, |known| known.taken_back) + one.taken_back();
        // Once the owner took it back it is as new.
        let confirmed = confirmed.filter(|known| known.holds);
        let facts = Facts::of(answer, account);
        let changed = confirmed.and_then(|known| facts.changed(&known.shown));
        let stands = confirmed.is_some() && changed.is_none();
        types::PluginAccount {
            theirs: account.id.to_string(),
            name: account_name(&one.id, account),
            product: said(&answer.told.name),
            pays: pays(account.pays),
            reach: match rooms::needs_one(account) {
                true => rooms::REACH.into(),
                false => reach(account.reach),
            },
            about: said(&account.about),
            notes: notes(account),
            shown: mark(&facts.text(), taken_back),
            tool: account.version.as_ref().map(|version| said(version)),
            why: (answer.unfit(account))
                .or_else(|| not_ready(&one.id, account))
                .or_else(|| not_yet(account).filter(|_| stands)),
            account: confirmed.map(|known| known.account.clone()),
            confirmed_at: confirmed.map(|known| known.confirmed_at.clone()),
            changed,
            room: answer.room(account).map(rooms::Facts::show),
        }
    }

    /// The name that each plugin gives its product, by the ID of the plugin.
    pub(super) fn products(&self) -> BTreeMap<String, String> {
        let named =
            |one: &Arc<Attached>| Some((one.id.clone(), said(&one.answer().ok()?.told.name)));
        self.attached.iter().filter_map(named).collect()
    }

    pub(super) fn plugin_called(&self, id: &str) -> Reply<&Arc<Attached>> {
        let found = self.attached.iter().find(|one| one.id == id);
        found.ok_or_else(|| nothing_here("plugin"))
    }

    /// The owner agreed that Orchard runs this plugin, with what was on screen.
    pub(super) async fn agree(&self, tap: Tap<'_>, plugin: &str, needs: &str) -> Reply<()> {
        let one = self.plugin_called(plugin)?;
        // It worked before, and the answer was lost, or what comes after it.
        if let Some(before) = self.store.agreed_before(tap, plugin, needs).await? {
            super::owner::did(before)?;
            one.read_agreed(&self.store).await?;
            self.plugins.look_again();
            return Ok(());
        }
        let looked = one.clone();
        let _ = blocking(move || looked.look(Purpose::Any)).await?;
        let (found, wrong) = one.found();
        if let Some(why) = wrong {
            return Err(types::Refusal::new(types::Problem::Blocked, why));
        }
        let now = found.needs.text();
        if mark(&now, one.taken_back()) != needs {
            return Err(super::owner::outdated("This plugin changed meanwhile."));
        }
        super::owner::did(self.store.agree_to_plugin(tap, plugin, &now, needs).await?)?;
        one.read_agreed(&self.store).await?;
        // A run of it may wait for this to be stopped.
        self.plugins.look_again();
        Ok(())
    }

    /// The owner takes back their yes, which works whatever the plugin says or is by now. Nothing
    /// starts on it any more. What the store gives still has to be ended, and then forgotten here.
    pub(super) async fn take_back_yes(
        &self,
        tap: Tap<'_>,
        yes: Yes<'_>,
        take: &types::TakeBackYes,
    ) -> Reply<super::owner::Did<TakenBack>> {
        let stops = take.stops.iter();
        let stops: Vec<_> = stops.map(|w| (w.phase_id.clone(), w.generation)).collect();
        match self.store.take_back(tap, yes, &take.at, &stops).await? {
            Tapped::Refused(Refusal::Outdated) => Err(super::owner::outdated(
                "You took this back already or said yes again since, or other agents are at work \
                 there now.",
            )),
            done => super::owner::did(done),
        }
    }

    /// Forgets a yes that was taken back. This cannot fail, so that no step after the store's can
    /// leave the old yes here.
    pub(super) fn forget_yes(&self, plugin: Option<KnownPlugin>, accounts: Vec<PluginAccount>) {
        *lock(&self.confirmed) = accounts;
        let Some(plugin) = plugin else {
            return;
        };
        if let Ok(one) = self.plugin_called(&plugin.id) {
            one.now_agreed(plugin);
        }
    }

    /// Reads both again, for a tap whose first try may not have come so far.
    pub(super) async fn read_yes(&self, yes: Yes<'_>) -> Reply<()> {
        if let Yes::Plugin(plugin) = yes {
            (self.plugin_called(plugin)?)
                .read_agreed(&self.store)
                .await?;
        }
        self.read_confirmed().await
    }

    /// What the owner confirms, if it still is what they saw.
    pub(super) fn to_confirm(
        &self,
        plugin: &str,
        confirm: &types::ConfirmAccount,
    ) -> Reply<ToConfirm> {
        let one = self.plugin_called(plugin)?;
        let changed = || super::owner::outdated("This account changed meanwhile.");
        let answer = one.answer().map_err(|_| changed())?;
        let mut accounts = answer.told.accounts.iter();
        let account = accounts.find(|account| *account.id == *confirm.theirs);
        let account = account.ok_or_else(changed)?;
        let shown = self.show_offered(one, &answer, account);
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
            sent: shown.shown,
            shown: Facts::of(&answer, account).text(),
        })
    }

    /// Reads them again, after one was confirmed or taken back.
    pub(super) async fn read_confirmed(&self) -> Reply<()> {
        let confirmed = self.store.plugin_accounts(SPACE).await?;
        *lock(&self.confirmed) = confirmed;
        Ok(())
    }

    pub(super) fn confirmed(&self) -> Vec<PluginAccount> {
        lock(&self.confirmed).clone()
    }

    /// `None` if Orchard starts this account's tool itself.
    pub(super) fn of_plugin(&self, account: &str) -> Option<PluginAccount> {
        let known = lock(&self.confirmed);
        known.iter().find(|one| one.account == account).cloned()
    }

    /// The name of the product behind a confirmed account, and the account as it is offered now. It
    /// is the very one that was looked at, so nothing else is handed to the plugin.
    pub(super) fn offers_now(&self, known: &PluginAccount) -> Reply<(String, contract::Account)> {
        let fitting = self.fitting(known);
        fitting.map_err(|why| types::Refusal::new(types::Problem::Blocked, why))
    }

    /// Why no worker can start on this account now.
    pub(super) fn why_not_start(&self, account: &str) -> Option<String> {
        match self.of_plugin(account) {
            Some(known) => self.why_no_plugin(&known),
            None => self.tools.why_not_start(account),
        }
    }

    /// Why this account cannot be used now, in plain words.
    pub(super) fn why_not(&self, account: &str) -> Option<String> {
        match self.of_plugin(account) {
            Some(known) => self.why_no_plugin(&known),
            None => self.tools.why_not(account),
        }
    }

    pub(super) fn why_no_plugin(&self, known: &PluginAccount) -> Option<String> {
        self.fitting(known).err()
    }

    /// Why nothing can start through a plugin that is not attached.
    fn why_missing(&self, id: &str) -> String {
        let instead = self.attached.iter().find_map(|one| {
            let other = one.elsewhere.as_ref().filter(|other| other.id == id)?;
            Some((one, other))
        });
        match instead {
            Some((one, other)) => format!(
                "This account belongs to the {name} from {}. Orchard has the {name} from {} now, \
                 which got neither your yes nor the sign-in of that one. Agree to it on the Agents and plans \
                 page, sign it in and confirm its account there. Or start Orchard with the first \
                 folder after `--runner`. Then your yes counts again.",
                other.folder,
                one.folder.display(),
                name = one.name,
            ),
            None => format!(
                "The plugin {id} is not attached. Start Orchard with `--runner` and its folder. Your \
                 yes counts again if it comes back unchanged."
            ),
        }
    }

    /// Everything here is about one answer of the plugin, because the next one can be different.
    fn fitting(&self, known: &PluginAccount) -> Result<(String, contract::Account), String> {
        let id = &known.plugin;
        if !known.holds {
            let needs_both = self.plugin_called(id).is_ok_and(|one| one.is_taken_back());
            return Err(match needs_both {
                true => format!(
                    "You took back your yes to the plugin {id}. Agree to it again on the Agents and plans \
                     page first, and then confirm this account again. Nothing starts on it before."
                ),
                false => NO_YES.into(),
            });
        }
        let one = self.plugin_called(id).map_err(|_| self.why_missing(id))?;
        let answer = one.answer()?;
        let mut accounts = answer.told.accounts.iter();
        let account = accounts.find(|account| *account.id == *known.theirs);
        let account = account.ok_or_else(|| {
            format!(
                "The plugin {id} does not offer this account now. If somebody else is signed in, \
                 or somebody else pays, confirm that account on its own."
            )
        })?;
        let changed = Facts::of(&answer, account).changed(&known.shown);
        let changed = changed.map(|changed| {
            format!("{changed} Nothing starts with it before you confirm it again.")
        });
        let why = changed
            .or_else(|| answer.unfit(account))
            .or_else(|| not_ready(id, account))
            .or_else(|| not_yet(account));
        match why {
            Some(why) => Err(why),
            None => Ok((said(&answer.told.name), account.clone())),
        }
    }

    /// What the Host itself allows. Through a plugin runs only what the owner started or approved.
    pub(super) fn policy(&self, account: &AccountView) -> RoutePolicy {
        let policy = self.tools.policy(account);
        match self.of_plugin(&account.id) {
            None => policy,
            Some(known) => RoutePolicy {
                route: ExecutionRoute::Plugin,
                provider_allowed: self.why_no_plugin(&known).is_none(),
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
        // Without a yes it is only about a run that still waits for it.
        if !known.holds && !self.plugins.waits_for_risk(&known.account) {
            return None;
        }
        let told = self.plugin_called(&known.plugin).ok();
        let told = told.and_then(|one| Some(one.answer().ok()?.told));
        let account = told.as_ref().and_then(|told| {
            let mut accounts = told.accounts.iter();
            accounts.find(|account| *account.id == *known.theirs)
        });
        // A run can wait for it although the plugin promised a proof or offers this no longer.
        let proves = account.is_none_or(|account| account.can.confirm_stop == Ability::Yes);
        let is_moot = proves && !self.plugins.waits_for_risk(&known.account);
        if is_moot && known.risk_accepted_at.is_none() {
            return None;
        }
        let product = self.product_of(&known.plugin);
        Some(types::Risk {
            says: format!(
                "{product} closes the agent's thread, but can't prove that every program it \
                 started has ended."
            ),
            accepted_at: known.risk_accepted_at.clone(),
            number: known.risk,
        })
    }

    /// Whether the plugin still says who pays as the owner confirmed it. Before its first answer nothing speaks against that.
    fn pays_as_confirmed(&self, known: &PluginAccount) -> bool {
        let told = self.plugin_called(&known.plugin).ok();
        let told = told.and_then(|one| Some(one.answer().ok()?.told));
        told.is_none_or(|told| {
            let mut accounts = told.accounts.iter();
            accounts.any(|one| *one.id == *known.theirs && word(&one.pays) == known.pays)
        })
    }

    /// What its agents run in, such as T3 Code.
    pub(super) fn product_of(&self, plugin: &str) -> String {
        let told = self.plugin_called(plugin).ok();
        let told = told.and_then(|one| Some(one.answer().ok()?.told));
        told.map_or_else(|| plugin.into(), |told| said(&told.name))
    }

    /// The same for words that stay. Right after a start of Orchard nobody has asked the plugin yet. Only
    /// the name of this answer counts, because its rooms cannot be found before Orchard listens.
    pub(super) async fn product_once_asked(&self, plugin: &str) -> Reply<String> {
        let has_said = |one: &Arc<Attached>| one.answer().is_ok();
        if !self.plugin_called(plugin).is_ok_and(has_said)
            && let Some(asked) = self.plugins.get(plugin)
        {
            let describe = move |limit: &Limit| asked.describe(limit);
            if let Ok(told) = self.call(DESCRIBE, describe).await? {
                return Ok(said(&told.name));
            }
        }
        Ok(self.product_of(plugin))
    }

    /// What a tap that starts something on this account was made for: the person whom its tool named,
    /// or for an account of a plugin what the owner confirmed. Each confirmation has another mark.
    pub(super) fn mark_of(&self, account: &str) -> Option<String> {
        match self.of_plugin(account) {
            Some(known) => {
                (known.holds).then(|| hash(&format!("{} {}", known.confirmed_at, known.shown)))
            }
            None => self.tools.who(account),
        }
    }

    /// `all` are the accounts of the space.
    pub(super) fn show_account(&self, account: &AccountView, all: &[AccountView]) -> Account {
        let Some(known) = self.of_plugin(&account.id) else {
            return self.tools.show(account, all);
        };
        let mut shown = self.tools.show(account, all);
        let reached = [Reached::OrchardOnly, Reached::OwnLogins, Reached::Unknown];
        let reached = reached.into_iter().find(|one| word(one) == known.reach);
        shown.reach = match Facts::read(&known.shown).is_some_and(|facts| facts.needs_room()) {
            true => rooms::REACH.into(),
            false => reach(reached.unwrap_or(Reached::Unknown)),
        };
        let paid = PAYS.into_iter().find(|one| word(one) == known.pays);
        shown.billed = paid
            .filter(|_| known.holds && self.pays_as_confirmed(&known))
            .map_or(Billed::Unknown, billed);
        shown.pays = paid.map_or_else(String::new, pays);
        shown.confirmed_at = known.holds.then(|| known.confirmed_at.clone());
        if !known.holds {
            // As with a tool that is gone. Earlier work still names it.
            (shown.pays, shown.reach) = (String::new(), String::new());
        }
        shown.starts = Starts::Ask;
        shown.at_limit = known.holds.then(|| limits::choice(account, all));
        shown.keeps = known.holds.then(|| limits::keeps(account));
        shown.cannot.steer = "This plugin cannot pass on words while its agent works.".into();
        shown.cannot.interrupt = Some(
            "Orchard cannot let the agent of a plugin go on in the same thread. You can stop it and then \
             write."
                .into(),
        );
        shown.risk = self.risk(&known);
        let lost = self.plugins.lost_on(&known.account);
        shown.lost = lost.map(|lost| types::LostRun {
            phase_id: lost.worker.phase,
            generation: lost.worker.generation,
            says: lost.says,
        });
        shown.plugin = Some(known.plugin.clone());
        // The account's ID stands for who is signed in. The plugin watches that, see decision 008.
        shown.runs_as = None;
        shown.signed_in = self.mark_of(&account.id);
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
    shown: String,
    /// What the page sent for that.
    sent: String,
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
            shown: &self.shown,
            sent: &self.sent,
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

/// Short enough to stand in a list. With the plugin's ID, because the owner can trust only that.
fn account_name(plugin: &str, account: &contract::Account) -> String {
    let name: String = said(&account.name).chars().take(60).collect();
    format!("{} through {plugin}", name.trim_end())
}

/// The call of an account that can say which models it has.
const MODELS: &str = "models";

/// For the page, which shows the title as foreign words.
fn offered(model: &ListedModel) -> OfferedModel {
    let name = model.name.to_string();
    let title = model.title.as_ref().map(|title| said(title));
    let title = title.map(|title| title.chars().take(80).collect::<String>());
    let efforts = model.efforts.as_ref();
    OfferedModel {
        title: title.filter(|title| !title.is_empty() && *title != name),
        name,
        stands_for: None,
        efforts: efforts.map(|all| all.iter().map(|effort| effort.word().into()).collect()),
        is_default: None,
    }
}

/// All that a plugin says about an account and that the owner relies on. The versions of its
/// product and tool are left out, because they change with each update and mean nothing here.
#[derive(PartialEq, Serialize, Deserialize)]
struct Facts {
    name: String,
    product: String,
    pays: String,
    reach: String,
    about: String,
    can: serde_json::Value,
    /// What it takes beside the calls that every plugin takes.
    calls: BTreeSet<String>,
    /// If it needs one and somebody could look at it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    room: Option<rooms::Facts>,
}

impl Facts {
    fn of(answer: &Answer, account: &contract::Account) -> Self {
        let told = &answer.told;
        Self {
            name: account.name.to_string(),
            product: told.name.to_string(),
            pays: word(&account.pays),
            reach: word(&account.reach),
            about: account.about.to_string(),
            can: serde_json::to_value(account.can).unwrap_or_default(),
            calls: account.calls.iter().map(|call| (**call).into()).collect(),
            room: answer.room(account).cloned(),
        }
    }

    /// As the store kept it.
    fn read(text: &str) -> Option<Self> {
        serde_json::from_str(text).ok()
    }

    /// A room is what the owner agreed to have around the agent, so also a new one counts.
    fn needs_room(&self) -> bool {
        self.calls.contains(rooms::ROOM)
    }

    /// As the store keeps it.
    fn text(&self) -> String {
        serde_json::to_string(self).expect("a few words are JSON")
    }

    /// What is different from what the owner confirmed.
    fn changed(&self, confirmed: &str) -> Option<String> {
        let what = Self::read(confirmed).map(|before| {
            // One more call takes nothing from what they confirmed.
            let fewer = !before.calls.is_subset(&self.calls);
            let all = [
                ("its name", before.name != self.name),
                ("its product", before.product != self.product),
                ("who pays", before.pays != self.pays),
                ("what it reaches", before.reach != self.reach),
                ("what it says about itself", before.about != self.about),
                ("what it can do", before.can != self.can || fewer),
                (
                    "whether it needs a room",
                    before.needs_room() != self.needs_room(),
                ),
            ];
            // If nobody knows its room now, that is no change, and nothing starts either.
            let room = match (&self.room, &before.room) {
                (Some(room), Some(before)) => room.changed(before),
                (Some(_), None) if before.needs_room() => vec!["what is in its room".into()],
                _ => vec![],
            };
            let all = all.into_iter().filter(|(_, is_other)| *is_other);
            let all = all.map(|(what, _)| what.to_owned()).chain(room);
            all.collect::<Vec<_>>().join(", ")
        });
        let what = what.unwrap_or_else(|| "something".into());
        (!what.is_empty())
            .then(|| format!("Since you confirmed this account, this has changed: {what}."))
    }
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

fn billed(pays: Pays) -> Billed {
    match pays {
        Pays::ClaudePlan | Pays::ChatgptPlan | Pays::GooglePlan => Billed::Plan,
        Pays::ApiKey => Billed::ByUse,
        Pays::Nobody => Billed::Nobody,
        Pays::Unknown => Billed::Unknown,
    }
}

/// Orchard cannot check it, so it stands as the plugin's word.
fn pays(pays: Pays) -> String {
    let who = match pays {
        Pays::ClaudePlan => {
            "your Claude plan, within its limits. It runs only what you start, approve or answer."
        }
        Pays::ChatgptPlan => "your ChatGPT plan, within its limits.",
        Pays::GooglePlan => "your Google plan, within its limits.",
        Pays::ApiKey => "an API key, which is billed for what each run uses.",
        Pays::Nobody => "nobody. It costs nothing.",
        Pays::Unknown => "it does not know who pays.",
    };
    format!("The plugin says: {who}")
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

/// What the owner agreed to have around the agent, if it needs that.
pub(super) fn confirmed_room(known: &PluginAccount) -> Option<rooms::Facts> {
    Facts::read(&known.shown)?.room
}

fn waits_for_rooms(account: &contract::Account) -> bool {
    rooms::needs_one(account) && !super::fault::opens_rooms()
}

/// The owner can confirm it all the same.
fn not_yet(account: &contract::Account) -> Option<String> {
    waits_for_rooms(account).then(|| rooms::NOT_YET.into())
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
    if waits_for_rooms(account) {
        notes.push(
            "Orchard cannot start an agent in a closed room yet. You can confirm it already.",
        );
    }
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
pub(super) fn tell(
    attached: &[Arc<Attached>],
    refused: &[Invalid],
    shown: impl Fn(&Path) -> String,
) {
    for refused in refused {
        let (folder, why) = (shown(&refused.path), &refused.why);
        eprintln!("The plugin in {folder} was left out. {why}");
    }
    for one in attached {
        let (Found { plugin, .. }, _) = one.found();
        let RunnerPlugin { name, version, .. } = &plugin;
        let folder = shown(&one.folder);
        println!("The plugin {name} {version} is attached from {folder}");
        if one.agreed_at().is_none() {
            let gets = match &plugin.environment[..] {
                [] => "none of your variables".into(),
                names => format!("these variables of yours: {}", names.join(", ")),
            };
            println!("  {PLUGIN_ACCESS}");
            println!("  It does not run before you agree to it on the page. It gets {gets}.");
        }
        println!("  It starts no agent before you confirm an account of it there.");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_answer_to_an_older_question_is_none_for_who_called_since() {
        let mut told = Told::default();
        let called = Instant::now();
        let later = |n| called + Duration::from_secs(n);
        assert!(!told.answers(called));
        // It ended after the call, and began before.
        told.asked = Some((called, later(2)));
        assert!(!told.answers(later(1)));
        told.asked = Some((later(1), later(2)));
        assert!(told.answers(later(1)) && told.answers(called));
    }

    #[test]
    fn a_room_counts_when_it_comes_and_when_it_goes_and_another_call_does_not() {
        let with = |calls: &[&str]| Facts {
            name: "Codex".into(),
            product: "Example".into(),
            pays: "nobody".into(),
            reach: "unknown".into(),
            about: "It is an example.".into(),
            can: serde_json::Value::Null,
            calls: calls.iter().map(|call| (*call).into()).collect(),
            room: None,
        };
        let (plain, more, room) = (
            with(&["hint"]),
            with(&["hint", "new"]),
            with(&["hint", rooms::ROOM]),
        );
        assert_eq!(more.changed(&plain.text()), None);
        let entered = room.changed(&plain.text()).unwrap();
        assert!(
            entered.ends_with("changed: whether it needs a room."),
            "{entered}"
        );
        let left = plain.changed(&room.text()).unwrap();
        assert!(left.contains("whether it needs a room"), "{left}");
    }
}
