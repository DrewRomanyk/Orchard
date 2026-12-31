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
use orchard_runner::{
    Attempt, CheckRoom, Commit, GuardCommand, Network, Project, Sandbox, mise_trust,
};
use orchard_store::{CheckOn, CheckState, NextCheck, OUTPUT_BYTES, ProjectCheck};
use tokio::{
    sync::Notify,
    time::{sleep, timeout},
};

use super::{
    Orchard, Reply, SPACE, blocking,
    disk_room::Taken,
    downloads::{changed_since, used},
    fault, lock,
    owner::outdated,
    runner,
};
use crate::types::StopCheck;

/// How often to look whether a running check still matters.
const LOOK: Duration = Duration::from_millis(500);

/// How often a check that waits looks whether there is room now.
pub(super) const LOOK_FOR_ROOM: Duration = Duration::from_secs(5);

/// How long a check that Orchard could not hold any more gets to stop.
const GRACE: Duration = Duration::from_secs(5);

/// Said in place of a result, whatever the check printed. What the rest can still reach follows.
const NOBODY_KNOWS: &str = "This check has no result. Something it started may still be running, \
    and Orchard could not find out. It cannot reach your work, your files or another check, \
    because its own folders are removed.";
const NO_NETWORK: &str = "It has no network. If your computer stays busy, restart it.";
const HAS_LOOPBACK: &str = "But this check may use this computer's own network, so it can still \
    reach programs that listen there, and others may reach it. Restart your computer to end it.";
/// For a check that did not pass, because a server that it could not reach may be why.
const LOOPBACK_IS_SHUT: &str = "If this check needed a server that it did not start itself: on \
    Linux it cannot reach one, although it may use this computer's own network. Let its command \
    start the server.";

const BY_OWNER: &str = "You stopped it.";

/// Said by a check that filled the disk twice.
const NO_ROOM: &str = "This check has no result, because the disk of this computer was full while it \
    ran. That says nothing about the work. It ran twice, so it may be the check that needs so much. \
    Make room, and then run the checks again.";

/// Said by a check that nobody needs any more.
const REPLACED: &str = "Stopped, because there is a newer save or a newer try.";

/// Follows the reason why a check was ended early.
const PRINTED: &str = "The end of what it printed until then:";

/// The projects that something is done for, once at a time. True means that it was asked for again
/// meanwhile.
#[derive(Clone, Default)]
pub struct OneEach(Arc<Mutex<HashMap<String, bool>>>);

/// Whoever holds this does it for the project. Once it is gone the next one can begin, also if the
/// work ended in a panic.
pub struct Turn {
    all: OneEach,
    project: String,
    is_over: bool,
}

impl OneEach {
    /// `None` if it is done already. Then it is done once more after that.
    pub fn begins(&self, project: &str) -> Option<Turn> {
        let mut busy = lock(&self.0);
        let is_busy = busy.contains_key(project);
        busy.insert(project.into(), is_busy);
        (!is_busy).then(|| Turn {
            all: self.clone(),
            project: project.into(),
            is_over: false,
        })
    }

    pub fn is_busy(&self, project: &str) -> bool {
        lock(&self.0).contains_key(project)
    }
}

impl Turn {
    /// Whether to do it once more. If not, the next one begins anew.
    pub fn goes_on(&mut self, is_closing: bool) -> bool {
        let mut busy = lock(&self.all.0);
        let again = !is_closing && busy.get(&self.project) == Some(&true);
        match again {
            true => busy.insert(self.project.clone(), false),
            false => busy.remove(&self.project),
        };
        self.is_over = !again;
        again
    }
}

impl Drop for Turn {
    fn drop(&mut self) {
        // After the last look it can be the turn of somebody else.
        if !self.is_over {
            lock(&self.all.0).remove(&self.project);
        }
    }
}

impl Checks {
    pub fn is_busy(&self, project: &str) -> bool {
        self.busy.is_busy(project)
    }
}

#[derive(Default)]
pub struct Checks {
    /// The projects whose checks run now.
    busy: OneEach,
    /// The one check that runs in each project. A check of an earlier Host starts over, so
    /// nothing has to outlive this one.
    now: Mutex<HashMap<String, Now>>,
}

