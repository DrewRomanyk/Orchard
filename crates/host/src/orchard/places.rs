//! Where Orchard keeps things, inside its data folder.
//!
//! `private` is closed to every worker and check. What they may use lies beside it, one folder
//! for each run, so nothing of an old run can be taken for a new one's.

use std::{
    ffi::OsStr,
    fs, io,
    path::{Component, Path, PathBuf},
};

use orchard_runner::{Name, contract::StartMark};
use orchard_store::Worker;

use crate::types::{Problem, Refusal};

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
        let name = format!("{}.git", crate::secret::hash(git));
        self.private().join("folders").join(name)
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
                self.waits(worker),
            ]
        };
        own.into_iter()
            .chain(runs.iter().flat_map(of_run))
            .collect()
    }

    /// Copies for trials that a dead Host left, and what it had half made or half removed.
    pub fn unused(&self) -> Vec<PathBuf> {
        let inside = |folder: PathBuf| {
            let is_ours = self.is_inside(&folder.join("any"));
            let entries = is_ours.then(|| fs::read_dir(folder)).into_iter().flatten();
            let entries = entries.flatten().flatten();
            entries.map(|entry| entry.path()).collect::<Vec<_>>()
        };
        let projects = inside(self.private().join("projects")).into_iter();
        let trials = projects.filter(|copy| {
            let name = copy.file_name().unwrap_or_default();
            name.to_string_lossy().starts_with("trial-")
        });
        // Evidence has the hash of its bytes for a name.
        let evidence = inside(self.evidence()).into_iter().filter(|file| {
            let name = file.file_name().unwrap_or_default().to_string_lossy();
            let hash = name.strip_suffix(".new").unwrap_or_default();
            hash.len() == 64 && hash.bytes().all(|one| one.is_ascii_hexdigit())
        });
        let halves = self.halves().into_iter().map(|half| half.place);
        trials.chain(evidence).chain(halves).collect()
    }

    /// Every run that left a folder of any kind.
    pub fn left_over(&self, space: &str) -> Vec<Worker> {
        let folders = ["work", "scratch", "readable"].map(|name| self.root.join(name));
        let mut found: Vec<(String, i64)> = folders
            .iter()
            .chain([&self.runs(), &self.plugin_notes()])
            .filter(|folder| self.is_inside(&folder.join("any")))
            .filter_map(|folder| fs::read_dir(folder).ok())
            .flat_map(|entries| entries.flatten())
            .filter_map(|entry| {
                let name = entry.file_name().into_string().ok()?;
                let (phase, generation) = name.rsplit_once('-')?;
                Some((phase.to_owned(), generation.parse().ok()?))
            })
            .filter(|(phase, _)| !phase.starts_with('.'))
            .collect();
        found.sort_unstable();
        found.dedup();
        let workers = found.into_iter().map(|(phase, generation)| Worker {
            space: space.into(),
            phase,
            generation,
        });
        workers.collect()
    }
}
