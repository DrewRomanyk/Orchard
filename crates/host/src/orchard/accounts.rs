//! The tools Orchard can run work with, and what the owner is told about each.

use std::{
    collections::{HashMap, HashSet},
    path::{Path, PathBuf},
    sync::{Arc, Mutex, PoisonError},
    time::{Duration, Instant},
};

use orchard_core::{AccountKind as Plan, Budget as Spending, RoutePolicy};
use orchard_runner::{Adapter, Antigravity, Claude, Codex, StandIn};
use orchard_store::{AccountView, Reach};

use super::show;
use crate::types::{Account, AccountKind, Starts, UsageLimit};

/// Tools change rarely, and asking one takes up to half a minute.
const FRESH: Duration = Duration::from_secs(60);

pub const STAND_IN: &str = "stand-in";

pub struct Tools {
    known: Vec<Tool>,
    /// Why a tool cannot be used. `None` if it can. A tool that is missing was not asked yet.
    answers: Mutex<HashMap<&'static str, Option<String>>>,
    asked: Mutex<Option<Instant>>,
}

struct Tool {
    id: &'static str,
    name: &'static str,
    kind: Plan,
    reach: &'static str,
    pays: &'static str,
    how: How,
}

enum How {
    Installed(Arc<dyn Adapter>),
    /// Nothing with this name is in these folders.
    Missing {
        program: String,
        path: String,
    },
    /// It is here, but would not be kept out of Orchard's own folder. This says what to do.
    Refused(String),
    Script {
        program: PathBuf,
        scripts: PathBuf,
    },
}

const CODEX: &str = "Its own copy of the project. Commands it runs have no network and cannot \
    read your home folder. Codex itself runs as you, with your sign-in, and sends what it reads \
    to OpenAI.";
const ANTIGRAVITY: &str = "Its own copy of the project. Commands it runs have no network and \
    cannot read your home folder, but they can use the shared temporary folder. Antigravity \
    itself runs as you, with your sign-in, and sends what it reads to Google. Orchard blocks its \
    web search, browser and helper agents.";
const CLAUDE: &str = "Its own copy of the project. By its documentation, commands it runs have \
    no network and cannot read your home folder, but Orchard has not tested that yet. Claude \
    Code itself runs as you, with your sign-in, and sends what it reads to Anthropic.";

impl Tools {
    /// Only the stand-in, so that nothing here costs anything or leaves this computer.
    pub fn of_demo(program: &Path, scripts: &Path) -> Self {
        Self::with(vec![Tool::stand_in(program, scripts)])
    }

    /// `path` is where to look for them, and `private` is Orchard's own folder. `stand_in` adds that
    /// one, with its program and scripts.
    pub fn new(path: &str, private: &Path, stand_in: Option<(&Path, &Path)>) -> Self {
        let temporary = in_temporary(private);
        // Asking a tool that is not on this path could start another copy of it.
        let installed = |program: &str, adapter: Arc<dyn Adapter>| {
            let mut folders = std::env::split_paths(path);
            match folders.any(|folder| folder.join(program).is_file()) {
                true if temporary => How::Refused(TEMPORARY.into()),
                true => How::Installed(adapter),
                false => How::Missing {
                    program: program.into(),
                    path: path.into(),
                },
            }
        };
        let mut known = vec![
            Tool {
                id: "codex",
                name: "Codex",
                kind: Plan::Codex,
                reach: CODEX,
                pays: "Your ChatGPT plan, within its limits.",
                how: installed("codex", Arc::new(Codex::installed(path))),
            },
            Tool {
                id: "antigravity",
                name: "Antigravity",
                kind: Plan::Antigravity,
                reach: ANTIGRAVITY,
                pays: "Your Google plan, within its limits. Extra credits stay off.",
                how: installed("agy", Arc::new(Antigravity::installed(path))),
            },
            Tool {
                id: "claude",
                name: "Claude Code",
                kind: Plan::Claude,
                reach: CLAUDE,
                pays: "Your Claude plan, within its limits. It never starts by itself.",
                how: installed("claude", Arc::new(Claude::installed(path))),
            },
        ];
        known.extend(stand_in.map(|(program, scripts)| Tool::stand_in(program, scripts)));
        Self::with(known)
    }

