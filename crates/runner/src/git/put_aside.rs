//! What lies only in the git of a run's folder when the run ended, because its agent put it aside there:
//! a stash, another branch, a commit of no branch. No save has it, and it would go with the folder.
//!
//! What the agent went on from is no loss: the files of the folder come from there, and they are saved.
//! Nor is what a tool keeps for itself, such as T3 Code under `refs/t3`, or every folder would stay.
//!
//! Its references are read as plain files, and git never runs in there. Git reads only the objects, from
//! Orchard's own copy, so no setting, hook or attribute of that folder counts.

use std::{
    collections::{BTreeMap, HashSet},
    ffi::{OsStr, OsString},
    fs::{self, File},
    io::{self, Read},
    os::unix::ffi::{OsStrExt, OsStringExt},
    path::{Path, PathBuf},
    time::Duration,
};

use rustix::fs::{Mode, OFlags};

use super::{
    Commit, Git, Project,
    files::{EDITS_LEAVE, Reason, Snapshot},
};
use crate::error::{Result, failed};

/// No list of a git that somebody worked in by hand is longer. One that is stays unread.
const LONGEST: u64 = 8 * 1024 * 1024;
const MOST: usize = 5_000;
const NAMED: usize = 20;
const LOOK: Duration = Duration::from_secs(60);

/// Something that may be in no save.
struct Found {
    name: String,
    reason: Reason,
    commit: String,
}

struct Marks {
    /// Where the files of the folder come from.
    head: Option<String>,
    found: Vec<Found>,
}

impl Project {
    /// What the folder of a run holds when it ended, also in its git.
    pub(super) fn at_the_end(&self, folder: &Path, last: &Commit) -> Result<Snapshot> {
        let mut now = self.snapshot(folder, last, EDITS_LEAVE)?;
        let git = folder.join(".git");
        match self.put_aside(&git, &now.tree) {
            Ok(names) => now.left_out.other.extend(names),
            // Nobody knows what is in there, so it stays.
            Err(_) => now.left_out.other.push((".git".into(), Reason::Unreadable)),
        }
        Ok(now)
    }

    fn put_aside(&self, git: &Path, tree: &str) -> Result<Vec<(String, Reason)>> {
        let Some(Marks { head, mut found }) = read(git)? else {
            return Ok(vec![]);
        };
        // Orchard's own copy has it. Mostly nothing is left after this.
        let ids: Vec<_> = found.iter().map(|one| one.commit.as_str()).collect();
        let known = names_of(self.git(), &ids)?;
        let mut known = known.into_iter();
        found.retain(|_| !matches!(known.next(), Some(Some(_))));
        if found.is_empty() {
            return Ok(vec![]);
        }

        let with_its_objects = || {
            self.git().set("core.commitGraph", "false").env(
                "GIT_ALTERNATE_OBJECT_DIRECTORIES",
                quoted(&git.join("objects")),
            )
        };
        let peeled = |to: &str, ids: &[&str]| {
            let ids: Vec<_> = ids.iter().map(|id| format!("{id}^{{{to}}}")).collect();
            let ids: Vec<_> = ids.iter().map(String::as_str).collect();
            names_of(with_its_objects(), &ids)
        };
        let ids: Vec<_> = found.iter().map(|one| one.commit.as_str()).collect();
        let commits = peeled("commit", &ids)?;
        let trees = peeled("tree", &ids)?;
        let head = match &head {
            Some(head) => peeled("commit", &[head])?.pop().flatten(),
            None => None,
        };
        // Of all that they lead to, what the files do not come from. Such a commit shows itself.
        let mut asked: String = commits
            .iter()
            .flatten()
            .map(|id| format!("{id}\n"))
            .collect();
        if let Some(head) = head {
            asked.push_str(&format!("^{head}\n"));
        }
        let outside = with_its_objects()
            .args(["rev-list", "--stdin"])
            .run_within(LOOK, asked.as_bytes())?;
        let outside = String::from_utf8_lossy(&outside).into_owned();
        let outside: HashSet<_> = outside.lines().collect();
        let each = found.into_iter().zip(commits).zip(trees);
        let lost = each.filter(|((one, commit), its_tree)| {
            let is_outside = commit.as_deref().is_none_or(|id| outside.contains(id));
            // The new files of a stash are in a parent of it, so its own files say nothing.
            let is_saved = one.reason != Reason::Stash && its_tree.as_deref() == Some(tree);
            is_outside && !is_saved
        });
        let mut names: Vec<_> = lost.map(|((one, _), _)| (one.name, one.reason)).collect();
        names.dedup();
        let more = names.len().saturating_sub(NAMED);
        names.truncate(NAMED);
        if more > 0 {
            names.push((format!("{more} more of these"), Reason::Branch));
        }
        Ok(names)
    }
}

