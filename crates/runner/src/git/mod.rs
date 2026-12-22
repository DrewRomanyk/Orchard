mod changes;
mod command;
mod files;
mod folder;
mod owner;

use std::{
    fmt, fs,
    path::{Path, PathBuf},
    sync::atomic::{AtomicU64, Ordering},
};

pub use changes::{Changes, FileChange};
pub use files::{LeftOut, Reason};
pub(crate) use folder::empty_repository;
pub use folder::park;

use crate::error::{Error, Result, failed, refused};
use command::Git;

/// A full commit ID. Never a branch, tag or abbreviation.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct Commit(String);

impl Commit {
    pub fn parse(id: &str) -> Result<Self> {
        let hex = |b: u8| matches!(b, b'0'..=b'9' | b'a'..=b'f');
        if id.len() == 40 && id.bytes().all(hex) {
            return Ok(Self(id.into()));
        }
        refused("A commit must be given by its full ID")
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }
}

impl fmt::Display for Commit {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

/// A part of a path or branch. Lower case only, because the Mac's file system
/// would treat `Task` and `task` as one.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct Name(String);

impl Name {
    pub fn new(name: &str) -> Result<Self> {
        let allowed = |b: u8| matches!(b, b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_');
        let starts = name
            .bytes()
            .next()
            .is_some_and(|b| b.is_ascii_alphanumeric());
        if starts && name.len() <= 64 && name.bytes().all(allowed) {
            return Ok(Self(name.into()));
        }
        refused("A name may hold up to 64 lower case letters, digits, - and _")
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }
}

/// `orchard/<task>-<phase>`, in Orchard's copy and, once accepted, in the owner's repository.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Branch(String);

impl Branch {
    pub fn new(task: &Name, phase: &Name) -> Self {
        Self(format!("orchard/{}-{}", task.as_str(), phase.as_str()))
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }

    fn reference(&self) -> String {
        format!("refs/heads/{}", self.0)
    }
}

/// A save that exists as a commit but that no branch points at yet.
#[derive(Debug, PartialEq, Eq)]
pub struct Written {
    /// The last save itself when nothing changed.
    pub commit: Commit,
    pub left_out: LeftOut,
}

/// What became of edits made after the last save.
#[derive(Debug, PartialEq, Eq)]
pub struct Aside {
    /// Where they are kept. `None` when there were none.
    pub kept: Option<Kept>,
    pub left_out: LeftOut,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Kept {
    pub reference: String,
    pub commit: Commit,
}

/// Orchard's own bare copy of one project, or of a Lead's notes.
/// Workers never get this folder or anything linked to it.
#[derive(Debug, Clone)]
pub struct Project {
    dir: PathBuf,
}

impl Project {
    /// Creates the copy if it is missing. Safe to repeat.
    pub fn open(dir: &Path) -> Result<Self> {
        if !dir.is_absolute() {
            return refused("A project folder needs an absolute path");
        }
        fs::create_dir_all(dir)?;
        crate::private::only_owner(dir)?;
        let dir = dir.canonicalize()?;
        let project = Self { dir };
        project
            .git()
            .args(["init", "--quiet", "--bare", "--template="])
            .run(b"")?;
        project
            .git()
            // Lets a folder fetch one exact commit. It serves only this computer.
            .args(["config", "uploadpack.allowAnySHA1InWant", "true"])
            .run(b"")?;
        Ok(project)
    }

    /// Reads the newest commit of a branch from the owner's repository, which stays as it is.
    pub fn fetch_base(&self, owner: &Path, branch: &str) -> Result<Commit> {
        let from = format!("refs/heads/{branch}");
        let valid = self.git().args(["check-ref-format", &from]).output(b"")?;
        if !valid.status.success() {
            return refused("That is not a branch name");
        }
        let owner = owner.canonicalize()?;
        // Encoded, so that branches `a` and `a/b` or `A` and `a` cannot collide here.
        let hex: String = branch.bytes().map(|b| format!("{b:02x}")).collect();
        let to = format!("refs/orchard/base/{hex}");
        let fetched = self
            .git()
            .args(FETCH)
            .arg("--update-shallow")
            .arg("--")
            .arg(&owner)
            .arg(format!("+{from}:{to}"))
            .output(b"")?;
        if !fetched.status.success() {
            let said = crate::text::plain(fetched.stderr.trim_ascii(), 300);
            return refused(format!("The branch {branch} could not be read: {said}"));
        }
        self.at(&to)?
            .map_or_else(|| failed("The base branch was not read"), Ok)
    }

    /// The commit that starts a Lead's notes: no files. Always the same one.
    pub fn empty_base(&self) -> Result<Commit> {
        let tree = self.git().args(["mktree"]).word(b"")?;
        let id = self
            .dated("@0 +0000")
            .args(["commit-tree", &tree])
            .word(b"Start\n")?;
        Commit::parse(&id)
    }

    /// First step of a save. Writes the commit and moves nothing.
    pub fn write_save(&self, folder: &Path, last: &Commit, note: &str) -> Result<Written> {
        let now = self.snapshot(folder, last)?;
        let commit = if now.tree == self.tree(last)? {
            last.clone()
        } else {
            self.commit(&now.tree, last, note)?
        };
        Ok(Written {
            commit,
            left_out: now.left_out,
        })
    }

    /// Last step of a save, after the caller recorded the commit. `from` is `None` for a new branch.
    pub fn move_branch(&self, branch: &Branch, from: Option<&Commit>, to: &Commit) -> Result<()> {
        self.swap(&branch.reference(), from, to)
    }