    fn with(known: Vec<Tool>) -> Self {
        Self {
            known,
            answers: Mutex::default(),
            asked: Mutex::default(),
        }
    }

    /// Every tool to register: ID, name, plan and whether it may start by itself at first.
    pub fn all(&self) -> impl Iterator<Item = (&str, &str, Plan, bool)> {
        let known = self.known.iter();
        // Decision 003: a Claude plan never starts by itself, and the others do by default once
        // the owner sets a budget.
        known.map(|tool| (tool.id, tool.name, tool.kind, tool.kind != Plan::Claude))
    }

    /// Asks every tool about itself, unless that was done a moment ago. Makes no model call.
    /// Returns whether an answer changed. Blocks.
    pub fn ask(&self) -> bool {
        {
            let mut asked = self.asked.lock().unwrap_or_else(PoisonError::into_inner);
            if asked.is_some_and(|at| at.elapsed() < FRESH) {
                return false;
            }
            *asked = Some(Instant::now());
        }
        let answers: Vec<_> = std::thread::scope(|scope| {
            let asking: Vec<_> = (self.known.iter())
                .map(|tool| scope.spawn(|| (tool.id, tool.why_not())))
                .collect();
            let answers = asking.into_iter().filter_map(|asking| asking.join().ok());
            answers.collect()
        });
        let mut known = self.answers.lock().unwrap_or_else(PoisonError::into_inner);
        let mut news = false;
        for (id, answer) in answers {
            news |= known.get(id) != Some(&answer);
            known.insert(id, answer);
        }
        news
    }

    /// Why this account cannot be used now, in plain words.
    pub fn why_not(&self, id: &str) -> Option<String> {
        let Some(tool) = self.find(id) else {
            return Some("This Orchard was started without it.".into());
        };
        // It is part of this program, so there is nothing to ask.
        if matches!(tool.how, How::Script { .. }) {
            return None;
        }
        let answers = self.answers.lock().unwrap_or_else(PoisonError::into_inner);
        match answers.get(id) {
            Some(answer) => answer.clone(),
            None => Some("Orchard is still asking this tool whether it is ready.".into()),
        }
    }

    fn find(&self, id: &str) -> Option<&Tool> {
        self.known.iter().find(|tool| tool.id == id)
    }

    /// `task`, `phase` and what the owner answered last there choose the stand-in's script.
    pub fn adapter(
        &self,
        id: &str,
        task: &str,
        phase: &str,
        answer: Option<&str>,
    ) -> Option<Arc<dyn Adapter>> {
        match &self.find(id)?.how {
            How::Installed(adapter) => Some(adapter.clone()),
            How::Missing { .. } | How::Refused(_) => None,
            How::Script { program, scripts } => {
                let (task, phase) = (show::slug(task, 60), show::slug(phase, 60));
                let answered = answer.map(|answer| show::slug(answer, 60));
                let answered = answered.map(|answer| format!("{task}.{phase}.{answer}.txt"));
                let names = [format!("{task}.{phase}.txt"), format!("{phase}.txt")];
                let script = answered
                    .iter()
                    .chain(&names)
                    .map(|name| scripts.join(name))
                    .find(|script| script.is_file())
                    .unwrap_or_else(|| scripts.join("default.txt"));
                Some(Arc::new(StandIn {
                    program: program.clone(),
                    args: vec!["stand-in".into()],
                    script,
                }))
            }
        }
    }

