//! Starts what the owner approved to start by itself. Everything that a tap on Start compares is
//! looked at here right before, and the store looks again. See decision 003.

use std::{
    collections::BTreeMap,
    sync::{Arc, Mutex},
    time::Duration,
};

use orchard_core::{Budget, handoff::Blocked};
use orchard_store::{
    self as store, AccountView, ByItself, Order, Tap, TaskView, ToContinue, ToStart,
};

use tokio::time::Instant;

use super::{
    Orchard, Reply, SPACE,
    asks::For,
    disk_room::Taken,
    fault,
    first::StartedBy,
    lock,
    owner::{outdated, refused},
    runs::now,
    show,
};
use crate::types::*;

/// A limit or a repository that comes back tells nobody.
const AGAIN: Duration = Duration::from_secs(60);

/// Orchard needs a moment after each worker, and nobody has to hear of that.
const SETTLES: Duration = Duration::from_secs(15);

impl Orchard {
    pub(super) async fn start_what_is_approved(self) {
        let mut closing = self.closing.subscribe();
        let mut looked = now();
        loop {
            looked = self.tell_of_resets(looked).await;
            self.start_approved().await;
            let settles = |since: &Instant| since.elapsed() < SETTLES;
            let again = match lock(&self.unconfirmed).values().any(settles) {
                true => SETTLES,
                false => AGAIN,
            };
            let reset = self.until_a_reset().await.unwrap_or(again);
            tokio::select! {
                () = self.maybe_free.notified() => {}
                () = tokio::time::sleep(again.min(reset)) => {}
                _ = closing.wait_for(|closing| *closing) => return,
            }
        }
    }

    /// How long it is until a limit resets, or until something goes on after that. The page names both
    /// moments.
    async fn until_a_reset(&self) -> Option<Duration> {
        let next = self.store.next_after_a_limit(SPACE).await;
        let next = next.unwrap_or_else(|error| {
            eprintln!("When a limit resets is not known: {error}");
            None
        });
        let wait = next?.saturating_mul(1000).saturating_sub(now());
        Some(Duration::from_millis(wait.max(1).unsigned_abs()))
    }

    /// Work that waits for a reset to ask its owner has to ask then, and nothing else changes at that
    /// moment. `since` and the result are in Unix milliseconds.
    async fn tell_of_resets(&self, since: i64) -> i64 {
        let until = now();
        match (self
            .store
            .tasks_with_a_reset(SPACE, since / 1000, until / 1000))
        .await
        {
            Ok(tasks) => {
                self.tasks_changed(tasks);
                until
            }
            Err(error) => {
                eprintln!("Which limits reset is not known: {error}");
                since
            }
        }
    }

    fn tasks_changed(&self, tasks: Vec<String>) {
        if !tasks.is_empty()
            && let Some(outside) = self.outside.get()
        {
            outside.feed.changed(Changed {
                tasks,
                ..Changed::default()
            });
        }
    }

