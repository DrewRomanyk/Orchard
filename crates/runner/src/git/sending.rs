//! Nothing is sent here. See decision 014.

use std::{fmt, fs, path::Path, process::Output, time::Duration};

use serde::Deserialize;

use super::{
    Commit, Project, SignIn, Upstream,
    command::{Git, output_within, said},
    files::shown,
    newer::{Conflicts, by_git},
    publish::Who,
    taken::{Names, words},
};
use crate::{
    error::{Result, failed, refused},
    text::plain,
};

pub(super) const ASKING: Duration = Duration::from_secs(30);
/// Files that GitHub runs, from the branch that was sent.
const WORKFLOWS: &str = ".github/workflows";

/// As its host describes it to the owner.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Place {
    pub public: bool,
    /// Everybody in the company that owns it can read it, and nobody else.
    pub internal: bool,
    /// Whether it takes changed workflow files from this sign-in. `None` if it does not say, as for
    /// some kinds of sign-in.
    pub takes_workflows: Option<bool>,
}

/// Who is signed in at a place.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Account {
    /// As `github.com/583231`. It stays if somebody takes another name, and nobody else ever gets it.
    pub id: String,
    pub name: String,
}

/// One token of the owner's, for everything that belongs together. Whoever signs in as somebody else
/// meanwhile changes nothing of it, and nobody gets another one if it stops working.
#[derive(Clone)]
pub struct Held {
    pub sign_in: SignIn,
    /// The variable in which `gh` takes a token for this place.
    pub name: &'static str,
    pub token: String,
}

/// Without the token.
impl fmt::Debug for Held {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Held").field("name", &self.name).finish()
    }
}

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

/// All that `gh` reads a token from. The one that it is given has to be the only one.
const TOKENS: [&str; 4] = [
    "GH_TOKEN",
    "GITHUB_TOKEN",
    "GH_ENTERPRISE_TOKEN",
    "GITHUB_ENTERPRISE_TOKEN",
];

impl SignIn {
    /// Takes the token that `gh` has for this place now. The sign-in that comes back has only that one.
    pub fn hold(&self, place: &Upstream) -> Result<Held> {
        let host = &*place.host;
        let answer = self.run(&["auth", "token", "--hostname", host], b"")?;
        let token = String::from_utf8_lossy(&answer.stdout).trim().to_owned();
        let is_one = !token.is_empty() && token.bytes().all(|b| b.is_ascii_graphic());
        if !answer.status.success() || !is_one {
            return refused(format!(
                "gh gives no token for {host}. Run gh auth token --hostname {host} in a terminal."
            ));
        }
        // As `gh help environment` has it.
        let is_theirs = host == "github.com" || host.ends_with(".ghe.com");
        let name = if is_theirs {
            "GH_TOKEN"
        } else {
            "GH_ENTERPRISE_TOKEN"
        };
        let env = self
            .env
            .iter()
            .filter(|(name, _)| !TOKENS.contains(&&**name));
        let mut env: Vec<_> = env.cloned().collect();
        env.push((name.into(), token.clone()));
        Ok(Held {
            sign_in: Self {
                program: self.program.clone(),
                env,
            },
            name,
            token,
        })
    }

    /// `false` only if the place says that it takes this sign-in no more.
    pub fn still_works(&self, place: &Upstream) -> bool {
        let answer = self.ask(place, &["--method", "GET", "user"], b"");
        !answer.is_ok_and(|answer| is_signed_out(&answer))
    }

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

    /// `None` if the place tells this sign-in nothing about itself, such as that of an app.
    pub fn account(&self, place: &Upstream) -> Result<Option<Account>> {
        let who = self.signed_in_as(place)?;
        Ok(who.and_then(|who| {
            Some(Account {
                id: format!("{}/{}", place.host, who.id?),
                name: plain(who.login.as_bytes(), 100),
            })
        }))
    }

    pub(super) fn signed_in_as(&self, place: &Upstream) -> Result<Option<Who>> {
        let answer = self.ask(place, &["--method", "GET", "user"], b"")?;
        if answer.status.success() {
            return Ok(serde_json::from_slice(&answer.stdout).ok());
        }
        let said = String::from_utf8_lossy(&answer.stderr);
        match said.contains("(HTTP 403") || said.contains("(HTTP 404") {
            true => Ok(None),
            false => refused(no_answer(place, &answer)),
        }
    }

    /// Once, with the owner's sign-in. `input` is for what is too long or too private for a list of
    /// processes.
    pub(super) fn api(&self, place: &Upstream, args: &[&str], input: &[u8]) -> Result<Vec<u8>> {
        let answer = self.ask(place, args, input)?;
        match answer.status.success() {
            true => Ok(answer.stdout),
            false => refused(no_answer(place, &answer)),
        }
    }

    /// For a caller that looks at a refusal itself.
    pub(super) fn ask(&self, place: &Upstream, args: &[&str], input: &[u8]) -> Result<Output> {
        self.run(&[&["api", "--hostname", &place.host], args].concat(), input)
    }

