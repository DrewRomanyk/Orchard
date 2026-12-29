//! What lies only in the git of a run's folder when the run ended, because its agent put it aside there:
//! a stash, another branch, a commit of no branch. No save has it, and it would go with the folder.
//!
//! What the agent went on from is no loss: the files of the folder come from there, and they are saved. Nor
//! is what a server has, or what a tool keeps for itself, such as T3 Code under `refs/t3`. Or every folder
//! would stay. A repository in another folder of this computer is no server: it can go as this one does.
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
    time::{Duration, Instant},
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

/// Of all its lists, logs and settings together. A git that somebody worked in by hand has much less.
const BYTES: u64 = 8 * 1024 * 1024;
/// Branches, tags and commits, but not what a tool keeps for itself. Also what its folders hold together.
const MOST: usize = 20_000;
/// Folders in folders of references. Each is opened from the top.
const DEEP: usize = 64;
const NAMED: usize = 20;
/// To go through. Each takes a line of git's answer.
const COMMITS: usize = 1_000_000;
/// For everything that git is asked here.
const LOOK: Duration = Duration::from_secs(60);
/// A larger commit is none. Git reads each as a whole into the memory, and keeps each that it is asked
/// about. So it is asked about a few at once, and for a walk only if all together are not too large.
const LARGEST: &str = "4m";
const AT_ONCE: usize = 50;
const TOGETHER: u64 = 64 * 1024 * 1024;
/// For its table of a million commits.
const TABLE: &str = "64m";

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
        let asks = Asks {
            project: self,
            objects: quoted(&git.join("objects")),
            until: Instant::now() + LOOK,
        };
        let mut marks = read(&own, &asks)?;
        let mut names = Vec::new();
        if marks.has_modules {
            names.push(("the submodules in its git".into(), Reason::Repository));
        }
        // Orchard's own copy has it. Mostly nothing is left after this.
        marks.found = asks.not_here(marks.found, |one| Some(&one.id))?;
        let head: Vec<_> = marks.head.take().into_iter().collect();
        let head = asks.not_here(head, |one| Some(&one.id))?.pop();
        if marks.found.is_empty() && head.is_none() {
            return Ok(names);
        }

        let ids: Vec<_> = marks.found.iter().map(|one| &*one.id).collect();
        let commits = asks.peeled("^{commit}", &ids)?;
        let trees = asks.peeled("^{tree}", &ids)?;
        let new_files = asks.peeled("^3^{commit}", &ids)?;
        let mut together: u64 = commits.iter().flatten().map(|(_, size)| size).sum();
        let each = marks.found.into_iter().zip(commits).zip(trees);
        let each = each
            .zip(new_files)
            .map(|(((one, commit), tree), new)| Peeled {
                one,
                commit: commit.map(|(id, _)| id),
                tree: tree.map(|(id, _)| id),
                has_new_files: new.is_some(),
            });
        // A tag with words of its own is new here, but not the commit that it means.
        let each = asks.not_here(each.collect(), |one| one.commit.as_deref())?;

        let elsewhere: Vec<_> = marks.elsewhere.iter().map(String::as_str).collect();
        let elsewhere = asks.peeled("^{commit}", &elsewhere)?;
        let at = match &head {
            Some(head) => asks.peeled("^{commit}", &[&head.id])?.pop().flatten(),
            None => None,
        };
        let past: Vec<_> = elsewhere.into_iter().flatten().chain(at.clone()).collect();
        together += past.iter().map(|(_, size)| size).sum::<u64>();
        if together > TOGETHER {
            return failed("The commits in the git of the folder are too large");
        }
        // Of all that they lead to, what the files do not come from. Such a commit shows itself.
        let commits = each.iter().filter_map(|one| one.commit.clone());
        let past = past.into_iter().map(|(id, _)| format!("^{id}"));
        let asked: String = commits.chain(past).map(|id| id + "\n").collect();
        let outside = asks.with_its_objects(TABLE).args([
            "rev-list",
            "--stdin",
            &format!("--max-count={COMMITS}"),
        ]);
        let outside = asks.answer(outside, asked.as_bytes())?;
        let outside: HashSet<_> = outside.lines().collect();
        if outside.len() >= COMMITS {
            return failed("The git of the folder has too many commits");
        }

        // What the files were on the way. A branch that came over as one commit is not in the history.
        let ours = asks.trees_behind(last.as_str())?;
        let its = match &at {
            Some((at, _)) => asks.trees_behind(at)?,
            None => HashSet::new(),
        };
        let is_saved = |one: &String| one == tree || ours.contains(one) || its.contains(one);

        let lost = |one: &Peeled| {
            let is_outside = one.commit.as_ref().is_none_or(|id| outside.contains(&**id));
            let is_saved = one.tree.as_ref().is_some_and(is_saved);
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
        if let (Some(head), Some((at, _))) = (head, &at) {
            // Then the files are still those from before the run, although it made commits.
            let is_unchanged = tree == self.tree(last)?;
            let tree = asks.peeled("^{tree}", &[at])?.pop().flatten();
            let is_new = tree.is_none_or(|(tree, _)| !ours.contains(&tree));
            if is_unchanged && is_new && asks.comes_from(at, last)? {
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
}

/// Orchard's own git, which knows the objects of the folder too if it is asked with them.
struct Asks<'a> {
    project: &'a Project,
    objects: OsString,
    until: Instant,
}

impl Asks<'_> {
    fn with_its_objects(&self, largest: &str) -> Git {
        let git = self.project.git().set("core.commitGraph", "false");
        git.env("GIT_ALLOC_LIMIT", largest)
            .env("GIT_ALTERNATE_OBJECT_DIRECTORIES", &self.objects)
    }

    fn answer(&self, git: Git, input: &[u8]) -> Result<String> {
        let left = self.until.saturating_duration_since(Instant::now());
        let said = git.run_within(left, input)?;
        Ok(String::from_utf8_lossy(&said).into_owned())
    }

    /// The full ID of each and how large it is, and nothing for one that is not there.
    fn names(&self, git: Git, asked: &str) -> Result<Vec<Option<(String, u64)>>> {
        let git = git.args(["cat-file", "--batch-check=%(objectname) %(objectsize)"]);
        let said = self.answer(git, asked.as_bytes())?;
        let one = |line: &str| {
            let (id, size) = line.split_once(' ').filter(|(id, _)| is_id(id))?;
            Some((id.to_owned(), size.parse().ok()?))
        };
        let all: Vec<_> = said.lines().map(one).collect();
        match all.len() == asked.lines().count() {
            true => Ok(all),
            false => failed("Git did not say which commits it knows"),
        }
    }

    /// What each means `to` git, such as the commit of a tag.
    fn peeled(&self, to: &str, ids: &[&str]) -> Result<Vec<Option<(String, u64)>>> {
        let mut all = Vec::new();
        for some in ids.chunks(AT_ONCE) {
            let asked: String = some.iter().map(|id| format!("{id}{to}\n")).collect();
            all.extend(self.names(self.with_its_objects(LARGEST), &asked)?);
        }
        Ok(all)
    }

    /// Those whose commit is not in Orchard's own copy, or that have none.
    fn not_here<T>(&self, all: Vec<T>, commit: impl Fn(&T) -> Option<&str>) -> Result<Vec<T>> {
        let lines = all
            .iter()
            .map(|one| format!("{}\n", commit(one).unwrap_or("none")));
        let asked: String = lines.collect();
        let known = self.names(self.project.git(), &asked)?;
        let all = all.into_iter().zip(known);
        Ok(all
            .filter(|(_, known)| known.is_none())
            .map(|(one, _)| one)
            .collect())
    }

    /// What the files were at the newest commits behind this one, each time all of them as one ID.
    fn trees_behind(&self, commit: &str) -> Result<HashSet<String>> {
        let git = self.with_its_objects(LARGEST).args([
            "rev-list",
            "--format=%T",
            &format!("--max-count={MOST}"),
            commit,
        ]);
        let said = self.answer(git, b"")?;
        // Before each it says which commit it is of.
        let trees = said.lines().filter(|line| is_id(line));
        Ok(trees.map(str::to_owned).collect())
    }

    /// Goes through the whole history, because a wrong clock misleads git if it may stop earlier. If that
    /// is too long, nobody knows, and then it counts as so.
    fn comes_from(&self, commit: &str, last: &Commit) -> Result<bool> {
        let most = format!("--max-count={COMMITS}");
        let git = self
            .with_its_objects(TABLE)
            .args(["rev-list", &most, commit]);
        let said = self.answer(git, b"")?;
        let is_there = said.lines().any(|one| one == last.as_str());
        Ok(is_there || said.lines().count() >= COMMITS)
    }

    /// The remotes that are on a network, by their names. None if a setting can send git elsewhere.
    fn servers(&self, settings: &str) -> Result<Vec<String>> {
        let git = self.project.git();
        // It opens no other file that these name.
        let git = git.args(["config", "--file", "-", "--list", "--null"]);
        let mut all = BTreeMap::new();
        for one in self.answer(git, settings.as_bytes())?.split('\0') {
            let (key, value) = one.split_once('\n').unwrap_or((one, ""));
            let of = |kind: &str, ends: [&str; 2]| {
                let rest = key.strip_prefix(kind)?;
                ends.iter().find_map(|end| rest.strip_suffix(end))
            };
            let base = of("url.", [".insteadof", ".pushinsteadof"]);
            if key.starts_with("include") || base.is_some_and(|base| !is_on_a_network(base)) {
                return Ok(vec![]);
            }
            if let Some(name) = of("remote.", [".url", ".pushurl"]) {
                *all.entry(name.to_owned()).or_insert(true) &= is_on_a_network(value);
            }
        }
        let all = all.into_iter().filter(|(_, is_server)| *is_server);
        Ok(all.map(|(name, _)| name).collect())
    }
}

