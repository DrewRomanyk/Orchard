use std::{
    fs, io,
    path::{Path, PathBuf},
};

use super::{
    Commit, EDITS_LEAVE, FETCH, Git, Name, Project, SCRATCH, aside_reference, unique,
    unlock::{Lock, unlock, unlock_top},
};
use crate::error::{Result, failed, refused};

impl Project {
    /// The worker or the check may do anything with it. It shares no files with Orchard's copy and
    /// has no remote. An existing folder is left as it is, so repeating this after a crash is
    /// harmless.
    pub fn copy(&self, commit: &Commit, folder: &Path) -> Result<()> {
        self.lay_out(commit, folder, None)
    }

    /// The same for a worker that reviews what somebody else wrote. A file `.gitattributes` in there
    /// can call their code binary, and git does that itself with one that has a zero byte. Then
    /// `git diff` says only that something differs. Here it always shows what.
    pub fn copy_to_review(&self, commit: &Commit, folder: &Path) -> Result<()> {
        self.lay_out(commit, folder, Some("* diff\n"))
    }

    fn lay_out(&self, commit: &Commit, folder: &Path, attributes: Option<&str>) -> Result<()> {
        if fs::symlink_metadata(folder).is_ok() {
            return Ok(());
        }
        let (parent, name) = split(folder)?;
        fs::create_dir_all(parent)?;
        let new = parent.join(format!(".{name}.{}.new", unique()));
        if let Err(error) = self.fill(commit, &new, attributes) {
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

    /// Refuses while the folder holds edits that are in neither the last save nor the set-aside of
    /// this run. A folder with something no save can hold is moved to `keep` instead of removed.
    /// Returns whether something is kept there, also when this is repeated. Give every run its own
    /// `keep`.
    pub fn clean(
        &self,
        folder: &Path,
        last: &Commit,
        phase: &Name,
        run: u64,
        keep: &Path,
    ) -> Result<bool> {
        if fs::symlink_metadata(folder).is_ok() {
            let now = self.snapshot(folder, last, EDITS_LEAVE)?;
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

    /// Refuses if anything but ignored files would be lost.
    pub fn discard(&self, folder: &Path, last: &Commit) -> Result<()> {
        if fs::symlink_metadata(folder).is_err() {
            return Ok(());
        }
        let now = self.snapshot(folder, last, EDITS_LEAVE)?;
        if now.tree != self.tree(last)? || !now.left_out.other.is_empty() {
            return refused("The folder holds edits that are not saved");
        }
        remove(folder)
    }

    fn fill(&self, commit: &Commit, new: &Path, attributes: Option<&str>) -> Result<()> {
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
        if let Some(attributes) = attributes {
            // These count more than any file of the project.
            fs::create_dir_all(dir.join("info"))?;
            fs::write(dir.join("info/attributes"), attributes)?;
        }
        Ok(())
    }
}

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
    Ok(rename(folder, keep)?)
}

pub(super) fn split(folder: &Path) -> Result<(&Path, &str)> {
    let name = folder.file_name().and_then(|n| n.to_str());
    match (folder.is_absolute(), folder.parent(), name) {
        (true, Some(parent), Some(name)) => Ok((parent, name)),
        _ => refused("A folder needs an absolute path"),
    }
}

/// A program that wrote there may have locked the folder.
fn rename(from: &Path, to: &Path) -> io::Result<()> {
    match fs::rename(from, to) {
        Err(error) if error.kind() == io::ErrorKind::PermissionDenied => {
            unlock_top(from)?;
            fs::rename(from, to)
        }
        moved => moved,
    }
}

/// Of any type, and something else may have written to it. No link is followed, also not one that
/// appears meanwhile. It is moved away first, so that a crash never leaves half of it in its place.
pub fn remove(folder: &Path) -> Result<()> {
    match move_away(folder)? {
        Some(old) => remove_old(&old),
        None => Ok(()),
    }
}

/// The first half of [`remove`]. `None` if nothing is there.
pub fn move_away(folder: &Path) -> Result<Option<PathBuf>> {
    let (parent, name) = split(folder)?;
    // One that was moved away before and is still there keeps its name.
    if name.starts_with('.') && name.ends_with(".old") {
        return Ok(Some(folder.to_owned()));
    }
    let old = parent.join(format!(".{name}.{}.old", unique()));
    match rename(folder, &old) {
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
        moved => Ok(moved.map(|()| Some(old))?),
    }
}

/// Everything that was ever moved away from there or half made for it, whoever did that. Only for a
/// folder that nobody needs again.
pub fn remove_what_moved(folder: &Path) -> Result<()> {
    let (parent, name) = split(folder)?;
    let entries = match fs::read_dir(parent) {
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(()),
        entries => entries?,
    };
    let start = format!(".{name}.");
    for entry in entries {
        let entry = entry?;
        let file = entry.file_name();
        let half = |file: &str| {
            file.starts_with(&start) && (file.ends_with(".old") || file.ends_with(".new"))
        };
        if file.to_str().is_some_and(half) {
            remove_old(&entry.path())?;
        }
    }
    Ok(())
}

fn remove_old(old: &Path) -> Result<()> {
    match clear(old) {
        Err(error) if error.kind() != io::ErrorKind::NotFound => {
            failed(format!("{} is left over: {error}", old.display()))
        }
        _ => Ok(()),
    }
}

fn clear(path: &Path) -> io::Result<()> {
    let delete = || match fs::symlink_metadata(path)?.is_dir() {
        true => fs::remove_dir_all(path),
        false => fs::remove_file(path),
    };
    // A program may have taken away the right to delete.
    for lock in [Lock::Mode, Lock::Any] {
        match delete() {
            Err(error) if error.kind() == io::ErrorKind::PermissionDenied => {}
            deleted => return deleted,
        }
        let _ = unlock(path, lock);
    }
    delete()
}

/// A folder whose maker still runs may be in use.
pub(super) fn sweep_scratch(bare: &Path) {
    for kind in SCRATCH {
        sweep_named(bare, &format!("orchard-{kind}-"), &[""]);
    }
}

fn sweep(parent: &Path, name: &str) {
    sweep_named(parent, &format!(".{name}."), &[".new", ".old"]);
}

/// Names are `start`, the maker's process ID, a dash, a number and one of the ends.
fn sweep_named(parent: &Path, start: &str, ends: &[&str]) {
    let Ok(entries) = fs::read_dir(parent) else {
        return;
    };
    for entry in entries.flatten() {
        let file = entry.file_name();
        let maker = file
            .to_str()
            .and_then(|file| file.strip_prefix(start))
            .and_then(|rest| ends.iter().find_map(|end| rest.strip_suffix(end)))
            .and_then(|rest| rest.split_once('-'))
            .filter(|(_, count)| count.parse::<u64>().is_ok())
            .and_then(|(maker, _)| maker.parse().ok());
        if maker.is_some_and(|maker| !crate::group::runs(maker)) {
            let _ = clear(&entry.path());
        }
    }
}
