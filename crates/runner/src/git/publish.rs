//! Sends the work of a finished task: one commit, one new branch, one pull request. Every step first
//! looks whether an earlier try did it, so it can be asked for again after any stop. See decision
//! 014.

use std::time::Duration;

use serde::Deserialize;
use serde_json::json;

use super::{Commit, Project, SignIn, Upstream, sending::no_answer};
use crate::{
    error::{Result, failed, refused},
    text::plain,
};

const SENDING: Duration = Duration::from_secs(300);

/// Everything that goes into the commit. The same makes the same commit, with the same ID.
#[derive(Debug, Clone)]
pub struct OneCommit {
    pub parent: Commit,
    /// The accepted save. Only its files are sent, not what an agent wrote about them.
    pub files: Commit,
    /// Name and address, as [`super::author`] gives them.
    pub author: String,
    /// In seconds since 1970, for the author and the committer.
    pub at: i64,
    pub title: String,
    /// A line of Orchard's own.
    pub credit: String,
}

#[derive(Debug, Clone)]
pub struct Request {
    pub place: Upstream,
    pub sign_in: SignIn,
    pub branch: String,
    pub commit: Commit,
    pub title: String,
    pub text: String,
}

/// Whether something is there. A lost answer leaves that open.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Known {
    No,
    Yes,
    Maybe,
}

/// What is there of what the owner sent.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Got {
    /// Our commit, on its branch.
    pub branch: Known,
    pub request: Known,
}

impl Got {
    /// Before the first try.
    pub const NOTHING: Self = Self {
        branch: Known::No,
        request: Known::No,
    };
    /// After a try that nobody saw the end of.
    pub const UNKNOWN: Self = Self {
        branch: Known::Maybe,
        request: Known::Maybe,
    };
}

/// How a pull request stood when it was found. Nobody follows it yet.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Stood {
    Open,
    Closed,
    Merged,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Opened {
    pub number: u64,
    pub stood: Stood,
    /// `false` if somebody went on with the branch, so that it has something else too.
    pub as_sent: bool,
}

/// What there is already of our commit.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Found {
    Nothing,
    Ours(Opened),
    /// Somebody opened one for another branch, or changed that of ours.
    Elsewhere {
        number: u64,
        base: String,
    },
}

/// It did not get to the end.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Half {
    pub got: Got,
    /// For people.
    pub why: String,
}

struct NotOpened {
    error: crate::Error,
    /// GitHub said no, so there is none. Otherwise nobody knows.
    refused: bool,
}

/// What the branch has.
enum At {
    Nothing,
    Ours,
    Other,
}

#[derive(Deserialize)]
struct Listed {
    number: u64,
    state: String,
    merged_at: Option<String>,
    head: Head,
    base: Base,
}

#[derive(Deserialize)]
struct Base {
    #[serde(rename = "ref")]
    name: String,
}

impl Listed {
    fn opened(&self, sent: &Commit) -> Opened {
        Opened {
            number: self.number,
            stood: match (&self.merged_at, &*self.state) {
                (Some(_), _) => Stood::Merged,
                (None, "closed") => Stood::Closed,
                _ => Stood::Open,
            },
            // Somebody can change the branch at any time.
            as_sent: self.head.sha == sent.as_str(),
        }
    }
}

#[derive(Deserialize)]
struct Head {
    sha: String,
    /// The branch.
    #[serde(rename = "ref", default)]
    name: String,
    /// Where the branch is. Missing if that repository was removed.
    repo: Option<Whose>,
}

#[derive(Deserialize)]
struct Whose {
    full_name: String,
}

impl Project {
    pub fn commit_to_send(&self, one: &OneCommit) -> Result<Commit> {
        let who = one.author.strip_suffix('>');
        let Some((name, address)) = who.and_then(|who| who.rsplit_once(" <")) else {
            return failed("The author is not a name and an address");
        };
        let message = format!("{}\n\n{}\n", one.title, one.credit);
        let id = self
            .dated(&format!("@{} +0000", one.at))
            .env("GIT_AUTHOR_NAME", name)
            .env("GIT_AUTHOR_EMAIL", address)
            .env("GIT_COMMITTER_NAME", name)
            .env("GIT_COMMITTER_EMAIL", address)
            .args(["commit-tree", &self.tree(&one.files)?])
            .args(["-p", one.parent.as_str()])
            .word(message.as_bytes())?;
        let commit = Commit::parse(&id)?;
        // Git leaves some signs out of a name. The owner agreed to what they saw.
        let said = self
            .git()
            .args(["show", "--no-patch", "--format=%an <%ae>%n%cn <%ce>%n%B"])
            .arg(commit.as_str())
            .run(b"")?;
        let wanted = format!("{0}\n{0}\n{message}", one.author);
        if String::from_utf8_lossy(&said).trim_end() != wanted.trim_end() {
            return failed("Git made another commit than the one that was shown");
        }
        // So that it stays here, however long sending it takes.
        let keep = format!("refs/orchard/sent/{commit}");
        let kept = self.git().args(["update-ref", &keep, commit.as_str()]);
        kept.run(b"")?;
        Ok(commit)
    }

