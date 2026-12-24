//! Whether accepted work is in the base branch of its project. Only the repository says so, and a
//! commit that is not there proves nothing, because a squash makes another one. See decision 009.

use std::{collections::BTreeSet, time::Duration};

use orchard_core::point::{Point, Source};
use orchard_runner::Commit;
use orchard_store::{AcceptedCommit, ProjectView, Report, Taken, TaskView};
use tokio::time::{Instant, timeout_at};

use super::{Orchard, Reply, SPACE, lock, runner};
use crate::types::{Problem, Refusal};

/// How long a start waits for all the repositories that it asks.
pub(super) const PATIENCE: Duration = Duration::from_secs(10);

/// The results that were looked for in one commit of the base branch. The answer about them cannot
/// change until the branch does.
#[derive(Default)]
pub struct Looked {
    head: String,
    results: BTreeSet<String>,
    /// When the last look began.
    began: Option<Instant>,
}

impl Orchard {
    /// Looks at every project. One slow repository keeps no other one waiting.
    pub(super) async fn look_everywhere(&self) {
        let projects = self.store.projects(SPACE).await.unwrap_or_default();
        let looks = projects.into_iter().map(|project| {
            self.spawn(|orchard| async move {
                orchard.ask_upstream(&project, false).await;
                orchard.look_for_merges(&project).await;
            })
        });
        for one in looks.collect::<Vec<_>>() {
            let _ = one.await;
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
        let projects = projects.into_iter().filter(|one| of.contains(&one.id));
        let looks = projects.map(|project| {
            let name = project.name.clone();
            let look = |orchard: Self| async move {
                orchard.ask_upstream_now(&project).await;
                orchard.look_for_merges(&project).await;
            };
            (name, self.spawn(look))
        });
        let until = Instant::now() + PATIENCE;
        for (name, look) in looks.collect::<Vec<_>>() {
            // It goes on without us, and the next try may find it done.
            if timeout_at(until, look).await.is_err() {
                return Err(no_answer(&name));
            }
        }
        Ok(())
    }

    /// Writes down what the base branch has. If nobody can tell, that is written down too, and
    /// whoever waits for it goes on waiting.
    async fn look_for_merges(&self, project: &ProjectView) {
        let wanted = Instant::now();
        // One at a time, so an older look never overtakes a newer one.
        let turn = lock(&self.looked)
            .entry(project.id.clone())
            .or_default()
            .clone();
        let mut looked = turn.lock().await;
        // Everybody who waited takes the first look that began after they wanted it.
        if looked.began.is_some_and(|began| began >= wanted) {
            return;
        }
        looked.began = Some(Instant::now());
        if self.look(project, &mut looked).await.is_err() {
            *looked = Looked {
                began: looked.began,
                ..Looked::default()
            };
            let source = Source::Repository;
            let unread = self.store.cannot_read(SPACE, source, &project.id, None);
            if let Err(error) = unread.await {
                eprintln!("What is merged in {} is not known: {error}", project.name);
            }
        }
        drop(looked);
        self.changed();
    }

    async fn look(&self, project: &ProjectView, looked: &mut Looked) -> Reply<()> {
        let accepted = self.store.accepted_commits(SPACE, &project.id).await?;
        let first = !self.store.has_looked(SPACE, &project.id).await?;
        if accepted.is_empty() {
            // Whatever is merged from here on is news.
            if first {
                self.store.end_first_look(SPACE, &project.id, &[]).await?;
            }
            return Ok(());
        }
        let head = self.read_head(project).await?;
        if looked.head != head {
            *looked = Looked {
                head: head.clone(),
                began: looked.began,
                ..Looked::default()
            };
        }
        let new = accepted.into_iter();
        let new: Vec<_> = new
            .filter(|one| !looked.results.contains(&one.result))
            .collect();
        let copy = self.copy_of(&project.id).await?;
        let commits = new.iter().map(|one| Commit::parse(&one.commit));
        let commits = commits.collect::<orchard_runner::Result<Vec<_>>>()?;
        let at = Commit::parse(&head)?;
        let has = runner(move || copy.contained(&commits, &at)).await?;
        let proof = |one: &AcceptedCommit, reached| {
            let word = if reached { "has" } else { "does not have" };
            format!("{} at {head} {word} {}", project.base, one.commit)
        };
        let mut said = Vec::new();
        for (one, has) in new.iter().zip(has) {
            match has {
                Some(true) => said.push((one, proof(one, true), &[(Point::Merged, true)])),
                Some(false) => said.push((one, proof(one, false), &[(Point::Merged, false)])),
                // The history is cut off, so nobody can tell. It is asked again next time.
                None => {
                    let (task, source) = (Some(&*one.task), Source::Repository);
                    let unread = self.store.cannot_read(SPACE, source, &project.id, task);
                    unread.await?;
                }
            }
        }
        let reports = said.iter().map(|(one, proof, points)| Report {
            space: SPACE,
            task: &one.task,
            source: Source::Repository,
            result: &one.result,
            flag: None,
            points: *points,
            on_for: None,
            proof,
            first,
        });
        let mut merged = Vec::new();
        for report in self.store.read_again(reports.collect()).await? {
            // Refused if the result was taken back a moment ago. Then there is nothing to say.
            let taken = self.store.report(report).await?;
            if taken != Taken::Refused && report.points[0].1 {
                merged.push(report.task.to_owned());
            }
        }
        let done = said.iter().map(|(one, ..)| one.result.clone());
        looked.results.extend(done);
        if first {
            let ended = self.store.end_first_look(SPACE, &project.id, &merged);
            ended.await?;
        }
        Ok(())
    }
}

pub(super) fn no_answer(project: &str) -> Refusal {
    let why = format!(
        "The repository of {project} did not answer within {} seconds, so nobody knows what is \
         merged there. Nothing was started. Try again in a moment.",
        PATIENCE.as_secs()
    );
    Refusal::new(Problem::Blocked, why)
}
