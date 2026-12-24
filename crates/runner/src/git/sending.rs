//! What would leave this computer with a pull request, and what speaks against it. Nothing is sent
//! here. See decision 014.

use std::{path::Path, process::Command, time::Duration};

use serde::Deserialize;

use super::{
    Commit, Project, SignIn, Upstream,
    command::{Git, output_within},
    files::shown,
};
use crate::{
    error::{Result, failed, refused},
    text::plain,
};

const ASKING: Duration = Duration::from_secs(30);
/// Files that GitHub runs, from the branch that was sent.
const WORKFLOWS: &str = ".github/workflows";

/// A repository elsewhere, as its host describes it to the owner.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Place {
    /// Everybody can read it.
    pub public: bool,
}

/// What sending a commit can start at its place, before anybody merges.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Runs {
    pub any: bool,
    /// The files of these that the work changes.
    pub changed: Vec<String>,
}

#[derive(Deserialize)]
struct Described {
    full_name: String,
    private: bool,
    #[serde(default)]
    archived: bool,
    permissions: Option<Permissions>,
}

#[derive(Deserialize)]
struct Permissions {
    push: bool,
}

impl SignIn {
    /// Asks whether the owner may send work there, and who could read it then.
    pub fn look_at(&self, place: &Upstream) -> Result<Place> {
        let Upstream {
            host, repository, ..
        } = place;
        let mut command = Command::new(&self.program);
        command
            .args(["api", "--hostname", host, &format!("repos/{repository}")])
            .env_clear()
            .env("PATH", std::env::var_os("PATH").unwrap_or_default())
            .env("GH_PROMPT_DISABLED", "1")
            .env("GH_NO_UPDATE_NOTIFIER", "1")
            .env("NO_COLOR", "1")
            .envs(self.env.iter().map(|(name, value)| (name, value)))
            .current_dir("/");
        let answer = output_within("gh", command, ASKING, b"")?;
        if !answer.status.success() {
            let said = plain(answer.stderr.trim_ascii(), 300);
            // Its own code for a missing sign-in.
            if answer.status.code() == Some(4) || said.contains("HTTP 401") {
                return refused(format!(
                    "gh is not signed in at {host}. Run gh auth login --hostname {host} in a \
                     terminal."
                ));
            }
            if said.contains("HTTP 404") {
                return refused(format!(
                    "There is no {repository} at {host}, or your sign-in in gh may not see it."
                ));
            }
            return refused(format!(
                "{host} could not be asked about {repository}: {said}"
            ));
        }
        let Ok(said) = serde_json::from_slice::<Described>(&answer.stdout) else {
            return failed(format!("{host} described {repository} in an unknown form"));
        };
        if !said.full_name.eq_ignore_ascii_case(repository) {
            return refused(format!(
                "{repository} is called {} at {host} now. Change it in the project's settings.",
                plain(said.full_name.as_bytes(), 200)
            ));
        }
        if said.archived {
            return refused(format!(
                "{repository} is archived at {host}, so it takes no work."
            ));
        }
        if !said.permissions.is_some_and(|may| may.push) {
            return refused(format!(
                "Your sign-in in gh may read {repository} at {host}, but not send work there."
            ));
        }
        Ok(Place {
            public: !said.private,
        })
    }
}

/// Who the owner's own git says they are, in their repository `git`. `env` leads to the settings of
/// their account. It only reads, and it does not guess a name from the computer's.
pub fn author(git: &Path, env: &[(String, String)]) -> Result<String> {
    let mut asked = Git::at(git)
        .for_its_owner()
        .set("user.useConfigOnly", "true");
    for (name, value) in env {
        asked = asked.env(name, value);
    }
    let said = asked
        .args(["var", "GIT_AUTHOR_IDENT"])
        .output_within(ASKING, b"")?;
    let line = plain(said.stdout.trim_ascii(), 500);
    // After the address come the time and its zone.
    match line.rfind('>') {
        Some(end) if said.status.success() => Ok(line[..=end].into()),
        _ => refused(
            "Your git does not say who you are, and the commit carries your name. Set user.name \
             and user.email with git config.",
        ),
    }
}

impl Project {
    /// How many commits would go along that are not in `there`: all that `from` has more. `None` if
    /// nobody can tell, because the history here is cut off.
    pub fn more_than(&self, there: &Commit, from: &Commit) -> Result<Option<usize>> {
        match self.contained(std::slice::from_ref(from), there)?.first() {
            Some(Some(true)) => Ok(Some(0)),
            Some(Some(false)) => {
                let count = self
                    .git()
                    .args(["rev-list", "--count", from.as_str()])
                    .arg(format!("^{there}"))
                    .word(b"")?;
                match count.parse() {
                    Ok(count) => Ok(Some(count)),
                    Err(_) => failed("Git did not count the commits"),
                }
            }
            _ => Ok(None),
        }
    }

    pub fn same_files(&self, one: &Commit, other: &Commit) -> Result<bool> {
        Ok(self.tree(one)? == self.tree(other)?)
    }

    /// `base` is where the work is going to.
    pub fn runs(&self, base: &Commit, from: &Commit, to: &Commit) -> Result<Runs> {
        let list = |git: Git| -> Result<Vec<String>> {
            let paths = git.run(b"")?;
            let paths = paths.split(|b| *b == 0).filter(|path| !path.is_empty());
            Ok(paths.map(shown).collect())
        };
        let changed = self
            .git()
            .args(["diff", "--name-only", "-z", "--no-renames", "--no-ext-diff"])
            .args([from.as_str(), to.as_str(), "--", WORKFLOWS]);
        let changed = list(changed)?;
        let mut any = !changed.is_empty();
        for commit in [base, to] {
            let has = self
                .git()
                .args(["ls-tree", "-r", "--name-only", "-z", commit.as_str()])
                .args(["--", WORKFLOWS]);
            any = any || !list(has)?.is_empty();
        }
        Ok(Runs { any, changed })
    }

    /// Which of these branches are at the place already.
    pub fn taken(
        &self,
        place: &Upstream,
        sign_in: Option<&SignIn>,
        branches: &[&str],
    ) -> Result<Vec<bool>> {
        let wanted = |branch: &str| format!("refs/heads/{branch}");
        let said = self
            .toward(place, sign_in)
            .args(["ls-remote", "--refs", "--", &place.address])
            .args(branches.iter().map(|branch| wanted(branch)))
            .output_within(ASKING, b"")?;
        if !said.status.success() {
            let said = plain(said.stderr.trim_ascii(), 300);
            return refused(format!(
                "The branches of {} could not be read: {said}",
                place.repository
            ));
        }
        let said = String::from_utf8_lossy(&said.stdout).into_owned();
        // It also names longer ones that end like this.
        let there: Vec<_> = said
            .lines()
            .filter_map(|line| line.split_once('\t'))
            .collect();
        let taken = |branch: &&str| there.iter().any(|(_, name)| *name == wanted(branch));
        Ok(branches.iter().map(taken).collect())
    }
}
