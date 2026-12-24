//! Whether accepted work is in the base branch of its project. Only the repository says so, and a
//! commit that is not there proves nothing, because a squash makes another one. See decision 009.

use std::{
    collections::{BTreeMap, BTreeSet},
    time::Duration,
};

use orchard_core::{
    phase::Status,
    point::{Point, Reading, Source},
    wait::{StartsFrom, Step, Without},
};
use orchard_runner::Commit;
use orchard_store::{AcceptedCommit, ProjectView, Report, Taken, TaskView};
use tokio::time::{Instant, timeout_at};

use super::{
    Orchard, Reply, SPACE, lock, runner,
    show::{self, Around},
    upstream::name,
};
use crate::types::{Problem, Refusal};

/// How long a start waits for all the repositories that it asks.
pub(super) const PATIENCE: Duration = Duration::from_secs(10);

/// The results that were looked for in one commit of the base branch. The answer about them cannot
/// change until the branch does.
#[derive(Default)]
pub struct Looked {
    /// The branches and where they were.
    head: String,
    results: BTreeSet<String>,
    /// When the last look began.
    began: Option<Instant>,
}

/// A merge that a phase waited for is not where it starts, or nobody can tell.
pub(super) struct StartsWithout {
    pub says: String,
    /// It does not start by itself like this.
    pub needs_owner: bool,
}

impl Orchard {
    /// Looks at every project. One slow repository keeps no other one waiting.
    pub(super) async fn look_everywhere(&self) {
        let unsure = self.spawn(|orchard| async move { orchard.look_at_unsure_sendings().await });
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
        let _ = unsure.await;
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

    /// What each phase that can get another worker would start without, in a sentence, by phase.
    pub(super) async fn all_without(
        &self,
        view: &TaskView,
        project: &ProjectView,
        around: &Around,
    ) -> Reply<BTreeMap<String, String>> {
        let mut all = BTreeMap::new();
        for (position, phase) in view.summary.phases.iter().enumerate() {
            if matches!(phase.status, Status::Working | Status::Done) {
                continue;
            }
            if let Some(base) = show::base(view, position, around)
                && let Some(without) = self.without(view, position, &base, project).await?
            {
                all.insert(phase.id.clone(), without.says);
            }
        }
        Ok(all)
    }

    /// Asks git whether the commit that the next worker of a phase starts from has every merge that
    /// the phase waited for. `base` is where the work on it started or would start. `None` if it
    /// has them all. The work of another project is never in this one, so nothing is said about it.
    pub(super) async fn without(
        &self,
        view: &TaskView,
        position: usize,
        base: &str,
        project: &ProjectView,
    ) -> Reply<Option<StartsWithout>> {
        let step = Step::Phase(u32::try_from(position + 1).unwrap_or(u32::MAX));
        let waits = view.summary.plan.waits.iter().filter(|one| {
            let is_merge = one.wait.until >= Point::Merged && one.reads == Reading::Reached;
            is_merge && one.wait.step <= step
        });
        // Whether the base branch shows the merge, by task.
        let merged: BTreeMap<_, _> = waits.map(|one| (&one.wait.on, !one.not_in_base)).collect();
        if merged.is_empty() {
            return Ok(None);
        }
        let mut accepted = self.store.accepted_commits(SPACE, &project.id).await?;
        accepted.retain(|one| merged.contains_key(&one.task));
        if accepted.is_empty() {
            return Ok(None);
        }
        let full = &view.phases[position];
        let branch = project.upstream.as_ref().map(name);
        let from = match (&full.save, position.checked_sub(1)) {
            (Some(_), _) => StartsFrom::Save,
            (None, Some(before)) => StartsFrom::Phase(&view.summary.phases[before].name),
            (None, None) if full.base.is_some() => StartsFrom::Beginning,
            (None, None) => StartsFrom::Branch(branch.as_ref().unwrap_or(&project.base)),
        };
        let start = Commit::parse(full.save.as_ref().map_or(base, |save| &save.commit))?;
        let commits = accepted.iter().map(|one| Commit::parse(&one.commit));
        let commits = commits.collect::<orchard_runner::Result<Vec<_>>>()?;
        let has = match self.copy_of(&project.id).await {
            Ok(copy) => runner(move || copy.contained(&commits, &start)).await,
            Err(refusal) => Err(refusal),
        };
        // The task can still be read then, and nobody can tell.
        let has = has.unwrap_or_else(|_| vec![None; accepted.len()]);
        // What was accepted and what was sent of it are two commits, and one of them is enough.
        let mut by_task: Vec<(&String, Vec<_>)> = Vec::new();
        for (one, has) in accepted.iter().zip(has) {
            match by_task.iter_mut().find(|(task, _)| **task == one.task) {
                Some((_, all)) => all.push(has),
                None => by_task.push((&one.task, vec![has])),
            }
        }
        let tasks = self.store.task_lines(SPACE, Some(&project.id)).await?;
        let mut without = Without::default();
        for (task, has) in by_task {
            let title = tasks.iter().find(|one| one.id == *task);
            let title = title.map_or(&**task, |one| &*one.title);
            if has.contains(&Some(true)) {
                continue;
            }
            // A squash makes another commit, so its absence proves nothing.
            match merged[task] && !has.contains(&None) {
                true => without.missing.push(title),
                false => without.unknown.push(title),
            }
        }
        let says = without.says(&view.summary.phases[position].name, from);
        Ok(says.map(|says| StartsWithout {
            says,
            needs_owner: without.needs_owner(from),
        }))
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
        let new = accepted.into_iter();
        let new: Vec<_> = new
            .filter(|one| !looked.results.contains(&one.result))
            .collect();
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
            let answers = answers.map(|(branch, has)| (branch, &one.commit, has[at]));
            match by_result.iter_mut().find(|(of, _)| of.result == one.result) {
                Some((_, all)) => all.extend(answers),
                None => by_result.push((one, answers.collect())),
            }
        }
        for (one, answers) in by_result {
            let holder = answers.iter().find(|(.., has)| *has == Some(true));
            match holder {
                Some(((name, at), commit, _)) => {
                    let proof = format!("{name} at {at} has {commit}");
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
