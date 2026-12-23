//! Runs that a plugin looks after. Orchard sees none of their processes and asks the plugin, as
//! `contracts/runner` says. What it answers is a report, and all text in it is untrusted.

use std::{
    collections::{HashMap, HashSet},
    fmt::Display,
    mem::replace,
    sync::{Arc, Mutex},
    time::Duration,
};

use orchard_runner::{
    contract::{
        Answer, Ask, Because, Bridge, FullPath, Id, Left, Limit, Look, Looked, Missing, NoAnswer,
        Request, Run, Runner, Seen, State, Strict,
    },
    plain,
};
use orchard_store::{LogKind, PluginRun, Worker};
use tokio::{
    sync::watch,
    time::{Instant, sleep},
};

use super::{Orchard, Reply, blocking, lock, places, runs::log_kind};
use crate::types::{Problem, Refusal};

/// How long one call may take.
const STOP: Duration = Duration::from_secs(30);
pub(super) const LOOK: Duration = Duration::from_secs(10);
/// One try is all when Orchard closes. The next start asks until the answer is certain.
const STOP_AT_THE_END: Duration = Duration::from_secs(10);
/// How long the last lines of a run are waited for once nothing of it is left.
const LAST_LINES: Duration = Duration::from_secs(30);
/// How much of them is stored, in bytes. The page shows far less, and a plugin can write a lot.
const MOST_LAST_LINES: usize = 4_000_000;
/// Between two tries to stop a run. Each one waits longer than the one before.
const FIRST_PAUSE: Duration = Duration::from_secs(5);
const LONGEST_PAUSE: Duration = Duration::from_secs(300);

/// A program that the owner attached. Its files can change, so each call asks anew how to start it.
pub(super) struct Plugin(Box<dyn Fn() -> Result<Bridge, String> + Send + Sync>);

impl Ask for Plugin {
    fn ask(&self, request: &Request, limit: &Limit) -> Result<Answer, NoAnswer> {
        (self.0)().map_err(NoAnswer::Died)?.ask(request, limit)
    }
}

/// Each by the ID under which it is attached. The store has the same one with each run.
#[derive(Default)]
pub(super) struct Plugins {
    all: Mutex<HashMap<String, Arc<Strict<Plugin>>>>,
    /// The owner changed which risks they accept.
    risks: watch::Sender<()>,
}

impl Plugins {
    pub(super) fn get(&self, id: &str) -> Option<Arc<Strict<Plugin>>> {
        lock(&self.all).get(id).cloned()
    }

    /// Whoever waits for a place looks again.
    pub(super) fn risks_changed(&self) {
        self.risks.send_replace(());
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
    /// It said that nothing is left, and then that the agent works.
    TakenBack,
}

impl NotYet {
    /// The same kind is said once. Its details can be different ones at each try.
    fn kind(&self) -> &'static str {
        match self {
            Self::NotAttached => "not attached",
            Self::Silent(_) => "silent",
            Self::TakenBack => "taken back",
            Self::Left(Left::Nothing) => "nothing",
            Self::Left(Left::Something { .. }) => "something",
            Self::Left(Left::Unknown {
                because: Because::Detached,
                ..
            }) => "detached",
            Self::Left(Left::Unknown { .. }) => "unknown",
        }
    }

    /// What the plugin said comes last, so nobody takes it for Orchard's own words.
    fn words(&self, plugin: &str) -> String {
        let (what, why) = match self {
            Self::NotAttached => {
                return format!(
                    "Only the plugin {plugin} can say whether something of this agent still \
                     runs, and it is not attached. No other worker starts here until it says \
                     that nothing does."
                );
            }
            Self::Silent(fault) => (
                format!("The plugin {plugin} gave no answer to a stop."),
                fault_in_words(fault),
            ),
            Self::TakenBack => (
                format!(
                    "The plugin {plugin} said that nothing of this agent is left, and then that \
                     it works."
                ),
                String::new(),
            ),
            Self::Left(Left::Unknown {
                because: Because::Detached,
                why,
            }) => (
                format!(
                    "All that the plugin {plugin} saw of this agent has ended, but something \
                     could have got away unseen."
                ),
                its_words(why),
            ),
            Self::Left(Left::Something { why }) => (
                format!("Something of this agent still runs, says the plugin {plugin}."),
                its_words(why),
            ),
            Self::Left(Left::Unknown { why, .. }) => (
                format!(
                    "The plugin {plugin} cannot tell whether something of this agent still runs."
                ),
                its_words(why),
            ),
            Self::Left(Left::Nothing) => return String::new(),
        };
        let way_out = match self.kind() {
            "detached" => " You can accept that once for its account, on the Accounts page.",
            _ => "",
        };
        let all = format!(
            "{what} Orchard keeps asking, and no other worker starts here meanwhile.{way_out} {why}"
        );
        all.trim_end().into()
    }
}

