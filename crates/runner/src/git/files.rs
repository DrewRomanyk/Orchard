use std::{
    collections::{HashMap, HashSet},
    ffi::OsStr,
    fs::{self, File},
    io::{self, Read, Write},
    os::{fd::OwnedFd, unix::ffi::OsStrExt},
    path::{Component, Path, PathBuf},
};

use rustix::{
    fs::{AtFlags, Dir, FileType, Mode, OFlags},
    io::Errno,
};

use super::{Commit, Git, Project};
use crate::{
    claude_names::{is_another_spelling, is_forbidden},
    error::{Error, Result, failed, refused},
};

/// Larger files are left out of a save, and named.
const LARGEST: u64 = 50 * 1024 * 1024;
const LISTED: usize = 50;
/// Beyond what the project held before.
const MORE_BYTES: u64 = 200 * 1024 * 1024;
const MORE_FILES: usize = 20_000;
/// Counting lines reads the file into the memory. As much as the page shows of all changes
/// together.
const COUNTED: u64 = 2 * 1024 * 1024;
/// What a save leaves free on the disk.
pub const SAVES_LEAVE: u64 = 2 * 1024 * 1024 * 1024;
/// What is left free when the edits of a run that ended are kept. That needs little, and after it the
/// whole folder goes. If it waited for as much as a save, a full disk would stay full.
pub(super) const EDITS_LEAVE: u64 = 200 * 1024 * 1024;

/// The folder for what a worker makes only to show it, such as a screenshot. No save holds it: else a
/// picture of the result would change the commit that it is a picture of.
const TO_SHOW: &str = "--exclude=/.orchard-proof/";

/// What the folder holds and a save does not.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct LeftOut {
    /// Paths matched by a `.gitignore`, folders as one entry. At most 50 are named.
    pub ignored: Vec<String>,
    pub more_ignored: usize,
    /// Someone should look at these.
    pub other: Vec<(String, Reason)>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Reason {
    /// Its name differs from another only in letter case, and this disk holds one of them.
    SameName,
    /// It holds its own `.git`, whether git can use that or not. Neither its files nor its history are
    /// saved.
    Repository,
    /// A submodule with files in it. Only the commit it is pinned to is saved.
    Submodule,
    TooLarge,
    Unreadable,
    /// A socket, a pipe or a device, or a name that git allows no file to have.
    NotAFile,
    /// Empty and read-only at the top, as a sandbox puts it in the place of a file that a command
    /// must not make. A worker can have made it too.
    HoldsAPlace,
    /// A Mac or Windows can take its name for the settings of Claude Code.
    Steers,
    /// The agent's own stash in the git of the folder, see [`Project::at_the_end`].
    Stash,
    /// A branch or a tag there with commits that the files of the folder do not come from.
    Branch,
    /// A commit there that no branch has.
    Commit,
}

pub struct Snapshot {
    pub tree: String,
    pub left_out: LeftOut,
}

enum Found {
    File { mode: &'static str, size: u64 },
    Nothing,
    Folder,
    LeftOut(Reason),
}

pub(super) struct Entry {
    size: u64,
    pub mode: String,
    pub id: String,
}

impl Project {
    /// Without running git inside the folder. Git only lists names here. The bytes are read by us,
    /// never through a link, so a worker that swaps a folder for a link while this runs cannot make
    /// the Host read a file outside. So much stays free on the disk: `leaves`.
    pub(super) fn snapshot(&self, folder: &Path, last: &Commit, leaves: u64) -> Result<Snapshot> {
        let index = self.scratch("index");
        let stage = self.scratch("stage");
        let made = fs::create_dir(&stage)
            .map_err(Into::into)
            .and_then(|()| self.build(folder, last, &index, &stage, leaves));
        // Leftovers of a crash only take space. They are never read again.
        let _ = fs::remove_file(&index);
        let _ = fs::remove_dir_all(&stage);
        made
    }

