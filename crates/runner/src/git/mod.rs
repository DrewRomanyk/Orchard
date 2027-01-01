mod before;
mod built;
mod changes;
pub(crate) mod command;
mod files;
mod folder;
mod fresh;
pub mod incoming;
mod inside;
mod leftovers;
mod newer;
mod owner;
mod plain;
mod publish;
mod put_aside;
mod sending;
mod taken;
mod unlock;
mod upstream;

use std::{
    collections::HashSet,
    fmt, fs,
    path::{Path, PathBuf},
    sync::atomic::{AtomicU64, Ordering},
    time::{Duration, Instant},
};

pub use changes::{Becomes, ChangedName, Changes, FileChange, Special};
pub use files::{LeftOut, Misplaced, Named, NotRead, Reason, SAVES_LEAVE, has_room, read_file};
pub(crate) use folder::empty_repository;
pub use folder::{move_away, park, remove, remove_what_moved};
pub use fresh::{begin_repository, take_back_repository};
pub use leftovers::{Half as Leftover, Size, Tally, halves, sweep_copy, sweep_locks};
pub use newer::{Apart, Joined, WorkSoFar, WouldJoin};
pub use owner::{Chosen, Repository};
pub use publish::{
    Found, Got, Half, Known, Looked, OneCommit, Onto, Opened, Request, Said, Stood, Words,
};
pub use sending::{Account, Held, Place, Programs, author};
pub use taken::{Sent, TakenBack};
pub use upstream::{Newer, SignIn, Upstream};

use crate::error::{Error, Result, failed, refused};
use command::{Git, NO_LIMIT};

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
    /// `None` when there were none.
    pub kept: Option<Kept>,
    pub left_out: LeftOut,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Kept {
    pub reference: String,
    pub commit: Commit,
}

/// Of one project, or of a Lead's notes. Workers never get this folder or anything linked to it.
#[derive(Debug, Clone)]
pub struct Project {
    dir: PathBuf,
}

