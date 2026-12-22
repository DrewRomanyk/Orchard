use std::{fs, io, path::Path};

use super::owner::not_its_own;
use crate::error::{Result, refused};

/// Git never goes deeper on its own. Only the name of a branch can.
const DEEPEST: usize = 32;
/// Reading this many names takes about a second or two.
const MOST: usize = 1_000_000;

/// Whether a repository has only files and folders among its branches and objects. A link could
/// show or change another repository, and anything else could keep git waiting. Every branch
/// counts, because git reads them all.
pub(super) fn all_plain(git: &Path) -> Result<()> {
    let mut walk = Walk { git, left: MOST };
    walk.folder(&git.join("refs"), DEEPEST)?;
    walk.folder(&git.join("objects"), DEEPEST)?;
    // Of a worktree only its HEAD, which names the branch in use there. Git itself puts a socket
    // beside it.
    for worktree in entries(&git.join("worktrees"))? {
        let worktree = worktree?;
        if worktree.file_type()?.is_file() {
            continue;
        }
        if !worktree.file_type()?.is_dir() {
            return not_its_own(&worktree.path(), git);
        }
        let head = worktree.path().join("HEAD");
        if fs::symlink_metadata(&head).is_ok_and(|facts| !facts.is_file()) {
            return not_its_own(&head, git);
        }
    }
    Ok(())
}

fn entries(folder: &Path) -> Result<impl Iterator<Item = io::Result<fs::DirEntry>> + use<>> {
    let found = match fs::read_dir(folder) {
        Err(error) if error.kind() == io::ErrorKind::NotFound => None,
        entries => Some(entries?),
    };
    Ok(found.into_iter().flatten())
}

struct Walk<'a> {
    git: &'a Path,
    left: usize,
}

impl Walk<'_> {
    fn folder(&mut self, folder: &Path, deeper: usize) -> Result<()> {
        for entry in entries(folder)? {
            let entry = entry?;
            let kind = entry.file_type()?;
            if self.left == 0 {
                return refused(
                    "The repository has too many files to look through. Run \"git gc\" there first.",
                );
            }
            self.left -= 1;
            match (kind.is_file(), kind.is_dir()) {
                (true, _) => {}
                (_, true) if deeper > 0 => self.folder(&entry.path(), deeper - 1)?,
                (_, true) => {
                    return refused("The repository has folders deeper than git makes them");
                }
                _ => return not_its_own(&entry.path(), self.git),
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn it_does_not_look_for_ever() {
        let dir = tempfile::tempdir().unwrap();
        let look = |left| {
            let git = dir.path();
            Walk { git, left }.folder(git, 2)
        };
        fs::create_dir_all(dir.path().join("a/b")).unwrap();
        fs::write(dir.path().join("a/file"), "").unwrap();
        look(3).unwrap();
        assert!(look(2).unwrap_err().to_string().contains("git gc"));
        fs::create_dir(dir.path().join("a/b/c")).unwrap();
        assert!(look(9).unwrap_err().to_string().contains("deeper"));
    }
}