    async fn start_approved(&self) {
        let found = match self.store.to_start(SPACE).await {
            Ok(found) => found,
            Err(error) => return eprintln!("What may start by itself is not known: {error}"),
        };
        let awaited = match self.store.to_continue(SPACE).await {
            Ok(awaited) => awaited,
            Err(error) => return eprintln!("What may go on by itself is not known: {error}"),
        };
        let limited = match self.store.to_go_on(SPACE).await {
            Ok(limited) => limited,
            Err(error) => return eprintln!("What goes on after a limit is not known: {error}"),
        };
        lock(&self.unconfirmed).retain(|phase, _| {
            found.iter().any(|one| one.phase == *phase)
                || limited.iter().any(|one| one.phase == *phase)
        });
        lock(&self.asked_in_vain).retain(|phase, _| limited.iter().any(|one| one.phase == *phase));
        let stuck = Arc::new(Mutex::new(BTreeMap::new()));
        // Side by side, so that one slow repository holds up no other task.
        let starts = found.into_iter().map(|one| {
            let stuck = stuck.clone();
            self.spawn(|orchard| async move {
                if let Err(why) = orchard.start_one(&one).await {
                    lock(&stuck).insert(one.phase, (one.task, why.message));
                }
            })
        });
        let goes_on = awaited.into_iter().map(|one| {
            let stuck = stuck.clone();
            self.spawn(|orchard| async move {
                if let Err(why) = orchard.continue_one(&one).await {
                    lock(&stuck).insert(one.phase, (one.task, why.message));
                }
            })
        });
        let limited = limited.into_iter().map(|one| {
            let stuck = stuck.clone();
            self.spawn(|orchard| async move {
                if let Err(why) = orchard.go_on_one(&one).await {
                    lock(&stuck).insert(one.phase, (one.task, why.message));
                }
            })
        });
        let all = starts.chain(goes_on).chain(limited);
        for one in all.collect::<Vec<_>>() {
            let _ = one.await;
        }
        if self.is_closing() {
            return;
        }
        let stuck = std::mem::take(&mut *lock(&stuck));
        let before = std::mem::replace(&mut *lock(&self.stuck), stuck.clone());
        let differs = |(phase, one): &(&String, &(String, String))| {
            before.get(*phase) != Some(*one) || stuck.get(*phase) != Some(*one)
        };
        let tasks = before.iter().chain(&stuck).filter(differs);
        self.tasks_changed(tasks.map(|(_, (task, _))| task.clone()).collect());
    }

    async fn start_one(&self, one: &ToStart) -> Reply<()> {
        let account = self.account(&one.account).await?;
        may_use(one, &account)?;
        let (view, position) = self.phase_in_task(&one.phase).await?;
        // Before the tool, so that it is not asked for nothing again and again.
        if !self.has_settled(&one.phase, view.phases[position].blocked)? {
            return Ok(());
        }
        self.may_go_on(&view, &one.account)?;
        let room = self.disk_for_start(&view.summary.project).await?;
        if one.follows > 0 {
            return self.follow_one(one, &account, room).await;
        }
        // Before the tool, so that it is not asked for nothing again and again.
        self.is_known_to_have(&account, &one.asks).await?;
        let by = StartedBy::Itself;
        let head = self.look_before_first(&one.phase, &one.account, by).await?;
        self.can_ask(&account, &one.asks, For::Start).await?;
        let _turn = self.owner_turn.lock().await;
        if self.is_closing() {
            return Ok(());
        }
        let ready = self.ready_to_start(&one.phase, &one.account, head).await?;
        // A merge can have come since it was looked at.
        self.has_its_merges(&ready.view, ready.position, &ready.base, None)
            .await?;
        let order = Order {
            publication: (ready.view.summary.publication.as_ref()).map_or(0, |p| p.number),
            ..self.order(
                &ready.account,
                0,
                ready.view.summary.plan.version,
                &one.asks,
            )
        };
        self.hand_to(one, &ready.base, order, room).await
    }

    /// False while Orchard still cleans up after the last worker. If that takes long, it is an error with
    /// the reason, because then only the owner can end it.
    pub(super) fn has_settled(&self, phase: &str, blocked: Option<Blocked>) -> Reply<bool> {
        let mut waits = lock(&self.unconfirmed);
        let Some(why) = blocked else {
            waits.remove(phase);
            return Ok(true);
        };
        let since = *waits.entry(phase.to_owned()).or_insert_with(Instant::now);
        match since.elapsed() < SETTLES {
            true => Ok(false),
            false => Err(Refusal::new(Problem::Blocked, show::blocked(why))),
        }
    }