/// A check that runs.
#[derive(Clone)]
pub struct Now {
    /// The task that it runs for, and its title.
    pub task: (String, String),
    pub commit: String,
    pub name: String,
    pub attempt: i64,
    pub since: String,
    stop: Arc<AtomicBool>,
    by_owner: bool,
    retry: Option<Arc<Notify>>,
}

impl Now {
    pub fn is(&self, commit: &str, name: &str, attempt: i64) -> bool {
        (&*self.commit, &*self.name, self.attempt) == (commit, name, attempt)
    }
}

/// What came of one try.
#[derive(Clone)]
pub enum Outcome {
    Ended(CheckState, String),
    /// Ended early on request, with the last it printed.
    Stopped(String),
    LostStatus(String, String),
    /// There was no room on the disk while it ran, so what it says does not count.
    NoRoom(String),
    /// Orchard closes, so the next start runs it again.
    LeftOver,
}

impl Outcome {
    /// What to say about it. `None` if the next start runs it again. Once the owner stopped it, it
    /// is no pass and no failure, also if it ended by itself at that moment.
    pub fn told(self, by_owner: bool, otherwise: &str) -> Option<(CheckState, String)> {
        let stopped =
            |why: &str, printed: &str| Some((CheckState::Cancelled, ended_early(why, "", printed)));
        match self {
            Self::LeftOver if !by_owner => None,
            Self::LeftOver => stopped(BY_OWNER, ""),
            Self::Stopped(printed) | Self::LostStatus(_, printed) if by_owner => {
                stopped(BY_OWNER, &printed)
            }
            Self::LostStatus(why, printed) => {
                Some((CheckState::Unknown, ended_early(&why, "", &printed)))
            }
            Self::Stopped(printed) => stopped(otherwise, &printed),
            Self::NoRoom(printed) if by_owner => stopped(BY_OWNER, &printed),
            Self::NoRoom(printed) => {
                Some((CheckState::Unknown, ended_early(NO_ROOM, "", &printed)))
            }
            Self::Ended(state, output) if by_owner && state != CheckState::Unknown => {
                stopped(BY_OWNER, &output)
            }
            Self::Ended(state, output) => Some((state, output)),
        }
    }
}

impl Orchard {
    /// Runs whatever waits in this project. Returns at once.
    pub(super) fn check(&self, project: &str) {
        let Some(turn) = self.checks.busy.begins(project) else {
            if let Some(retry) = lock(&self.checks.now)
                .get(project)
                .and_then(|now| now.retry.as_ref())
            {
                retry.notify_one();
            }
            return;
        };
        let project = project.to_owned();
        self.spawn(|orchard| orchard.run_checks_of(project, turn));
    }

    async fn run_checks_of(self, project: String, mut turn: Turn) {
        loop {
            let ran = match self.is_closing() {
                true => Ok(false),
                false => self.run_next(&project).await,
            };
            if let Err(refusal) = &ran {
                eprintln!("The checks of {project} stopped: {}", refusal.message);
            }
            // A result can have waited for exactly this check, or needs none.
            self.offer_results(&project);
            if !ran.unwrap_or(false) && !turn.goes_on(self.is_closing()) {
                return;
            }
        }
    }

    /// False if nothing waits.
    async fn run_next(&self, project: &str) -> Reply<bool> {
        let Some((next, room)) = self.next_with_room(project).await? else {
            return Ok(false);
        };
        let project = self.project_view(project).await?;
        let on = CheckOn {
            space: SPACE,
            project: &project.id,
            commit: &next.commit,
            name: &next.name,
        };
        // Before it starts, because one that nobody runs would stay "running" if these fail.
        let task = self.task_view(&self.task_of(&next.phase).await?).await?;
        let since = self.store.now().await?;
        let Some(attempt) = self.store.start_check(on, &next.phase).await? else {
            return Ok(true);
        };
        let stop = Arc::new(AtomicBool::new(false));
        let now = Now {
            task: (task.summary.id, task.summary.title),
            commit: next.commit.clone(),
            name: next.name.clone(),
            attempt,
            since,
            stop: stop.clone(),
            by_owner: false,
            retry: None,
        };
        lock(&self.checks.now).insert(project.id.clone(), now);
        self.changed();
        // The store tells only the tasks with this commit, but the others wait for it.
        self.tell_project(&project.id);
        fault::point("check started");
        let command = if fault::fails("check command") {
            Err(orchard_store::Error::PoolTimedOut)
        } else {
            self.store.command_of(on, attempt).await
        };
        let kept = match command {
            Ok(Some(check)) => {
                let running = self.run_while_wanted(on, attempt, check.clone(), &stop, room);
                let outcome = running.await;
                self.keep_outcome(on, attempt, &check, outcome).await
            }
            missing => {
                drop(room);
                let why = match missing {
                    Err(error) => crate::types::Refusal::from(error).message,
                    _ => "Orchard does not know the command of this check.".into(),
                };
                self.record_check(on, attempt, Outcome::Ended(CheckState::Unknown, why))
                    .await
            }
        };
        lock(&self.checks.now).remove(&project.id);
        let kept = kept?;
        if kept {
            self.changed();
            self.tell_project(&project.id);
        }
        Ok(kept)
    }