pub(super) fn its_words(why: &str) -> String {
    format!("It says: {}", said(why))
}

/// Tells each kind of reason once, and one from before again if it stays. So the last reason in
/// the log is the one that holds, and a plugin that wavers does not fill it.
#[derive(Default)]
struct Reasons {
    told: HashSet<&'static str>,
    last: &'static str,
    before: &'static str,
}

impl Reasons {
    fn is_news(&mut self, kind: &'static str) -> bool {
        let stays = replace(&mut self.before, kind) == kind;
        let news = self.told.insert(kind) || stays && self.last != kind;
        if news {
            self.last = kind;
        }
        news
    }
}

/// What is known of a run's last lines.
#[derive(Default)]
pub(super) struct Tail {
    pub after: Option<String>,
    /// The worst that the log says already.
    gap: Option<Missing>,
    stored: usize,
    /// There is more than that.
    is_full: bool,
}

impl Tail {
    /// What the log has to say about lines that are missing here, once for each kind.
    fn is_news(&mut self, missing: Missing) -> Option<&'static str> {
        let news = match (self.gap, missing) {
            (None | Some(Missing::Lines), Missing::Sent) => {
                "The plugin lost lines about something that this agent sent out."
            }
            (None, Missing::Lines) => "The plugin lost some lines of this run.",
            _ => return None,
        };
        self.gap = Some(missing);
        Some(news)
    }
}

pub(super) fn fault_in_words(fault: &NoAnswer) -> String {
    match fault {
        NoAnswer::TimeUp => "It took too long.".into(),
        NoAnswer::Died(why) => said(why),
        NoAnswer::Unreadable(why) => format!("Orchard cannot read its answer. {}", said(why)),
        NoAnswer::Contradiction(why) => {
            format!("It said something that does not fit: {}", said(why))
        }
    }
}

/// In one line, so that no part of it looks like Orchard's own words.
pub(super) fn said(why: &str) -> String {
    let why = plain(why.as_bytes(), 1000);
    let words: Vec<_> = why.split_whitespace().collect();
    super::sentence(&words.join(" "))
}

