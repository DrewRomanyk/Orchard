//! Runs that a plugin looks after. Orchard sees none of their processes and asks the plugin, as
//! `contracts/runner` says. What it answers is a report, and all text in it is untrusted.

use std::{
    collections::{HashMap, HashSet},
    fmt::Display,
    mem::replace,
    sync::{Arc, Mutex},
    time::Duration,
};

use orchard_core::RunFor;
use orchard_packs::visible;
use orchard_runner::{
    contract::{
        Answer, Ask, Because, Bridge, Facts, FullPath, Id, Left, Limit, Look, Looked, Missing,
        NoAnswer, Request, Run, Runner, Seen, State, Strict,
    },
    plain,
    room::{FULL, Fits, Room},
};
use orchard_store::{LogKind, Named, PluginRun, Worker};
use tokio::{
    sync::watch,
    time::{Instant, sleep},
};

use super::{
    Orchard, Reply,
    attached::{NOT_AGREED, Purpose, TAKEN_BACK},
    blocking, fault, lock, places,
    runs::log_kind,
};
use crate::types::{Problem, Refusal};

/// How long one call may take.
const STOP: Duration = Duration::from_secs(30);
pub(super) const LOOK: Duration = Duration::from_secs(10);
/// One try is all when Orchard closes. The next start asks until the answer is certain.
const STOP_AT_THE_END: Duration = Duration::from_secs(10);
/// How long the last lines of a run are waited for once nothing of it is left.
const LAST_LINES: Duration = Duration::from_secs(30);
/// How much of them is read, in bytes, because a plugin may never say that one was the last.
const MOST_LAST_LINES: usize = 4_000_000;
/// Between two tries to stop a run. Each one waits longer than the one before.
const FIRST_PAUSE: Duration = Duration::from_secs(5);
const LONGEST_PAUSE: Duration = Duration::from_secs(300);

/// A program that the owner attached. Its files can change, so each call asks anew how to start it.
pub(super) struct Plugin(Box<dyn Fn(Purpose) -> Result<Bridge, String> + Send + Sync>);

impl Ask for Plugin {
    fn ask(&self, request: &Request, limit: &Limit) -> Result<Answer, NoAnswer> {
        (self.0)(Purpose::of(request))
            .map_err(NoAnswer::NotStarted)?
            .ask(request, limit)
    }
}

/// Each by the ID under which it is attached. The store has the same one with each run.
#[derive(Default)]
pub(super) struct Plugins {
    all: Mutex<HashMap<String, Arc<Strict<Plugin>>>>,
    /// Runs that only end once Orchard can start their plugin again, each with its ID.
    held: Mutex<HashSet<(String, Worker)>>,
    /// Runs whose plugin said once that nobody can prove their end, each with its account.
    unproven: Mutex<HashSet<(String, Worker)>>,
    /// The owner did something that a run can wait for.
    news: watch::Sender<()>,
}

impl Plugins {
    pub(super) fn get(&self, id: &str) -> Option<Arc<Strict<Plugin>>> {
        lock(&self.all).get(id).cloned()
    }

    /// Whoever waits to close a run tries again now.
    pub(super) fn look_again(&self) {
        self.news.send_replace(());
    }

    pub(super) fn holds_agent(&self, id: &str) -> bool {
        lock(&self.held).iter().any(|(plugin, _)| plugin == id)
    }

    /// How many plugins only the owner can bring back to an agent that may still be working.
    pub(super) fn holding(&self) -> usize {
        let held = lock(&self.held);
        held.iter().map(|(id, _)| id).collect::<HashSet<_>>().len()
    }

    pub(super) fn waits_for_risk(&self, account: &str) -> bool {
        lock(&self.unproven).iter().any(|(one, _)| one == account)
    }
}

