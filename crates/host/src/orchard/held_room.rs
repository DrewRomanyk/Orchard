//! The closed room of one run, from its start until nothing of it is left. What belongs in one is
//! in [`super::rooms`]. The place of a run is free only once its room has ended, whatever the plugin
//! says about the rest.

use std::{path::PathBuf, sync::Arc};

use orchard_runner::{
    AgentRoom, Assignment, Ending, Event, GuardCommand, LineKind, Needs, Run, RunFolder, Tools,
    end_room,
};
use orchard_store::{LogKind, NewLine, PluginAccount, Worker};
use tokio::sync::{mpsc, watch};

use super::{
    Orchard, Reply, blocking, places, rooms, runner,
    runs::{GRACE, new_line},
    sentence,
};
use crate::{
    AboutSessions,
    types::{Problem, Refusal},
};

/// A room that this Host started. Dropping it ends it, but nobody waits for that.
pub struct HeldRoom {
    run: Arc<Run>,
    /// How its program ended, once all that it said is in the log.
    over: watch::Receiver<Option<String>>,
}

impl HeldRoom {
    pub(super) fn over(&self) -> watch::Receiver<Option<String>> {
        self.over.clone()
    }

    /// Begins to end it. [`Orchard::end_room_of`] says when that is done.
    pub(super) fn end(&self) {
        let run = self.run.clone();
        tokio::task::spawn_blocking(move || run.stop(GRACE));
    }
}

/// What a run may see of its own in there, beside what the owner confirmed.
pub(super) struct Own<'a> {
    pub assignment: &'a Assignment,
    /// What the plugin prepared.
    pub home: PathBuf,
    pub token: &'a str,
    pub readable: Vec<PathBuf>,
}

impl Orchard {
    /// The room as the owner confirmed it, if the plugin still asks for the same one and nothing in
    /// it is somewhere else since.
    pub(super) async fn room_to_start(
        &self,
        known: &PluginAccount,
        account: &orchard_runner::contract::Account,
    ) -> Reply<(AgentRoom, rooms::Facts)> {
        let blocked = |why: String| Refusal::new(Problem::Blocked, why);
        let confirmed = super::attached::confirmed_room(known);
        let confirmed =
            confirmed.ok_or_else(|| blocked("You did not confirm its closed room.".into()))?;
        let now = self.find_room(&known.plugin, account, &confirmed).await;
        let now = now.ok_or_else(super::plugins::closed)?;
        let (room, now) = now.map_err(blocked)?;
        let changed = now.changed(&confirmed);
        if !changed.is_empty() {
            // The page shows the new one.
            self.ask_plugin_again(&known.plugin);
            return Err(blocked(format!(
                "Its closed room is not the one that you confirmed. This has changed: {}. Look at \
                 it on the Agents and plans page.",
                changed.join(", ")
            )));
        }
        // Never the newer answer, also if the two mean the same.
        Ok((room, confirmed))
    }

    /// Whatever comes of it, [`Orchard::end_room_of`] says afterwards whether something is left.
    pub(super) async fn start_room(
        &self,
        plugin: &str,
        (room, facts): (AgentRoom, rooms::Facts),
        worker: &Worker,
        own: Own<'_>,
    ) -> Reply<HeldRoom> {
        let missing = |why: &str| Refusal::new(Problem::Failed, why);
        let confirmed = facts.plan().zip(facts.routes());
        let confirmed = confirmed.ok_or_else(|| missing("Orchard cannot read what you confirmed."));
        let (plan, routes) = confirmed?;
        let outside = self.outside.get();
        let outside = outside.ok_or_else(|| missing("Orchard is still starting."))?;
        let (orchard, its) = (self.clone(), worker.clone());
        let tell = move |about| {
            let its = its.clone();
            let line = match about {
                AboutSessions::Another => (
                    LogKind::Problem,
                    "A second session in its closed room called one of Orchard's tools. They \
                     belong to the first one, so Orchard refused it.",
                ),
                AboutSessions::CannotTell => (
                    LogKind::Orchard,
                    "This tool does not say which session calls, so Orchard cannot tell a second \
                     one apart.",
                ),
            };
            orchard.spawn(|orchard| async move { orchard.write_down(&its, &[line]).await });
        };
        let tools = Tools {
            port: outside.port,
            take: outside.room_tools.of_one_session(own.token, tell),
        };
        let command = |name: &str| GuardCommand {
            program: self.options.program.clone(),
            args: vec![name.into()],
        };
        let (guard, helper) = (command("guard"), command("room"));
        let closed = self.closed_to(plugin);
        let proxy = self.options.room_proxy.clone();
        let (home, readable) = (own.home, own.readable);
        let (folder, scratch, run) = (
            own.assignment.folder.clone(),
            own.assignment.scratch.clone(),
            own.assignment.run.clone(),
        );
        let start = move || {
            let closed: Vec<_> = closed.iter().map(|path| &**path).collect();
            let needs = Needs {
                plan: &plan,
                confirmed: &plan,
                closed: &closed,
                run: &run,
                folder: &folder,
                scratch: &scratch,
                home: &home,
                readable: &readable,
                routes: &routes,
                proxy: proxy.as_deref(),
                tools,
            };
            room.start(&needs, &guard, &helper)
        };
        let started = runner(start).await.map_err(|refusal| {
            let why = refusal.message;
            let why = why.strip_prefix("Not into a room: ").unwrap_or(&why);
            no_room(refusal.error, why)
        });
        let (run, events) = started?;
        Ok(HeldRoom {
            run: Arc::new(run),
            over: self.hear_room(worker, events),
        })
    }

