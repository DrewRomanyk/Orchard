//! The newest base branch comes into a task that is not finished, on the owner's tap on Continue.
//! Orchard brings both together before the next worker starts, who gets what does not fit. See
//! decision 014.

use std::time::Duration;

use orchard_core::phase::Status;
use orchard_runner::{Apart, Commit, Joined, Sent, WorkSoFar, WouldJoin};
use orchard_store::{
    JoinedView, Joins, LineView, LogKind, PhaseView, ProjectView, TaskView, Worker,
};
use tokio::{
    sync::watch,
    time::{Instant, timeout},
};

use super::{
    Orchard, Reply, fault, lock,
    merges::{Attempt, COMPARING, STILL_NEW, patience},
    projects::Head,
    runner,
    sending::sent_before,
    upstream::{self, Wants},
};
use crate::{
    desk::NewerBase,
    guard::unless_cut_off,
    types::{Continue, Problem, Refusal, WouldBring},
};

/// As many files as a sentence can name.
const NAMED: usize = 5;

/// How long all that is asked of git may take together, also when no page waits for it any more. Without
/// it, one git that hangs would keep everybody from asking anew.
const GOES_ON: Duration = Duration::from_secs(60);

/// What is asked about the newer base of a phase, and the answer once it is there, with the time until
/// which it is kept. Only a late one is kept at all, for the page that hears of it and asks again.
/// The tap looks at everything anew.
pub type Asking = ((String, i64), watch::Receiver<Option<Said>>);
type Said = (Instant, Reply<WouldBring>);

/// Whether git is still at work on it, or the page that heard of the answer can still come for it.
fn is_wanted(answer: &watch::Receiver<Option<Said>>) -> bool {
    match &*answer.borrow() {
        Some((until, _)) => *until > Instant::now(),
        None => answer.has_changed().is_ok(),
    }
}

/// Both are in one commit of Orchard's copy, and nobody goes by it yet.
pub(super) struct Together {
    branch: String,
    joined: Joined,
    note: String,
}

impl Together {
    pub fn joins(&self) -> Joins<'_> {
        Joins {
            branch: &self.branch,
            files: self.joined.commit.as_str(),
            conflicts: &self.joined.conflicts,
            taken_back: &self.joined.taken_back,
            note: &self.note,
        }
    }
}

pub(super) fn listed(files: &[String]) -> String {
    let more = files.len().saturating_sub(NAMED);
    let named = files[..files.len() - more].join(", ");
    match more {
        0 => named,
        1 => format!("{named} and 1 more file"),
        more => format!("{named} and {more} more files"),
    }
}

fn blocked(why: impl Into<String>) -> Refusal {
    Refusal::new(Problem::Blocked, why)
}

/// Whether the next worker of this phase can get a newer base branch first. Later phases build on
/// the result of the one before, and a phase that only reads cannot solve anything.
pub(super) fn can_get(view: &TaskView, position: usize) -> bool {
    let (line, full) = (&view.summary.phases[position], &view.phases[position]);
    view.begins(position)
        && !full.read_only
        && full.base.is_some()
        && below(view, position).is_none_or(|below| below.merge_settled)
        && matches!(line.status, Status::Stopped | Status::Continue)
}

/// The change that the one of this phase stands on.
pub(super) fn below(view: &TaskView, position: usize) -> Option<&LineView> {
    let own = view.line(view.summary.phases[position].line.as_deref()?)?;
    view.line(own.stands_on.as_deref()?)
}

/// Where the work on the change of this phase begins. For a phase that designs, that on the last change.
fn begins(view: &TaskView, position: usize) -> Option<&str> {
    let phases = &view.summary.phases;
    let line = phases[position].line.as_ref();
    let line = line.or_else(|| phases.last()?.line.as_ref());
    let mut its = phases.iter().filter(|phase| phase.line.as_ref() == line);
    its.next().map(|phase| &*phase.name)
}

/// A second one would hide what the first one left to do.
fn is_open(full: &PhaseView) -> bool {
    full.joined.as_ref().is_some_and(|joined| !joined.settled)
}

fn outdated(why: &str) -> Refusal {
    Refusal::new(Problem::Outdated, why)
}

