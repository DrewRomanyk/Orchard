use std::{
    collections::HashMap,
    ffi::OsStr,
    fs::{self, File},
    io::{self, Read, Write},
    os::{fd::OwnedFd, unix::ffi::OsStrExt},
    path::{Path, PathBuf},
};

use rustix::{
    fs::{AtFlags, Dir, FileType, Mode, OFlags},
    io::Errno,
};

use super::{Commit, Git, Project};
use crate::error::{Result, failed, refused};

/// Larger files are left out of a save, and named.
const LARGEST: u64 = 50 * 1024 * 1024;
const LISTED: usize = 50;

/// What the folder holds and a save does not.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct LeftOut {
    /// Paths matched by a `.gitignore`, folders as one entry. At most 50 are named.
    pub ignored: Vec<String>,
    pub more_ignored: usize,
    /// Everything else, which someone should look at.
    pub other: Vec<(String, Reason)>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Reason {
    /// It holds its own `.git`. Neither its files nor its history are saved.
    Repository,
    /// A submodule with files in it. Only the commit it is pinned to is saved.
    Submodule,
    TooLarge,
    Unreadable,
    /// A socket, a pipe or a device.
    NotAFile,
}

pub struct Snapshot {
    pub tree: String,
    pub left_out: LeftOut,
}

/// What one path in the folder holds right now.
enum Found {
    File { mode: &'static str },
    Nothing,
    Folder,
    LeftOut(Reason),
}

struct Entry {
    mode: String,
    id: String,
}

impl Project {
    /// Turns the folder into a tree without running git inside it. Git only lists names here.
    /// The bytes are read by us, never through a link, so a worker that swaps a folder for a
    /// link while this runs cannot make the Host read a file outside.
    pub(super) fn snapshot(&self, folder: &Path, last: &Commit) -> Result<Snapshot> {
        let index = self.scratch("index");
        let stage = self.scratch("stage");
        let made = fs::create_dir(&stage)
            .map_err(Into::into)
            .and_then(|()| self.build(folder, last, &index, &stage));
        // Leftovers of a crash only take space. They are never read again.
        let _ = fs::remove_file(&index);
        let _ = fs::remove_dir_all(&stage);
        made
    }