    /// The same for a phase that had a worker. It goes on from its save, on what the owner chose.
    async fn follow_one(&self, one: &ToStart, account: &AccountView, room: Taken) -> Reply<()> {
        self.is_known_to_have(account, &one.asks).await?;
        if let Some(why) = self.just_said_no(&one.account) {
            return Err(Refusal::new(Problem::Blocked, why));
        }
        let (view, position) = self.phase_in_task(&one.phase).await?;
        let attempt = self.attempt(&view, StartedBy::Itself);
        self.look_before_start(&view, &attempt).await?;
        self.goes_on_with_its_merges(&view, position, one).await?;
        self.ask_right_now(&one.account).await?;
        self.can_ask(account, &one.asks, For::Start).await?;
        let _turn = self.owner_turn.lock().await;
        if self.is_closing() {
            return Ok(());
        }
        let account = self.usable(&one.account).await?;
        let (view, position) = self.phase_in_task(&one.phase).await?;
        self.goes_on_with_its_merges(&view, position, one).await?;
        let publication = view.summary.publication.as_ref().map_or(0, |p| p.number);
        let order = self.order(&account, publication, view.summary.plan.version, &one.asks);
        self.hand_to(one, "", order, room).await
    }

    async fn goes_on_with_its_merges(
        &self,
        view: &TaskView,
        position: usize,
        one: &ToStart,
    ) -> Reply<()> {
        let seen = one.without.as_deref();
        match &view.phases[position].base {
            Some(base) => self.has_its_merges(view, position, base, seen).await,
            None => Ok(()),
        }
    }

    /// Call this under the owner's turn. `base` is for the first worker of a task.
    async fn hand_to(&self, one: &ToStart, base: &str, order: Order<'_>, room: Taken) -> Reply<()> {
        let account = order.account.to_owned();
        let who = self.mark_of(&account);
        if one.again {
            fault::point("try is due");
        }
        let handed = (self.store).start_approved(SPACE, &one.phase, base, order, who.as_deref());
        let handed = match handed.await? {
            Ok(handed) => handed,
            // A check, a result or the yes is another one than a moment ago. The next look finds what
            // is due then.
            Err(store::Refusal::Outdated | store::Refusal::Handoff(Blocked::AskOwner))
                if one.again =>
            {
                return Ok(());
            }
            // The owner paused the project since this was found, or a worker ended a moment ago. It
            // waits, and the next look says if that takes long.
            Err(store::Refusal::Handoff(
                Blocked::Paused | Blocked::NotStopped | Blocked::EditsNotKept,
            )) => return Ok(()),
            Err(why) => return Err(refused(why)),
        };
        if one.again {
            fault::point("tried again");
        }
        self.launch_with(handed.worker, account, who, Some(room));
        Ok(())
    }

    /// The news came that the agent of a phase waited for. Its account goes on, if work may start by
    /// itself there.
    async fn continue_one(&self, one: &ToContinue) -> Reply<()> {
        let account = self.usable(&one.account).await?;
        may_spend(&account)?;
        let project = self.task_view(&one.task).await?.summary.project;
        let room = self.disk_for_start(&project).await?;
        self.is_known_to_have(&account, &one.asks).await?;
        self.ask_before_start(&one.account).await?;
        self.can_ask(&account, &one.asks, For::Start).await?;
        let _turn = self.owner_turn.lock().await;
        if self.is_closing() {
            return Ok(());
        }
        let view = self.task_view(&one.task).await?;
        let publication = view.summary.publication.as_ref().map_or(0, |p| p.number);
        let order = self.order(&account, publication, view.summary.plan.version, &one.asks);
        let old = store::Worker {
            space: SPACE.into(),
            phase: one.phase.clone(),
            generation: one.generation,
        };
        let who = self.tools.who(&account.id);
        let handed = match self.store.continue_awaited(&old, order).await? {
            Ok(handed) => handed,
            // It goes on once these are over, or somebody else was faster. Nothing is wrong.
            Err(store::Refusal::Outdated)
            | Err(store::Refusal::Handoff(
                Blocked::Paused | Blocked::NotStopped | Blocked::EditsNotKept,
            )) => return Ok(()),
            Err(store::Refusal::Handoff(Blocked::AskOwner)) => {
                let why = format!("Nothing starts by itself on {}.", account.name);
                return Err(Refusal::new(Problem::Blocked, why));
            }
            Err(why) => return Err(refused(why)),
        };
        fault::point("went on");
        self.launch_with(handed.worker, account.id, who, Some(room));
        Ok(())
    }

