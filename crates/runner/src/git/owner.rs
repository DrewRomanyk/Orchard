use std::path::{Path, PathBuf};

use super::{Branch, Commit, FETCH, Git, Project, files::shown, swap_reference};
use crate::error::{Error, Result, refused};

impl Project {
    /// Adds an accepted commit to the owner's repository as Orchard's branch and touches nothing
    /// else there. `before` is the commit Orchard put there last time, if any. The branch moves
    /// only if it still holds that commit. Safe to repeat.
    pub fn accept(
        &self,
        owner: &Path,
        branch: &Branch,
        commit: &Commit,
        before: Option<&Commit>,
    ) -> Result<()> {
        let owner = OwnerRepository::open(owner)?;
        if owner.checked_out(branch)? {
            return refused(format!(
                "{} is checked out in your repository. Switch to another branch there first.",
                branch.as_str()
            ));
        }
        owner
            .git()
            .args(FETCH)
            .arg("--")
            .arg(&self.dir)
            .arg(commit.as_str())
            .run(b"")?;
        let moved = swap_reference(|| owner.git(), &branch.reference(), before, commit);
        match moved {
            Err(Error::Moved(Some(_))) => refused(format!(
                "Your repository already has a branch {} that Orchard did not put there, \
                 or that changed since. Rename or delete it, then accept again.",
                branch.as_str()
            )),
            Err(Error::Moved(None)) => refused(format!(
                "The branch {} that Orchard added earlier is gone from your repository.",
                branch.as_str()
            )),
            other => other,
        }
    }
}

struct OwnerRepository {
    dir: PathBuf,
    /// Hooks can also live in the settings, where turning off the hooks folder does not reach.
    hooks: Vec<String>,
}

impl OwnerRepository {
    fn open(path: &Path) -> Result<Self> {
        let path = path.canonicalize()?;
        let found = [path.join(".git"), path].into_iter().find(|dir| {
            Git::at(dir)
                .args(["rev-parse", "--git-dir"])
                .run(b"")
                .is_ok()
        });
        let Some(dir) = found else {
            return refused("That folder is not a git repository");
        };
        let dir = Git::at(&dir)
            .args(["rev-parse", "--path-format=absolute", "--git-common-dir"])
            .word(b"")?;
        let dir = PathBuf::from(dir);
        let listed = Git::at(&dir)
            .args(["config", "-z", "--name-only", "--get-regexp", "^hook\\."])
            .output(b"")?;
        let hooks = listed
            .stdout
            .split(|b| *b == 0)
            .map(shown)
            .filter_map(|key| key.rsplit_once('.').map(|(name, _)| name.to_owned()))
            .collect();
        Ok(Self { dir, hooks })
    }

    fn git(&self) -> Git {
        self.hooks.iter().fold(Git::at(&self.dir), |git, hook| {
            git.set(format!("{hook}.enabled"), "false")
        })
    }

    fn checked_out(&self, branch: &Branch) -> Result<bool> {
        let listed = self
            .git()
            .args(["worktree", "list", "--porcelain", "-z"])
            .run(b"")?;
        let line = format!("branch {}", branch.reference());
        Ok(listed.split(|b| *b == 0).any(|l| l == line.as_bytes()))
    }
}
