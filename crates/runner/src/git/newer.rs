//! Orchard does it in its own copy, and no program of the project runs.

use std::{path::Path, time::Duration};

use super::{
    Commit, Project, Sent,
    command::said,
    files::shown,
    taken::{Names, words},
};
use crate::error::{Result, failed, refused};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Joined {
    /// Its first parent is the work. It is the newer one itself if there was no work yet.
    pub commit: Commit,
    /// The files that did not fit. Where lines of a text differ, it has both sides, between marks
    /// that name the two commits. Of other files it has one side. If one name is a file on one side
    /// and a folder or a link on the other, git gives the file another name: see [`by_git`].
    pub conflicts: Vec<String>,
    /// Files whose work was merged into the base branch and taken out there again. That is taken
    /// out of the work too, and git calls it no conflict.
    pub taken_back: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WouldJoin {
    /// How many commits the work does not have.
    pub commits: usize,
    /// As in [`Joined`], like the next.
    pub conflicts: Vec<String>,
    pub taken_back: Vec<String>,
}

/// What a newer base branch comes into.
#[derive(Debug, Clone, Copy)]
pub struct WorkSoFar<'a> {
    /// Where it began.
    pub start: &'a Commit,
    pub files: &'a Commit,
    /// What was sent of it, the newest first.
    pub sent: &'a [Sent],
    /// It began on work of somebody that the base branch got since, maybe as another commit, because a
    /// squash makes one. Then the start says what of it is this task's own, also if the base branch does
    /// not have that commit.
    pub on_merged: bool,
}

#[derive(Default)]
struct Meets {
    /// `None` if there was no work yet. Then the newer commit has all of it.
    tree: Option<String>,
    conflicts: Names,
    taken_back: Names,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Apart {
    pub work: Commit,
    pub newer: Commit,
    /// As in [`Joined`].
    pub conflicts: Vec<String>,
    /// Somebody looked at the files since, and handed them in.
    pub settled: bool,
}

pub(super) struct Conflicts {
    /// As they are called in the tree of the merge.
    pub raw: Names,
    /// As the project calls them.
    pub real: Names,
}

/// The name that a file has in the project, if git added one of these commits at its end. It does
/// that with a file in the way of a folder, and a number follows if that name is taken too.
pub(super) fn by_git<'a>(name: &'a [u8], sides: &[&str]) -> Option<&'a [u8]> {
    let digits = name.iter().rev().take_while(|b| b.is_ascii_digit()).count();
    let numbered = name[..name.len() - digits].strip_suffix(b"_");
    let numbered = numbered.filter(|_| digits > 0);
    [Some(name), numbered]
        .into_iter()
        .flatten()
        .find_map(|name| {
            let ends = |side: &&str| name.strip_suffix(side.as_bytes())?.strip_suffix(b"~");
            sides.iter().find_map(ends)
        })
}

impl Project {
    /// `None` if the work has the newer one already. Git ends after `limit`, and that is an error. It
    /// writes a commit and moves nothing.
    pub fn join(
        &self,
        limit: Duration,
        work: WorkSoFar<'_>,
        newer: &Commit,
        note: &str,
    ) -> Result<Option<Joined>> {
        let Some(meets) = self.meets(None, limit, work, newer)? else {
            return Ok(None);
        };
        let commit = match &meets.tree {
            Some(tree) => self.commit_on(tree, &[work.files, newer], note)?,
            None => newer.clone(),
        };
        Ok(Some(Joined {
            commit,
            conflicts: words(&meets.conflicts),
            taken_back: words(&meets.taken_back),
        }))
    }

    /// Nothing is written that stays.
    pub fn would_join(
        &self,
        limit: Duration,
        work: WorkSoFar<'_>,
        newer: &Commit,
    ) -> Result<WouldJoin> {
        let Some(commits) = self.more_than(work.files, newer)? else {
            return failed("Orchard's copy of the project does not hold both commits");
        };
        let meets = self.to_ask(|objects| self.meets(Some(objects), limit, work, newer))?;
        let meets = meets.unwrap_or_default();
        Ok(WouldJoin {
            commits,
            conflicts: words(&meets.conflicts),
            taken_back: words(&meets.taken_back),
        })
    }