    /// Brings the commit there and opens the pull request, or finds what an earlier try did. `got` is
    /// how far that one came.
    pub fn send(&self, one: &Request, mut got: Got) -> std::result::Result<Opened, Half> {
        // Until something new is known, what an earlier try left still counts.
        let half = |got, error: crate::Error| Half {
            got,
            why: error.to_string(),
        };
        // First, because the branch of a merged one can be gone, and must not come back.
        let again = got != Got::NOTHING;
        match one.find(again).map_err(|error| half(got, error))? {
            Found::Ours(opened) => return Ok(opened),
            Found::Elsewhere { number, base } => {
                let why = format!(
                    "Pull request #{number} at {} has this commit, but it is for {base} and not \
                     for {}. Change that there, or send it again under another name.",
                    one.place.repository, one.place.branch
                );
                return Err(Half { got, why });
            }
            // Of one whose answer was lost, this proves nothing yet. See [`Project::look`].
            Found::Nothing => {}
        }
        self.push(one, &mut got).map_err(|error| half(got, error))?;
        match one.open() {
            Ok(opened) => Ok(opened),
            Err(NotOpened { error, refused }) => {
                if refused {
                    return Err(half(got, error));
                }
                // Only the answer was lost. By then somebody can have gone on with the branch.
                if let Ok(Found::Ours(opened)) = one.find(true) {
                    return Ok(opened);
                }
                got.request = Known::Maybe;
                Err(half(got, error))
            }
        }
    }

    /// What is there now of an earlier try, which left `got`. It sends nothing. What was sent can
    /// arrive after this looked. So something that may be there is only missing if `settled`: the
    /// caller waited long enough.
    pub fn look(&self, one: &Request, got: Got, settled: bool) -> Result<(Found, Got)> {
        let found = one.find(true)?;
        let missing = |before| match before {
            Known::Maybe if !settled => Known::Maybe,
            _ => Known::No,
        };
        let branch = match self.branch_at(one)? {
            At::Ours => Known::Yes,
            At::Nothing | At::Other => missing(got.branch),
        };
        let request = match found {
            Found::Ours(_) => Known::Yes,
            _ => missing(got.request),
        };
        Ok((found, Got { branch, request }))
    }

    /// Adds the branch if there is none of this name. Nothing that is there is ever changed.
    fn push(&self, one: &Request, got: &mut Got) -> Result<()> {
        match self.branch_at(one)? {
            At::Ours => {
                got.branch = Known::Yes;
                return Ok(());
            }
            At::Other => return Err(one.has_something_else()),
            // Somebody removed it. One that may still arrive is not missing yet.
            At::Nothing if got.branch == Known::Yes => got.branch = Known::No,
            At::Nothing => {}
        }
        let branch = format!("refs/heads/{}", one.branch);
        let sent = self
            .toward(&one.place, Some(&one.sign_in))
            .args(["push", "--quiet", "--no-verify", "--no-follow-tags"])
            .arg("--recurse-submodules=no")
            // Nothing after the colon: only if there is no such branch.
            .arg(format!("--force-with-lease={branch}:"))
            .args(["--", &one.place.address])
            .arg(format!("{}:{branch}", one.commit))
            .run_within(SENDING, b"");
        let Err(error) = sent else {
            got.branch = Known::Yes;
            return Ok(());
        };
        // Only the answer can be lost.
        match self.branch_at(one) {
            Ok(At::Ours) => {
                got.branch = Known::Yes;
                Ok(())
            }
            Ok(At::Other) => Err(one.has_something_else()),
            looked => {
                // Without a clear no, it can still arrive.
                if looked.is_err() || !error.to_string().contains("rejected]") {
                    got.branch = Known::Maybe;
                }
                refused(format!(
                    "The branch {} could not be sent to {}: {error}",
                    one.branch, one.place.repository
                ))
            }
        }
    }

