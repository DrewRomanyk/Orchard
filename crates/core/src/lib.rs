pub mod delivery;
pub mod handoff;
pub mod stack;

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
    Managed { allow_automatic: bool },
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
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Disposition {
    Block,
    Inbox,
    EligibleForDispatch,
}

#[derive(Clone, Copy, Debug)]
pub struct RoutePolicy {
    pub route: ExecutionRoute,
    pub source_allowed: bool,
    pub provider_allowed: bool,
    pub data_allowed: bool,
    pub grant_active: bool,
    pub budget_available: bool,
    /// The owner's setting for this account. False means Ask me.
    pub balanced: bool,
}

impl RoutePolicy {
    pub fn evaluate(self, trigger: Trigger) -> Disposition {
        if !(self.source_allowed
            && self.provider_allowed
            && self.data_allowed
            && self.grant_active
            && self.budget_available)
        {
            return Disposition::Block;
        }

        let may_start_itself = match self.route {
            ExecutionRoute::PersonalSubscription(plan) => plan.may_start_itself(),
            ExecutionRoute::Managed { .. } => true,
        };
        match (self.route, trigger) {
            (ExecutionRoute::PersonalSubscription(_), Trigger::SharedJob) => Disposition::Block,
            // Ask me means ask, even where other automatic work is allowed.
            (_, Trigger::Replacement | Trigger::ChosenComment)
                if !(self.balanced && may_start_itself) =>
            {
                Disposition::Inbox
            }
            (_, Trigger::OwnerRequest | Trigger::Replacement | Trigger::ChosenComment)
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
            budget_available: true,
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
            let answers =
                [Trigger::Replacement, Trigger::ChosenComment].map(|t| policy.evaluate(t));
            assert_eq!(answers[0], answers[1], "one setting covers both");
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
    fn personal_inbox_never_dispatches_incoming_or_chained_requests() {
        for plan in PLANS {
            let personal = allowed(ExecutionRoute::PersonalSubscription(plan));
            for (trigger, expected) in [
                (Trigger::ExternalMessage, Disposition::Inbox),
                (Trigger::FollowUp, Disposition::Inbox),
                (Trigger::OwnerRequest, Disposition::EligibleForDispatch),
                (Trigger::SharedJob, Disposition::Block),
            ] {
                assert_eq!(personal.evaluate(trigger), expected, "{plan:?} {trigger:?}");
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
            assert_eq!(policy.evaluate(Trigger::ExternalMessage), expected);
            assert_eq!(policy.evaluate(Trigger::SharedJob), expected);
            assert_eq!(policy.evaluate(Trigger::FollowUp), expected);
            assert_eq!(
                policy.evaluate(Trigger::OwnerRequest),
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
                    budget_available: false,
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
                ] {
                    assert_eq!(policy.evaluate(trigger), Disposition::Block);
                }
            }
        }
    }
}
