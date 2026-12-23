//! Whether accepted work is in the base branch of its project. Only the repository says so, and a
//! commit that is not there proves nothing, because a squash makes another one. See decision 009.

use std::collections::{BTreeMap, BTreeSet};

use orchard_core::point::{Point, Source};
use orchard_runner::Commit;
use orchard_store::{ProjectView, Report, Taken, TaskView};

use super::{Orchard, Reply, SPACE, runner};

/// The results that were looked for in one commit of the base branch. The answer about them cannot
/// change until the branch does.
#[derive(Default)]
pub struct Looked {
    head: String,
    results: BTreeSet<String>,
}

impl Orchard {
    /// Looks at every project. One that cannot be read keeps no other one waiting for long.
    pub(super) async fn look_everywhere(&self) {
        for project in self.store.projects(SPACE).await.unwrap_or_default() {
            self.look_for_merges(&project).await;
        }
    }

    /// Looks again at whatever the task waits for in a repository, right before a start asks.
    pub(super) async fn look_before_start(&self, view: &TaskView) -> Reply<()> {
        let waits = view.summary.plan.waits.iter();
        let others = waits.filter(|wait| wait.wait.until >= Point::Merged);
        let others: BTreeSet<_> = others.map(|wait| &wait.wait.on).collect();
        if others.is_empty() {
            return Ok(());
        }
        let tasks = self.store.task_lines(SPACE, None).await?;
        let of = tasks.iter().filter(|task| others.contains(&task.id));
        let of: BTreeSet<_> = of.map(|task| &task.project).collect();
        let projects = self.store.projects(SPACE).await?;
        for project in projects.iter().filter(|project| of.contains(&project.id)) {
            self.look_for_merges(project).await;
        }
        Ok(())
    }

    /// Writes down what the base branch has. If nobody can tell, that is written down too, and
    /// whoever waits for it goes on waiting.
    async fn look_for_merges(&self, project: &ProjectView) {
        // One at a time, so an older look never overtakes a newer one.
        let mut all = self.looked.lock().await;
        let looked = all.entry(project.id.clone()).or_default();
        if self.look(project, looked).await.is_err() {
            *looked = Looked::default();
            let source = Source::Repository;
            let unread = self.store.cannot_read(SPACE, source, &project.id, None);
            if let Err(error) = unread.await {
                eprintln!("What is merged in {} is not known: {error}", project.name);
            }
        }
        drop(all);
        self.changed();
    }

    async fn look(&self, project: &ProjectView, looked: &mut Looked) -> Reply<()> {
        let accepted = self.store.accepted_commits(SPACE, &project.id).await?;
        let first = !self.store.has_looked(SPACE, &project.id).await?;
        if accepted.is_empty() {
            return Ok(());
        }
        let head = self.read_head(project).await?;
        if looked.head != head {
            *looked = Looked {
                head: head.clone(),
                ..Looked::default()
            };
        }
        let new = accepted.into_iter();
        let new: Vec<_> = new
            .filter(|one| !looked.results.contains(&one.result))
            .collect();
        let copy = self.copy_of(&project.id).await?;
        let commits: BTreeSet<_> = new.iter().map(|one| one.commit.clone()).collect();
        let at = head.clone();
        let has = runner(move || {
            let head = Commit::parse(&at)?;
            let has = commits.into_iter().map(|commit| {
                let has = copy.is_ancestor(&Commit::parse(&commit)?, &head)?;
                Ok((commit, has))
            });
            has.collect::<orchard_runner::Result<BTreeMap<_, _>>>()
        });
        let has = has.await?;
        let mut merged = Vec::new();
        for one in new {
            let reached = has[&one.commit];
            let word = if reached { "has" } else { "does not have" };
            let proof = format!("{} at {head} {word} {}", project.base, one.commit);
            let report = Report {
                space: SPACE,
                task: &one.task,
                source: Source::Repository,
                result: &one.result,
                flag: None,
                points: &[(Point::Merged, reached)],
                on_for: None,
                proof: &proof,
                first,
            };
            // Refused if the result was taken back a moment ago. Then there is nothing to say.
            if self.store.report(report).await? != Taken::Refused && reached {
                merged.push(one.task);
            }
            looked.results.insert(one.result);
        }
        if first {
            let ended = self.store.end_first_look(SPACE, &project.id, &merged);
            ended.await?;
        }
        Ok(())
    }
}
