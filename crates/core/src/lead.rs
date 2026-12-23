//! When a question goes to the project's Lead, and when the Lead may run.
//!
//! A Lead runs once for each batch of questions, so its next run is ordinary. That makes this a
//! different rule from [`crate::handoff`], which replaces a worker that did not finish.

use crate::{Disposition, handoff::Blocked};

/// Questions a Lead may get before the owner does something in the project.
pub const QUESTIONS: i64 = 10;
/// How long a question may stay with the Lead.
pub const MINUTES: i64 = 15;
/// How long one run of the Lead may take, however many questions it gets.
pub const RUN_MINUTES: i64 = 30;

/// How the Lead's newest run stands.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum LastRun {
    Never,
    Working,
    Finished,
    /// It ran into a usage limit. A reset does not bring it back, because the owner chose no
    /// such thing. `reviewed` is as for [`LastRun::Failed`].
    Limited {
        reviewed: bool,
    },
    /// It ended in any other way. `reviewed` is true if it had no logins of its own, or if a
    /// person looked at what it did.
    Failed {
        reviewed: bool,
    },
}

/// Why the owner has a question instead of the Lead.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Skip {
    /// The owner did not allow it, on this project or this account, or the plan does not.
    NotAllowed,
    /// Policy forbids any run on this account.
    Denied,
    /// Only a question from a run that the owner started may start another one.
    NotTheirRun,
    TooMany,
    Limited,
    /// Another run on the Lead's account ran into the usage limit.
    AtLimit,
    Failed,
    /// The Lead took it and ended without handling it.
    NotHandled,
    TooLate,
    TurnedOff,
}

impl Skip {
    /// Shown to the owner beside the question.
    pub fn words(self) -> &'static str {
        match self {
            Self::NotAllowed => "The Lead may not start by itself on this account.",
            Self::Denied => "The Lead's account cannot be used now.",
            Self::NotTheirRun => "You did not start the run that asked.",
            Self::TooMany => "The Lead had 10 questions since you last did something here.",
            Self::Limited => {
                "The Lead reached its usage limit. It runs again only when you ask it."
            }
            Self::AtLimit => {
                "The Lead's account is at its usage limit, so the Lead did not start by itself."
            }
            Self::Failed => "The Lead's last run did not end normally.",
            Self::NotHandled => "The Lead ended without handling it.",
            Self::TooLate => "The Lead did not handle it within 15 minutes.",
            Self::TurnedOff => "You turned the Lead off or gave it another account.",
        }
    }
}

/// Whether a question may go to the Lead, or start it. `policy` is dispatch policy's answer for
/// [`crate::Trigger::LeadQuestion`]. `questions` counts the ones it already got. `at_limit` is about
/// its account.
///
/// A busy Lead still gets the question, for its next run.
pub fn may_take(
    allowed_by_owner: bool,
    policy: Disposition,
    questions: i64,
    last: LastRun,
    at_limit: bool,
) -> Result<(), Skip> {
    if policy == Disposition::Block {
        Err(Skip::Denied)
    } else if !allowed_by_owner || policy == Disposition::Inbox {
        Err(Skip::NotAllowed)
    } else if questions >= QUESTIONS {
        Err(Skip::TooMany)
    } else {
        match last {
            LastRun::Limited { .. } => Err(Skip::Limited),
            LastRun::Failed { .. } => Err(Skip::Failed),
            LastRun::Never | LastRun::Finished if at_limit => Err(Skip::AtLimit),
            LastRun::Never | LastRun::Working | LastRun::Finished => Ok(()),
        }
    }
}

/// Whether the owner's tap may start the Lead. `policy` is the answer for an owner's request.
/// `settled` is true once nothing of the last run is left and its edits are kept.
pub fn may_start_for_owner(
    policy: Disposition,
    last: LastRun,
    settled: bool,
) -> Result<(), Blocked> {
    match last {
        _ if policy != Disposition::EligibleForDispatch => Err(Blocked::Denied),
        LastRun::Working => Err(Blocked::NotStopped),
        _ if !settled => Err(Blocked::NotStopped),
        LastRun::Limited { reviewed: false } | LastRun::Failed { reviewed: false } => {
            Err(Blocked::NotReviewed)
        }
        LastRun::Never
        | LastRun::Finished
        | LastRun::Limited { reviewed: true }
        | LastRun::Failed { reviewed: true } => Ok(()),
    }
}

