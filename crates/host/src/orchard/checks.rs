//! Runs a project's checks on saved commits: one at a time per project, each in a fresh copy of
//! the exact commit and inside the runner's sandbox.

use std::{
    collections::HashMap,
    ffi::OsString,
    path::{Path, PathBuf},
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
    time::Duration,
};

use orchard_packs::{Extension, Item, Job, Observation, Request, Why};
use orchard_runner::{Attempt, CheckRoom, Commit, GuardCommand, Sandbox};
use orchard_store::{CheckOn, CheckState, OUTPUT_BYTES, ProjectCheck};
use tokio::time::sleep;

use super::{Orchard, Reply, SPACE, blocking, fault, lock};

/// How often to look whether a running check still matters.
const LOOK: Duration = Duration::from_millis(500);

/// How long a check that Orchard could not hold any more gets to stop.
const GRACE: Duration = Duration::from_secs(5);

/// Said in place of a result, whatever the check printed. What the rest can still reach follows.
const NOBODY_KNOWS: &str = "This check has no result. Something it started may still be running, \
    and Orchard could not find out. It cannot reach your work, your files or another check, \
    because its own folders are removed.";
const NO_NETWORK: &str = "It has no network. If your computer stays busy, restart it.";
const HAS_LOOPBACK: &str = "But this check may use this computer's own network, so it can still \
    reach programs that listen there, and others may reach it. Restart your computer to end it.";

/// Said by a check that nobody needs any more.
const REPLACED: &str = "Stopped, because there is a newer save or a newer try.";

/// Follows the reason why a check was ended early.
const PRINTED: &str = "The end of what it printed until then:";

/// The projects whose checks run now. True means that something was added meanwhile.
#[derive(Default)]
pub struct Checks(Mutex<HashMap<String, bool>>);