pub(super) fn own<T: TryFrom<String, Error: Display>>(text: impl Into<String>) -> Reply<T> {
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
        lock(&self.plugins.all).insert(id.into(), plugin);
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
        let mut tail = Tail {
            after: run.after.clone(),
            ..Tail::default()
        };
        let mut reasons = Reasons::default();
        let mut pause = FIRST_PAUSE;
        let mut closing = self.closing.subscribe();
        let mut risks = self.plugins.risks.subscribe();
        if self.is_closing() {
            if let Some(plugin) = self.plugins.get(&run.plugin) {
                let stop = move || plugin.stop(&ask, &Limit::new(STOP_AT_THE_END));
                let _ = blocking(stop).await?;
            }
            return Err(closed());
        }
        loop {
            let mut left = match self.plugins.get(&run.plugin) {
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
            let accepted = match &left {
                NotYet::Left(Left::Unknown {
                    because: Because::Detached,
                    why,
                }) => {
                    let at = self.store.accepted_risk(worker).await?;
                    at.map(|at| (at, said(why)))
                }
                _ => None,
            };
            let mut is_over = matches!(left, NotYet::Left(Left::Nothing)) || accepted.is_some();
            if is_over && run.let_go {
                let lines = self.fetch_last_lines(worker, &run.plugin, &ask, &mut tail);
                if !lines.await? {
                    left = NotYet::TakenBack;
                    is_over = false;
                }
            }
            if is_over || !run.let_go {
                if let Some((at, why)) = accepted.filter(|_| is_over && run.let_go) {
                    self.store.record_unproven_end(worker, &at, &why).await?;
                    let line = format!(
                        "All that the plugin {} saw of this agent has ended, but something could \
                         have got away unseen. You accepted that for this account on {}, so the \
                         next worker may start. It says: {why}",
                        run.plugin,
                        at.get(..10).unwrap_or(&at),
                    );
                    self.write_down(worker, &[(LogKind::Orchard, &line)]).await;
                }
                if let Some(plugin) = self.plugins.get(&run.plugin) {
                    plugin.forget(&ask.run);
                }
                return Ok(());
            }
            if reasons.is_news(left.kind()) {
                let line = left.words(&run.plugin);
                self.write_down(worker, &[(LogKind::Problem, &line)]).await;
            }
            tokio::select! {
                () = sleep(pause) => {}
                _ = risks.changed() => continue,
                _ = closing.wait_for(|closing| *closing) => return Err(closed()),
            }
            pause = (pause * 2).min(LONGEST_PAUSE);
        }
    }

    /// Asks until the plugin confirmed its last line, or for [`LAST_LINES`]. A gap is said.
    /// False means that the agent works all the same, and then only a stop helps.
    async fn fetch_last_lines(
        &self,
        worker: &Worker,
        plugin: &str,
        ask: &Run,
        tail: &mut Tail,
    ) -> Reply<bool> {
        let end = Instant::now() + LAST_LINES;
        let mut whole = false;
        while !whole && !tail.is_full && Instant::now() < end {
            let Some(plugin) = self.plugins.get(plugin) else {
                break;
            };
            let look = Look {
                run: ask.run.clone(),
                files: ask.files.clone(),
                after: tail.after.clone().map(own::<Id>).transpose()?,
                wait: 1000.try_into().unwrap_or_else(|_| unreachable!()),
            };
            let time = LOOK.min(end - Instant::now());
            let looked = self
                .call(time, move |limit| plugin.look(&look, limit))
                .await?;
            let seen = match looked {
                Ok(Looked::Seen(seen)) => seen,
                Err(fault) if fault.takes_the_end_back() => return Ok(false),
                _ => {
                    sleep(Duration::from_secs(1)).await;
                    continue;
                }
            };
            // Whatever it said before, and also if another plugin has taken its place since.
            if matches!(seen.state, State::Working { .. } | State::Waiting { .. }) {
                return Ok(false);
            }
            self.store_lines(worker, tail, &seen, MOST_LAST_LINES)
                .await?;
            // The plugin keeps some lines until it is asked for what comes after them.
            whole = seen.last && seen.lines.is_empty();
        }
        let rest = match whole {
            true => None,
            false if tail.is_full => {
                Some("This run left more lines than Orchard stores. The last ones are missing.")
            }
            false => Some("The last lines of this run may be missing."),
        };
        let rest = rest.map(|line| (LogKind::Problem, line));
        self.write_down(worker, rest.as_slice()).await;
        Ok(true)
    }

    /// Stores what one look brought, unless it would be more than `most` in all.
    pub(super) async fn store_lines(
        &self,
        worker: &Worker,
        tail: &mut Tail,
        seen: &Seen,
        most: usize,
    ) -> Reply<()> {
        let lines = seen.lines.iter();
        let lines: Vec<_> = lines
            .map(|line| (log_kind(line.kind), plain(line.text.as_bytes(), 4000)))
            .collect();
        let lines: Vec<_> = lines.iter().map(|(kind, text)| (*kind, &**text)).collect();
        let size = lines.iter().map(|(_, text)| text.len()).sum::<usize>();
        if tail.stored + size > most {
            tail.is_full = true;
            return Ok(());
        }
        let gap = tail.is_news(seen.missing);
        let place = tail.after.as_deref();
        let stored = (self.store).log_from_plugin(worker, place, &seen.next, gap, &lines);
        if !stored.await? {
            let what = "Something else stores its log.";
            return Err(Refusal::new(Problem::Failed, what));
        }
        if gap.is_some() || !lines.is_empty() {
            self.changed();
        }
        tail.stored += size;
        tail.after = Some(seen.next.to_string());
        Ok(())
    }

    /// One call on a thread of its own. It ends with whoever waits for it, and when Orchard closes.
    pub(super) async fn call<T: Send + 'static>(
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

#[cfg(test)]
mod tests {
    use super::Reasons;

    #[test]
    fn the_last_reason_that_is_told_is_the_one_that_holds() {
        let mut reasons = Reasons::default();
        let mut told = |kinds: &[&'static str]| -> Vec<bool> {
            let each = kinds.iter().map(|kind| reasons.is_news(kind));
            each.collect()
        };
        assert_eq!(told(&["silent", "silent", "unknown"]), [true, false, true]);
        // It wavers, and then it stays.
        assert_eq!(told(&["silent", "unknown", "silent"]), [false; 3]);
        assert_eq!(told(&["silent", "silent"]), [true, false]);
    }
}
