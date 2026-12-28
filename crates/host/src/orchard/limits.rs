//! What follows once a run on a task ended at the usage limit of its account, as the owner chose it.
//! What may follow is decided in the core and in the store. See decision 003.

use orchard_core::{
    handoff::Blocked,
    limit::{self, No, Over, Starts, Step},
};
use orchard_store::{
    self as store, AccountView, NewLimitChoice, NextAfterLimit, Tap, ToGoOn, WhyAsks,
};

use super::{
    Orchard, Reply, SPACE,
    asks::{self, For},
    beforehand::may_spend,
    fault, lock,
    owner::{did, refused},
    show,
};
use crate::types::*;

fn as_ruled(account: &AccountView) -> limit::Account {
    limit::Account {
        kind: account.kind,
        by_use: account.by_use.is_some(),
        plugin: account.plugin.is_some(),
        budget: account.budget,
        balanced: account.balanced,
    }
}

fn asks_because(why: &str) -> String {
    format!("It asks you, because {why}.")
}

fn step(step: LimitStep) -> Step {
    match step {
        LimitStep::Reset => Step::Reset,
        LimitStep::Lighter => Step::Lighter,
        LimitStep::Backup => Step::Backup,
    }
}

fn step_shown(step: Step) -> LimitStep {
    match step {
        Step::Reset => LimitStep::Reset,
        Step::Lighter => LimitStep::Lighter,
        Step::Backup => LimitStep::Backup,
    }
}

/// The choice of one account beside what the owner could choose for it. `all` are the accounts of the
/// space.
pub fn choice(account: &AccountView, all: &[AccountView]) -> LimitChoice {
    let from = as_ruled(account);
    let locked = limit::may_choose(from).err();
    let others = all.iter().filter(|_| locked.is_none());
    let others = others.filter(|one| one.id != account.id).map(|one| {
        let may = limit::backup(from, as_ruled(one));
        LimitBackup {
            account_id: one.id.clone(),
            taps: may == Ok(Starts::WithATap),
            why_not: may.err().map(|no: No| no.words().into()),
        }
    });
    let chosen = account.at_limit.as_ref();
    let ended = chosen.and_then(|one| one.ended);
    LimitChoice {
        number: chosen.map_or(0, |one| one.number),
        holds: chosen.is_some() && ended.is_none(),
        backups: others.collect(),
        locked: locked.map(|no| no.words().into()),
        step: chosen.map(|one| step_shown(one.step)),
        account_id: chosen.map(|one| one.onto.clone()),
        asks: chosen.and_then(|one| asks::shown(&one.asks)),
        at: chosen.map(|one| show::moment(one.at)),
        // What the owner took back needs no words.
        ended: ended
            .filter(|why| *why != Over::TakenBack)
            .map(|why| asks_because(why.words())),
    }
}

/// What the page says at the phase.
pub fn after(one: &store::AfterLimitView, stuck: Option<String>) -> AfterLimit {
    let (next, at, says) = match one.next {
        NextAfterLimit::GoesOn(0) => (NextAtLimit::GoesOn, None, None),
        NextAfterLimit::GoesOn(at) => (NextAtLimit::GoesOn, Some(show::moment(at * 1000)), None),
        NextAfterLimit::Taps => (NextAtLimit::Taps, None, None),
        NextAfterLimit::Asks(why) => (NextAtLimit::Asks, None, Some(why_asks(why))),
    };
    AfterLimit {
        generation: one.generation,
        next,
        step: step_shown(one.step),
        account_id: one.account.clone(),
        asks: asks::shown(&one.asks),
        at,
        says,
        stuck: stuck.filter(|_| next == NextAtLimit::GoesOn),
    }
}

pub fn why_asks(why: WhyAsks) -> String {
    asks_because(match why {
        WhyAsks::Wanted => "you wanted that",
        WhyAsks::Over(why) => why.words(),
        WhyAsks::Rule(why) => why.words(),
        WhyAsks::Changed => "the design or the work before it changed",
    })
}