/// The full ID of each, and nothing for one that is not there.
fn names_of(git: Git, asked: &[&str]) -> Result<Vec<Option<String>>> {
    let lines: String = asked.iter().map(|one| format!("{one}\n")).collect();
    let said = git
        .args(["cat-file", "--batch-check=%(objectname)"])
        .run_within(LOOK, lines.as_bytes())?;
    let said = String::from_utf8_lossy(&said).into_owned();
    let all: Vec<_> = said
        .lines()
        .map(|line| is_id(line).then(|| line.to_owned()))
        .collect();
    match all.len() == asked.len() {
        true => Ok(all),
        false => failed("Git did not say which commits it knows"),
    }
}

/// `None` if the agent removed it, and with it whatever it held.
fn read(git: &Path) -> Result<Option<Marks>> {
    match is_folder(git)? {
        None => return Ok(None),
        Some(true) => {}
        Some(false) => return failed("The git of the folder is somewhere else"),
    }
    // Another way to keep references, which only git can read.
    if fs::symlink_metadata(git.join("reftable")).is_ok() {
        return failed("The git of the folder keeps its references in another way");
    }
    let mut all = BTreeMap::new();
    let packed = text(&git.join("packed-refs"))?.unwrap_or_default();
    for line in packed.lines().filter(|line| !line.starts_with(['#', '^'])) {
        let Some((id, name)) = line.split_once(' ').filter(|(id, _)| is_id(id)) else {
            return failed("The references of the folder's git cannot be read");
        };
        all.insert(name.to_owned(), id.to_owned());
    }
    // One of its own file counts more than the same one in the list.
    for kind in ["refs/heads", "refs/tags"] {
        loose(git, kind, &mut all)?;
    }
    if let Some(id) = text(&git.join("refs/stash"))? {
        all.insert("refs/stash".into(), id.trim_end().into());
    }

    let mut found = Vec::new();
    for (name, id) in &all {
        let (name, reason) = match name
            .split_once('/')
            .and_then(|(_, rest)| rest.split_once('/'))
        {
            Some(("heads", branch)) => (format!("the branch {branch} of its git"), Reason::Branch),
            Some(("tags", tag)) => (format!("the tag {tag} of its git"), Reason::Branch),
            // Only the newest, and that is enough to keep all of them.
            _ if name == "refs/stash" => ("the stash of its git".into(), Reason::Stash),
            _ => continue,
        };
        if id.starts_with("ref: refs/heads/") {
            continue;
        }
        if !is_id(id) {
            return failed("A reference of the folder's git cannot be read");
        }
        let commit = id.clone();
        found.push(Found {
            name,
            reason,
            commit,
        });
    }
    let Some(at) = text(&git.join("HEAD"))? else {
        return failed("The git of the folder says nowhere where it stands");
    };
    let at = at.trim_end();
    let head = match at.strip_prefix("ref: ") {
        Some(branch) => all.get(branch).cloned(),
        None if is_id(at) => Some(at.to_owned()),
        None => return failed("The git of the folder does not say where it stands"),
    };
    left_behind(git, &mut found)?;
    if found.len() > MOST {
        return failed("The git of the folder has too many references");
    }
    Ok(Some(Marks { head, found }))
}

