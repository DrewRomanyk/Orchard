//! Whether accepted work is in the base branch of its project. Only the repository says so, and a
//! commit that is not there proves nothing, because a squash makes another one. See decision 009.

use std::{collections::BTreeSet, time::Duration};

use orchard_core::point::{Point, Source};
use orchard_runner::Commit;
use orchard_store::{AcceptedCommit, ProjectView, Report, Taken, TaskView, UpstreamView};
use tokio::time::{Instant, timeout_at};

use super::{Orchard, Reply, SPACE, fault, first::StartedBy, lock, runner, upstream::name};
use crate::types::{Problem, Refusal};

/// How long a start waits for all the repositories that it asks.
const PATIENCE: Duration = Duration::from_secs(10);
/// How long what was read for a start that did not wait for it counts for the next one.
const STILL_NEW: Duration = Duration::from_secs(60);

pub(super) fn patience() -> Duration {
    fault::patience().unwrap_or(PATIENCE)
}

/// When something was read.
#[derive(Clone, Copy)]
pub struct Done {
    pub began: Instant,
    pub ended: Instant,
}

impl Done {
    /// Whether it counts for a start, although it began before that. See [`Attempt::earlier`].
    pub(super) fn counts_since(self, earlier: Option<Instant>) -> bool {
        earlier.is_some_and(|earlier| self.began >= earlier) && self.ended.elapsed() <= STILL_NEW
    }
}

/// A look for merges that ended, and the settings that it was made by.
pub struct Look {
    done: Done,
    base: String,
    upstream: Option<UpstreamView>,
}

/// One try to start something of a task.
pub(super) struct Attempt {
    of: (String, StartedBy),
    began: Instant,
    /// When the try before this one began, if a repository was too slow for it. What was read since
    /// then counts, or a repository that always takes longer than the limit would never do. In every
    /// other case only what was read after this try began counts, so no merge is missed.
    pub earlier: Option<Instant>,
}

/// The commits that were looked for in one commit of the base branch, each with its result. The
/// answer about them cannot change until the branch does.
#[derive(Default)]
pub struct Looked {
    /// The branches and where they were.
    head: String,
    commits: BTreeSet<(String, String)>,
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
                orchard.look_for_merges(&project, None).await;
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
    pub(super) async fn look_before_start(&self, view: &TaskView, attempt: &Attempt) -> Reply<()> {
        let (by, earlier) = (attempt.of.1, attempt.earlier);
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
        let counts = |done: Done| done.counts_since(earlier);
        let projects = projects
            .into_iter()
            .filter(|one| of.contains(&one.id) && !self.last_look(one).is_some_and(counts));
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
                orchard.look_for_merges(&project, earlier).await;
            };
            (name, self.spawn(look))
        });
        let until = Instant::now() + patience();
        for (name, look) in looks.collect::<Vec<_>>() {
            // It goes on without us, and counts for the next try.
            if timeout_at(until, look).await.is_err() {
                return Err(self.no_answer(attempt, &name));
            }
        }
        Ok(())
    }

    /// Begins a try. Its end forgets the one before it, unless [`Self::no_answer`] is that end.
    pub(super) fn attempt(&self, view: &TaskView, by: StartedBy) -> Attempt {
        let of = (view.summary.id.clone(), by);
        let earlier = lock(&self.too_slow).remove(&of);
        Attempt {
            of,
            began: Instant::now(),
            earlier,
        }
    }

    /// The refusal of a try for which a repository was too slow.
    pub(super) fn no_answer(&self, attempt: &Attempt, project: &str) -> Refusal {
        let since = attempt.earlier.unwrap_or(attempt.began);
        lock(&self.too_slow).insert(attempt.of.clone(), since);
        let why = format!(
            "The repository of {project} did not answer within {} seconds, so nobody knows what is \
             merged there. Nothing was started. Orchard goes on reading it. Try again in a moment.",
            patience().as_secs()
        );
        Refusal::new(Problem::Blocked, why)
    }

    /// Nothing if the last one was made by other settings.
    fn last_look(&self, project: &ProjectView) -> Option<Done> {
        let looks = lock(&self.looks);
        let look = looks.get(&project.id)?;
        let same = look.base == project.base && look.upstream == project.upstream;
        same.then_some(look.done)
    }

    /// Writes down what the base branch has. If nobody can tell, that is written down too, and
    /// whoever waits for it goes on waiting.
    async fn look_for_merges(&self, project: &ProjectView, earlier: Option<Instant>) {
        let wanted = Instant::now();
        // One at a time, so an older look never overtakes a newer one.
        let turn = lock(&self.looked)
            .entry(project.id.clone())
            .or_default()
            .clone();
        let mut looked = turn.lock().await;
        // Everybody who waited takes the first look that began after they wanted it.
        let counts = |done: Done| done.began >= wanted || done.counts_since(earlier);
        if self.last_look(project).is_some_and(counts) {
            return;
        }
        let began = Instant::now();
        if self.look(project, &mut looked).await.is_err() {
            *looked = Looked::default();
            let source = Source::Repository;
            let unread = self.store.cannot_read(SPACE, source, &project.id, None);
            if let Err(error) = unread.await {
                eprintln!("What is merged in {} is not known: {error}", project.name);
            }
        }
        let ended = Instant::now();
        let look = Look {
            done: Done { began, ended },
            base: project.base.clone(),
            upstream: project.upstream.clone(),
        };
        lock(&self.looks).insert(project.id.clone(), look);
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

#[test]
fn what_was_read_for_an_earlier_try_counts_for_a_minute() {
    let now = Instant::now();
    let ago = |seconds| now - Duration::from_secs(seconds);
    let done = |began, ended| Done {
        began: ago(began),
        ended: ago(ended),
    };
    // It took much longer than any try waits.
    assert!(done(600, 50).counts_since(Some(ago(600))));
    assert!(!done(600, 70).counts_since(Some(ago(600))), "it is old");
    assert!(!done(20, 5).counts_since(Some(ago(19))), "it began before");
    assert!(!done(20, 5).counts_since(None), "no try was refused for it");
}