    /// Repairs a branch that stayed behind when the Host died before the last step.
    /// Returns whether it moved. Refuses a branch that holds something unrecorded.
    pub fn catch_up(&self, branch: &Branch, recorded: &Commit) -> Result<bool> {
        let at = self.at(&branch.reference())?;
        if at.as_ref() == Some(recorded) {
            return Ok(false);
        }
        if let Some(at) = &at
            && !self.is_ancestor(at, recorded)?
        {
            return Err(Error::Moved(Some(at.to_string())));
        }
        self.swap(&branch.reference(), at.as_ref(), recorded)?;
        Ok(true)
    }

    pub fn branch(&self, branch: &Branch) -> Result<Option<Commit>> {
        self.at(&branch.reference())
    }

    /// Keeps edits made after the last save. Repeating it gives the same answer. It never
    /// replaces edits kept earlier: a later version is added on top of them.
    pub fn set_aside(&self, folder: &Path, last: &Commit, phase: &Name, run: u64) -> Result<Aside> {
        let reference = aside_reference(phase, run);
        let now = self.snapshot(folder, last)?;
        let before = self.at(&reference)?;
        let saved = now.tree == self.tree(last)?;
        let commit = match before {
            Some(before) if saved || self.tree(&before)? == now.tree => Some(before),
            None if saved => None,
            before => {
                let parent = before.as_ref().unwrap_or(last);
                let commit = self.commit(&now.tree, parent, "Unfinished edits")?;
                self.swap(&reference, before.as_ref(), &commit)?;
                Some(commit)
            }
        };
        Ok(Aside {
            kept: commit.map(|commit| Kept { reference, commit }),
            left_out: now.left_out,
        })
    }

    /// The edits kept for a run, if there are any.
    pub fn aside(&self, phase: &Name, run: u64) -> Result<Option<Commit>> {
        self.at(&aside_reference(phase, run))
    }

    fn git(&self) -> Git {
        Git::at(&self.dir)
    }

    fn dated(&self, date: &str) -> Git {
        self.git()
            .env("GIT_AUTHOR_DATE", date)
            .env("GIT_COMMITTER_DATE", date)
    }

    fn commit(&self, tree: &str, parent: &Commit, note: &str) -> Result<Commit> {
        let mut note = crate::text::plain(note.as_bytes(), 10_000);
        if note.trim().is_empty() {
            note = "Save".into();
        }
        let id = self
            .git()
            .args(["commit-tree", tree, "-p", parent.as_str()])
            .word(note.as_bytes())?;
        Commit::parse(&id)
    }

    fn tree(&self, commit: &Commit) -> Result<String> {
        self.git()
            .args(["rev-parse", "--verify", "--quiet", "--end-of-options"])
            .arg(format!("{commit}^{{tree}}"))
            .word(b"")
    }

    fn at(&self, reference: &str) -> Result<Option<Commit>> {
        read_reference(self.git(), reference)
    }

    fn swap(&self, reference: &str, from: Option<&Commit>, to: &Commit) -> Result<()> {
        swap_reference(|| self.git(), reference, from, to)
    }

    fn is_ancestor(&self, old: &Commit, new: &Commit) -> Result<bool> {
        let output = self
            .git()
            .args(["merge-base", "--is-ancestor", old.as_str(), new.as_str()])
            .output(b"")?;
        match output.status.code() {
            Some(0) => Ok(true),
            Some(1) => Ok(false),
            _ => failed("Orchard's copy of the project does not hold both commits"),
        }
    }

    /// A path in the bare copy that no other call uses.
    fn scratch(&self, kind: &str) -> PathBuf {
        self.dir.join(format!("orchard-{kind}-{}", unique()))
    }
}

/// Nothing beyond the named refs, and no upkeep or records of the fetch.
const FETCH: [&str; 8] = [
    "fetch",
    "--quiet",
    "--no-tags",
    "--no-prune",
    "--no-write-fetch-head",
    "--no-auto-gc",
    "--no-auto-maintenance",
    "--no-recurse-submodules",
];

fn aside_reference(phase: &Name, run: u64) -> String {
    format!("refs/orchard/aside/{}/{run}", phase.as_str())
}

fn read_reference(git: Git, reference: &str) -> Result<Option<Commit>> {
    let output = git
        .args(["rev-parse", "--verify", "--quiet", "--end-of-options"])
        .args([reference])
        .output(b"")?;
    match output.status.success() {
        true => Commit::parse(String::from_utf8_lossy(&output.stdout).trim()).map(Some),
        false => Ok(None),
    }
}

/// Compare and swap. Finding the wanted commit already there counts as done.
fn swap_reference(
    git: impl Fn() -> Git,
    reference: &str,
    from: Option<&Commit>,
    to: &Commit,
) -> Result<()> {
    let none = "0".repeat(to.as_str().len());
    let old = from.map_or(none.as_str(), Commit::as_str);
    let moved = git()
        .args(["update-ref", "--no-deref", reference, to.as_str(), old])
        .run(b"");
    let Err(error) = moved else { return Ok(()) };
    let at = read_reference(git(), reference)?;
    if at.as_ref() == Some(to) {
        return Ok(());
    }
    if at.as_ref() == from {
        return Err(error);
    }
    Err(Error::Moved(at.map(|c| c.0)))
}

fn unique() -> String {
    static NEXT: AtomicU64 = AtomicU64::new(0);
    let n = NEXT.fetch_add(1, Ordering::Relaxed);
    format!("{}-{n}", std::process::id())
}
