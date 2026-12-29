//! What lies only in the git of a run's folder when the run ended, because its agent put it aside there:
//! a stash, another branch, a commit of no branch. No save has it, and it would go with the folder.
//!
//! What the agent went on from is no loss: the files of the folder come from there, and they are saved. Nor
//! is what a server has, or what a tool keeps for itself, such as T3 Code under `refs/t3`. Or every folder
//! would stay.
//!
//! An agent wrote all of this. So its references are read as plain files, behind no link and only so many
//! bytes together, and git never runs in there. Git reads only the objects, from Orchard's own copy, so no
//! setting, hook or attribute of that folder counts.

use std::{
    cell::Cell,
    collections::{BTreeMap, HashSet},
    ffi::{OsStr, OsString},
    fs::File,
    io::{self, Read},
    os::{
        fd::OwnedFd,
        unix::ffi::{OsStrExt, OsStringExt},
    },
    path::{Path, PathBuf},
    time::Duration,
};

use rustix::{
    fs::{AtFlags, Dir, FileType, Mode, OFlags},
    io::Errno,
};

use super::{
    Commit, Git, Project,
    files::{EDITS_LEAVE, Reason, Snapshot, shown},
    inside::FOLDER,
};
use crate::error::{Result, failed};

/// Of all its lists and logs together. A git that somebody worked in by hand has much less.
const BYTES: u64 = 8 * 1024 * 1024;
/// Branches, tags and commits, but not what a tool keeps for itself.
const MOST: usize = 20_000;
const NAMED: usize = 20;
/// To go through. Each takes a line of git's answer.
const COMMITS: usize = 1_000_000;
const LOOK: Duration = Duration::from_secs(60);
/// A larger commit is none. Git reads each as a whole into the memory.
const LARGEST: &str = "64m";

struct Found {
    name: String,
    reason: Reason,
    id: String,
}

#[derive(Default)]
struct Marks {
    /// Where the files of the folder come from, and what that is called.
    head: Option<Found>,
    found: Vec<Found>,
    /// What came from a server, or went to one.
    elsewhere: Vec<String>,
    stashes: usize,
    /// Git keeps the histories of submodules there, also once their folders are gone.
    has_modules: bool,
}

struct Peeled {
    one: Found,
    commit: Option<String>,
    tree: Option<String>,
    has_new_files: bool,
}

impl Project {
    /// What the folder of a run holds when it ended, also in its git.
    pub(super) fn at_the_end(&self, folder: &Path, last: &Commit) -> Result<Snapshot> {
        let mut now = self.snapshot(folder, last, EDITS_LEAVE)?;
        let git = folder.join(".git");
        match self.put_aside(&git, last, &now.tree) {
            Ok(names) => now.left_out.other.extend(names),
            // Nobody knows what is in there, so it stays.
            Err(_) => now.left_out.other.push((".git".into(), Reason::Unreadable)),
        }
        Ok(now)
    }

