//! Runs a project's checks on saved commits: one at a time per project, each in a fresh copy of
//! the exact commit and inside the runner's sandbox.

use std::{
    collections::HashMap,
    ffi::OsString,
    fs,
    path::Path,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
    time::Duration,
};

use orchard_packs::{Extension, Item, Job, Observation, Request, Why};
use orchard_runner::{CheckRoom, Commit, Unsandboxed};
use orchard_store::{CheckOn, CheckState, NextCheck, ProjectView};
use tokio::time::sleep;

use super::{Orchard, Reply, SPACE, blocking, fault, lock, places};

/// How often to look whether a running check still matters.
const LOOK: Duration = Duration::from_millis(500);

/// The projects whose checks run now. True means that something was added meanwhile.
#[derive(Default)]
pub struct Checks(Mutex<HashMap<String, bool>>);

/// What came of one try.
enum Outcome {
    Ended(CheckState, String),
    /// Orchard closes, so the next start runs it again.
    LeftOver,
}

impl Orchard {
    /// Runs whatever waits in this project. Returns at once.
    pub(super) fn check(&self, project: &str) {
        let mut running = lock(&self.checks.0);
        if let Some(again) = running.get_mut(project) {
            *again = true;
            return;
        }
        running.insert(project.into(), false);
        drop(running);
        let project = project.to_owned();
        self.spawn(|orchard| orchard.run_checks_of(project));
    }

    async fn run_checks_of(self, project: String) {
        loop {
            let ran = match self.is_closing() {
                true => Ok(false),
                false => self.run_next(&project).await,
            };
            if let Err(refusal) = &ran {
                eprintln!("The checks of {project} stopped: {}", refusal.message);
            }
            if ran.unwrap_or(false) {
                continue;
            }
            let mut running = lock(&self.checks.0);
            if !self.is_closing() && running.get(&project) == Some(&true) {
                running.insert(project.clone(), false);
                continue;
            }
            running.remove(&project);
            return;
        }
    }

    /// False if nothing waits.
    async fn run_next(&self, project: &str) -> Reply<bool> {
        let Some(next) = self.store.next_check(SPACE, project).await? else {
            return Ok(false);
        };
        let project = self.project_view(project).await?;
        let on = CheckOn {
            space: SPACE,
            project: &project.id,
            commit: &next.commit,
            name: &next.name,
        };
        let Some(attempt) = self.store.start_check(on).await? else {
            return Ok(true);
        };
        self.changed();
        fault::point("check started");
        let stop = Arc::new(AtomicBool::new(false));
        let outcome = {
            let running = self.run_check(&project, &next, stop.clone());
            tokio::pin!(running);
            loop {
                tokio::select! {
                    outcome = &mut running => break outcome,
                    () = sleep(LOOK) => {
                        let wanted = self.store.check_is_wanted(on, attempt).await?;
                        if !wanted || self.is_closing() {
                            stop.store(true, Ordering::SeqCst);
                        }
                    }
                }
            }
        };
        let (state, output) = match outcome {
            Ok(Outcome::Ended(state, output)) => (state, output),
            Ok(Outcome::LeftOver) => return Ok(false),
            Err(refusal) => (CheckState::Unknown, refusal.message),
        };
        fault::point("check ended");
        self.store.end_check(on, attempt, state, &output).await?;
        self.changed();
        Ok(true)
    }

    async fn run_check(
        &self,
        project: &ProjectView,
        next: &NextCheck,
        stop: Arc<AtomicBool>,
    ) -> Reply<Outcome> {
        let command = project.checks.iter().find(|(name, _)| *name == next.name);
        let command = command.map(|(_, command)| command.clone());
        let command = command.ok_or_else(|| super::nothing_here("check"))?;
        let copy = self.copy_of(&project.id).await?;
        let commit = Commit::parse(&next.commit)?;
        let room = self.places.check(&next.phase);
        let prepared = self.places.prepared(&project.id);
        let program = self.options.program.clone();
        let extension = self.options.run_checks.clone();
        let (private, orchard) = (self.places.private(), self.clone());
        let request = Request {
            revision: next.commit.clone(),
            items: vec![Item {
                name: next.name.clone(),
                input: serde_json::json!({ "command": command }),
            }],
        };
        let flag = stop.clone();
        let ran = blocking(move || {
            let extension = Extension::load(&extension)
                .map_err(|why| std::io::Error::other(why.to_string()))?;
            let folder = room.join("copy");
            places::remove(&folder)?;
            copy.copy(&commit, &folder)?;
            let mut tools = orchard.programs.of(&orchard.options.path, &folder);
            tools.readable.push(extension.folder().canonicalize()?);
            let room = CheckRoom {
                copy: folder,
                scratch: room.join("scratch"),
                output: room.join("output"),
                private,
                readable: tools.readable,
                loopback: false,
                path: tools.path,
                env: tools.env,
            };
            places::remove(&room.scratch)?;
            fs::create_dir_all(&room.scratch)?;
            fs::create_dir_all(&room.output)?;
            if prepared.is_dir() {
                room.use_prepared(&prepared)?;
            }
            let ran = in_room(&room, &program, &extension, &request, &flag)?;
            places::remove(&room.copy)?;
            places::remove(&room.scratch)?;
            Ok::<_, orchard_runner::Error>(ran)
        });
        Ok(match ran.await?? {
            Ok(seen) => outcome(&seen),
            Err(problem) if problem.why == Why::Stopped && self.is_closing() => Outcome::LeftOver,
            Err(problem) if problem.why == Why::Stopped => Outcome::Ended(
                CheckState::Cancelled,
                "Stopped, because there is a newer save or a newer try.".into(),
            ),
            Err(problem) => Outcome::Ended(
                CheckState::Unknown,
                format!("{}\n{}", problem.why, problem.log),
            ),
        })
    }
}

type Ran = Result<Observation, orchard_packs::Problem>;

fn in_room(
    room: &CheckRoom,
    program: &Path,
    extension: &Extension,
    request: &Request,
    stop: &AtomicBool,
) -> orchard_runner::Result<Ran> {
    // `env` finds the extension's program on the room's own path.
    let inside = room.wrap(Path::new("/usr/bin/env"), &[], Unsandboxed::Refuse)?;
    let mut wrapper: Vec<OsString> = vec![program.into(), "leash".into(), inside.program.into()];
    wrapper.extend(inside.args.into_iter().map(Into::into));
    let job = Job {
        folder: &room.copy,
        wrapper: &wrapper,
        request,
        env: &inside.env,
        stop,
    };
    Ok(extension.run(&job, &mut |_| {}))
}

fn outcome(seen: &Observation) -> Outcome {
    let Some(report) = seen.reports.first() else {
        return Outcome::Ended(CheckState::Unknown, "There is no result.".into());
    };
    let state = match &*report.value {
        "pass" => CheckState::Pass,
        "fail" => CheckState::Fail,
        "cancelled" => CheckState::Cancelled,
        "skipped" => CheckState::Skipped,
        _ => CheckState::Unknown,
    };
    Outcome::Ended(state, report.output.clone().unwrap_or_default())
}
