//! Whether accepted work is in the base branch of its project. Only the repository says so, and a
//! commit that is not there proves nothing, because a squash makes another one. See decision 009.

use std::{
    collections::{BTreeMap, BTreeSet},
    time::{Duration, SystemTime},
};

use orchard_core::{
    phase::Status,
    point::{Point, Reading, Source},
    wait::{StartsFrom, Step, Without},
};
use orchard_runner::Commit;
use orchard_store::{
    AcceptedCommit, LineView, ProjectView, Report, StartTap, Taken, TaskView, UpstreamView,
    WaitView,
};
use tokio::time::{Instant, timeout, timeout_at};

use super::{
    Orchard, Reply, SPACE, fault,
    first::StartedBy,
    lock, runner,
    show::{self, Around},
    upstream::{Wants, name},
};
use crate::types::{Problem, Refusal, WithoutMerge};

/// How long a start waits for all the repositories that it asks.
const PATIENCE: Duration = Duration::from_secs(10);
/// How old what was read for an earlier try may be when the next one begins.
pub(super) const STILL_NEW: Duration = Duration::from_secs(60);

pub(super) fn patience() -> Duration {
    fault::patience().unwrap_or(PATIENCE)
}

/// When something was read.
#[derive(Clone, Copy)]
pub struct Done {
    pub began: Instant,
    pub ended: Instant,
    /// The other clock stands still while the computer sleeps.
    ended_at: SystemTime,
    worked: bool,
}

impl Done {
    pub(super) fn now(began: Instant, worked: bool) -> Self {
        Self {
            began,
            ended: Instant::now(),
            ended_at: SystemTime::now(),
            worked,
        }
    }

    /// Whether it counts for a try that a repository is too slow for. See [`Attempt::earlier`].
    pub(super) fn counts_for(self, attempt: &Attempt) -> bool {
        let limit = STILL_NEW + attempt.began.elapsed();
        self.worked
            && attempt.earlier.is_some_and(|earlier| self.began >= earlier)
            && self.ended.elapsed() <= limit
            // It is an error if that is in the future, because somebody set the clock.
            && self.ended_at.elapsed().is_ok_and(|ago| ago <= limit)
    }
}

/// A look for merges that ended, and the settings that it was made by.
pub struct Look {
    done: Done,
    base: String,
    upstream: Option<UpstreamView>,
}

/// What was merged before this is in the commits that a look compared. A look that failed later takes
/// nothing of that back.
pub struct Searched {
    until: Instant,
    base: String,
    upstream: Option<UpstreamView>,
}

/// One try to start something of a task.
pub(super) struct Attempt {
    of: (String, StartedBy),
    began: Instant,
    /// When the try before this one began, if a repository was too slow for it. Each try reads
    /// anew. Only if that takes too long again, what was read since then counts. Otherwise a
    /// repository that is always slower than the limit would never let anything start.
    earlier: Option<Instant>,
}

/// How long a start or a page waits for git to compare a few commits. It takes some milliseconds,
/// and not a second with many thousands of commits in between.
pub(super) const COMPARING: Duration = Duration::from_secs(5);

/// The commits that were looked for in one commit of the base branch, each with its result. The
/// answer about them cannot change until the branch does.
#[derive(Default)]
pub struct Looked {
    /// The branches and where they were.
    head: String,
    commits: BTreeSet<(String, String)>,
}

/// A merge that a phase waited for is not where it starts, or nobody can tell.
pub struct StartsWithout {
    pub says: String,
    /// It does not start by itself like this.
    pub needs_owner: bool,
    /// Git could not be asked. The page says that nobody can tell, and a tap still works.
    failed: Option<Refusal>,
}

impl StartsWithout {
    pub fn shown(&self) -> WithoutMerge {
        WithoutMerge {
            says: self.says.clone(),
            asks_first: self.needs_owner || self.failed.is_some(),
        }
    }

    /// Whether it may start by itself, also because the owner saw exactly this and said yes. An error
    /// is no answer that they could have given before, because what it hides can be a merge that is
    /// clearly missing.
    pub fn may_start_itself(self, seen: Option<&str>) -> Reply<()> {
        match self {
            Self {
                failed: Some(why), ..
            } => Err(why),
            Self {
                needs_owner: true,
                says,
                ..
            } if seen != Some(&*says) => {
                let why = format!("{says} Start it yourself if that is fine.");
                Err(Refusal::new(Problem::Blocked, why))
            }
            Self { .. } => Ok(()),
        }
    }
}

