pub mod accept;
pub mod artifact;
pub mod beforehand;
#[cfg(test)]
mod cases;
pub mod comment;
pub mod delivery;
pub mod document;
pub mod handoff;
pub mod initiative;
pub mod lead;
pub mod loose_words;
pub mod phase;
pub mod point;
pub mod question;
#[cfg(test)]
mod random;
pub mod review;
mod run_for;
pub mod stack;
pub mod touched;
pub mod wait;

pub use run_for::RunFor;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Subscription {
    Claude,
    ChatGpt,
    Google,
}

impl Subscription {
    /// Whether a local tool may start work on this plan by itself. See decision 003 for the terms.
    fn may_start_itself(self) -> bool {
        match self {
            Self::Claude => false,
            Self::ChatGpt | Self::Google => true,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ExecutionRoute {
    PersonalSubscription(Subscription),
    Managed {
        allow_automatic: bool,
    },
    /// A program of others starts the agent and may not be able to prove that nothing is left. So
    /// each run needs its own tap, also where the owner approved others beforehand.
    Plugin,
}

/// The tools Orchard can run work with, each with its own sign-in.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum AccountKind {
    /// A script for tests and the demo. Nobody pays for it.
    StandIn,
    Codex,
    Antigravity,
    Claude,
}

impl AccountKind {
    pub fn route(self) -> ExecutionRoute {
        match self {
            Self::StandIn => ExecutionRoute::Managed {
                allow_automatic: true,
            },
            Self::Codex => ExecutionRoute::PersonalSubscription(Subscription::ChatGpt),
            Self::Antigravity => ExecutionRoute::PersonalSubscription(Subscription::Google),
            Self::Claude => ExecutionRoute::PersonalSubscription(Subscription::Claude),
        }
    }

    /// The same tool on an account that is paid by use. It follows the terms for keys and not those
    /// for plans, see decision 003. The others know no such account.
    pub fn route_by_use(self) -> ExecutionRoute {
        match self {
            Self::Codex | Self::Claude => ExecutionRoute::Managed {
                allow_automatic: false,
            },
            Self::StandIn | Self::Antigravity => self.route(),
        }
    }

    /// Whether the tool can say who is signed in. An approval beforehand then needs that, see
    /// decision 003.
    pub fn says_who(self) -> bool {
        match self {
            Self::Claude => true,
            Self::StandIn | Self::Codex | Self::Antigravity => false,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Trigger {
    OwnerRequest,
    SharedJob,
    ExternalMessage,
    FollowUp,
    /// The Host wants to replace a worker that failed.
    Replacement,
    /// Someone the owner chose wrote a comment or review.
    ChosenComment,
    /// A worker asked its project's Lead something.
    LeadQuestion,
    /// The news came that an agent ended its run to wait for. See [`artifact`].
    Awaited,
    /// The owner approved this start beforehand, with the account. See [`beforehand`].
    ApprovedStart,
}

/// Whether the owner paused what a start is for. See decision 003.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Pace {
    /// Nobody paused the project, or the owner chose this task to go on meanwhile.
    Runs,
    Paused,
}

/// From strictest to loosest, so the smaller of two answers is the one that holds.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum Disposition {
    Block,
    Inbox,
    EligibleForDispatch,
}

/// What the owner decided this account may spend.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Budget {
    /// Not decided yet. The owner can still start work, but nothing starts by itself.
    NotSet,
    /// The owner chose to have no limit.
    NoLimit,
    Left,
    Spent,
}

#[derive(Clone, Copy, Debug)]
pub struct RoutePolicy {
    pub route: ExecutionRoute,
    pub source_allowed: bool,
    pub provider_allowed: bool,
    pub data_allowed: bool,
    pub grant_active: bool,
    pub budget: Budget,
    /// The owner's setting for this account. False means Ask me.
    pub balanced: bool,
}

impl RoutePolicy {
    /// The one answer to "may this start now". Whoever asks has to say how it stands with a pause.
    /// Then only the owner's own request starts anything, and the rest waits for them.
    pub fn evaluate(self, trigger: Trigger, pace: Pace) -> Disposition {
        let answer = self.unless_paused(trigger);
        match pace {
            Pace::Paused if trigger != Trigger::OwnerRequest => answer.min(Disposition::Inbox),
            Pace::Paused | Pace::Runs => answer,
        }
    }

    fn unless_paused(self, trigger: Trigger) -> Disposition {
        if !(self.source_allowed
            && self.provider_allowed
            && self.data_allowed
            && self.grant_active
            && self.budget != Budget::Spent)
        {
            return Disposition::Block;
        }

        let may_start_itself = match self.route {
            ExecutionRoute::PersonalSubscription(plan) => plan.may_start_itself(),
            ExecutionRoute::Managed { .. } => true,
            ExecutionRoute::Plugin => false,
        };
        match (self.route, trigger) {
            (
                ExecutionRoute::PersonalSubscription(_) | ExecutionRoute::Plugin,
                Trigger::SharedJob,
            ) => Disposition::Block,
            (ExecutionRoute::Plugin, trigger) if trigger != Trigger::OwnerRequest => {
                Disposition::Inbox
            }
            (_, trigger) if self.budget == Budget::NotSet && trigger != Trigger::OwnerRequest => {
                Disposition::Inbox
            }
            // Money for each word, and the page of such an account does not say yet that this can
            // happen. See decision 003.
            (
                ExecutionRoute::Managed {
                    allow_automatic: false,
                },
                Trigger::Awaited,
            ) => Disposition::Inbox,
            // Ask me means ask, even where other automatic work is allowed.
            (
                _,
                Trigger::Replacement
                | Trigger::ChosenComment
                | Trigger::LeadQuestion
                | Trigger::Awaited,
            ) if !(self.balanced && may_start_itself) => Disposition::Inbox,
            // The last one is the owner's own request too, only earlier. So Ask me does not count
            // for it, and a Claude plan takes it as well.
            (
                _,
                Trigger::OwnerRequest
                | Trigger::ApprovedStart
                | Trigger::Replacement
                | Trigger::ChosenComment
                | Trigger::LeadQuestion
                | Trigger::Awaited,
            )
            | (
                ExecutionRoute::Managed {
                    allow_automatic: true,
                },
                _,
            ) => Disposition::EligibleForDispatch,
            _ => Disposition::Inbox,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn allowed(route: ExecutionRoute) -> RoutePolicy {
        RoutePolicy {
            route,
            source_allowed: true,
            provider_allowed: true,
            data_allowed: true,
            grant_active: true,
            budget: Budget::Left,
            balanced: true,
        }
    }

    const PLANS: [Subscription; 3] = [
        Subscription::Claude,
        Subscription::ChatGpt,
        Subscription::Google,
    ];

    #[test]
    fn only_a_claude_plan_can_never_start_work_by_itself() {
        let asks = |route, balanced| {
            let policy = RoutePolicy {
                balanced,
                ..allowed(route)
            };
            let answers = [
                Trigger::Replacement,
                Trigger::ChosenComment,
                Trigger::LeadQuestion,
            ]
            .map(|t| policy.evaluate(t, Pace::Runs));
            assert_eq!(answers, [answers[0]; 3], "one setting covers them all");
            let on_a_plan = matches!(route, ExecutionRoute::PersonalSubscription(_));
            if on_a_plan {
                assert_eq!(policy.evaluate(Trigger::Awaited, Pace::Runs), answers[0]);
            }
            answers[0] == Disposition::Inbox
        };
        for plan in PLANS {
            let route = ExecutionRoute::PersonalSubscription(plan);
            assert_eq!(asks(route, true), plan == Subscription::Claude, "{plan:?}");
            assert!(asks(route, false), "{plan:?}");
        }
        for allow_automatic in [true, false] {
            let key = ExecutionRoute::Managed { allow_automatic };
            assert!(!asks(key, true));
            assert!(asks(key, false), "Ask me also covers an API key");
        }
    }

    #[test]
    fn what_the_owner_approved_starts_on_every_plan_but_not_without_a_budget() {
        let on = |plan, budget| {
            let policy = RoutePolicy {
                balanced: false,
                budget,
                ..allowed(ExecutionRoute::PersonalSubscription(plan))
            };
            policy.evaluate(Trigger::ApprovedStart, Pace::Runs)
        };
        for plan in PLANS {
            assert_eq!(on(plan, Budget::Left), Disposition::EligibleForDispatch);
            assert_eq!(on(plan, Budget::NotSet), Disposition::Inbox);
            assert_eq!(on(plan, Budget::Spent), Disposition::Block);
        }
    }

    #[test]
    fn in_a_paused_project_only_the_owner_starts_anything() {
        let everything = [
            Trigger::OwnerRequest,
            Trigger::SharedJob,
            Trigger::ExternalMessage,
            Trigger::FollowUp,
            Trigger::Replacement,
            Trigger::ChosenComment,
            Trigger::LeadQuestion,
            Trigger::Awaited,
            Trigger::ApprovedStart,
        ];
        let routes = [
            ExecutionRoute::PersonalSubscription(Subscription::Claude),
            ExecutionRoute::PersonalSubscription(Subscription::ChatGpt),
            ExecutionRoute::Managed {
                allow_automatic: true,
            },
            // The owner lets it start by itself, and a pause holds all the same.
            AccountKind::Claude.route_by_use(),
            ExecutionRoute::Plugin,
        ];
        for route in routes {
            for budget in [Budget::Left, Budget::Spent] {
                let policy = RoutePolicy {
                    budget,
                    ..allowed(route)
                };
                for trigger in everything {
                    let before = policy.evaluate(trigger, Pace::Runs);
                    let expected = match trigger {
                        Trigger::OwnerRequest => before,
                        _ => before.min(Disposition::Inbox),
                    };
                    let paused = policy.evaluate(trigger, Pace::Paused);
                    assert_eq!(paused, expected, "{route:?} {budget:?} {trigger:?}");
                }
            }
        }
    }

    #[test]
    fn each_run_through_a_plugin_needs_its_own_tap() {
        let on = |trigger| allowed(ExecutionRoute::Plugin).evaluate(trigger, Pace::Runs);
        assert_eq!(on(Trigger::OwnerRequest), Disposition::EligibleForDispatch);
        // A Lead that wakes, a restart after a failure, and all the rest. A Lead starts no worker.
        for by in [
            Trigger::LeadQuestion,
            Trigger::Replacement,
            Trigger::ApprovedStart,
            Trigger::ChosenComment,
            Trigger::ExternalMessage,
            Trigger::FollowUp,
        ] {
            assert_eq!(on(by), Disposition::Inbox, "{by:?}");
        }
        assert_eq!(on(Trigger::SharedJob), Disposition::Block);
    }

    #[test]
    fn paid_by_use_follows_the_owner_and_not_the_plan_of_the_tool() {
        use Trigger::*;
        for kind in [AccountKind::Codex, AccountKind::Claude] {
            let on = |budget, balanced, trigger| {
                let policy = RoutePolicy {
                    budget,
                    balanced,
                    ..allowed(kind.route_by_use())
                };
                policy.evaluate(trigger, Pace::Runs)
            };
            for trigger in [Replacement, ChosenComment, LeadQuestion] {
                let starts = |budget, balanced| on(budget, balanced, trigger);
                let yes = Disposition::EligibleForDispatch;
                assert_eq!(starts(Budget::NoLimit, true), yes, "{trigger:?}");
                assert_eq!(starts(Budget::NoLimit, false), Disposition::Inbox);
                assert_eq!(starts(Budget::NotSet, true), Disposition::Inbox);
            }
            for trigger in [SharedJob, ExternalMessage, FollowUp, Awaited] {
                let answer = on(Budget::NoLimit, true, trigger);
                assert_eq!(answer, Disposition::Inbox, "{trigger:?}");
            }
            for trigger in [OwnerRequest, ApprovedStart] {
                let answer = on(Budget::NoLimit, false, trigger);
                assert_eq!(answer, Disposition::EligibleForDispatch, "{trigger:?}");
            }
        }
        for kind in [AccountKind::StandIn, AccountKind::Antigravity] {
            assert_eq!(kind.route_by_use(), kind.route());
        }
    }

    #[test]
    fn each_tool_runs_on_the_plan_that_pays_for_it() {
        let starts = |kind: AccountKind| {
            allowed(kind.route()).evaluate(Trigger::LeadQuestion, Pace::Runs)
                == Disposition::EligibleForDispatch
        };
        use AccountKind::{Antigravity, Claude, Codex, StandIn};
        assert_eq!(
            [StandIn, Codex, Antigravity, Claude].map(starts),
            [true, true, true, false]
        );
        let plan = ExecutionRoute::PersonalSubscription;
        assert_eq!(Codex.route(), plan(Subscription::ChatGpt));
        assert_eq!(Antigravity.route(), plan(Subscription::Google));
    }

    #[test]
    fn nothing_starts_itself_until_the_owner_decides_on_a_budget() {
        let route = ExecutionRoute::Managed {
            allow_automatic: true,
        };
        for (budget, expected) in [
            (Budget::NotSet, Disposition::Inbox),
            (Budget::NoLimit, Disposition::EligibleForDispatch),
            (Budget::Left, Disposition::EligibleForDispatch),
            (Budget::Spent, Disposition::Block),
        ] {
            let policy = RoutePolicy {
                budget,
                ..allowed(route)
            };
            for trigger in [
                Trigger::SharedJob,
                Trigger::ExternalMessage,
                Trigger::FollowUp,
                Trigger::Replacement,
                Trigger::ChosenComment,
                Trigger::LeadQuestion,
            ] {
                assert_eq!(
                    policy.evaluate(trigger, Pace::Runs),
                    expected,
                    "{budget:?} {trigger:?}"
                );
            }
            let by_owner = match budget {
                Budget::Spent => Disposition::Block,
                _ => Disposition::EligibleForDispatch,
            };
            assert_eq!(
                policy.evaluate(Trigger::OwnerRequest, Pace::Runs),
                by_owner,
                "{budget:?}"
            );
        }
        let claude = RoutePolicy {
            budget: Budget::NoLimit,
            ..allowed(ExecutionRoute::PersonalSubscription(Subscription::Claude))
        };
        let answer = claude.evaluate(Trigger::ChosenComment, Pace::Runs);
        assert_eq!(
            answer,
            Disposition::Inbox,
            "no limit does not unlock Claude"
        );
    }

    #[test]
    fn personal_inbox_never_dispatches_incoming_or_chained_requests() {
        for plan in PLANS {
            let personal = allowed(ExecutionRoute::PersonalSubscription(plan));
            for (trigger, expected) in [
                (Trigger::ExternalMessage, Disposition::Inbox),
                (Trigger::FollowUp, Disposition::Inbox),
                (Trigger::OwnerRequest, Disposition::EligibleForDispatch),
                (Trigger::SharedJob, Disposition::Block),
            ] {
                assert_eq!(
                    personal.evaluate(trigger, Pace::Runs),
                    expected,
                    "{plan:?} {trigger:?}"
                );
            }
        }
    }

    #[test]
    fn managed_execution_is_opt_in() {
        for (allow_automatic, expected) in [
            (true, Disposition::EligibleForDispatch),
            (false, Disposition::Inbox),
        ] {
            let policy = allowed(ExecutionRoute::Managed { allow_automatic });
            assert_eq!(
                policy.evaluate(Trigger::ExternalMessage, Pace::Runs),
                expected
            );
            assert_eq!(policy.evaluate(Trigger::SharedJob, Pace::Runs), expected);
            assert_eq!(policy.evaluate(Trigger::FollowUp, Pace::Runs), expected);
            assert_eq!(
                policy.evaluate(Trigger::OwnerRequest, Pace::Runs),
                Disposition::EligibleForDispatch
            );
        }
    }

    #[test]
    fn neither_a_click_nor_automation_can_override_a_denial() {
        for route in [
            ExecutionRoute::PersonalSubscription(Subscription::ChatGpt),
            ExecutionRoute::Managed {
                allow_automatic: false,
            },
            ExecutionRoute::Managed {
                allow_automatic: true,
            },
        ] {
            let yes = allowed(route);
            for policy in [
                RoutePolicy {
                    source_allowed: false,
                    ..yes
                },
                RoutePolicy {
                    provider_allowed: false,
                    ..yes
                },
                RoutePolicy {
                    data_allowed: false,
                    ..yes
                },
                RoutePolicy {
                    grant_active: false,
                    ..yes
                },
                RoutePolicy {
                    budget: Budget::Spent,
                    ..yes
                },
            ] {
                for trigger in [
                    Trigger::SharedJob,
                    Trigger::ExternalMessage,
                    Trigger::OwnerRequest,
                    Trigger::FollowUp,
                    Trigger::Replacement,
                    Trigger::ChosenComment,
                    Trigger::LeadQuestion,
                ] {
                    assert_eq!(policy.evaluate(trigger, Pace::Runs), Disposition::Block);
                }
            }
        }
    }
}