    /// The next check once there is room for it. Until then it only waits, so it costs no try. `None` if
    /// nothing waits, or if Orchard closes.
    async fn next_with_room(&self, project: &str) -> Reply<Option<(NextCheck, Taken)>> {
        let mut closing = self.closing.subscribe();
        let found = loop {
            // Asked each time, because the owner can archive the project or run others meanwhile.
            let Some(next) = self.store.next_check(SPACE, project).await? else {
                break None;
            };
            let lack = match self.room_for_check(project).await {
                Ok(room) => break Some((next, room)),
                Err(lack) => lack,
            };
            if self.check_waits(project, Some(lack)) {
                self.everything_changed();
            }
            fault::point("check waits for room");
            tokio::select! {
                () = sleep(fault::limit("look for room", LOOK_FOR_ROOM)) => {}
                _ = closing.wait_for(|closing| *closing) => break None,
            }
        };
        if self.check_waits(project, None) {
            self.everything_changed();
        }
        Ok(found)
    }

    /// False if the next start runs it again.
    async fn keep_outcome(
        &self,
        on: CheckOn<'_>,
        attempt: i64,
        ran: &ProjectCheck,
        outcome: Reply<Outcome>,
    ) -> Reply<bool> {
        let had_no_room = matches!(outcome, Ok(Outcome::NoRoom(_)));
        let runs_again = {
            let mut now = lock(&self.checks.now);
            let by_owner = now.get(on.project).is_some_and(|now| now.by_owner);
            let crowded = &self.disk_room;
            // It is still the next one, and waits for room. Not a third time, or a check that fills the
            // disk by itself would never end.
            let runs_again =
                had_no_room && !by_owner && !crowded.was_crowded(on.project, on.commit, ran);
            match runs_again {
                // In the same moment, or a stop would be taken that nobody reads any more.
                true => _ = now.remove(on.project),
                false => crowded.is_not_crowded(on.project, on.commit, ran),
            }
            runs_again
        };
        if runs_again {
            fault::point("check runs again");
            return Ok(true);
        }
        let outcome =
            outcome.unwrap_or_else(|why| Outcome::Ended(CheckState::Unknown, why.message));
        self.record_check(on, attempt, outcome).await
    }

    // Keep the project turn and the original result until this attempt ends or is replaced.
    // A wake must never turn a failed write into another launch.
    async fn record_check(&self, on: CheckOn<'_>, attempt: i64, outcome: Outcome) -> Reply<bool> {
        let mut closing = self.closing.subscribe();
        let retry = Arc::new(Notify::new());
        if let Some(now) = lock(&self.checks.now).get_mut(on.project) {
            now.retry = Some(retry.clone());
        }
        let mut delay = fault::limit("retry result", LOOK);
        loop {
            fault::point("check ended");
            let last = self.is_closing();
            let by_owner = lock(&self.checks.now)
                .get(on.project)
                .is_some_and(|now| now.by_owner);
            let Some((state, output)) = outcome.clone().told(by_owner, REPLACED) else {
                return Ok(false);
            };
            let save = async {
                // Only an archive stops one that counts. It starts over when the project returns.
                if state == CheckState::Cancelled
                    && !by_owner
                    && self.store.check_is_wanted(on, attempt).await?
                {
                    return Ok(());
                }
                self.store
                    .end_check(on, attempt, state, &output)
                    .await
                    .map(|_| ())
            };
            // A store write can wait longer than the Host gives all work to close.
            // Re-read Stop once and bound the last attempt, even if closing interrupted a write.
            if last {
                return match timeout(Duration::from_secs(2), save).await {
                    Ok(Ok(())) => Ok(true),
                    Ok(Err(error)) => Err(error.into()),
                    Err(_) => {
                        eprintln!(
                            "Closing before check {} of {} could be saved.",
                            on.name, on.project
                        );
                        Ok(false)
                    }
                };
            }
            let saved = tokio::select! {
                saved = save => saved,
                _ = closing.wait_for(|closing| *closing) => continue,
            };
            match saved {
                Ok(()) => return Ok(true),
                Err(why) => eprintln!(
                    "Could not save check {} of {}, will retry: {why}",
                    on.name, on.project
                ),
            }
            tokio::select! {
                () = sleep(delay) => delay = (delay * 2).min(Duration::from_secs(30)),
                () = retry.notified() => {},
                _ = closing.wait_for(|closing| *closing) => {},
            }
        }
    }

