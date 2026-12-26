//! The closed room that a plugin asks for around its agent, as the owner reads it and agrees to it.
//! It holds what `contracts/runner` lets a plugin name, and where each server is.

use std::{
    collections::{BTreeMap, BTreeSet, HashMap},
    env,
    ffi::OsString,
    fs,
    net::SocketAddr,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

use futures_util::future;
use orchard_runner::{
    AgentRoom, GuardCommand, LeadsTo, Reach, Route,
    contract::{self, Limit, Planned, RoomFor, RoomPlan, Runner},
};
use orchard_store::PluginAccount;
use serde::{Deserialize, Serialize};
use tokio::{
    sync::{AcquireError, OwnedSemaphorePermit, Semaphore, watch},
    time::timeout_at,
};

use super::{
    Orchard, blocking, lock,
    plugins::{SAID, fault_in_words, its_words, said},
    sentence,
};
use crate::{
    by_use::{CAN_READ, Proxy},
    types::{ClosedRoom, RoomPath, RoomServer},
};

/// The call of an account whose agent works in such a room.
pub(super) const ROOM: &str = "room";

/// For the start of a run. The owner can agree before.
pub(super) const NOT_YET: &str = "Orchard cannot start an agent in a closed room yet.";

/// What the owner reads where an agent of a plugin without a room has all their rights.
pub(super) const REACH: &str = "Orchard keeps the agent in a closed room. It can change its task's \
    own folders. It can read the places and reach the servers that you confirm with its account, \
    and Orchard's tools for its task. The plugin fills the agent's home folder. Orchard does not \
    check what it puts there.";

/// Beside the places that the owner confirms, if the plugin takes these programs.
const PINNED: &str = "The versions of programs that a project pins, only to read, and the program \
    mise. Of each version that is the whole folder. So the agent can also read the packages and \
    settings that you put into it. The known settings of npm, pip, Git, Maven, Gradle and Go in \
    there are empty for it.";

/// How long a plugin may take to say what belongs in one room.
const ASK: Duration = Duration::from_secs(10);
/// And the system, to say where all its servers are.
const FIND: Duration = Duration::from_secs(10);
/// And both together for all rooms of a plugin. An owner waits 30 seconds for all that it says.
const ALL: Duration = Duration::from_secs(15);
/// How many servers are looked for at a time for one plugin: as many as a room can have. Nobody can
/// end such a search, and one without an answer goes on for long after nobody waits for it.
const FOR_ONE: usize = 20;
/// And for all of them, so that no plugin takes the places of the others.
const SEARCHES: usize = 4 * FOR_ONE;
/// How long this computer is not tried again after it could not build a room. The owner may repair
/// that meanwhile.
const UNFIT: Duration = Duration::from_secs(60);

/// Where a tool of the owner's keeps its sign-in, in a folder of its own.
const SIGN_INS: [(&str, &str, &str, &str); 3] = [
    ("Codex", "CODEX_HOME", ".codex", "auth.json"),
    (
        "Claude",
        "CLAUDE_CONFIG_DIR",
        ".claude",
        ".credentials.json",
    ),
    ("Gemini", "", ".gemini", "oauth_creds.json"),
];

pub(super) struct Rooms {
    /// The last try to build one on this computer, or why that failed.
    tried: tokio::sync::Mutex<Option<(Instant, Result<AgentRoom, String>)>>,
    searches: Searches,
}

impl Default for Rooms {
    fn default() -> Self {
        Self {
            tried: tokio::sync::Mutex::default(),
            searches: Searches {
                all: Arc::new(Semaphore::new(SEARCHES)),
                each: Mutex::default(),
                running: Mutex::default(),
            },
        }
    }
}

struct Searches {
    all: Arc<Semaphore>,
    /// By the ID of the plugin.
    each: Mutex<HashMap<String, Arc<Semaphore>>>,
    /// The ones that still go on, by the server. Whoever looks for the same one waits for that.
    running: Mutex<HashMap<String, watch::Receiver<Option<Looked>>>>,
}

/// What a search for a server found.
#[derive(Debug, Clone, PartialEq, Eq)]
enum Looked {
    At(LeadsTo),
    /// Nobody here knows the name, or not in time.
    Nowhere,
    /// Nobody looked in time, because too many other searches go on.
    NotYet,
    /// Orchard cannot read which networks this computer is in.
    Unclear,
}

impl Looked {
    fn now(server: &str) -> Self {
        match LeadsTo::of(server) {
            Ok(Some(found)) => Self::At(found),
            Ok(None) => Self::Nowhere,
            Err(_) => Self::Unclear,
        }
    }
}

impl Searches {
    /// Where a server of this plugin's room is now. Without a plugin it waits for no place: the
    /// owner's proxy is one for all, and of the servers that they confirmed as near there are never
    /// more than they said yes to. An address stands for itself.
    async fn find(&self, plugin: Option<&str>, server: &str, end: Instant) -> Looked {
        if super::fault::is_lost(server) {
            return Looked::Nowhere;
        }
        let name = server.to_owned();
        let search = move || {
            super::fault::hangs(&name);
            Looked::now(&name)
        };
        if server.parse::<SocketAddr>().is_ok() {
            return blocking(search).await.unwrap_or(Looked::Unclear);
        }
        self.run(plugin, server, end, search).await
    }

    /// A search keeps its place until it has really ended.
    async fn run(
        &self,
        plugin: Option<&str>,
        server: &str,
        end: Instant,
        search: impl FnOnce() -> Looked + Send + 'static,
    ) -> Looked {
        let running = lock(&self.running).get(server).cloned();
        // Without its other end it is over, and what it said is old.
        let running = running.filter(|one| one.has_changed().is_ok());
        let mut told = match running {
            Some(told) => told,
            None => {
                let places = match plugin {
                    None => None,
                    Some(id) => match timeout_at(end.into(), self.places(id)).await {
                        Ok(Ok(places)) => Some(places),
                        _ => return Looked::NotYet,
                    },
                };
                let (tell, told) = watch::channel(None);
                let mut running = lock(&self.running);
                running.retain(|_, one| one.has_changed().is_ok());
                running.insert(server.to_owned(), told.clone());
                drop(running);
                tokio::task::spawn_blocking(move || {
                    let _places = places;
                    tell.send_replace(Some(search()));
                });
                told
            }
        };
        let found = timeout_at(end.into(), told.wait_for(Option::is_some)).await;
        let found = found.ok().and_then(Result::ok);
        found.and_then(|one| one.clone()).unwrap_or(Looked::Nowhere)
    }

    async fn places(&self, id: &str) -> Result<[OwnedSemaphorePermit; 2], AcquireError> {
        let its = lock(&self.each)
            .entry(id.to_owned())
            .or_insert_with(|| Arc::new(Semaphore::new(FOR_ONE)))
            .clone();
        // Its own first, so whoever waits for that holds none of the others.
        let its = its.acquire_owned().await?;
        Ok([its, self.all.clone().acquire_owned().await?])
    }
}

/// What the owner agrees to.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub(super) struct Facts {
    program: String,
    args: Vec<String>,
    // The order of these two means nothing.
    readable: BTreeSet<String>,
    /// Each with where it is. `None` if Orchard asks the proxy for it, because only that knows.
    servers: BTreeMap<String, Option<Reach>>,
    /// On the way to those.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    proxy: Option<Proxy>,
    /// The tools whose sign-in lies in a place, by its path.
    sign_ins: BTreeMap<String, BTreeSet<String>>,
    /// It gets what a project pins. A yes from before that was possible does not say it.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pinned: bool,
}

