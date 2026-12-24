//! What somebody took out of the base branch again after it was merged. Without a look at that, the
//! next commit of the task would bring only what came later, and nobody would hear of the rest.

use std::{
    collections::BTreeSet,
    path::Path,
    time::{Duration, Instant},
};

use super::{Commit, Project, files::shown};
use crate::error::Result;

/// Paths as git names them.
pub(super) type Names = BTreeSet<Vec<u8>>;

/// A commit that was sent for a task before.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Sent {
    /// Its work is everything since this one.
    pub began: Commit,
    pub commit: Commit,
    /// What the place made of it at the merge, if that is another commit.
    pub merged_as: Option<Commit>,
}

/// The files that lack some of what was merged.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct TakenBack {
    pub files: Vec<String>,
    /// Others changed the same lines of another file, so git cannot tell about that one.
    pub unsure: bool,
}

pub(super) fn words(names: &Names) -> Vec<String> {
    names.iter().map(|name| shown(name)).collect()
}

impl Project {
    /// What `there` lacks of all that was sent, the newest first, as far as `reached` has it: the
    /// next commit of the task does not bring that again. Two things do not count. The newest one
    /// that was sent lacks it too, so the task itself took it out. Or the work goes on from `start`,
    /// which has the same file already, so whoever brought that in knows of it. Git ends after
    /// `limit`, and that is an error.
    pub fn taken_back(
        &self,
        limit: Duration,
        sent: &[Sent],
        there: &Commit,
        (reached, start): (&Commit, &Commit),
    ) -> Result<TakenBack> {
        let Some(newest) = sent.first() else {
            return Ok(TakenBack::default());
        };
        let sides = (reached, start, &newest.commit);
        let (gone, unsure) = self.gone(limit, sent, there, sides)?;
        Ok(TakenBack {
            files: words(&gone),
            unsure: !unsure.is_empty(),
        })
    }

    /// The same as git names them, and the files that it cannot tell about.
    pub(super) fn gone(
        &self,
        limit: Duration,
        sent: &[Sent],
        there: &Commit,
        (reached, start, wanted): (&Commit, &Commit, &Commit),
    ) -> Result<(Names, Names)> {
        let until = Instant::now() + limit;
        let (mut gone, mut unsure) = (Names::new(), Names::new());
        let merged = self.arrived(sent, reached)?;
        if !merged.contains(&true) {
            return Ok((gone, unsure));
        }
        let known = self.arrived(sent, start)?;
        let other_than_wanted = self.differ(None, there.as_str(), wanted.as_str())?;
        let other_than_start = self.differ(None, there.as_str(), start.as_str())?;
        // A later one that began at the same place has the work of those before it.
        let mut looked = Vec::new();
        for ((one, merged), known) in sent.iter().zip(merged).zip(known) {
            if !merged || looked.contains(&&one.began) {
                continue;
            }
            looked.push(&one.began);
            let left = until.saturating_duration_since(Instant::now());
            let (lacks, apart) = self.lacks(left, one, there)?;
            let counts = |name: &Vec<u8>| {
                other_than_wanted.contains(name) && (!known || other_than_start.contains(name))
            };
            gone.extend(lacks.into_iter().filter(counts));
            unsure.extend(apart.into_iter().filter(counts));
        }
        Ok((gone, unsure))
    }

    /// Whether `head` has each of them, also as another commit that the place made of it.
    fn arrived(&self, sent: &[Sent], head: &Commit) -> Result<Vec<bool>> {
        let names =
            |one: &Sent| [Some(&one.commit), one.merged_as.as_ref()].map(Option::<&_>::cloned);
        let all: Vec<_> = sent.iter().flat_map(names).flatten().collect();
        let has = self.contained(&all, head)?;
        let has: Vec<_> = (all.iter().zip(has))
            .filter(|(_, has)| *has == Some(true))
            .map(|(commit, _)| commit)
            .collect();
        let arrived = |one: &Sent| names(one).iter().flatten().any(|name| has.contains(&name));
        Ok(sent.iter().map(arrived).collect())
    }

    /// The files of `there` that change if somebody brings the work of `one` in once more, and
    /// those in which it does not fit any more.
    fn lacks(&self, limit: Duration, one: &Sent, there: &Commit) -> Result<(Names, Names)> {
        self.to_ask(|objects| {
            let from = Some(&one.began);
            let (tree, apart) = self.merge(limit, Some(objects), from, there, &one.commit)?;
            let mut lacks = self.differ(Some(objects), there.as_str(), &tree)?;
            lacks.retain(|name| !apart.raw.contains(name));
            Ok((lacks, apart.real))
        })
    }

    /// The files that are not the same in two commits or trees. `objects` has what is not here.
    pub(super) fn differ(&self, objects: Option<&Path>, one: &str, other: &str) -> Result<Names> {
        let mut git = self.git();
        if let Some(objects) = objects {
            git = git.env("GIT_OBJECT_DIRECTORY", objects);
        }
        let names = git
            .args(["diff-tree", "-r", "-z", "--name-only", "--no-renames"])
            .args([one, other])
            .run(b"")?;
        let names = names.split(|b| *b == 0).filter(|name| !name.is_empty());
        Ok(names.map(<[u8]>::to_vec).collect())
    }
}
