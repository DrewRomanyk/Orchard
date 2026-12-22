use std::{
    fs, io,
    os::unix::fs::PermissionsExt,
    path::{Path, PathBuf},
};

use super::{Commit, FETCH, Git, Name, Project, aside_reference, unique};
use crate::error::{Result, failed, refused};

impl Project {
    /// Makes a plain clone at an exact commit for one worker or one check, which may do anything
    /// with it. It shares no files with Orchard's copy and has no remote. An existing folder is
    /// left as it is, so repeating this after a crash is harmless.
    pub fn copy(&self, commit: &Commit, folder: &Path) -> Result<()> {
        if fs::symlink_metadata(folder).is_ok() {
            return Ok(());
        }
        let (parent, name) = split(folder)?;
        fs::create_dir_all(parent)?;
        let new = parent.join(format!(".{name}.{}.new", unique()));
        if let Err(error) = self.fill(commit, &new) {
            let _ = remove(&new);
            return Err(error);
        }
        if let Err(error) = fs::rename(&new, folder) {
            let _ = remove(&new);
            // Another Host may have finished the same copy a moment earlier.
            if fs::symlink_metadata(folder).is_err() {
                return Err(error.into());
            }
        }
        sweep(parent, name);
        Ok(())
    }

    /// Gives the next worker a fresh copy of the last save. Refuses while the folder holds edits
    /// that are in neither the last save nor the set-aside of this run. A folder with something
    /// no save can hold is moved to `keep` instead of removed. Returns whether something is kept
    /// there, also when this is repeated. Give every run its own `keep`.
    pub fn clean(
        &self,
        folder: &Path,
        last: &Commit,
        phase: &Name,
        run: u64,
        keep: &Path,
    ) -> Result<bool> {
        if fs::symlink_metadata(folder).is_ok() {
            let now = self.snapshot(folder, last)?;
            let aside = self.at(&aside_reference(phase, run))?;
            let safe = now.tree == self.tree(last)?
                || aside.is_some_and(|a| self.tree(&a).is_ok_and(|t| t == now.tree));
            if !safe {
                return refused("The folder holds edits that were not set aside");
            }
            match now.left_out.other.is_empty() {
                true => remove(folder)?,
                false => park(folder, keep)?,
            }
        }
        self.copy(last, folder)?;
        Ok(fs::symlink_metadata(keep).is_ok())
    }

    /// Removes a worker's folder that is no longer needed. Refuses if anything but ignored files
    /// would be lost.
    pub fn discard(&self, folder: &Path, last: &Commit) -> Result<()> {
        if fs::symlink_metadata(folder).is_err() {
            return Ok(());
        }
        let now = self.snapshot(folder, last)?;
        if now.tree != self.tree(last)? || !now.left_out.other.is_empty() {
            return refused("The folder holds edits that are not saved");
        }
        remove(folder)
    }

    fn fill(&self, commit: &Commit, new: &Path) -> Result<()> {
        let dir = new.join(".git");
        // Safe to run git here: nobody else has seen this folder yet.
        let git = || Git::at(&dir).env("GIT_WORK_TREE", new);
        fs::create_dir(new)?;
        git()
            .args(["init", "--quiet", "--template=", "--initial-branch=orchard"])
            .run(b"")?;
        // No sandbox lets git read the owner's own list, and git complains about it every time.
        git()
            .args(["config", "core.excludesFile", "/dev/null"])
            .run(b"")?;
        git()
            .args(FETCH)
            .arg("--")
            .arg(&self.dir)
            .arg(commit.as_str())
            .run(b"")?;
        git()
            .args(["update-ref", "refs/heads/orchard", commit.as_str()])
            .run(b"")?;
        git()
            .args(["read-tree", "--reset", "-u", "HEAD"])
            .run(b"")?;
        Ok(())
    }
}

/// A new folder with nothing in it but an empty repository.
pub(crate) fn empty_repository(folder: &Path) -> Result<()> {
    fs::create_dir(folder)?;
    Git::at(&folder.join(".git"))
        .env("GIT_WORK_TREE", folder)
        .args(["init", "--quiet", "--template=", "--initial-branch=orchard"])
        .run(b"")?;
    Git::at(&folder.join(".git"))
        .args(["config", "core.excludesFile", "/dev/null"])
        .run(b"")?;
    Ok(())
}

/// Moves a folder out of the way as it is. For one that cannot be read or saved.
pub fn park(folder: &Path, keep: &Path) -> Result<()> {
    if fs::symlink_metadata(keep).is_ok() {
        return refused("Something is already kept there");
    }
    let (parent, _) = split(keep)?;
    fs::create_dir_all(parent)?;
    Ok(fs::rename(folder, keep)?)
}

fn split(folder: &Path) -> Result<(&Path, &str)> {
    let name = folder.file_name().and_then(|n| n.to_str());
    match (folder.is_absolute(), folder.parent(), name) {
        (true, Some(parent), Some(name)) => Ok((parent, name)),
        _ => refused("A folder needs an absolute path"),
    }
}

/// Moves the folder away first, so that a crash never leaves half of it in its place.
fn remove(folder: &Path) -> Result<()> {
    let (parent, name) = split(folder)?;
    let old: PathBuf = parent.join(format!(".{name}.{}.old", unique()));
    fs::rename(folder, &old)?;
    if fs::remove_dir_all(&old).is_ok() {
        return Ok(());
    }
    // A worker may have taken away the right to delete.
    unlock(&old)?;
    match fs::remove_dir_all(&old) {
        Ok(()) => Ok(()),
        Err(error) => failed(format!("{} is left over: {error}", old.display())),
    }
}

fn unlock(folder: &Path) -> io::Result<()> {
    if !fs::symlink_metadata(folder)?.is_dir() {
        return Ok(());
    }
    fs::set_permissions(folder, fs::Permissions::from_mode(0o700))?;
    for entry in fs::read_dir(folder)? {
        unlock(&entry?.path())?;
    }
    Ok(())
}

/// Clears what a crash left behind. A folder whose maker still runs may be in use.
fn sweep(parent: &Path, name: &str) {
    let Ok(entries) = fs::read_dir(parent) else {
        return;
    };
    let start = format!(".{name}.");
    for entry in entries.flatten() {
        let file = entry.file_name();
        let maker = file
            .to_str()
            .and_then(|file| file.strip_prefix(&start))
            .and_then(|rest| rest.strip_suffix(".new").or(rest.strip_suffix(".old")))
            .and_then(|rest| rest.split_once('-'))
            .filter(|(_, count)| count.parse::<u64>().is_ok())
            .and_then(|(maker, _)| maker.parse().ok());
        if maker.is_some_and(|maker| !crate::group::runs(maker)) {
            let _ = unlock(&entry.path());
            let _ = fs::remove_dir_all(entry.path());
        }
    }
}
