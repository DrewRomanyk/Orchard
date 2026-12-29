//! See decision 012.

use crate::{document::Mentions, review::Word, touched::Touched};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Who {
    Owner,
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
    /// An agent works out the design in it. A review there read a design and no change.
    pub designs: bool,
    pub who: Who,
    pub needs: &'a [Need],
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Misfit {
    /// The owner may accept whatever they like, so a condition would promise something.
    OwnerWithNeeds(usize),
    /// No review of what was changed last has come by then.
    NoReviewBefore(usize),
    /// `clear` can come although a command of the project could not run for the review. So it is
    /// only a condition together with the checks.
    ReviewWithoutChecks(usize),
    /// No step that designs has a result that somebody accepts. Only the owner approves a design.
    OnlyTheOwnerApproves(usize),
}

pub fn may_be_set(phases: &[Phase<'_>]) -> Result<(), Misfit> {
    let mut reviewed = false;
    for (place, phase) in phases.iter().enumerate() {
        reviewed = phase.read_only && !phase.designs && (reviewed || phase.is_review);
        if phase.designs && phase.who != Who::Owner {
            return Err(Misfit::OnlyTheOwnerApproves(place));
        }
        if phase.who == Who::Owner && !phase.needs.is_empty() {
            return Err(Misfit::OwnerWithNeeds(place));
        }
        if phase.needs.contains(&Need::IndependentReview) && !reviewed {
            return Err(Misfit::NoReviewBefore(place));
        }
        if phase.needs == [Need::IndependentReview] {
            return Err(Misfit::ReviewWithoutChecks(place));
        }
    }
    Ok(())
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Checks {
    None,
    Passed,
    /// At least one failed, is missing, was left out or still runs.
    NotPassed,
}

/// All from one moment, for exactly the commit and approval of the result.
#[derive(Clone, Debug)]
pub struct Seen<'a> {
    pub of_pull_request: bool,
    pub checks: Checks,
    pub review: Option<Word>,
    /// Any review that still counts found something.
    pub found_something: bool,
    /// Any review of this commit says so, also one that counts no more. A no is stronger than a
    /// later yes.
    pub outside_design: bool,
    /// Any review that counts did not say whether the change stayed inside the approved design.
    pub scope_unknown: bool,
    /// The Lead answered a question of that review or wrote to it.
    pub review_steered: bool,
    pub names_gaps: bool,
    /// The Lead answered a question of this phase itself, and the owner did not answer it since.
    pub lead_answered: bool,
    /// What the approved design says about what only the owner decides.
    pub design: &'a Mentions,
    /// The Lead works on the account that the owner had on screen when they set this.
    pub same_account: bool,
    /// As when Orchard looked at the change. False also if one ran again.
    pub same_checks: bool,
    /// `None` if nobody knows where the work began, and so what it changed.
    pub touched: Option<&'a Touched>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Doubt {
    OfPullRequest,
    NoChecks,
    ChecksNotPassed,
    NoReview,
    ReviewSteered,
    ReviewFound,
    OutsideDesign,
    ScopeUnknown,
    Gaps,
    LeadAnswered,
    DesignSays(Vec<String>),
    /// Nobody can tell under which heading these words stand.
    DesignUnclear(Vec<String>),
    OddHeading,
    OtherAccount,
    OtherChecks,
    UnknownChange,
    Steering(Vec<String>),
    CheckChanged(Vec<String>),
    Unread(Vec<String>),
}

impl Doubt {
    /// Shown to the owner beside the result.
    pub fn words(&self) -> String {
        match self {
            Self::OfPullRequest => {
                "It reviews a pull request. Whoever wrote that can steer what the reviewer says, \
                 so only you accept it."
                    .into()
            }
            Self::NoChecks => "The project has no checks.".into(),
            Self::ChecksNotPassed => "Not every check passed.".into(),
            Self::NoReview => "No independent review of this commit said that it is clear.".into(),
            Self::ReviewSteered => {
                "The Lead answered a question of the review or wrote to it, so the review is not \
                 independent of it."
                    .into()
            }
            Self::ReviewFound => "A review of this commit found something.".into(),
            Self::OutsideDesign => {
                "A review of this commit says that a part of the change is outside what you \
                 approved."
                    .into()
            }
            Self::ScopeUnknown => {
                "A review of this commit did not say whether the change stayed inside what you \
                 approved."
                    .into()
            }
            Self::Gaps => "The result names a gap.".into(),
            Self::LeadAnswered => {
                "The Lead answered a question of this phase, so it would accept its own reading."
                    .into()
            }
            Self::DesignSays(about) => {
                format!("The brief says something under {}.", about.join(", "))
            }
            Self::DesignUnclear(about) => format!(
                "Orchard cannot tell what stands under which heading of the brief, and it \
                 mentions {}.",
                about.join(", ")
            ),
            Self::OddHeading => {
                "A heading of the brief cannot be read for certain. It holds a hidden character, a \
                 letter that is not a plain one, such as an umlaut, or marks that hide a word."
                    .into()
            }
            Self::OtherChecks => {
                "A check changed or ran again after Orchard looked at the result.".into()
            }
            Self::UnknownChange => {
                "Orchard cannot tell where this work began, so nobody knows what it changed.".into()
            }
            Self::OtherAccount => {
                "The Lead works on another account than when you allowed this.".into()
            }
            Self::Steering(files) => {
                format!(
                    "The change touches files that agents follow: {}.",
                    files.join(", ")
                )
            }
            Self::CheckChanged(files) => {
                format!(
                    "The change touches what a check runs: {}.",
                    files.join(", ")
                )
            }
            Self::Unread(files) => match &files[..] {
                [one] => format!("The Lead cannot read what changed in {one}."),
                all => format!("The Lead cannot read what changed in {} files.", all.len()),
            },
        }
    }
}

/// Signs and no proof: a worker can leave out a gap, and a test can be weakened. The Lead may
/// accept only if this is empty.
pub fn doubts(needs: &[Need], seen: &Seen<'_>) -> Vec<Doubt> {
    let needs_review = needs.contains(&Need::IndependentReview);
    let no_checks = seen.checks == Checks::None && needs.contains(&Need::ChecksPassed);
    let not_clear = seen.review != Some(Word::Clear);
    let about = |names: &[&str]| names.iter().map(|one| (*one).into()).collect();
    let (says, maybe) = (&seen.design.under[..], &seen.design.somewhere[..]);
    let nothing = Touched::default();
    let touched = seen.touched.unwrap_or(&nothing);
    let all = [
        (seen.of_pull_request, Doubt::OfPullRequest),
        (no_checks, Doubt::NoChecks),
        (seen.checks == Checks::NotPassed, Doubt::ChecksNotPassed),
        (needs_review && not_clear, Doubt::NoReview),
        (needs_review && seen.review_steered, Doubt::ReviewSteered),
        (seen.found_something, Doubt::ReviewFound),
        (seen.outside_design, Doubt::OutsideDesign),
        (seen.scope_unknown, Doubt::ScopeUnknown),
        (seen.names_gaps, Doubt::Gaps),
        (seen.lead_answered, Doubt::LeadAnswered),
        (!says.is_empty(), Doubt::DesignSays(about(says))),
        (!maybe.is_empty(), Doubt::DesignUnclear(about(maybe))),
        (seen.design.odd_heading, Doubt::OddHeading),
        (!seen.same_account, Doubt::OtherAccount),
        (!seen.same_checks, Doubt::OtherChecks),
        (seen.touched.is_none(), Doubt::UnknownChange),
        (
            !touched.steering.is_empty(),
            Doubt::Steering(touched.steering.clone()),
        ),
        (
            !touched.checks.is_empty(),
            Doubt::CheckChanged(touched.checks.clone()),
        ),
        (
            !touched.unread.is_empty(),
            Doubt::Unread(touched.unread.clone()),
        ),
    ];
    let all = all.into_iter().filter(|(holds, _)| *holds);
    all.map(|(_, doubt)| doubt).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    const BUILD: Phase<'_> = Phase {
        read_only: false,
        is_review: false,
        designs: false,
        who: Who::LeadWhenSure,
        needs: &[Need::ChecksPassed],
    };
    const REVIEW: Phase<'_> = Phase {
        read_only: true,
        is_review: true,
        designs: false,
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
        let designs = |phase| Phase {
            designs: true,
            needs: &[],
            ..phase
        };
        let reviewed_design = owner(designs(REVIEW));
        for (phases, expected) in [
            (&[BUILD, REVIEW, READ][..], Ok(())),
            (&[reviewed_design, BUILD, REVIEW], Ok(())),
            (&[designs(READ)], Err(Misfit::OnlyTheOwnerApproves(0))),
            (&[reviewed_design, READ], Err(Misfit::NoReviewBefore(1))),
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
            (
                &[
                    BUILD,
                    Phase {
                        needs: &[Need::IndependentReview],
                        ..REVIEW
                    },
                ],
                Err(Misfit::ReviewWithoutChecks(1)),
            ),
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

    #[test]
    fn each_doubt_alone_gives_the_result_to_the_owner() {
        let unread = Touched {
            unread: vec!["bell.png".into()],
            ..Touched::default()
        };
        let (nothing, checks, steering) = (
            Touched {
                others: vec!["tests/a.rs".into()],
                ..Touched::default()
            },
            Touched {
                checks: vec!["check.sh".into()],
                ..Touched::default()
            },
            Touched {
                steering: vec!["AGENTS.md".into()],
                ..Touched::default()
            },
        );
        let good = Seen {
            of_pull_request: false,
            checks: Checks::Passed,
            review: Some(Word::Clear),
            found_something: false,
            outside_design: false,
            scope_unknown: false,
            review_steered: false,
            names_gaps: false,
            lead_answered: false,
            design: &Mentions::default(),
            same_account: true,
            same_checks: true,
            touched: Some(&nothing),
        };
        assert_eq!(
            doubts(&Need::ALL, &good),
            [],
            "a changed test is only named"
        );
        type Change<'a> = fn(&mut Seen<'a>);
        // The last is whether it counts also without a named condition.
        let cases: [(Change<'_>, Doubt, bool); 13] = [
            (|s| s.of_pull_request = true, Doubt::OfPullRequest, true),
            (|s| s.checks = Checks::None, Doubt::NoChecks, false),
            (
                |s| s.checks = Checks::NotPassed,
                Doubt::ChecksNotPassed,
                true,
            ),
            (|s| s.review = None, Doubt::NoReview, false),
            (|s| s.review_steered = true, Doubt::ReviewSteered, false),
            (|s| s.found_something = true, Doubt::ReviewFound, true),
            (|s| s.outside_design = true, Doubt::OutsideDesign, true),
            (|s| s.scope_unknown = true, Doubt::ScopeUnknown, true),
            (|s| s.names_gaps = true, Doubt::Gaps, true),
            (|s| s.lead_answered = true, Doubt::LeadAnswered, true),
            (|s| s.same_account = false, Doubt::OtherAccount, true),
            (|s| s.same_checks = false, Doubt::OtherChecks, true),
            (|s| s.touched = None, Doubt::UnknownChange, true),
        ];
        let try_one = |seen: &Seen<'_>, doubt: &Doubt, always: bool| {
            assert_eq!(doubts(&Need::ALL, seen), std::slice::from_ref(doubt));
            assert_eq!(doubts(&[], seen).len(), usize::from(always), "{doubt:?}");
            assert!(doubt.words().ends_with('.'));
        };
        for (change, doubt, always) in &cases {
            let mut seen = good.clone();
            change(&mut seen);
            try_one(&seen, doubt, *always);
        }
        // The condition asks for the word itself, and not only that nobody said the other one.
        let findings = Seen {
            review: Some(Word::Findings),
            ..good.clone()
        };
        try_one(&findings, &Doubt::NoReview, false);
        let (says, maybe, odd) = (
            Mentions {
                under: vec!["Money"],
                ..Mentions::default()
            },
            Mentions {
                somewhere: vec!["Money"],
                ..Mentions::default()
            },
            Mentions {
                odd_heading: true,
                ..Mentions::default()
            },
        );
        for (design, doubt) in [
            (&says, Doubt::DesignSays(vec!["Money".into()])),
            (&maybe, Doubt::DesignUnclear(vec!["Money".into()])),
            (&odd, Doubt::OddHeading),
        ] {
            let seen = Seen {
                design,
                ..good.clone()
            };
            try_one(&seen, &doubt, true);
        }
        for (touched, doubt) in [
            (&checks, Doubt::CheckChanged(vec!["check.sh".into()])),
            (&steering, Doubt::Steering(vec!["AGENTS.md".into()])),
            (&unread, Doubt::Unread(vec!["bell.png".into()])),
        ] {
            let seen = Seen {
                touched: Some(touched),
                ..good.clone()
            };
            try_one(&seen, &doubt, true);
        }
    }
}