/// Every reference below `kind` that has a file of its own.
fn loose(git: &Path, kind: &str, all: &mut BTreeMap<String, String>) -> Result<()> {
    let mut open = vec![PathBuf::from(kind)];
    while let Some(folder) = open.pop() {
        for name in entries(&git.join(&folder))? {
            let place = folder.join(&name);
            let about = fs::symlink_metadata(git.join(&place))?;
            if about.is_dir() {
                open.push(place);
                continue;
            }
            // Git was ended by force while it wrote this one, and nothing counts it.
            if place.extension() == Some(OsStr::new("lock")) {
                continue;
            }
            let id = text(&git.join(&place))?.unwrap_or_default();
            all.insert(place.to_string_lossy().into_owned(), id.trim_end().into());
            if all.len() > MOST {
                return failed("The git of the folder has too many references");
            }
        }
    }
    Ok(())
}

/// Commits of no branch that the agent went away from. Only the log of each work folder names them. One
/// that was replaced, such as by `--amend`, is no loss and is not among them.
fn left_behind(git: &Path, found: &mut Vec<Found>) -> Result<()> {
    let mut commits = Vec::new();
    let others = git.join("worktrees");
    let others = entries(&others)?.into_iter().map(|name| others.join(name));
    for (at, is_other) in [(git.to_owned(), false)]
        .into_iter()
        .chain(others.map(|one| (one, true)))
    {
        let log = text(&at.join("logs/HEAD"))?.unwrap_or_default();
        for line in log.lines() {
            let Some((ids, what)) = line.split_once('\t') else {
                continue;
            };
            let from = what.strip_prefix("checkout: moving from ");
            let from = from.and_then(|rest| rest.split(' ').next());
            // Else it is the name of a branch, which is still there or was deleted on purpose.
            if from.is_some_and(is_id) {
                commits.extend(ids.split(' ').next().map(str::to_owned));
            }
        }
        // The files of another work folder are not those that were saved.
        if is_other && let Some(head) = text(&at.join("HEAD"))? {
            commits.extend(is_id(head.trim_end()).then(|| head.trim_end().to_owned()));
        }
    }
    commits.sort_unstable();
    commits.dedup();
    found.extend(
        commits
            .into_iter()
            .filter(|id| is_id(id))
            .map(|commit| Found {
                name: format!("the commit {} of its git", &commit[..12]),
                reason: Reason::Commit,
                commit,
            }),
    );
    Ok(())
}

/// `None` if nothing is there.
fn is_folder(place: &Path) -> io::Result<Option<bool>> {
    match fs::symlink_metadata(place) {
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
        about => Ok(Some(about?.is_dir())),
    }
}

fn entries(folder: &Path) -> io::Result<Vec<OsString>> {
    match is_folder(folder)? {
        None => return Ok(vec![]),
        Some(true) => {}
        Some(false) => return Err(io::ErrorKind::NotADirectory.into()),
    }
    fs::read_dir(folder)?
        .map(|entry| Ok(entry?.file_name()))
        .collect()
}

/// `None` if there is no such file. No link is followed, and a pipe keeps nobody waiting.
fn text(file: &Path) -> Result<Option<String>> {
    let flags = OFlags::RDONLY | OFlags::NOFOLLOW | OFlags::NONBLOCK | OFlags::CLOEXEC;
    let file = match rustix::fs::open(file, flags, Mode::empty()) {
        Err(rustix::io::Errno::NOENT) => return Ok(None),
        file => File::from(file.map_err(io::Error::from)?),
    };
    if !file.metadata()?.is_file() {
        return failed("A file of the folder's git is none");
    }
    let mut bytes = Vec::new();
    file.take(LONGEST + 1).read_to_end(&mut bytes)?;
    match bytes.len() as u64 > LONGEST {
        true => failed("A file of the folder's git is too long"),
        false => Ok(Some(String::from_utf8_lossy(&bytes).into_owned())),
    }
}

fn is_id(text: &str) -> bool {
    Commit::parse(text).is_ok()
}

/// Git takes a list there, with colons between them.
fn quoted(place: &Path) -> OsString {
    let mut all = vec![b'"'];
    for byte in place.as_os_str().as_bytes() {
        if matches!(byte, b'"' | b'\\') {
            all.push(b'\\');
        }
        all.push(*byte);
    }
    all.push(b'"');
    OsString::from_vec(all)
}