    fn build(
        &self,
        folder: &Path,
        last: &Commit,
        index: &Path,
        stage: &Path,
        leaves: u64,
    ) -> Result<Snapshot> {
        let mut root = Root::open(folder)?;
        let before = self.entries(last)?;
        self.indexed(index)
            .args(["read-tree", last.as_str()])
            .run(b"")?;
        let (listed, _) = self.list(folder, index, &["--cached", "--others"])?;
        fs::remove_file(index)?;

        if split(&listed).count() > before.len() + MORE_FILES {
            return refused(format!("The folder has more than {MORE_FILES} new files"));
        }
        let disk = rustix::fs::statvfs(stage).map_err(io::Error::from)?;
        let held = before.values().map(|e| e.size).sum::<u64>();
        let mut allowed = held + MORE_BYTES;
        let free = disk.f_bavail * disk.f_frsize;
        // The files are written twice, once here and once by git.
        let mut room = free.saturating_sub(leaves) / 2;
        let (mut left_out, mut passed) = self.ignored(folder, last)?;
        let mut lines = Vec::new();
        let mut staged: Vec<(&[u8], &str)> = Vec::new();
        let mut names = Vec::new();
        let twins = Twins::among(before.keys());
        for path in split(&listed) {
            if !root.enter(path, &mut left_out) {
                continue;
            }
            let old = before.get(path);
            if twins.of(path) && !root.holds_both(path, &twins) {
                left_out.add(path, Reason::SameName);
                keep(&mut lines, path, old);
                continue;
            }
            if old.is_some_and(|e| e.mode == "160000") {
                match root.submodule(path) {
                    // Whatever took its place is read like any other file below.
                    Submodule::Replaced => {}
                    Submodule::Missing => continue,
                    Submodule::Empty => {
                        keep(&mut lines, path, old);
                        continue;
                    }
                    Submodule::Kept(reason) => {
                        left_out.add(path, reason);
                        keep(&mut lines, path, old);
                        continue;
                    }
                }
            }
            let name = staged.len().to_string();
            match root.copy(path, &stage.join(&name), old)? {
                Found::File { mode, size } => {
                    let Some(rest) = allowed.checked_sub(size) else {
                        return refused(format!(
                            "The files are more than {} MB larger than the last save",
                            MORE_BYTES / 1024 / 1024
                        ));
                    };
                    allowed = rest;
                    let Some(rest) = room.checked_sub(size) else {
                        return Err(Error::NoRoom(format!(
                            "The disk of this computer is nearly full. It has {} MB free",
                            free / 1024 / 1024
                        )));
                    };
                    room = rest;
                    names.extend_from_slice(stage.join(&name).as_os_str().as_bytes());
                    names.push(b'\n');
                    staged.push((path, mode));
                }
                Found::Nothing => {}
                Found::Folder if old.is_some() => {}
                Found::Folder => left_out.add(path, Reason::Repository),
                Found::LeftOut(reason) => {
                    left_out.add(path, reason);
                    keep(&mut lines, path, old);
                }
            }
        }
        let submodules = before.iter().filter(|(_, old)| old.mode == "160000");
        passed.extend(submodules.map(|(path, _)| path.clone()));
        root.find_more(&passed, &mut left_out);
        let ids = self
            .git()
            .args(["hash-object", "-w", "--no-filters", "--stdin-paths"])
            .word(&names)?;
        let ids: Vec<&str> = ids.lines().collect();
        if ids.len() != staged.len() {
            return failed("Git did not store every file");
        }
        let mut held = Vec::new();
        for ((path, mode), id) in staged.into_iter().zip(ids) {
            let old = before.get(path);
            let changed = old.is_none_or(|old| old.mode != mode || old.id != id);
            let top = path.split(|b| *b == b'/').next().unwrap_or(path);
            if changed && is_another_spelling(top) {
                left_out.add(path, Reason::Steers);
                keep(&mut lines, path, old);
                continue;
            }
            line(&mut lines, mode, id, path);
            held.push(path);
        }
        self.indexed(index)
            .args(["update-index", "-z", "--index-info"])
            .run(&lines)?;
        // Git leaves out a name that it cannot allow, and still says that all went well.
        let taken = self.indexed(index).args(["ls-files", "-z"]).run(b"")?;
        let taken: HashSet<&[u8]> = split(&taken).collect();
        for path in held.into_iter().filter(|path| !taken.contains(path)) {
            left_out.add(path, Reason::NotAFile);
        }
        let tree = self.indexed(index).args(["write-tree"]).word(b"")?;
        Ok(Snapshot { tree, left_out })
    }