/// Git takes `name:path` for another computer, too, if no `/` comes before the colon.
fn is_on_a_network(from: &str) -> bool {
    let known = ["https://", "http://", "ssh://", "git://"];
    let (start, rest) = from.split_once(':').unwrap_or_default();
    known.iter().any(|kind| from.starts_with(kind))
        || !start.is_empty()
            && !start.contains('/')
            && !rest.starts_with(':')
            && !rest.starts_with("//")
}

fn read(own: &Own, asks: &Asks) -> Result<Marks> {
    // Another way to keep references, which only git can read.
    if own.list("")?.iter().any(|(name, _)| name == "reftable") {
        return failed("The git of the folder keeps its references in another way");
    }
    let mut marks = Marks {
        has_modules: !own.list("modules")?.is_empty(),
        ..Marks::default()
    };
    let all = references(own)?;
    let servers = match all.keys().any(|name| name.starts_with("refs/remotes/")) {
        true => asks.servers(&own.text("config")?.unwrap_or_default())?,
        false => vec![],
    };
    let is_a_servers = |rest: &str| {
        let mut names = servers.iter().filter_map(|name| rest.strip_prefix(&**name));
        names.any(|rest| rest.starts_with('/'))
    };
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
            "remotes" if is_a_servers(rest) => {
                marks.elsewhere.push(id.clone());
                continue;
            }
            "remotes" => (format!("the branch {rest} of its git"), Reason::Branch),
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

    let mut left = Vec::new();
    for line in own.text("FETCH_HEAD")?.unwrap_or_default().lines() {
        let Some((id, of)) = line.split_once('\t').filter(|(id, _)| is_id(id)) else {
            return failed("What the folder's git fetched cannot be read");
        };
        // Such as `not-for-merge`, and then `branch 'main' of https://…` or only from where.
        let of = of.rsplit('\t').next().unwrap_or_default();
        let from = of.split_once("' of ").map_or(of, |(_, from)| from);
        match is_on_a_network(from) {
            true => marks.elsewhere.push(id.into()),
            false => left.push(id.to_owned()),
        }
    }
    let others = own.list("worktrees")?.into_iter();
    let others = others.map(|(name, _)| Path::new("worktrees").join(name));
    for at in [PathBuf::new()].into_iter().chain(others) {
        left_behind(own, &at, &mut left, &mut marks)?;
    }
    left.sort_unstable();
    left.dedup();
    // It has a better name already.
    let named = marks.found.iter().chain(&marks.head);
    let named: HashSet<_> = named.map(|one| one.id.clone()).collect();
    let left = left.iter().filter(|id| !named.contains(*id));
    marks.found.extend(left.map(|id| of_no_branch(id)));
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
        if folder.components().count() > DEEP {
            return failed("The folders of the references are too deep");
        }
        for (name, kind) in own.list(&folder)? {
            let place = folder.join(name);
            match kind == FileType::Directory {
                true => open.push(place),
                // Git was ended by force while it wrote this one, and does not count it either.
                false if place.extension() == Some(OsStr::new("lock")) => {}
                false => files.push(place),
            }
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

/// What a work folder of this git, whose files are `at` this place, holds of its own. That is what git put
/// aside by itself and brings back once the agent ends what it began, and commits of no branch. Only the
/// log names those that the agent went away from. One that was replaced, such as by `--amend`, is no loss
/// and is not among them.
fn left_behind(own: &Own, at: &Path, left: &mut Vec<String>, marks: &mut Marks) -> Result<()> {
    let id_in = |file: &str| match own.text(at.join(file))? {
        Some(id) if is_id(id.trim_end()) => Ok(Some(id.trim_end().to_owned())),
        Some(_) => failed("What the folder's git put aside cannot be read"),
        None => Ok(None),
    };
    for file in [
        "rebase-merge/autostash",
        "rebase-apply/autostash",
        "MERGE_AUTOSTASH",
    ] {
        if let Some(id) = id_in(file)? {
            marks.stashes += 1;
            let (name, reason) = ("the stash of its git".into(), Reason::Stash);
            marks.found.push(Found { name, reason, id });
        }
    }
    // What a rebase replaces. Until it ended, nobody knows if it does.
    left.extend(id_in("rebase-merge/orig-head")?);
    left.extend(id_in("rebase-apply/orig-head")?);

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
            left.push(id.to_owned());
        }
    }
    // The files of another work folder are not those that were saved.
    if !at.as_os_str().is_empty()
        && let Some(head) = own.text(at.join("HEAD"))?
        && is_id(head.trim_end())
    {
        left.push(head.trim_end().to_owned());
    }
    Ok(())
}

/// The git of a run's folder, as files. Each step of a path is opened by itself, so that no link is
/// followed.
struct Own {
    git: OwnedFd,
    /// So many bytes it still reads, and so many entries of its folders.
    left: Cell<u64>,
    entries: Cell<usize>,
}

impl Own {
    /// `None` if the agent removed it, and with it whatever it held.
    fn open(git: &Path) -> Result<Option<Self>> {
        let git = match rustix::fs::open(git, FOLDER, Mode::empty()) {
            Err(Errno::NOENT) => return Ok(None),
            git => git.map_err(io::Error::from)?,
        };
        let left = Cell::new(BYTES);
        let entries = Cell::new(MOST);
        let own = Self { git, left, entries };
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
            let Some(left) = self.entries.get().checked_sub(1) else {
                return failed("The folders in the git of the folder have too many entries");
            };
            self.entries.set(left);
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
