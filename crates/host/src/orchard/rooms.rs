//! The closed room that a plugin asks for around its agent, as the owner reads it and agrees to it.
//! It holds what `contracts/runner` lets a plugin name, and where each server is.

use std::{
    collections::{BTreeMap, BTreeSet},
    env, fs, io,
    path::{Path, PathBuf},
    time::{Duration, Instant},
};

use orchard_runner::{
    AgentRoom, GuardCommand, Reach,
    contract::{self, Limit, Planned, RoomFor, RoomPlan, Runner},
};
use serde::{Deserialize, Serialize};

use super::{
    Orchard, blocking,
    plugins::{fault_in_words, its_words, said},
    sentence,
};
use crate::types::{ClosedRoom, RoomPath, RoomServer};

/// The call of an account whose agent works in such a room.
pub(super) const ROOM: &str = "room";

/// For the start of a run. The owner can agree before.
pub(super) const NOT_YET: &str = "Orchard cannot start an agent in a closed room yet.";

/// What the owner reads where an agent of a plugin without a room has all their rights.
pub(super) const REACH: &str = "Orchard keeps the agent in a closed room. It can change its task's \
    own folders. It can read the places and reach the servers that you confirm with its account, \
    and Orchard's tools for its task. Nothing else of yours is in there.";

/// How long a plugin may take to say what belongs in the room.
const ASK: Duration = Duration::from_secs(10);
/// And the system, to say where all its servers are.
const FIND: Duration = Duration::from_secs(10);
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

/// The last try to build a room on this computer, or why that failed.
#[derive(Default)]
pub(super) struct Tried(tokio::sync::Mutex<Option<(Instant, Result<(), String>)>>);

/// What the owner agrees to.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub(super) struct Facts {
    program: String,
    args: Vec<String>,
    // The order of these two means nothing.
    readable: BTreeSet<String>,
    servers: BTreeMap<String, Reach>,
}

/// That, and what is known beside it now.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct Room {
    pub facts: Facts,
    /// Which sign-in lies in a place, by its path.
    sign_ins: BTreeMap<String, &'static str>,
}

/// Or in one sentence, why there is none.
pub(super) type Found = Result<Room, String>;

pub(super) fn needs_one(account: &contract::Account) -> bool {
    account.calls.iter().any(|call| **call == *ROOM)
}

impl Facts {
    fn of(plan: &RoomPlan, servers: BTreeMap<String, Reach>) -> Self {
        Self {
            program: plan.program.to_string(),
            args: plan.args.iter().map(|one| one.to_string()).collect(),
            readable: plan.readable.iter().map(|one| one.to_string()).collect(),
            servers,
        }
    }

    /// What is different from the room that the owner confirmed.
    pub fn changed(&self, before: &Self) -> Vec<String> {
        let names = |facts: &Self| facts.servers.keys().cloned().collect::<BTreeSet<_>>();
        let all = [
            (
                "what runs in its room",
                (&self.program, &self.args) != (&before.program, &before.args),
            ),
            ("what its room can read", self.readable != before.readable),
            (
                "which servers its room reaches",
                names(self) != names(before),
            ),
        ];
        let all = all.into_iter().filter(|(_, is_other)| *is_other);
        let moved = self.servers.iter().filter(|(name, reach)| {
            let was = before.servers.get(*name);
            was.is_some_and(|was| was != *reach)
        });
        all.map(|(what, _)| what.into())
            .chain(moved.map(|(name, _)| format!("where {} is", said(name))))
            .collect()
    }
}

impl Room {
    pub fn show(&self) -> ClosedRoom {
        let Facts {
            program,
            args,
            readable,
            servers,
        } = &self.facts;
        let command = [program].into_iter().chain(args);
        let command = command.map(|word| super::attached::quoted(word.as_ref()));
        ClosedRoom {
            command: said(&command.collect::<Vec<_>>().join(" ")),
            readable: (readable.iter())
                .map(|path| RoomPath {
                    path: said(path),
                    sign_in: self.sign_ins.get(path).map(|tool| {
                        format!(
                            "Your sign-in to {tool} is in here. The agent can read all of it, also \
                             the part that renews it."
                        )
                    }),
                })
                .collect(),
            servers: (servers.iter())
                .map(|(name, reach)| RoomServer {
                    name: said(name),
                    place: place(*reach).into(),
                })
                .collect(),
            warnings: self.warnings(),
        }
    }

    /// Nobody can hold these back, so the owner has to know them.
    fn warnings(&self) -> Vec<String> {
        let Facts {
            readable, servers, ..
        } = &self.facts;
        let places = (!readable.is_empty()).then(|| {
            "The agent can read everything in the places above. Orchard names the sign-ins that it \
             knows. If there is another one, the agent can read that too, also the part that \
             renews it."
                .to_owned()
        });
        let names: Vec<_> = servers.keys().map(|name| said(name)).collect();
        let whoever = names.join(" or ");
        let signed_in: BTreeSet<_> = self.sign_ins.values().copied().collect();
        let signed_in: String = (signed_in.iter())
            .map(|tool| format!(" your sign-in to {tool},"))
            .collect();
        let steers = (!names.is_empty()).then(|| {
            format!(
                "Whoever runs {whoever} can steer the program in this room. They can start \
                 programs there and read what is in it: the project,{signed_in} everything else \
                 named above, and the run's access to its task. What the agent does can stay \
                 stored with them."
            )
        });
        let trust = (!names.is_empty()).then(|| {
            "Say yes only if you trust them with that, and if you may use this account there."
                .to_owned()
        });
        [places, steers, trust].into_iter().flatten().collect()
    }
}

