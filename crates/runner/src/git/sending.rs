//! What would leave this computer with a pull request, and what speaks against it. Nothing is sent
//! here. See decision 014.

use std::{
    path::Path,
    process::{Command, Output},
    time::Duration,
};

use serde::Deserialize;

use super::{
    Commit, Project, SignIn, Upstream,
    command::{Git, output_within, said},
    files::shown,
};
use crate::{
    error::{Result, failed, refused},
    text::plain,
};

pub(super) const ASKING: Duration = Duration::from_secs(30);
/// Files that GitHub runs, from the branch that was sent.
const WORKFLOWS: &str = ".github/workflows";

/// A repository elsewhere, as its host describes it to the owner.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Place {
    /// Everybody can read it.
    pub public: bool,
    /// Everybody in the company that owns it can, and nobody else.
    pub internal: bool,
    /// Whether it takes changed workflow files from this sign-in. `None` if it does not say, as for
    /// some kinds of sign-in.
    pub takes_workflows: Option<bool>,
}

/// The changed files of the kind that GitHub runs.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Programs {
    /// GitHub can run them, also from a branch that nobody merged.
    pub run: Vec<String>,
    /// These are gone. GitHub asks for the same right to take that.
    pub removed: Vec<String>,
}

#[derive(Deserialize)]
struct Described {
    full_name: String,
    private: bool,
    /// Missing on an older GitHub of a company.
    visibility: Option<String>,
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
        let answer = self.api(place, &["--include", &format!("repos/{repository}")], b"")?;
        let (head, body) = head_and_body(&answer);
        let Ok(said) = serde_json::from_slice::<Described>(body) else {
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
            internal: said.private && said.visibility.as_deref() == Some("internal"),
            takes_workflows: scopes(head).map(|all| all.contains(&"workflow".into())),
        })
    }

    /// Asks the host of `place` once, with the owner's sign-in. `input` is for what is too long or
    /// too private for a list of processes.
    pub(super) fn api(&self, place: &Upstream, args: &[&str], input: &[u8]) -> Result<Vec<u8>> {
        let answer = self.ask(place, args, input)?;
        match answer.status.success() {
            true => Ok(answer.stdout),
            false => refused(no_answer(place, &answer)),
        }
    }

    /// The same, for a caller that looks at a refusal itself.
    pub(super) fn ask(&self, place: &Upstream, args: &[&str], input: &[u8]) -> Result<Output> {
        let mut command = Command::new(&self.program);
        command
            .args(["api", "--hostname", &place.host])
            .args(args)
            .env_clear()
            .env("PATH", std::env::var_os("PATH").unwrap_or_default())
            .env("GH_PROMPT_DISABLED", "1")
            .env("GH_NO_UPDATE_NOTIFIER", "1")
            .env("NO_COLOR", "1")
            .envs(self.env.iter().map(|(name, value)| (name, value)))
            .current_dir("/");
        output_within("gh", command, ASKING, input)
    }
}

/// Why there is no answer, for people.
pub(super) fn no_answer(place: &Upstream, answer: &Output) -> String {
    let Upstream {
        host, repository, ..
    } = place;
    let said = said(&answer.stderr, 300);
    // Its own code for a missing sign-in.
    if answer.status.code() == Some(4) || said.contains("HTTP 401") {
        return format!(
            "gh is not signed in at {host}. Run gh auth login --hostname {host} in a terminal."
        );
    }
    if said.contains("HTTP 404") {
        return format!(
            "There is no {repository} at {host}, or your sign-in in gh may not see it."
        );
    }
    format!("{host} could not be asked about {repository}: {said}")
}

/// The first empty line ends the lines about an answer.
fn head_and_body(answer: &[u8]) -> (&[u8], &[u8]) {
    let end = |sign: &[u8]| {
        let at = answer.windows(sign.len()).position(|part| part == sign)?;
        Some((&answer[..at], &answer[at + sign.len()..]))
    };
    end(b"\r\n\r\n")
        .or_else(|| end(b"\n\n"))
        .filter(|_| answer.starts_with(b"HTTP/"))
        .unwrap_or((b"", answer))
}

