//! The newest base branch comes into a task that is not finished. Orchard does it in its own copy,
//! and no program of the project runs.

use std::time::Duration;

use super::{Commit, Project, command::said, files::shown};
use crate::error::{Result, failed, refused};

/// The work of a task and a newer commit of the base branch in one commit.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Joined {
    /// Its first parent is the work. It is the newer one itself if there was no work yet.
    pub commit: Commit,
    /// The files that did not fit. Where lines of a text differ, it has both sides, between marks
    /// that name the two commits. Of other files it has one side.
    pub conflicts: Vec<String>,
}

impl Project {
    /// `None` if the work has the newer one already. Git ends after `limit`, and that is an error.
    /// It writes a commit and moves nothing.
    pub fn join(
        &self,
        limit: Duration,
        work: &Commit,
        newer: &Commit,
        note: &str,
    ) -> Result<Option<Joined>> {
        if self.is_ancestor(newer, work)? {
            return Ok(None);
        }
        if self.is_ancestor(work, newer)? {
            return Ok(Some(Joined {
                commit: newer.clone(),
                conflicts: vec![],
            }));
        }
        if self.common(work, newer)?.is_none() {
            return refused(
                "Git finds no commit that both have, so Orchard cannot bring them together. If the \
                 history in your folder is cut off, run git fetch --unshallow there.",
            );
        }
        let (tree, conflicts) = self.merge(limit, None, None, work, newer)?;
        let commit = self.commit_on(&tree, &[work, newer], note)?;
        Ok(Some(Joined { commit, conflicts }))
    }

    /// What [`Project::join`] would bring in: how many commits, and the files that would not fit.
    /// Nothing is written that stays.
    pub fn would_join(
        &self,
        limit: Duration,
        work: &Commit,
        newer: &Commit,
    ) -> Result<(usize, Vec<String>)> {
        let Some(commits) = self.more_than(work, newer)? else {
            return failed("Orchard's copy of the project does not hold both commits");
        };
        // Without any work of its own, nothing has to fit.
        if commits == 0 || self.is_ancestor(work, newer)? {
            return Ok((commits, vec![]));
        }
        let (_, conflicts) = self.together(limit, None, work, newer)?;
        Ok((commits, conflicts))
    }

    /// The files that still have marks of [`Project::join`] with one of these commits. Other lines
    /// that look like marks do not count.
    pub fn marks_left(&self, commit: &Commit, joined: &[Commit]) -> Result<Vec<String>> {
        if joined.is_empty() {
            return Ok(vec![]);
        }
        let ids: Vec<_> = joined.iter().map(Commit::as_str).collect();
        // Where a file has two names, the name comes after the commit.
        let marks = format!("^(<{{7,}}|>{{7,}}) ({})(:|\r?$)", ids.join("|"));
        let found = self
            .git()
            .args(["grep", "--files-with-matches", "--full-name", "-z", "-E"])
            .args(["-e", &marks, commit.as_str(), "--"])
            .output(b"")?;
        match found.status.code() {
            Some(0) => {}
            Some(1) => return Ok(vec![]),
            _ => return failed(format!("git: {}", said(&found.stderr, 300))),
        }
        let of = format!("{commit}:");
        let names = found
            .stdout
            .split(|b| *b == 0)
            .filter(|name| !name.is_empty());
        let names = names.map(|name| shown(name.strip_prefix(of.as_bytes()).unwrap_or(name)));
        Ok(names.collect())
    }
}