    fn meets(
        &self,
        objects: Option<&Path>,
        limit: Duration,
        of: WorkSoFar<'_>,
        newer: &Commit,
    ) -> Result<Option<Meets>> {
        let (start, work) = (of.start, of.files);
        let from = self.goes_on(of, newer)?;
        if self.is_ancestor(newer, work)? {
            return Ok(None);
        }
        let (tree, conflicts) = if self.is_ancestor(work, newer)? {
            (None, Names::new())
        } else {
            let (tree, conflicts) = self.merge(limit, objects, from, work, newer)?;
            (Some(tree), conflicts.real)
        };
        let after = tree.as_deref().unwrap_or(newer.as_str());
        let lost = self.differ(objects, work.as_str(), after)?;
        let (mut taken_back, _) = self.gone(limit, of.sent, newer, (newer, start, work))?;
        taken_back.retain(|name| lost.contains(name) && !conflicts.contains(name));
        Ok(Some(Meets {
            tree,
            conflicts,
            taken_back,
        }))
    }

    /// Everything since the start counts as the task's own work. So a base branch without the start
    /// would make what others did look like that. Gives where both went apart, if git cannot tell.
    fn goes_on<'a>(&self, of: WorkSoFar<'a>, newer: &Commit) -> Result<Option<&'a Commit>> {
        match self
            .contained(std::slice::from_ref(of.start), newer)?
            .first()
        {
            Some(Some(true)) => Ok(None),
            Some(Some(false)) if of.on_merged => Ok(Some(of.start)),
            Some(Some(false)) => refused(
                "The base branch does not have the commit that this work began at. Somebody \
                 rewrote its history, or the project has another base branch now. So Orchard cannot \
                 bring it in: it could not tell this task's work from what others did. Make a new \
                 task that starts there.",
            ),
            _ => refused(
                "The history in your folder is cut off, so Orchard cannot tell whether the base \
                 branch still has the commit that this work began at. Run git fetch --unshallow \
                 there.",
            ),
        }
    }

    /// The files in which a conflict of [`Project::join`] is not solved. They have marks with one of
    /// the commits, a name that git made, or a line between two sides that neither side had. Other
    /// lines that look like marks do not count.
    pub fn unsolved(&self, commit: &Commit, all: &[Apart]) -> Result<Vec<String>> {
        if all.is_empty() {
            return Ok(vec![]);
        }
        let sides = all.iter().flat_map(|one| [&one.work, &one.newer]);
        let sides: Vec<_> = sides.map(Commit::as_str).collect();
        // Where a file has two names, the name comes after the commit.
        let marks = format!("^(<{{7,}}|>{{7,}}) ({})(:|\r?$)", sides.join("|"));
        let mut left = self.with_line(commit, &marks, &[])?;

        let names = self
            .git()
            .args(["ls-tree", "-r", "-z", "--name-only", commit.as_str()])
            .run(b"")?;
        let names = names.split(|b| *b == 0);
        let made = names.filter(|name| by_git(name, &sides).is_some());
        left.extend(made.map(shown));

        let open = |one: &&Apart| !one.settled && !one.conflicts.is_empty();
        for one in all.iter().filter(open) {
            let between = |commit| self.with_line(commit, "^={7}\r?$", &one.conflicts);
            let mut has = between(commit)?;
            if !has.is_empty() {
                let had = [between(&one.work)?, between(&one.newer)?].concat();
                has.retain(|name| !had.contains(name));
            }
            left.extend(has);
        }
        left.sort_unstable();
        left.dedup();
        Ok(left)
    }

    /// The files with such a line, only of these if any are named.
    fn with_line(&self, commit: &Commit, line: &str, files: &[String]) -> Result<Vec<String>> {
        let found = self
            .git()
            .args(["grep", "--files-with-matches", "--full-name", "-z", "-E"])
            .args(["-e", line, commit.as_str(), "--"])
            .args(files.iter().map(|file| format!(":(literal){file}")))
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