    async fn run_while_wanted(
        &self,
        on: CheckOn<'_>,
        attempt: i64,
        check: ProjectCheck,
        stop: &Arc<AtomicBool>,
        room: Taken,
    ) -> Reply<Outcome> {
        let running = self.run_check(on.project, on.commit, check, stop.clone(), room);
        tokio::pin!(running);
        loop {
            tokio::select! {
                outcome = &mut running => return outcome,
                () = sleep(LOOK) => {
                    let wanted = async {
                        if fault::fails("check status") {
                            return Err(orchard_store::Error::PoolTimedOut.into());
                        }
                        Ok(self.store.check_is_wanted(on, attempt).await?
                            && !self.store.is_archived(SPACE, on.project).await?)
                    };
                    let wanted: Reply<bool> = wanted.await;
                    let wanted = match wanted {
                        Ok(wanted) => wanted,
                        Err(refusal) => {
                            // Dropping the future would leave its blocking command running.
                            stop.store(true, Ordering::SeqCst);
                            let ended = running.await?;
                            return Ok(match ended {
                                Outcome::Ended(CheckState::Unknown, _) => ended,
                                Outcome::Stopped(printed) | Outcome::NoRoom(printed) | Outcome::Ended(_, printed) => Outcome::LostStatus(refusal.message, printed),
                                _ => Outcome::LostStatus(refusal.message, String::new()),
                            });
                        }
                    };
                    if !wanted || self.is_closing() {
                        stop.store(true, Ordering::SeqCst);
                    }
                }
            }
        }
    }

    /// The check that runs in this project now.
    pub(super) fn running_check(&self, project: &str) -> Option<Now> {
        lock(&self.checks.now).get(project).cloned()
    }

    /// Whether it stops or has ended. It can end between the two looks here, so a no counts only if it
    /// comes twice.
    pub(super) async fn stops(&self, phase: &str, stop: &StopCheck) -> Reply<bool> {
        let (view, position) = self.phase_in_task(phase).await?;
        let full = &view.phases[position];
        let same_save = full.save.as_ref().is_some_and(|s| s.commit == stop.commit);
        let mut now = full.checks.iter();
        let now = now.find(|now| now.name == stop.name && now.attempt == stop.attempt);
        let Some(now) = now.filter(|_| same_save) else {
            return Err(outdated(
                "This check runs for another save or a newer try now.",
            ));
        };
        let waits = [CheckState::Waiting, CheckState::Running].contains(&now.state);
        // One that has ended is what the owner wanted, also when the tap comes twice. Another task
        // can run another command under this name, and that one is not on this screen.
        fault::point("check to stop read");
        Ok(!waits || now.counts && self.stop_running(&view.summary.project, stop))
    }

    /// The owner stops this one. The project's other checks go on. False if it does not run. One that
    /// ends right now stays as it ended.
    fn stop_running(&self, project: &str, stop: &StopCheck) -> bool {
        let mut now = lock(&self.checks.now);
        let one = now.get_mut(project);
        let Some(one) = one.filter(|one| one.is(&stop.commit, &stop.name, stop.attempt)) else {
            return false;
        };
        one.by_owner = true;
        if let Some(retry) = &one.retry {
            retry.notify_one();
        }
        one.stop.store(true, Ordering::SeqCst);
        true
    }