    pub(super) fn indexed(&self, index: &Path) -> Git {
        self.git().env("GIT_INDEX_FILE", index)
    }

    /// The names git finds, and the folders it was not allowed to open.
    fn list(&self, folder: &Path, index: &Path, which: &[&str]) -> Result<(Vec<u8>, Vec<String>)> {
        // Only `.gitignore` files count. A private exclude list would hide edits unseen.
        let output = self
            .indexed(index)
            .env("GIT_WORK_TREE", folder)
            .args([
                "ls-files",
                "-z",
                "--exclude-per-directory=.gitignore",
                TO_SHOW,
            ])
            .args(which)
            .output(b"")?;
        let said = shown(&output.stderr);
        if !output.status.success() {
            return failed(format!("git: {}", said.trim()));
        }
        let closed = said
            .lines()
            .filter_map(|l| l.strip_prefix("warning: could not open directory '"))
            // The rest of a name with a line break stands in the next line.
            .map(|l| l.rsplit_once("': ").map_or(l, |(path, _)| path).to_owned())
            .collect();
        Ok((output.stdout, closed))
    }

    /// And the paths of all of them, as [`Root::find_more`] wants them.
    fn ignored(&self, folder: &Path, last: &Commit) -> Result<(LeftOut, HashSet<Vec<u8>>)> {
        let index = self.scratch("index");
        self.indexed(&index)
            .args(["read-tree", last.as_str()])
            .run(b"")?;
        let which = ["--others", "--ignored", "--directory"];
        let listed = self.list(folder, &index, &which);
        let _ = fs::remove_file(&index);
        let (listed, closed) = listed?;
        // What is made only to be shown is no loss.
        let shown_only = b".orchard-proof/";
        let paths = split(&listed).filter(|path| path != shown_only);
        let all = split(&listed).map(|path| path.strip_suffix(b"/").unwrap_or(path).to_vec());
        let left_out = LeftOut {
            ignored: paths.clone().take(LISTED).map(shown).collect(),
            more_ignored: paths.count().saturating_sub(LISTED),
            other: closed
                .into_iter()
                .map(|p| (p, Reason::Unreadable))
                .collect(),
        };
        Ok((left_out, all.collect()))
    }

    /// Named without its folders. No links, and none whose path a terminal would not show as it is.
    pub fn files_named(
        &self,
        commit: &Commit,
        wanted: impl Fn(&str) -> bool,
    ) -> Result<Vec<Named>> {
        let entries = self.entries(commit)?.into_iter();
        let files = entries.filter(|(_, entry)| entry.mode.starts_with("100"));
        let named = files.filter_map(|(path, entry)| {
            let path = String::from_utf8(path).ok()?;
            let name = path.rsplit('/').next().unwrap_or_default();
            let plain = !path.chars().any(char::is_control);
            (plain && wanted(name)).then_some(Named { path, id: entry.id })
        });
        Ok(named.collect())
    }

    /// The first of these places that is not in a commit, by its position. A line is one of the whole
    /// file. A link counts as the short text that git has of it.
    pub fn misplaced(
        &self,
        commit: &Commit,
        places: &[(String, Option<u64>)],
    ) -> Result<Option<(usize, Misplaced)>> {
        let entries = self.entries(commit)?;
        let mut long = HashMap::new();
        for (at, (path, line)) in places.iter().enumerate() {
            let entry = entries.get(path.as_bytes());
            // A submodule is no file.
            let Some(entry) =
                entry.filter(|entry| entry.mode.starts_with('1') && entry.mode != "160000")
            else {
                return Ok(Some((at, Misplaced::NoFile)));
            };
            let Some(line) = line else { continue };
            if entry.size > COUNTED {
                return Ok(Some((at, Misplaced::TooLarge)));
            }
            if !long.contains_key(&entry.id) {
                let bytes = self.git().args(["cat-file", "blob", &entry.id]).run(b"")?;
                long.insert(&entry.id, lines(&bytes));
            }
            let lines = long[&entry.id];
            if *line > lines {
                return Ok(Some((at, Misplaced::Ends(lines))));
            }
        }
        Ok(None)
    }

