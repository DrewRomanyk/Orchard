//! The owner writes to an agent at work without stopping it. Their words are kept and wait like all others.
//! Then Orchard tells the run on screen that something waits, and the agent takes it with `take_messages`.
//! So no words go around the store: nobody gets them twice, and the owner can change them, take them back
//! or interrupt with them until an agent has them. See decision 008.

use std::{
    collections::BTreeMap,
    sync::{Arc, Weak},
};

use orchard_runner::{Became, OwnerWords, Run, Steered};
use orchard_store::{Tap, Worker};

use super::{
    Orchard, Reply, SPACE, fault, lock,
    owner::outdated,
    runs::{Key, Live, key, now},
    sentence,
    show::moment,
};
use crate::types::{Hears, Problem, Refusal};

/// All that the agent hears. It has no word of the owner's, because those come with `take_messages`.
pub const SOMETHING_WAITS: &str = "The owner wrote to you while you work. This is from Orchard. Call \
    take_messages now, before your next step, and follow it as you do with every message there. Then go on \
    with your work.";

/// How a run at work can be told that something waits for it.
#[derive(Default)]
pub(super) enum Ear {
    /// Its agent has not begun. It takes its messages before it does anything.
    #[default]
    Before,
    /// Its process begins right now, and can have taken its messages already. What it should hear waits
    /// here until it can be told.
    Begins(Option<OwnerWords>),
    /// Weak, because whoever watches the run decides how long it is kept.
    Open(Weak<Run>),
    /// Why not, in one sentence.
    Closed(String),
}

impl Ear {
    fn is_closed(&self) -> Option<String> {
        match self {
            Self::Closed(why) => Some(why.clone()),
            // It can go on for a while, for example with words that came right before its result.
            Self::Open(run) if run.upgrade().is_none_or(|run| !run.takes_words()) => {
                Some(HEARS_NO_MORE.into())
            }
            Self::Before | Self::Begins(_) | Self::Open(_) => None,
        }
    }
}

#[derive(Default)]
pub(super) struct Hearing {
    ear: Ear,
    /// Each time that it was told and nobody refused that: when, in Unix milliseconds, and by which tap.
    out: Vec<(i64, String)>,
    /// When the newest try did not reach it, and why. What went out before that still did.
    not: Option<(i64, String)>,
}

impl Hearing {
    fn on_page(&self) -> Hears {
        Hears {
            why_not: self.ear.is_closed(),
            told_at: self.out.last().map(|(at, _)| moment(*at)),
            not_told: self.not.as_ref().map(|(_, why)| why.clone()),
            not_told_at: self.not.as_ref().map(|(at, _)| moment(*at)),
        }
    }

    /// Returns whether nothing newer is on its way. Refusals can come in any order, and the newest try counts.
    fn is_refused(&mut self, tap: &str, why: String) -> bool {
        let is_newest = self.out.last().is_some_and(|(_, one)| one == tap);
        let was = self.out.iter().position(|(_, one)| one == tap);
        if let Some((at, _)) = was.map(|i| self.out.remove(i))
            && is_newest
            && self.not.as_ref().is_none_or(|(newer, _)| *newer < at)
        {
            self.not = Some((at, why));
        }
        is_newest
    }
}

/// It can go on for long after that, so nobody says that it ends.
const HEARS_NO_MORE: &str = "The agent takes no more messages in this run.";

impl Live {
    pub(super) fn ear(&self, worker: &Worker, ear: Ear) {
        if let Some(one) = lock(&self.0).get_mut(&key(worker)) {
            one.told.ear = ear;
        }
    }

    /// Its process begins now. A reason why it hears nothing stays.
    pub(super) fn can_hear_soon(&self, worker: &Worker) {
        if let Some(one) = lock(&self.0).get_mut(&key(worker))
            && matches!(one.told.ear, Ear::Before)
        {
            one.told.ear = Ear::Begins(None);
        }
    }

    /// From now on it can be told while it works.
    pub(super) fn opens(&self, worker: &Worker, run: &Arc<Run>) {
        if let Some(one) = lock(&self.0).get_mut(&key(worker))
            && let Ear::Begins(waits) = &mut one.told.ear
        {
            let words = waits.take();
            one.told.ear = Ear::Open(Arc::downgrade(run));
            if let Some(words) = words {
                let tap = words.id.clone();
                if !run.steer(words) {
                    one.told.is_refused(&tap, HEARS_NO_MORE.into());
                }
            }
        }
    }