/// Returns whether that is news.
fn note(all: &Mutex<HashSet<(String, Worker)>>, of: &str, worker: &Worker, is: bool) -> bool {
    let one = (of.to_owned(), worker.clone());
    match is {
        true => lock(all).insert(one),
        false => lock(all).remove(&one),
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
    /// Nobody was asked, and only the owner can change that.
    NotStarted(String),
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
            Self::NotStarted(why) if why == NOT_AGREED => "not agreed",
            Self::NotStarted(why) if why == TAKEN_BACK => "no yes",
            Self::NotStarted(_) => "not started",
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

    /// What the plugin said comes last, so nobody takes it for Orchard's own words. `nobody` says
    /// what does not start meanwhile, and `had_room` that its closed room has ended before.
    fn words(&self, plugin: &str, nobody: &str, had_room: bool) -> String {
        let cannot = match had_room {
            true => {
                "cannot tell whether anything of this run is left outside its closed room, which \
                 has ended"
            }
            false => "cannot stop this agent, which may still be working",
        };
        let (what, why) = match self {
            Self::NotAttached => {
                return format!(
                    "Only the plugin {plugin} can say whether something of this agent still \
                     runs, and it is not attached. Start Orchard again with `--runner` and its \
                     folder, which the Agents and plans page names. {nobody} before that."
                );
            }
            Self::NotStarted(why) if why == NOT_AGREED => {
                return format!(
                    "The plugin {plugin} has changed, so it waits for your agreement on the \
                     Agents and plans page. Before that Orchard does not run it and {cannot}. {nobody} \
                     meanwhile."
                );
            }
            Self::NotStarted(why) if why == TAKEN_BACK => {
                return format!(
                    "You took back your yes to the plugin {plugin}, and it is another one now than \
                     when you had agreed. So Orchard does not even run it to stop this agent, \
                     which may still be working. If that is urgent, stop the agent in the product \
                     itself. {nobody} before you agree to the plugin again."
                );
            }
            Self::NotStarted(why) => {
                return format!(
                    "Orchard could not start the plugin {plugin}, so it {cannot}. {nobody} \
                     meanwhile. {}",
                    super::sentence(&said(why))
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
            "detached" => {
                " You can accept that once for its account, on the Agents and plans page."
            }
            _ => "",
        };
        let all = format!("{what} Orchard keeps asking. {nobody} meanwhile.{way_out} {why}");
        all.trim_end().into()
    }
}

pub(super) fn its_words(why: &str) -> String {
    format!("It says: {}", super::sentence(&said(why)))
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
    room: Room,
    /// Bytes of text that the plugin gave since this was made, also if the log had no room.
    read: usize,
    model: Option<Named>,
    /// What it said last about people who wrote to the agent, and whether that was at the end.
    steered: Option<(Option<bool>, bool)>,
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
        NoAnswer::NotStarted(why) | NoAnswer::Died(why) => super::sentence(&said(why)),
        NoAnswer::Unreadable(why) => format!(
            "Orchard cannot read its answer. {}",
            super::sentence(&said(why))
        ),
        NoAnswer::Contradiction(why) => {
            let why = super::sentence(&said(why));
            format!("It said something that does not fit: {why}")
        }
    }
}

/// What a plugin says, in one line and with everything spelled out that would stay unseen. So no
/// part of it looks like Orchard's own words.
pub(super) fn said(text: &str) -> String {
    let words: Vec<_> = text.split_whitespace().collect();
    plain(visible(&words.join(" ")).as_bytes(), SAID)
}

/// How many characters of it.
pub(super) const SAID: usize = 1000;

/// The model that answered, or else the one that the product was asked for.
fn named(facts: &Facts) -> Option<Named> {
    let answered = facts.model.is_some();
    let asked = facts.asked.as_ref().and_then(Option::as_ref);
    let model = said(facts.model.as_ref().or(asked)?);
    (!model.is_empty()).then_some(Named { model, answered })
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
        self.attach_for(id, move |_| start());
    }

    /// The same, and `start` hears what for.
    pub(super) fn attach_for(
        &self,
        id: &str,
        start: impl Fn(Purpose) -> Result<Bridge, String> + Send + Sync + 'static,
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
        let account = self.store.account_of(worker).await?;
        let nobody = match self.standing(worker).await?.is_for {
            RunFor::Task { .. } => "Nothing else starts in this task",
            RunFor::Lead { .. } => "This Lead does not start again",
            RunFor::Thread => "This thread does not go on",
        };
        let (lines, bytes, is_full) = self.store.log_size(worker, FULL).await?;
        let count = |n: i64| usize::try_from(n).unwrap_or(usize::MAX / 1000);
        let mut tail = Tail {
            after: run.after.clone(),
            room: Room::with(count(lines), count(bytes), is_full),
            // After a restart a gap can be said twice. That is harmless.
            ..Tail::default()
        };
        let mut reasons = Reasons::default();
        let mut pause = fault::limit("stop again", FIRST_PAUSE);
        let mut closing = self.closing.subscribe();
        let mut news = self.plugins.news.subscribe();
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
                        Err(NoAnswer::NotStarted(why)) => NotYet::NotStarted(why),
                        Err(fault) => NotYet::Silent(fault),
                    }
                }
            };
            let only_owner = matches!(left, NotYet::NotStarted(_) | NotYet::NotAttached);
            let is_held = run.let_go && only_owner;
            self.is_held(&run.plugin, worker, is_held);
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
            // The owner has to find it there until it is over, whatever the plugin says since.
            if run.let_go
                && left.kind() == "detached"
                && note(&self.plugins.unproven, &account, worker, true)
            {
                self.everything_changed();
            }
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
                         next worker may start. It says: {}",
                        run.plugin,
                        at.get(..10).unwrap_or(&at),
                        super::sentence(&why),
                    );
                    self.write_down(worker, &[(LogKind::Orchard, &line)]).await;
                }
                if let Some(plugin) = self.plugins.get(&run.plugin) {
                    plugin.forget(&ask.run);
                }
                if note(&self.plugins.unproven, &account, worker, false) {
                    self.everything_changed();
                }
                return Ok(());
            }
            if reasons.is_news(left.kind()) {
                let line = left.words(&run.plugin, nobody, run.room.is_some());
                self.write_down(worker, &[(LogKind::Problem, &line)]).await;
            }
            tokio::select! {
                () = sleep(pause) => {}
                _ = news.changed() => continue,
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
        let most = tail.read + MOST_LAST_LINES;
        let mut whole = false;
        while !whole && tail.read < most && Instant::now() < end {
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
            self.store_seen(worker, tail, &seen).await?;
            // The plugin keeps some lines until it is asked for what comes after them.
            whole = seen.last && seen.lines.is_empty();
        }
        // Its notes go right after this, and with them the only way to ask.
        if !whole {
            let rest = "The last lines of this run may be missing here, and Orchard does not ask \
                for them again. What the agent handed in is safe: results, saves and questions \
                come another way.";
            self.write_down(worker, &[(LogKind::Problem, rest)]).await;
        }
        Ok(true)
    }

    /// Stores what one look brought, as far as the log has room. The place moves on in any case, so
    /// that `after` is always what the store has.
    pub(super) async fn store_seen(
        &self,
        worker: &Worker,
        tail: &mut Tail,
        seen: &Seen,
    ) -> Reply<()> {
        if let Some(named) = named(&seen.facts).filter(|named| tail.model.as_ref() != Some(named)) {
            if self.store.name_model(worker, &named).await? {
                self.changed();
            }
            tail.model = Some(named);
        }
        let steered = seen.facts.steered.flatten();
        let is_over = matches!(seen.state, State::Over { .. });
        // Most answers bring nothing new, so they write nothing.
        if tail.steered != Some((steered, is_over)) {
            if (self.store.record_steered(worker, steered, is_over)).await? {
                self.changed();
            }
            tail.steered = Some((steered, is_over));
        }
        // It counts only once the store has the lines.
        let mut room = tail.room.clone();
        let (mut lines, mut full, mut read) = (Vec::new(), Vec::new(), 0);
        for line in seen.lines.iter() {
            let text = plain(line.text.as_bytes(), 4000);
            read += text.len();
            match room.take(&text, line.sent) {
                Fits::Yes => lines.push((log_kind(line.kind), text)),
                Fits::Last(said) => full.push((log_kind(said.kind), said.text)),
                Fits::No => {}
            }
        }
        let [lines, full] = [&lines, &full]
            .map(|all| Vec::from_iter(all.iter().map(|(kind, text)| (*kind, &**text))));
        let gap = tail.is_news(seen.missing);
        let place = tail.after.as_deref();
        let stored = (self.store).log_from_plugin(worker, place, &seen.next, gap, &lines, &full);
        if !stored.await? {
            let what = "Something else stores its log.";
            return Err(Refusal::new(Problem::Failed, what));
        }
        if gap.is_some() || !lines.is_empty() || !full.is_empty() {
            self.changed();
        }
        tail.room = room;
        tail.read += read;
        tail.after = Some(seen.next.to_string());
        Ok(())
    }

    /// Whether a run whose agent may still be working waits until its plugin can be started again.
    pub(super) fn is_held(&self, plugin: &str, worker: &Worker, is_held: bool) {
        if note(&self.plugins.held, plugin, worker, is_held) {
            self.everything_changed();
        }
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

pub(super) fn closed() -> Refusal {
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
