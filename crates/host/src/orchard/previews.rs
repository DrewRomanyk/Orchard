//! "Try it": starts the project's own program from exactly the commit of a result, and gives the
//! owner a link to its page. It runs like a check, but on one port of this computer. Nothing of it
//! is stored, and it is no evidence. See `docs/decisions/015-try-it.md`.

use std::{
    ops::RangeInclusive,
    process::ExitStatus,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
    thread,
    time::{Duration, Instant},
};

use orchard_core::phase::Status;
use orchard_runner::{
    Attempt, Commit, GuardCommand, Listening, Network, Project, Sandbox, Served, free_port,
};
use tokio::runtime::Handle;

use super::{
    Orchard, Reply, blocking, checks, lock, nothing_here,
    owner::{outdated, sent_before},
    show,
};
use crate::{
    secret::{Deadline, random},
    types::{Preview, PreviewState, Problem, Refusal, StartPreview},
};

/// Only for this. No Orchard starts on one of them, so nothing that such a page leaves in the
/// browser for its port ever meets an Orchard.
pub const PREVIEW_PORTS: RangeInclusive<u16> = 21800..=21899;

/// How often to look who listens: until it answers, and then.
const SOON: Duration = Duration::from_millis(500);
const LOOK: Duration = Duration::from_secs(2);
const TICK: Duration = Duration::from_millis(50);

/// How long it may take until it answers, and how long it runs at most.
const PATIENCE: Duration = Duration::from_secs(2 * 60);
const LONGEST: Duration = Duration::from_secs(60 * 60);

const BY_OWNER: &str = "You stopped it.";
const TOO_LONG: &str = "It ran for an hour.";
const DECIDED: &str = "This result is decided, or there is a newer one.";
const NO_ANSWER: &str = "Nothing answered within two minutes. The program has to listen on the \
    port that PORT names. It reaches no other one.";
const STRANGER: &str = "Orchard could not be sure that the page is from this result: something \
    else listens on its port. That is another program, or a server that its command put into the \
    background. The command has to stay in the foreground.";
const FOR_EVERYONE: &str = "The program listens on all addresses, so other computers in your \
    network could open it. It has to listen at 127.0.0.1 only.";
const SILENT: &str = "The program does not listen any more.";
const NOBODY_KNOWS: &str = "Something it started may still be running, and Orchard could not find \
    out. It cannot reach your work or your files. Restart your computer to end it.";

/// There is one at most. The last one stays here until the next.
#[derive(Default)]
pub struct Previews(Mutex<Option<One>>);

struct One {
    preview: Preview,
    stop: Arc<AtomicBool>,
}

/// What to start, as it was on screen.
struct Wanted {
    id: String,
    project: String,
    phase: String,
    result: String,
    commit: Commit,
    command: Vec<String>,
    opens: String,
    stop: Arc<AtomicBool>,
}

/// What one look says about the link.
#[derive(Debug, PartialEq, Eq)]
enum Look {
    Open,
    NotYet,
    /// Nobody can say now. So there is no link, and the next look decides.
    Unsure(String),
    Over(String),
}

impl Orchard {
    pub(super) fn all_previews(&self) -> Vec<Preview> {
        let one = lock(&self.previews.0);
        one.iter().map(|one| one.preview.clone()).collect()
    }