fn place(reach: Reach) -> &'static str {
    match reach {
        Reach::Outside => "This server is on the internet.",
        Reach::OwnNetwork => "This server is in your own network.",
        Reach::ThisComputer => "This server is on this computer.",
    }
}

/// Which of the owner's sign-ins are in one of these places, whatever leads there.
fn sign_ins(facts: &Facts, home: &Path) -> BTreeMap<String, &'static str> {
    let known: Vec<(&str, PathBuf)> = SIGN_INS
        .iter()
        .filter_map(|(tool, variable, folder, file)| {
            let chosen = env::var_os(variable).filter(|folder| !folder.is_empty());
            let folder = chosen.map_or_else(|| home.join(folder), PathBuf::from);
            Some((*tool, fs::canonicalize(folder.join(file)).ok()?))
        })
        .collect();
    let holds = |path: &String| {
        let mut known = known.iter();
        let found = known.find(|(_, file)| file.starts_with(path))?;
        Some((path.clone(), found.0))
    };
    facts.readable.iter().filter_map(holds).collect()
}

/// Where this server is, or why no room may reach it.
fn find(server: &str, own: u16) -> Result<Reach, String> {
    let reach = Reach::of(server).map_err(|_: io::Error| not_found(server))?;
    let reach = reach.ok_or_else(|| {
        format!(
            "{} leads to an address that no room may reach.",
            said(server)
        )
    })?;
    match AgentRoom::allows_server(server, reach, own) {
        Ok(()) => Ok(reach),
        Err(why) => Err(sentence(&said(&why.to_string()))),
    }
}

fn not_found(server: &str) -> String {
    format!(
        "Orchard cannot find out where {} is. Look whether this computer is online.",
        said(server)
    )
}

impl Orchard {
    /// The room of an account that needs one. `None` if Orchard closes.
    pub(super) async fn find_room(&self, id: &str, account: &contract::Account) -> Option<Found> {
        match self.try_a_room().await {
            Err(why) => Some(Err(why)),
            Ok(()) => self.ask_for_room(id, account).await,
        }
    }

    /// Whether this computer can build one at all.
    async fn try_a_room(&self) -> Result<(), String> {
        let mut tried = self.tried_room.0.lock().await;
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
            Ok(built) => built.map(drop).map_err(|why| sentence(&why.to_string())),
            Err(refusal) => Err(refusal.message),
        };
        *tried = Some((Instant::now(), built.clone()));
        built
    }

    async fn ask_for_room(&self, id: &str, account: &contract::Account) -> Option<Found> {
        let plugin = self.plugins.get(id)?;
        let ask = RoomFor {
            account: account.id.clone(),
        };
        let room = move |limit: &Limit| plugin.room(&ask, limit);
        let why = match self.call(ASK, room).await.ok()? {
            Ok(Planned::Room(plan)) => return Some(self.look_at_room(id, *plan).await),
            Ok(Planned::Refused { why }) => its_words(&why),
            Err(fault) => fault_in_words(&fault),
        };
        Some(Err(format!(
            "The plugin {id} did not say what belongs in the closed room of its agent. {why}"
        )))
    }

    async fn look_at_room(&self, id: &str, plan: RoomPlan) -> Found {
        let failed = |refusal: crate::types::Refusal| refusal.message;
        let own = self.outside.get().map(|outside| outside.port);
        let own = own.ok_or("Orchard is still starting.")?;
        let others = self.attached.iter().filter(|one| one.id != id);
        let others = others.map(|one| one.folder().to_owned());
        let missing = self.missing.iter().map(|one| PathBuf::from(&one.folder));
        let closed = [self.options.data.clone()].into_iter();
        let closed: Vec<PathBuf> = closed.chain(others).chain(missing).collect();
        let looked = blocking(move || {
            let closed: Vec<&Path> = closed.iter().map(|path| &**path).collect();
            let home = AgentRoom::allows(&plan, &closed, None)?;
            Ok::<_, orchard_runner::Error>((plan, home))
        });
        let looked = looked.await.map_err(failed)?;
        let (plan, home) = looked.map_err(|why| {
            let why = why.to_string();
            let why = sentence(why.strip_prefix("Not into a room: ").unwrap_or(&why));
            format!("Orchard refuses the closed room that the plugin {id} asks for. {why}")
        })?;
        // All are asked at once, and one that nobody finds takes long.
        let asked: Vec<_> = (plan.servers.iter())
            .map(|server| {
                let (server, name) = (server.to_string(), server.to_string());
                let found = tokio::task::spawn_blocking(move || find(&name, own));
                (server, found)
            })
            .collect();
        let end = tokio::time::Instant::now() + FIND;
        let mut servers = BTreeMap::new();
        for (server, found) in asked {
            let found = tokio::time::timeout_at(end, found).await;
            let found = found.unwrap_or_else(|_| Ok(Err(not_found(&server))));
            servers.insert(server, found.map_err(|why| why.to_string())??);
        }
        let facts = Facts::of(&plan, servers);
        blocking(move || {
            let sign_ins = sign_ins(&facts, &home);
            Room { facts, sign_ins }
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
                .map(|(name, reach)| ((*name).into(), *reach))
                .collect(),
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
    fn a_room_without_servers_or_places_warns_of_none() {
        let shown = |facts| {
            Room {
                facts,
                sign_ins: BTreeMap::new(),
            }
            .show()
            .warnings
        };
        assert_eq!(shown(facts(&[], &[])), Vec::<String>::new());
        assert_eq!(shown(facts(&["/a"], &[])).len(), 1);
    }
}
