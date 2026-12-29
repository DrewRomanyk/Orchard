//! A run through a plugin, from its start until its agent ended. How it is closed for good is in
//! [`super::plugins`]. The store knows each step before the plugin hears of it, so the next Host
//! finds the run at any moment.

use std::{collections::HashSet, mem::replace, path::Path, pin::pin, time::Duration};

use orchard_core::RunFor;
use orchard_runner::{
    Assignment, Effort, Ending as Exit, Failure, Reset,
    contract::{
        self, Ability, FullPath, Limit, Local, Look, Looked, NoAnswer, Place, Prepare, Prepared,
        Runner, Setup, Started, State, Tools, Wish, may_be_left,
    },
    this_start,
};
use orchard_store::{Ending, LogKind, Now, PluginAccount, PluginRun, Reason, Worker};
use tokio::{
    sync::watch,
    time::{Instant, sleep, sleep_until},
};

use super::{
    Orchard, Reply,
    attached::NOT_AGREED,
    blocking, fault,
    held_room::{HeldRoom, Own, no_room},
    places,
    plugins::{LOOK, Tail, fault_in_words, its_words, own, said},
    reviews::may_read_unheld,
    rooms,
    runs::{End, OutOfSight, Remains, Why, last_words, now},
};
use crate::{
    RunFile, hash, secret,
    types::{Problem, Refusal},
};

const PREPARE: Duration = Duration::from_secs(60);
const GO: Duration = Duration::from_secs(60);
/// How often a run is prepared if the plugin does not know whether it did. Twice is fine.
const TRIES: u32 = 3;
const PAUSE: Duration = Duration::from_secs(1);
/// How long a start that nobody confirmed may stay without any sign of the agent.
const NO_SIGN: Duration = Duration::from_secs(120);
/// How long a call to Orchard may still be on its way once the agent has ended.
const LAST_CALLS: Duration = Duration::from_secs(5);
/// How long the ones that arrived may take, as long as the bridge waits for an answer.
const LONGEST_CALL: Duration = Duration::from_secs(300);
/// So many looks without a picture are told, and as many with one again.
const BLIND: u32 = 3;

/// Orchard not seeing an agent for so long needs the owner. A gap in the network is over by then.
const UNSEEN_ASKS: Duration = Duration::from_secs(300);

/// Waits for things as long as nobody ends the run.
struct Patience<'a> {
    told: &'a mut watch::Receiver<Option<Why>>,
    /// It handed its work in, and this is when its last words have to be over.
    until: Option<Instant>,
    /// How its closed room ended, if it has one.
    room: Option<watch::Receiver<Option<String>>>,
}

/// How far the start of a run got, for whoever closes it.
#[derive(Default)]
struct Begun {
    /// What the plugin may know of it.
    run: Option<PluginRun>,
    room: Option<HeldRoom>,
    /// The plugin was asked for its agent. A room runs before that.
    asked: bool,
}

impl Patience<'_> {
    /// The same as [`Patience::wait`], and also `None` once its closed room has ended.
    async fn wait_in_room<T>(&mut self, work: impl Future<Output = T>) -> Option<T> {
        let mut room = self.room.clone();
        let over = async {
            match &mut room {
                Some(room) => drop(room.wait_for(Option::is_some).await),
                None => std::future::pending().await,
            }
        };
        tokio::select! {
            biased;
            () = over => None,
            done = self.wait(work) => done,
        }
    }

    /// How its room ended by itself, while nobody wanted the run to end.
    fn room_ended(&self) -> Option<String> {
        let wanted = self.told.borrow().is_some();
        let how = self.room.as_ref()?.borrow().clone();
        how.filter(|_| !wanted)
    }

    /// `None` if the run has to end now.
    async fn wait<T>(&mut self, work: impl Future<Output = T>) -> Option<T> {
        let mut work = pin!(work);
        loop {
            let until = self.until;
            let late = async {
                match until {
                    Some(end) => sleep_until(end).await,
                    None => std::future::pending().await,
                }
            };
            tokio::select! {
                biased;
                changed = self.told.changed() => {
                    let why = *self.told.borrow_and_update();
                    if changed.is_err() || why != Some(Why::SaidAll) {
                        return None;
                    }
                    self.until.get_or_insert(Instant::now() + last_words());
                }
                () = late => return None,
                done = &mut work => return Some(done),
            }
        }
    }
}