    pub(super) fn entries(&self, commit: &Commit) -> Result<HashMap<Vec<u8>, Entry>> {
        let listed = self
            .git()
            .args(["ls-tree", "-r", "-l", "-z", commit.as_str()])
            .run(b"")?;
        let mut entries = HashMap::new();
        for record in split(&listed) {
            let Some(tab) = record.iter().position(|b| *b == b'\t') else {
                return failed("Git listed a tree in an unknown form");
            };
            let head = String::from_utf8_lossy(&record[..tab]).into_owned();
            let mut words = head.split_whitespace();
            let (Some(mode), _, Some(id)) = (words.next(), words.next(), words.next()) else {
                return failed("Git listed a tree in an unknown form");
            };
            let entry = Entry {
                // A submodule has none.
                size: words.next().and_then(|s| s.parse().ok()).unwrap_or(0),
                mode: mode.into(),
                id: id.into(),
            };
            entries.insert(record[tab + 1..].to_vec(), entry);
        }
        Ok(entries)
    }
}

impl LeftOut {
    fn add(&mut self, path: &[u8], reason: Reason) {
        self.other.push((shown(path), reason));
    }
}

/// The last one needs no end of its own.
fn lines(bytes: &[u8]) -> u64 {
    let ends = bytes.iter().filter(|byte| **byte == b'\n').count() as u64;
    ends + u64::from(bytes.last().is_some_and(|last| *last != b'\n'))
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Misplaced {
    NoFile,
    /// It has only so many lines.
    Ends(u64),
    /// Nobody counted its lines.
    TooLarge,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Named {
    pub path: String,
    /// What git calls its content.
    pub id: String,
}

fn split(listed: &[u8]) -> impl Iterator<Item = &[u8]> + Clone {
    listed.split(|b| *b == 0).filter(|p| !p.is_empty())
}

/// Paths of a commit that differ only in letter case, at any level.
struct Twins(HashMap<String, HashSet<Vec<u8>>>);

impl Twins {
    fn among<'a>(paths: impl Iterator<Item = &'a Vec<u8>>) -> Self {
        let mut spellings: HashMap<String, HashSet<Vec<u8>>> = HashMap::new();
        for path in paths {
            for part in prefixes(path) {
                let known = spellings.entry(folded(part)).or_default();
                known.insert(part.to_vec());
            }
        }
        spellings.retain(|_, known| known.len() > 1);
        Self(spellings)
    }

    fn of(&self, path: &[u8]) -> bool {
        !self.0.is_empty() && prefixes(path).any(|part| self.0.contains_key(&folded(part)))
    }
}

/// `a`, `a/b` and `a/b/c` for `a/b/c`.
pub(super) fn prefixes(path: &[u8]) -> impl Iterator<Item = &[u8]> {
    let ends = path.iter().enumerate().filter(|(_, b)| **b == b'/');
    let ends = ends.map(|(at, _)| at).chain([path.len()]);
    ends.map(|end| &path[..end])
}

fn folded(path: &[u8]) -> String {
    String::from_utf8_lossy(path).to_lowercase()
}

pub fn shown(path: &[u8]) -> String {
    String::from_utf8_lossy(path).into_owned()
}

pub(super) fn line(lines: &mut Vec<u8>, mode: &str, id: &str, path: &[u8]) {
    lines.extend_from_slice(format!("{mode} {id}\t").as_bytes());
    lines.extend_from_slice(path);
    lines.push(0);
}

fn keep(lines: &mut Vec<u8>, path: &[u8], old: Option<&Entry>) {
    if let Some(old) = old {
        line(lines, &old.mode, &old.id, path);
    }
}

enum Submodule {
    Empty,
    Missing,
    Replaced,
    Kept(Reason),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum NotRead {
    /// It is not below the folder, or it is git's own.
    Elsewhere,
    /// Also if a link stands in for one of its folders.
    Missing,
    /// It is a link, or the same file has another name somewhere.
    Link,
    NotAFile,
    TooLarge,
    Unreadable,
}

/// One file of a worker's folder, by its path from there. Never through a link, and never more than
/// `most` bytes. The worker can still write to it meanwhile, so only these bytes are what it was.
pub fn read_file(folder: &Path, path: &str, most: u64) -> std::result::Result<Vec<u8>, NotRead> {
    let here = |part: &Component| *part != Component::CurDir;
    let path: PathBuf = Path::new(path).components().filter(here).collect();
    let path = path.as_path();
    let plain = |part: Component| match part {
        Component::Normal(name) => !name.eq_ignore_ascii_case(".git"),
        _ => false,
    };
    let (Some(name), true) = (path.file_name(), path.components().all(plain)) else {
        return Err(NotRead::Elsewhere);
    };
    let not_read = |error| match error {
        Errno::NOENT | Errno::NOTDIR | Errno::LOOP | Errno::NAMETOOLONG => NotRead::Missing,
        _ => NotRead::Unreadable,
    };
    let mut root = Root::open(folder).map_err(|_| NotRead::Unreadable)?;
    let stat = root.stat(path).map_err(not_read)?;
    match FileType::from_raw_mode(stat.st_mode) {
        FileType::RegularFile => {}
        FileType::Symlink => return Err(NotRead::Link),
        _ => return Err(NotRead::NotAFile),
    }
    let opened = root
        .parent(path)
        .and_then(|parent| rustix::fs::openat(parent, name, FILE, Mode::empty()));
    let file = File::from(opened.map_err(not_read)?);
    // Looked at again through the open file, because the name may have changed hands.
    let facts = file.metadata().map_err(|_| NotRead::Unreadable)?;
    if !facts.is_file() {
        return Err(NotRead::NotAFile);
    }
    if std::os::unix::fs::MetadataExt::nlink(&facts) > 1 || !is_still_named(&file) {
        return Err(NotRead::Link);
    }
    let mut bytes = Vec::new();
    let read = file.take(most + 1).read_to_end(&mut bytes);
    read.map_err(|_| NotRead::Unreadable)?;
    match bytes.len() as u64 > most {
        true => Err(NotRead::TooLarge),
        false => Ok(bytes),
    }
}

/// Whether the name that opened it is still there. Asked after the number of its names was one: then
/// that one is this. Else a second name of a file elsewhere could be gone by the time they are
/// counted. A Mac has no such answer, so there only the closed room stands before it.
#[cfg(target_os = "linux")]
fn is_still_named(file: &File) -> bool {
    use std::os::{fd::AsRawFd, unix::ffi::OsStrExt};
    let link = format!("/proc/self/fd/{}", file.as_raw_fd());
    let named = || {
        let name = fs::read_link(&link).ok()?;
        (!name.as_os_str().as_bytes().ends_with(b" (deleted)")).then_some(name)
    };
    let Some(name) = named() else { return false };
    // Linux counts a name less a moment before it takes the name away, and holds the folder until
    // both are done. So to list the folder waits for that.
    let listed = name.parent().and_then(|folder| fs::read_dir(folder).ok());
    let Some(mut listed) = listed else {
        return false;
    };
    _ = listed.next();
    named().is_some_and(|now| now == name)
}

#[cfg(not(target_os = "linux"))]
fn is_still_named(_: &File) -> bool {
    true
}

/// Whether the disk of this folder has so much room and enough besides.
pub fn has_room(folder: &Path, bytes: u64) -> io::Result<bool> {
    let disk = rustix::fs::statvfs(folder)?;
    Ok(disk.f_bavail * disk.f_frsize >= SAVES_LEAVE + bytes)
}

/// Read one step at a time so that no link is ever followed.
struct Root {
    root: OwnedFd,
    /// The folder of the last file, because files come sorted.
    near: Option<(PathBuf, OwnedFd)>,
    /// The names in each folder as they are spelled there. A Mac also finds `a` under `A`.
    names: HashMap<PathBuf, HashSet<Vec<u8>>>,
    entered: HashSet<PathBuf>,
}

const FOLDER: OFlags = OFlags::RDONLY
    .union(OFlags::DIRECTORY)
    .union(OFlags::NOFOLLOW)
    .union(OFlags::CLOEXEC);
const FILE: OFlags = OFlags::RDONLY
    .union(OFlags::NONBLOCK)
    .union(OFlags::NOFOLLOW)
    .union(OFlags::CLOEXEC);

impl Root {
    fn open(folder: &Path) -> Result<Self> {
        match rustix::fs::open(folder, FOLDER, Mode::empty()) {
            Ok(root) => Ok(Self {
                root,
                near: None,
                names: HashMap::new(),
                entered: HashSet::new(),
            }),
            Err(error) => refused(format!("The worker's folder cannot be read: {error}")),
        }
    }

    /// Names every folder on the way that holds its own `.git`. Returns whether the path itself
    /// is outside of all of them: what is in a `.git` is never a file of the project.
    fn enter(&mut self, path: &[u8], left_out: &mut LeftOut) -> bool {
        let path = Path::new(OsStr::from_bytes(path));
        for folder in path.ancestors().skip(1) {
            if folder.as_os_str().is_empty() || !self.entered.insert(folder.into()) {
                continue;
            }
            let git = folder.join(".git");
            let holds = self
                .parent(&git)
                .is_ok_and(|fd| rustix::fs::statat(fd, ".git", AtFlags::SYMLINK_NOFOLLOW).is_ok());
            if holds {
                left_out.add(folder.as_os_str().as_bytes(), Reason::Repository);
            }
        }
        !path
            .components()
            .any(|part| part.as_os_str().eq_ignore_ascii_case(".git"))
    }

    /// Names each folder with a `.git` that git said nothing of. It lists nothing of a repository that is
    /// damaged, and [`Root::enter`] sees only folders of files that it lists. Linux also tells `.GIT` from
    /// `.git`, and no save takes that name either. Nobody looks into what is `passed`.
    fn find_more(&mut self, passed: &HashSet<Vec<u8>>, left_out: &mut LeftOut) {
        let mut known: HashSet<_> = (left_out.other.iter())
            .map(|(path, _)| path.trim_end_matches('/').to_owned())
            .collect();
        let mut add = |path: &Path, reason| {
            let path = path.as_os_str().as_bytes();
            if known.insert(shown(path)) {
                left_out.add(path, reason);
            }
        };
        let mut open = vec![PathBuf::new()];
        while let Some(folder) = open.pop() {
            let is_top = folder.as_os_str().is_empty();
            let all = match self.parent(&folder.join("any")).and_then(with_kinds) {
                Ok(all) => all,
                // It is gone, or something else took its place.
                Err(Errno::NOENT | Errno::NOTDIR | Errno::LOOP) => continue,
                Err(_) => {
                    add(&folder, Reason::Unreadable);
                    continue;
                }
            };
            let mut inside = Vec::new();
            let mut is_repository = false;
            for (name, kind) in all {
                let is_folder = kind == FileType::Directory;
                let path = folder.join(OsStr::from_bytes(&name));
                if !name.eq_ignore_ascii_case(b".git") {
                    if is_folder && !passed.contains(path.as_os_str().as_bytes()) {
                        inside.push(path);
                    }
                    continue;
                }
                let is_its_own = is_top && name == b".git";
                // One without anything in it is no loss.
                let mut holds = || self.parent(&path.join("any")).and_then(entries);
                if is_its_own || is_folder && holds().is_ok_and(|all| all.is_empty()) {
                    continue;
                }
                add(if is_top { &path } else { &folder }, Reason::Repository);
                is_repository = !is_top;
            }
            // The whole folder is named, so nothing in it is lost without a word.
            if !is_repository {
                open.append(&mut inside);
            }
        }
    }

    fn parent(&mut self, path: &Path) -> std::result::Result<&OwnedFd, Errno> {
        let parent = path.parent().unwrap_or(Path::new(""));
        if parent.as_os_str().is_empty() {
            return Ok(&self.root);
        }
        if self.near.as_ref().is_none_or(|(at, _)| at != parent) {
            let mut fd = None;
            let mut at = PathBuf::new();
            for part in parent.components() {
                let from = fd.as_ref().unwrap_or(&self.root);
                let next = rustix::fs::openat(from, part.as_os_str(), FOLDER, Mode::empty())?;
                if !spelled(&mut self.names, from, &at, part.as_os_str())? {
                    return Err(Errno::NOENT);
                }
                at.push(part);
                fd = Some(next);
            }
            self.near = fd.map(|fd| (parent.to_path_buf(), fd));
        }
        Ok(self.near.as_ref().map_or(&self.root, |(_, fd)| fd))
    }

    /// The entry at a path, if it is there under exactly this name.
    fn stat(&mut self, path: &Path) -> std::result::Result<rustix::fs::Stat, Errno> {
        let name = path.file_name().ok_or(Errno::NOENT)?;
        self.parent(path)?;
        let folder = self
            .near
            .as_ref()
            .filter(|(at, _)| Some(&**at) == path.parent());
        let fd = folder.map_or(&self.root, |(_, fd)| fd);
        let stat = rustix::fs::statat(fd, name, AtFlags::SYMLINK_NOFOLLOW)?;
        let at = path.parent().unwrap_or(Path::new(""));
        match spelled(&mut self.names, fd, at, name)? {
            true => Ok(stat),
            false => Err(Errno::NOENT),
        }
    }

    /// Whether the disk really has every spelling the commit has on the way to this path.
    fn holds_both(&mut self, path: &[u8], twins: &Twins) -> bool {
        let known = prefixes(path).filter_map(|part| twins.0.get(&folded(part)));
        let all: Vec<&Vec<u8>> = known.flatten().collect();
        all.into_iter()
            .all(|p| self.stat(Path::new(OsStr::from_bytes(p))).is_ok())
    }

    fn copy(&mut self, path: &[u8], to: &Path, old: Option<&Entry>) -> Result<Found> {
        // Git lists a folder with its own `.git` as `name/`.
        if path.ends_with(b"/") {
            return Ok(Found::Folder);
        }
        let path = Path::new(OsStr::from_bytes(path));
        let Some(name) = path.file_name() else {
            return Ok(Found::Nothing);
        };
        let stat = match self.stat(path) {
            Ok(stat) => stat,
            Err(error) => return Ok(missing(error)),
        };
        match FileType::from_raw_mode(stat.st_mode) {
            FileType::RegularFile => self.copy_file(path, name, to, old),
            FileType::Symlink => self.copy_link(path, name, to),
            FileType::Directory => Ok(Found::Folder),
            _ => Ok(Found::LeftOut(Reason::NotAFile)),
        }
    }

    fn copy_file(
        &mut self,
        path: &Path,
        name: &OsStr,
        to: &Path,
        old: Option<&Entry>,
    ) -> Result<Found> {
        let opened = self
            .parent(path)
            .and_then(|parent| rustix::fs::openat(parent, name, FILE, Mode::empty()));
        let from = match opened {
            Ok(fd) => File::from(fd),
            Err(error) => return Ok(missing(error)),
        };
        // Looked at again through the open file, because the name may have changed hands.
        let facts = from.metadata()?;
        if !facts.is_file() {
            return Ok(Found::LeftOut(Reason::NotAFile));
        }
        // The sandbox only does it where nothing is. So one of its names that held something was
        // removed or emptied, and nobody can tell which. Any other that held something was emptied.
        if holds_a_place(path, &facts) {
            match (old.map(|old| old.size), is_forbidden(name.as_bytes())) {
                (None, true) => return Ok(Found::Nothing),
                (None, false) | (Some(1..), true) => {
                    return Ok(Found::LeftOut(Reason::HoldsAPlace));
                }
                (Some(0), _) | (Some(1..), false) => {}
            }
        }
        let mut copy = File::create_new(to)?;
        let copied = io::copy(&mut from.take(LARGEST + 1), &mut copy)?;
        if copied > LARGEST {
            // The next file gets this name.
            fs::remove_file(to)?;
            return Ok(Found::LeftOut(Reason::TooLarge));
        }
        let runs = std::os::unix::fs::PermissionsExt::mode(&facts.permissions()) & 0o100 != 0;
        let mode = if runs { "100755" } else { "100644" };
        Ok(Found::File { mode, size: copied })
    }

    fn copy_link(&mut self, path: &Path, name: &OsStr, to: &Path) -> Result<Found> {
        let target = self
            .parent(path)
            .and_then(|parent| rustix::fs::readlinkat(parent, name, Vec::new()));
        match target {
            Ok(target) => {
                File::create_new(to)?.write_all(target.as_bytes())?;
                let size = target.as_bytes().len() as u64;
                Ok(Found::File {
                    mode: "120000",
                    size,
                })
            }
            Err(error) => Ok(missing(error)),
        }
    }

    fn submodule(&mut self, path: &[u8]) -> Submodule {
        let path = Path::new(OsStr::from_bytes(path));
        let stat = match self.stat(path) {
            Ok(stat) => stat,
            Err(error) => {
                return match missing(error) {
                    Found::LeftOut(reason) => Submodule::Kept(reason),
                    _ => Submodule::Missing,
                };
            }
        };
        if FileType::from_raw_mode(stat.st_mode) != FileType::Directory {
            return Submodule::Replaced;
        }
        let names = self.parent(&path.join("x")).and_then(entries);
        match names {
            Ok(names) if names.is_empty() => Submodule::Empty,
            Ok(_) => Submodule::Kept(Reason::Submodule),
            Err(_) => Submodule::Kept(Reason::Unreadable),
        }
    }
}

/// Whether this looks like what bubblewrap puts in the place of a file that a command must not make.
/// It is there while the command runs, and longer if somebody ended that by force. Claude Code's
/// sandbox chooses the names, and a later version can have more than are known here.
fn holds_a_place(path: &Path, facts: &fs::Metadata) -> bool {
    let mode = std::os::unix::fs::PermissionsExt::mode(&facts.permissions()) & 0o7777;
    let at_the_top = path.components().count() == 1;
    cfg!(target_os = "linux") && at_the_top && facts.len() == 0 && mode == 0o444
}

fn entries(folder: &OwnedFd) -> std::result::Result<HashSet<Vec<u8>>, Errno> {
    Ok(with_kinds(folder)?
        .into_iter()
        .map(|(name, _)| name)
        .collect())
}

fn with_kinds(folder: &OwnedFd) -> std::result::Result<Vec<(Vec<u8>, FileType)>, Errno> {
    let mut all = Vec::new();
    for entry in Dir::read_from(folder)? {
        let entry = entry?;
        let name = entry.file_name().to_bytes();
        if matches!(name, b"." | b"..") {
            continue;
        }
        // Not every disk says it here.
        let kind = match entry.file_type() {
            FileType::Unknown => {
                let stat = rustix::fs::statat(folder, name, AtFlags::SYMLINK_NOFOLLOW)?;
                FileType::from_raw_mode(stat.st_mode)
            }
            kind => kind,
        };
        all.push((name.to_vec(), kind));
    }
    Ok(all)
}

/// Whether a name that was just found is also spelled like this. Two ways to write the same
/// accent count as the same name, because git and the disk can differ in that.
fn spelled(
    known: &mut HashMap<PathBuf, HashSet<Vec<u8>>>,
    folder: &OwnedFd,
    at: &Path,
    name: &OsStr,
) -> std::result::Result<bool, Errno> {
    if !known.contains_key(at) {
        known.insert(at.into(), entries(folder)?);
    }
    let names = &known[at];
    let other = || names.iter().any(|n| folded(n) == folded(name.as_bytes()));
    Ok(names.contains(name.as_bytes()) || !other())
}

fn missing(error: Errno) -> Found {
    match error {
        // A folder replaced by a file or a link no longer holds the files it had.
        Errno::NOENT | Errno::NOTDIR | Errno::LOOP => Found::Nothing,
        _ => Found::LeftOut(Reason::Unreadable),
    }
}