/// What would come together, if it is still what the owner saw.
struct Sides {
    branch: String,
    /// Where the work begins.
    start: Commit,
    work: Commit,
    newer: Commit,
    /// The change that this one stands on is merged.
    on_merged: bool,
}

impl Sides {
    fn of(
        view: &TaskView,
        position: usize,
        project: &ProjectView,
        head: Head,
        (newer, save): (&str, i64),
    ) -> Reply<Self> {
        let below = below(view, position);
        if let Some(below) = below.filter(|below| !below.merge_settled) {
            let title = below.title.as_deref().unwrap_or("the change below");
            return Err(blocked(format!(
                "This stands on “{title}”, which is not merged yet. The newest base branch can come in \
                 once that one is part of it."
            )));
        }
        if !can_get(view, position) {
            return Err(blocked(format!(
                "The newest base branch can only come into the work where that begins, and only if \
                 the phase may change files and nobody works on it. Reopen {} and continue there.",
                begins(view, position).unwrap_or("the first phase")
            )));
        }
        let full = &view.phases[position];
        if is_open(full) {
            return Err(blocked(
                "The base branch came into this work already, and no worker handed in a result \
                 since. Continue without it first. Then you can bring in what is newer.",
            ));
        }
        if head.commit? != newer {
            let why = "The base branch has another newest commit now. Look again.";
            return Err(outdated(why));
        }
        let theirs = head.theirs.ok().flatten();
        let upstream = project.upstream.as_ref();
        let upstream = upstream.filter(|_| theirs.as_deref() == Some(newer));
        let (number, work) = match &full.save {
            Some(save) => (save.number, Some(&save.commit)),
            None => (0, full.base.as_ref()),
        };
        let work = work.filter(|_| number == save);
        let work = work.ok_or_else(|| outdated("This phase has another save now. Look again."))?;
        Ok(Self {
            branch: upstream.map_or_else(|| project.base.clone(), upstream::name),
            start: Commit::parse(full.base.as_ref().unwrap_or(work))?,
            work: Commit::parse(work)?,
            newer: Commit::parse(newer)?,
            on_merged: below.is_some(),
        })
    }

    fn work<'a>(&'a self, sent: &'a [Sent]) -> WorkSoFar<'a> {
        WorkSoFar {
            start: &self.start,
            files: &self.work,
            sent,
            on_merged: self.on_merged,
        }
    }
}

/// What the brief says as long as no result was handed in since.
pub(super) fn told(joined: &JoinedView) -> NewerBase {
    let JoinedView {
        branch,
        commit,
        work,
        conflicts,
        taken_back,
        settled: _,
    } = joined;
    let first = if conflicts.is_empty() {
        "Orchard merged the newest commit of the base branch into the work on this task. No file \
         conflicted, and that does not prove that both work together."
            .to_owned()
    } else {
        format!(
            "Orchard merged the newest commit of the base branch into the work on this task, and \
             the files under conflicts did not fit. Solve these first. In a text, both sides stand \
             between lines that begin with <<<<<<< and >>>>>>>, with a line ======= in the middle. \
             The side of the base branch ends with {commit}. Keep what both wanted, and take all \
             three lines out. A file without them was removed or got another name on one side, or \
             it is not text. Compare both sides with git show: the work is {work}, and the base \
             branch is {commit}. After two different new names, both files are there. Where one \
             side has a file and the other one a folder or a link of the same name, git added ~ and \
             a commit to the name of the file. Decide what should be there, and leave no such name."
        )
    };
    let gone = match &taken_back[..] {
        [] => "",
        _ => {
            " Somebody took work of this task out of the base branch again, in the files under \
             takenBack. So it is not in your files any more either, and that is no conflict for \
             git. Find out why with git log, and bring back what this task still needs."
        }
    };
    NewerBase {
        branch: branch.clone(),
        commit: commit.clone(),
        conflicts: conflicts.clone(),
        taken_back: taken_back.clone(),
        to_do: format!(
            "{first}{gone} Read what came in since the work began, with git log and git diff. Then check \
             that everything still builds and that all of this task still works, also where nothing \
             conflicted. Change what no longer fits."
        ),
    }
}