    /// Its program is no agent, and many write all they say to their error output. So nothing of it is
    /// a problem by itself. It is for whoever looks for a fault.
    fn hear_room(
        &self,
        worker: &Worker,
        events: std::sync::mpsc::Receiver<Event>,
    ) -> watch::Receiver<Option<String>> {
        let (send, mut heard) = mpsc::unbounded_channel();
        // The runner's channel blocks, so a thread of its own passes the events on.
        std::thread::spawn(move || events.into_iter().try_for_each(|event| send.send(event)));
        let (tell, over) = watch::channel(None);
        let worker = worker.clone();
        self.spawn(|orchard| async move {
            let mut batch = Vec::new();
            let mut how = None;
            while how.is_none() && heard.recv_many(&mut batch, 200).await > 0 {
                let mut lines = Vec::new();
                for event in batch.drain(..) {
                    match event {
                        // The rest is Orchard's own, about the way out. That includes the one
                        // problem that everybody has to see: it sent out more than the log holds.
                        Event::Line(line) if line.kind == LineKind::Problem && !line.always => {
                            lines.push(NewLine {
                                kind: LogKind::Room,
                                ..new_line(line)
                            });
                        }
                        Event::Line(line) => lines.push(new_line(line)),
                        Event::Ended(ended) => how = Some(in_words(ended.ending)),
                        Event::Sign
                        | Event::Answered(_)
                        | Event::Conversation(_)
                        | Event::AsksFor(_)
                        | Event::Heard(_)
                        | Event::Steered(_)
                        | Event::Shortened => {}
                    }
                }
                orchard.write_steps(&worker, lines).await;
            }
            let how = how.unwrap_or_else(|| "Orchard lost sight of it.".into());
            tell.send_replace(Some(how));
        });
        over
    }

    /// Tries until nothing of a run's room is left, whoever started it. If it never came to one, none
    /// can start from here on. Nobody can accept that this stays open: a restart of the computer
    /// settles it. `since` names the start of the computer in which it was about to begin.
    pub(super) async fn end_room_of(
        &self,
        worker: &Worker,
        since: &str,
        room: Option<HeldRoom>,
    ) -> Reply<()> {
        if let Some(HeldRoom { run, mut over }) = room {
            let stopped = blocking(move || run.stop(GRACE)).await?;
            self.remember(worker, &stopped.known).await?;
            // So its last lines are in the log before the end of the run.
            let _ = over.wait_for(Option::is_some).await;
        }
        let (runs, name) = (self.places.runs(), places::name(&places::run_name(worker))?);
        let since = since.to_owned();
        self.until_gone(worker, not_shown, move |known| {
            end_room(&RunFolder::open(&runs, &name)?, &since, known, GRACE)
        })
        .await
    }
}

pub(super) fn no_room(error: Problem, why: &str) -> Refusal {
    let what = format!("Its closed room could not be built. {}", sentence(why));
    Refusal::new(error, what)
}

fn in_words(ending: Ending) -> String {
    match ending {
        Ending::Finished => "It ended by itself, without an error.".into(),
        Ending::Stopped => "Orchard ended it.".into(),
        Ending::Failed { detail, .. } => sentence(&detail),
    }
}

/// Why nobody may take the place of this run yet, and what helps.
fn not_shown(strange: &[u32]) -> String {
    let numbers: Vec<String> = strange.iter().map(u32::to_string).collect();
    let left = match &numbers[..] {
        [] => String::new(),
        numbers => format!(
            " These processes may be left of it: {}.",
            numbers.join(", ")
        ),
    };
    format!(
        "Orchard cannot show that the closed room of this agent has ended.{left} It keeps looking, \
         and no other worker starts here meanwhile. Restart this computer, then Orchard knows that \
         it has ended."
    )
}
