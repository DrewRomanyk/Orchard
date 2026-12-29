//! Folders with a git of their own, below the folder of a run, that git says nothing of. It lists nothing of
//! a repository that is damaged. Linux also tells `.GIT` from `.git`, and no save takes that name either.

use std::{
    collections::HashSet,
    ffi::OsStr,
    os::{fd::OwnedFd, unix::ffi::OsStrExt},
    path::PathBuf,
};

use rustix::{
    fs::{AtFlags, Dir, DirEntry, FileType, Mode, OFlags},
    io::Errno,
};

use super::files::{LeftOut, Reason, shown};

pub(super) const FOLDER: OFlags = OFlags::RDONLY
    .union(OFlags::DIRECTORY)
    .union(OFlags::NOFOLLOW)
    .union(OFlags::CLOEXEC);

/// An agent wrote this folder, so nothing about it is small by itself. What is beyond one of these counts
/// as not read.
#[derive(Clone, Copy)]
pub(super) struct Most {
    /// Each folder on the way is open twice.
    pub deep: usize,
    pub entries: usize,
    /// Each is a line for the owner.
    pub named: usize,
}

pub(super) const MOST: Most = Most {
    deep: 64,
    entries: 1_000_000,
    named: 20,
};

type Result<T> = std::result::Result<T, Errno>;

/// Names them, but none that is named already. Nobody looks into what is `passed`. No link is followed.
pub(super) fn find(root: &OwnedFd, passed: &HashSet<Vec<u8>>, most: Most, left_out: &mut LeftOut) {
    let already = left_out.other.iter();
    let already: HashSet<_> = already
        .map(|(path, _)| path.trim_end_matches('/').to_owned())
        .collect();
    let mut look = Look {
        passed,
        most,
        found: vec![],
        entries: 0,
    };
    let is_whole = look.inside(root, &mut PathBuf::new());
    for (path, reason) in look.found {
        let path = shown(path.as_os_str().as_bytes());
        if !already.contains(&path) {
            left_out.other.push((path, reason));
        }
    }
    if !is_whole.unwrap_or(false) {
        let rest = "the rest of the folder".to_owned();
        left_out.other.push((rest, Reason::Unreadable));
    }
}

struct Look<'a> {
    passed: &'a HashSet<Vec<u8>>,
    most: Most,
    found: Vec<(PathBuf, Reason)>,
    entries: usize,
}

impl Look<'_> {
    /// False if it stopped before the end. Of what is still to come it keeps nothing, so that a folder with
    /// very many in it takes only time.
    fn inside(&mut self, folder: &OwnedFd, path: &mut PathBuf) -> Result<bool> {
        let is_top = path.as_os_str().is_empty();
        let mut all = Dir::read_from(folder)?;
        while let Some(entry) = all.read() {
            let entry = entry?;
            let name = entry.file_name().to_bytes();
            if matches!(name, b"." | b"..") {
                continue;
            }
            self.entries += 1;
            if self.entries > self.most.entries {
                return Ok(false);
            }
            // Its own, or one without anything in it, which is no loss.
            if !name.eq_ignore_ascii_case(b".git")
                || is_top && name == b".git"
                || is_folder(folder, &entry)? && is_empty(folder, name)
            {
                continue;
            }
            if is_top {
                let place = PathBuf::from(OsStr::from_bytes(name));
                self.found.push((place, Reason::Repository));
                continue;
            }
            // All of it is named, so nobody has to look further in.
            self.found.push((path.clone(), Reason::Repository));
            return Ok(true);
        }
        all.rewind();
        while let Some(entry) = all.read() {
            let entry = entry?;
            let name = entry.file_name().to_bytes();
            if matches!(name, b"." | b"..") || !is_folder(folder, &entry)? {
                continue;
            }
            path.push(OsStr::from_bytes(name));
            let goes_on =
                self.passed.contains(path.as_os_str().as_bytes()) || self.enter(folder, name, path);
            path.pop();
            if !goes_on {
                return Ok(false);
            }
        }
        Ok(true)
    }

    fn enter(&mut self, around: &OwnedFd, name: &[u8], path: &mut PathBuf) -> bool {
        if self.found.len() >= self.most.named {
            return false;
        }
        let goes_on = match path.components().count() > self.most.deep {
            true => Err(Errno::NAMETOOLONG),
            false => rustix::fs::openat(around, name, FOLDER, Mode::empty())
                .and_then(|folder| self.inside(&folder, path)),
        };
        goes_on.unwrap_or_else(|error| {
            // Else it is gone, or something else took its place.
            if !matches!(error, Errno::NOENT | Errno::NOTDIR | Errno::LOOP) {
                self.found.push((path.clone(), Reason::Unreadable));
            }
            true
        })
    }
}

/// Not every disk says it in the list. One that is gone since is none.
fn is_folder(around: &OwnedFd, entry: &DirEntry) -> Result<bool> {
    if entry.file_type() != FileType::Unknown {
        return Ok(entry.file_type() == FileType::Directory);
    }
    match rustix::fs::statat(around, entry.file_name(), AtFlags::SYMLINK_NOFOLLOW) {
        Err(Errno::NOENT) => Ok(false),
        stat => Ok(FileType::from_raw_mode(stat?.st_mode) == FileType::Directory),
    }
}

fn is_empty(around: &OwnedFd, name: &[u8]) -> bool {
    let folder = rustix::fs::openat(around, name, FOLDER, Mode::empty());
    let Ok(all) = folder.and_then(|folder| Dir::read_from(&folder)) else {
        return false;
    };
    let mut names = all
        .map(|entry| entry.is_ok_and(|entry| matches!(entry.file_name().to_bytes(), b"." | b"..")));
    names.all(|is_none| is_none)
}

#[cfg(test)]
mod tests {
    use std::fs;

    use super::*;

    /// What a look at a folder with all of these says, with small limits.
    fn found(folders: &[&str], most: Most) -> Vec<(String, Reason)> {
        let dir = tempfile::tempdir().unwrap();
        for folder in folders {
            fs::create_dir_all(dir.path().join(folder)).unwrap();
        }
        let root = rustix::fs::open(dir.path(), FOLDER, Mode::empty()).unwrap();
        let mut left_out = LeftOut::default();
        find(&root, &HashSet::new(), most, &mut left_out);
        left_out.other.sort_unstable_by(|a, b| a.0.cmp(&b.0));
        left_out.other
    }

    fn named(name: &str, reason: Reason) -> (String, Reason) {
        (name.into(), reason)
    }

    #[test]
    fn a_folder_without_an_end_is_not_read_to_its_end() {
        let small = Most {
            deep: 3,
            entries: 8,
            named: 2,
        };
        assert_eq!(found(&["a/b/c"], small), []);
        assert_eq!(
            found(&["a/b/c/d/e"], small),
            [named("a/b/c/d", Reason::Unreadable)]
        );
        let rest = named("the rest of the folder", Reason::Unreadable);
        let wide = ["1", "2", "3", "4", "5", "6", "7", "8", "9"];
        assert_eq!(found(&wide[..8], small), []);
        assert_eq!(found(&wide, small), std::slice::from_ref(&rest));

        let git = |name| named(name, Reason::Repository);
        let all = ["a/.git/x", "b/.git/x", "c/.git/x"];
        assert_eq!(found(&all[..2], small), [git("a"), git("b")]);
        let many = found(&all, small);
        assert_eq!((many.len(), many.last()), (3, Some(&rest)));
    }
}