    /// Why this run cannot be told anything while it works.
    fn is_deaf(&self, worker: &Worker) -> Option<String> {
        let live = lock(&self.0);
        let Some(one) = live.get(&key(worker)) else {
            return Some(
                "Orchard does not look after this agent any more. It is about to end.".into(),
            );
        };
        one.told.ear.is_closed()
    }

    /// The words are kept already. If this run cannot be told any more, they wait.
    fn tell(&self, worker: &Worker, tap: &str, at: i64) {
        let mut live = lock(&self.0);
        let Some(one) = live.get_mut(&key(worker)) else {
            return;
        };
        let words = OwnerWords {
            id: tap.into(),
            text: SOMETHING_WAITS.into(),
        };
        let is_out = match &mut one.told.ear {
            Ear::Before => true,
            Ear::Begins(waits) => {
                // The one before never went out. This one says the same, and later.
                if let Some(before) = waits.replace(words) {
                    one.told.out.retain(|(_, tap)| *tap != before.id);
                }
                true
            }
            Ear::Open(run) => run.upgrade().is_some_and(|run| run.steer(words)),
            Ear::Closed(_) => false,
        };
        if is_out {
            one.told.out.push((at, tap.into()));
            one.told.not = None;
        } else {
            one.told.not = Some((at, HEARS_NO_MORE.into()));
        }
    }

    /// Returns whether that is news for the owner. A refusal of an earlier time is none, because an agent that
    /// was told since gets everything that waits.
    pub(super) fn heard(&self, worker: &Worker, steered: Steered) -> bool {
        let mut live = lock(&self.0);
        let Some(one) = live.get_mut(&key(worker)) else {
            return false;
        };
        match steered.became {
            Became::Refused(why) => one.told.is_refused(&steered.id, sentence(&why)),
            Became::Got => false,
        }
    }

    /// For the page: the runs that this Host looks after.
    pub(super) fn all_hear(&self) -> BTreeMap<Key, Hears> {
        let live = lock(&self.0);
        let all = live.iter();
        all.map(|(key, one)| (key.clone(), one.told.on_page()))
            .collect()
    }

    pub(super) fn hears(&self, phase: &str, generation: i64) -> Option<Hears> {
        let live = lock(&self.0);
        let one = live.get(&(phase.to_owned(), generation))?;
        Some(one.told.on_page())
    }
}

/// Whether a tap wants its words to be told to the agent at work.
pub(super) fn steers(
    steer: Option<bool>,
    interrupt: Option<bool>,
    working: bool,
    has_words: bool,
) -> Reply<bool> {
    if steer != Some(true) {
        return Ok(false);
    }
    if interrupt == Some(true) {
        let why = "An agent can go on with its work or be interrupted, and not both.";
        return Err(Refusal::new(Problem::Invalid, why));
    }
    if !has_words {
        let why = "Write what the agent should know.";
        return Err(Refusal::new(Problem::Invalid, why));
    }
    if !working {
        return Err(outdated("No agent is at work here now."));
    }
    Ok(true)
}

impl Orchard {
    /// Before a tap that steers, so that a way which the owner chose is refused and never becomes another
    /// one. `generation` is the run on screen.
    pub(super) async fn can_steer(&self, tap: Tap<'_>, phase: &str, generation: i64) -> Reply<()> {
        if self.store.was_made(tap).await? {
            return Ok(());
        }
        let worker = at_work(phase, generation);
        let account = self.account_of(&worker).await?;
        let cannot = self.account_on_page(&account.id).await?.cannot.steer;
        match cannot.or_else(|| self.live.is_deaf(&worker)) {
            Some(why) => Err(Refusal::new(Problem::Blocked, why)),
            None => Ok(()),
        }
    }

    /// After the words were kept, and only then.
    pub(super) fn tell_agent(&self, tap: Tap<'_>, phase: &str, generation: i64) {
        fault::point("words kept");
        self.live
            .tell(&at_work(phase, generation), tap.request, now());
    }
}

