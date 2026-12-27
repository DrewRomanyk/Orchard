use std::{
    ffi::{CStr, OsStr, OsString},
    io::{self, Write},
    os::{
        fd::{AsFd, BorrowedFd, OwnedFd},
        unix::ffi::OsStrExt,
    },
    path::Path,
    process::Stdio,
};

use rustix::fs::{AtFlags, CWD, Dir, FileType, Mode, OFlags, fstat, openat, statat};

use crate::group::spawning;

/// What can keep the owner's own programs from deleting a file.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum Lock {
    /// The rights of the folder that it is in.
    Mode,
    /// On macOS also flags and access lists. Undoing those takes two programs for each folder.
    Any,
}

struct Entry {
    name: OsString,
    number: u64,
    /// `None` if the disk does not say, or if this file has more names or may have. One of them
    /// can be the owner's, outside. Folders have only one.
    kind: Option<FileType>,
}

impl Entry {
    fn is_folder(&self) -> bool {
        self.kind == Some(FileType::Directory)
    }
}

/// Gives back the right to delete what is at a path and all below it. Does what it can: whoever
/// asks tries to delete it next. Goes one step at a time and through no link.
pub(super) fn unlock(path: &Path, lock: Lock) -> io::Result<()> {
    let (parent, entry) = find(path)?;
    if lock == Lock::Any {
        free(parent.as_fd(), std::slice::from_ref(&entry))?;
    }
    match entry.is_folder() {
        true => below(parent.as_fd(), &entry.name, lock),
        false => Ok(()),
    }
}

/// Gives back the right to move what is at a path, and changes nothing below it. A folder needs its
/// own rights for that too: in another place it has another folder above it.
pub(super) fn unlock_top(path: &Path) -> io::Result<()> {
    let (parent, entry) = find(path)?;
    free(parent.as_fd(), std::slice::from_ref(&entry))?;
    match entry.is_folder() {
        true => open_up(parent.as_fd(), &entry.name),
        false => Ok(()),
    }
}

fn below(parent: BorrowedFd<'_>, name: &OsStr, lock: Lock) -> io::Result<()> {
    open_up(parent, name)?;
    let folder = open(parent, name)?;
    let entries = entries(&folder)?;
    if lock == Lock::Any {
        free(folder.as_fd(), &entries)?;
    }
    let folders = entries.iter().filter(|entry| entry.is_folder());
    let tried = folders.map(|entry| below(folder.as_fd(), &entry.name, lock));
    // One that stays closed is no reason to skip the others.
    tried.fold(Ok(()), Result::and)
}

/// Gives the owner every right to a folder, and never to what a link in its place leads to.
#[cfg(not(target_os = "linux"))]
fn open_up(parent: BorrowedFd<'_>, name: &OsStr) -> io::Result<()> {
    let flags = rustix::fs::AtFlags::SYMLINK_NOFOLLOW;
    Ok(rustix::fs::chmodat(parent, name, Mode::RWXU, flags)?)
}

/// Linux before 6.6 has no way to change rights that stops at a link. But it can hold a folder
/// without a right to it, and what is held can be named.
#[cfg(target_os = "linux")]
fn open_up(parent: BorrowedFd<'_>, name: &OsStr) -> io::Result<()> {
    use std::os::fd::AsRawFd;
    let flags = OFlags::PATH | OFlags::DIRECTORY | OFlags::NOFOLLOW | OFlags::CLOEXEC;
    let held = openat(parent, name, flags, Mode::empty())?;
    let path = format!("/proc/self/fd/{}", held.as_raw_fd());
    Ok(rustix::fs::chmod(path, Mode::RWXU)?)
}

fn open(parent: BorrowedFd<'_>, name: &OsStr) -> io::Result<OwnedFd> {
    let flags = OFlags::RDONLY | OFlags::DIRECTORY | OFlags::NOFOLLOW | OFlags::CLOEXEC;
    Ok(openat(parent, name, flags, Mode::empty())?)
}

/// Names and numbers come from the folder, because an access list can hide the rest.
fn entries(folder: &OwnedFd) -> io::Result<Vec<Entry>> {
    let mut entries = Vec::new();
    for entry in Dir::read_from(folder)? {
        let entry = entry?;
        let name = entry.file_name().to_bytes();
        if !matches!(name, b"." | b"..") {
            entries.push(Entry {
                name: OsStr::from_bytes(name).into(),
                number: entry.ino(),
                kind: match entry.file_type() {
                    FileType::Directory => Some(FileType::Directory),
                    _ => kind_of_single(folder.as_fd(), entry.file_name()),
                },
            });
        }
    }
    Ok(entries)
}

fn kind_of_single(folder: BorrowedFd<'_>, name: &CStr) -> Option<FileType> {
    let facts = statat(folder, name, AtFlags::SYMLINK_NOFOLLOW).ok()?;
    let kind = FileType::from_raw_mode(facts.st_mode);
    let known = kind == FileType::Directory || (facts.st_nlink == 1 && kind != FileType::Unknown);
    known.then_some(kind)
}

fn find(path: &Path) -> io::Result<(OwnedFd, Entry)> {
    let (Some(parent), Some(name)) = (path.parent(), path.file_name()) else {
        return Err(io::ErrorKind::InvalidInput.into());
    };
    let parent = open(CWD, parent.as_os_str())?;
    let mut entries = entries(&parent)?.into_iter();
    let entry = entries.find(|entry| entry.name == name);
    Ok((parent, entry.ok_or(io::ErrorKind::NotFound)?))
}

/// Takes away the flags and access lists that a program without special rights can set. Each entry
/// is named by its number on the disk, which no link and no renaming can lead elsewhere.
fn free(folder: BorrowedFd<'_>, entries: &[Entry]) -> io::Result<()> {
    if !cfg!(target_os = "macos") {
        return Ok(());
    }
    let disk = fstat(folder)?.st_dev;
    let paths = |some: &[&Entry]| -> Vec<String> {
        let path = |entry: &&Entry| format!("/.vol/{disk}/{}", entry.number);
        some.iter().map(path).collect()
    };
    let (links, others): (Vec<_>, Vec<_>) = entries
        .iter()
        .filter(|entry| entry.kind.is_some())
        .partition(|entry| entry.kind == Some(FileType::Symlink));
    // A flag goes first, because an access list cannot be changed while one is set. Only a link
    // gets `chmod -h`, which fails for anything that an access list keeps from being read.
    for (some, own) in [(links, &["-h", "-E"][..]), (others, &["-E"][..])] {
        for some in some.chunks(1000).map(paths) {
            run("/usr/bin/chflags", &["-h", "nouchg,nouappnd"], &some)?;
            run("/bin/chmod", own, &some)?;
        }
    }
    Ok(())
}

fn run(program: &str, args: &[&str], paths: &[String]) -> io::Result<()> {
    let mut command = crate::guard::own::command(program);
    command.args(args).args(paths).env_clear();
    command.stdin(Stdio::piped()).stdout(Stdio::null());
    let mut child = spawning(command.stderr(Stdio::null()))?;
    // `chmod -E` reads the new access list here: an empty one. Its answer does not matter, as
    // deleting shows what worked.
    if let Some(mut input) = child.stdin.take() {
        let _ = input.write_all(b"\n");
    }
    child.wait().map(drop)
}