    /// What the Host itself allows. The store adds what the owner decided, and the stricter of
    /// the two holds.
    pub fn policy(&self, account: &AccountView) -> RoutePolicy {
        RoutePolicy {
            route: account.kind.route(),
            source_allowed: true,
            provider_allowed: self.why_not(&account.id).is_none(),
            data_allowed: true,
            grant_active: true,
            budget: Spending::NoLimit,
            balanced: true,
        }
    }

    /// Every real tool runs as the owner, so it has to count as able to use the owner's logins.
    pub fn reach(&self, account: &AccountView) -> Reach {
        match account.kind {
            Plan::StandIn => Reach::HostOnly,
            Plan::Codex | Plan::Antigravity | Plan::Claude => Reach::OwnLogins,
        }
    }

    pub fn show(&self, account: &AccountView) -> Account {
        let broken = self.why_not(&account.id);
        // Waiting does not help against anything else.
        let limit = account.limit.as_ref().filter(|_| broken.is_none());
        let why = broken.or_else(|| limit.map(|limit| limit.said.clone()));
        let tool = self.find(&account.id);
        let kind = show::plan(account.kind);
        Account {
            id: account.id.clone(),
            name: account.name.clone(),
            kind,
            available: why.is_none(),
            reach: tool.map_or("", |tool| tool.reach).into(),
            pays: tool.map_or("", |tool| tool.pays).into(),
            budget: show::budget(account.budget),
            starts: if account.balanced && kind != AccountKind::Claude {
                Starts::Balanced
            } else {
                Starts::Ask
            },
            why,
            limit: limit.map(|limit| UsageLimit {
                until: limit.until.clone(),
                guessed: limit.guessed,
            }),
        }
    }
}

impl Tool {
    fn stand_in(program: &Path, scripts: &Path) -> Self {
        Self {
            id: STAND_IN,
            name: "Stand-in",
            kind: Plan::StandIn,
            reach: "Its own copy of the project. It follows a script and asks no model.",
            pays: "Nobody. It costs nothing.",
            how: How::Script {
                program: program.into(),
                scripts: scripts.into(),
            },
        }
    }

    fn why_not(&self) -> Option<String> {
        match &self.how {
            How::Installed(adapter) => adapter.available().why_not,
            How::Missing { program, path } => Some(not_found(self.name, program, path)),
            How::Refused(why) => Some(why.clone()),
            How::Script { .. } => None,
        }
    }
}

const TEMPORARY: &str = "Orchard keeps its data in a temporary folder, and workers may write to \
    those. A worker that could write into Orchard's own folder could sign in as you. Start Orchard \
    without --data, or with a folder somewhere else.";

/// Some tools leave these folders open to the commands of their workers.
fn in_temporary(place: &Path) -> bool {
    let place = place.canonicalize().unwrap_or_else(|_| place.into());
    let own = std::env::temp_dir();
    let all = [Path::new("/tmp"), Path::new("/var/tmp"), &own];
    let mut all = all.iter().filter_map(|folder| folder.canonicalize().ok());
    all.any(|folder| place.starts_with(folder))
}

/// Orchard's `PATH` can be shorter than the one in a terminal, so this names every folder.
fn not_found(name: &str, program: &str, path: &str) -> String {
    let mut folders: Vec<_> = std::env::split_paths(path)
        .map(|folder| folder.display().to_string())
        .filter(|folder| !folder.is_empty())
        .collect();
    let mut seen = HashSet::new();
    folders.retain(|folder| seen.insert(folder.clone()));
    let looked = match folders.is_empty() {
        true => "nowhere, because its PATH is empty".into(),
        false => format!("in {}", folders.join(", ")),
    };
    format!(
        "{name} was not found. Orchard looked for `{program}` {looked}. Install it, or put its \
         folder on the PATH that Orchard starts with. Then start Orchard again."
    )
}

#[cfg(test)]
mod tests {
    use orchard_store::AtLimit;

    use super::*;