fn at_work(phase: &str, generation: i64) -> Worker {
    Worker {
        space: SPACE.into(),
        phase: phase.into(),
        generation,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn told(id: &str, why: &str) -> Steered {
        Steered {
            id: id.into(),
            became: Became::Refused(why.into()),
        }
    }

    #[test]
    fn an_agent_that_has_not_begun_gets_what_waits_and_one_that_ended_says_so() {
        let (live, one) = (Live::default(), at_work("a", 1));
        assert!(live.is_deaf(&one).is_some());
        assert!(live.hears("a", 1).is_none());
        let _told = live.add(&one);
        assert_eq!(live.is_deaf(&one), None);
        live.tell(&one, "first", 1000);
        let hears = live.hears("a", 1).unwrap();
        assert_eq!((hears.why_not, hears.not_told), (None, None));
        assert!(hears.told_at.is_some());
        // Its run is gone, although nobody removed it here yet.
        live.ear(&one, Ear::Open(Weak::new()));
        assert_eq!(live.is_deaf(&one).as_deref(), Some(HEARS_NO_MORE));
        live.tell(&one, "second", 2000);
        let hears = live.hears("a", 1).unwrap();
        assert_eq!(hears.not_told.as_deref(), Some(HEARS_NO_MORE));
        // The first one is still on its way.
        assert_eq!(hears.told_at, Some(moment(1000)));
        assert_eq!(hears.not_told_at, Some(moment(2000)));
        live.ear(&one, Ear::Closed("Its room is closed.".into()));
        assert_eq!(live.is_deaf(&one).as_deref(), Some("Its room is closed."));
    }

    #[test]
    fn only_the_last_time_says_whether_the_agent_was_told() {
        let (live, one) = (Live::default(), at_work("a", 1));
        let _told = live.add(&one);
        live.tell(&one, "first", 1000);
        live.tell(&one, "second", 2000);
        assert!(!live.heard(&one, told("first", "It was over")));
        assert_eq!(live.hears("a", 1).unwrap().not_told, None);
        assert!(live.heard(&one, told("second", "It was over")));
        let hears = live.hears("a", 1).unwrap();
        assert_eq!(hears.not_told.as_deref(), Some("It was over."));
        // Both were refused, so nothing is on its way.
        assert_eq!(hears.told_at, None);
        assert_eq!(hears.not_told_at, Some(moment(2000)));
        // Once it can be told again, it gets all that waits.
        live.tell(&one, "third", 3000);
        let hears = live.hears("a", 1).unwrap();
        assert_eq!((hears.not_told, hears.not_told_at), (None, None));
        assert_eq!(hears.told_at, Some(moment(3000)));
    }

    #[test]
    fn a_refusal_takes_nothing_from_what_went_out_before() {
        let (live, one) = (Live::default(), at_work("a", 1));
        let _told = live.add(&one);
        live.tell(&one, "first", 1000);
        live.tell(&one, "second", 2000);
        assert!(live.heard(&one, told("second", "It was over")));
        let hears = live.hears("a", 1).unwrap();
        assert_eq!(hears.told_at, Some(moment(1000)));
        assert_eq!(hears.not_told_at, Some(moment(2000)));
        assert_eq!(hears.not_told.as_deref(), Some("It was over."));
    }

    #[test]
    fn whichever_refusal_comes_last_both_messages_were_not_delivered() {
        for order in [["first", "second"], ["second", "first"]] {
            let (live, one) = (Live::default(), at_work("a", 1));
            let _told = live.add(&one);
            live.tell(&one, "first", 1000);
            live.tell(&one, "second", 2000);
            for tap in order {
                live.heard(&one, told(tap, "It was over"));
            }
            let hears = live.hears("a", 1).unwrap();
            assert_eq!(hears.told_at, None);
            assert_eq!(hears.not_told_at, Some(moment(2000)), "{order:?}");
        }
    }

    #[test]
    fn what_never_went_out_is_not_on_its_way() {
        let (live, one) = (Live::default(), at_work("a", 1));
        let _told = live.add(&one);
        live.ear(&one, Ear::Begins(None));
        live.tell(&one, "first", 1000);
        live.tell(&one, "second", 2000);
        assert!(live.heard(&one, told("second", "It was over")));
        let hears = live.hears("a", 1).unwrap();
        assert_eq!(hears.told_at, None);
        assert_eq!(hears.not_told_at, Some(moment(2000)));
    }

    #[test]
    fn a_tap_steers_only_with_words_for_an_agent_at_work() {
        let is = |steer, interrupt, working, words| steers(steer, interrupt, working, words);
        assert!(matches!(is(None, Some(true), true, true), Ok(false)));
        assert!(matches!(is(Some(true), None, true, true), Ok(true)));
        assert!(is(Some(true), Some(true), true, true).is_err());
        assert!(is(Some(true), None, false, true).is_err());
        assert!(is(Some(true), None, true, false).is_err());
    }
}
