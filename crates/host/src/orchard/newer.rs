//! The newest base branch comes into a task that is not finished, on the owner's tap on Continue.
//! Orchard brings both together before the next worker starts, who gets what does not fit. See
//! decision 014.

use orchard_core::phase::Status;
use orchard_runner::{Commit, Joined};
use orchard_store::{JoinedView, Joins, LogKind, ProjectView, TaskView, Worker};
use tokio::time::timeout;

use super::{
    Orchard, Reply, fault,
    merges::{Attempt, COMPARING, patience},
    projects::Head,
    runner, upstream,
};
use crate::{
    desk::NewerBase,
    types::{Continue, Problem, Refusal, WouldBring},
};

/// As many files as a sentence can name.
const NAMED: usize = 5;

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
            note: &self.note,
        }
    }
}

fn listed(files: &[String]) -> String {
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
    position == 0
        && !full.read_only
        && full.base.is_some()
        && matches!(line.status, Status::Stopped | Status::Continue)
}

fn outdated(why: &str) -> Refusal {
    Refusal::new(Problem::Outdated, why)
}

/// What would come together, if it is still what the owner saw.
struct Sides {
    branch: String,
    work: Commit,
    newer: Commit,
}

impl Sides {
    fn of(
        view: &TaskView,
        position: usize,
        project: &ProjectView,
        head: Head,
        (newer, save): (&str, i64),
    ) -> Reply<Self> {
        if !can_get(view, position) {
            return Err(blocked(format!(
                "The newest base branch can only come into the work where that begins, and only if \
                 the phase may change files and nobody works on it. Reopen {} and continue there.",
                view.summary.phases[0].name
            )));
        }
        if head.commit? != newer {
            let why = "The base branch has another newest commit now. Look again.";
            return Err(outdated(why));
        }
        let theirs = head.theirs.ok().flatten();
        let upstream = project.upstream.as_ref();
        let upstream = upstream.filter(|_| theirs.as_deref() == Some(newer));
        let full = &view.phases[position];
        let (number, work) = match &full.save {
            Some(save) => (save.number, Some(&save.commit)),
            None => (0, full.base.as_ref()),
        };
        let work = work.filter(|_| number == save);
        let work = work.ok_or_else(|| outdated("This phase has another save now. Look again."))?;
        Ok(Self {
            branch: upstream.map_or_else(|| project.base.clone(), upstream::name),
            work: Commit::parse(work)?,
            newer: Commit::parse(newer)?,
        })
    }
}

/// What the brief says as long as no result was handed in since.
pub(super) fn told(joined: &JoinedView) -> NewerBase {
    let JoinedView {
        branch,
        commit,
        conflicts,
        ..
    } = joined;
    let first = if conflicts.is_empty() {
        "Orchard merged the newest commit of the base branch into the work on this task. No file \
         conflicted, and that does not prove that both work together."
            .to_owned()
    } else {
        format!(
            "Orchard merged the newest commit of the base branch into the work on this task, and \
             the files under conflicts did not fit. Solve these first. In a text, both sides stand \
             between lines that begin with <<<<<<< and >>>>>>>. The side of the base branch ends \
             with {commit}. Keep what both wanted, and take these lines out. A file without such \
             lines was removed on one side, or is not text, and has one side only. Read the other \
             one with git show."
        )
    };
    NewerBase {
        branch: branch.clone(),
        commit: commit.clone(),
        conflicts: conflicts.clone(),
        to_do: format!(
            "{first} Read what came in since the work began, with git log and git diff. Then check \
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
        self.ask_upstream_now(project).await;
        let (orchard, of) = (self.clone(), project.clone());
        // It goes on without us if it takes long, and can count for the next try.
        let read = tokio::spawn(async move { orchard.read_heads(&of).await });
        let failed = |_| Refusal::new(Problem::Failed, "Orchard could not finish this.");
        match timeout(patience(), read).await {
            Ok(read) => read.map_err(failed),
            Err(_) => self
                .head_for(project, attempt)
                .ok_or_else(|| self.no_answer(attempt, &project.name)),
        }
    }

    /// What a tap on Continue would bring in, for the owner to see before it.
    pub(super) async fn would_bring(&self, phase: &str, of: &str, save: i64) -> Reply<WouldBring> {
        let (view, position) = self.phase_in_task(phase).await?;
        let project = self.project_view(&view.summary.project).await?;
        let limit = fault::patience().unwrap_or(COMPARING);
        let ask = async {
            let head = self.read_heads(&project).await;
            let sides = Sides::of(&view, position, &project, head, (of, save))?;
            let copy = self.copy_of(&project.id).await?;
            let Sides {
                branch,
                work,
                newer,
            } = sides;
            let (commits, conflicts) =
                runner(move || copy.would_join(limit, &work, &newer)).await?;
            Ok(WouldBring {
                branch,
                commits: i64::try_from(commits).unwrap_or(i64::MAX),
                conflicts,
            })
        };
        timeout(limit, ask).await.unwrap_or_else(|_| {
            let why = "Git did not answer in time.";
            Err(Refusal::new(Problem::Failed, why))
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
        let Sides {
            branch,
            work,
            newer,
        } = sides;
        let said = format!("Brought in the newest {branch}.");
        let (copy, note) = (self.copy_of(&project.id).await?, said.clone());
        let limit = fault::patience().unwrap_or(COMPARING);
        let joined = runner(move || copy.join(limit, &work, &newer, &note)).await?;
        let Some(joined) = joined else {
            return Err(outdated("This work has the newest base branch already."));
        };
        let note = match &joined.conflicts[..] {
            [] => said,
            files => format!("{said} This did not fit: {}.", listed(files)),
        };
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
        let sides = joined.iter().flat_map(|(work, newer)| [work, newer]);
        let sides = sides.map(|one| Commit::parse(one));
        let sides = sides.collect::<orchard_runner::Result<Vec<_>>>()?;
        let (copy, commit) = (self.copy_of(project).await?, Commit::parse(commit)?);
        let left = runner(move || copy.marks_left(&commit, &sides)).await?;
        if left.is_empty() {
            return Ok(());
        }
        Err(blocked(format!(
            "Both sides of a conflict are still in {}. Nothing was proposed, and your run goes on. \
             Decide what each place should say, take out the lines with <<<<<<<, ======= and \
             >>>>>>>, check that everything works, and then finish.",
            listed(&left)
        )))
    }
}