    fn put_aside(&self, git: &Path, last: &Commit, tree: &str) -> Result<Vec<(String, Reason)>> {
        let Some(own) = Own::open(git)? else {
            return Ok(vec![]);
        };
        let mut marks = read(&own)?;
        let mut names = Vec::new();
        if marks.has_modules {
            names.push(("the submodules in its git".into(), Reason::Repository));
        }
        // Orchard's own copy has it. Mostly nothing is left after this.
        marks.found = self.not_here(marks.found, |one| Some(&one.id))?;
        let head: Vec<_> = marks.head.take().into_iter().collect();
        let head = self.not_here(head, |one| Some(&one.id))?.pop();
        if marks.found.is_empty() && head.is_none() {
            return Ok(names);
        }

        let with_its_objects = || {
            self.git()
                .set("core.commitGraph", "false")
                .env("GIT_ALLOC_LIMIT", LARGEST)
                .env(
                    "GIT_ALTERNATE_OBJECT_DIRECTORIES",
                    quoted(&git.join("objects")),
                )
        };
        let peeled = |to: &str, ids: &[&str]| {
            let ids: Vec<_> = ids.iter().map(|id| format!("{id}{to}")).collect();
            let ids: Vec<_> = ids.iter().map(String::as_str).collect();
            names_of(with_its_objects(), &ids)
        };
        let ids: Vec<_> = marks.found.iter().map(|one| &*one.id).collect();
        let (commits, trees) = (peeled("^{commit}", &ids)?, peeled("^{tree}", &ids)?);
        let has_new_files = peeled("^3^{commit}", &ids)?;
        let each = marks
            .found
            .into_iter()
            .zip(commits)
            .zip(trees)
            .zip(has_new_files);
        let each = each.map(|(((one, commit), tree), new)| Peeled {
            one,
            commit,
            tree,
            has_new_files: new.is_some(),
        });
        // A tag with words of its own is new here, but not the commit that it means.
        let each = self.not_here(each.collect(), |one| one.commit.as_deref())?;

        let elsewhere: Vec<_> = marks.elsewhere.iter().map(String::as_str).collect();
        let elsewhere = peeled("^{commit}", &elsewhere)?;
        let at = match &head {
            Some(head) => peeled("^{commit}", &[&head.id])?.pop().flatten(),
            None => None,
        };
        // Of all that they lead to, what the files do not come from. Such a commit shows itself.
        let commits = each.iter().filter_map(|one| one.commit.clone());
        let past = elsewhere.into_iter().flatten().chain(at.clone());
        let asked = commits.chain(past.map(|id| format!("^{id}")));
        let asked: String = asked.map(|id| id + "\n").collect();
        let outside = with_its_objects()
            .args(["rev-list", "--stdin", &format!("--max-count={COMMITS}")])
            .run_within(LOOK, asked.as_bytes())?;
        let outside = String::from_utf8_lossy(&outside).into_owned();
        let outside: HashSet<_> = outside.lines().collect();
        if outside.len() >= COMMITS {
            return failed("The git of the folder has too many commits");
        }

        // What the files were on the way. A branch that came over as one commit is not in the history.
        let ours = trees_behind(with_its_objects(), last.as_str())?;
        let mut before = ours.clone();
        if let Some(at) = &at {
            before.extend(trees_behind(with_its_objects(), at)?);
        }
        before.insert(tree.to_owned());

        let lost = |one: &Peeled| {
            let is_outside = one.commit.as_ref().is_none_or(|id| outside.contains(&**id));
            let is_saved = one.tree.as_ref().is_some_and(|tree| before.contains(tree));
            match one.one.reason {
                // New files are in a commit of their own. And if there are more, nobody can tell which one
                // the agent used.
                Reason::Stash => one.has_new_files || marks.stashes > 1 || !is_saved,
                _ => is_outside && !is_saved,
            }
        };
        let lost = each
            .into_iter()
            .filter(lost)
            .map(|one| (one.one.name, one.one.reason));
        names.extend(lost);
        if let (Some(head), Some(at)) = (head, &at) {
            // Then the files are still those from before the run, although it made commits.
            let is_unchanged = tree == self.tree(last)?;
            let its = peeled("^{tree}", &[at])?.pop().flatten();
            let is_new = its.is_none_or(|its| !ours.contains(&its));
            if is_unchanged && is_new && self.is_behind(with_its_objects(), last, at)? {
                names.push((head.name, head.reason));
            }
        }
        names.dedup();
        let more = names.len().saturating_sub(NAMED);
        names.truncate(NAMED);
        if more > 0 {
            names.push((format!("{more} more of these"), Reason::Branch));
        }
        Ok(names)
    }

