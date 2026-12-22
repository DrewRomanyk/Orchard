pub mod delivery;
pub mod stack;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ExecutionRoute {
    PersonalSubscription,
    Managed { allow_automatic: bool },
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Trigger {
    OwnerRequest,
    SharedJob,
    ExternalMessage,
    FollowUp,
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

        match (self.route, trigger) {
            (ExecutionRoute::PersonalSubscription, Trigger::SharedJob) => Disposition::Block,
            (_, Trigger::OwnerRequest)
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
        }
    }

    #[test]
    fn personal_inbox_never_dispatches_incoming_or_chained_requests() {
        let personal = allowed(ExecutionRoute::PersonalSubscription);
        assert_eq!(
            personal.evaluate(Trigger::ExternalMessage),
            Disposition::Inbox
        );
        assert_eq!(personal.evaluate(Trigger::FollowUp), Disposition::Inbox);
        assert_eq!(
            personal.evaluate(Trigger::OwnerRequest),
            Disposition::EligibleForDispatch
        );
    }

    #[test]
    fn shared_jobs_cannot_use_a_personal_subscription() {
        let policy = allowed(ExecutionRoute::PersonalSubscription);
        assert_eq!(policy.evaluate(Trigger::SharedJob), Disposition::Block);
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
            ExecutionRoute::PersonalSubscription,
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
                ] {
                    assert_eq!(policy.evaluate(trigger), Disposition::Block);
                }
            }
        }
    }
}