/// Whether the Lead's next run may start for a message that the owner wrote while the last one was
/// at work. The owner's tap was for this account and started the chain, so `policy` is the answer
/// for an owner's request. It goes on only from a normal end, and never into a usage limit.
pub fn may_follow_up(policy: Disposition, last: LastRun, settled: bool, at_limit: bool) -> bool {
    matches!(last, LastRun::Never | LastRun::Finished)
        && !at_limit
        && may_start_for_owner(policy, last, settled).is_ok()
}

#[cfg(test)]
mod tests {
    use super::*;
    use Disposition::{Block, EligibleForDispatch as Allowed, Inbox};

    const LIMITED: LastRun = LastRun::Limited { reviewed: true };
    const FAILED: LastRun = LastRun::Failed { reviewed: true };
    const UNREVIEWED: LastRun = LastRun::Failed { reviewed: false };

    #[test]
    fn a_message_that_waited_starts_the_next_run_only_after_a_normal_end() {
        for last in [LastRun::Never, LastRun::Finished] {
            assert!(may_follow_up(Allowed, last, true, false));
            assert!(
                !may_follow_up(Allowed, last, false, false),
                "still stopping"
            );
            assert!(!may_follow_up(Allowed, last, true, true), "at its limit");
            for policy in [Inbox, Block] {
                assert!(!may_follow_up(policy, last, true, false));
            }
        }
        for last in [LastRun::Working, LIMITED, FAILED, UNREVIEWED] {
            assert!(!may_follow_up(Allowed, last, true, false), "{last:?}");
        }
    }

    #[test]
    fn a_question_goes_to_a_lead_that_may_start_for_it() {
        for (last, expected) in [
            (LastRun::Never, Ok(())),
            (LastRun::Working, Ok(())),
            (LastRun::Finished, Ok(())),
            (LIMITED, Err(Skip::Limited)),
            (LastRun::Limited { reviewed: false }, Err(Skip::Limited)),
            (FAILED, Err(Skip::Failed)),
            (UNREVIEWED, Err(Skip::Failed)),
        ] {
            assert_eq!(may_take(true, Allowed, 9, last, false), expected);
            // One that works goes on, and nothing starts one.
            let at_limit = match expected {
                Ok(()) if last != LastRun::Working => Err(Skip::AtLimit),
                expected => expected,
            };
            assert_eq!(may_take(true, Allowed, 9, last, true), at_limit);
            for limit in [false, true] {
                let take = |owner, policy, had| may_take(owner, policy, had, last, limit);
                assert_eq!(take(true, Allowed, 10), Err(Skip::TooMany), "{last:?}");
                assert_eq!(take(false, Allowed, 0), Err(Skip::NotAllowed));
                assert_eq!(take(true, Inbox, 0), Err(Skip::NotAllowed));
                assert_eq!(take(true, Block, 0), Err(Skip::Denied));
            }
        }
    }

    #[test]
    fn the_owner_can_start_a_lead_once_the_last_one_is_accounted_for() {
        for (last, expected) in [
            (LastRun::Never, Ok(())),
            (LastRun::Working, Err(Blocked::NotStopped)),
            (LastRun::Finished, Ok(())),
            (LIMITED, Ok(())),
            (
                LastRun::Limited { reviewed: false },
                Err(Blocked::NotReviewed),
            ),
            (FAILED, Ok(())),
            (UNREVIEWED, Err(Blocked::NotReviewed)),
        ] {
            assert_eq!(
                may_start_for_owner(Allowed, last, true),
                expected,
                "{last:?}"
            );
            let stopping = may_start_for_owner(Allowed, last, false);
            assert_eq!(stopping, Err(Blocked::NotStopped), "{last:?}");
            for policy in [Inbox, Block] {
                let refused = may_start_for_owner(policy, last, true);
                assert_eq!(refused, Err(Blocked::Denied), "{last:?}");
            }
        }
    }
}
