//! Sends the work of a finished task: one commit, one new branch, one pull request. Every step first
//! looks whether an earlier try did it, so it can be asked for again after any stop. See decision
//! 014.

use std::time::Duration;

use serde::Deserialize;
use serde_json::json;

use super::{Commit, Project, SignIn, Upstream};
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

/// How far it came, for people.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Half {
    /// The commit is there, on its branch.
    pub pushed: bool,
    pub why: String,
}

#[derive(Deserialize)]
struct Listed {
    number: u64,
    head: Head,
}

#[derive(Deserialize)]
struct Head {
    sha: String,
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

    /// Brings the commit there and opens the pull request, or finds what an earlier try did. Gives
    /// its number.
    pub fn send(&self, one: &Request) -> std::result::Result<u64, Half> {
        let half = |pushed| {
            move |error: crate::Error| Half {
                pushed,
                why: error.to_string(),
            }
        };
        // First, because the branch of a merged one can be gone, and must not come back.
        if let Some(number) = one.find().map_err(half(false))? {
            return Ok(number);
        }
        self.push(one).map_err(half(false))?;
        one.open().map_err(half(true))
    }

    /// Adds the branch if there is none of this name. Nothing that is there is ever changed.
    fn push(&self, one: &Request) -> Result<()> {
        if self.is_there(one)? {
            return Ok(());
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
        match sent {
            Ok(_) => Ok(()),
            // Only the answer can be lost.
            Err(_) if self.is_there(one).unwrap_or(false) => Ok(()),
            Err(error) => refused(format!(
                "The branch {} could not be sent to {}: {error}",
                one.branch, one.place.repository
            )),
        }
    }

    /// Whether the branch is there with our commit. Refused if it has something else.
    fn is_there(&self, one: &Request) -> Result<bool> {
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
        match there.find(|(_, name)| *name == branch) {
            None => Ok(false),
            Some((id, _)) if id == one.commit.as_str() => Ok(true),
            Some(_) => refused(format!(
                "{} has a branch {} with something else in it. Orchard changed nothing there.",
                one.place.repository, one.branch
            )),
        }
    }
}

impl Request {
    /// The pull request that was opened for exactly this commit, also if it is closed or merged.
    pub fn find(&self) -> Result<Option<u64>> {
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
        let ours = all.iter().find(|one| one.head.sha == self.commit.as_str());
        Ok(ours.map(|one| one.number))
    }

    fn open(&self) -> Result<u64> {
        let what = json!({
            "title": self.title,
            "body": self.text,
            "head": self.branch,
            "base": self.place.branch,
        });
        let path = format!("repos/{}/pulls", self.place.repository);
        let answer = self.sign_in.api(
            &self.place,
            &["--method", "POST", &path, "--input", "-"],
            what.to_string().as_bytes(),
        );
        let opened = answer.and_then(|answer| {
            let opened = serde_json::from_slice::<Listed>(&answer);
            opened.or_else(|_| failed("The answer about the pull request has an unknown form"))
        });
        match opened {
            Ok(one) => Ok(one.number),
            // Only the answer can be lost.
            Err(error) => match self.find() {
                Ok(Some(number)) => Ok(number),
                _ => Err(error),
            },
        }
    }
}