    /// Those whose commit is not in Orchard's own copy, or that have none.
    fn not_here<T>(&self, all: Vec<T>, commit: impl Fn(&T) -> Option<&str>) -> Result<Vec<T>> {
        let asked: Vec<_> = all
            .iter()
            .map(|one| commit(one).unwrap_or("none"))
            .collect();
        let known = names_of(self.git(), &asked)?;
        let all = all.into_iter().zip(known);
        Ok(all
            .filter(|(_, known)| known.is_none())
            .map(|(one, _)| one)
            .collect())
    }

    /// Not by `rev-list`, which gives up early if the agent's commits have the date of a wrong clock.
    fn is_behind(&self, git: Git, last: &Commit, at: &str) -> Result<bool> {
        let output = git
            .args(["merge-base", "--is-ancestor", last.as_str(), at])
            .output_within(LOOK, b"")?;
        match output.status.code() {
            Some(0) => Ok(true),
            Some(1) => Ok(false),
            _ => failed("Git did not say what the commit of the folder comes from"),
        }
    }
}

/// The files of the newest commits behind this one, each time all of them as one ID.
fn trees_behind(git: Git, commit: &str) -> Result<HashSet<String>> {
    let said = git
        .args([
            "rev-list",
            "--format=%T",
            &format!("--max-count={MOST}"),
            commit,
        ])
        .run_within(LOOK, b"")?;
    let said = String::from_utf8_lossy(&said).into_owned();
    // Before each it says which commit it is of.
    Ok(said
        .lines()
        .filter(|line| is_id(line))
        .map(str::to_owned)
        .collect())
}

