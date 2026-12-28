//! A folder of the owner's that Orchard makes for a new project.

use std::{
    fs, io,
    path::{Path, PathBuf},
};

use rustix::{
    fs::{CWD, RenameFlags, renameat_with},
    io::Errno,
};

use super::{
    Git, Repository,
    folder::{remove, split},
    unique,
};
use crate::error::{Error, Result, refused};

/// Says in the repository which tap made it.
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
        && fs::symlink_metadata(folder.join(".git/index")).is_err();
    match untouched {
        true => remove(folder),
        false => Ok(()),
    }
}

fn is_marked(folder: &Path, mark: &str) -> bool {
    let is_folder = |path: &Path| fs::symlink_metadata(path).is_ok_and(|found| found.is_dir());
    let made = folder.join(".git").join(MADE);
    is_folder(folder)
        && is_folder(&folder.join(".git"))
        && fs::symlink_metadata(&made).is_ok_and(|found| found.is_file())
        && fs::read_to_string(&made).is_ok_and(|says| says == mark)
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
    Ok(fs::write(dir.join(MADE), mark)?)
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