    /// The store ends an approval at the start if it was for somebody else, or for other settings of
    /// an account that is paid by use. This says so before.
    pub(super) fn why_not_as_approved(
        &self,
        one: &ToStart,
        account: &AccountView,
    ) -> Option<String> {
        let now = self.mark_of(&account.id);
        if one.signed_in == now {
            return None;
        }
        let name = &account.name;
        if one.signed_in.is_none() {
            return Some(format!(
                "Orchard does not know whom {name} worked for then, so it asks you again."
            ));
        }
        Some(match account.by_use {
            Some(_) => format!("{name} was changed since you approved this, so it asks you again."),
            None => format!(
                "Another person is signed in to {name} than when you approved this, so it asks you \
                 again."
            ),
        })
    }

    /// The tap is for the person whom the page knew. Ask the tool first, so that this is about who
    /// is signed in now. From here on pass on `shown`: whoever a second look finds was never on
    /// screen. For an account of a plugin it is about the confirmation that was on screen, because that
    /// names who is signed in there.
    pub(super) fn same_person(&self, account: &str, shown: &Option<String>) -> Reply<()> {
        if self.mark_of(account) == *shown {
            return Ok(());
        }
        if let Some(known) = self.of_plugin(account) {
            return Err(outdated(match known.holds {
                true => "You confirmed this account again since this page showed it.",
                false => "You took back your yes to this account since this page showed it.",
            }));
        }
        if shown.is_some() {
            return Err(outdated("Another person is signed in to this account now."));
        }
        // A page from before an update never says whom it knew.
        let why = "This page does not know who is signed in to this account. Load it again.";
        Err(Refusal::new(Problem::Outdated, why))
    }

    /// Who pays for what the owner's tap lets start by itself. The caller adds the rest that was on
    /// screen.
    pub(super) async fn by_itself<'a>(
        &self,
        tap: Tap<'_>,
        account: &'a str,
        signed_in: &'a Option<String>,
        asks: &'a store::Asks,
    ) -> Reply<ByItself<'a>> {
        let view = self.account(account).await?;
        // The same tap again only shows what it did.
        if !self.store.was_made(tap).await? {
            self.same_person(account, signed_in)?;
        }
        Ok(ByItself {
            account,
            phases: &[],
            policy: self.policy(&view),
            signed_in: signed_in.as_deref(),
            before: store::StartsShown::default(),
            asks,
            pause: store::PauseShown::default(),
            keep: false,
            starts_from: "",
            tries: 0,
        })
    }
}

/// What keeps an account from starting this, as far as the store knows.
pub(super) fn may_use(one: &ToStart, account: &AccountView) -> Reply<()> {
    if one.limited {
        let why = format!("{} has reached its limit for now.", account.name);
        return Err(Refusal::new(Problem::Blocked, why));
    }
    match account.budget {
        // One run that the owner asked for, as with a tap on Continue.
        Budget::NotSet if one.answers => Ok(()),
        _ => may_spend(account),
    }
}

pub(super) fn may_spend(account: &AccountView) -> Reply<()> {
    match account.budget {
        Budget::NotSet => {
            let why = format!(
                "Decide first what {} may spend. Until then nothing starts by itself on it.",
                account.name
            );
            Err(Refusal::new(Problem::Blocked, why))
        }
        Budget::Spent => {
            let why = format!(
                "{} has used up what you allowed. Allow it more under Agents and plans. Until then \
                 nothing starts by itself on it.",
                account.name
            );
            Err(Refusal::new(Problem::Blocked, why))
        }
        Budget::NoLimit | Budget::Left => Ok(()),
    }
}