/// Or in one sentence, why there is none.
pub(super) type Found = Result<Facts, String>;

pub(super) fn needs_one(account: &contract::Account) -> bool {
    account.calls.iter().any(|call| **call == *ROOM)
}

/// Why the owner could not read all of it as it is. Two rooms never look the same to them, so there
/// is nothing but printable ASCII: no list names every sign that looks like another one or like
/// nothing.
fn unclear(plan: &RoomPlan) -> Option<&'static str> {
    let is_long = |text: &str| text.chars().count() > SAID;
    let is_unclear =
        |text: &str| said(text) != text || !text.chars().all(|c| matches!(c, ' '..='~'));
    if is_long(&command(&plan.program, plan.args.iter().map(|arg| &**arg))) {
        return Some("Its command is too long to show you all of it.");
    }
    if plan.readable.iter().any(|path| is_long(path)) {
        return Some("One of its paths is too long to show you all of it.");
    }
    if plan.args.iter().any(|arg| is_unclear(arg)) {
        return Some(
            "One of its arguments has a line break, more spaces than one in a row, or a character \
             that is no plain English letter, digit or sign. Another one could look the same to \
             you.",
        );
    }
    let mut paths = [&plan.program].into_iter().chain(plan.readable.iter());
    paths.any(|path| is_unclear(path)).then_some(
        "One of its paths has more spaces than one in a row, or a character that is no plain \
         English letter, digit or sign, such as an umlaut. Another one could look the same to you.",
    )
}

/// As one line for a shell.
fn command<'a>(program: &'a str, args: impl Iterator<Item = &'a str>) -> String {
    let words = [program].into_iter().chain(args);
    let words = words.map(|word| super::attached::quoted(word.as_ref()));
    words.collect::<Vec<_>>().join(" ")
}