    /// Returns at once. A repeat of the tap starts nothing.
    pub(super) async fn begin_preview(&self, phase: &str, start: StartPreview) -> Reply<()> {
        // Nobody decides the result or changes the command between the look and the start.
        let _turn = self.owner_turn.lock().await;
        let id = start.request_id.as_str().to_owned();
        let shown = lock(&self.previews.0)
            .as_ref()
            .map(|one| one.preview.clone());
        if let Some(one) = shown.as_ref().filter(|one| one.id == id) {
            let sent = (phase, &start.result_id, &start.commit, &start.how_to_try);
            let known = (&*one.phase_id, &one.result_id, &one.commit, &one.how_to_try);
            return (sent == known).then_some(()).ok_or_else(sent_before);
        }
        if let Some(one) = shown.as_ref().filter(|one| goes_on(one)) {
            let why = format!(
                "A result of \"{}\" in {} is open already. Stop that one first.",
                one.title, one.project
            );
            return Err(Refusal::new(Problem::Blocked, why));
        }
        if shown.map(|one| one.id) != start.newest {
            return Err(outdated("Another result was tried since."));
        }
        if cfg!(target_os = "linux") {
            let why = "Trying a result works only on a Mac so far.";
            return Err(Refusal::new(Problem::Blocked, why));
        }
        let (view, position) = self.phase_in_task(phase).await?;
        let in_task = &view.summary.phases[position];
        let result = in_task.result.as_ref().filter(|_| waits(in_task.status));
        let same = |of: &orchard_store::ResultView| {
            of.id == start.result_id && of.commit == start.commit && of.decision.is_none()
        };
        if !result.is_some_and(same) {
            return Err(outdated("This result does not wait for you any more."));
        }
        let project = self.project_view(&view.summary.project).await?;
        let how = show::stored_how_to_try(start.how_to_try.clone());
        if project.how_to_try.as_ref() != Some(&how) {
            return Err(outdated("The project has another command for this now."));
        }
        let wanted = Wanted {
            id: id.clone(),
            project: project.id.clone(),
            phase: phase.into(),
            result: start.result_id.clone(),
            commit: Commit::parse(&start.commit)?,
            command: how.command,
            opens: how.opens,
            stop: Arc::default(),
        };
        let preview = Preview {
            id,
            project_id: project.id,
            project: project.name,
            task_id: view.summary.id.clone(),
            title: view.summary.title.clone(),
            phase_id: phase.into(),
            result_id: start.result_id,
            commit: start.commit,
            how_to_try: start.how_to_try,
            state: PreviewState::Starting,
            address: None,
            why: None,
            output: None,
        };
        let stop = wanted.stop.clone();
        *lock(&self.previews.0) = Some(One { preview, stop });
        self.tell_project(&wanted.project);
        self.spawn(|orchard| orchard.run_preview(wanted));
        Ok(())
    }

    /// The owner stops the one on screen. One that has ended is what they wanted.
    pub(super) fn end_preview(&self, id: &str) -> Reply<()> {
        let one = lock(&self.previews.0);
        let one = one.as_ref().filter(|one| one.preview.id == id);
        let one = one.ok_or_else(|| nothing_here("page to stop"))?;
        one.stop.store(true, Ordering::SeqCst);
        Ok(())
    }

    async fn run_preview(self, wanted: Wanted) {
        let (id, project) = (wanted.id.clone(), wanted.project.clone());
        let ended = match self.copy_of(&project).await {
            Ok(copy) => {
                let (orchard, here) = (self.clone(), Handle::current());
                let ran = blocking(move || orchard.hold_preview(&wanted, &copy, &here));
                ran.await.and_then(|ran| Ok(ran?))
            }
            Err(refusal) => Err(refusal),
        };
        let (why, output) = ended.unwrap_or_else(|refusal| (refusal.message, String::new()));
        self.set_preview(&id, &project, |preview| {
            preview.state = PreviewState::Ended;
            preview.address = None;
            preview.why = Some(why);
            preview.output = Some(output).filter(|output| !output.trim().is_empty());
        });
    }

    /// Blocks until nothing of it is left. Says why it ended and the last that it printed.
    fn hold_preview(
        &self,
        wanted: &Wanted,
        copy: &Project,
        here: &Handle,
    ) -> orchard_runner::Result<(String, String)> {
        // Before anything is made for one that cannot run.
        let sandbox = Sandbox::try_out(&self.places.private())?;
        let Some(port) = free_port(PREVIEW_PORTS)? else {
            let why = "Every port that Orchard may use for this is taken.";
            return Ok((why.into(), String::new()));
        };
        let attempt = Attempt::make(&self.places.checks())?;
        let run = || {
            let network = Network::Port(port);
            let (project, commit) = (&wanted.project, &wanted.commit);
            let mut room = self.room_for(project, copy, commit, &attempt, sandbox, network)?;
            let own = [
                ("PORT", port.to_string()),
                // The page shows plain text.
                ("NO_COLOR", "1".into()),
            ];
            room.env.extend(own.map(|(key, value)| (key.into(), value)));
            let leash = GuardCommand {
                program: self.options.program.clone(),
                args: vec!["leash".into()],
            };
            // It finds the program on the room's own path.
            let env = std::path::Path::new("/usr/bin/env");
            let held = room.leashed(&attempt, &leash, env, &wanted.command)?;
            let mut program = Served::start(&held)?;
            let why = self.watch_preview(wanted, &attempt, &mut program, port, here);
            self.set_preview(&wanted.id, &wanted.project, |preview| {
                preview.state = PreviewState::Stopping;
                preview.address = None;
            });
            program.stop();
            Ok::<_, orchard_runner::Error>((why, program.printed()))
        };
        let ran = run();
        let gone = checks::end(attempt)?;
        let (why, printed) = ran?;
        Ok(match gone {
            true => (why, printed),
            false => (format!("{why} {NOBODY_KNOWS}"), printed),
        })
    }