/// The full ID of each, and nothing for one that is not there.
fn names_of(git: Git, asked: &[&str]) -> Result<Vec<Option<String>>> {
    if asked.is_empty() {
        return Ok(vec![]);
    }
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

fn read(own: &Own) -> Result<Marks> {
    // Another way to keep references, which only git can read.
    if own.list("")?.iter().any(|(name, _)| name == "reftable") {
        return failed("The git of the folder keeps its references in another way");
    }
    let mut marks = Marks {
        has_modules: !own.list("modules")?.is_empty(),
        ..Marks::default()
    };
    let all = references(own)?;
    for (reference, id) in &all {
        let mut parts = reference.splitn(3, '/').skip(1);
        let (kind, rest) = (
            parts.next().unwrap_or_default(),
            parts.next().unwrap_or_default(),
        );
        // It only means another one, which is here too if it is a branch.
        if id.starts_with("ref: refs/heads/") || kind == "remotes" && id.starts_with("ref: ") {
            continue;
        }
        if !is_id(id) {
            return failed("A reference of the folder's git cannot be read");
        }
        let (name, reason) = match kind {
            "remotes" => {
                marks.elsewhere.push(id.clone());
                continue;
            }
            // Only the newest, and that is enough to keep all of them.
            "stash" => ("the stash of its git".into(), Reason::Stash),
            "heads" => (format!("the branch {rest} of its git"), Reason::Branch),
            "tags" => (format!("the tag {rest} of its git"), Reason::Branch),
            _ => (format!("the notes {rest} of its git"), Reason::Branch),
        };
        let id = id.clone();
        marks.found.push(Found { name, reason, id });
    }
    if all.contains_key("refs/stash") {
        let log = own.text("logs/refs/stash")?.unwrap_or_default();
        marks.stashes = log.lines().count().max(1);
    }
    // Git did this by itself, and brings them back once the agent ends what it began.
    for file in [
        "rebase-merge/autostash",
        "rebase-apply/autostash",
        "MERGE_AUTOSTASH",
    ] {
        let Some(id) = own.text(file)? else {
            continue;
        };
        let id = id.trim_end().to_owned();
        if !is_id(&id) {
            return failed("A stash of the folder's git cannot be read");
        }
        marks.stashes += 1;
        let (name, reason) = ("the stash of its git".into(), Reason::Stash);
        marks.found.push(Found { name, reason, id });
    }
    let fetched = own.text("FETCH_HEAD")?.unwrap_or_default();
    let fetched = fetched.lines().filter_map(|line| line.get(..40));
    marks
        .elsewhere
        .extend(fetched.filter(|id| is_id(id)).map(str::to_owned));

    let Some(at) = own.text("HEAD")? else {
        return failed("The git of the folder says nowhere where it stands");
    };
    let at = at.trim_end();
    marks.head = match at.strip_prefix("ref: refs/heads/") {
        // A branch without a commit has nothing yet.
        Some(branch) => all.get(&format!("refs/heads/{branch}")).map(|id| Found {
            name: format!("the branch {branch} of its git"),
            reason: Reason::Branch,
            id: id.clone(),
        }),
        None if is_id(at) => Some(of_no_branch(at)),
        None => return failed("The git of the folder does not say where it stands"),
    };
    let left = left_behind(own)?;
    marks.found.extend(left.iter().map(|id| of_no_branch(id)));
    match marks.found.len().max(marks.elsewhere.len()) > MOST {
        true => failed("The git of the folder has too many references"),
        false => Ok(marks),
    }
}

fn of_no_branch(id: &str) -> Found {
    Found {
        name: format!("the commit {} of its git", &id[..12]),
        reason: Reason::Commit,
        id: id.into(),
    }
}

/// Those that can hold work of the agent, or say what does not. Each with what its file says.
fn references(own: &Own) -> Result<BTreeMap<String, String>> {
    const KINDS: [&str; 4] = ["refs/heads", "refs/tags", "refs/notes", "refs/remotes"];
    let is_one = |name: &str| {
        let is_in = |kind: &&str| {
            name.strip_prefix(*kind)
                .is_some_and(|rest| rest.starts_with('/'))
        };
        name == "refs/stash" || KINDS.iter().any(is_in)
    };
    let mut all = BTreeMap::new();
    let packed = own.text("packed-refs")?.unwrap_or_default();
    for line in packed.lines().filter(|line| !line.starts_with(['#', '^'])) {
        let Some((id, name)) = line.split_once(' ').filter(|(id, _)| is_id(id)) else {
            return failed("The references of the folder's git cannot be read");
        };
        if is_one(name) {
            all.insert(name.to_owned(), id.to_owned());
        }
    }
    // One with a file of its own counts more than the same one in the list.
    let mut open: Vec<_> = KINDS.map(PathBuf::from).into();
    let mut files = vec![PathBuf::from("refs/stash")];
    while let Some(folder) = open.pop() {
        for (name, kind) in own.list(&folder)? {
            let place = folder.join(name);
            match kind == FileType::Directory {
                true => open.push(place),
                // Git was ended by force while it wrote this one, and does not count it either.
                false if place.extension() == Some(OsStr::new("lock")) => {}
                false => files.push(place),
            }
        }
        if files.len() + open.len() > MOST {
            return failed("The git of the folder has too many references");
        }
    }
    for file in files {
        if let Some(id) = own.text(&file)? {
            let name = shown(file.as_os_str().as_bytes());
            all.insert(name, id.trim_end().into());
        }
    }
    Ok(all)
}

/// Commits of no branch that the agent went away from. Only the log of each work folder names them. One
/// that was replaced, such as by `--amend`, is no loss and is not among them.
fn left_behind(own: &Own) -> Result<Vec<String>> {
    let mut commits = Vec::new();
    let others = own.list("worktrees")?.into_iter();
    let others = others.map(|(name, _)| Path::new("worktrees").join(name));
    for at in [PathBuf::new()].into_iter().chain(others) {
        let log = own.text(at.join("logs/HEAD"))?.unwrap_or_default();
        for line in log.lines() {
            let Some((ids, what)) = line.split_once('\t') else {
                continue;
            };
            let from = what.strip_prefix("checkout: moving from ");
            let from = from.and_then(|rest| rest.split(' ').next());
            // Else it is the name of a branch, which is still there or was deleted on purpose.
            let id = ids.split(' ').next().filter(|id| is_id(id));
            if let (true, Some(id)) = (from.is_some_and(is_id), id) {
                commits.push(id.to_owned());
            }
        }
        // The files of another work folder are not those that were saved.
        if !at.as_os_str().is_empty()
            && let Some(head) = own.text(at.join("HEAD"))?
            && is_id(head.trim_end())
        {
            commits.push(head.trim_end().to_owned());
        }
    }
    commits.sort_unstable();
    commits.dedup();
    Ok(commits)
}

/// The git of a run's folder, as files. Each step of a path is opened by itself, so that no link is
/// followed.
struct Own {
    git: OwnedFd,
    /// So many bytes it still reads.
    left: Cell<u64>,
}

impl Own {
    /// `None` if the agent removed it, and with it whatever it held.
    fn open(git: &Path) -> Result<Option<Self>> {
        let git = match rustix::fs::open(git, FOLDER, Mode::empty()) {
            Err(Errno::NOENT) => return Ok(None),
            git => git.map_err(io::Error::from)?,
        };
        let left = Cell::new(BYTES);
        let own = Self { git, left };
        match own.folder(Path::new("objects"))? {
            Some(_) => Ok(Some(own)),
            None => failed("The git of the folder has no objects"),
        }
    }

    /// `None` if nothing is there.
    fn folder(&self, path: &Path) -> io::Result<Option<OwnedFd>> {
        let mut at = rustix::fs::openat(&self.git, ".", FOLDER, Mode::empty())?;
        for part in path.components() {
            at = match rustix::fs::openat(&at, part.as_os_str(), FOLDER, Mode::empty()) {
                Err(Errno::NOENT) => return Ok(None),
                next => next?,
            };
        }
        Ok(Some(at))
    }

    fn list(&self, path: impl AsRef<Path>) -> Result<Vec<(OsString, FileType)>> {
        let Some(folder) = self.folder(path.as_ref())? else {
            return Ok(vec![]);
        };
        let mut all = Vec::new();
        for entry in Dir::read_from(&folder).map_err(io::Error::from)? {
            let entry = entry.map_err(io::Error::from)?;
            let name = entry.file_name().to_bytes();
            if matches!(name, b"." | b"..") {
                continue;
            }
            if all.len() > MOST {
                return failed("A folder in the git of the folder has too many entries");
            }
            // Not every disk says it above.
            let kind = match entry.file_type() {
                FileType::Unknown => {
                    let stat = rustix::fs::statat(&folder, name, AtFlags::SYMLINK_NOFOLLOW);
                    FileType::from_raw_mode(stat.map_err(io::Error::from)?.st_mode)
                }
                kind => kind,
            };
            all.push((OsString::from_vec(name.to_vec()), kind));
        }
        Ok(all)
    }

    /// `None` if there is no such file. A pipe keeps nobody waiting.
    fn text(&self, path: impl AsRef<Path>) -> Result<Option<String>> {
        const FILE: OFlags = OFlags::RDONLY
            .union(OFlags::NOFOLLOW)
            .union(OFlags::NONBLOCK)
            .union(OFlags::CLOEXEC);
        let path = path.as_ref();
        let around = path.parent().unwrap_or(Path::new(""));
        let (Some(name), Some(folder)) = (path.file_name(), self.folder(around)?) else {
            return Ok(None);
        };
        let file = match rustix::fs::openat(&folder, name, FILE, Mode::empty()) {
            Err(Errno::NOENT) => return Ok(None),
            file => File::from(file.map_err(io::Error::from)?),
        };
        if !file.metadata()?.is_file() {
            return failed("A file of the folder's git is none");
        }
        let most = self.left.get();
        let mut bytes = Vec::new();
        file.take(most + 1).read_to_end(&mut bytes)?;
        let Some(left) = most.checked_sub(bytes.len() as u64) else {
            return failed("The git of the folder has too much to read");
        };
        self.left.set(left);
        Ok(Some(String::from_utf8_lossy(&bytes).into_owned()))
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