/// What following a run needs to know about it.
struct Followed<'a> {
    worker: &'a Worker,
    plugin: &'a str,
    /// What the agent runs in, such as T3 Code.
    product: String,
    title: String,
    look: Look,
    /// The plugin said that the agent started, or there was a sign of it.
    is_sure: bool,
    /// Its start broke off, and nobody saw it at work since. What a call had started ends with it then.
    may_be_cut: bool,
}

impl Orchard {
    /// How the run ended, and what of it is still to be closed.
    pub(super) async fn run_through_plugin(
        &self,
        worker: &Worker,
        known: &PluginAccount,
        told: &mut watch::Receiver<Option<Why>>,
    ) -> (End, Option<Remains>) {
        let mut begun = Begun::default();
        let ended = self.start_and_follow(worker, known, told, &mut begun).await;
        let closing = self.is_closing().then_some(Why::Closing);
        let why = told.borrow().or(closing);
        let end = match ended {
            Ok(Some(exit)) => self.meaning(worker, exit, why).await,
            Err(refusal) if why.is_none() => {
                let what = match begun.asked {
                    true => "Orchard could not go on with it.",
                    false => "It could not start.",
                };
                let reason = match begun.asked {
                    true => Reason::Connection,
                    false => Reason::NotStarted,
                };
                let failed = End::new(Ending::Failed, format!("{what} {}", refusal.message));
                let kept = self.lead_was_kept(worker, &refusal).await;
                kept.unwrap_or_else(|| failed.because(reason))
            }
            _ => why.map_or_else(End::stopped, End::told),
        };
        let Begun { run, room, .. } = begun;
        (end, run.map(|run| Remains::Plugin(run, room)))
    }

