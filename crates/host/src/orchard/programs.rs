//! What the commands of workers and checks find on this computer, and what of it really runs
//! inside a worker's sandbox.

use std::{
    collections::HashMap,
    env,
    path::{Path, PathBuf},
    sync::{Arc, Mutex, OnceLock},
};

use orchard_runner::{
    Adapter, Assignment, Outcome, Pinned, Toolbox, Tried, Where, before_mise, mise_ignores,
    try_programs,
};
use orchard_store::{ProjectView, Worker};

use super::{Orchard, Reply, blocking, lock, places::Places, runner, runs};
use crate::desk::Commands;

/// Tried for every project, besides the programs of its own checks.
const USUAL: [&str; 6] = ["node", "npm", "pnpm", "cargo", "git", "python3"];

/// Everything that can change the answer.
#[derive(Clone, PartialEq, Eq, Hash)]
struct Question {
    project: String,
    account: String,
    path: String,
    env: Vec<(String, String)>,
    names: Vec<String>,
    /// Pinned by the project and not installed.
    missing: Vec<String>,
}

#[derive(Default)]
pub struct Programs {
    here: OnceLock<Toolbox>,
    known: Mutex<HashMap<Question, Arc<Commands>>>,
    /// What each running worker's brief says.
    told: Mutex<HashMap<runs::Key, Commands>>,
}

impl Programs {
    /// For the commands of one project, whose files are in this folder. Blocks.
    pub fn of(&self, path: &str, places: &Places, project: &Path) -> Toolbox {
        let home = home();
        let here = (self.here).get_or_init(|| {
            Toolbox::new(path, &home).with_choice_for_npm(path, &home, &places.private())
        });
        here.for_project(project, &home)
    }

    /// For a worker in this folder, wherever its commands run. `strange` means that somebody else
    /// can have written what is in there. Blocks.
    pub fn of_worker(&self, path: &str, places: &Places, folder: &Path, strange: bool) -> Toolbox {
        let mut tools = self.of(path, places, folder);
        if strange {
            tools.env.extend(mise_ignores(folder));
        }
        tools
    }

    /// For a closed room, from what is in the folder now. `strange` is the same as above. Blocks.
    pub fn pinned(path: &str, folder: &Path, scratch: &Path, strange: bool) -> Pinned {
        Pinned::of(path, &home(), folder, scratch, strange)
    }

    /// The brief of a run through a plugin. Its commands run in the shell of that product, which
    /// knows nothing of what the project pins. So the worker puts it before each command itself.
    pub(super) fn tell_outside(&self, worker: &Worker, product: &str, tools: &Toolbox) {
        let usual = self.here.get().map(|here| (&*here.path, &*here.env));
        let first = usual.and_then(|usual| pinned(tools, usual));
        let missing = tools.missing.iter().map(|one| not_installed(one));
        let commands = Commands {
            tried_in: format!(
                "Nothing was tried. Your commands run in {product} and not in Orchard's sandbox, \
                 so what your skills say about the limits of that sandbox need not hold for you."
            ),
            run: vec![],
            do_not_run: missing.collect(),
            first,
        };
        lock(&self.told).insert(runs::key(worker), commands);
    }

    /// The brief of a run in a closed room. What the owner has beyond the system is not in there,
    /// apart from what the project pins, if its plugin `takes` that.
    pub(super) fn tell_in_room(&self, worker: &Worker, pinned: &Pinned, takes: bool) {
        lock(&self.told).insert(runs::key(worker), in_a_room(pinned, takes));
    }

    pub fn told(&self, worker: &Worker) -> Option<Commands> {
        lock(&self.told).get(&runs::key(worker)).cloned()
    }

    pub fn forget(&self, worker: &Worker) {
        lock(&self.told).remove(&runs::key(worker));
    }
}

fn home() -> PathBuf {
    env::home_dir().unwrap_or_default()
}