/// What a step needs of a task whose merge it waited for.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct Needed {
    /// The base branch shows the merge.
    seen: bool,
    /// The first step that waited for it.
    by: Step,
}

/// The tasks whose merge a step waited for, itself or with a step before it.
fn needed(waits: &[WaitView], step: Step) -> BTreeMap<&str, Needed> {
    let mut all: BTreeMap<&str, Needed> = BTreeMap::new();
    for one in waits {
        let is_merge = one.wait.until >= Point::Merged && one.reads == Reading::Reached;
        if is_merge && one.wait.step <= step {
            let (seen, by) = (!one.not_in_base, one.wait.step);
            let task = all.entry(&one.wait.on).or_insert(Needed { seen, by });
            task.by = task.by.min(by);
        }
    }
    all
}

/// What the next worker of a phase starts from, in words and as a commit. `before` is the name of
/// the phase before it, and `base` where the work on it `began` or would begin.
fn start<'a>(
    save: Option<&'a str>,
    before: Option<&'a str>,
    began: Option<&str>,
    base: &'a str,
    branch: &'a str,
) -> (StartsFrom<'a>, &'a str) {
    match (save, before) {
        (Some(save), _) => (StartsFrom::Save, save),
        (None, Some(before)) => (StartsFrom::Phase(before), base),
        (None, None) if began.is_some() => (StartsFrom::Beginning, base),
        (None, None) => (StartsFrom::Branch(branch), base),
    }
}

/// The tasks whose merge is not there, and those about which nobody can tell.
struct Compared<'a> {
    missing: Vec<&'a String>,
    unknown: Vec<&'a String>,
    failed: Option<Refusal>,
}

fn compare<'a>(
    accepted: &'a [AcceptedCommit],
    has: Reply<Vec<Option<bool>>>,
    needed: &BTreeMap<&str, Needed>,
) -> Compared<'a> {
    let (has, failed) = match has {
        Ok(has) => (has, None),
        Err(why) => (vec![None; accepted.len()], Some(why)),
    };
    // What was accepted and what was sent of it are two commits, and one of them is enough.
    let mut by_result: Vec<(&AcceptedCommit, Vec<_>)> = Vec::new();
    for (one, has) in accepted.iter().zip(has) {
        match (by_result.iter_mut()).find(|(other, _)| other.result == one.result) {
            Some((_, all)) => all.push(has),
            None => by_result.push((one, vec![has])),
        }
    }
    // A task with several changes needs each of them, so the worst of them counts.
    let (mut missing, mut unknown) = (Vec::new(), Vec::new());
    for (AcceptedCommit { task, .. }, has) in by_result {
        if has.contains(&Some(true)) || missing.contains(&task) {
            continue;
        }
        // A squash makes another commit, so its absence proves nothing.
        if needed[&**task].seen && !has.contains(&None) {
            unknown.retain(|other| *other != task);
            missing.push(task);
        } else if !unknown.contains(&task) {
            unknown.push(task);
        }
    }
    Compared {
        missing,
        unknown,
        failed,
    }
}

/// Whether the owner started an earlier phase with the same question on screen. `before` are the
/// phases before this one, each with where its work began, and this one builds on all of them. `by`
/// is the first step that waited for the merge, and `since` is [`Store::merge_known_since`].
///
/// If the waits changed after that tap, nobody knows whether that question was there.
///
/// [`Store::merge_known_since`]: orchard_store::Store::merge_known_since
fn is_answered(
    taps: &[StartTap],
    before: &[(Step, &str, Option<&str>)],
    plan: i64,
    by: Step,
    since: Option<i64>,
) -> bool {
    let answers = |tap: &StartTap| {
        let builds_on = (before.iter())
            .any(|(at, phase, base)| tap.phase == *phase && Some(&*tap.base) == *base && by <= *at);
        builds_on && tap.plan == plan && since.is_some_and(|since| since < tap.at)
    };
    taps.iter().any(answers)
}

fn step_at(view: &TaskView, position: usize) -> Step {
    Step::Phase(view.summary.phases[position].number)
}

/// The change that the one of this phase stands on.
fn below(view: &TaskView, position: usize) -> Option<&LineView> {
    let own = view.line(view.summary.phases[position].line.as_deref()?)?;
    view.line(own.stands_on.as_deref()?)
}

