//! Who accepts the result of a phase, as the owner set it for a project. See decision 012. A
//! workflow only suggests, and this is what counts.

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Who {
    Owner,
    /// The Lead, and the owner as soon as Orchard sees a reason for doubt.
    LeadWhenSure,
}

impl Who {
    pub const ALL: [Self; 2] = [Self::Owner, Self::LeadWhenSure];

    pub fn name(self) -> &'static str {
        match self {
            Self::Owner => "owner",
            Self::LeadWhenSure => "lead_when_sure",
        }
    }

    pub fn named(name: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|who| who.name() == name)
    }
}

/// What has to hold for exactly the commit of the result before anybody but the owner accepts it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Need {
    ChecksPassed,
    IndependentReview,
}

impl Need {
    pub const ALL: [Self; 2] = [Self::ChecksPassed, Self::IndependentReview];

    pub fn name(self) -> &'static str {
        match self {
            Self::ChecksPassed => "checks_passed",
            Self::IndependentReview => "independent_review",
        }
    }

    pub fn named(name: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|need| need.name() == name)
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Phase<'a> {
    pub read_only: bool,
    pub is_review: bool,
    pub who: Who,
    pub needs: &'a [Need],
}

/// Why the phase at this place cannot be set like this.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Misfit {
    /// The owner may accept whatever they like, so a condition would promise something.
    OwnerWithNeeds(usize),
    /// No review of what was changed last has come by then.
    NoReviewBefore(usize),
}

pub fn may_be_set(phases: &[Phase<'_>]) -> Result<(), Misfit> {
    let mut reviewed = false;
    for (place, phase) in phases.iter().enumerate() {
        reviewed = phase.read_only && (reviewed || phase.is_review);
        if phase.who == Who::Owner && !phase.needs.is_empty() {
            return Err(Misfit::OwnerWithNeeds(place));
        }
        if phase.needs.contains(&Need::IndependentReview) && !reviewed {
            return Err(Misfit::NoReviewBefore(place));
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    const BUILD: Phase<'_> = Phase {
        read_only: false,
        is_review: false,
        who: Who::LeadWhenSure,
        needs: &[Need::ChecksPassed],
    };
    const REVIEW: Phase<'_> = Phase {
        read_only: true,
        is_review: true,
        who: Who::LeadWhenSure,
        needs: &Need::ALL,
    };
    const READ: Phase<'_> = Phase {
        is_review: false,
        ..REVIEW
    };

    #[test]
    fn a_condition_that_can_never_hold_is_refused() {
        let owner = |phase| Phase {
            who: Who::Owner,
            ..phase
        };
        let build_after_review = Phase {
            needs: &Need::ALL,
            ..BUILD
        };
        for (phases, expected) in [
            (&[BUILD, REVIEW, READ][..], Ok(())),
            (&[READ], Err(Misfit::NoReviewBefore(0))),
            (&[BUILD, READ, REVIEW], Err(Misfit::NoReviewBefore(1))),
            (
                &[BUILD, REVIEW, build_after_review],
                Err(Misfit::NoReviewBefore(2)),
            ),
            (
                &[BUILD, REVIEW, BUILD, READ],
                Err(Misfit::NoReviewBefore(3)),
            ),
            (&[BUILD, owner(REVIEW)], Err(Misfit::OwnerWithNeeds(1))),
        ] {
            assert_eq!(may_be_set(phases), expected);
        }
        for who in Who::ALL {
            assert_eq!(Who::named(who.name()), Some(who));
        }
        for need in Need::ALL {
            assert_eq!(Need::named(need.name()), Some(need));
        }
        assert_eq!(Who::named("lead"), None, "not yet");
    }
}
