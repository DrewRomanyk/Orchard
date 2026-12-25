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
    time::{Duration, Instant, SystemTime},
};

use orchard_runner::{
    Attempt, Commit, GuardCommand, Listening, Network, Project, Sandbox, Served, free_port,
};
use tokio::runtime::Handle;

use super::{
    Orchard, Reply, SPACE, blocking, checks, fault, lock, nothing_here,
    owner::{outdated, sent_before},
    show,
};
use crate::{
    secret::random,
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
    /// Nobody listens.
    Silent,
    /// Nobody can say now.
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
        if view.review.is_some() {
            let why = "This is a review of what somebody else wrote. Orchard does not start their \
                       program.";
            return Err(Refusal::new(Problem::Blocked, why));
        }
        let in_task = &view.summary.phases[position];
        let result = in_task.result.as_ref();
        let shown = result.is_some_and(|result| result.id == start.result_id);
        let (id_shown, commit) = (&start.result_id, &start.commit);
        if !shown || !(self.store.waits_for_owner(SPACE, id_shown, commit)).await? {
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
        let mut held = lock(&self.previews.0);
        let one = held.as_mut().filter(|one| one.preview.id == id);
        let one = one.ok_or_else(|| nothing_here("page to stop"))?;
        one.stop.store(true, Ordering::SeqCst);
        if goes_on(&one.preview) {
            one.preview.state = PreviewState::Stopping;
            one.preview.address = None;
        }
        let project = one.preview.project_id.clone();
        drop(held);
        // Another page still shows the link, and the program can take long to end.
        self.tell_project(&project);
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
        self.set_preview(&id, &project, |preview, _| {
            preview.state = PreviewState::Ended;
            preview.address = None;
            preview.why = Some(why);
            preview.output = if_any(output);
        });
    }

    /// Blocks until nothing of it is left. Says why it ended and the last that it printed.
    fn hold_preview(
        &self,
        wanted: &Wanted,
        copy: &Project,
        here: &Handle,
    ) -> orchard_runner::Result<(String, String)> {
        // Before anything is made for one that cannot run, or that nobody wants any more.
        if let Err(why) = self.still_wanted(wanted, here) {
            return Ok((why, String::new()));
        }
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
            fault::point("preview prepared");
            if let Err(why) = self.still_wanted(wanted, here) {
                return Ok((why, String::new()));
            }
            let mut program = Served::start(&held)?;
            fault::point("preview started");
            let why = self.watch_preview(wanted, &attempt, &mut program, port, here);
            self.set_preview(&wanted.id, &wanted.project, |preview, _| {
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
        let began = Began::now();
        let mut course = Course::default();
        let mut sent = None;
        loop {
            self.pause(if course.is_open { LOOK } else { SOON }, &wanted.stop);
            // The look can take many seconds, and the program goes on meanwhile.
            if self.is_called_off(&wanted.stop) {
                return BY_OWNER.into();
            }
            let mut look = match program.ended() {
                Ok(Some(status)) => Look::Over(ended_by_itself(status)),
                Ok(None) => judge(attempt.who_listens(port)),
                Err(error) => Look::Unsure(error.to_string()),
            };
            if look == Look::Open {
                fault::point("preview answers");
            }
            // The owner decides nothing between this look and the link.
            let turn = (look == Look::Open).then(|| here.block_on(self.owner_turn.lock()));
            look = here.block_on(self.not_wanted(wanted)).unwrap_or(look);
            let next = course.after(look, began.ago());
            let turns = matches!(next, Next::Show | Next::Hide);
            let opens = next == Next::Show;
            // The owner has no terminal of this program. Every page reads again only if there is news.
            let printed = if_any(program.printed());
            if turns || printed != sent {
                sent.clone_from(&printed);
                self.set_preview(&wanted.id, &wanted.project, |preview, stopped| {
                    preview.output = printed;
                    if turns && !stopped {
                        preview.address = opens.then(|| link.clone());
                        preview.state = match opens {
                            true => PreviewState::Open,
                            false => PreviewState::Starting,
                        };
                    }
                });
            }
            drop(turn);
            if let Next::End(why) = next {
                return why;
            }
        }
    }

    /// The owner stopped it, or Orchard closes. Then nobody reads why it ended.
    fn is_called_off(&self, stop: &AtomicBool) -> bool {
        stop.load(Ordering::SeqCst) || self.is_closing()
    }

    /// Ends early if it is called off.
    fn pause(&self, time: Duration, stop: &AtomicBool) {
        let until = Instant::now() + time;
        while Instant::now() < until && !self.is_called_off(stop) {
            thread::sleep(TICK);
        }
    }

    /// Why it must not go on, whatever its program does.
    async fn not_wanted(&self, wanted: &Wanted) -> Option<Look> {
        if self.is_called_off(&wanted.stop) {
            return Some(Look::Over(BY_OWNER.into()));
        }
        let waits = (self.store).waits_for_owner(SPACE, &wanted.result, wanted.commit.as_str());
        match waits.await {
            Ok(true) => None,
            Ok(false) => Some(Look::Over(DECIDED.into())),
            Err(error) => Some(Look::Unsure(Refusal::from(error).message)),
        }
    }

    /// For something that is made or started only if it is still wanted.
    fn still_wanted(&self, wanted: &Wanted, here: &Handle) -> Result<(), String> {
        match here.block_on(self.not_wanted(wanted)) {
            Some(Look::Over(why) | Look::Unsure(why)) => Err(why),
            _ => Ok(()),
        }
    }

    /// `set` also hears whether the owner stopped it. Stopping waits for the same lock.
    fn set_preview(&self, id: &str, project: &str, set: impl FnOnce(&mut Preview, bool)) {
        let mut one = lock(&self.previews.0);
        if let Some(one) = one.as_mut().filter(|one| one.preview.id == id) {
            set(&mut one.preview, one.stop.load(Ordering::SeqCst));
        }
        drop(one);
        self.tell_project(project);
    }
}

fn if_any(output: String) -> Option<String> {
    Some(output).filter(|output| !output.trim().is_empty())
}

fn goes_on(preview: &Preview) -> bool {
    preview.state != PreviewState::Ended
}

fn judge(who: orchard_runner::Result<Listening>) -> Look {
    match who {
        Ok(Listening::Ours) => Look::Open,
        Ok(Listening::Nobody) => Look::Silent,
        Ok(Listening::Stranger) => Look::Over(STRANGER.into()),
        Ok(Listening::OursForEveryone) => Look::Over(FOR_EVERYONE.into()),
        Err(error) => Look::Unsure(format!(
            "Orchard could not find out whose program answers. {error}."
        )),
    }
}

/// What the earlier looks said.
#[derive(Default)]
struct Course {
    is_open: bool,
    was_open: bool,
    /// The last look gave no answer.
    unsure: bool,
}

#[derive(Debug, PartialEq, Eq)]
enum Next {
    Show,
    Hide,
    Stay,
    End(String),
}

impl Course {
    /// `ago` is how long it runs.
    fn after(&mut self, look: Look, ago: Duration) -> Next {
        let silent = || Look::Unsure(SILENT.into());
        let look = match look {
            Look::Silent if self.was_open => silent(),
            look => look,
        };
        let opens = look == Look::Open;
        match look {
            Look::Over(why) => return Next::End(why),
            _ if ago >= LONGEST => return Next::End(TOO_LONG.into()),
            Look::Unsure(why) if self.unsure => return Next::End(why),
            Look::Silent if ago >= PATIENCE => return Next::End(NO_ANSWER.into()),
            Look::Unsure(_) => self.unsure = true,
            Look::Open | Look::Silent => self.unsure = false,
        }
        if opens == self.is_open {
            return Next::Stay;
        }
        (self.is_open, self.was_open) = (opens, true);
        if opens { Next::Show } else { Next::Hide }
    }
}

/// The steady clock stops while a Mac sleeps, and the other one can be set back.
struct Began(Instant, SystemTime);

impl Began {
    fn now() -> Self {
        Self(Instant::now(), SystemTime::now())
    }

    fn ago(&self) -> Duration {
        self.0.elapsed().max(self.1.elapsed().unwrap_or_default())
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

    const SECOND: Duration = Duration::from_secs(1);

    fn end(why: &str) -> Next {
        Next::End(why.into())
    }

    fn unsure(why: &str) -> Look {
        Look::Unsure(why.into())
    }

    fn open() -> Course {
        let mut course = Course::default();
        assert_eq!(course.after(Look::Open, SECOND), Next::Show);
        assert_eq!(course.after(Look::Open, SECOND), Next::Stay);
        course
    }

    #[test]
    fn only_a_look_that_finds_nobody_else_is_open() {
        assert_eq!(judge(Ok(Listening::Ours)), Look::Open);
        assert_eq!(judge(Ok(Listening::Nobody)), Look::Silent);
        let failed = Err(orchard_runner::Error::Failed("No list".into()));
        assert!(matches!(judge(failed), Look::Unsure(_)));
        for who in [Listening::Stranger, Listening::OursForEveryone] {
            assert!(matches!(judge(Ok(who)), Look::Over(_)));
        }
    }

    #[test]
    fn one_failed_look_takes_the_link_away_and_a_second_one_ends_it() {
        let mut course = open();
        assert_eq!(course.after(unsure("a"), SECOND), Next::Hide);
        assert_eq!(course.after(Look::Open, SECOND), Next::Show);
        assert_eq!(course.after(unsure("b"), SECOND), Next::Hide);
        assert_eq!(course.after(unsure("c"), SECOND), end("c"));
        // A server that was there and is gone is the same.
        let mut course = open();
        assert_eq!(course.after(Look::Silent, SECOND), Next::Hide);
        assert_eq!(course.after(Look::Silent, SECOND), end(SILENT));
        assert_eq!(open().after(Look::Over("d".into()), SECOND), end("d"));
    }

    #[test]
    fn a_program_has_two_minutes_to_answer() {
        let mut course = Course::default();
        let almost = PATIENCE - SECOND;
        assert_eq!(course.after(Look::Silent, almost), Next::Stay);
        assert_eq!(course.after(unsure("a"), almost), Next::Stay);
        assert_eq!(course.after(Look::Silent, PATIENCE), end(NO_ANSWER));
        assert_eq!(open().after(Look::Open, PATIENCE), Next::Stay);
        assert_eq!(PATIENCE.as_secs(), 120);
    }

    #[test]
    fn nothing_runs_longer_than_an_hour() {
        let mut course = open();
        assert_eq!(course.after(Look::Open, LONGEST - SECOND), Next::Stay);
        assert_eq!(course.after(Look::Open, LONGEST), end(TOO_LONG));
        assert_eq!(LONGEST.as_secs(), 60 * 60);
        // As after a night in which the computer slept.
        let yesterday = SystemTime::now() - LONGEST;
        assert!(Began(Instant::now(), yesterday).ago() >= LONGEST);
    }
}
