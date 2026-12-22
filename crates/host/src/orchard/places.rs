//! Where Orchard keeps things, inside its data folder.
//!
//! `private` is closed to every worker and check. What they may use lies beside it, one folder
//! for each run, so nothing of an old run can be taken for a new one's.

use std::{
    fs, io,
    os::unix::fs::PermissionsExt,
    path::{Path, PathBuf},
};

use orchard_runner::Name;
use orchard_store::Worker;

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
        fs::create_dir_all(places.private())?;
        fs::set_permissions(places.private(), fs::Permissions::from_mode(0o700))?;
        Ok(places)
    }

    pub fn private(&self) -> PathBuf {
        self.root.join("private")
    }

    pub fn database(&self) -> PathBuf {
        self.private().join("orchard.db")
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

    pub fn runs(&self) -> PathBuf {
        self.private().join("runs")
    }

    /// The worker's own folder.
    pub fn work(&self, worker: &Worker) -> PathBuf {
        self.root.join("work").join(run_name(worker))
    }

    pub fn scratch(&self, worker: &Worker) -> PathBuf {
        self.root.join("scratch").join(run_name(worker))
    }

    /// Where a Lead reads the project.
    pub fn readable(&self, worker: &Worker) -> PathBuf {
        self.root.join("readable").join(run_name(worker))
    }

    /// Folders with something that no save can hold, moved here as they were.
    pub fn kept(&self, worker: &Worker) -> PathBuf {
        self.root.join("kept").join(run_name(worker))
    }

    /// One place per phase, because build output may stay between its checks and no others.
    pub fn check(&self, phase: &str) -> PathBuf {
        self.root.join("checks").join(phase)
    }

    /// Downloads the owner prepared for a project's checks, laid out like `~/.cache`.
    pub fn prepared(&self, project: &str) -> PathBuf {
        self.root.join("prepared").join(project)
    }

    /// Copies for checks and trials that a dead Host left, and folders it had half made or half
    /// removed. Build output stays.
    pub fn unused(&self) -> Vec<PathBuf> {
        let inside = |folder: PathBuf| {
            let entries = fs::read_dir(folder).into_iter().flatten().flatten();
            entries.map(|entry| entry.path()).collect::<Vec<_>>()
        };
        let checks = inside(self.root.join("checks")).into_iter();
        let copies = checks.flat_map(|check| [check.join("copy"), check.join("scratch")]);
        let projects = inside(self.private().join("projects")).into_iter();
        let trials = projects.filter(|copy| {
            let name = copy.file_name().unwrap_or_default();
            name.to_string_lossy().starts_with("trial-")
        });
        let folders = ["work", "readable"].map(|name| inside(self.root.join(name)));
        let halves = folders.into_iter().flatten().filter(|folder| {
            let name = folder.file_name().unwrap_or_default().to_string_lossy();
            name.starts_with('.') && (name.ends_with(".new") || name.ends_with(".old"))
        });
        copies.chain(trials).chain(halves).collect()
    }

    /// Every run that left a folder of any kind.
    pub fn left_over(&self, space: &str) -> Vec<Worker> {
        let folders = ["work", "scratch", "readable"].map(|name| self.root.join(name));
        let mut found: Vec<(String, i64)> = folders
            .iter()
            .chain([&self.runs()])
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

/// Removes a folder of Orchard's own that something else may have written to. Links in it are
/// removed and never followed.
pub fn remove(folder: &Path) -> io::Result<()> {
    match fs::symlink_metadata(folder) {
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(()),
        Err(error) => return Err(error),
        Ok(_) => {}
    }
    if fs::remove_dir_all(folder).is_ok() {
        return Ok(());
    }
    // A program can take away the right to delete.
    unlock(folder)?;
    fs::remove_dir_all(folder)
}

fn unlock(folder: &Path) -> io::Result<()> {
    if !fs::symlink_metadata(folder)?.is_dir() {
        return Ok(());
    }
    fs::set_permissions(folder, fs::Permissions::from_mode(0o700))?;
    for entry in fs::read_dir(folder)? {
        unlock(&entry?.path())?;
    }
    Ok(())
}