impl Orchard {
    /// Tries the usual programs and those of the project's checks in this worker's sandbox,
    /// unless that was done for this project and account, and puts the answer into its brief.
    /// `strange` means that somebody else can have written what is in its folder.
    pub(super) async fn try_programs(
        &self,
        worker: &Worker,
        account: &str,
        project: &ProjectView,
        adapter: Arc<dyn Adapter>,
        assignment: &Assignment,
        strange: bool,
    ) -> Reply<()> {
        let (orchard, folder) = (self.clone(), assignment.folder.clone());
        let scratch = assignment.scratch.clone();
        let tools = blocking(move || {
            let trust = before_mise(&folder, &scratch);
            (
                orchard
                    .programs
                    .of(&orchard.options.path, &orchard.places, &folder),
                trust,
            )
        });
        let (tools, trust) = tools.await?;
        let first = trust.map(|set| match strange {
            // They can name any command, or a script that is somebody else's now.
            true => {
                "This project has settings for mise, and somebody else can have changed what they \
                     start. So mise reads none of them for you. Leave it like that."
                    .into()
            }
            false => first(&set),
        });
        let question = Question {
            project: project.id.clone(),
            account: account.into(),
            path: assignment.path.clone(),
            env: assignment.env.clone(),
            names: names(project),
            missing: tools.missing,
        };
        let known = lock(&self.programs.known).get(&question).cloned();
        let commands = match known {
            Some(commands) => commands,
            None => {
                let (assignment, names) = (assignment.clone(), question.names.clone());
                let tried = runner(move || try_programs(&*adapter, &assignment, &names)).await?;
                let Some((place, tried)) = tried else {
                    let untried = Commands {
                        tried_in: "Nothing was tried, because this computer has no sandbox for it."
                            .into(),
                        run: vec![],
                        do_not_run: vec![],
                        first,
                    };
                    lock(&self.programs.told).insert(runs::key(worker), untried);
                    return Ok(());
                };
                let commands = Arc::new(in_words(place, &tried, &question.missing));
                // The owner may repair one that failed, so that is tried again.
                if !tried.iter().any(|t| matches!(t.outcome, Outcome::Fails(_))) {
                    lock(&self.programs.known).insert(question, commands.clone());
                }
                commands
            }
        };
        let mut commands = (*commands).clone();
        commands.first = first;
        lock(&self.programs.told).insert(runs::key(worker), commands);
        Ok(())
    }
}

/// A program inside the project is left out, because asking its version could run anything.
fn names(project: &ProjectView) -> Vec<String> {
    let own = project.checks.iter().filter_map(|c| c.command.first());
    let own = own.filter(|name| !name.contains('/') && !name.starts_with('-'));
    let mut names: Vec<String> = USUAL.map(Into::into).into();
    for name in own {
        if !names.contains(name) {
            names.push(name.clone());
        }
    }
    names
}

/// The worker sets them itself, for each command. Orchard could only give them to the whole tool,
/// and outside the sandbox nothing may run what a worker wrote into these settings.
fn first(set: &str) -> String {
    format!(
        "This project has settings for mise. mise does not trust your folder yet and asks a \
         question that nobody can answer. Put `{set}` before each command that starts \
         mise, also if a script starts it."
    )
}

fn in_a_room(pinned: &Pinned, takes: bool) -> Commands {
    let left_out = match takes {
        true => &[][..],
        false => &pinned.there,
    };
    let left_out = left_out.iter().map(|one| {
        format!("{one}: the project pins it, but the plugin of this account does not take it along")
    });
    let elsewhere = pinned.elsewhere.iter().map(|one| {
        format!("{one}: the project pins it, but Orchard cannot show just this one in a room")
    });
    let missing = pinned.missing.iter().map(|one| not_installed(one));
    let is_there = takes && !pinned.there.is_empty();
    let mise = match is_there && pinned.has_mise {
        true => {
            " `mise exec` works too. It starts what is in your PATH, also if the project names \
             another version by now."
        }
        false => "",
    };
    let there = match is_there {
        true => {
            "It has the programs of this computer's system, what the owner confirmed for this \
             account and the pinned versions under run, and no others. Those come first in your \
             PATH, and you can only read them. A pin that you change brings in nothing during this \
             run."
        }
        false => {
            "It has the programs of this computer's system and what the owner confirmed for this \
             account, and no others."
        }
    };
    Commands {
        tried_in: format!(
            "Nothing was tried. Your commands run in a closed room. {there}{mise} So a program that \
             this project needs can be missing. Say so in your result, and do not try to install it."
        ),
        run: (pinned.there.iter().filter(|_| is_there).cloned()).collect(),
        do_not_run: missing.chain(elsewhere).chain(left_out).collect(),
        first: None,
    }
}

fn not_installed(pinned: &str) -> String {
    format!("{pinned}: the project pins it, but it is not installed here")
}

/// What the tools of this project have before the usual path and beyond the usual variables, for a
/// shell. Also what Orchard has itself, because whoever starts it can have given it the same
/// programs, and the shell knows nothing of that.
fn pinned(tools: &Toolbox, (path, env): (&str, &[(String, String)])) -> Option<String> {
    let all: Vec<_> = env::split_paths(&tools.path).collect();
    let usual = env::split_paths(path).filter(|folder| folder.is_absolute());
    let own = &all[..all.len().saturating_sub(usual.count())];
    let own = env::join_paths(own).ok()?.into_string().ok()?;
    let mut sets: Vec<String> = (tools.env.iter().filter(|one| !env.contains(one)))
        .map(|(name, value)| format!("{name}={}", quoted(value)))
        .collect();
    if !own.is_empty() {
        sets.push(format!("PATH={}:\"$PATH\"", quoted(&own)));
    }
    (!sets.is_empty()).then(|| {
        format!(
            "Your shell can miss what Orchard sets for this project, or find other programs. Begin \
             each command line with `export {};`",
            sets.join(" ")
        )
    })
}

/// One word for a shell, whatever is in it.
fn quoted(text: &str) -> String {
    format!("'{}'", text.replace('\'', r"'\''"))
}

