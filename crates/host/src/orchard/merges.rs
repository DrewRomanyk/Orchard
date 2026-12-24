//! Whether accepted work is in the base branch of its project. Only the repository says so, and a
//! commit that is not there proves nothing, because a squash makes another one. See decision 009.

use std::{collections::BTreeSet, time::Duration};

use orchard_core::point::{Point, Source};
use orchard_runner::Commit;
use orchard_store::{AcceptedCommit, ProjectView, Report, Taken, TaskView};
use tokio::time::{Instant, timeout_at};

use super::{Orchard, Reply, SPACE, first::StartedBy, lock, runner, upstream::name};
use crate::types::{Problem, Refusal};

/// How long a start waits for all the repositories that it asks.
pub(super) const PATIENCE: Duration = Duration::from_secs(10);

/// The commits that were looked for in one commit of the base branch, each with its result. The
/// answer about them cannot change until the branch does.
#[derive(Default)]
pub struct Looked {
    /// The branches and where they were.
    head: String,
    commits: BTreeSet<(String, String)>,
    /// When the last look began.
    began: Option<Instant>,
}

impl Orchard {
    /// Looks at every project. One slow repository keeps no other one waiting.
    pub(super) async fn look_everywhere(&self) {
        let unsure = self.spawn(|orchard| async move { orchard.look_at_unsure_sendings().await });
        let projects = self.store.projects(SPACE).await.unwrap_or_default();
        let looks = projects.into_iter().map(|project| {
            self.spawn(|orchard| async move {
                // First, so that the branch that is read next has the commit that this names.
                orchard.ask_pull_requests(&project.id, None).await;
                orchard.ask_upstream(&project, false).await;
                orchard.look_for_merges(&project).await;
            })
        });
        for one in looks.collect::<Vec<_>>() {
            let _ = one.await;
        }
        let _ = unsure.await;
    }

    /// Looks again at whatever the task waits for in a repository, right before a start asks.
    ///
    /// Only for a tap it asks about pull requests too. What starts by itself tries again after each
    /// change, and the look once a minute makes one of a merge.
    pub(super) async fn look_before_start(&self, view: &TaskView, by: StartedBy) -> Reply<()> {
        let waits = view.summary.plan.waits.iter();
        let others = waits.filter(|wait| wait.wait.until >= Point::Merged);
        let others: BTreeSet<_> = others.map(|wait| wait.wait.on.clone()).collect();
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
            let others = others.clone();
            let look = |orchard: Self| async move {
                let pull_requests = async {
                    if let StartedBy::Tap = by {
                        orchard.ask_pull_requests_now(&project, others).await;
                    }
                };
                tokio::join!(pull_requests, orchard.ask_upstream_now(&project));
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
            // Also so that the settings say if the two branches do not fit together.
            if project.upstream.is_some() {
                self.read_heads(project).await;
            }
            return Ok(());
        }
        // Each branch by itself, because also of two that went apart each has what it has.
        let heads = self.read_heads(project).await;
        let own = heads.own.map(|own| (project.base.clone(), own));
        let theirs = heads
            .theirs
            .map(|theirs| project.upstream.as_ref().map(name).zip(theirs));
        let all = own.is_ok() && theirs.is_ok();
        let mut branches = Vec::new();
        match (own, theirs) {
            (Err(refusal), Ok(None) | Err(_)) => return Err(refusal),
            (own, theirs) => {
                branches.extend(own.ok());
                branches.extend(theirs.ok().flatten());
            }
        }
        let at = branches.iter().map(|(name, at)| format!("{name} at {at}"));
        let head = at.collect::<Vec<_>>().join(", ");
        if looked.head != head {
            *looked = Looked {
                head: head.clone(),
                began: looked.began,
                ..Looked::default()
            };
        }
        // A merge at GitHub can name another commit for a result later. Then all of its commits
        // count once more, because one that is not there says nothing alone.
        let both = |one: &AcceptedCommit| (one.result.clone(), one.commit.clone());
        let fresh = accepted
            .iter()
            .filter(|one| !looked.commits.contains(&both(one)));
        let fresh: BTreeSet<_> = fresh.map(|one| one.result.clone()).collect();
        let new = accepted.into_iter();
        let new: Vec<_> = new.filter(|one| fresh.contains(&one.result)).collect();
        let copy = self.copy_of(&project.id).await?;
        let commits = new.iter().map(|one| Commit::parse(&one.commit));
        let commits = commits.collect::<orchard_runner::Result<Vec<_>>>()?;
        let heads = branches.iter().map(|(_, at)| Commit::parse(at));
        let heads = heads.collect::<orchard_runner::Result<Vec<_>>>()?;
        let has = runner(move || {
            let has = heads.iter().map(|at| copy.contained(&commits, at));
            has.collect::<orchard_runner::Result<Vec<_>>>()
        });
        let has = has.await?;
        let mut said = Vec::new();
        // What was accepted and what was sent of it are two commits, and one of them is enough.
        let mut by_result: Vec<(&AcceptedCommit, Vec<_>)> = Vec::new();
        for (at, one) in new.iter().enumerate() {
            let answers = branches.iter().zip(&has);
            let answers = answers.map(|(branch, has)| (branch, one, has[at]));
            match by_result.iter_mut().find(|(of, _)| of.result == one.result) {
                Some((_, all)) => all.extend(answers),
                None => by_result.push((one, answers.collect())),
            }
        }
        for (one, answers) in by_result {
            let holder = answers.iter().find(|(.., has)| *has == Some(true));
            match holder {
                Some(((name, at), found, _)) => {
                    let by = found.merged_by.map(|number| {
                        format!(", which GitHub names for the merge of pull request #{number}")
                    });
                    let by = by.unwrap_or_default();
                    let proof = format!("{name} at {at} has {}{by}", found.commit);
                    said.push((one, proof, &[(Point::Merged, true)]));
                }
                None if all && answers.iter().all(|(.., has)| *has == Some(false)) => {
                    let proof = format!("{head} does not have {}", one.commit);
                    said.push((one, proof, &[(Point::Merged, false)]));
                }
                // A branch cannot be read, or its history is cut off, so nobody can tell. It is
                // asked again next time.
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
        let done: BTreeSet<_> = said.iter().map(|(one, ..)| &one.result).collect();
        let done = new.iter().filter(|one| done.contains(&one.result));
        looked.commits.extend(done.map(both));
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