impl Orchard {
    pub(super) async fn choose_at_limit(
        &self,
        owner: &str,
        account: &str,
        set: SetAtLimit,
    ) -> Reply<()> {
        let tap = Tap {
            space: SPACE,
            owner,
            request: set.request_id.as_str(),
        };
        let then = set.then.as_ref();
        let asks = asks::asked(then.and_then(|then| then.asks.as_ref()));
        if let Some(then) = then {
            self.can_ask_later(tap, &then.account_id, &asks).await?;
        }
        let _turn = self.owner_turn.lock().await;
        let mut new = None;
        if let Some(then) = then {
            if !self.store.was_made(tap).await? {
                // Whom they work for is part of the yes, so both tools have to have said it.
                self.usable(account).await?;
                self.usable(&then.account_id).await?;
                self.same_person(account, &then.signed_in)?;
                self.same_person(&then.account_id, &then.theirs)?;
            }
            new = Some(NewLimitChoice {
                step: step(then.step),
                onto: &then.account_id,
                asks: &asks,
                person: then.signed_in.as_deref(),
                onto_person: then.theirs.as_deref(),
            });
        }
        let shown = store::StartsShown {
            number: set.number,
            holds: set.holds,
        };
        did(self.store.choose_at_limit(tap, account, shown, new).await?)?;
        self.changed();
        Ok(())
    }

    /// The run ended at a limit, and the owner chose beforehand that it goes on like this.
    pub(super) async fn go_on_one(&self, one: &ToGoOn) -> Reply<()> {
        let account = self.usable(&one.account).await?;
        may_spend(&account)?;
        let (view, position) = self.phase_in_task(&one.phase).await?;
        // Before the tool, so that it is not asked for nothing again and again.
        if !self.has_settled(&one.phase, view.phases[position].blocked)? {
            return Ok(());
        }
        let room = self.disk_for_start(&view.summary.project).await?;
        if let Err(why) = self.is_known_to_have(&account, &one.asks).await {
            return self.has_it_no_more(one, why).await;
        }
        self.ask_before_start(&one.account).await?;
        if let Err(why) = self.can_ask(&account, &one.asks, For::Start).await {
            return self.has_it_no_more(one, why).await;
        }
        let _turn = self.owner_turn.lock().await;
        if self.is_closing() {
            return Ok(());
        }
        let account = self.usable(&one.account).await?;
        let view = self.task_view(&one.task).await?;
        let publication = view.summary.publication.as_ref().map_or(0, |p| p.number);
        let order = self.order(&account, publication, view.summary.plan.version, &one.asks);
        let who = self.mark_of(&account.id);
        fault::point("limit is over");
        let handed = self
            .store
            .go_on_after_limit(SPACE, one, order, who.as_deref());
        let handed = match handed.await? {
            Ok(handed) => handed,
            // Somebody else was faster, the owner took it back, or another person is signed in. The page
            // says what holds now.
            Err(store::Refusal::Outdated | store::Refusal::Handoff(Blocked::AskOwner)) => {
                self.changed();
                return Ok(());
            }
            Err(store::Refusal::Handoff(
                Blocked::Paused | Blocked::NotStopped | Blocked::EditsNotKept,
            )) => return Ok(()),
            Err(why) => return Err(refused(why)),
        };
        fault::point("went on after a limit");
        self.launch_with(handed.worker, account.id, who, Some(room));
        Ok(())
    }

    /// The tool does not take what the owner named. Nothing else takes its place, and they are asked. After
    /// a reset it is only what that run asked for, and the choice named nothing.
    async fn has_it_no_more(&self, one: &ToGoOn, why: Refusal) -> Reply<()> {
        if one.step == Step::Reset || why.error != Problem::Blocked {
            return Err(why);
        }
        self.store.limit_model_gone(one.choice).await?;
        lock(&self.stuck).remove(&one.phase);
        self.changed();
        Ok(())
    }
}