fn in_words(place: Where, tried: &[Tried], missing: &[String]) -> Commands {
    let mut commands = Commands {
        tried_in: match place {
            Where::OwnSandbox => "The sandbox that your commands run in.",
            Where::CheckSandbox => {
                "The sandbox that this project's checks run in. Yours can differ a little."
            }
        }
        .into(),
        run: vec![],
        do_not_run: missing.iter().map(|pinned| not_installed(pinned)).collect(),
        first: None,
    };
    for Tried { name, outcome } in tried {
        match outcome {
            Outcome::Runs(Some(version)) => commands.run.push(format!("{name} {version}")),
            Outcome::Runs(None) => commands.run.push(name.clone()),
            Outcome::Missing => commands.do_not_run.push(format!("{name}: not found")),
            Outcome::Fails(why) => commands.do_not_run.push(format!("{name}: {why}")),
        }
    }
    commands
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_brief_names_what_runs_and_what_does_not() {
        let tried = [
            ("node", Outcome::Runs(Some("v22.1.0".into()))),
            ("make", Outcome::Runs(None)),
            ("cargo", Outcome::Missing),
            ("npm", Outcome::Fails("Operation not permitted".into())),
        ];
        let tried = tried.map(|(name, outcome)| Tried {
            name: name.into(),
            outcome,
        });
        let commands = in_words(Where::OwnSandbox, &tried, &["uv 9".into()]);
        assert_eq!(commands.run, ["node v22.1.0", "make"]);
        let not = [
            "uv 9: the project pins it, but it is not installed here",
            "cargo: not found",
            "npm: Operation not permitted",
        ];
        assert_eq!(commands.do_not_run, not);
    }

    #[test]
    fn the_brief_of_a_closed_room_says_what_is_there_and_why_the_rest_is_not() {
        let one = |name: &str| vec![name.to_owned()];
        let mut pinned = Pinned {
            there: one("node 22.23.4, pinned as 22"),
            missing: one("go 1.2"),
            elsewhere: one("lychee 1"),
            has_mise: true,
            ..Pinned::default()
        };
        let not = [
            "go 1.2: the project pins it, but it is not installed here",
            "lychee 1: the project pins it, but Orchard cannot show just this one in a room",
        ];
        let brief = in_a_room(&pinned, true);
        assert_eq!(brief.run, pinned.there);
        assert_eq!(brief.do_not_run, not);
        for said in ["in a closed room", "under run", "`mise exec` works"] {
            assert!(brief.tried_in.contains(said), "{}", brief.tried_in);
        }
        // A plugin from before that was possible.
        let brief = in_a_room(&pinned, false);
        assert_eq!(brief.run, [""; 0]);
        assert_eq!(brief.do_not_run[..2], not);
        let left_out = "node 22.23.4, pinned as 22: the project pins it, but the plugin of this \
                        account does not take it along";
        assert_eq!(brief.do_not_run[2..], [left_out]);
        for brief in [brief, in_a_room(&Pinned::default(), true)] {
            assert!(!brief.tried_in.contains("under run"), "{}", brief.tried_in);
            assert!(!brief.tried_in.contains("mise"), "{}", brief.tried_in);
        }
        pinned.has_mise = false;
        let brief = in_a_room(&pinned, true);
        assert!(!brief.tried_in.contains("mise"), "{}", brief.tried_in);
    }

    #[test]
    fn a_shell_outside_gets_only_what_the_project_adds() {
        let usual = (
            "/usr/bin:/bin",
            &[("OPENSSL_CONF".into(), "/dev/null".into())][..],
        );
        let mut tools = Toolbox {
            path: "/usr/bin:/bin".into(),
            env: usual.1.to_vec(),
            readable: vec![],
            files: vec![],
            missing: vec![],
        };
        assert_eq!(pinned(&tools, usual), None);
        tools.path = "/it's/pnpm 12:/rust/bin:/usr/bin:/bin".into();
        tools.env.push(("RUSTUP_TOOLCHAIN".into(), "1.95.0".into()));
        let first = pinned(&tools, usual).unwrap();
        let set = first.split('`').nth(1).unwrap();
        let said = std::process::Command::new("/bin/sh")
            .args(["-c", &format!("{set} echo \"$RUSTUP_TOOLCHAIN $PATH\"")])
            .env("PATH", "/usr/bin")
            .output()
            .unwrap();
        let said = String::from_utf8(said.stdout).unwrap();
        assert_eq!(said, "1.95.0 /it's/pnpm 12:/rust/bin:/usr/bin\n");
        assert!(!first.contains("OPENSSL"));
        // Orchard was started with one of them itself, as `mise exec` does.
        let own = "/it's/pnpm 12:/usr/bin:/bin";
        tools.path = format!("/it's/pnpm 12:/rust/bin:{own}");
        assert_eq!(pinned(&tools, (own, usual.1)), Some(first));
    }
}