    /// Shows the link as long as only this program answers there. Returns why it has to end.
    fn watch_preview(
        &self,
        wanted: &Wanted,
        attempt: &Attempt,
        program: &mut Served,
        port: u16,
        here: &Handle,
    ) -> String {
        // No earlier page has this name, so none left anything for it in the browser.
        let name = random::<8>();
        let link = format!("http://try-{name}.localhost:{port}{}", wanted.opens);
        let (end, patience) = (Deadline::after(LONGEST), Deadline::after(PATIENCE));
        let (mut was_open, mut is_open, mut unsure) = (false, false, false);
        loop {
            if !self.goes_on_for(if is_open { LOOK } else { SOON }, &wanted.stop) {
                return BY_OWNER.into();
            }
            if end.passed() {
                return TOO_LONG.into();
            }
            let look = match here.block_on(self.still_waits(wanted)) {
                Ok(true) => match program.ended() {
                    Ok(Some(status)) => Look::Over(ended_by_itself(status)),
                    Ok(None) => judge(attempt.who_listens(port), was_open),
                    Err(error) => Look::Unsure(error.to_string()),
                },
                Ok(false) => Look::Over(DECIDED.into()),
                Err(refusal) => Look::Unsure(refusal.message),
            };
            let opens = look == Look::Open;
            match look {
                Look::Over(why) => return why,
                Look::Unsure(why) if unsure => return why,
                Look::NotYet if patience.passed() => return NO_ANSWER.into(),
                Look::Unsure(_) => unsure = true,
                Look::Open | Look::NotYet => unsure = false,
            }
            if opens != is_open {
                (was_open, is_open) = (true, opens);
                self.set_preview(&wanted.id, &wanted.project, |preview| {
                    preview.state = match opens {
                        true => PreviewState::Open,
                        false => PreviewState::Starting,
                    };
                    preview.address = opens.then(|| link.clone());
                });
            }
        }
    }

    /// False as soon as the owner or Orchard wants it to end.
    fn goes_on_for(&self, time: Duration, stop: &AtomicBool) -> bool {
        let until = Instant::now() + time;
        while Instant::now() < until {
            if stop.load(Ordering::SeqCst) || self.is_closing() {
                return false;
            }
            thread::sleep(TICK);
        }
        true
    }

    async fn still_waits(&self, wanted: &Wanted) -> Reply<bool> {
        let (view, position) = self.phase_in_task(&wanted.phase).await?;
        let phase = &view.summary.phases[position];
        let result = phase.result.as_ref().filter(|_| waits(phase.status));
        Ok(result.is_some_and(|of| of.id == wanted.result && of.decision.is_none()))
    }

    fn set_preview(&self, id: &str, project: &str, set: impl FnOnce(&mut Preview)) {
        let mut one = lock(&self.previews.0);
        if let Some(one) = one.as_mut().filter(|one| one.preview.id == id) {
            set(&mut one.preview);
        }
        drop(one);
        self.tell_project(project);
    }
}

fn goes_on(preview: &Preview) -> bool {
    preview.state != PreviewState::Ended
}

/// A question can come with a result, and the page may help to answer it.
fn waits(status: Status) -> bool {
    matches!(status, Status::Result | Status::Asks)
}

fn judge(who: orchard_runner::Result<Listening>, was_open: bool) -> Look {
    match who {
        Ok(Listening::Ours) => Look::Open,
        Ok(Listening::Nobody) if was_open => Look::Unsure(SILENT.into()),
        Ok(Listening::Nobody) => Look::NotYet,
        Ok(Listening::Stranger) => Look::Over(STRANGER.into()),
        Ok(Listening::OursForEveryone) => Look::Over(FOR_EVERYONE.into()),
        Err(error) => Look::Unsure(format!(
            "Orchard could not find out whose program answers. {error}."
        )),
    }
}

fn ended_by_itself(status: ExitStatus) -> String {
    match status.code() {
        Some(code) => format!("The program ended by itself with exit code {code}."),
        None => "The program was ended from outside.".into(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_look_that_finds_nobody_else_gives_a_link() {
        assert_eq!(judge(Ok(Listening::Ours), false), Look::Open);
        assert_eq!(judge(Ok(Listening::Nobody), false), Look::NotYet);
        assert!(matches!(
            judge(Ok(Listening::Nobody), true),
            Look::Unsure(_)
        ));
        let failed = || Err(orchard_runner::Error::Failed("No list".into()));
        for was_open in [false, true] {
            assert!(matches!(judge(failed(), was_open), Look::Unsure(_)));
            for who in [Listening::Stranger, Listening::OursForEveryone] {
                assert!(matches!(judge(Ok(who), was_open), Look::Over(_)));
            }
        }
    }
}
