//! Tries a command before the owner makes it a check: on the newest commit of the branch that work
//! starts from, in the same room as a real check. Nothing of it is stored, and it is never the
//! result of a task.

use std::{
    collections::HashMap,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
    time::{Duration, Instant},
};

use orchard_store::{ProjectCheck, ProjectView};

use super::{
    Orchard, Reply,
    checks::{LOOK_FOR_ROOM, Outcome, ended_early},
    disk_room::{Taken, for_a_check},
    fault, lock, nothing_here,
    owner::outdated,
    owner::sent_before,
    show,
};
use crate::types::{CheckState, Problem, Refusal, Trial, TryCheck};

/// Said by a trial that the full disk ended.
const NO_ROOM: &str = "This has no result, because the disk of this computer was full while it ran. Make \
    room, and then try it again.";

/// Older ones are forgotten.
const KEPT: usize = 32;

/// The last trials of each project, newest first.
#[derive(Default)]
pub struct Trials(Mutex<HashMap<String, Vec<One>>>);

struct One {
    trial: Trial,
    stop: Arc<AtomicBool>,
}

impl Orchard {
    pub(super) fn trials_of(&self, project: &str) -> Vec<Trial> {
        let trials = lock(&self.trials.0);
        let of = trials.get(project).into_iter().flatten();
        of.map(|one| one.trial.clone()).collect()
    }

    /// The names of the checks of which nobody knows yet whether they can pass here.
    pub(super) fn never_seen(&self, project: &ProjectView) -> Vec<String> {
        let trials = lock(&self.trials.0);
        let tried = |check: &ProjectCheck| {
            let of = trials.get(&project.id).into_iter().flatten();
            of.map(|one| &one.trial).any(|trial| {
                matches!(trial.state, CheckState::Pass | CheckState::Fail)
                    && trial.check.command == check.command
                    && trial.check.loopback.unwrap_or_default() == check.loopback
            })
        };
        let unseen = |check: &&ProjectCheck| project.unseen.contains(&check.name) && !tried(check);
        let checks = project.checks.iter().filter(unseen);
        checks.map(|check| check.name.clone()).collect()
    }

    /// Starts one and returns at once. A repeat of the tap starts nothing.
    pub(super) fn begin_trial(&self, project: &str, body: TryCheck) -> Reply<()> {
        let id = body.request_id.as_str().to_owned();
        let stop = Arc::new(AtomicBool::new(false));
        let trial = Trial {
            id: id.clone(),
            check: body.check.clone(),
            base: body.base.trim().into(),
            state: CheckState::Running,
            commit: None,
            output: None,
        };
        let base = trial.base.clone();
        {
            let mut trials = lock(&self.trials.0);
            let trials = trials.entry(project.into()).or_default();
            if let Some(one) = trials.iter().find(|one| one.trial.id == id) {
                let same = one.trial.check == trial.check && one.trial.base == trial.base;
                return same.then_some(()).ok_or_else(sent_before);
            }
            if trials.first().map(|one| &one.trial.id) != body.newest.as_ref() {
                return Err(outdated("Another command was tried since."));
            }
            if trials.iter().any(|one| is_running(&one.trial)) {
                let why = "Another command is being tried in this project. Wait for it or stop it.";
                return Err(Refusal::new(Problem::Blocked, why));
            }
            trials.truncate(KEPT - 1);
            let stop = stop.clone();
            trials.insert(0, One { trial, stop });
        }
        self.tell_project(project);
        let (project, check) = (project.to_owned(), show::stored_check(body.check));
        self.spawn(|orchard| async move {
            let ended = orchard.run_trial(&project, &id, base, check, stop.clone());
            let ended = ended.await;
            // Closing sets it too, but then nobody is there to read this.
            let by_owner = stop.load(Ordering::SeqCst);
            let ended = ended.map(|ended| match ended {
                Outcome::NoRoom(printed) if !by_owner => {
                    let why = ended_early(NO_ROOM, "", &printed);
                    Outcome::Ended(orchard_store::CheckState::Unknown, why)
                }
                ended => ended,
            });
            let (state, output) = match ended.map(|ended| ended.told(by_owner, "")) {
                Ok(Some((state, output))) => (show::check_state(state), output),
                Ok(None) => return,
                Err(refusal) => (CheckState::Unknown, refusal.message),
            };
            orchard.set_trial(&project, &id, |trial| {
                trial.state = state;
                trial.output = Some(output).filter(|output| !output.is_empty());
            });
        });
        Ok(())
    }

    /// The owner stops the trial on screen.
    pub(super) fn stop_trial(&self, project: &str, id: &str) -> Reply<()> {
        let trials = lock(&self.trials.0);
        let one = trials.get(project).into_iter().flatten();
        let one = one.into_iter().find(|one| one.trial.id == id);
        let one = one.ok_or_else(|| nothing_here("trial"))?;
        one.stop.store(true, Ordering::SeqCst);
        Ok(())
    }

    /// The owner archives the project.
    pub(super) fn stop_trials(&self, project: &str) {
        let trials = lock(&self.trials.0);
        for one in trials.get(project).into_iter().flatten() {
            one.stop.store(true, Ordering::SeqCst);
        }
    }

    async fn run_trial(
        &self,
        project: &str,
        id: &str,
        base: String,
        check: ProjectCheck,
        stop: Arc<AtomicBool>,
    ) -> Reply<Outcome> {
        let view = self.project_view(project).await?;
        let commit = self.newest_of(&view, base).await?;
        self.set_trial(project, id, |trial| trial.commit = Some(commit.clone()));
        let mut closing = self.closing.subscribe();
        let Some(room) = self.room_for_trial(project, id, &stop).await else {
            return Ok(match self.is_closing() {
                true => Outcome::LeftOver,
                false => Outcome::Stopped(String::new()),
            });
        };
        let running = self.run_check(project, &commit, check, stop.clone(), room);
        tokio::pin!(running);
        tokio::select! {
            ended = &mut running => return ended,
            _ = closing.wait_for(|closing| *closing) => stop.store(true, Ordering::SeqCst),
        }
        running.await
    }

    /// Waits until there is room for it. `None` if it is not wanted any more.
    async fn room_for_trial(&self, project: &str, id: &str, stop: &AtomicBool) -> Option<Taken> {
        let mut said = None;
        let mut looked: Option<Instant> = None;
        loop {
            if stop.load(Ordering::SeqCst) || self.is_closing() {
                return None;
            }
            let again = fault::limit("look for room", LOOK_FOR_ROOM);
            if looked.is_none_or(|at| at.elapsed() >= again) {
                looked = Some(Instant::now());
                let line = match self.room_for_check(project).await {
                    Ok(room) => {
                        if said.is_some() {
                            self.set_trial(project, id, |trial| trial.output = None);
                        }
                        return Some(room);
                    }
                    Err(lack) => Some(for_a_check(lack)),
                };
                if said != line {
                    said.clone_from(&line);
                    self.set_trial(project, id, |trial| trial.output = line);
                }
            }
            // The owner can stop it, and does not wait long for that.
            tokio::time::sleep(Duration::from_millis(200)).await;
        }
    }

    fn set_trial(&self, project: &str, id: &str, set: impl FnOnce(&mut Trial)) {
        let mut trials = lock(&self.trials.0);
        let one = trials.get_mut(project).into_iter().flatten();
        if let Some(one) = one.into_iter().find(|one| one.trial.id == id) {
            set(&mut one.trial);
        }
        drop(trials);
        self.tell_project(project);
    }
}

fn is_running(trial: &Trial) -> bool {
    trial.state == CheckState::Running
}