    /// `None` if it had to end before its agent did.
    async fn start_and_follow(
        &self,
        worker: &Worker,
        known: &PluginAccount,
        told: &mut watch::Receiver<Option<Why>>,
        Begun {
            run,
            room: held,
            asked: was_asked,
        }: &mut Begun,
    ) -> Reply<Option<Exit>> {
        let id = &*known.plugin;
        let (product, account) = self.offers_now(known)?;
        let plugin = self.plugins.get(id);
        let plugin = plugin.ok_or_else(|| super::nothing_here("plugin"))?;
        let mut patience = Patience {
            told,
            until: None,
            room: None,
        };

        let standing = self.standing(worker).await?;
        if let Some(task) = standing.is_for.task() {
            // Whoever started it, the owner or Orchard itself. Nothing after this holds it back.
            may_read_unheld(self.task_view(task).await?.review.as_ref())?;
        }
        let (task, phase, _) = self.names(&standing, worker).await?;
        let title = match &standing.is_for {
            RunFor::Task { .. } => format!("{task}: {phase}"),
            RunFor::Lead { project } => {
                format!("Lead of {}", self.project_view(project).await?.name)
            }
            RunFor::Thread => "Thread".into(),
        };
        let mut assignment = self.assignment(worker, &standing).await?;
        self.live.is_laid_out(worker);
        fault::point("copied");
        self.live.begins(worker);
        if standing.is_for.task().is_some() {
            // The contract for plugins cannot say it yet, so each run has a new agent.
            let is_to_end = || patience.told.borrow().is_some();
            self.store
                .decide_agent(worker, Now::default(), is_to_end)
                .await?;
            let (orchard, folder) = (self.clone(), assignment.folder.clone());
            let strange = standing.before.is_some();
            let tools = move || {
                let (path, places) = (&orchard.options.path, &orchard.places);
                orchard.programs.of_worker(path, places, &folder, strange)
            };
            let tools = blocking(tools).await?;
            match rooms::needs_one(&account) {
                true => self.programs.tell_in_room(worker, &tools),
                false => self.programs.tell_outside(worker, &product, &tools),
            }
        }
        let token = secret::random::<32>();
        if patience.told.borrow().is_some() || !self.store.admit(worker, &hash(&token)).await? {
            return Ok(None);
        }
        let outside = self.outside.get().ok_or_else(|| {
            Refusal::new(Problem::Failed, "Orchard does not listen for workers yet.")
        })?;
        let file = RunFile::new(outside.port, token.clone(), &outside.key).to_json();
        let path = match rooms::needs_one(&account) {
            true => assignment.run.write_token_for_room(&file)?,
            false => assignment.run.write_token(&file)?,
        };
        assignment.mcp.args.push(path.to_string_lossy().into());
        // The plugin says it again, and that can take long. So it comes before anything of this run.
        let room = match rooms::needs_one(&account) {
            false => None,
            true => match patience.wait(self.room_to_start(known, &account)).await {
                None => return Ok(None),
                Some(room) => Some(room?),
            },
        };

        let notes = self.places.plugin_notes().join(places::run_name(worker));
        crate::data::private_folder(&notes)?;
        let name = format!("orchard-{}", secret::random::<16>());
        let ask = contract::Run {
            run: own(&*name)?,
            files: full(&notes)?,
        };
        let title = said(&title).chars().take(200).collect::<String>();
        let role = assignment.task.clone();
        let readable = self.places.readable(worker);
        let demands = Prepare {
            run: ask.run.clone(),
            files: ask.files.clone(),
            title: own(title.trim())?,
            account: account.id.clone(),
            pays: account.pays,
            reach: account.reach,
            // The owner confirmed it with full access, so the stricter one is only for more order.
            setup: match account.can.clean_setup {
                Ability::Yes => Setup::Clean,
                _ => Setup::Owner,
            },
            sandbox: account.can.sandbox == Ability::Yes,
            model: assignment.model.as_deref().map(own).transpose()?,
            // Whoever took the tap looked at this. It never goes without what the owner chose.
            effort: match assignment.effort.as_deref() {
                None => None,
                Some(word) => Some(Effort::named(word).ok_or_else(|| {
                    let why = format!("A plugin cannot be asked for the effort {word}.");
                    Refusal::new(Problem::Blocked, why)
                })?),
            },
            place: Place::Local(local(&assignment, &readable)?),
            message: own(role)?,
        };

        let begun = run.insert(PluginRun {
            plugin: id.into(),
            run: name.clone(),
            let_go: false,
            after: None,
            room: None,
        });
        if !self.store.record_plugin(worker, id, &name).await? {
            return Ok(None);
        }
        fault::point("plugin recorded");
        let mut tries = 0;
        loop {
            tries += 1;
            let (plugin, demands) = (plugin.clone(), demands.clone());
            let prepare = move |limit: &Limit| plugin.prepare(&demands, limit);
            let Some(answer) = patience.wait(self.call(PREPARE, prepare)).await else {
                return Ok(None);
            };
            let why = match answer? {
                Ok(Prepared::Prepared) => break,
                Ok(Prepared::Refused { why }) => {
                    let what = format!("The plugin {id} refused it. {}", its_words(&why));
                    return Err(Refusal::new(Problem::Blocked, what));
                }
                Ok(Prepared::Unknown { why }) => its_words(&why),
                Err(fault) => fault_in_words(&fault),
            };
            if tries == TRIES {
                let what = format!("The plugin {id} could not get it ready. {why}");
                return Err(Refusal::new(Problem::Failed, what));
            }
            if patience.wait(sleep(PAUSE)).await.is_none() {
                return Ok(None);
            }
        }
        fault::point("prepared");

        // A stop of the owner that comes before this lets nothing start. A later one can still come
        // before the plugin hears of `go`. Then Orchard waits for the answer and stops the agent.
        let turn = self.owner_turn.clone().lock_owned().await;
        if patience.told.borrow().is_some() {
            return Ok(None);
        }
        let since = match room {
            Some(_) => {
                Some(this_start().map_err(|why| no_room(Problem::Failed, &why.to_string()))?)
            }
            None => None,
        };
        self.needs_no_tap(worker).await?;
        // It counts as let go even if nobody knows whether the store has that. A room runs something
        // before the agent, so from here on both of its ends have to be shown.
        (begun.let_go, begun.room) = (true, since);
        if !self.store.record_go(worker, begun.room.as_deref()).await? {
            (begun.let_go, begun.room) = (false, None);
            return Ok(None);
        }
        fault::point("go recorded");
        let turn = match room {
            None => turn,
            Some(room) => {
                drop(turn);
                let lead = assignment.readable.iter().filter(|one| **one == readable);
                // The folder of the token and not the file, because around a single file the room makes a
                // folder that others could open, and `orchard mcp` refuses that.
                let token_folder = path.parent().map(Into::into);
                let own = Own {
                    assignment: &assignment,
                    home: notes.join("home"),
                    token: &token,
                    readable: lead.cloned().chain(token_folder).collect(),
                };
                let room = held.insert(self.start_room(id, room, worker, own).await?);
                patience.room = Some(room.over());
                fault::point("room runs");
                let turn = self.owner_turn.clone().lock_owned().await;
                if patience.told.borrow().is_some() {
                    return Ok(None);
                }
                turn
            }
        };
        *was_asked = true;
        // Nobody cuts this short, because then a start could be on its way that no one knows of.
        let asked = ask.clone();
        let go = move |limit: &Limit| {
            drop(turn);
            plugin.go(&asked, limit)
        };
        let mut went = pin!(self.call(fault::limit("go", GO), go));
        let went = match held {
            None => went.await?,
            Some(room) => match patience.wait_in_room(&mut went).await {
                Some(went) => went?,
                // The plugin may wait for this room, or have started the agent. It answers first.
                None => {
                    room.end();
                    let went = went.await?;
                    if patience.told.borrow().is_some() {
                        return Ok(None);
                    }
                    went
                }
            },
        };
        fault::point("agent runs");
        let may_be_cut = went.is_err();
        let unsure = match went {
            Ok(Started::Started) => None,
            Ok(Started::Refused { why }) => {
                let room = if held.is_some() {
                    " in its closed room"
                } else {
                    ""
                };
                let how = patience.room_ended().map(|how| room_over(&how));
                let what = format!(
                    "The plugin {id} did not start the agent{room}. {} {}",
                    its_words(&why),
                    how.unwrap_or_default()
                );
                return Err(Refusal::new(Problem::Blocked, what.trim_end()));
            }
            Err(NoAnswer::NotStarted(why)) => {
                // Nobody was asked, so there is no agent. But something ran in its room.
                *was_asked = false;
                begun.let_go = held.is_some();
                let why = super::sentence(&said(&why));
                return Err(Refusal::new(Problem::Blocked, why));
            }
            Ok(Started::Unknown { why }) => Some(its_words(&why)),
            Err(fault) => Some(fault_in_words(&fault)),
        };
        if let Some(why) = &unsure {
            let line = format!(
                "The plugin {id} gave no clear answer to the start. Orchard does not start it a \
                 second time and looks whether it runs. {why}"
            );
            self.write_down(worker, &[(LogKind::Problem, &line)]).await;
        }
        let followed = Followed {
            worker,
            plugin: id,
            product,
            title,
            look: Look {
                run: ask.run,
                files: ask.files,
                after: None,
                wait: 1000.try_into().unwrap_or_else(|_| unreachable!()),
            },
            is_sure: unsure.is_none(),
            may_be_cut,
        };
        self.follow(followed, &mut patience, begun).await
    }