impl Project {
    /// Safe to repeat.
    pub fn open(dir: &Path) -> Result<Self> {
        if !dir.is_absolute() {
            return refused("A project folder needs an absolute path");
        }
        Git::at(dir).check_version()?;
        fs::create_dir_all(dir)?;
        crate::private::only_owner(dir)?;
        let dir = dir.canonicalize()?;
        folder::sweep_scratch(&dir);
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

    /// No files. Always the same one.
    pub fn empty_base(&self) -> Result<Commit> {
        let tree = self.git().args(["mktree"]).word(b"")?;
        let id = self
            .dated("@0 +0000")
            .args(["commit-tree", &tree])
            .word(b"Start\n")?;
        Commit::parse(&id)
    }

    /// First step of a save. Moves nothing.
    pub fn write_save(&self, folder: &Path, last: &Commit, note: &str) -> Result<Written> {
        // First, because looking at the files already stores them.
        self.may_save_again(last)?;
        let now = self.snapshot(folder, last, SAVES_LEAVE)?;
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

    /// A worker that saves without end would fill the disk.
    fn may_save_again(&self, last: &Commit) -> Result<()> {
        let recent = self
            .git()
            .args(["rev-list", "--count", "--since=1.hour.ago"])
            .args(["--fixed-strings", "--author=<orchard@localhost>"])
            .args([last.as_str()])
            .word(b"")?;
        if recent
            .parse()
            .is_ok_and(|recent: usize| recent < SAVES_PER_HOUR)
        {
            return Ok(());
        }
        refused(format!(
            "There were {recent} saves in the last hour. Do more work between two saves."
        ))
    }

    /// Last step of a save, after the caller recorded the commit. `from` is `None` for a new
    /// branch.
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
        let now = self.at_the_end(folder, last)?;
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

    pub fn aside(&self, phase: &Name, run: u64) -> Result<Option<Commit>> {
        self.at(&aside_reference(phase, run))
    }

    /// What this copy takes of the disk.
    pub fn size(&self) -> Result<Size> {
        Ok(Size::of(&self.dir)?)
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
        self.commit_on(tree, &[parent], note)
    }

    fn commit_on(&self, tree: &str, parents: &[&Commit], note: &str) -> Result<Commit> {
        let mut note = crate::text::plain(note.as_bytes(), 10_000);
        if note.trim().is_empty() {
            note = "Save".into();
        }
        let id = self
            .git()
            .args(["commit-tree", tree])
            .args(parents.iter().flat_map(|parent| ["-p", parent.as_str()]))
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

    /// Both are in this copy.
    pub fn is_ancestor(&self, old: &Commit, new: &Commit) -> Result<bool> {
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

    /// Whether `head` contains each of them, asked at once. `None` if nobody can tell, because the
    /// history here is cut off somewhere. One that is not here at all is not in a whole history.
    pub fn contained(&self, commits: &[Commit], head: &Commit) -> Result<Vec<Option<bool>>> {
        self.contained_within(NO_LIMIT, commits, head)
    }

    /// For somebody who cannot wait long. Git ends after `limit`, and that is an error.
    pub fn contained_within(
        &self,
        limit: Duration,
        commits: &[Commit],
        head: &Commit,
    ) -> Result<Vec<Option<bool>>> {
        let inside = reachable_from(&self.dir, limit, commits, head.as_str())?;
        let no = (!self.is_cut_off()).then_some(false);
        Ok(inside
            .into_iter()
            .map(|yes| if yes { Some(true) } else { no })
            .collect())
    }

    /// The files of this commit that have exactly this word, the first ones by name. Git ends after
    /// `limit`, and that is an error.
    pub fn files_with(&self, word: &str, commit: &Commit, limit: Duration) -> Result<Vec<String>> {
        let output = self
            .git()
            .args([
                "grep",
                "-l",
                "-z",
                "-I",
                "--full-name",
                "--no-recurse-submodules",
            ])
            .args([
                "--fixed-strings",
                "--word-regexp",
                "-e",
                word,
                commit.as_str(),
            ])
            .output_within(limit, b"")?;
        // It ends with 1 if there is none.
        if !matches!(output.status.code(), Some(0 | 1)) || !output.stderr.is_empty() {
            return failed("Git could not search the files of the project");
        }
        let begins = format!("{commit}:");
        let found = String::from_utf8_lossy(&output.stdout).into_owned();
        let found = found
            .split('\0')
            .filter_map(|one| one.strip_prefix(&begins));
        Ok(found.take(MOST_FOUND).map(str::to_owned).collect())
    }

    /// Some history is left out here, as in the repository that it was read from.
    fn is_cut_off(&self) -> bool {
        self.dir.join("shallow").exists()
    }

    /// No other call uses it.
    fn scratch(&self, kind: &str) -> PathBuf {
        self.dir.join(format!("orchard-{kind}-{}", unique()))
    }
}

fn reachable_from(
    dir: &Path,
    limit: Duration,
    commits: &[Commit],
    heads: &str,
) -> Result<Vec<bool>> {
    let until = Instant::now() + limit;
    let left = || until.saturating_duration_since(Instant::now());
    let lines = |all: &[Commit]| all.iter().map(|one| format!("{one}\n")).collect::<String>();
    let known = Git::at(dir)
        .args(["cat-file", "--batch-check=%(objecttype)"])
        .run_within(left(), lines(commits).as_bytes())?;
    let known = String::from_utf8_lossy(&known).into_owned();
    let known: Vec<_> = known.lines().map(|line| line == "commit").collect();
    if known.len() != commits.len() {
        return failed("Orchard's copy of the project did not say which commits it holds");
    }
    let here = commits.iter().zip(&known).filter(|(_, known)| **known);
    let here: Vec<_> = here.map(|(commit, _)| commit.clone()).collect();
    // Of all that the candidates lead to, exclude everything the requested heads lead to.
    // Each known commit outside their history then shows itself.
    let outside = Git::at(dir)
        .args(["rev-list", "--not", heads, "--not", "--stdin"])
        .run_within(left(), lines(&here).as_bytes())?;
    let outside = String::from_utf8_lossy(&outside).into_owned();
    let outside: HashSet<_> = outside.lines().collect();
    Ok(commits
        .iter()
        .zip(known)
        .map(|(commit, known)| known && !outside.contains(commit.as_str()))
        .collect())
}

/// More files than this say nothing more to whoever reads them.
const MOST_FOUND: usize = 50;

const SCRATCH: [&str; 5] = ["index", "stage", "window", "merge", "incoming"];

const SAVES_PER_HOUR: usize = 200;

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

/// Finding the wanted commit already there counts as done.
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

/// The process that gave this name, in the exact spelling of [`unique`].
pub(crate) fn maker_of(name: &str) -> Option<u32> {
    let (maker, count) = name.split_once('-')?;
    let pid = maker.parse::<u32>().ok()?;
    let next = count.parse::<u64>().ok()?;
    (pid > 0 && name == format!("{pid}-{next}")).then_some(pid)
}

pub(crate) fn unique() -> String {
    static NEXT: AtomicU64 = AtomicU64::new(0);
    let n = NEXT.fetch_add(1, Ordering::Relaxed);
    format!("{}-{n}", std::process::id())
}