    #[test]
    fn the_stand_in_exists_only_when_asked_for() {
        let ids = |tools: &Tools| tools.all().map(|t| t.0.to_owned()).collect::<Vec<_>>();
        let plain = Tools::new("/nowhere", Path::new("/nowhere"), None);
        assert_eq!(ids(&plain), ["codex", "antigravity", "claude"]);
        assert!(plain.why_not(STAND_IN).is_some());
        let demo = Tools::new(
            "/nowhere",
            Path::new("/nowhere"),
            Some((Path::new("/orchard"), Path::new("/s"))),
        );
        assert_eq!(demo.why_not(STAND_IN), None);
        let demo = Tools::of_demo(Path::new("/orchard"), Path::new("/s"));
        assert_eq!(ids(&demo), [STAND_IN]);
    }

    #[test]
    fn only_a_claude_plan_is_never_balanced() {
        let tools = Tools::new("/nowhere", Path::new("/nowhere"), None);
        let balanced = tools.all().filter(|tool| tool.3).map(|tool| tool.0);
        assert_eq!(balanced.collect::<Vec<_>>(), ["codex", "antigravity"]);
    }

    #[test]
    fn an_account_at_its_limit_is_not_available_and_says_until_when() {
        let said = "Usage limit reached.";
        let shown = |tools: &Tools, id: &str| {
            tools.show(&AccountView {
                id: id.into(),
                name: id.into(),
                kind: Plan::StandIn,
                budget: Spending::NoLimit,
                balanced: false,
                limit: Some(AtLimit {
                    said: said.into(),
                    until: "2026-12-27T09:30:00Z".into(),
                    guessed: true,
                }),
            })
        };
        let limited = shown(
            &Tools::of_demo(Path::new("/orchard"), Path::new("/s")),
            STAND_IN,
        );
        assert!(!limited.available);
        assert_eq!(limited.why.unwrap(), said);
        let limit = limited.limit.unwrap();
        assert_eq!(
            (&*limit.until, limit.guessed),
            ("2026-12-27T09:30:00Z", true)
        );
        // Trying anyway cannot help against this, so nothing offers it.
        let tools = Tools::new("/nowhere", Path::new("/nowhere"), None);
        assert!(tools.ask());
        let missing = shown(&tools, "codex");
        assert!(missing.why.unwrap().contains("was not found"));
        assert_eq!(missing.limit, None);
    }

    #[test]
    fn a_tool_that_is_missing_says_so_once_it_was_asked() {
        let tools = Tools::new("/nowhere", Path::new("/nowhere"), None);
        assert!(tools.why_not("codex").unwrap().contains("still asking"));
        assert!(tools.ask());
        assert!(!tools.ask(), "a moment ago");
        let why = tools.why_not("codex").unwrap();
        assert!(why.contains("looked for `codex` in /nowhere. "), "{why}");
        let why = not_found("Codex", "codex", "/a:/b::/a");
        assert!(why.contains("in /a, /b. "), "{why}");
        assert!(not_found("Codex", "codex", "").contains("PATH is empty"));
    }

    #[test]
    fn no_real_tool_starts_while_orchards_own_folder_is_in_a_temporary_one() {
        let open = tempfile::tempdir().unwrap();
        // A name is enough: such a tool is not even asked.
        std::fs::write(open.path().join("agy"), "").unwrap();
        let path = open.path().to_str().unwrap();
        let script = Some((Path::new("/orchard"), Path::new("/scripts")));
        let private = open.path().join("orchard/private");
        std::fs::create_dir_all(&private).unwrap();
        let tools = Tools::new(path, &private, script);
        tools.ask();
        let why = tools.why_not("antigravity").unwrap();
        assert!(why.contains("without --data"), "{why}");
        assert!(tools.adapter("antigravity", "t", "p", None).is_none());
        assert_eq!(tools.why_not(STAND_IN), None, "it only follows a script");
        let tools = Tools::new(path, Path::new("/home/me/orchard/private"), script);
        assert!(tools.adapter("antigravity", "t", "p", None).is_some());
    }
}