    /// Looks again and again, and stores what the agent said, until it ended or has to.
    async fn follow(
        &self,
        mut followed: Followed<'_>,
        patience: &mut Patience<'_>,
        run: &mut PluginRun,
    ) -> Reply<Option<Exit>> {
        let (worker, id, began) = (followed.worker, followed.plugin, Instant::now());
        let mut tail = Tail::default();
        let (mut blind, mut clear) = (0, 0);
        // What the log says about Orchard not seeing it, as long as that holds.
        let mut told = HashSet::new();
        let mut asked = HashSet::new();
        // Since when nobody saw it.
        let mut dark: Option<(i64, Instant)> = None;
        let unseen_asks = fault::limit("unseen asks", UNSEEN_ASKS);
        loop {
            let next = Instant::now() + PAUSE;
            let look = followed.look.clone();
            // It may be another one since, after the owner attached it again.
            let looked = match self.plugins.get(id) {
                Some(plugin) => {
                    let look = self.call(LOOK, move |limit| plugin.look(&look, limit));
                    match patience.wait_in_room(look).await {
                        Some(looked) => looked?,
                        None => return self.look_once_more(followed, patience, run, tail).await,
                    }
                }
                None => return Err(super::nothing_here("plugin")),
            };
            let is_held = matches!(looked, Err(NoAnswer::NotStarted(_)));
            self.is_held(id, worker, is_held);
            clear = match looked {
                Ok(Looked::Seen(_)) => clear + 1,
                _ => 0,
            };
            if clear == BLIND && !told.is_empty() {
                told.clear();
                let line = "Orchard sees this agent again.";
                self.write_down(worker, &[(LogKind::Orchard, line)]).await;
            }
            let trouble = match looked {
                Ok(Looked::Seen(seen)) => {
                    (blind, dark) = (0, None);
                    self.store_seen(worker, &mut tail, &seen).await?;
                    run.after.clone_from(&tail.after);
                    followed.look.after = Some(seen.next.clone());
                    if seen.state.is_at_work() {
                        followed.is_sure = true;
                        if replace(&mut followed.may_be_cut, false) {
                            self.start_is_known(worker).await;
                        }
                    }
                    match &seen.state {
                        State::Prepared | State::Working { .. } => {}
                        State::Waiting { on, .. } => {
                            let new = on.iter().filter(|wish| asked.insert(wish_id(wish)));
                            let thread = seen.thread.as_deref();
                            let new: Vec<_> =
                                new.map(|wish| followed.waits_for(wish, thread)).collect();
                            let new: Vec<_> =
                                new.iter().map(|line| (LogKind::Problem, &**line)).collect();
                            self.write_down(worker, &new).await;
                        }
                        State::Over { end, .. } => {
                            let how = match end {
                                contract::End::Interrupted if followed.may_be_cut => {
                                    let mark = self.places.start_mark(worker);
                                    let why = match blocking(move || may_be_left(&mark)).await? {
                                        // What that means for its agent follows once it is closed.
                                        true => "",
                                        false => {
                                            " If a start breaks off, Orchard ends all that it had \
                                             started, so that can be why."
                                        }
                                    };
                                    Exit::Failed {
                                        failure: Failure::Unknown,
                                        sure: false,
                                        detail: format!(
                                            "Its start gave no clear answer, and the plugin {id} \
                                             sees no agent at work.{why}"
                                        ),
                                    }
                                }
                                _ => exit(id, end),
                            };
                            return Ok(match self.last_calls(worker, patience).await {
                                true => Some(how),
                                false => None,
                            });
                        }
                    }
                    None
                }
                Ok(Looked::Unseen { why }) => Some(("cannot see this agent now", its_words(&why))),
                Err(NoAnswer::NotStarted(why)) => {
                    let (kind, cause) = match why == NOT_AGREED {
                        true => (
                            NOT_AGREED,
                            format!(
                                "The plugin {id} has changed, so it waits for your agreement on \
                                 the Agents and plans page."
                            ),
                        ),
                        false => (
                            "cannot be started",
                            format!(
                                "Orchard cannot start the plugin {id}. {}",
                                super::sentence(&said(&why))
                            ),
                        ),
                    };
                    if told.insert(kind) {
                        let stop = match patience.room {
                            Some(_) => ". Stop still ends its closed room, and the agent with it.",
                            None => " and cannot stop it.",
                        };
                        let line = format!(
                            "{cause} Before that is settled Orchard does not see this agent{stop} \
                             What it hands in counts."
                        );
                        self.write_down(worker, &[(LogKind::Problem, &line)]).await;
                    }
                    None
                }
                Err(fault) => Some(("does not say how this agent is", fault_in_words(&fault))),
            };
            // A plugin that cannot be started at all asks the owner by itself, see `is_held`.
            let mut unseen = None;
            if let Some((what, why)) = trouble {
                blind += 1;
                let (since, began) = dark.get_or_insert_with(|| (now(), Instant::now()));
                unseen = (blind >= BLIND).then(|| OutOfSight {
                    since: *since,
                    why: format!("The plugin {id} {what}."),
                    asks: began.elapsed() >= unseen_asks,
                });
                // Also if the trouble is another one by now. Each is told once.
                if blind >= BLIND && told.insert(what) {
                    let line = format!(
                        "The plugin {id} {what}. That does not end it, and what it hands in \
                         counts. Stop it if this stays so. {why}"
                    );
                    self.write_down(worker, &[(LogKind::Problem, &line)]).await;
                }
            }
            if self.live.sees(worker, unseen) {
                self.tell_of(worker).await;
            }
            if !followed.is_sure {
                followed.is_sure = self.live.has_called(worker)
                    || self.store.has_reached(worker).await.unwrap_or(false);
                if !followed.is_sure && began.elapsed() > NO_SIGN {
                    let what = "Nobody confirmed that it started, and there was no sign of it.";
                    return Err(Refusal::new(Problem::Failed, what));
                }
            }
            if patience.wait_in_room(sleep_until(next)).await.is_none() {
                return self.look_once_more(followed, patience, run, tail).await;
            }
        }
    }

