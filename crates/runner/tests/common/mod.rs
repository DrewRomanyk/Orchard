#![allow(dead_code)]

#[cfg(target_os = "linux")]
pub mod alone;
#[cfg(target_os = "linux")]
pub mod comes_first;
#[cfg(target_os = "linux")]
pub mod lookups;
pub mod own_program;
#[cfg(target_os = "macos")]
pub mod protection;
pub mod room;
pub mod written_program;

use std::{
    fs,
    path::{Path, PathBuf},
    process::Command,
};

use orchard_runner::{Branch, Commit, Name, Project};
use tempfile::TempDir;

/// A real owner's repository with one commit, and Orchard's folders beside it.
pub struct Desk {
    pub dir: TempDir,
    pub owner: PathBuf,
    pub project: Project,
    pub base: Commit,
    pub folder: PathBuf,
}

impl Desk {
    pub fn new() -> Self {
        Self::with(|_| {})
    }

    pub fn with(prepare: impl Fn(&Path)) -> Self {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        let owner = root.join("owner");
        fs::create_dir(&owner).unwrap();
        git(&owner, &["init", "-q", "-b", "main"]);
        fs::write(owner.join("a.txt"), "one\ntwo\n").unwrap();
        fs::write(owner.join(".gitignore"), "target/\n").unwrap();
        prepare(&owner);
        git(&owner, &["add", "-A"]);
        git(&owner, &["commit", "-qm", "base"]);
        let project = Project::open(&root.join("private/project.git")).unwrap();
        let base = project.fetch_base(&owner, "main").unwrap();
        let folder = root.join("work/phase");
        project.copy(&base, &folder).unwrap();
        Self {
            dir,
            owner,
            project,
            base,
            folder,
        }
    }

    pub fn root(&self) -> PathBuf {
        self.dir.path().canonicalize().unwrap()
    }

    pub fn write(&self, path: &str, text: &str) {
        let path = self.folder.join(path);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, text).unwrap();
    }

    pub fn save(&self) -> Commit {
        let written = self.project.write_save(&self.folder, &self.base, "Save");
        written.unwrap().commit
    }

    /// The files of a commit with their modes, as Orchard's copy has them.
    pub fn files(&self, commit: &Commit) -> Vec<String> {
        let dir = self.root().join("private/project.git");
        let listed = git(&dir, &["ls-tree", "-r", "-z", commit.as_str()]);
        listed
            .split('\0')
            .filter_map(|l| l.split_once('\t'))
            .map(|(head, path)| format!("{} {path}", &head[..6]))
            .collect()
    }

    pub fn text(&self, commit: &Commit, path: &str) -> String {
        let dir = self.root().join("private/project.git");
        git(&dir, &["show", &format!("{commit}:{path}")])
    }

    pub fn marker(&self) -> PathBuf {
        self.root().join("CODE-RAN")
    }
}

pub fn phase() -> Name {
    Name::new("build").unwrap()
}

pub fn branch() -> Branch {
    Branch::new(&Name::new("task-1").unwrap(), &phase())
}

/// Git as the owner or a worker would use it, without this computer's own settings.
pub fn git(dir: &Path, args: &[&str]) -> String {
    let output = Command::new("git")
        .arg("-C")
        .arg(dir)
        .args([
            "-c",
            "user.name=Someone",
            "-c",
            "user.email=someone@localhost",
        ])
        .args(args)
        .env("GIT_CONFIG_GLOBAL", "/dev/null")
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .output()
        .unwrap();
    let error = String::from_utf8_lossy(&output.stderr);
    assert!(output.status.success(), "git {args:?}: {error}");
    String::from_utf8_lossy(&output.stdout).into_owned()
}

/// Every file below a folder with its bytes and mode, to see that nothing at all changed.
pub fn fingerprint(dir: &Path) -> Vec<(PathBuf, u32, Vec<u8>)> {
    use std::os::unix::fs::PermissionsExt;
    let mut list = Vec::new();
    for entry in fs::read_dir(dir).unwrap() {
        let path = entry.unwrap().path();
        let facts = fs::symlink_metadata(&path).unwrap();
        if facts.is_dir() {
            list.extend(fingerprint(&path));
        } else {
            let bytes = fs::read(&path).unwrap_or_default();
            list.push((path, facts.permissions().mode(), bytes));
        }
    }
    list.sort();
    list
}

/// Words for a shell: enough processes for the guard or the leash itself, and far too few for what
/// it should start.
pub fn few_processes() -> String {
    more_processes(150)
}

/// Words for a shell that allow this many more processes than now.
pub fn more_processes(more: usize) -> String {
    let id = String::from_utf8(Command::new("id").arg("-u").output().unwrap().stdout).unwrap();
    // Linux counts every thread.
    let all = if cfg!(target_os = "linux") {
        "-AL"
    } else {
        "-A"
    };
    let list = Command::new("/bin/ps").args([all, "-o", "ruid="]).output();
    let list = String::from_utf8(list.unwrap().stdout).unwrap();
    let running = list.lines().filter(|user| user.trim() == id.trim()).count();
    let most = running + more;
    format!("{{ ulimit -S -u {most} 2>/dev/null || ulimit -S -p {most}; }}")
}