impl Facts {
    fn of(
        plan: &RoomPlan,
        (servers, proxy): (BTreeMap<String, Option<Reach>>, Option<Proxy>),
        known: &[(&'static str, PathBuf)],
    ) -> Self {
        let readable: BTreeSet<_> = plan.readable.iter().map(|one| one.to_string()).collect();
        let sign_ins = readable.iter().filter_map(|path| {
            let inside = known.iter().filter(|(_, file)| file.starts_with(path));
            let tools: BTreeSet<_> = inside.map(|(tool, _)| (*tool).to_owned()).collect();
            (!tools.is_empty()).then(|| (path.clone(), tools))
        });
        Self {
            program: plan.program.to_string(),
            args: plan.args.iter().map(|one| one.to_string()).collect(),
            sign_ins: sign_ins.collect(),
            readable,
            servers,
            proxy,
            pinned: plan.pinned.unwrap_or(false),
        }
    }

    pub fn takes_pinned(&self) -> bool {
        self.pinned
    }

    /// As the contract has it. `None` if a later Orchard no longer allows what is stored.
    pub fn plan(&self) -> Option<RoomPlan> {
        let servers: Vec<_> = self.servers.keys().collect();
        let plan = serde_json::json!({
            "program": self.program, "args": self.args, "readable": self.readable,
            "servers": servers, "pinned": self.pinned,
        });
        serde_json::from_value(plan).ok()
    }

    /// The way to each server. `None` if what is stored does not say it.
    pub fn routes(&self) -> Option<BTreeMap<String, Route>> {
        let servers = self.servers.iter().map(|(name, place)| {
            let route = match (*place, &self.proxy) {
                (None, proxy) => proxy.as_ref()?.route(),
                // With a proxy, nothing on the internet is reached without it.
                (Some(Reach::Outside), Some(_)) => return None,
                (Some(reach), _) => Route::Direct(reach),
            };
            Some((name.clone(), route))
        });
        servers.collect()
    }

    /// What is different from the room that the owner confirmed.
    pub fn changed(&self, before: &Self) -> Vec<String> {
        let names = |facts: &Self| facts.servers.keys().cloned().collect::<BTreeSet<_>>();
        let by = |facts: &Self| facts.proxy.as_ref().map(|proxy| proxy.server.clone());
        // One that is gone takes nothing from what they confirmed.
        let mut sign_ins = self.sign_ins.iter();
        let more_sign_ins = sign_ins.any(|(path, tools)| {
            let was = before.sign_ins.get(path);
            was.is_none_or(|was| !tools.is_subset(was))
        });
        let all = [
            (
                "what runs in its room",
                (&self.program, &self.args) != (&before.program, &before.args),
            ),
            ("what its room can read", self.readable != before.readable),
            ("which of your sign-ins are in its room", more_sign_ins),
            (
                "whether the programs that a project pins are in its room",
                self.pinned != before.pinned,
            ),
            (
                "which servers its room reaches",
                names(self) != names(before),
            ),
            (
                "the proxy on the way to its servers",
                by(self) != by(before),
            ),
        ];
        let all = all.into_iter().filter(|(_, is_other)| *is_other);
        let moved = self.servers.iter().filter_map(|(name, now)| {
            let was = before.servers.get(name)?;
            let name = said(name);
            match (was, now) {
                (was, now) if was == now => None,
                (Some(_), Some(_)) => Some(format!("where {name} is")),
                // Otherwise the proxy itself is what changed.
                _ => (by(self) == by(before))
                    .then(|| format!("whether {name} is reached through your proxy")),
            }
        });
        let proxy = by(self).filter(|_| by(self) == by(before) && self.proxy != before.proxy);
        let proxy = proxy.map(|proxy| format!("where your proxy {proxy} is"));
        all.map(|(what, _)| what.into())
            .chain(moved)
            .chain(proxy)
            .collect()
    }

    pub fn show(&self) -> ClosedRoom {
        let args = self.args.iter().map(|arg| &**arg);
        ClosedRoom {
            command: said(&command(&self.program, args)),
            readable: (self.readable.iter())
                .map(|path| RoomPath {
                    path: said(path),
                    sign_in: self.sign_ins.get(path).map(sign_in),
                })
                .collect(),
            pinned: self.pinned.then(|| PINNED.into()),
            servers: (self.servers.iter())
                .map(|(name, reach)| RoomServer {
                    name: said(name),
                    place: match (reach, &self.proxy) {
                        (Some(reach), None) => format!("This server is {}.", place(*reach)),
                        (Some(reach), Some(_)) => format!(
                            "This server is {}. Orchard connects to it directly, and not through \
                             your proxy.",
                            place(*reach)
                        ),
                        (None, Some(Proxy { server, .. })) => format!(
                            "Through your proxy {server}. The proxy decides where this name leads."
                        ),
                        (None, None) => "Orchard does not know where this server is.".into(),
                    },
                })
                .collect(),
            warnings: self.warnings(),
        }
    }

    /// Nobody can hold these back, so the owner has to know them.
    fn warnings(&self) -> Vec<String> {
        let places = (!self.readable.is_empty()).then(|| {
            "The agent can read everything in the places above. Orchard names the sign-ins that it \
             knows. If there is another one, the agent can read that too, also the part that \
             renews it. A program that listens in one of these folders can be reached too. \
             Orchard compares the paths, not what is in them."
                .to_owned()
        });
        let whoever = match self.servers.len() {
            0 => None,
            1 => Some("this server"),
            _ => Some("one of these servers"),
        };
        let signed_in: BTreeSet<_> = self.sign_ins.values().flatten().collect();
        let signed_in: String = (signed_in.iter())
            .map(|tool| format!(" your sign-in to {tool},"))
            .collect();
        let steers = whoever.map(|whoever| {
            format!(
                "Whoever runs {whoever} can steer the program in this room. They can start \
                 programs there and read what is in it: the project,{signed_in} everything else \
                 named above, and the run's access to its task. What the agent does can stay \
                 stored with them."
            )
        });
        let trust = whoever.map(|_| {
            "Say yes only if you trust them with that, and if you may use this account there."
                .to_owned()
        });
        let proxy = self.proxy.as_ref().map(|proxy| {
            let what = match proxy.place {
                Reach::ThisComputer => "program",
                _ => "computer",
            };
            let through = self.servers.iter().filter(|(_, place)| place.is_none());
            let through: Vec<_> = through.map(|(name, _)| said(name)).collect();
            format!(
                "Your proxy {} is a {what} {} that passes your connections on. Through it go the \
                 connections to {}. {}, and Orchard cannot check or prevent that. {CAN_READ}",
                proxy.server,
                place(proxy.place),
                through.join(", "),
                proxy.decides("such a name")
            )
        });
        [places, proxy, steers, trust]
            .into_iter()
            .flatten()
            .collect()
    }
}

fn place(reach: Reach) -> &'static str {
    match reach {
        Reach::Outside => "on the internet",
        Reach::OwnNetwork => "in your own network",
        Reach::ThisComputer => "on this computer",
    }
}

/// Beside the place that it is in.
fn sign_in(tools: &BTreeSet<String>) -> String {
    let tools: Vec<_> = tools.iter().map(|tool| &**tool).collect();
    match &tools[..] {
        [tool] => format!(
            "Your sign-in to {tool} is in here. The agent can read all of it, also the part that \
             renews it."
        ),
        tools => format!(
            "Your sign-ins to {} are in here. The agent can read all of them, also the parts that \
             renew them.",
            tools.join(" and ")
        ),
    }
}

/// The real files of the owner's sign-ins, where a tool looks for them now and where it usually
/// does. The variable that chooses another folder may be set for Orchard alone.
fn sign_ins(
    home: &Path,
    chosen: impl Fn(&str) -> Option<OsString>,
) -> Vec<(&'static str, PathBuf)> {
    let files = SIGN_INS.iter().flat_map(|(tool, variable, folder, file)| {
        let chosen = chosen(variable).filter(|folder| !folder.is_empty());
        let folders = [Some(home.join(folder)), chosen.map(PathBuf::from)];
        let files = folders.into_iter().flatten();
        files.map(move |folder| (*tool, folder.join(file)))
    });
    files
        .filter_map(|(tool, file)| Some((tool, fs::canonicalize(file).ok()?)))
        .collect()
}

/// `own` is the port of the Host.
fn allowed(server: &str, route: &Route, own: u16) -> Result<(), String> {
    let allowed = AgentRoom::allows_server(server, route, own);
    allowed.map_err(|why| sentence(&said(&why.to_string())))
}

/// Where the owner has to confirm this server, or why no room may reach it. `was` is where they did
/// before. `None` if Orchard asks the proxy for it. That is so for all that is not found in the own
/// network or on this computer, because behind a proxy often nobody else knows the names of the
/// internet.
fn way(
    server: &str,
    looked: Looked,
    was: Option<Reach>,
    proxy: Option<&(Proxy, LeadsTo)>,
    own: u16,
) -> Result<Option<Reach>, String> {
    let shown = said(server);
    let near = was.filter(|_| is_near(was));
    let found = match (looked, near) {
        (Looked::At(found), _) => Some(found),
        (Looked::Unclear, _) => return Err(not_found(&shown)),
        // That nobody finds it for a moment does not say where it is, so it needs no new yes.
        (Looked::Nowhere, Some(near)) => {
            return Err(format!(
                "Orchard cannot find {shown} now. You confirmed that it is {}, so Orchard does not \
                 look for it elsewhere. It tries again by itself. If it is gone from there for \
                 good, take back your yes to this account. Then Orchard looks for it anew.",
                place(near)
            ));
        }
        // Also behind a proxy: it may be near, and then it must not go there.
        (Looked::NotYet, _) => {
            return Err(format!(
                "Orchard could not look for {shown} yet, because it still waits for the answers to \
                 other searches. It tries again by itself."
            ));
        }
        (Looked::Nowhere, _) => None,
    };
    let reach = match &found {
        Some(found) => Some(
            found
                .reach
                .ok_or_else(|| format!("{shown} leads to an address that no room may reach."))?,
        ),
        None => None,
    };
    if let Some((by, place)) = proxy {
        if found.is_some_and(|found| found.meets(place)) {
            return Err(format!(
                "{shown} is your proxy itself, and no run may ask for that."
            ));
        }
        if reach.is_none_or(|reach| reach == Reach::Outside) {
            return allowed(server, &by.route(), own).map(|()| None);
        }
    }
    let reach = reach.ok_or_else(|| not_found(&shown))?;
    allowed(server, &Route::Direct(reach), own).map(|()| Some(reach))
}

fn is_near(was: Option<Reach>) -> bool {
    was.is_some_and(|was| was != Reach::Outside)
}

fn not_found(shown: &str) -> String {
    format!("Orchard cannot find out where {shown} is. Look whether this computer is online.")
}

impl Orchard {
    /// The rooms of these accounts, by the plugin's own IDs. `None` if Orchard closes.
    pub(super) async fn find_rooms(
        &self,
        id: &str,
        accounts: impl Iterator<Item = &contract::Account>,
    ) -> Option<HashMap<String, Found>> {
        let accounts: Vec<_> = accounts.filter(|one| needs_one(one)).collect();
        if accounts.is_empty() {
            return Some(HashMap::new());
        }
        if let Err(why) = self.try_a_room().await {
            let none = |one: &&contract::Account| (one.id.to_string(), Err(why.clone()));
            return Some(accounts.iter().map(none).collect());
        }
        let confirmed = self.confirmed();
        let end = Instant::now() + ALL;
        let turn = tokio::sync::Mutex::new(());
        let mut rooms = vec![];
        for account in accounts {
            // What they took back says nothing any more about where a server has to be.
            let is_it = |known: &&PluginAccount| {
                known.holds && known.plugin == id && known.theirs == *account.id
            };
            let known = confirmed.iter().find(is_it);
            let known = known.and_then(super::attached::confirmed_room);
            rooms.push(self.room_in_turn(id, account, known, end, &turn));
        }
        future::join_all(rooms).await.into_iter().collect()
    }

