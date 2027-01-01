//! A Lead runs once for each batch of questions, so its next run is ordinary, unlike in
//! [`crate::handoff`].

use crate::{Budget, Disposition, ExecutionRoute, Pace, RoutePolicy, Trigger, handoff::Blocked};

/// How long a question may stay with the Lead.
pub const MINUTES: i64 = 15;
/// However many questions it gets.
pub const RUN_MINUTES: i64 = 30;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum LastRun {
    Never,
    Working,
    Finished,
    /// A reset does not bring it back, because the owner chose no such thing.
    Limited,
    Failed,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Skip {
    /// The question is from no task that goes on meanwhile.
    Paused,
    /// The owner said that a person always starts agents there.
    NeedsPerson,
    /// On this project or this account, or the plan does not allow it.
    NotAllowed,
    Denied,
    /// Only a question or a result from a run that the owner started may start another one.
    NotTheirRun,
    Limited,
    /// Another run on the Lead's account ran into the usage limit.
    AtLimit,
    Failed,
    /// The Lead took it and ended without handling it.
    NotHandled,
    TooLate,
    TurnedOff,
    /// The owner accepted that something of its last run could have got away. That is their risk.
    Unproven,
    /// The tool's list no longer has the chosen model or effort.
    NotOffered,
    /// Less is left on its account than the owner keeps, see [`crate::limit::Rest`].
    KeepsRest,
    /// Twice, what its tool said was too old once everything else was ready.
    TooSlow,
    /// It comes from a review of somebody's own copy. A text in there could speak through it to a
    /// Lead that nothing holds back.
    Strangers,
}

impl Skip {
    pub fn words(self) -> &'static str {
        match self {
            Self::Paused => "The project is paused.",
            Self::NeedsPerson => "You chose that starting an agent always needs a person here.",
            Self::NotAllowed => "The Lead may not start by itself on this account.",
            Self::Denied => "The Lead's account cannot be used now.",
            Self::NotTheirRun => "It comes from a run that you did not start.",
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
            Self::Unproven => {
                "Nobody could prove that everything of the Lead's last run has ended. It runs \
                 again only when you ask it."
            }
            Self::NotOffered => {
                "The Lead's tool does not list the model or the effort that you chose for it."
            }
            Self::KeepsRest => {
                "Less is left on the Lead's account than you keep for yourself, or its tool did not \
                 say how much. So the Lead did not start by itself."
            }
            Self::TooSlow => {
                "What the tool said about the Lead's account was out of date twice, each time before \
                 the Lead was ready. So the Lead did not start by itself."
            }
            Self::Strangers => {
                "It comes from the review of somebody else's copy, so no Lead reads it."
            }
        }
    }
}

/// `policy` is the answer for [`crate::Trigger::LeadQuestion`], `at_limit` is about its account and
/// `pace` about the task that asks.
///
/// No number of questions ends this, and nothing can ask for ever: a question ends the run that
/// asks it, only a run that the owner started may ask the Lead, and an answer starts no run.
///
/// A busy Lead still gets the question, for its next run.
pub fn may_take(
    allowed_by_owner: bool,
    policy: Disposition,
    last: LastRun,
    at_limit: bool,
    pace: Pace,
) -> Result<(), Skip> {
    if pace == Pace::Paused {
        Err(Skip::Paused)
    } else if pace == Pace::NeedsPerson {
        Err(Skip::NeedsPerson)
    } else if policy == Disposition::Block {
        Err(Skip::Denied)
    } else if !allowed_by_owner || policy == Disposition::Inbox {
        Err(Skip::NotAllowed)
    } else {
        match last {
            LastRun::Limited => Err(Skip::Limited),
            LastRun::Failed => Err(Skip::Failed),
            LastRun::Never | LastRun::Finished if at_limit => Err(Skip::AtLimit),
            LastRun::Never | LastRun::Working | LastRun::Finished => Ok(()),
        }
    }
}

/// Why nothing ever reaches a Lead by itself, until the owner changes that.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum OnlyByTap {
    /// The terms of its plan do not allow it. Only another account helps.
    Plan,
    Spent,
    NoBudget,
    /// The owner did not allow that work on this account starts by itself.
    AccountAsks,
    /// The owner did not allow that this Lead starts by itself.
    LeadAsks,
    CheckSignIn,
}

/// Only names what is in the way. [`may_take`] and [`RoutePolicy::evaluate`] decide. A pause and a
/// usage limit end, so they do not count.
pub fn only_by_tap(
    allowed_by_owner: bool,
    check_sign_in: bool,
    policy: RoutePolicy,
) -> Option<OnlyByTap> {
    let answer = policy.evaluate(Trigger::LeadQuestion, Pace::Runs);
    let taken = may_take(
        allowed_by_owner && !check_sign_in,
        answer,
        LastRun::Never,
        false,
        Pace::Runs,
    );
    taken.err()?;
    Some(match policy.route {
        ExecutionRoute::PersonalSubscription(plan) if !plan.may_start_itself() => OnlyByTap::Plan,
        _ if policy.budget == Budget::Spent => OnlyByTap::Spent,
        _ if policy.budget == Budget::NotSet => OnlyByTap::NoBudget,
        _ if !policy.balanced => OnlyByTap::AccountAsks,
        _ if check_sign_in => OnlyByTap::CheckSignIn,
        _ => OnlyByTap::LeadAsks,
    })
}

