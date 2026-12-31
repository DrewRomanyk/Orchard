//! A folder of the owner's that Orchard makes for a new project.

use std::{
    fs, io,
    os::unix::ffi::OsStrExt,
    path::{Path, PathBuf},
};

use rustix::{
    fs::{CWD, RenameFlags, renameat_with},
    io::Errno,
};

use sha2::{Digest, Sha256};

use super::{
    Git, Repository,
    folder::{remove, split},
    unique,
};
use crate::error::{Error, Result, refused};

/// Says in the repository which tap made it, and below that what it was made of.
const MADE: &str = "orchard-made";

/// Makes this folder with a repository in it that has one commit without files on the branch `main`.
/// It appears there complete or not at all, and never in the place of something. With the same
/// `mark` again it is the one from before, so repeating this after a crash is harmless.
pub fn begin_repository(folder: &Path, mark: &str) -> Result<Repository> {
    let (parent, name) = split(folder)?;
    let parent = match parent.canonicalize() {
        Ok(parent) if parent.is_dir() => parent,
        _ => return refused(format!("There is no folder {}.", parent.display())),
    };
    let folder = parent.join(name);
    if is_marked(&folder, mark) {
        return Repository::of(&folder);
    }
    if fs::symlink_metadata(&folder).is_ok() {
        return is_taken(&folder);
    }
    let new = parent.join(format!(".{name}.{}.new", unique()));
    let made = fill(&new, mark).and_then(|()| put(&new, &folder));
    if let Err(error) = made {
        let _ = remove(&new);
        return Err(error);
    }
    Repository::of(&folder)
}

/// Removes what [`begin_repository`] made with this `mark`, unless something was added since. For a
/// tap that made nothing else.
pub fn take_back_repository(folder: &Path, mark: &str) -> Result<()> {
    let untouched = is_marked(folder, mark)
        && fs::read_dir(folder)?.count() == 1
        && made_of(folder) == Some(print(&folder.join(".git"))?);
    match untouched {
        true => remove(folder),
        false => Ok(()),
    }
}

fn is_marked(folder: &Path, mark: &str) -> bool {
    says(folder).is_some_and(|says| says.lines().next() == Some(mark))
}

fn made_of(folder: &Path) -> Option<String> {
    says(folder)?.lines().nth(1).map(str::to_owned)
}

fn says(folder: &Path) -> Option<String> {
    let is_folder = |path: &Path| fs::symlink_metadata(path).is_ok_and(|found| found.is_dir());
    let made = folder.join(".git").join(MADE);
    let is_there = is_folder(folder)
        && is_folder(&folder.join(".git"))
        && fs::symlink_metadata(&made).is_ok_and(|found| found.is_file());
    is_there.then(|| fs::read_to_string(&made).ok()).flatten()
}

/// Of every name and every text in there, so that a branch, a remote or a setting changes it too.
fn print(git: &Path) -> Result<String> {
    let mut all = vec![];
    let mut open = vec![git.to_owned()];
    while let Some(folder) = open.pop() {
        for one in fs::read_dir(folder)? {
            let one = one?;
            let (path, kind) = (one.path(), one.file_type()?);
            let text = match (kind.is_dir(), kind.is_file()) {
                (true, _) => {
                    open.push(path.clone());
                    b"folder".to_vec()
                }
                (_, true) if path == git.join(MADE) => continue,
                (_, true) => Sha256::digest(fs::read(&path)?).to_vec(),
                _ => b"something else".to_vec(),
            };
            all.push((path, text));
        }
    }
    all.sort();
    let mut whole = Sha256::new();
    for (path, text) in all {
        whole.update(
            path.strip_prefix(git)
                .unwrap_or(&path)
                .as_os_str()
                .as_bytes(),
        );
        whole.update([0]);
        whole.update(text);
        whole.update([0]);
    }
    Ok(format!("{:x}", whole.finalize()))
}

fn is_taken<T>(folder: &Path) -> Result<T> {
    refused(format!(
        "There is already something at {}. Choose another folder, or use the repository that is there.",
        folder.display()
    ))
}

fn fill(new: &Path, mark: &str) -> Result<()> {
    fs::create_dir(new).map_err(|error| match (error.kind(), new.parent()) {
        (io::ErrorKind::PermissionDenied | io::ErrorKind::ReadOnlyFilesystem, Some(parent)) => {
            Error::Refused(format!(
                "Orchard may not make a folder in {}.",
                parent.display()
            ))
        }
        _ => error.into(),
    })?;
    let dir: PathBuf = new.join(".git");
    // Safe to run git here: nobody else has seen this folder yet.
    let git = || Git::at(&dir);
    git()
        .env("GIT_WORK_TREE", new)
        .args(["init", "--quiet", "--template=", "--initial-branch=main"])
        .run(b"")?;
    let tree = git().args(["mktree"]).word(b"")?;
    // Without a commit there is nothing that work could start from.
    let commit = git().args(["commit-tree", &tree]).word(b"Start\n")?;
    git()
        .args(["update-ref", "refs/heads/main", &commit])
        .run(b"")?;
    let made_of = print(&dir)?;
    Ok(fs::write(dir.join(MADE), format!("{mark}\n{made_of}\n"))?)
}

/// An ordinary rename takes the place of an empty folder.
fn put(new: &Path, folder: &Path) -> Result<()> {
    match renameat_with(CWD, new, CWD, folder, RenameFlags::NOREPLACE) {
        Ok(()) => Ok(()),
        Err(Errno::EXIST | Errno::NOTEMPTY) => is_taken(folder),
        Err(Errno::INVAL | Errno::NOSYS | Errno::NOTSUP) => refused(format!(
            "On this disk Orchard cannot make sure that it replaces nothing at {}. Make the \
             repository there yourself and take it as an existing one.",
            folder.display()
        )),
        Err(error) => Err(io::Error::from(error).into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Whoever begins a repository looks before. So only this shows what happens to a folder that somebody
    /// makes right after that look.
    #[cfg_attr(on_a_mac_too, doc = "A folder is put in its place by another call")]
    #[test]
    fn the_last_step_takes_no_place_of_an_empty_folder() {
        let dir = tempfile::tempdir().unwrap();
        let [new, empty, free] = ["new", "empty", "free"].map(|name| dir.path().join(name));
        fs::create_dir(&new).unwrap();
        fs::write(new.join("file"), "Mine").unwrap();
        fs::create_dir(&empty).unwrap();
        let why = put(&new, &empty).unwrap_err().to_string();
        assert!(why.contains("already something"), "{why}");
        assert!(new.join("file").is_file());
        put(&new, &free).unwrap();
        assert!(free.join("file").is_file() && !new.exists());
    }
}