    /// Something ended the run, or its closed room ended by itself. Then no agent works any more,
    /// and only its plugin may know how it got on.
    async fn look_once_more(
        &self,
        followed: Followed<'_>,
        patience: &mut Patience<'_>,
        run: &mut PluginRun,
        mut tail: Tail,
    ) -> Reply<Option<Exit>> {
        let Some(how) = patience.room_ended() else {
            return Ok(None);
        };
        let (worker, id, look) = (followed.worker, followed.plugin, followed.look);
        if let Some(plugin) = self.plugins.get(id) {
            let looked = self.call(LOOK, move |limit| plugin.look(&look, limit));
            let Some(looked) = patience.wait(looked).await else {
                return Ok(None);
            };
            if let Ok(Looked::Seen(seen)) = looked? {
                self.store_seen(worker, &mut tail, &seen).await?;
                run.after.clone_from(&tail.after);
                if let State::Over { end, .. } = &seen.state {
                    let is_over = self.last_calls(worker, patience).await;
                    return Ok(is_over.then(|| exit(id, end)));
                }
            }
        }
        Err(Refusal::new(Problem::Failed, room_over(&how)))
    }

    /// The agent ended, and what it handed in at last can still be on its way. False if something
    /// else ended the run meanwhile, such as that.
    async fn last_calls(&self, worker: &Worker, patience: &mut Patience<'_>) -> bool {
        if patience
            .wait(sleep(fault::limit("last calls", LAST_CALLS)))
            .await
            .is_none()
        {
            return false;
        }
        let arrived = tokio::time::timeout(LONGEST_CALL, self.live.last_calls(worker));
        patience.wait(arrived).await.is_some() && patience.until.is_none()
    }
}

