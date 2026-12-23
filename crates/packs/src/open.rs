//! Opens one name inside a folder that is already open, and never through a link.
//!
//! Looking at a path first and opening it afterwards would leave time to swap in a link.

use std::{
    ffi::{OsStr, OsString},
    fs::File,
    io,
    path::Path,
};

const LINK: &str = "is a link, which is not allowed here";

fn regular(file: File) -> io::Result<File> {
    if file.metadata()?.is_file() {
        Ok(file)
    } else {
        Err(io::Error::other("is not a regular file"))
    }
}

#[cfg(unix)]
pub(crate) use unix::*;

#[cfg(unix)]
mod unix {
    use std::os::unix::ffi::OsStrExt;

    use rustix::fs::{AtFlags, Dir, FileType, Mode, OFlags, openat, statat};

    use super::*;

    pub(crate) type Handle = File;

    /// The caller chose this path, so it may be reached through links.
    pub(crate) fn root(path: &Path) -> io::Result<Handle> {
        let flags = OFlags::RDONLY | OFlags::CLOEXEC | OFlags::DIRECTORY;
        Ok(rustix::fs::open(path, flags, Mode::empty())?.into())
    }

    pub(crate) fn folder(parent: &Handle, name: &OsStr) -> io::Result<Handle> {
        at(parent, name, OFlags::DIRECTORY)
    }

    /// Does not wait if the name turns out to be a pipe.
    pub(crate) fn file(parent: &Handle, name: &OsStr) -> io::Result<File> {
        regular(at(parent, name, OFlags::NONBLOCK | OFlags::NOCTTY)?)
    }

    pub(crate) fn names(folder: &Handle) -> io::Result<Vec<OsString>> {
        let mut names = Vec::new();
        for entry in Dir::read_from(folder)? {
            let entry = entry?;
            let name = entry.file_name().to_bytes();
            if ![&b"."[..], b".."].contains(&name) {
                names.push(OsStr::from_bytes(name).into());
            }
        }
        Ok(names)
    }

    fn at(parent: &Handle, name: &OsStr, flags: OFlags) -> io::Result<File> {
        let flags = flags | OFlags::RDONLY | OFlags::CLOEXEC | OFlags::NOFOLLOW;
        let opened = openat(parent, name, flags, Mode::empty()).map(File::from);
        let opened = opened.map_err(|error| {
            // Systems name this refusal differently. Only the message depends on it.
            match statat(parent, name, AtFlags::SYMLINK_NOFOLLOW) {
                Ok(found) if FileType::from_raw_mode(found.st_mode).is_symlink() => {
                    io::Error::other(LINK)
                }
                _ => error.into(),
            }
        })?;
        written_so(parent, name)?;
        Ok(opened)
    }

    /// A disk that ignores capitals would open a file that is missing on another computer.
    fn written_so(parent: &Handle, name: &OsStr) -> io::Result<()> {
        let names = names(parent)?;
        if names.iter().any(|found| found == name) {
            return Ok(());
        }
        let wanted = name.to_string_lossy().to_lowercase();
        let found = names.iter().map(|found| found.to_string_lossy());
        let mut found = found.filter(|found| found.to_lowercase() == wanted);
        Err(match found.next() {
            Some(found) => io::Error::other(format!("is written {found:?} on the disk")),
            None => io::ErrorKind::NotFound.into(),
        })
    }
}

/// Without `openat` in the standard library a link can still be swapped in between. Extensions
/// do not run on these systems.
#[cfg(not(unix))]
pub(crate) use elsewhere::*;

#[cfg(not(unix))]
mod elsewhere {
    use std::{fs, path::PathBuf};

    use super::*;

    pub(crate) type Handle = PathBuf;

    pub(crate) fn root(path: &Path) -> io::Result<Handle> {
        fs::read_dir(path).map(|_| path.into())
    }

    pub(crate) fn folder(parent: &Handle, name: &OsStr) -> io::Result<Handle> {
        root(&no_link(parent.join(name))?)
    }

    pub(crate) fn file(parent: &Handle, name: &OsStr) -> io::Result<File> {
        let path = no_link(parent.join(name))?;
        if !fs::metadata(&path)?.is_file() {
            return Err(io::Error::other("is not a regular file"));
        }
        regular(File::open(path)?)
    }

    pub(crate) fn names(folder: &Handle) -> io::Result<Vec<OsString>> {
        fs::read_dir(folder)?
            .map(|entry| Ok(entry?.file_name()))
            .collect()
    }

    fn no_link(path: PathBuf) -> io::Result<PathBuf> {
        if fs::symlink_metadata(&path)?.file_type().is_symlink() {
            return Err(io::Error::other(LINK));
        }
        Ok(path)
    }
}