    fn branch_at(&self, one: &Request) -> Result<At> {
        let branch = format!("refs/heads/{}", one.branch);
        let said = self
            .toward(&one.place, Some(&one.sign_in))
            .args(["ls-remote", "--refs", "--", &one.place.address, &branch])
            .output_within(super::sending::ASKING, b"")?;
        if !said.status.success() {
            let said = plain(said.stderr.trim_ascii(), 300);
            return refused(format!(
                "The branches of {} could not be read: {said}",
                one.place.repository
            ));
        }
        let said = String::from_utf8_lossy(&said.stdout).into_owned();
        let mut there = said.lines().filter_map(|line| line.split_once('\t'));
        Ok(match there.find(|(_, name)| *name == branch) {
            None => At::Nothing,
            Some((id, _)) if id == one.commit.as_str() => At::Ours,
            Some(_) => At::Other,
        })
    }
}

impl Request {
    fn has_something_else(&self) -> crate::Error {
        crate::Error::Refused(format!(
            "{} has a branch {} with something else in it. Orchard changed nothing there.",
            self.place.repository, self.branch
        ))
    }

    /// The pull request that was opened for exactly this commit, also if it is closed or merged.
    /// `again` if it can be from an earlier try. Then somebody can have gone on with the branch.
    pub fn find(&self, again: bool) -> Result<Found> {
        let repository = &self.place.repository;
        let owner = repository.split('/').next().unwrap_or_default();
        let answer = self.sign_in.api(
            &self.place,
            &[
                "--method",
                "GET",
                &format!("repos/{repository}/pulls"),
                "--raw-field",
                "state=all",
                "--raw-field",
                "per_page=100",
                "--raw-field",
                &format!("head={owner}:{}", self.branch),
            ],
            b"",
        )?;
        let Ok(all) = serde_json::from_slice::<Vec<Listed>>(&answer) else {
            return failed(format!(
                "{} listed its pull requests in an unknown form",
                self.place.host
            ));
        };
        let ours = |one: &&Listed| one.head.sha == self.commit.as_str();
        match self.for_our_base(all.iter().filter(ours)) {
            Found::Nothing if again => self.find_by_commit(),
            found => Ok(found),
        }
    }

    /// The one for the base that the owner agreed to, or else one for another.
    fn for_our_base<'a>(&self, all: impl Iterator<Item = &'a Listed>) -> Found {
        let mut elsewhere = Found::Nothing;
        for one in all {
            if one.base.name == self.place.branch {
                return Found::Ours(one.opened(&self.commit));
            }
            let number = one.number;
            let base = plain(one.base.name.as_bytes(), 200);
            elsewhere = Found::Elsewhere { number, base };
        }
        elsewhere
    }

    /// The one from our branch that has our commit, whatever came on top of it.
    fn find_by_commit(&self) -> Result<Found> {
        let path = format!(
            "repos/{}/commits/{}/pulls",
            self.place.repository, self.commit
        );
        let answer = self
            .sign_in
            .ask(&self.place, &["--method", "GET", &path], b"")?;
        if !answer.status.success() {
            let said = String::from_utf8_lossy(&answer.stderr);
            // The repository was there a moment ago, so it does not know the commit.
            if said.contains("HTTP 404") || said.contains("HTTP 422") {
                return Ok(Found::Nothing);
            }
            return refused(no_answer(&self.place, &answer));
        }
        let Ok(all) = serde_json::from_slice::<Vec<Listed>>(&answer.stdout) else {
            return failed(format!(
                "{} listed its pull requests in an unknown form",
                self.place.host
            ));
        };
        // Somebody's copy of the repository can have a branch of the same name, on top of ours.
        let is_here =
            |whose: &Whose| (whose.full_name).eq_ignore_ascii_case(&self.place.repository);
        let ours = |one: &&Listed| {
            one.head.name == self.branch && one.head.repo.as_ref().is_some_and(is_here)
        };
        Ok(self.for_our_base(all.iter().filter(ours)))
    }

    fn open(&self) -> std::result::Result<Opened, NotOpened> {
        let what = json!({
            "title": self.title,
            "body": self.text,
            "head": self.branch,
            "base": self.place.branch,
        });
        let path = format!("repos/{}/pulls", self.place.repository);
        let args = ["--method", "POST", &path, "--input", "-"];
        let lost = |error| NotOpened {
            error,
            refused: false,
        };
        let answer = self
            .sign_in
            .ask(&self.place, &args, what.to_string().as_bytes())
            .map_err(lost)?;
        if !answer.status.success() {
            // It never asked without a sign-in, and it names every refusal by its number.
            let refused = answer.status.code() == Some(4)
                || String::from_utf8_lossy(&answer.stderr).contains("(HTTP 4");
            return Err(NotOpened {
                error: crate::Error::Refused(no_answer(&self.place, &answer)),
                refused,
            });
        }
        let Ok(one) = serde_json::from_slice::<Listed>(&answer.stdout) else {
            let why = "The answer about the pull request has an unknown form";
            return Err(lost(crate::Error::Failed(why.into())));
        };
        Ok(one.opened(&self.commit))
    }
}