impl Followed<'_> {
    /// For the owner. What the agent's product says comes last, so nobody takes it for Orchard's.
    fn waits_for(&self, wish: &Wish, thread: Option<&str>) -> String {
        let (what, text) = match wish {
            Wish::Permission { text, .. } => ("for your permission", text),
            Wish::Question(question) => ("for an answer", &question.text),
        };
        let (product, title) = (&self.product, &self.title);
        let thread = thread.map(|thread| format!(" ({})", said(thread)));
        format!(
            "It waits {what}. Orchard cannot pass that on yet, so settle it in {product}, in the \
             conversation \"{title}\"{}. It asks: {}",
            thread.unwrap_or_default(),
            super::sentence(&said(text))
        )
    }
}

/// Of its program, before anybody ended it.
fn room_over(how: &str) -> String {
    format!("The program in its closed room has ended. {how}")
}

fn wish_id(wish: &Wish) -> String {
    match wish {
        Wish::Permission { id, .. } => id.to_string(),
        Wish::Question(question) => question.id.to_string(),
    }
}

fn full(path: &Path) -> Reply<FullPath> {
    own(path.to_string_lossy())
}

/// Where the agent works. The programs that Orchard found for its own sandboxes are not in it.
fn local(assignment: &Assignment, readable: &Path) -> Reply<Local> {
    let wrong = |why: String| {
        let what = format!("Orchard cannot hand this over: {why}");
        Refusal::new(Problem::Failed, what)
    };
    let own_ones = assignment.readable.iter().filter(|one| **one == readable);
    let own_ones: Vec<_> = own_ones.map(|one| full(one)).collect::<Reply<_>>()?;
    let args = assignment.mcp.args.iter().map(|arg| own(&**arg));
    let names = assignment.mcp.tools.iter().map(|name| own(&**name));
    Ok(Local {
        folder: full(&assignment.folder)?,
        scratch: full(&assignment.scratch)?,
        readable: own_ones.try_into().map_err(wrong)?,
        private: full(&assignment.private)?,
        tools: Tools {
            program: full(&assignment.mcp.program)?,
            args: args.collect::<Reply<Vec<_>>>()?.try_into().map_err(wrong)?,
            names: names
                .collect::<Reply<Vec<_>>>()?
                .try_into()
                .map_err(wrong)?,
        },
    })
}