    /// The plugin is asked for one after the other. Meanwhile the servers of all of them are looked
    /// for, so none has to wait for the names of another one. `None` if Orchard closes.
    async fn room_in_turn(
        &self,
        id: &str,
        account: &contract::Account,
        confirmed: Option<Facts>,
        end: Instant,
        turn: &tokio::sync::Mutex<()>,
    ) -> Option<(String, Found)> {
        let plan = {
            let _turn = turn.lock().await;
            self.ask_for_room(id, account, end).await?
        };
        let found = match plan {
            Ok(plan) => self.look_at_room(id, plan, confirmed.as_ref(), end).await,
            Err(why) => Err(why),
        };
        Some((account.id.to_string(), found))
    }

    /// The room of this one account as it is now, and what builds it. `None` if Orchard closes.
    pub(super) async fn find_room(
        &self,
        id: &str,
        account: &contract::Account,
        confirmed: &Facts,
    ) -> Option<Result<(AgentRoom, Facts), String>> {
        let room = match self.try_a_room().await {
            Err(why) => return Some(Err(why)),
            Ok(room) => room,
        };
        let end = Instant::now() + ALL;
        let found = match self.ask_for_room(id, account, end).await? {
            Ok(plan) => self.look_at_room(id, plan, Some(confirmed), end).await,
            Err(why) => Err(why),
        };
        Some(found.map(|facts| (room, facts)))
    }

    /// No room of this plugin's agents may hold any of these.
    pub(super) fn closed_to(&self, id: &str) -> Vec<PathBuf> {
        let others = self.attached.iter().filter(|one| one.id != id);
        let others = others.map(|one| one.folder().to_owned());
        let missing = self.missing.iter().map(|one| PathBuf::from(&one.folder));
        let closed = [self.options.data.clone()].into_iter();
        closed.chain(others).chain(missing).collect()
    }

