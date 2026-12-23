//! Runs that a plugin looks after. Orchard sees none of their processes and asks the plugin, as
//! `contracts/runner` says. What it answers is a report, and all text in it is untrusted.

use std::{
    collections::{HashMap, HashSet},
    fmt::Display,
    sync::{Arc, Mutex},
    time::Duration,
};

use orchard_runner::{
    contract::{
        Answer, Ask, Because, Bridge, FullPath, Id, Left, Limit, Look, Looked, Missing, NoAnswer,
        Request, Run, Runner, Strict,
    },
    plain,
};
use orchard_store::{LogKind, PluginRun, Worker};
use tokio::time::{Instant, sleep};

use super::{Orchard, Reply, blocking, lock, places, runs::log_kind};
use crate::types::{Problem, Refusal};

/// How long one call may take.
const STOP: Duration = Duration::from_secs(30);
const LOOK: Duration = Duration::from_secs(10);
/// How long the last lines of a run are waited for once nothing of it is left.
const LAST_LINES: Duration = Duration::from_secs(30);
/// Between two tries to stop a run. Each one waits longer than the one before.
const FIRST_PAUSE: Duration = Duration::from_secs(5);
const LONGEST_PAUSE: Duration = Duration::from_secs(300);

/// A program that the owner attached. Its files can change, so each call asks anew how to start it.
struct Plugin(Box<dyn Fn() -> Result<Bridge, String> + Send + Sync>);

impl Ask for Plugin {
    fn ask(&self, request: &Request, limit: &Limit) -> Result<Answer, NoAnswer> {
        (self.0)().map_err(NoAnswer::Died)?.ask(request, limit)
    }
}

/// Each by the ID under which it is attached. The store has the same one with each run.
#[derive(Default)]
pub(super) struct Plugins(Mutex<HashMap<String, Arc<Strict<Plugin>>>>);

impl Plugins {
    fn get(&self, id: &str) -> Option<Arc<Strict<Plugin>>> {
        lock(&self.0).get(id).cloned()
    }
}

/// Whoever waits for a call can leave at any time, and then the call ends too.
struct GivesUp(Limit);

impl Drop for GivesUp {
    fn drop(&mut self) {
        self.0.give_up();
    }
}

/// Why nobody may take the place of a run yet.
enum NotYet {
    NotAttached,
    Silent(NoAnswer),
    Left(Left),
}

impl NotYet {
    /// The same kind is said once. Its details can be different ones at each try.
    fn kind(&self) -> &'static str {
        match self {
            Self::NotAttached => "not attached",
            Self::Silent(_) => "silent",
            Self::Left(Left::Nothing) => "nothing",
            Self::Left(Left::Something { .. }) => "something",
            Self::Left(Left::Unknown {
                because: Because::Detached,
                ..
            }) => "detached",
            Self::Left(Left::Unknown { .. }) => "unknown",
        }
    }

    fn words(&self, plugin: &str) -> String {
        const MEANWHILE: &str = "Orchard keeps asking, and no other worker starts here meanwhile.";
        match self {
            Self::NotAttached => format!(
                "Only the plugin {plugin} can say whether something of this agent still runs, and \
                 it is not attached. No other worker starts here until it says that nothing does."
            ),
            Self::Silent(fault) => format!(
                "The plugin {plugin} gave no answer to a stop. {} {MEANWHILE}",
                fault_in_words(fault)
            ),
            Self::Left(Left::Unknown {
                because: Because::Detached,
                why,
            }) => format!(
                "All that the plugin {plugin} saw of this agent has ended, but something could \
                 have got away unseen: {} {MEANWHILE}",
                said(why)
            ),
            Self::Left(Left::Something { why }) => format!(
                "Something of this agent still runs, says the plugin {plugin}: {} {MEANWHILE}",
                said(why)
            ),
            Self::Left(Left::Unknown { why, .. }) => format!(
                "The plugin {plugin} cannot tell whether something of this agent still runs: {} \
                 {MEANWHILE}",
                said(why)
            ),
            Self::Left(Left::Nothing) => String::new(),
        }
    }
}

fn fault_in_words(fault: &NoAnswer) -> String {
    match fault {
        NoAnswer::TimeUp => "It took too long.".into(),
        NoAnswer::Died(why) => said(why),
        NoAnswer::Unreadable(why) => format!("Orchard cannot read what it said: {}", said(why)),
        NoAnswer::Contradiction(why) => {
            format!("It said something that does not fit: {}", said(why))
        }
    }
}

fn said(why: &str) -> String {
    super::sentence(&plain(why.as_bytes(), 1000))
}

fn own<T: TryFrom<String, Error: Display>>(text: impl Into<String>) -> Reply<T> {
    let made = T::try_from(text.into());
    made.map_err(|why| Refusal::new(Problem::Failed, format!("Orchard wrote it wrongly: {why}")))
}

