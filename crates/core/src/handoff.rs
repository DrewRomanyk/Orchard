//! When another worker may take over a phase.

use crate::Disposition;

/// What the Host knows about a fenced worker.
#[derive(Clone, Copy, Debug)]
pub struct Fenced {
    /// An action may or may not have happened.
    pub unknown_outcome: bool,
    /// It could reach outside without the Host, so the Host cannot know all it did.
    pub own_logins: bool,
    pub stopped: bool,
    /// A person looked at what it did after it stopped.
    pub reviewed: bool,
    /// The Host already started as many without asking as it may.
    pub automatic: bool,
}

/// How often a question may start a project's Lead before the owner does something there.
pub const LEAD_STARTS: i64 = 10;

/// Who wants the next worker, from the Host's own knowledge.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Asker {
    Owner,
    Host,
}

/// What a Lead is doing. It has no result, so an ordinary end leaves it idle.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum LeadStatus {
    Idle,
    Working,
    Stopped,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Blocked {
    /// Policy forbids this run even if the owner asks.
    Denied,
    UnknownOutcome,
    NotStopped,
    NotReviewed,
    AskOwner,
}

/// `policy` is dispatch policy's answer for whoever is asking. `by_owner` is true if that is
/// the owner. The blockers a person must look into come before asking the owner to continue.
pub fn may_replace(old: Fenced, policy: Disposition, by_owner: bool) -> Result<(), Blocked> {
    if policy == Disposition::Block {
        Err(Blocked::Denied)
    } else if old.unknown_outcome {
        Err(Blocked::UnknownOutcome)
    } else if old.own_logins && !old.stopped {
        Err(Blocked::NotStopped)
    } else if old.own_logins && !old.reviewed {
        Err(Blocked::NotReviewed)
    } else if policy == Disposition::Inbox || (old.automatic && !by_owner) {
        Err(Blocked::AskOwner)
    } else {
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use Disposition::{Block, EligibleForDispatch as Allowed, Inbox};

    const CLEAN: Fenced = Fenced {
        unknown_outcome: false,
        own_logins: false,
        stopped: false,
        reviewed: false,
        automatic: false,
    };

    #[test]
    fn a_worker_without_its_own_logins_needs_no_confirmed_stop() {
        assert_eq!(may_replace(CLEAN, Allowed, false), Ok(()));
        assert_eq!(may_replace(CLEAN, Inbox, false), Err(Blocked::AskOwner));
    }

    #[test]
    fn every_open_question_blocks_even_the_owner() {
        let logins = Fenced {
            own_logins: true,
            ..CLEAN
        };
        let stopped = Fenced {
            stopped: true,
            ..logins
        };
        let reviewed = Fenced {
            reviewed: true,
            ..stopped
        };
        let unknown = Fenced {
            unknown_outcome: true,
            ..reviewed
        };
        for (old, blocked) in [
            (unknown, Blocked::UnknownOutcome),
            (logins, Blocked::NotStopped),
            (stopped, Blocked::NotReviewed),
        ] {
            assert_eq!(may_replace(old, Allowed, true), Err(blocked), "{old:?}");
        }
        assert_eq!(may_replace(reviewed, Allowed, true), Ok(()));
        assert_eq!(may_replace(reviewed, Block, true), Err(Blocked::Denied));
    }

    #[test]
    fn one_automatic_replacement_and_then_the_owner_is_asked() {
        let fruitless = Fenced {
            automatic: true,
            ..CLEAN
        };
        assert_eq!(
            may_replace(fruitless, Allowed, false),
            Err(Blocked::AskOwner)
        );
        assert_eq!(may_replace(fruitless, Allowed, true), Ok(()));
    }
}