    fn build(&self, folder: &Path, last: &Commit, index: &Path, stage: &Path) -> Result<Snapshot> {
        let mut root = Root::open(folder)?;
        let before = self.entries(last)?;
        self.indexed(index)
            .args(["read-tree", last.as_str()])
            .run(b"")?;
        let (listed, _) = self.list(folder, index, &["--cached", "--others"])?;
        fs::remove_file(index)?;

        let mut left_out = self.ignored(folder, last)?;
        let mut lines = Vec::new();
        let mut staged: Vec<(&[u8], &str)> = Vec::new();
        let mut names = Vec::new();
        for path in split(&listed) {
            if root.enters_repository(path) {
                left_out.add(parent(path), Reason::Repository);
            }
            let old = before.get(path);
            if old.is_some_and(|e| e.mode == "160000") {
                match root.folder_is_empty(path)? {
                    None => continue,
                    Some(true) => {}
                    Some(false) => left_out.add(path, Reason::Submodule),
                }
                keep(&mut lines, path, old);
                continue;
            }
            let name = staged.len().to_string();
            match root.copy(path, &stage.join(&name))? {
                Found::File { mode } => {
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
        let ids = self
            .git()
            .args(["hash-object", "-w", "--no-filters", "--stdin-paths"])
            .word(&names)?;
        let ids: Vec<&str> = ids.lines().collect();
        if ids.len() != staged.len() {
            return failed("Git did not store every file");
        }
        for ((path, mode), id) in staged.iter().zip(ids) {
            line(&mut lines, mode, id, path);
        }
        self.indexed(index)
            .args(["update-index", "-z", "--index-info"])
            .run(&lines)?;
        let tree = self.indexed(index).args(["write-tree"]).word(b"")?;
        Ok(Snapshot { tree, left_out })
    }

    fn indexed(&self, index: &Path) -> Git {
        self.git().env("GIT_INDEX_FILE", index)
    }

    /// The names git finds, and the folders it was not allowed to open.
    fn list(&self, folder: &Path, index: &Path, which: &[&str]) -> Result<(Vec<u8>, Vec<String>)> {
        // Only `.gitignore` files count. A private exclude list would hide edits unseen.
        let output = self
            .indexed(index)
            .env("GIT_WORK_TREE", folder)
            .args(["ls-files", "-z", "--exclude-per-directory=.gitignore"])
            .args(which)
            .output(b"")?;
        let said = shown(&output.stderr);
        if !output.status.success() {
            return failed(format!("git: {}", said.trim()));
        }
        let closed = said
            .lines()
            .filter_map(|l| l.strip_prefix("warning: could not open directory '"))
            .filter_map(|l| l.split_once("': ").map(|(path, _)| path.to_owned()))
            .collect();
        Ok((output.stdout, closed))
    }

    fn ignored(&self, folder: &Path, last: &Commit) -> Result<LeftOut> {
        let index = self.scratch("index");
        self.indexed(&index)
            .args(["read-tree", last.as_str()])
            .run(b"")?;
        let which = ["--others", "--ignored", "--directory"];
        let listed = self.list(folder, &index, &which);
        let _ = fs::remove_file(&index);
        let (listed, closed) = listed?;
        let paths = split(&listed);
        Ok(LeftOut {
            ignored: paths.clone().take(LISTED).map(shown).collect(),
            more_ignored: paths.count().saturating_sub(LISTED),
            other: closed
                .into_iter()
                .map(|p| (p, Reason::Unreadable))
                .collect(),
        })
    }

    fn entries(&self, commit: &Commit) -> Result<HashMap<Vec<u8>, Entry>> {
        let listed = self
            .git()
            .args(["ls-tree", "-r", "-z", commit.as_str()])
            .run(b"")?;
        let mut entries = HashMap::new();
        for record in split(&listed) {
            let Some(tab) = record.iter().position(|b| *b == b'\t') else {
                return failed("Git listed a tree in an unknown form");
            };
            let head = String::from_utf8_lossy(&record[..tab]).into_owned();
            let mut words = head.split(' ');
            let (Some(mode), _, Some(id)) = (words.next(), words.next(), words.next()) else {
                return failed("Git listed a tree in an unknown form");
            };
            let entry = Entry {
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

fn split(listed: &[u8]) -> impl Iterator<Item = &[u8]> + Clone {
    listed.split(|b| *b == 0).filter(|p| !p.is_empty())
}

fn parent(path: &[u8]) -> &[u8] {
    let cut = path.iter().rposition(|b| *b == b'/');
    &path[..cut.unwrap_or(0)]
}

pub fn shown(path: &[u8]) -> String {
    String::from_utf8_lossy(path).into_owned()
}

fn line(lines: &mut Vec<u8>, mode: &str, id: &str, path: &[u8]) {
    lines.extend_from_slice(format!("{mode} {id}\t").as_bytes());
    lines.extend_from_slice(path);
    lines.push(0);
}

fn keep(lines: &mut Vec<u8>, path: &[u8], old: Option<&Entry>) {
    if let Some(old) = old {
        line(lines, &old.mode, &old.id, path);
    }
}

/// The worker's folder, read one step at a time so that no link is ever followed.
struct Root {
    root: OwnedFd,
    /// The folder of the last file, because files come sorted.
    near: Option<(PathBuf, OwnedFd)>,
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
            Ok(root) => Ok(Self { root, near: None }),
            Err(error) => refused(format!("The worker's folder cannot be read: {error}")),
        }
    }

    /// Whether this path is the first one seen in a folder with its own `.git`.
    fn enters_repository(&mut self, path: &[u8]) -> bool {
        let path = Path::new(OsStr::from_bytes(path));
        let Some(parent) = path.parent().filter(|p| !p.as_os_str().is_empty()) else {
            return false;
        };
        if self.near.as_ref().is_some_and(|(at, _)| at == parent) {
            return false;
        }
        self.parent(path)
            .is_ok_and(|fd| rustix::fs::statat(fd, ".git", AtFlags::SYMLINK_NOFOLLOW).is_ok())
    }

    fn parent(&mut self, path: &Path) -> std::result::Result<&OwnedFd, Errno> {
        let parent = path.parent().unwrap_or(Path::new(""));
        if parent.as_os_str().is_empty() {
            return Ok(&self.root);
        }
        if self.near.as_ref().is_none_or(|(at, _)| at != parent) {
            let mut fd = None;
            for part in parent.components() {
                let from = fd.as_ref().unwrap_or(&self.root);
                let next = rustix::fs::openat(from, part.as_os_str(), FOLDER, Mode::empty())?;
                fd = Some(next);
            }
            self.near = fd.map(|fd| (parent.to_path_buf(), fd));
        }
        Ok(self.near.as_ref().map_or(&self.root, |(_, fd)| fd))
    }

    fn copy(&mut self, path: &[u8], to: &Path) -> Result<Found> {
        // Git lists a folder with its own `.git` as `name/`.
        if path.ends_with(b"/") {
            return Ok(Found::Folder);
        }
        let path = Path::new(OsStr::from_bytes(path));
        let Some(name) = path.file_name() else {
            return Ok(Found::Nothing);
        };
        let found = self
            .parent(path)
            .and_then(|parent| rustix::fs::statat(parent, name, AtFlags::SYMLINK_NOFOLLOW));
        let stat = match found {
            Ok(stat) => stat,
            Err(error) => return Ok(missing(error)),
        };
        match FileType::from_raw_mode(stat.st_mode) {
            FileType::RegularFile => self.copy_file(path, name, to),
            FileType::Symlink => self.copy_link(path, name, to),
            FileType::Directory => Ok(Found::Folder),
            _ => Ok(Found::LeftOut(Reason::NotAFile)),
        }
    }

    fn copy_file(&mut self, path: &Path, name: &OsStr, to: &Path) -> Result<Found> {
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
        let mut copy = File::create_new(to)?;
        let copied = io::copy(&mut from.take(LARGEST + 1), &mut copy)?;
        if copied > LARGEST {
            return Ok(Found::LeftOut(Reason::TooLarge));
        }
        let runs = std::os::unix::fs::PermissionsExt::mode(&facts.permissions()) & 0o100 != 0;
        let mode = if runs { "100755" } else { "100644" };
        Ok(Found::File { mode })
    }

    fn copy_link(&mut self, path: &Path, name: &OsStr, to: &Path) -> Result<Found> {
        let target = self
            .parent(path)
            .and_then(|parent| rustix::fs::readlinkat(parent, name, Vec::new()));
        match target {
            Ok(target) => {
                File::create_new(to)?.write_all(target.as_bytes())?;
                Ok(Found::File { mode: "120000" })
            }
            Err(error) => Ok(missing(error)),
        }
    }

    /// `None` when there is no such folder.
    fn folder_is_empty(&mut self, path: &[u8]) -> Result<Option<bool>> {
        let path = Path::new(OsStr::from_bytes(path)).join("x");
        let Ok(fd) = self.parent(&path) else {
            return Ok(None);
        };
        let entries = Dir::read_from(fd).map_err(io::Error::from)?;
        for entry in entries {
            let entry = entry.map_err(io::Error::from)?;
            if !matches!(entry.file_name().to_bytes(), b"." | b"..") {
                return Ok(Some(false));
            }
        }
        Ok(Some(true))
    }
}

fn missing(error: Errno) -> Found {
    match error {
        // A folder replaced by a file or a link no longer holds the files it had.
        Errno::NOENT | Errno::NOTDIR | Errno::LOOP => Found::Nothing,
        _ => Found::LeftOut(Reason::Unreadable),
    }
}