/// `policy` is the answer for an owner's request. `settled` is true once nothing of the last run is
/// left and its edits are kept.
pub fn may_start_for_owner(
    policy: Disposition,
    last: LastRun,
    settled: bool,
) -> Result<(), Blocked> {
    match last {
        _ if policy != Disposition::EligibleForDispatch => Err(Blocked::Denied),
        LastRun::Working => Err(Blocked::NotStopped),
        _ if !settled => Err(Blocked::NotStopped),
        LastRun::Never | LastRun::Finished | LastRun::Limited | LastRun::Failed => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::Subscription;
    use Disposition::{Block, EligibleForDispatch as Allowed, Inbox};

    #[test]
    fn a_question_goes_to_a_lead_that_may_start_for_it() {
        for (last, expected) in [
            (LastRun::Never, Ok(())),
            (LastRun::Working, Ok(())),
            (LastRun::Finished, Ok(())),
            (LastRun::Limited, Err(Skip::Limited)),
            (LastRun::Failed, Err(Skip::Failed)),
        ] {
            assert_eq!(may_take(true, Allowed, last, false, Pace::Runs), expected);
            let at_limit = match expected {
                Ok(()) if last != LastRun::Working => Err(Skip::AtLimit),
                expected => expected,
            };
            assert_eq!(may_take(true, Allowed, last, true, Pace::Runs), at_limit);
            for limit in [false, true] {
                let take = |owner, policy| may_take(owner, policy, last, limit, Pace::Runs);
                let paused = may_take(true, Allowed, last, limit, Pace::Paused);
                assert_eq!(paused, Err(Skip::Paused), "{last:?}");
                let kept = may_take(true, Allowed, last, limit, Pace::NeedsPerson);
                assert_eq!(kept, Err(Skip::NeedsPerson), "{last:?}");
                assert_eq!(take(false, Allowed), Err(Skip::NotAllowed));
                assert_eq!(take(true, Inbox), Err(Skip::NotAllowed));
                assert_eq!(take(true, Block), Err(Skip::Denied));
            }
        }
    }

    /// Whoever does what the reason names never sees that reason again, and in the end the Lead gets
    /// questions by itself.
    #[test]
    fn what_keeps_a_lead_from_starting_by_itself_is_named_by_the_rule_that_starts_it() {
        let managed = |allow_automatic| ExecutionRoute::Managed { allow_automatic };
        let plan = ExecutionRoute::PersonalSubscription;
        for (route, never) in [
            (managed(true), None),
            (managed(false), None),
            (plan(Subscription::ChatGpt), None),
            (plan(Subscription::Google), None),
            (plan(Subscription::Claude), Some(OnlyByTap::Plan)),
        ] {
            for budget in [Budget::NotSet, Budget::NoLimit, Budget::Left, Budget::Spent] {
                for (balanced, allowed, mut check_sign_in) in [
                    (false, false, false),
                    (false, true, false),
                    (true, false, false),
                    (true, true, false),
                    (false, true, true),
                    (true, true, true),
                ] {
                    let mut allowed = allowed;
                    let mut policy = RoutePolicy {
                        route,
                        source_allowed: true,
                        provider_allowed: true,
                        data_allowed: true,
                        grant_active: true,
                        budget,
                        balanced,
                    };
                    let mut named = vec![];
                    while let Some(why) = only_by_tap(allowed, check_sign_in, policy) {
                        if check_sign_in {
                            assert_ne!(why, OnlyByTap::LeadAsks);
                        }
                        assert!(!named.contains(&why), "{policy:?} {named:?}");
                        named.push(why);
                        match why {
                            OnlyByTap::Plan => break,
                            OnlyByTap::Spent | OnlyByTap::NoBudget => {
                                policy.budget = Budget::NoLimit;
                            }
                            OnlyByTap::AccountAsks => policy.balanced = true,
                            OnlyByTap::LeadAsks => allowed = true,
                            OnlyByTap::CheckSignIn => check_sign_in = false,
                        }
                    }
                    let answer = policy.evaluate(Trigger::LeadQuestion, Pace::Runs);
                    let taken = may_take(allowed, answer, LastRun::Never, false, Pace::Runs);
                    assert_eq!(taken.is_err(), never.is_some(), "{policy:?}");
                    if never.is_some() {
                        assert_eq!(named, never.as_slice(), "nothing else helps first");
                    }
                }
            }
        }
    }

    #[test]
    fn the_owner_can_start_a_lead_once_the_last_one_is_accounted_for() {
        for (last, expected) in [
            (LastRun::Never, Ok(())),
            (LastRun::Working, Err(Blocked::NotStopped)),
            (LastRun::Finished, Ok(())),
            (LastRun::Limited, Ok(())),
            (LastRun::Failed, Ok(())),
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