impl Orchard {
    /// Looks at every project. One slow repository keeps no other one waiting.
    pub(super) async fn look_everywhere(&self) {
        let unsure = self.spawn(|orchard| async move {
            orchard.look_at_unsure_sendings().await;
            orchard.link_sent().await;
            orchard.create_by_rules().await;
        });
        let projects = self.store.projects(SPACE).await.unwrap_or_default();
        let looks = projects.into_iter().map(|project| {
            self.spawn(|orchard| async move {
                fault::point("project looked at");
                // First, so that the branch that is read next has the commit that this names.
                orchard
                    .ask_pull_requests(&project.id, None, Wants::InTurn)
                    .await;
                orchard.ask_upstream(&project, Wants::InTurn).await;
                orchard.look_for_merges(&project).await;
                fault::point("project look finished");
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
        let by = attempt.of.1;
        let waits = view.summary.plan.waits.iter();
        let others = waits.filter(|wait| wait.wait.until >= Point::Merged);
        let mut others: BTreeSet<_> = others.map(|wait| wait.wait.on.clone()).collect();
        // A change of this task can wait for another one of it.
        let may_begin = |at: &usize| view.begins(*at) && view.phases[*at].base.is_none();
        let mut begin = (0..view.phases.len()).filter(may_begin);
        if begin.any(|at| below(view, at).is_some()) {
            others.insert(view.summary.id.clone());
        }
        if others.is_empty() {
            return Ok(());
        }
        let tasks = self.store.task_lines(SPACE, None).await?;
        let of = tasks.iter().filter(|task| others.contains(&task.id));
        let of: BTreeSet<_> = of.map(|task| &task.project).collect();
        let projects = self.store.projects(SPACE).await?;
        let projects = projects.into_iter().filter(|one| of.contains(&one.id));
        let looks = projects.map(|project| {
            let (of, others) = (project.clone(), others.clone());
            let look = |orchard: Self| async move {
                let pull_requests = async {
                    if let StartedBy::Tap = by {
                        orchard.ask_pull_requests_now(&project, others).await;
                    }
                };
                tokio::join!(pull_requests, orchard.ask_upstream_now(&project));
                orchard.look_for_merges(&project).await;
            };
            (of, self.spawn(look))
        });
        let until = Instant::now() + patience();
        for (project, look) in looks.collect::<Vec<_>>() {
            // It goes on without us, and can count for the next try.
            if timeout_at(until, look).await.is_err()
                && !(self.last_look(&project)).is_some_and(|done| done.counts_for(attempt))
            {
                return Err(self.no_answer(attempt, &project.name));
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

    /// Whether the branch was read and searched since GitHub said that this one is merged. After a
    /// start nobody knows when that was, but it was before.
    pub(super) fn was_searched_for(&self, sending: &str, project: &ProjectView) -> bool {
        let since = lock(&self.merged_since).get(sending).copied();
        let since = since.map(Instant::from_std);
        lock(&self.searched).get(&project.id).is_some_and(|one| {
            let same = one.base == project.base && one.upstream == project.upstream;
            same && since.is_none_or(|since| one.until >= since)
        })
    }

    /// What each phase that can get another worker would start without, by phase.
    pub(super) async fn all_without(
        &self,
        view: &TaskView,
        project: &ProjectView,
        around: &Around,
    ) -> Reply<BTreeMap<String, StartsWithout>> {
        let mut all = BTreeMap::new();
        for (position, phase) in view.summary.phases.iter().enumerate() {
            if matches!(phase.status, Status::Working | Status::Done) {
                continue;
            }
            if let Some(base) = show::base(view, position, around)
                && let Some(without) = self.without(view, position, &base, project).await?
            {
                all.insert(phase.id.clone(), without);
            }
        }
        Ok(all)
    }

    /// Asks git whether the commit that the next worker of a phase starts from has every merge that
    /// the phase waited for. `base` is where the work on it started or would start. `None` if it
    /// has them all. The work of another project is never in this one, so nothing is said about it. The
    /// change that this one stands on counts like such a task.
    pub(super) async fn without(
        &self,
        view: &TaskView,
        position: usize,
        base: &str,
        project: &ProjectView,
    ) -> Reply<Option<StartsWithout>> {
        let own = &*view.summary.id;
        let first = (0..=position).rfind(|at| view.begins(*at)).unwrap_or(0);
        let mut needed = needed(&view.summary.plan.waits, step_at(view, position));
        let below = below(view, position).filter(|below| below.is_merged);
        if below.is_some() {
            // Whoever said that it is merged, only the commit itself shows that its work is there.
            let (seen, by) = (false, step_at(view, first));
            needed.insert(own, Needed { seen, by });
        }
        if needed.is_empty() {
            return Ok(None);
        }
        let mut accepted = self.store.waited_commits(SPACE, &project.id).await?;
        let result = below.and_then(|below| below.result.as_ref());
        let counts = |one: &AcceptedCommit| one.task != own || Some(&one.result) == result;
        accepted.retain(|one| !one.is_out && needed.contains_key(&*one.task) && counts(one));
        if accepted.is_empty() {
            return Ok(None);
        }
        let full = &view.phases[position];
        let branch = project.upstream.as_ref().map(name);
        let (from, start) = start(
            full.save.as_ref().map(|save| &*save.commit),
            position
                .checked_sub(1)
                .filter(|_| !view.begins(position))
                .map(|before| &*view.summary.phases[before].name),
            full.base.as_deref(),
            base,
            branch.as_ref().unwrap_or(&project.base),
        );
        let has = self.has(&project.id, &accepted, start).await;
        let compared = compare(&accepted, has, &needed);
        let mut answered = BTreeSet::new();
        if !compared.unknown.is_empty() && position > 0 {
            let taps = self.store.start_taps(SPACE, &view.summary.id).await?;
            // Only those that this one builds on, not the ones that designed.
            let before: Vec<_> = view.phases[..position]
                .iter()
                .enumerate()
                .skip(first)
                .map(|(at, one)| (step_at(view, at), &*one.id, one.base.as_deref()))
                .collect();
            let plan = view.summary.plan.version;
            for task in &compared.unknown {
                // An answer from before one of its changes became as it is now is about something else.
                let mut since = None;
                for one in accepted.iter().filter(|one| one.task == **task) {
                    since = since.max(self.store.merge_known_since(SPACE, &one.result).await?);
                }
                if is_answered(&taps, &before, plan, needed[task.as_str()].by, since) {
                    answered.insert(*task);
                }
            }
        }
        let tasks = self.store.task_lines(SPACE, Some(&project.id)).await?;
        let titles: BTreeMap<_, _> = tasks.iter().map(|one| (&one.id, &*one.title)).collect();
        let of_below = below.and_then(|below| below.title.as_deref());
        let title = |task: &&String| match of_below.filter(|_| **task == own) {
            Some(title) => title,
            None => titles.get(*task).copied().unwrap_or_default(),
        };
        let (answered, unknown): (Vec<_>, Vec<_>) =
            (compared.unknown.iter()).partition(|task| answered.contains(**task));
        let without = Without {
            missing: compared.missing.iter().map(title).collect(),
            unknown: unknown.into_iter().map(title).collect(),
            answered: answered.into_iter().map(title).collect(),
        };
        let says = without.says(&view.summary.phases[position].name, from);
        Ok(says.map(|says| StartsWithout {
            says,
            needs_owner: without.needs_owner(),
            failed: compared.failed,
        }))
    }

    /// Whether `start` has each of these commits. This runs under the owner's turn too, so nobody
    /// waits long for it.
    async fn has(
        &self,
        project: &str,
        accepted: &[AcceptedCommit],
        start: &str,
    ) -> Reply<Vec<Option<bool>>> {
        let start = Commit::parse(start)?;
        let commits = accepted.iter().map(|one| Commit::parse(&one.commit));
        let commits = commits.collect::<orchard_runner::Result<Vec<_>>>()?;
        let ask = async {
            let copy = self.copy_of(project).await?;
            runner(move || copy.contained_within(COMPARING, &commits, &start)).await
        };
        // The copy can be busy as well.
        timeout(COMPARING, ask).await.unwrap_or_else(|_| {
            let why = format!(
                "Git did not say within {} seconds whether the merges are there.",
                COMPARING.as_secs()
            );
            Err(Refusal::new(Problem::Failed, why))
        })
    }

    /// Writes down what the base branch has. If nobody can tell, that is written down too, and
    /// whoever waits for it goes on waiting.
    pub(super) async fn look_for_merges(&self, project: &ProjectView) {
        let wanted = Instant::now();
        // One at a time, so an older look never overtakes a newer one.
        let turn = lock(&self.looked)
            .entry(project.id.clone())
            .or_default()
            .clone();
        let mut looked = turn.lock().await;
        // Everybody who waited takes the first look that began after they wanted it.
        if (self.last_look(project)).is_some_and(|done| done.began >= wanted) {
            return;
        }
        let Some(_held) = self.may_look(&project.id).await else {
            return;
        };
        let began = Instant::now();
        // What the copy has of the other branch is as old as its last reading that worked.
        let until = match project.upstream {
            None => Some(began),
            Some(_) => self.asked(project).read_began.map(Instant::from_std),
        };
        let worked = self.look(project, &mut looked).await.is_ok();
        if let Some(until) = until.filter(|_| worked) {
            let searched = Searched {
                until,
                base: project.base.clone(),
                upstream: project.upstream.clone(),
            };
            lock(&self.searched).insert(project.id.clone(), searched);
        }
        if !worked {
            *looked = Looked::default();
            let source = Source::Repository;
            let unread = self.store.cannot_read(SPACE, source, &project.id, None);
            if let Err(error) = unread.await {
                eprintln!("What is merged in {} is not known: {error}", project.name);
            }
        }
        let look = Look {
            done: Done::now(began, worked),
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
                    let about = Some((&*one.task, Some(&*one.result)));
                    let source = Source::Repository;
                    let unread = self.store.cannot_read(SPACE, source, &project.id, about);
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

#[cfg(test)]
mod tests {
    use orchard_core::wait::Wait;

    use super::*;

    #[test]
    fn what_was_read_for_an_earlier_try_counts_for_a_minute() {
        let now = Instant::now();
        let ago = |seconds| now - Duration::from_secs(seconds);
        let done = |began, ended| Done {
            began: ago(began),
            ended: ago(ended),
            ended_at: SystemTime::now() - Duration::from_secs(ended),
            worked: true,
        };
        // It has waited for ten seconds already.
        let counts = |done: Done, earlier: Option<u64>| {
            done.counts_for(&Attempt {
                of: (String::new(), StartedBy::Tap),
                began: ago(10),
                earlier: earlier.map(ago),
            })
        };
        // It took much longer than any try waits.
        assert!(counts(done(600, 65), Some(600)));
        assert!(!counts(done(600, 75), Some(600)), "it is old");
        assert!(!counts(done(20, 5), Some(19)), "it began before");
        assert!(!counts(done(20, 5), None), "no try was refused for it");
        let failed = Done {
            worked: false,
            ..done(20, 5)
        };
        assert!(!counts(failed, Some(20)));
        let hour = Duration::from_secs(3600);
        for ended_at in [SystemTime::now() - hour, SystemTime::now() + hour] {
            let slept = Done {
                ended_at,
                ..done(20, 5)
            };
            assert!(!counts(slept, Some(20)), "{ended_at:?}");
        }
    }

    fn wait(on: &str, step: u32, until: Point, reads: Reading) -> WaitView {
        WaitView {
            wait: Wait {
                step: Step::Phase(step),
                on: on.into(),
                until,
            },
            reads,
            why: String::new(),
            by_owner: false,
            not_in_base: false,
            says: None,
        }
    }

    #[test]
    fn a_step_needs_only_the_merges_that_it_waited_for() {
        let waits = [
            wait("later", 3, Point::Merged, Reading::Reached),
            wait("both", 2, Point::Merged, Reading::Reached),
            wait("both", 1, Point::FlagSome, Reading::Reached),
            wait("accepted", 1, Point::Accepted, Reading::Reached),
            wait("open", 1, Point::Merged, Reading::NotYet),
        ];
        let by = |step| Needed {
            seen: true,
            by: Step::Phase(step),
        };
        let at = |step| needed(&waits, Step::Phase(step));
        assert_eq!(at(1), BTreeMap::from([("both", by(1))]));
        assert_eq!(at(2), at(1), "Review waits for the other one");
        assert_eq!(at(3), BTreeMap::from([("both", by(1)), ("later", by(3))]));
    }

    #[test]
    fn continue_goes_on_from_the_last_save_and_not_from_where_the_work_began() {
        let from = |save, before, began| start(save, before, began, "base", "main");
        assert_eq!(from(None, None, None), (StartsFrom::Branch("main"), "base"));
        let began = Some("base");
        assert_eq!(from(None, None, began), (StartsFrom::Beginning, "base"));
        let implement = Some("Implement");
        let after = (StartsFrom::Phase("Implement"), "base");
        assert_eq!(from(None, implement, began), after);
        let saved = (StartsFrom::Save, "save");
        assert_eq!(from(Some("save"), implement, began), saved);
        assert_eq!(from(Some("save"), None, began), saved);
    }

    #[test]
    fn what_git_does_not_say_is_never_taken_as_there_or_as_missing() {
        let commit = |(task, result): (&str, &str)| AcceptedCommit {
            task: task.into(),
            result: result.into(),
            commit: String::new(),
            is_out: false,
            merged_by: None,
        };
        let one_each = [("alarms", "a"), ("alarms", "a"), ("bells", "b")].map(commit);
        let two_changes = [("alarms", "a"), ("alarms", "c"), ("bells", "b")].map(commit);
        let of = |seen| {
            let by = Step::Phase(1);
            BTreeMap::from([
                ("alarms", Needed { seen, by }),
                ("bells", Needed { seen, by }),
            ])
        };
        let names_of = |accepted: &[AcceptedCommit], has, seen| {
            let found = compare(accepted, has, &of(seen));
            let named = |all: Vec<&String>| all.into_iter().cloned().collect::<Vec<_>>().join(", ");
            (
                named(found.missing),
                named(found.unknown),
                found.failed.is_some(),
            )
        };
        let names = |has, seen| names_of(&one_each, has, seen);
        let (yes, no) = (Some(true), Some(false));
        let both = |first, second| names_of(&two_changes, Ok(vec![first, second, yes]), true);
        let (nothing, alarms) = (String::new, || String::from("alarms"));
        assert_eq!(both(yes, yes), (nothing(), nothing(), false));
        for (first, second) in [(yes, no), (no, yes), (None, no), (no, None)] {
            let why = "every change of the task has to be there";
            assert_eq!(both(first, second), (alarms(), nothing(), false), "{why}");
        }
        for (first, second) in [(yes, None), (None, yes), (None, None)] {
            assert_eq!(both(first, second), (nothing(), alarms(), false));
        }
        assert_eq!(
            names(Ok(vec![no, yes, yes]), true),
            (String::new(), String::new(), false)
        );
        assert_eq!(
            names(Ok(vec![no, no, yes]), true),
            ("alarms".into(), String::new(), false)
        );
        assert_eq!(
            names(Ok(vec![no, no, yes]), false),
            (String::new(), "alarms".into(), false),
            "it can be there as another commit"
        );
        assert_eq!(
            names(Ok(vec![no, None, no]), true),
            ("bells".into(), "alarms".into(), false),
            "the history is cut off"
        );
        let error = || Err(Refusal::new(Problem::Failed, "Git is not there."));
        assert_eq!(
            names(error(), true),
            (String::new(), "alarms, bells".into(), true)
        );
    }

    #[test]
    fn an_error_of_git_is_not_what_the_owner_answered() {
        let start = |needs_owner, failed: Option<&str>, seen| {
            let without = StartsWithout {
                says: "Orchard cannot see it.".into(),
                needs_owner,
                failed: failed.map(|why| Refusal::new(Problem::Failed, why)),
            };
            without.may_start_itself(seen).map_err(|why| why.message)
        };
        assert_eq!(start(false, None, None), Ok(()));
        assert_eq!(start(true, None, Some("Orchard cannot see it.")), Ok(()));
        let asks = "Orchard cannot see it. Start it yourself if that is fine.";
        for seen in [None, Some("“Bells” is merged, but not here.")] {
            assert_eq!(start(true, None, seen).unwrap_err(), asks);
        }
        let why = "Git is not there.";
        let seen = Some("Orchard cannot see it.");
        assert_eq!(start(false, Some(why), seen).unwrap_err(), why);
        assert_eq!(start(true, Some(why), seen).unwrap_err(), why);
    }

    #[test]
    fn a_tap_answers_only_for_the_work_and_the_merge_that_it_was_about() {
        let tap = |phase: &str, base: &str, plan, at| StartTap {
            phase: phase.into(),
            base: base.into(),
            plan,
            at,
        };
        let before = [
            (Step::Phase(1), "implement", Some("a")),
            (Step::Phase(2), "verify", Some("b")),
        ];
        let is = |one, by| is_answered(&[one], &before, 4, Step::Phase(by), Some(10));
        assert!(is(tap("implement", "a", 4, 11), 1));
        assert!(is(tap("verify", "b", 4, 11), 1));
        assert!(is(tap("verify", "b", 4, 11), 2));
        for (other, by) in [
            (tap("implement", "a", 4, 11), 2),
            (tap("implement", "c", 4, 11), 1),
            (tap("implement", "a", 3, 11), 1),
            (tap("implement", "a", 4, 10), 1),
            (tap("review", "a", 4, 11), 1),
        ] {
            assert!(!is(other.clone(), by), "{other:?}");
        }
    }
}