    fn run(&self, args: &[&str], input: &[u8]) -> Result<Output> {
        let mut command = crate::guard::own::command(&self.program);
        command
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

fn is_signed_out(answer: &Output) -> bool {
    // gh has a code of its own for a missing sign-in.
    answer.status.code() == Some(4) || said(&answer.stderr, 300).contains("HTTP 401")
}

/// Why there is no answer, for people.
pub(super) fn no_answer(place: &Upstream, answer: &Output) -> String {
    let Upstream {
        host, repository, ..
    } = place;
    let said = said(&answer.stderr, 300);
    if is_signed_out(answer) {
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
    /// Then bringing both together changes nothing there. Git ends after `limit`, and that is an
    /// error.
    pub fn has_the_work(&self, limit: Duration, there: &Commit, work: &Commit) -> Result<bool> {
        let (tree, conflicts) = self.together(limit, None, there, work)?;
        // If they do not fit together, something of it is not there.
        Ok(conflicts.is_empty() && tree == self.tree(there)?)
    }

    /// Whether `sent` needs another commit with the same files, only to say that `newer` came in.
    /// It does if both do not fit together, or if they would give other files.
    pub fn needs_to_say(&self, limit: Duration, sent: &Commit, newer: &Commit) -> Result<bool> {
        Ok(!self.has_the_work(limit, sent, newer)?)
    }

    /// The files in which one commit with `work`, made on top of `parent`, does not fit together
    /// with `there`, which has `parent`. Without one, git looks where both went apart. Git ends after
    /// `limit`, and that is an error.
    ///
    /// Only what git itself does counts. A file of the project can ask for another way to merge,
    /// and nobody reads that here.
    pub fn conflicts(
        &self,
        limit: Duration,
        parent: Option<&Commit>,
        there: &Commit,
        work: &Commit,
    ) -> Result<Vec<String>> {
        let (_, conflicts) = self.together(limit, parent, there, work)?;
        Ok(conflicts)
    }

    fn together(
        &self,
        limit: Duration,
        from: Option<&Commit>,
        there: &Commit,
        work: &Commit,
    ) -> Result<(String, Vec<String>)> {
        self.to_ask(|objects| {
            let (tree, conflicts) = self.merge(limit, Some(objects), from, there, work)?;
            Ok((tree, words(&conflicts.real)))
        })
    }

    /// For what git writes to answer a question, because nobody needs that afterwards.
    pub(super) fn to_ask<T>(&self, ask: impl FnOnce(&Path) -> Result<T>) -> Result<T> {
        let objects = self.scratch("merge");
        let made = fs::create_dir_all(objects.join("info"))
            .and_then(|()| {
                let own = self
                    .dir
                    .join("objects")
                    .into_os_string()
                    .into_encoded_bytes();
                fs::write(objects.join("info/alternates"), [&own[..], b"\n"].concat())
            })
            .map_err(Into::into)
            .and_then(|()| ask(&objects));
        let _ = fs::remove_dir_all(&objects);
        made
    }

    /// The tree of both together, and the files that do not fit. What git writes goes into `objects`,
    /// or stays here. Marks for a conflict name the two commits.
    pub(super) fn merge(
        &self,
        limit: Duration,
        objects: Option<&Path>,
        from: Option<&Commit>,
        there: &Commit,
        work: &Commit,
    ) -> Result<(String, Conflicts)> {
        let mut git = self.git();
        if let Some(objects) = objects {
            git = git.env("GIT_OBJECT_DIRECTORY", objects);
        }
        let both = git
            .args(["merge-tree", "--write-tree", "--no-messages"])
            .args(["--name-only", "-z"])
            .args(from.map(|from| format!("--merge-base={from}")))
            .args([there.as_str(), work.as_str()])
            .output_within(limit, b"")?;
        // With conflicts it ends with 1 and names the tree. Git 2.43 also ends with 1 if a commit is
        // missing, and then it names nothing.
        if !matches!(both.status.code(), Some(0 | 1)) || both.stdout.is_empty() {
            return failed(format!("git: {}", said(&both.stderr, 300)));
        }
        let mut parts = both.stdout.split(|b| *b == 0).filter(|one| !one.is_empty());
        let tree = String::from_utf8_lossy(parts.next().unwrap_or_default()).into_owned();
        let sides = [there.as_str(), work.as_str()];
        let raw: Names = parts.map(<[u8]>::to_vec).collect();
        let real = raw.iter().map(|name| by_git(name, &sides).unwrap_or(name));
        let real: Names = real.map(<[u8]>::to_vec).collect();
        // Silence about a conflict would look as if there were none.
        if raw.is_empty() == (both.status.code() == Some(1)) {
            return failed("Git did not say which files do not fit together");
        }
        Ok((tree, Conflicts { raw, real }))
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