    /// Runs it on this commit until `stop` ends it, or until the disk is full. `room` is kept until its
    /// files are there.
    pub(super) async fn run_check(
        &self,
        project: &str,
        commit: &str,
        check: ProjectCheck,
        stop: Arc<AtomicBool>,
        room: Taken,
    ) -> Reply<Outcome> {
        // Beside the owner's stop, which means something else.
        let ends = Arc::new(AtomicBool::new(false));
        let stops = [stop.clone(), ends.clone()];
        let running = self.run_check_in(project, commit, check, stops, room);
        tokio::pin!(running);
        let mut was_crowded = false;
        let ended = loop {
            tokio::select! {
                ended = &mut running => break ended,
                () = sleep(fault::limit("look at a check", LOOK)) => {
                    was_crowded |= self.is_crowded();
                    if was_crowded || stop.load(Ordering::SeqCst) {
                        ends.store(true, Ordering::SeqCst);
                    }
                }
            }
        };
        Ok(match ended {
            Ok((Outcome::Stopped(printed), _)) if was_crowded => Outcome::NoRoom(printed),
            // It ended by itself between two looks, or had not even begun.
            Ok((Outcome::Ended(CheckState::Fail | CheckState::Unknown, said), true)) => {
                Outcome::NoRoom(said)
            }
            Ok((outcome, _)) => outcome,
            Err(_) if was_crowded || self.is_crowded() => Outcome::NoRoom(String::new()),
            Err(refusal) => return Err(refusal),
        })
    }