    /// Whether this computer can build one at all.
    async fn try_a_room(&self) -> Result<AgentRoom, String> {
        let mut tried = self.rooms.tried.lock().await;
        if let Some((at, last)) = &*tried
            && (last.is_ok() || at.elapsed() < UNFIT)
        {
            return last.clone();
        }
        let private = self.places.private();
        let helper = GuardCommand {
            program: self.options.program.clone(),
            args: vec!["room".into()],
        };
        let built = blocking(move || AgentRoom::try_out(&private, &helper)).await;
        let built = match built {
            Ok(built) => built.map_err(|why| sentence(&why.to_string())),
            Err(refusal) => Err(refusal.message),
        };
        *tried = Some((Instant::now(), built.clone()));
        built
    }

    /// What the plugin says belongs in it. `None` if Orchard closes.
    async fn ask_for_room(
        &self,
        id: &str,
        account: &contract::Account,
        end: Instant,
    ) -> Option<Result<RoomPlan, String>> {
        let left = end.saturating_duration_since(Instant::now());
        if left.is_zero() {
            let why = "took too long over the closed rooms of its other accounts.";
            return Some(Err(format!("The plugin {id} {why}")));
        }
        let plugin = self.plugins.get(id)?;
        let ask = RoomFor {
            account: account.id.clone(),
        };
        let room = move |limit: &Limit| plugin.room(&ask, limit);
        let why = match self.call(ASK.min(left), room).await.ok()? {
            Ok(Planned::Room(plan)) => return Some(Ok(*plan)),
            Ok(Planned::Refused { why }) => its_words(&why),
            Err(fault) => fault_in_words(&fault),
        };
        Some(Err(format!(
            "The plugin {id} did not say what belongs in the closed room of its agent. {why}"
        )))
    }