impl Orchard {
    /// Attaches a plugin that the owner agreed to. `start` is asked before each call.
    pub fn attach(
        &self,
        id: &str,
        start: impl Fn() -> Result<Bridge, String> + Send + Sync + 'static,
    ) {
        let plugin = Arc::new(Strict::new(Plugin(Box::new(start))));
        lock(&self.plugins.0).insert(id.into(), plugin);
    }

    /// Closes a run until the plugin says that nothing of it is left, and then fetches its last
    /// lines. If its agent was never let go, one try to clear up is enough.
    pub(super) async fn end_through_plugin(&self, worker: &Worker, run: &PluginRun) -> Reply<()> {
        let notes = self.places.plugin_notes().join(places::run_name(worker));
        let made = notes.clone();
        blocking(move || crate::data::private_folder(&made)).await??;
        let ask = Run {
            run: own(&*run.run)?,
            files: own::<FullPath>(notes.to_string_lossy())?,
        };
        let mut told = HashSet::new();
        let mut pause = FIRST_PAUSE;
        let mut closing = self.closing.subscribe();
        loop {
            let left = match self.plugins.get(&run.plugin) {
                None => NotYet::NotAttached,
                Some(plugin) => {
                    let ask = ask.clone();
                    let stop = move |limit: &Limit| plugin.stop(&ask, limit);
                    match self.call(STOP, stop).await? {
                        Ok(left) => NotYet::Left(left),
                        Err(fault) => NotYet::Silent(fault),
                    }
                }
            };
            let nothing = matches!(left, NotYet::Left(Left::Nothing));
            if nothing && run.let_go {
                self.fetch_last_lines(worker, run, &ask).await?;
            }
            if nothing || !run.let_go {
                if let Some(plugin) = self.plugins.get(&run.plugin) {
                    plugin.forget(&ask.run);
                }
                return Ok(());
            }
            if told.insert(left.kind()) {
                let line = left.words(&run.plugin);
                self.write_down(worker, &[(LogKind::Problem, &line)]).await;
            }
            tokio::select! {
                () = sleep(pause) => {}
                _ = closing.wait_for(|closing| *closing) => return Err(closed()),
            }
            pause = (pause * 2).min(LONGEST_PAUSE);
        }
    }

    /// Asks until the plugin confirmed its last line, or for [`LAST_LINES`]. A gap is said.
    async fn fetch_last_lines(&self, worker: &Worker, run: &PluginRun, ask: &Run) -> Reply<()> {
        let end = Instant::now() + LAST_LINES;
        let mut after = run.after.clone();
        let mut gap = Missing::Nothing;
        let mut whole = false;
        while !whole && Instant::now() < end {
            let Some(plugin) = self.plugins.get(&run.plugin) else {
                break;
            };
            let look = Look {
                run: ask.run.clone(),
                files: ask.files.clone(),
                after: after.clone().map(own::<Id>).transpose()?,
                wait: 1000.try_into().unwrap_or_else(|_| unreachable!()),
            };
            let time = LOOK.min(end - Instant::now());
            let looked = self
                .call(time, move |limit| plugin.look(&look, limit))
                .await?;
            let Ok(Looked::Seen(seen)) = looked else {
                sleep(Duration::from_secs(1)).await;
                continue;
            };
            let lines = seen.lines.iter();
            let lines: Vec<_> = lines
                .map(|line| (log_kind(line.kind), plain(line.text.as_bytes(), 4000)))
                .collect();
            let lines: Vec<_> = lines.iter().map(|(kind, text)| (*kind, &**text)).collect();
            let place = after.as_deref();
            let stored = self
                .store
                .log_from_plugin(worker, place, &seen.next, &lines)
                .await?;
            if !stored {
                return Err(Refusal::new(
                    Problem::Failed,
                    "Something else stores its log.",
                ));
            }
            self.changed();
            after = Some(seen.next.to_string());
            if gap != Missing::Sent && seen.missing != Missing::Nothing {
                gap = seen.missing;
            }
            // The plugin keeps some lines until it is asked for what comes after them.
            whole = seen.last && lines.is_empty();
        }
        let line = match gap {
            Missing::Sent => "The plugin lost lines about something that this agent sent out.",
            Missing::Lines => "The plugin lost some lines of this run.",
            Missing::Nothing if !whole => "The last lines of this run may be missing.",
            Missing::Nothing => return Ok(()),
        };
        self.write_down(worker, &[(LogKind::Problem, line)]).await;
        Ok(())
    }

    /// One call on a thread of its own. It ends with whoever waits for it, and when Orchard closes.
    async fn call<T: Send + 'static>(
        &self,
        time: Duration,
        call: impl FnOnce(&Limit) -> Result<T, NoAnswer> + Send + 'static,
    ) -> Reply<Result<T, NoAnswer>> {
        let limit = Limit::new(time);
        let _gives_up = GivesUp(limit.clone());
        let mut closing = self.closing.subscribe();
        tokio::select! {
            answer = blocking(move || call(&limit)) => answer,
            _ = closing.wait_for(|closing| *closing) => Err(closed()),
        }
    }
}

fn closed() -> Refusal {
    Refusal::new(Problem::Failed, "Orchard was closed before that.")
}
