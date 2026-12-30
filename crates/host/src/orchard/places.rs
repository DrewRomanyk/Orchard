//! Where Orchard keeps things, inside its data folder.
//!
//! `private` is closed to every worker and check. What they may use lies beside it, one folder
//! for each run, so nothing of an old run can be taken for a new one's.

use std::{
    ffi::OsStr,
    fs, io,
    path::{Component, Path, PathBuf},
};

use orchard_runner::{Attempt, Name, contract::StartMark, halves};
use orchard_store::Worker;

use crate::{
    secret,
    types::{Problem, Refusal},
};

#[derive(Clone, Debug)]
pub struct Places {
    root: PathBuf,
}

/// `p12-3`, for the third worker of phase `p12`.
pub fn run_name(worker: &Worker) -> String {
    format!("{}-{}", worker.phase, worker.generation)
}

pub fn name(text: &str) -> orchard_runner::Result<Name> {
    Name::new(text)
}

impl Places {
    /// `root` has to be a real path.
    pub fn open(root: &Path) -> io::Result<Self> {
        let places = Self { root: root.into() };
        crate::data::private_folder(&places.private())?;
        crate::data::private_folder(&places.plugin_notes())?;
        crate::data::private_folder(&places.private().join("plugins"))?;
        crate::data::private_folder(&places.readers())?;
        crate::data::private_folder(&places.evidence())?;
        Ok(places)
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    pub fn private(&self) -> PathBuf {
        self.root.join("private")
    }

    pub fn database(&self) -> PathBuf {
        self.private().join("orchard.db")
    }

    /// What an upgrade cannot bring back, as it was before, in a folder for each number of the data.
    pub fn before_upgrades(&self) -> PathBuf {
        self.private().join("before")
    }

    /// Orchard's own copy of a project.
    pub fn project(&self, project: &str) -> PathBuf {
        self.private()
            .join("projects")
            .join(format!("{project}.git"))
    }

    /// What a project's Lead wrote down.
    pub fn notes(&self, project: &str) -> PathBuf {
        self.private().join("notes").join(format!("{project}.git"))
    }

    /// Where the folders of all threads come from. It holds no files of a project.
    pub fn threads(&self) -> PathBuf {
        self.private().join("threads.git")
    }

    /// Orchard's own copy of a repository that threads read. `git` is where its branches really are.
    pub fn read_by_threads(&self, git: &str) -> PathBuf {
        self.read_copy(&secret::hash(git))
    }

    /// The same by the name that it has there.
    pub fn read_copy(&self, name: &str) -> PathBuf {
        self.private().join("folders").join(format!("{name}.git"))
    }

    pub fn runs(&self) -> PathBuf {
        self.private().join("runs")
    }

    /// There while an agent of this run can have got away from the call that started it, so that nobody
    /// has a note about it.
    pub fn start_mark(&self, worker: &Worker) -> PathBuf {
        self.mark_of(run_name(worker).as_ref()).file
    }

    /// `run` is a [`run_name`].
    pub fn mark_of(&self, run: &OsStr) -> StartMark {
        StartMark {
            file: self.runs().join(run).join("start"),
            folder: self.root.join("work").join(run),
        }
    }

    /// What a tool keeps of the conversation that began with this run, unless it keeps that beside the
    /// owner's own.
    pub fn conversation(&self, began: &Worker) -> PathBuf {
        self.private().join("conversations").join(run_name(began))
    }

    /// What tools wrote about runs that ended badly.
    pub fn tool_logs(&self) -> PathBuf {
        self.private().join("tool-logs")
    }

    /// What a plugin writes down about its run. A plugin can take a missing folder as the sign to
    /// remove what it made in its product, but only while the folder around it stays the same one.
    /// So that one is for these notes alone, and is never removed.
    pub fn plugin_notes(&self) -> PathBuf {
        self.private().join("plugin-notes")
    }

    /// What evidence shows, each file under the hash of its bytes.
    pub fn evidence(&self) -> PathBuf {
        self.private().join("evidence")
    }

    /// One file for each connected tool.
    pub fn readers(&self) -> PathBuf {
        self.private().join("readers")
    }

    /// The plugin's own folder for good, with its sign-in.
    pub fn plugin(&self, id: &str) -> PathBuf {
        self.private().join("plugins").join(id)
    }

    /// That this run waits for room on the disk, and nothing of it was made.
    pub fn waits(&self, worker: &Worker) -> PathBuf {
        self.private().join("waits").join(run_name(worker))
    }

    /// Whether every folder above this one is a real one in the data folder. If one of them was
    /// replaced by a link, what is there is not Orchard's to remove.
    pub fn is_inside(&self, path: &Path) -> bool {
        let Ok(inside) = path.strip_prefix(&self.root) else {
            return false;
        };
        let mut at = self.root.clone();
        let mut above = inside.parent().into_iter().flat_map(Path::components);
        above.all(|part| {
            at.push(part);
            match fs::symlink_metadata(&at) {
                Ok(found) => matches!(part, Component::Normal(_)) && found.is_dir(),
                Err(error) => error.kind() == io::ErrorKind::NotFound,
            }
        })
    }

    /// The same for something that is about to be removed.
    pub fn only_inside(&self, path: &Path) -> Result<(), Refusal> {
        if self.is_inside(path) {
            return Ok(());
        }
        let why = format!(
            "{} is behind a link, so Orchard removes nothing there. Put a real folder in the place \
             of the link.",
            path.display()
        );
        Err(Refusal::new(Problem::Blocked, why))
    }

    /// The worker's own folder.
    pub fn work(&self, worker: &Worker) -> PathBuf {
        self.root.join("work").join(run_name(worker))
    }

    pub fn scratch(&self, worker: &Worker) -> PathBuf {
        self.root.join("scratch").join(run_name(worker))
    }

    /// Where a Lead reads the project, and a thread its folder.
    pub fn readable(&self, worker: &Worker) -> PathBuf {
        self.root.join("readable").join(run_name(worker))
    }

    /// Folders with something that no save can hold, moved here as they were.
    pub fn kept(&self, worker: &Worker) -> PathBuf {
        self.root.join("kept").join(run_name(worker))
    }

    /// Every try of a check gets a folder of its own in here.
    pub fn checks(&self) -> PathBuf {
        self.root.join("checks")
    }

    /// Downloads the owner prepared for a project's checks, laid out like `~/.cache`.
    pub fn prepared(&self, project: &str) -> PathBuf {
        self.root.join("prepared").join(project)
    }

    /// All that is here of a project that was deleted, with the folders of its `runs`.
    pub fn of_project(&self, project: &str, runs: &[Worker]) -> Vec<PathBuf> {
        let own = [
            self.project(project),
            self.notes(project),
            self.prepared(project),
        ];
        let of_run = |worker: &Worker| {
            let name = run_name(worker);
            [
                self.work(worker),
                self.scratch(worker),
                self.readable(worker),
                self.kept(worker),
                self.runs().join(&name),
                self.plugin_notes().join(&name),
                self.tool_logs().join(format!("{name}.log")),
                self.tool_logs().join(format!("{name}.new")),
                self.waits(worker),
            ]
        };
        own.into_iter()
            .chain(runs.iter().flat_map(of_run))
            .collect()
    }

    /// What this folder holds. Nothing, if it is not Orchard's own any more.
    pub fn inside(&self, folder: &Path) -> Vec<PathBuf> {
        let is_ours = self.is_inside(&folder.join("any"));
        let entries = is_ours.then(|| fs::read_dir(folder)).into_iter().flatten();
        entries.flatten().flatten().map(|one| one.path()).collect()
    }

    /// Whatever a crash left half made or half removed where that can be, see
    /// [`orchard_runner::halves`]. Of a project's own copy and the Lead's notes only a deletion moves
    /// something away, and it finds that itself.
    pub fn halves(&self) -> Vec<orchard_runner::Leftover> {
        let runs = |name: &str| run_named(name).is_some_and(|(phase, _)| numbered(&phase, 'p'));
        let mut found = Vec::new();
        let mut take = |folder: PathBuf, ours: fn(&str) -> bool| {
            found.extend(halves(&folder).into_iter().filter(|half| ours(&half.of)));
        };
        for folder in self.of_runs() {
            take(folder, runs);
        }
        take(self.private().join("conversations"), runs);
        take(self.checks(), orchard_runner::is_a_try);
        take(self.root().join("prepared"), super::downloads::is_prepared);
        take(self.private().join("folders"), is_read_copy);
        take(self.private().join("projects"), is_trial);
        found
    }

    /// Copies for trials that a dead Host left, and what it had half made or half removed.
    pub fn unused(&self) -> Vec<PathBuf> {
        let projects = self.inside(&self.private().join("projects")).into_iter();
        let trials = projects.filter(|copy| is_trial(name_of(copy)));
        // Evidence has the hash of its bytes for a name.
        let evidence = self.inside(&self.evidence()).into_iter().filter(|file| {
            let hash = name_of(file).strip_suffix(".new").unwrap_or_default();
            hash.len() == 64 && hash.bytes().all(|one| one.is_ascii_hexdigit())
        });
        let halves = self.halves().into_iter().map(|half| half.place);
        trials.chain(evidence).chain(halves).collect()
    }

    /// The folders that hold one of each run.
    fn of_runs(&self) -> [PathBuf; 5] {
        let [work, scratch, readable] =
            ["work", "scratch", "readable"].map(|name| self.root.join(name));
        [work, scratch, readable, self.runs(), self.plugin_notes()]
    }

    /// Every run that left a folder of any kind, by the name of that folder. Only the store knows
    /// whether there ever was such a run.
    pub fn left_over(&self, space: &str) -> Vec<Worker> {
        let folders = self.of_runs();
        let found = folders.iter().flat_map(|folder| self.inside(folder));
        let mut found: Vec<_> = found.filter_map(|one| run_named(name_of(&one))).collect();
        found.sort_unstable();
        found.dedup();
        let workers = found.into_iter().map(|(phase, generation)| Worker {
            space: space.into(),
            phase,
            generation,
        });
        workers.collect()
    }

    /// What this run has in those folders.
    pub fn left_by(&self, worker: &Worker) -> Vec<PathBuf> {
        let name = run_name(worker);
        let all = self.of_runs().map(|folder| folder.join(&name));
        let mut all = Vec::from(all);
        all.retain(|one| fs::symlink_metadata(one).is_ok());
        all
    }

    /// What lies where Orchard clears up and has no name that Orchard gives, so the owner put it there.
    pub fn strangers(&self) -> Vec<PathBuf> {
        let runs = self.of_runs();
        let runs = runs.iter().flat_map(|folder| self.inside(folder));
        let runs = runs.filter(|one| run_named(name_of(one)).is_none());
        let tries = Attempt::left(&self.checks()).unwrap_or_default();
        let checks = self.inside(&self.checks()).into_iter();
        let checks = checks.filter(|one| tries.iter().all(|a_try| a_try.folder() != one));
        let projects = self.private().join("projects");
        let copies = self.inside(&projects).into_iter();
        let copies = copies.filter(|one| !is_copy(name_of(one)));
        // Those of a project's copy are for its deletion to remove, see [`Self::halves`].
        let of_copies = halves(&projects).into_iter();
        let of_copies = of_copies.filter(|half| is_copy(&half.of));
        let halves = self.halves().into_iter().chain(of_copies);
        let halves: Vec<_> = halves.map(|half| half.place).collect();
        let prepared = self.root.join("prepared");
        let others = [
            self.private().join("folders"),
            self.private().join("conversations"),
            prepared.clone(),
        ];
        let uncertain = others
            .iter()
            .flat_map(|folder| self.inside(folder))
            .filter(|one| {
                let name = name_of(one);
                (name.starts_with('.') && (name.ends_with(".old") || name.ends_with(".new")))
                    || (one.parent() == Some(prepared.as_path())
                        && name.ends_with(".aside")
                        && !super::downloads::is_prepared(name))
            });
        let all = runs.chain(checks).chain(copies).chain(uncertain);
        all.filter(|one| !halves.contains(one)).collect()
    }
}

/// Said at each start, because nobody else will ever tell the owner what lies there.
pub fn say_that_it_stays(path: &Path) {
    // The Finder of a Mac leaves one wherever somebody looks.
    if path.ends_with(".DS_Store") {
        return;
    }
    eprintln!("Orchard does not know {}, so it stays.", path.display());
}

/// Empty if it is no text, and no name of Orchard's is that.
pub fn name_of(path: &Path) -> &str {
    path.file_name().and_then(OsStr::to_str).unwrap_or_default()
}

/// The phase and the number of the run with exactly this name.
pub fn run_named(name: &str) -> Option<(String, i64)> {
    let (phase, generation) = name.rsplit_once('-')?;
    let generation: i64 = generation.parse().ok()?;
    // `p1-01` is not the folder of `p1-1`.
    let is_run = generation > 0 && !phase.is_empty() && !phase.starts_with('.');
    (is_run && name == format!("{phase}-{generation}")).then(|| (phase.into(), generation))
}

/// The spelling that the store gives the next ID.
pub(super) fn numbered(name: &str, prefix: char) -> bool {
    let Some(number) = name.strip_prefix(prefix) else {
        return false;
    };
    number
        .parse::<i64>()
        .is_ok_and(|n| n > 0 && n.to_string() == number)
}

/// The name of a copy that a repository is tried in, before it is a project.
pub fn trial() -> String {
    format!("trial-{}", secret::random::<TRIAL>())
}

const TRIAL: usize = 8;

pub fn is_trial(name: &str) -> bool {
    let number = name
        .strip_prefix("trial-")
        .and_then(|rest| rest.strip_suffix(".git"));
    let number = number.and_then(secret::from_hex);
    number.is_some_and(|number| number.len() == TRIAL)
}

/// Whether Orchard gives a copy of a repository this name, for a project or for a trial.
pub fn is_copy(name: &str) -> bool {
    let is_id = |id: &str| {
        let number = id.strip_prefix(|letter: char| letter.is_ascii_lowercase());
        number.is_some_and(|number| {
            !number.is_empty() && number.bytes().all(|one| one.is_ascii_digit())
        })
    };
    is_trial(name) || name.strip_suffix(".git").is_some_and(is_id)
}

/// The same for what [`Places::read_by_threads`] gives.
pub fn is_read_copy(name: &str) -> bool {
    let hash = name.strip_suffix(".git").and_then(secret::from_hex);
    hash.is_some_and(|hash| hash.len() == 32)
}