    async fn look_at_room(
        &self,
        id: &str,
        plan: RoomPlan,
        confirmed: Option<&Facts>,
        end: Instant,
    ) -> Found {
        let failed = |refusal: crate::types::Refusal| refusal.message;
        let own = self.outside.get().map(|outside| outside.port);
        let own = own.ok_or("Orchard is still starting.")?;
        let refused = |why: &str| {
            format!("Orchard refuses the closed room that the plugin {id} asks for. {why}")
        };
        if let Some(why) = unclear(&plan) {
            return Err(refused(why));
        }
        let closed = self.closed_to(id);
        let looked = blocking(move || {
            let closed: Vec<&Path> = closed.iter().map(|path| &**path).collect();
            let home = AgentRoom::allows(&plan, &closed, None)?;
            Ok::<_, orchard_runner::Error>((plan, home))
        });
        let looked = looked.await.map_err(failed)?;
        let (plan, home) = looked.map_err(|why| {
            let why = why.to_string();
            refused(&sentence(
                why.strip_prefix("Not into a room: ").unwrap_or(&why),
            ))
        })?;
        // All are asked at once, and one that nobody finds takes long.
        let end = end.min(Instant::now() + FIND);
        let searches = &self.rooms.searches;
        let proxy = async {
            let named = self.options.room_proxy.as_ref();
            let Some(server) = named.filter(|_| !plan.servers.is_empty()) else {
                return Ok(None);
            };
            let shown = format!("your proxy {server}");
            let Looked::At(found) = searches.find(None, server, end).await else {
                return Err(not_found(&shown));
            };
            let place = found.reach.ok_or_else(|| {
                format!("Nothing starts. {shown} leads to an address that Orchard never uses.")
            })?;
            let server = server.clone();
            Ok::<_, String>(Some((Proxy { server, place }, found)))
        };
        let was = |server: &str| *confirmed?.servers.get(server)?;
        let looked = plan.servers.iter().map(|server| {
            let by = Some(id).filter(|_| !is_near(was(server)));
            searches.find(by, server, end)
        });
        let (proxy, looked) = future::join(proxy, future::join_all(looked)).await;
        let proxy = proxy?;
        let servers = plan.servers.iter().zip(looked).map(|(server, looked)| {
            let way = way(server, looked, was(server), proxy.as_ref(), own)?;
            Ok((server.to_string(), way))
        });
        let servers = servers.collect::<Result<BTreeMap<_, _>, String>>()?;
        // If nothing goes through it, the owner has nothing to confirm about it.
        let is_used = servers.values().any(Option::is_none);
        let ways = (servers, proxy.filter(|_| is_used).map(|(proxy, _)| proxy));
        blocking(move || {
            let known = sign_ins(&home, |name| env::var_os(name));
            Facts::of(&plan, ways, &known)
        })
        .await
        .map_err(failed)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn facts(readable: &[&str], servers: &[(&str, Reach)]) -> Facts {
        Facts {
            program: "/opt/agent/host".into(),
            args: vec!["--in-a-room".into()],
            readable: readable.iter().map(|one| (*one).into()).collect(),
            servers: (servers.iter())
                .map(|(name, reach)| ((*name).into(), Some(*reach)))
                .collect(),
            proxy: None,
            sign_ins: BTreeMap::new(),
            pinned: false,
        }
    }

    fn plan(args: &[&str], readable: &str) -> RoomPlan {
        let plan = serde_json::json!({
            "program": "/opt/agent/host", "args": args, "readable": [readable], "servers": [],
        });
        serde_json::from_value(plan).unwrap()
    }

    #[test]
    fn two_rooms_never_look_the_same() {
        let of = |args: &[&str]| unclear(&plan(args, "/opt/agent"));
        for args in [
            &["-c", "a b"][..],
            &["-c", "echo ok # go on"],
            &["it's", "", "--as=~!\"$`\\"],
        ] {
            assert_eq!(of(args), None, "{args:?}");
        }
        for one in [
            "a  b",
            " a",
            "echo ok # go\non",
            "a\tb",
            "a\u{200b}b",
            "a\u{a0}b",
            "a\u{200d}b",
            "a\u{200c}b",
            "a\u{fe0f}b",
            "\u{430}",
            "\u{2800}",
            "--as=\u{fc}",
            "e\u{301}",
        ] {
            let why = of(&["-c", one]).unwrap();
            assert!(why.contains("One of its arguments"), "{one:?}: {why}");
        }
        for readable in [
            "/opt/a  b",
            "/opt/a\u{202e}b",
            "/opt/a\u{200d}b",
            "/opt/a\u{fe0f}b",
            "/opt/\u{430}",
            "/opt/\u{fc}ber",
        ] {
            let why = unclear(&plan(&[], readable)).unwrap();
            assert!(why.contains("One of its paths has more spaces"), "{why}");
        }
        // The end is what nobody would see.
        let long = "a".repeat(1200);
        let why = of(&[&long, "--unsafe"]).unwrap();
        assert!(why.contains("Its command is too long"), "{why}");
        let why = unclear(&plan(&[], &format!("/{long}"))).unwrap();
        assert!(why.contains("One of its paths is too long"), "{why}");
        // As much as fits is shown to its last character.
        let fits = "a".repeat(SAID - "/opt/agent/host ".len());
        let (plan, more) = (plan(&[&fits], "/opt/agent"), format!("{fits}a"));
        assert_eq!(unclear(&plan), None);
        let shown = Facts::of(&plan, (BTreeMap::new(), None), &[])
            .show()
            .command;
        assert_eq!(shown, format!("/opt/agent/host {fits}"));
        assert!(of(&[&more]).is_some());
    }

    #[test]
    fn each_sign_in_in_a_place_is_named_and_a_new_one_is_a_change() {
        let home = tempfile::tempdir().unwrap();
        let home = home.path().canonicalize().unwrap();
        let add = |folder: &str, file: &str| {
            fs::create_dir_all(home.join(folder)).unwrap();
            fs::write(home.join(folder).join(file), "").unwrap();
        };
        let place = home.to_str().unwrap();
        let look = || {
            // Codex keeps it elsewhere for Orchard, and in the usual place for the owner.
            let elsewhere = home.join("elsewhere");
            let known = sign_ins(&home, |name| {
                (name == "CODEX_HOME").then(|| elsewhere.clone().into())
            });
            Facts::of(&plan(&[], place), (BTreeMap::new(), None), &known)
        };
        let beside = |facts: &Facts| facts.show().readable.remove(0).sign_in;
        let none = look();
        assert_eq!(beside(&none), None);
        add(".codex", "auth.json");
        let codex = look();
        assert!(beside(&codex).unwrap().contains("Your sign-in to Codex is"));
        add("elsewhere", "auth.json");
        assert_eq!(look(), codex);
        add(".claude", ".credentials.json");
        let both = look();
        let named = beside(&both).unwrap();
        assert!(
            named.contains("Your sign-ins to Claude and Codex are in here."),
            "{named}"
        );
        let new = ["which of your sign-ins are in its room"];
        assert_eq!(codex.changed(&none), new);
        assert_eq!(both.changed(&codex), new);
        assert_eq!(codex.changed(&both), Vec::<String>::new());
        // Also in the folder that only Orchard was told.
        fs::remove_file(home.join(".codex/auth.json")).unwrap();
        assert_eq!(look(), both);
    }

    /// A search that goes on until its other end is gone, whoever still waits for it.
    fn hangs() -> (
        std::sync::mpsc::Sender<()>,
        impl FnOnce() -> Looked + Send + 'static,
    ) {
        let (goes, until) = std::sync::mpsc::channel::<()>();
        let search = move || {
            let _ = until.recv();
            Looked::Unclear
        };
        (goes, search)
    }

    fn soon() -> Instant {
        Instant::now() + Duration::from_millis(50)
    }

    #[tokio::test]
    async fn only_so_many_searches_go_on_and_no_plugin_takes_the_places_of_the_others() {
        let searches = Rooms::default().searches;
        let mut held = vec![];
        let mut hang = async |id: &str| {
            let each = (0..FOR_ONE).map(|n| {
                let (goes, search) = hangs();
                held.push(goes);
                let server = format!("{id}-{n}.example:443");
                let searches = &searches;
                async move { searches.run(Some(id), &server, soon(), search).await }
            });
            let found = future::join_all(each.collect::<Vec<_>>()).await;
            assert!(found.iter().all(|one| *one == Looked::Nowhere), "{found:?}");
        };
        let done = || Looked::Unclear;
        // As many as one room can have.
        hang("a").await;
        let more = searches.run(Some("a"), "a:1", soon(), done).await;
        assert_eq!(more, Looked::NotYet);
        assert_eq!(searches.run(Some("b"), "b:1", soon(), done).await, done());
        for id in ["b", "c", "d"] {
            hang(id).await;
        }
        // Now all are taken. That says nothing about the server. The owner's proxy and what they
        // confirmed as near need no place, and neither does an address.
        let found = searches.find(Some("e"), "agents.example.com:443", soon());
        assert_eq!(found.await, Looked::NotYet);
        assert_eq!(searches.run(None, "near:1", soon(), done).await, done());
        for (address, reach) in [
            ("192.0.2.7:443", Reach::Outside),
            ("[::1]:4000", Reach::ThisComputer),
        ] {
            let found = searches.find(Some("a"), address, soon()).await;
            match (cfg!(target_os = "linux"), found) {
                (true, Looked::At(found)) => assert_eq!(found.reach, Some(reach)),
                // No room can be built here, so nobody can say where an address is. It was tried.
                (false, found) => assert_eq!(found, Looked::Unclear),
                (true, found) => panic!("{address}: {found:?}"),
            }
        }
        held.clear();
        let later = Instant::now() + Duration::from_secs(20);
        assert_eq!(searches.run(Some("a"), "a:1", later, done).await, done());
    }

    #[tokio::test]
    async fn whoever_looks_for_the_same_server_waits_for_the_search_that_still_goes_on() {
        let searches = Rooms::default().searches;
        let (goes, search) = hangs();
        let never = || -> Looked { panic!("a second search") };
        let name = "agents.example.com:443";
        let silent = Looked::Nowhere;
        assert_eq!(searches.run(Some("a"), name, soon(), search).await, silent);
        // So one name that hangs takes one place, however often somebody asks.
        for id in [Some("a"), Some("b"), None] {
            for _ in 0..=FOR_ONE {
                assert_eq!(searches.run(id, name, soon(), never).await, silent);
            }
        }
        let later = Instant::now() + Duration::from_secs(20);
        let waits = searches.run(Some("a"), name, later, never);
        let ends = async { drop(goes) };
        let (found, ()) = future::join(waits, ends).await;
        assert_eq!(found, Looked::Unclear);
        // What it said does not count for the next one.
        let new = || Looked::NotYet;
        while searches.run(Some("a"), name, later, new).await != new() {
            assert!(Instant::now() < later);
        }
    }

    #[test]
    fn a_name_that_leads_elsewhere_by_now_is_another_room() {
        let (one, other) = ("agents.example.com:443", "models.example.com:443");
        let before = facts(
            &["/a", "/b"],
            &[(one, Reach::Outside), (other, Reach::Outside)],
        );
        let same = facts(
            &["/b", "/a"],
            &[(other, Reach::Outside), (one, Reach::Outside)],
        );
        assert_eq!(same.changed(&before), Vec::<String>::new());
        let moved = facts(
            &["/a", "/b"],
            &[(one, Reach::OwnNetwork), (other, Reach::Outside)],
        );
        assert_eq!(moved.changed(&before), [format!("where {one} is")]);
        // It is stored in words that a later Orchard reads as well.
        let stored = serde_json::to_string(&moved).unwrap();
        assert!(
            stored.contains(r#""agents.example.com:443":"own_network""#),
            "{stored}"
        );
        assert_eq!(serde_json::from_str::<Facts>(&stored).unwrap(), moved);
    }

    #[test]
    fn a_proxy_and_its_place_belong_to_the_room() {
        let one = "agents.example.com:443";
        let direct = facts(&[], &[(one, Reach::Outside)]);
        let by = |server: &str, place| Facts {
            servers: [(one.into(), None)].into(),
            proxy: Some(Proxy {
                server: server.into(),
                place,
            }),
            ..direct.clone()
        };
        let known = by("proxy.example:3128", Reach::OwnNetwork);
        let other = by("other.example:3128", Reach::Outside);
        let moved = by("proxy.example:3128", Reach::Outside);
        let its = ["the proxy on the way to its servers"];
        assert_eq!(known.changed(&known), Vec::<String>::new());
        assert_eq!(known.changed(&direct), its);
        assert_eq!(direct.changed(&known), its);
        assert_eq!(other.changed(&known), its);
        assert_eq!(
            moved.changed(&known),
            ["where your proxy proxy.example:3128 is"]
        );
        // Never the direct way, also if only a part of it is there.
        let route = Route::Proxy {
            server: "proxy.example:3128".into(),
            reach: Reach::OwnNetwork,
        };
        assert_eq!(known.routes(), Some([(one.into(), route)].into()));
        let torn = |change: &dyn Fn(&mut Facts)| {
            let mut facts = known.clone();
            change(&mut facts);
            facts.routes()
        };
        assert_eq!(torn(&|facts| facts.proxy = None), None);
        let at = |place| torn(&|facts| facts.servers = [(one.into(), Some(place))].into());
        assert_eq!(at(Reach::Outside), None);
        let near = Reach::OwnNetwork;
        assert_eq!(at(near), Some([(one.into(), Route::Direct(near))].into()));
        // On this computer it is a program, and it can lead back here.
        let warning = |facts: &Facts| facts.show().warnings.remove(0);
        let near = warning(&known);
        let here = warning(&by("localhost:3128", Reach::ThisComputer));
        assert!(
            near.contains("a computer in your own network that passes your connections on."),
            "{near}"
        );
        assert!(near.contains("inside your company, and"), "{near}");
        assert!(
            here.contains("a program on this computer that passes your connections on."),
            "{here}"
        );
        assert!(
            here.contains("inside your company or on this computer, and"),
            "{here}"
        );
        // One without a proxy is stored as before.
        let stored = |facts: &Facts| serde_json::to_string(facts).unwrap();
        assert!(!stored(&direct).contains("proxy"));
        let back: Facts = serde_json::from_str(&stored(&known)).unwrap();
        assert_eq!(back, known);
    }

    #[test]
    fn only_what_is_near_is_reached_without_the_proxy_and_the_proxy_itself_never() {
        let found = |reach, address: &str| LeadsTo {
            reach,
            addresses: vec![address.parse().unwrap()],
        };
        let near = Some(Reach::OwnNetwork);
        let proxy = Proxy {
            server: "proxy.example:3128".into(),
            place: Reach::OwnNetwork,
        };
        let by = (proxy, found(near, "10.1.1.1:3128"));
        let way = |server: &str, found: Option<LeadsTo>| {
            let looked = found.map_or(Looked::Nowhere, Looked::At);
            way(server, looked, None, Some(&by), 4777)
        };
        let far = Some(Reach::Outside);
        let name = "agents.example.com:443";
        assert_eq!(way(name, None), Ok(None));
        assert_eq!(way(name, Some(found(far, "192.0.2.7:443"))), Ok(None));
        assert_eq!(way(name, Some(found(near, "10.1.1.2:443"))), Ok(near));
        let here = Some(Reach::ThisComputer);
        assert_eq!(
            way("127.1:4000", Some(found(here, "127.0.0.1:4000"))),
            Ok(here)
        );
        for (server, found, why) in [
            // By its own name, and by any other one that leads there.
            ("proxy.example:3128", None, "is your proxy itself"),
            (
                "other.example:3128",
                Some(found(near, "10.1.1.1:3128")),
                "is your proxy itself",
            ),
            // Nobody found these, so they would go to the proxy.
            ("10.1.1.2:443", None, "is not on the internet"),
            ("0x0a010102:443", None, "in its usual form"),
            (
                "127.1:4777",
                Some(found(here, "127.0.0.1:4777")),
                "is Orchard itself",
            ),
            (
                name,
                Some(found(None, "169.254.169.254:443")),
                "that no room may reach",
            ),
        ] {
            let said = way(server, found).unwrap_err();
            assert!(said.starts_with(server) && said.contains(why), "{said}");
        }
        let none = super::way(name, Looked::Nowhere, None, None, 4777);
        assert_eq!(none, Err(not_found(name)));
        // Such a proxy could lead a program to this computer.
        let (own, other) = ("agents.example.com:4777", "agents.example.com:4778");
        assert_eq!(way(own, None), Ok(None));
        let place = Reach::ThisComputer;
        let proxy = Proxy {
            server: "localhost:3128".into(),
            place,
        };
        let by = (proxy, found(here, "127.0.0.1:3128"));
        let way = |server| super::way(server, Looked::Nowhere, None, Some(&by), 4777);
        assert_eq!(way(other), Ok(None));
        let said = way(own).unwrap_err();
        assert!(said.contains("your proxy is on this computer"), "{said}");
    }

    #[test]
    fn a_near_server_that_nobody_finds_for_a_moment_asks_for_no_new_yes() {
        let name = "agents.example.com:443";
        let near = Some(Reach::OwnNetwork);
        let found = |reach, address: &str| LeadsTo {
            reach,
            addresses: vec![address.parse().unwrap()],
        };
        let proxy = Proxy {
            server: "proxy.example:3128".into(),
            place: Reach::OwnNetwork,
        };
        let by = (proxy, found(near, "10.1.1.1:3128"));
        let ways = [None, Some(&by)];
        for proxy in ways {
            let way = |looked| way(name, looked, near, proxy, 4777);
            let said = way(Looked::Nowhere).unwrap_err();
            let words = "Orchard cannot find agents.example.com:443 now. You confirmed that it is \
                         in your own network,";
            assert!(said.starts_with(words), "{said}");
            assert!(
                said.contains("take back your yes to this account."),
                "{said}"
            );
            assert_eq!(way(Looked::Unclear), Err(not_found(name)));
            // Somewhere else is another room, and the owner is asked.
            let here = found(Some(Reach::ThisComputer), "127.0.0.1:443");
            let here = way(Looked::At(here));
            assert!(here.is_err() || here == Ok(Some(Reach::ThisComputer)));
        }
        let far = || Looked::At(found(Some(Reach::Outside), "192.0.2.7:443"));
        assert_eq!(way(name, far(), near, Some(&by), 4777), Ok(None));
        // Behind a proxy, one that was never confirmed as near can be known to nobody here.
        for was in [None, Some(Reach::Outside)] {
            let through = way(name, Looked::Nowhere, was, Some(&by), 4777);
            assert_eq!(through, Ok(None), "{was:?}");
        }
        // But if nobody looked, it can be near all the same, and the owner would confirm the wrong way.
        for was in [None, near, Some(Reach::Outside)] {
            for proxy in ways {
                let said = way(name, Looked::NotYet, was, proxy, 4777).unwrap_err();
                assert!(said.contains("could not look for"), "{said}");
                assert!(said.contains("It tries again by itself."), "{said}");
            }
        }
    }

    #[test]
    fn a_server_that_moved_is_found_by_its_real_name() {
        // The page shows this name in another way than it is stored.
        let name = "agents.example.com:443 \u{202e}";
        assert_ne!(said(name), name);
        let known = facts(&[], &[(name, Reach::Outside)]);
        let moved = facts(&[], &[(name, Reach::OwnNetwork)]);
        assert_eq!(moved.changed(&known), [format!("where {} is", said(name))]);
    }

    #[test]
    fn a_server_that_is_no_longer_near_is_another_room() {
        let (one, other) = ("agents.example.com:443", "models.example.com:443");
        let proxy = Proxy {
            server: "proxy.example:3128".into(),
            place: Reach::OwnNetwork,
        };
        let known = Facts {
            servers: [(one.into(), Some(Reach::OwnNetwork)), (other.into(), None)].into(),
            proxy: Some(proxy),
            ..facts(&[], &[])
        };
        // It was found somewhere on the internet.
        let mut now = known.clone();
        now.servers.insert(one.into(), None);
        let says = ["whether agents.example.com:443 is reached through your proxy"];
        assert_eq!(now.changed(&known), says);
        assert_eq!(known.changed(&now), says);
        let shown = known.show();
        let places: Vec<_> = shown.servers.iter().map(|one| &*one.place).collect();
        assert_eq!(
            places,
            [
                "This server is in your own network. Orchard connects to it directly, and not \
                 through your proxy.",
                "Through your proxy proxy.example:3128. The proxy decides where this name leads.",
            ]
        );
        let warning = "Your proxy proxy.example:3128 is a computer in your own network that passes \
                       your connections on. Through it go the connections to \
                       models.example.com:443. The proxy decides";
        assert!(
            shown.warnings[0].starts_with(warning),
            "{:?}",
            shown.warnings
        );
    }

    #[test]
    fn a_room_without_servers_or_places_warns_of_none() {
        let shown = |facts: Facts| facts.show().warnings;
        assert_eq!(shown(facts(&[], &[])), Vec::<String>::new());
        assert_eq!(shown(facts(&["/a"], &[])).len(), 1);
    }
}