    /// Also says whether the disk was full as it ended, before its folders went. The first of `stops`
    /// only keeps it from beginning, the second one also ends it.
    async fn run_check_in(
        &self,
        project: &str,
        commit: &str,
        check: ProjectCheck,
        stops: [Arc<AtomicBool>; 2],
        room: Taken,
    ) -> Reply<(Outcome, bool)> {
        let copy = self.copy_of(project).await?;
        let at = Commit::parse(commit)?;
        let checks = self.places.checks();
        let project = project.to_owned();
        let program = self.options.program.clone();
        let extension = self.options.run_checks.clone();
        let (private, orchard) = (self.places.private(), self.clone());
        let (prepared, whole, checked) = (self.places.prepared(&project), copy.clone(), at.clone());
        let request = Request {
            revision: commit.into(),
            items: vec![Item {
                name: check.name,
                input: serde_json::json!({ "command": check.command }),
            }],
        };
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
                let network = match loopback {
                    true => Network::Loopback,
                    false => Network::Closed,
                };
                let laid_out = orchard.room_for(&project, &copy, &at, &attempt, sandbox, network);
                drop(room);
                let mut room = laid_out?;
                room.readable.push(extension.folder().canonicalize()?);
                fault::point("check begins");
                if stops.iter().any(|stop| stop.load(Ordering::SeqCst)) {
                    return Ok(None);
                }
                in_room(&room, &attempt, program, &extension, &request, &stops[1]).map(Some)
            };
            let ran = run();
            let is_full = orchard.is_crowded();
            let gone = end(attempt)?;
            Ok::<_, orchard_runner::Error>((ran, is_full, gone, notice))
        });
        let (ran, is_full, gone, notice) = ran.await??;
        let (ran, printed) = match ran {
            Err(_) if is_full => return Ok((Outcome::NoRoom(String::new()), true)),
            Ok(None) if self.is_closing() => return Ok((Outcome::LeftOver, is_full)),
            Ok(None) => return Ok((Outcome::Stopped(String::new()), is_full)),
            Ok(Some(ran)) => ran,
            Err(error) => return Err(error.into()),
        };
        let opens = loopback && CheckRoom::LOOPBACK_OPENS;
        let told = |state, said: String| {
            let shut =
                loopback && !opens && matches!(state, CheckState::Fail | CheckState::Unknown);
            let more = [shut.then_some(LOOPBACK_IS_SHUT), notice];
            let more = more.into_iter().flatten();
            more.fold(said, |said, more| format!("{said}\n\n{more}"))
        };
        if !gone && !self.is_closing() {
            let log = match &ran {
                Ok(seen) => &seen.log,
                Err(problem) => &problem.log,
            };
            let reach = match opens {
                true => HAS_LOOPBACK,
                false => NO_NETWORK,
            };
            let said = format!("{NOBODY_KNOWS} {reach}\n{log}");
            let state = CheckState::Unknown;
            // That something may still run is more important than the disk.
            return Ok((Outcome::Ended(state, told(state, said)), false));
        }
        let outcome = match ran {
            Ok(seen) => outcome(&seen),
            Err(problem) if problem.why == Why::Stopped && self.is_closing() => Outcome::LeftOver,
            Err(problem) if problem.why == Why::Stopped => Outcome::Stopped(printed),
            Err(problem) => {
                let printed = match problem.why {
                    Why::TimeLimit(_) => &*printed,
                    _ => "",
                };
                let said = ended_early(&problem.why.to_string(), &problem.log, printed);
                Outcome::Ended(CheckState::Unknown, said)
            }
        };
        let outcome = match outcome {
            Outcome::Ended(CheckState::Fail, said) => {
                let look = move || changed_since(&prepared, &whole, &checked);
                // It is only a hint, so the check has failed also without it.
                let hint = runner(look).await.ok().flatten();
                let said = hint.map_or(said.clone(), |hint| format!("{said}\n\n{hint}"));
                Outcome::Ended(CheckState::Fail, told(CheckState::Fail, said))
            }
            Outcome::Ended(state, said) => Outcome::Ended(state, told(state, said)),
            left => left,
        };
        Ok((outcome, is_full))
    }

    /// Copies the commit into the folders of this try, with the downloads that the owner prepared,
    /// and makes the room around them. Blocks.
    pub(super) fn room_for(
        &self,
        project: &str,
        copy: &Project,
        commit: &Commit,
        attempt: &Attempt,
        sandbox: Sandbox,
        network: Network,
    ) -> orchard_runner::Result<CheckRoom> {
        copy.copy(commit, &attempt.copy())?;
        let mut tools = self
            .programs
            .of(&self.options.path, &self.places, &attempt.copy());
        // Everything that gets these runs inside the sandbox. mise trusts every folder there as
        // long as `CI` is set, so they only matter to a check that takes that away.
        let trust = mise_trust(&attempt.copy(), &attempt.scratch());
        tools.env.extend(trust);
        let room = CheckRoom {
            copy: attempt.copy(),
            scratch: attempt.scratch(),
            output: attempt.output(),
            sandbox,
            readable: tools.readable,
            files: tools.files,
            network,
            path: tools.path,
            env: tools.env,
        };
        let prepared = self.places.prepared(project);
        let _held = self.use_downloads();
        if prepared.is_dir() {
            used(&prepared);
            room.use_prepared(&prepared)?;
        }
        Ok(room)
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
pub(super) fn ended_early(why: &str, log: &str, printed: &str) -> String {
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
            fault::point("check printed");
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
    fn work_that_panics_leaves_its_project_to_the_next_one() {
        let each = OneEach::default();
        let turn = each.begins("a").expect("nobody has it");
        assert!(each.begins("a").is_none() && each.begins("b").is_some());
        let work = std::thread::spawn(move || {
            let _turn = turn;
            panic!("on purpose");
        });
        assert!(work.join().is_err());

        let mut turn = each.begins("a").expect("the one that panicked is gone");
        assert!(each.begins("a").is_none());
        assert!(turn.goes_on(false), "it was asked for again");
        assert!(!turn.goes_on(false));
        let next = each
            .begins("a")
            .expect("the last one looked for the last time");
        drop(turn);
        assert!(each.begins("a").is_none(), "that ended only its own turn");
        drop(next);
    }

    #[test]
    fn a_check_that_the_owner_stopped_is_never_a_pass() {
        let ended = |state| Outcome::Ended(state, "ok".into());
        for state in [CheckState::Pass, CheckState::Fail, CheckState::Skipped] {
            let (told, output) = ended(state).told(true, REPLACED).unwrap();
            assert_eq!(told, CheckState::Cancelled);
            assert!(output.starts_with(BY_OWNER) && output.ends_with("ok"));
            assert_eq!(ended(state).told(false, REPLACED).unwrap().0, state);
        }
        // That something may still run is more important than who ended it.
        let unknown = ended(CheckState::Unknown).told(true, REPLACED).unwrap();
        assert_eq!(unknown, (CheckState::Unknown, "ok".into()));
        // The next start would run it again, although the owner stopped it.
        let closing = Outcome::LeftOver.told(true, REPLACED).unwrap();
        assert_eq!(closing, (CheckState::Cancelled, BY_OWNER.into()));
        assert_eq!(Outcome::LeftOver.told(false, REPLACED), None);
        let replaced = Outcome::Stopped(String::new()).told(false, REPLACED);
        assert_eq!(replaced.unwrap().1, REPLACED);
    }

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