impl Orchard {
    /// The newest commit of the base branch, read now.
    pub(super) async fn newest_base(
        &self,
        project: &ProjectView,
        attempt: &Attempt,
    ) -> Reply<Head> {
        self.ask_upstream_soon(project, Wants::Anew).await;
        let (orchard, of) = (self.clone(), project.clone());
        // It goes on without us if it takes long, and can count for the next try.
        let read = tokio::spawn(async move { orchard.read_heads(&of).await });
        let failed = |_| Refusal::new(Problem::Failed, "Orchard could not finish this.");
        match timeout(patience(), unless_cut_off(read)).await {
            Ok(read) => read.map_err(failed),
            Err(_) => self
                .head_for(project, attempt)
                .ok_or_else(|| self.no_answer(attempt, &project.name)),
        }
    }

    /// Of the change that this phase builds, and of the one that it stands on.
    async fn sent_so_far(&self, view: &TaskView, position: usize) -> Reply<Vec<Sent>> {
        let own = view.summary.phases[position].line.as_ref();
        let below = below(view, position).map(|below| &below.id);
        let mut all = vec![];
        for line in [own, below].into_iter().flatten() {
            let its = self.store.opened_so_far(super::SPACE, line).await?;
            all.extend(sent_before(&its)?);
        }
        Ok(all)
    }

    /// What a tap on Continue would bring in, for the owner to see before it. On a busy computer git
    /// can take longer than a page waits. Then it goes on without the page, which hears of the end.
    pub(super) async fn would_bring(&self, phase: &str, of: &str, save: i64) -> Reply<WouldBring> {
        let limit = fault::patience().unwrap_or(COMPARING);
        let asked = (of.to_owned(), save);
        let mut answer = {
            let mut asking = lock(&self.would_bring);
            asking.retain(|_, (_, answer)| is_wanted(answer));
            let same = asking.get(phase).filter(|(what, _)| *what == asked);
            // Pages ask again with all news, and nobody waits sooner for several at once.
            if let Some((_, answer)) = same {
                answer.clone()
            } else {
                let (tell, answer) = watch::channel(None);
                asking.insert(phase.into(), (asked, answer.clone()));
                let (phase, of) = (phase.to_owned(), of.to_owned());
                // Before the page begins to wait. Else an answer just after that would count as early,
                // and the page would never hear of it.
                let began = Instant::now();
                self.spawn(move |orchard| async move {
                    let mut closing = orchard.closing.subscribe();
                    // A read that was cut off would let the next one begin beside it. So it goes on
                    // by itself, and only the wait for it ends.
                    let mut look = {
                        let (orchard, phase) = (orchard.clone(), phase.clone());
                        tokio::spawn(async move { orchard.look_what_comes(&phase, &of, save).await })
                    };
                    let said = tokio::select! {
                        said = timeout(fault::limit("what comes", GOES_ON), &mut look) => said,
                        _ = closing.wait_for(|closing| *closing) => return look.abort(),
                    };
                    let failed = |why: &str| Err(Refusal::new(Problem::Failed, why));
                    let said = match said {
                        Ok(Ok(said)) => said,
                        Ok(Err(_)) => failed("Orchard could not finish this."),
                        Err(_) => failed(
                            "Git did not answer for a minute. Load this page again later to ask it anew.",
                        ),
                    };
                    let is_late = began.elapsed() >= limit;
                    let until = Instant::now() + if is_late { STILL_NEW } else { Duration::ZERO };
                    tell.send_replace(Some((until, said)));
                    // Nothing of this is stored, so no page would hear of it.
                    if is_late && let Ok((view, _)) = orchard.phase_in_task(&phase).await {
                        orchard.tell_project(&view.summary.project);
                    }
                });
                answer
            }
        };
        let answered = timeout(limit, answer.wait_for(Option::is_some)).await;
        match answered.map(|said| said.ok().and_then(|said| said.clone())) {
            Ok(Some((_, said))) => said,
            Ok(None) => Err(Refusal::new(
                Problem::Failed,
                "Orchard could not finish this.",
            )),
            Err(_) => Err(Refusal::new(
                Problem::Failed,
                "Git did not answer in time. Orchard goes on asking it, and the answer comes here.",
            )),
        }
    }