/// The same as for a tool that Orchard starts itself, so that it means the same.
fn exit(plugin: &str, end: &contract::End) -> Exit {
    // A plugin does not say whether its tool gave a code for it.
    let failed = |failure, detail: &str| Exit::Failed {
        failure,
        sure: false,
        detail: format!(
            "The plugin {plugin} says: {}",
            super::sentence(&said(detail))
        ),
    };
    let unknown = |detail: String| Exit::Failed {
        failure: Failure::Unknown,
        sure: false,
        detail,
    };
    use contract::Failed;
    match end {
        contract::End::Completed => Exit::Finished,
        contract::End::Interrupted => {
            unknown("Something other than Orchard interrupted it.".into())
        }
        contract::End::Unknown => unknown(format!(
            "It ended, and the plugin {plugin} does not know how."
        )),
        contract::End::Failed(why) => match why {
            Failed::UsageLimit { detail, resets } => {
                let resets = resets.as_ref().map(|resets| match resets {
                    contract::Resets::At(at) => {
                        Reset::At(i64::try_from(u64::from(*at)).unwrap_or(i64::MAX))
                    }
                    contract::Resets::Said(when) => Reset::Said(said(when)),
                });
                failed(Failure::UsageLimit { resets }, detail)
            }
            Failed::SignedOut { detail } => failed(Failure::SignedOut, detail),
            Failed::PermissionDenied { detail } => failed(Failure::PermissionDenied, detail),
            Failed::Refusal { detail } => failed(Failure::Refusal, detail),
            Failed::Connection { detail } => failed(Failure::Connection, detail),
            Failed::Unknown { detail } => failed(Failure::Unknown, detail),
        },
    }
}

/// Its schema has no place for a code of the tool, so the owner must not read it as certain.
#[test]
fn no_reason_of_a_plugin_is_sure() {
    use serde_json::json;
    let limit = Failure::UsageLimit { resets: None };
    for (because, expected) in [
        ("usage_limit", limit),
        ("signed_out", Failure::SignedOut),
        ("permission_denied", Failure::PermissionDenied),
        ("refusal", Failure::Refusal),
        ("connection", Failure::Connection),
        ("unknown", Failure::Unknown),
    ] {
        let end = json!({ "is": "failed", "because": because, "detail": "No", "resets": null });
        let end: contract::End = serde_json::from_value(end).unwrap();
        let failed = Exit::Failed {
            failure: expected,
            sure: false,
            detail: "The plugin workshop says: No.".into(),
        };
        assert_eq!(exit("workshop", &end), failed, "{because}");
    }
    for is in ["interrupted", "unknown"] {
        let end: contract::End = serde_json::from_value(json!({ "is": is })).unwrap();
        let ended = exit("workshop", &end);
        assert!(
            matches!(ended, Exit::Failed { sure: false, .. }),
            "{ended:?}"
        );
    }
}