/// What came of one try.
pub enum Outcome {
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
        let Some(check) = self.store.command_of(on, attempt).await? else {
            // Replaced already, so this changes nothing. Otherwise it must not wait for ever.
            let why = "Orchard does not know the command of this check.";
            let unknown = CheckState::Unknown;
            self.store.end_check(on, attempt, unknown, why).await?;
            return Ok(true);
        };
        self.changed();
        fault::point("check started");
        let stop = Arc::new(AtomicBool::new(false));
        let outcome = {
            let running = self.run_check(&project.id, &next.commit, check, stop.clone(), REPLACED);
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

    /// Runs it on this commit. `stopped` is said if `stop` ended it.
    pub(super) async fn run_check(
        &self,
        project: &str,
        commit: &str,
        check: ProjectCheck,
        stop: Arc<AtomicBool>,
        stopped: &str,
    ) -> Reply<Outcome> {
        let copy = self.copy_of(project).await?;
        let at = Commit::parse(commit)?;
        let checks = self.places.checks();
        let prepared = self.places.prepared(project);
        let program = self.options.program.clone();
        let extension = self.options.run_checks.clone();
        let (private, orchard) = (self.places.private(), self.clone());
        let request = Request {
            revision: commit.into(),
            items: vec![Item {
                name: check.name,
                input: serde_json::json!({ "command": check.command }),
            }],
        };
        let flag = stop.clone();
        let loopback = check.loopback;
        let ran = blocking(move || {
            // Before anything is made for a check that cannot run.
            let sandbox = Sandbox::try_out(&private)?;
            let notice = sandbox.notice;
            let extension = Extension::load(&extension)
                .map_err(|why| std::io::Error::other(why.to_string()))?;
            // Never the folders of another check, also not of an earlier try of this one.
            let attempt = Attempt::make(&checks)?;
            let run = || {
                copy.copy(&at, &attempt.copy())?;
                let mut tools = orchard.programs.of(&orchard.options.path, &attempt.copy());
                tools.readable.push(extension.folder().canonicalize()?);
                let room = CheckRoom {
                    copy: attempt.copy(),
                    scratch: attempt.scratch(),
                    output: attempt.output(),
                    sandbox,
                    readable: tools.readable,
                    loopback,
                    path: tools.path,
                    env: tools.env,
                };
                if prepared.is_dir() {
                    room.use_prepared(&prepared)?;
                }
                in_room(&room, &attempt, program, &extension, &request, &flag)
            };
            let ran = run();
            let gone = end(attempt)?;
            Ok::<_, orchard_runner::Error>((ran?, gone, notice))
        });
        let ((ran, printed), gone, notice) = ran.await??;
        let told = |said: String| match notice {
            Some(notice) => format!("{said}\n\n{notice}"),
            None => said,
        };
        if !gone && !self.is_closing() {
            let log = match &ran {
                Ok(seen) => &seen.log,
                Err(problem) => &problem.log,
            };
            let reach = match loopback {
                true => HAS_LOOPBACK,
                false => NO_NETWORK,
            };
            let said = format!("{NOBODY_KNOWS} {reach}\n{log}");
            return Ok(Outcome::Ended(CheckState::Unknown, told(said)));
        }
        let outcome = match ran {
            Ok(seen) => outcome(&seen),
            Err(problem) if problem.why == Why::Stopped && self.is_closing() => Outcome::LeftOver,
            Err(problem) if problem.why == Why::Stopped => {
                Outcome::Ended(CheckState::Cancelled, ended_early(stopped, "", &printed))
            }
            Err(problem) => {
                let printed = match problem.why {
                    Why::TimeLimit(_) => &*printed,
                    _ => "",
                };
                let said = ended_early(&problem.why.to_string(), &problem.log, printed);
                Outcome::Ended(CheckState::Unknown, said)
            }
        };
        Ok(match outcome {
            Outcome::Ended(state, said) => Outcome::Ended(state, told(said)),
            left => left,
        })
    }

    /// For the owner, when Orchard starts: what keeps checks apart here, or why none can run.
    pub async fn about_checks(&self) -> String {
        let private = self.places.private();
        let tried = blocking(move || Sandbox::try_out(&private)).await;
        match tried {
            Ok(Ok(Sandbox {
                program, notice, ..
            })) => {
                let with = format!("Checks run in a sandbox made by {}", program.display());
                notice.map_or(with.clone(), |notice| format!("{with}\n{notice}"))
            }
            Ok(Err(why)) => why.to_string(),
            Err(refusal) => refusal.message,
        }
    }
}

/// Stops what is left of a check and removes its folders. False means that nobody can say whether
/// something still runs. Only what the leash wrote down counts, never what the check printed.
pub fn end(attempt: Attempt) -> orchard_runner::Result<bool> {
    let stopped = attempt.stop(GRACE);
    attempt.remove()?;
    // Without a readable record nobody knows either.
    Ok(stopped.is_ok_and(|stopped| stopped.confirmed))
}

/// Says why there is no result, with what is known about it. The store keeps only the end of a
/// long text, so this makes sure that the reason is not what gets lost.
fn ended_early(why: &str, log: &str, printed: &str) -> String {
    let last = |text: &str, bytes: usize| {
        let from = text.ceil_char_boundary(text.len().saturating_sub(bytes));
        text[from..].to_owned()
    };
    let room = OUTPUT_BYTES - 1024;
    let (log_room, printed_room) = match printed.trim().is_empty() {
        true => (room, 0),
        false => (room / 4, room / 4 * 3),
    };
    let mut said = why.to_owned();
    if !log.trim().is_empty() {
        said = format!("{said}\n{}", last(log, log_room));
    }
    if printed_room > 0 {
        let printed = last(printed, printed_room);
        said = format!("{}\n{PRINTED}\n{printed}", said.trim_end());
    }
    said
}

/// How it ended, and the last that a check told while it ran.
type Ran = (Result<Observation, orchard_packs::Problem>, String);

fn in_room(
    room: &CheckRoom,
    attempt: &Attempt,
    program: PathBuf,
    extension: &Extension,
    request: &Request,
    stop: &AtomicBool,
) -> orchard_runner::Result<Ran> {
    // `env` finds the extension's program on the room's own path.
    let env = Path::new("/usr/bin/env");
    let leash = GuardCommand {
        program,
        args: vec!["leash".into()],
    };
    let held = room.leashed(attempt, &leash, env, &[])?;
    let mut wrapper: Vec<OsString> = vec![held.program.into()];
    wrapper.extend(held.args.into_iter().map(Into::into));
    let job = Job {
        folder: &room.copy,
        wrapper: &wrapper,
        request,
        env: &held.env,
        stop,
    };
    let mut printed = String::new();
    let ran = extension.run(&job, &mut |told| {
        if let Some(output) = &told.output {
            printed.clone_from(output);
        }
    });
    Ok((ran, printed))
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_reason_stays_however_much_there_is_to_say() {
        let limit = "It ran longer than 1800 seconds.";
        assert_eq!(ended_early(limit, "", " \n"), limit);
        assert_eq!(
            ended_early(limit, "a log\n", ""),
            format!("{limit}\na log\n")
        );
        assert_eq!(
            ended_early(limit, "a log\n", "waits\n"),
            format!("{limit}\na log\n{PRINTED}\nwaits\n")
        );
        let long = "\u{1f600}".repeat(OUTPUT_BYTES) + "the end";
        for (log, printed) in [("", &*long), (&*long, ""), (&*long, &*long)] {
            let said = ended_early(limit, log, printed);
            assert!(said.len() <= OUTPUT_BYTES, "{}", said.len());
            assert!(said.starts_with(limit) && said.ends_with("the end"));
        }
    }
}
