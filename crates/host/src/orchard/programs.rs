//! What the commands of workers and checks find on this computer, and what of it really runs
//! inside a worker's sandbox.

use std::{
    collections::{BTreeMap, HashMap},
    env,
    path::{Path, PathBuf},
    sync::{Arc, Mutex, OnceLock},
};

use orchard_runner::{
    Absent, Adapter, Assignment, Commit, Outcome, Pinned, Toolbox, Tried, Where, WhyAbsent,
    before_mise, mise_ignores, try_programs,
};
use orchard_store::{ProjectView, Standing, Worker};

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
    missing: Vec<Absent>,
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

    /// The brief of a run through a plugin. Its commands run in the shell of that product, which
    /// knows nothing of what the project pins. So the worker puts it before each command itself.
    pub(super) fn tell_outside(&self, worker: &Worker, product: &str, tools: &Toolbox) {
        let usual = self.here.get().map(|here| (&*here.path, &*here.env));
        let first = usual.and_then(|usual| pinned(tools, usual));
        let commands = Commands {
            tried_in: format!(
                "Nothing was tried. Your commands run in {product} and not in Orchard's sandbox, \
                 so what your skills say about the limits of that sandbox need not hold for you."
            ),
            run: vec![],
            do_not_run: absent(&tools.missing),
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
    /// What the project pins, for a closed room, from the commit of the owner that the task began
    /// from.
    pub(super) async fn pinned(
        &self,
        worker: &Worker,
        standing: &Standing,
        assignment: &Assignment,
    ) -> Reply<Pinned> {
        let owners = self
            .store
            .owners_commit(&worker.space, &worker.phase)
            .await?;
        let copy = self.copy_for(standing).await?;
        let (now, strange) = (Commit::parse(&standing.files), standing.before.is_some());
        let own = (assignment.folder.clone(), assignment.scratch.clone());
        let path = self.options.path.clone();
        runner(move || {
            let owners = owners.and_then(|commit| Commit::parse(&commit).ok());
            let commits = (&copy, owners.as_ref(), &now?);
            Ok(Pinned::of(
                (&path, &home()),
                commits,
                (&own.0, &own.1),
                strange,
            ))
        })
        .await
    }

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

/// So many of one list are named. The project chooses how long it is.
const NAMED: usize = 20;

fn in_a_room(pinned: &Pinned, takes: bool) -> Commands {
    let is_there = takes && !pinned.there.is_empty();
    let mut said = vec!["Nothing was tried. Your commands run in a closed room.".to_owned()];
    said.push(match is_there {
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
    }.into());
    if is_there && pinned.has_mise {
        let mise = "`mise exec` works too. It starts what is in your PATH, also if the project \
                    names another version by now.";
        said.push(mise.into());
    }
    if pinned.unknown {
        let unknown = "Orchard could not read the owner's commit that this task began from, so \
                       nothing that the project pins is there.";
        said.push(unknown.into());
    }
    if !pinned.below.is_empty() {
        let below = list(&pinned.below, "folder");
        said.push(format!(
            "Only the pins of the project's top folder count. These have files for pins of their \
             own, which Orchard did not look at: {}.",
            below.join(", ")
        ));
    }
    let last = "So a program that this project needs can be missing. Say so in your result, and do \
                not try to install it.";
    said.push(last.into());
    let mut do_not_run = absent(&pinned.absent);
    if !takes {
        let why = "the project pins it, but the plugin of this account does not take it along";
        do_not_run.extend(
            list(&pinned.there, "pin")
                .iter()
                .map(|one| format!("{one}: {why}")),
        );
    }
    Commands {
        tried_in: said.join(" "),
        run: match is_there {
            true => list(&pinned.there, "version"),
            false => vec![],
        },
        do_not_run,
        first: None,
    }
}

/// The names, and how many `what` are left.
fn list(names: &[Option<String>], what: &str) -> Vec<String> {
    let mut said: Vec<_> = names.iter().flatten().take(NAMED).cloned().collect();
    let more = names.len() - said.len();
    let s = if more == 1 { "" } else { "s" };
    let other = if said.is_empty() { "" } else { "other " };
    said.extend((more > 0).then(|| format!("{more} {other}{what}{s}")));
    said
}

fn absent(all: &[Absent]) -> Vec<String> {
    let mut by_reason = BTreeMap::<_, Vec<_>>::new();
    for one in all {
        by_reason.entry(one.why).or_default().push(one.name.clone());
    }
    let lines = by_reason.iter().flat_map(|(why, names)| {
        let why = in_short(*why);
        list(names, "pin")
            .into_iter()
            .map(move |one| format!("{one}: {why}"))
    });
    lines.collect()
}

/// So that whoever reads it knows whether an installation would help.
fn in_short(why: WhyAbsent) -> &'static str {
    match why {
        WhyAbsent::NotInstalled => "the project pins it, but it is not installed here",
        WhyAbsent::Form => {
            "the project says it in a form that Orchard does not read. A weaker file does not count \
             in its place"
        }
        WhyAbsent::NotWhole => {
            "it is installed here, but one of its main programs is missing or cannot run"
        }
        WhyAbsent::LeadsOut => {
            "it is installed here, but not as one folder of its own, so Orchard cannot show just \
             this one in a room"
        }
        WhyAbsent::Conda => {
            "it is installed here, but a folder of Conda also holds other environments, so Orchard \
             keeps it closed"
        }
        WhyAbsent::BuildsRooms => {
            "it is installed here with a program named bwrap, which could run outside of your \
             sandbox, so Orchard keeps it closed"
        }
        WhyAbsent::TooMany => "the project pins more versions than a closed room can take",
        WhyAbsent::Changed => {
            "this task changed the pin. The change counts once the owner has taken it into the \
             project"
        }
        WhyAbsent::Part => "it is missing there or cannot run. The rest of that version works",
    }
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

fn in_words(place: Where, tried: &[Tried], missing: &[Absent]) -> Commands {
    let mut commands = Commands {
        tried_in: match place {
            Where::OwnSandbox => "The sandbox that your commands run in.",
            Where::CheckSandbox => {
                "The sandbox that this project's checks run in. Yours can differ a little."
            }
        }
        .into(),
        run: vec![],
        do_not_run: absent(missing),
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
        let missing = [one("uv 9", WhyAbsent::NotInstalled)];
        let commands = in_words(Where::OwnSandbox, &tried, &missing);
        assert_eq!(commands.run, ["node v22.1.0", "make"]);
        let not = [
            "uv 9: the project pins it, but it is not installed here",
            "cargo: not found",
            "npm: Operation not permitted",
        ];
        assert_eq!(commands.do_not_run, not);
    }

    fn one(name: &str, why: WhyAbsent) -> Absent {
        let name = Some(name.to_owned()).filter(|name| !name.is_empty());
        Absent { name, why }
    }

    #[test]
    fn the_brief_of_a_closed_room_says_what_is_there_and_why_the_rest_is_not() {
        let mut pinned = Pinned {
            there: vec![Some("node 22.23.4, pinned as 22".into()), None],
            absent: vec![
                one("lychee 1", WhyAbsent::LeadsOut),
                one("go 1.2", WhyAbsent::NotInstalled),
                one("", WhyAbsent::NotInstalled),
            ],
            has_mise: true,
            ..Pinned::default()
        };
        let not = [
            "go 1.2: the project pins it, but it is not installed here",
            "1 other pin: the project pins it, but it is not installed here",
            "lychee 1: it is installed here, but not as one folder of its own, so Orchard cannot \
             show just this one in a room",
        ];
        let brief = in_a_room(&pinned, true);
        assert_eq!(brief.run, ["node 22.23.4, pinned as 22", "1 other version"]);
        assert_eq!(brief.do_not_run, not);
        for said in ["in a closed room", "under run", "`mise exec` works"] {
            assert!(brief.tried_in.contains(said), "{}", brief.tried_in);
        }
        for unsaid in ["top folder", "began from"] {
            assert!(!brief.tried_in.contains(unsaid), "{}", brief.tried_in);
        }
        // A plugin from before that was possible.
        let brief = in_a_room(&pinned, false);
        assert_eq!(brief.run, [""; 0]);
        assert_eq!(brief.do_not_run[..3], not);
        let left_out = "node 22.23.4, pinned as 22: the project pins it, but the plugin of this \
                        account does not take it along";
        assert_eq!(brief.do_not_run[3], left_out);
        assert!(brief.do_not_run[4].starts_with("1 other pin: "));
        for brief in [brief, in_a_room(&Pinned::default(), true)] {
            assert!(!brief.tried_in.contains("under run"), "{}", brief.tried_in);
            assert!(!brief.tried_in.contains("mise"), "{}", brief.tried_in);
        }
        pinned.has_mise = false;
        let brief = in_a_room(&pinned, true);
        assert!(!brief.tried_in.contains("mise"), "{}", brief.tried_in);
        let elsewhere = Pinned {
            unknown: true,
            below: vec![Some("web".into()), None, None],
            ..Pinned::default()
        };
        let said = in_a_room(&elsewhere, true).tried_in;
        assert!(said.contains("could not read the owner's commit"), "{said}");
        assert!(
            said.contains("did not look at: web, 2 other folders."),
            "{said}"
        );
    }

    #[test]
    fn a_long_list_of_pins_stays_short_in_the_brief() {
        let many = |why| (0..300).map(move |n| one(&format!("tool{n} 1"), why));
        let pinned = Pinned {
            there: (0..90).map(|n| Some(format!("tool{n} 1"))).collect(),
            absent: many(WhyAbsent::TooMany)
                .chain(many(WhyAbsent::NotInstalled))
                .collect(),
            ..Pinned::default()
        };
        let brief = in_a_room(&pinned, true);
        assert_eq!(
            (brief.run.len(), brief.do_not_run.len()),
            (NAMED + 1, 2 * NAMED + 2)
        );
        assert_eq!(brief.run.last().unwrap(), "70 other versions");
        assert!(brief.do_not_run[NAMED].starts_with("280 other pins: the project pins it"));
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
