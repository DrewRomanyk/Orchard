// Decides: rights, start
//! What a later reading can let through after Resume. A forecast grants no right.
use crate::{
    artifact::{Drafted, Limit, No},
    merging::{
        Merging,
        confirmed::{Next, Step, Waiting},
    },
};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Forecast {
    NotAutomatic,
    Now,
    When(&'static str),
}

use Forecast::{NotAutomatic, Now, When};

/// Orchard and the source can both report a hold or an objection. Only the
/// former needs the owner's tap here.
#[derive(Clone, Copy, Debug, Default)]
pub struct InProject {
    pub held: bool,
    pub opposed: bool,
}

impl InProject {
    fn merge(self, why: Merging) -> Forecast {
        match why {
            Merging::Free => Now,
            Merging::Held if self.held => NotAutomatic,
            Merging::Held => When("the hold at the source is lifted"),
            Merging::HoldUnknown => When("Orchard can confirm nobody holds it"),
            Merging::OnOpen => When("the change below is merged"),
            Merging::Out | Merging::TakenBack => NotAutomatic,
            Merging::Opposed if self.opposed => NotAutomatic,
            Merging::Opposed => When("the objection at the source is cleared"),
            Merging::OnAnother | Merging::Replaced => When("the checked work is back"),
            Merging::Unchecked => When("the checks pass"),
            Merging::Unreviewed => When("the review in Orchard is clear"),
            Merging::NeedsApproval => When("a reviewer approves"),
            Merging::Unaccepted => When("the work is accepted"),
            Merging::Sending => When("Orchard knows what reached the source"),
        }
    }

    pub fn rule(self, why: &No, unplaced: bool, input: Option<&Limit>) -> Forecast {
        match why {
            No::NotTheirs | No::NotConfirmed | No::OnlyOwner | No::TooOften => NotAutomatic,
            No::Draft(Drafted::Still | Drafted::Untold | Drafted::Unapproved) => NotAutomatic,
            No::Draft(Drafted::No) => Now,
            No::Draft(Drafted::Unknown) => When("Orchard can check the draft"),
            No::Merging(why) => self.merge(*why),
            No::Paused => When("the project goes on"),
            No::Rests if !unplaced => NotAutomatic,
            No::Rests | No::Unplaced => When("Orchard knows where it is"),
            No::Condition(_) => When("the rule’s conditions hold"),
            No::Input(_) => match input {
                Some(Limit::Step { .. }) => When("Orchard can read the current value"),
                Some(Limit::Is(_) | Limit::Within { .. } | Limit::Open) | None => NotAutomatic,
            },
            No::Already | No::NothingLeft => When("the version or what the rule checks changes"),
            No::TooSoon => When("the rule’s interval has passed"),
            No::Pause => When("its next try is due"),
            No::NoMoreTries => When("there is a new version"),
            No::AtWork => When("the current run ends"),
        }
    }

    /// Once the merge itself is in flight there is no second send. Making
    /// ready can still be followed by a merge under the same confirmation.
    pub fn confirmed(self, next: Next) -> Option<(Step, Forecast)> {
        let when = match next {
            Next::Start(step) => return Some((step, Now)),
            Next::End
            | Next::AskAgain(_)
            | Next::Reconcile(Step::Merge)
            | Next::Wait(Waiting::Running(Step::Merge)) => return None,
            Next::Reconcile(Step::MakeReady) | Next::Wait(Waiting::Running(Step::MakeReady)) => {
                When("the draft is ready")
            }
            Next::Wait(Waiting::Evidence) => When("Orchard can verify the reviewed work"),
            Next::Wait(Waiting::Reading) => When("Orchard can read the pull request"),
            Next::Wait(Waiting::Kind) => When("Orchard can verify how it merges"),
            Next::Wait(Waiting::Scope) => When("Orchard can check what the review covered"),
            Next::Wait(Waiting::Paused) => When("the project goes on"),
            Next::Wait(Waiting::Repository) => When("GitHub allows the merge"),
            Next::Wait(Waiting::Merge(why)) => self.merge(why),
        };
        (when != NotAutomatic).then_some((Step::Merge, when))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::rollout::{Crossed, Hold, WaitFor, Why};

    #[test]
    fn every_wait_that_can_clear_without_the_owner_has_a_row() {
        let here = InProject::default();
        let step = Limit::Step {
            from: "share".into(),
            step: 1.,
            at_least: None,
            at_most: None,
        };
        for (why, listed) in [
            (No::NotTheirs, false),
            (No::NotConfirmed, false),
            (No::OnlyOwner, false),
            (No::Draft(Drafted::No), true),
            (No::Draft(Drafted::Unknown), true),
            (No::Draft(Drafted::Untold), false),
            (No::Draft(Drafted::Still), false),
            (No::Draft(Drafted::Unapproved), false),
            (No::Paused, true),
            (No::Rests, false),
            (No::Unplaced, true),
            (No::Condition(0), true),
            (No::Input("share".into()), false),
            (No::Already, true),
            (No::TooSoon, true),
            (No::TooOften, false),
            (No::NothingLeft, true),
            (No::Pause, true),
            (No::NoMoreTries, true),
            (No::AtWork, true),
        ] {
            assert_eq!(
                here.rule(&why, false, None) != NotAutomatic,
                listed,
                "{why:?}"
            );
        }
        assert_ne!(
            here.rule(&No::Input("share".into()), false, Some(&step)),
            NotAutomatic
        );
        assert_ne!(here.rule(&No::Rests, true, None), NotAutomatic);
        for (why, listed) in [
            (Merging::Free, true),
            (Merging::Held, true),
            (Merging::HoldUnknown, true),
            (Merging::OnOpen, true),
            (Merging::Out, false),
            (Merging::Opposed, true),
            (Merging::OnAnother, true),
            (Merging::Unchecked, true),
            (Merging::Unreviewed, true),
            (Merging::NeedsApproval, true),
            (Merging::TakenBack, false),
            (Merging::Replaced, true),
            (Merging::Unaccepted, true),
            (Merging::Sending, true),
        ] {
            let rule = here.rule(&No::Merging(why), false, None);
            let confirmed = here.confirmed(Next::Wait(Waiting::Merge(why)));
            assert_eq!(rule != NotAutomatic, listed, "{why:?}");
            assert_eq!(confirmed, listed.then_some((Step::Merge, rule)), "{why:?}");
        }
        let owner = InProject {
            held: true,
            opposed: true,
        };
        for why in [Merging::Held, Merging::Opposed] {
            assert_eq!(owner.rule(&No::Merging(why), false, None), NotAutomatic);
            assert_eq!(owner.confirmed(Next::Wait(Waiting::Merge(why))), None);
        }
        for why in [
            Waiting::Running(Step::MakeReady),
            Waiting::Evidence,
            Waiting::Reading,
            Waiting::Kind,
            Waiting::Scope,
            Waiting::Paused,
            Waiting::Repository,
        ] {
            assert!(
                matches!(
                    here.confirmed(Next::Wait(why)),
                    Some((Step::Merge, When(_)))
                ),
                "{why:?}"
            );
        }
        assert_eq!(
            here.confirmed(Next::Wait(Waiting::Running(Step::Merge))),
            None
        );
        assert_eq!(here.confirmed(Next::Reconcile(Step::Merge)), None);
        assert!(here.confirmed(Next::Reconcile(Step::MakeReady)).is_some());
        for hold in [
            Hold::Owner,
            Hold::Project,
            Hold::NewerDesign,
            Hold::TaskIsOver,
            Hold::KindChanged,
            Hold::LinkEnded,
        ] {
            assert_eq!(Why::Hold(hold).after_pause(), None);
        }
        for (why, wait) in [
            (Why::Hold(Hold::NeedsPerson), WaitFor::Checks),
            (Why::Moving, WaitFor::Move),
            (Why::TriesAt(0), WaitFor::Retry),
            (Why::FlagUnknown, WaitFor::Flag),
            (Why::NotMerged, WaitFor::Merge),
            (Why::NotLive(String::new()), WaitFor::Release),
            (Why::CannotTellLive(String::new()), WaitFor::Release),
            (Why::Watching { over: 0, of: 1 }, WaitFor::Checks),
            (
                Why::NotGood(Crossed {
                    watch: 0,
                    value: 1.,
                }),
                WaitFor::Checks,
            ),
            (Why::NumberUnknown(0), WaitFor::Checks),
            (Why::Gap(0), WaitFor::Checks),
            (Why::TooLittle { watch: 0, has: 0. }, WaitFor::Checks),
            (Why::ClockWentBack, WaitFor::Checks),
            (Why::LogsAreFetched, WaitFor::Logs),
            (Why::LogsAreRead, WaitFor::Logs),
            (Why::LogsUnknown(0), WaitFor::Logs),
        ] {
            assert_eq!(why.after_pause(), Some(wait), "{why:?}");
        }
    }
}