    async fn look_what_comes(&self, phase: &str, of: &str, save: i64) -> Reply<WouldBring> {
        let (view, position) = self.phase_in_task(phase).await?;
        let project = self.project_view(&view.summary.project).await?;
        let mut head = self.read_heads(&project).await;
        if head.commit.is_err() {
            // Somebody can have rewritten it since the last look, which is once a minute.
            self.ask_upstream_now(&project).await;
            head = self.read_heads(&project).await;
        }
        let sides = Sides::of(&view, position, &project, head, (of, save))?;
        let sent = self.sent_so_far(&view, position).await?;
        let copy = self.copy_of(&project.id).await?;
        let branch = sides.branch.clone();
        let would = runner(move || copy.would_join(GOES_ON, sides.work(&sent), &sides.newer));
        let WouldJoin {
            commits,
            conflicts,
            taken_back,
        } = would.await?;
        Ok(WouldBring {
            branch,
            commits: i64::try_from(commits).unwrap_or(i64::MAX),
            conflicts,
            taken_back,
        })
    }

    /// Brings together what the owner saw. This can take long, so call it before any lock. The store
    /// compares the last save again.
    pub(super) async fn bring_together(
        &self,
        view: &TaskView,
        position: usize,
        shown: &Continue,
        attempt: &Attempt,
    ) -> Reply<Option<Together>> {
        let Some(newer) = &shown.newer_base else {
            return Ok(None);
        };
        let project = self.project_view(&view.summary.project).await?;
        let head = self.newest_base(&project, attempt).await?;
        let sides = Sides::of(view, position, &project, head, (newer, shown.save))?;
        let branch = sides.branch.clone();
        let said = format!("Brought in the newest {branch}.");
        let (copy, note) = (self.copy_of(&project.id).await?, said.clone());
        let limit = fault::patience().unwrap_or(COMPARING);
        let sent = self.sent_so_far(view, position).await?;
        let joined =
            runner(move || copy.join(limit, sides.work(&sent), &sides.newer, &note)).await?;
        let Some(joined) = joined else {
            return Err(outdated("This work has the newest base branch already."));
        };
        let mut note = said;
        if !joined.conflicts.is_empty() {
            note += &format!(" This did not fit: {}.", listed(&joined.conflicts));
        }
        if !joined.taken_back.is_empty() {
            let files = listed(&joined.taken_back);
            note += &format!(" Somebody took work of this task out there again: {files}.");
        }
        Ok(Some(Together {
            branch,
            joined,
            note,
        }))
    }

    /// What follows once it is recorded. The save is there already, so nothing here can undo it.
    pub(super) async fn after_bringing(&self, worker: &Worker, together: &Together, project: &str) {
        fault::point("newer base recorded");
        let commit = together.joined.commit.as_str();
        let moved = self.move_branch(&worker.phase, commit).await;
        let mut lines = vec![(LogKind::Orchard, together.note.clone())];
        lines.extend(moved.err().map(|why| (LogKind::Problem, why.message)));
        let lines: Vec<_> = lines.iter().map(|(kind, line)| (*kind, &**line)).collect();
        self.write_down(worker, &lines).await;
        self.check(project);
    }

    /// Refuses a result that still has both sides of a conflict in a file.
    pub(super) async fn is_solved(&self, phase: &str, project: &str, commit: &str) -> Reply<()> {
        let joined = self.store.joined_apart(super::SPACE, phase).await?;
        if joined.is_empty() {
            return Ok(());
        }
        let apart = joined.into_iter().map(|one| {
            Ok(Apart {
                work: Commit::parse(&one.work)?,
                newer: Commit::parse(&one.commit)?,
                conflicts: one.conflicts,
                settled: one.settled,
            })
        });
        let apart = apart.collect::<orchard_runner::Result<Vec<_>>>()?;
        let (copy, commit) = (self.copy_of(project).await?, Commit::parse(commit)?);
        let left = runner(move || copy.unsolved(&commit, &apart)).await?;
        if left.is_empty() {
            return Ok(());
        }
        Err(blocked(format!(
            "Both sides of a conflict are still in {}. Nothing was proposed, and your run goes on. \
             Decide what each place should say, and take out the lines with <<<<<<<, ======= and \
             >>>>>>>. Leave no file whose name ends with ~ and a commit. Check that everything \
             works, and then finish.",
            listed(&left)
        )))
    }
}
