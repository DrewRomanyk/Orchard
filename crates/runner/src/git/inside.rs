//! Folders with a git of their own, below the folder of a run, that git says nothing of. It lists nothing of
//! a repository that is damaged. Linux also tells `.GIT` from `.git`, and no save takes that name either.

use std::{
    collections::HashSet,
    ffi::OsStr,
    os::{fd::OwnedFd, unix::ffi::OsStrExt},
    path::{Path, PathBuf},
    rc::Rc,
};

use rustix::{
    fs::{AtFlags, Dir, FileType, Mode, OFlags},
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
    /// So many folders are open at once, too.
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
    let is_whole = look.at(root);
    for (path, reason) in look.found {
        let path = shown(path.as_os_str().as_bytes());
        if !already.contains(&path) {
            left_out.other.push((path, reason));
        }
    }
    if !is_whole {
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
    /// False if it looked at a part only.
    fn at(&mut self, root: &OwnedFd) -> bool {
        // Each with the folder around it, which stays open only as long as something in it is to come.
        let mut open: Vec<(Option<Rc<OwnedFd>>, PathBuf)> = vec![(None, PathBuf::new())];
        while let Some((around, path)) = open.pop() {
            let depth = path.components().count();
            if depth > self.most.deep {
                self.found.push((path, Reason::Unreadable));
            } else {
                let folder = match (path.file_name(), &around) {
                    (Some(name), Some(around)) => {
                        rustix::fs::openat(around, name, FOLDER, Mode::empty())
                    }
                    (Some(name), None) => rustix::fs::openat(root, name, FOLDER, Mode::empty()),
                    (None, _) => rustix::fs::openat(root, ".", FOLDER, Mode::empty()),
                };
                match folder.and_then(|folder| Ok((self.inside(&folder, &path)?, folder))) {
                    Ok((inside, folder)) => {
                        let folder = (depth > 0).then(|| Rc::new(folder));
                        open.extend(inside.into_iter().map(|path| (folder.clone(), path)));
                    }
                    // It is gone, or something else took its place.
                    Err(Errno::NOENT | Errno::NOTDIR | Errno::LOOP) => {}
                    Err(_) => self.found.push((path, Reason::Unreadable)),
                }
            }
            if self.found.len() >= self.most.named || self.entries > self.most.entries {
                return open.is_empty() && self.entries <= self.most.entries;
            }
        }
        true
    }

    /// The folders in here to look at, and none if this is a repository: then all of it is named.
    fn inside(&mut self, folder: &OwnedFd, path: &Path) -> Result<Vec<PathBuf>> {
        let is_top = path.as_os_str().is_empty();
        let mut folders = Vec::new();
        for entry in Dir::read_from(folder)? {
            let entry = entry?;
            let name = entry.file_name().to_bytes();
            if matches!(name, b"." | b"..") {
                continue;
            }
            self.entries += 1;
            if self.entries > self.most.entries {
                break;
            }
            // Not every disk says it here.
            let is_folder = match entry.file_type() {
                FileType::Unknown => {
                    let stat = rustix::fs::statat(folder, name, AtFlags::SYMLINK_NOFOLLOW)?;
                    FileType::from_raw_mode(stat.st_mode) == FileType::Directory
                }
                kind => kind == FileType::Directory,
            };
            let place = path.join(OsStr::from_bytes(name));
            if !name.eq_ignore_ascii_case(b".git") {
                if is_folder && !self.passed.contains(place.as_os_str().as_bytes()) {
                    folders.push(place);
                }
                continue;
            }
            // Its own, or one without anything in it, which is no loss.
            if is_top && name == b".git" || is_folder && is_empty(folder, name) {
                continue;
            }
            if is_top {
                self.found.push((place, Reason::Repository));
                continue;
            }
            self.found.push((path.into(), Reason::Repository));
            return Ok(vec![]);
        }
        Ok(folders)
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
        assert_eq!(found(&wide, small), [rest.clone()]);

        let git = |name| named(name, Reason::Repository);
        let all = ["a/.git/x", "b/.git/x", "c/.git/x"];
        assert_eq!(found(&all[..2], small), [git("a"), git("b")]);
        let many = found(&all, small);
        assert_eq!((many.len(), many.last()), (3, Some(&rest)));
    }
}
