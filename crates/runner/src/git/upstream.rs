//! The branch outside of this computer that a project's work goes to. Orchard only reads it here.

use std::{path::Path, path::PathBuf, time::Duration};

use super::{Commit, FETCH, Project, command::Git};
use crate::{
    error::{Result, refused},
    text::plain,
};

/// Orchard's copy has nearly everything already, so this is for a slow network.
const READING: Duration = Duration::from_secs(60);

/// A branch of a repository elsewhere.
#[derive(Debug, Clone)]
pub struct Upstream {
    pub(super) host: String,
    pub(super) repository: String,
    pub(super) address: String,
    branch: String,
    /// All of it for people.
    pub(super) name: String,
}

/// The program that gives git the owner's sign-in for one call. Orchard never sees it.
#[derive(Debug, Clone)]
pub struct SignIn {
    /// Such as `gh`, which has to understand `auth git-credential`.
    pub program: PathBuf,
    /// What it needs to find the sign-in.
    pub env: Vec<(String, String)>,
}

/// Which of two commits contains the other.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Newer {
    First,
    Second,
    /// Each has something that the other has not.
    Neither,
}

impl Upstream {
    /// `repository` is `owner/name`. No user, port or anything else of an address gets through, so
    /// what the owner reads on the page is all of it.
    pub fn at(host: &str, repository: &str, branch: &str) -> Result<Self> {
        let word = |text: &str| {
            let plain = |c: char| c.is_ascii_alphanumeric() || "-_.".contains(c);
            (1..=100).contains(&text.len())
                && text.chars().all(plain)
                && !text.starts_with(['-', '.'])
                && !text.contains("..")
        };
        let parts: Vec<_> = repository.split('/').collect();
        if !(word(host) && host.contains('.') && !host.contains('_')) {
            return refused("The host has to be a name such as github.com");
        }
        if parts.len() != 2 || !parts.iter().all(|part| word(part)) {
            return refused("The repository has to be its owner and its name, such as tide/timer");
        }
        Ok(Self {
            host: host.into(),
            repository: repository.into(),
            address: format!("https://{host}/{repository}.git"),
            branch: branch.into(),
            name: format!("{branch} at {host}/{repository}"),
        })
    }

    /// The same branch, read from a folder instead. For tests.
    pub fn stand_in(self, repositories: &Path) -> Self {
        let place = self.address.trim_start_matches("https://");
        let address = repositories.join(place).to_string_lossy().into_owned();
        Self { address, ..self }
    }

    /// Another host, repository or branch is another reference, so none is taken for another.
    fn reference(&self) -> String {
        let hex: String = self.name.bytes().map(|b| format!("{b:02x}")).collect();
        format!("refs/orchard/upstream/{hex}")
    }
}

impl Project {
    /// Reads its newest commit now. It asks nobody anything, runs no hook, follows no other
    /// address and brings nothing but this branch.
    pub fn read_upstream(&self, from: &Upstream, sign_in: Option<&SignIn>) -> Result<Commit> {
        let branch = format!("refs/heads/{}", from.branch);
        let valid = self.git().args(["check-ref-format", &branch]).output(b"")?;
        if !valid.status.success() {
            return refused("That is not a branch name");
        }
        let to = from.reference();
        let fetched = self
            .toward(from, sign_in)
            .args(FETCH)
            .arg("--")
            .arg(&from.address)
            .arg(format!("+{branch}:{to}"))
            .output_within(READING, b"")?;
        if !fetched.status.success() {
            let said = plain(fetched.stderr.trim_ascii(), 300);
            return refused(format!(
                "The branch {} could not be read: {said}",
                from.name
            ));
        }
        let read = self.at(&to)?;
        read.map_or_else(|| refused("The branch was not read"), Ok)
    }

    /// Git that may reach this one address, with the owner's sign-in for this one call.
    pub(super) fn toward(&self, to: &Upstream, sign_in: Option<&SignIn>) -> Git {
        let git = self.git();
        if !to.address.starts_with("https://") {
            return git;
        }
        let git = git
            .set("protocol.https.allow", "always")
            .set("http.followRedirects", "false");
        match sign_in {
            Some(sign_in) => sign_in.give(git),
            None => git,
        }
    }

    /// Its newest commit when it was last read, also by an earlier Host.
    pub fn known_upstream(&self, from: &Upstream) -> Result<Option<Commit>> {
        self.at(&from.reference())
    }

    /// Both are in this copy. Of the same commit it is the first.
    pub fn newer(&self, first: &Commit, second: &Commit) -> Result<Newer> {
        Ok(match self.is_ancestor(second, first)? {
            true => Newer::First,
            false if self.is_ancestor(first, second)? => Newer::Second,
            false => Newer::Neither,
        })
    }
}

impl SignIn {
    fn give(&self, git: Git) -> Git {
        // Git hands this to a shell.
        let program = self.program.to_string_lossy().replace('\'', r"'\''");
        let helper = format!("!'{program}' auth git-credential");
        let env = self.env.iter();
        env.fold(
            git.set("credential.helper", &helper),
            |git, (name, value)| git.env(name, value),
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_address_is_only_what_the_owner_reads() {
        let good = Upstream::at("github.com", "tide/timer.js", "next").unwrap();
        assert_eq!(good.address, "https://github.com/tide/timer.js.git");
        for (host, repository) in [
            ("github.com:8080", "tide/timer"),
            ("me@github.com", "tide/timer"),
            ("-github.com", "tide/timer"),
            ("localhost", "tide/timer"),
            ("github.com", "timer"),
            ("github.com", "tide/timer/more"),
            ("github.com", "../timer"),
            ("github.com", "tide/ti mer"),
            ("github.com", "tide/timer?x"),
            ("github.com", ""),
        ] {
            assert!(
                Upstream::at(host, repository, "next").is_err(),
                "{host} {repository}"
            );
        }
    }

    #[test]
    fn the_sign_in_is_asked_once_and_not_kept() {
        let dir = tempfile::tempdir().unwrap();
        let copy = Project::open(&dir.path().join("copy")).unwrap();
        let program = dir.path().join("it's gh");
        let sign_in = SignIn {
            program,
            env: vec![("HOME".into(), "/home/kim".into())],
        };
        let command = sign_in.give(copy.git()).command();
        let env: Vec<_> = command.get_envs().filter_map(|(_, value)| value).collect();
        let helper = format!(
            r"!'{}/it'\''s gh' auth git-credential",
            dir.path().display()
        );
        assert!(env.iter().any(|value| *value == helper.as_str()), "{env:?}");
        assert!(env.iter().any(|value| *value == "/home/kim"));
        let settings = std::fs::read_to_string(dir.path().join("copy/config")).unwrap();
        assert!(!settings.contains("credential"), "{settings}");
    }
}