/// What a sign-in may do, if the host says it. It does so for the one that `gh auth login` makes.
fn scopes(head: &[u8]) -> Option<Vec<String>> {
    let head = String::from_utf8_lossy(head).to_ascii_lowercase();
    let line = head
        .lines()
        .find_map(|line| line.strip_prefix("x-oauth-scopes:"))?;
    let all = line.split(',').map(str::trim).filter(|one| !one.is_empty());
    Some(all.map(str::to_owned).collect::<Vec<_>>()).filter(|all| !all.is_empty())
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
        Some(end) if said.status.success() => return Ok(line[..=end].into()),
        _ => {}
    }
    let why = plain(said.stderr.trim_ascii(), 300);
    if why.contains("Please tell me who you are") {
        return refused(
            "Your git does not say who you are, and the commit carries your name. Set user.name \
             and user.email with git config.",
        );
    }
    refused(format!("Your git could not say who you are: {why}"))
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

    /// Whether `there` has all of this work already, also if a squash made another commit of it.
    /// Then bringing both together changes nothing there.
    pub fn has_the_work(&self, there: &Commit, work: &Commit) -> Result<bool> {
        let both = self
            .git()
            .args(["merge-tree", "--write-tree", "--no-messages"])
            .args([there.as_str(), work.as_str()])
            .output(b"")?;
        match both.status.code() {
            Some(0) => {
                let tree = String::from_utf8_lossy(&both.stdout).into_owned();
                Ok(tree.trim() == self.tree(there)?)
            }
            // They do not fit together, so something of it is not there.
            Some(1) => Ok(false),
            _ => failed(format!("git: {}", plain(both.stderr.trim_ascii(), 300))),
        }
    }

    pub fn programs(&self, from: &Commit, to: &Commit) -> Result<Programs> {
        let changed = |which: &str| -> Result<Vec<String>> {
            let changed = self
                .git()
                .args(["diff", "--name-only", "-z", "--no-renames", "--no-ext-diff"])
                .args([which, from.as_str(), to.as_str(), "--", WORKFLOWS])
                .run(b"")?;
            let paths = changed.split(|b| *b == 0).filter(|path| !path.is_empty());
            Ok(paths.map(shown).collect())
        };
        Ok(Programs {
            run: changed("--diff-filter=d")?,
            removed: changed("--diff-filter=D")?,
        })
    }

    /// Which of these branches cannot be added at the place, because it has one of this name, one
    /// below it or one that it would be below.
    pub fn taken(
        &self,
        place: &Upstream,
        sign_in: Option<&SignIn>,
        branches: &[&str],
    ) -> Result<Vec<bool>> {
        let above = |branch: &str| {
            let ends = branch.match_indices('/').map(|(at, _)| at);
            ends.map(|at| branch[..at].to_owned()).collect::<Vec<_>>()
        };
        let mut wanted = Vec::new();
        for branch in branches {
            wanted.extend([(*branch).to_owned(), format!("{branch}/*")]);
            wanted.extend(above(branch));
        }
        let answer = self
            .toward(place, sign_in)
            .args(["ls-remote", "--refs", "--", &place.address])
            .args(wanted.iter().map(|name| format!("refs/heads/{name}")))
            .output_within(ASKING, b"")?;
        if !answer.status.success() {
            let said = said(&answer.stderr, 300);
            return refused(format!(
                "The branches of {} could not be read: {said}",
                place.repository
            ));
        }
        let said = String::from_utf8_lossy(&answer.stdout).into_owned();
        // It also names longer ones that end like this.
        let there: Vec<_> = said
            .lines()
            .filter_map(|line| line.split_once('\t')?.1.strip_prefix("refs/heads/"))
            .collect();
        let taken = |branch: &&str| {
            let below = format!("{branch}/");
            let above = above(branch);
            let in_the_way = |name: &&str| {
                name == branch || name.starts_with(&below) || above.iter().any(|one| one == name)
            };
            there.iter().any(in_the_way)
        };
        Ok(branches.iter().map(taken).collect())
    }
}
