//! For what was on screen: the next worker of each named phase, once, and nothing after that. The
//! owner gives it with the approval of a design, or with an answer for the phase that asked. See
//! decision 003.

#[derive(Clone, Copy, Debug, Default)]
pub struct Since {
    pub taken_back: bool,
    /// Also if the task was taken up again.
    pub dropped: bool,
    pub left_out: bool,
    /// Another approval, or a revision that nobody has approved yet.
    pub design: bool,
    /// The waits or the flag, also if they got stricter.
    pub waits: bool,
    /// A phase of the task got a worker on another account, or the owner took this one away.
    pub account: bool,
    /// Its tool did not say that the same person is signed in as at the approval.
    pub signed_in: bool,
    /// For an answer: earlier work was opened again, so the run that asked does not count any more.
    pub reopened: bool,
    /// The owner took back what the account may spend. Giving it again brings back no yes from before.
    pub budget: bool,
    /// The owner changed the base branch of the project, or where its work goes outside.
    pub starts_from: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Ended {
    TakenBack,
    Dropped,
    LeftOut,
    Design,
    Waits,
    Account,
    SignedIn,
    Reopened,
    Budget,
    StartsFrom,
}

impl Ended {
    pub fn words(self) -> &'static str {
        match self {
            Self::TakenBack => "you took that back",
            Self::Dropped => "it was dropped",
            Self::LeftOut => "you went on without it",
            Self::Design => "its brief changed",
            Self::Waits => "its flag or what it waits for changed",
            Self::Account => "its account was taken away, or a phase started on another one",
            Self::SignedIn => "its tool does not say that the same person is signed in",
            Self::Reopened => "earlier work was opened again",
            Self::Budget => "you took back what its account may spend",
            Self::StartsFrom => "you changed where its project's work starts",
        }
    }
}

/// For a tool that never says who is signed in. The owner reads this before they approve, and as
/// long as it holds.
pub fn runs_as(name: &str) -> String {
    format!("Orchard cannot tell who is signed in to {name}, so it runs as whoever that is then.")
}

pub fn ended(since: Since) -> Option<Ended> {
    let reasons = [
        (since.taken_back, Ended::TakenBack),
        (since.dropped, Ended::Dropped),
        (since.left_out, Ended::LeftOut),
        (since.design, Ended::Design),
        (since.waits, Ended::Waits),
        (since.account, Ended::Account),
        (since.signed_in, Ended::SignedIn),
        (since.reopened, Ended::Reopened),
        (since.budget, Ended::Budget),
        (since.starts_from, Ended::StartsFrom),
    ];
    let first = reasons.into_iter().find(|(is, _)| *is);
    first.map(|(_, why)| why)
}

/// What the owner is allowing, or which part of a previous yes is due.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Moment {
    Approve,
    Start,
    Retry,
    Answer,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Payer {
    Same,
    SignedOut,
    Uncertain,
    Changed,
    /// A known sign-out on a tool that cannot identify who returns.
    CannotProve,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Model {
    /// A resolved name, or no model was requested.
    Known,
    Alias,
    Unreadable,
    Missing,
    /// Only for names already kept by an older approval.
    Legacy,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Decision {
    Start,
    Wait,
    AskAgain,
    Refuse(Model),
}

pub fn choose_model(step: &str) -> String {
    format!("Choose a model for {step}.")
}

/// One decision for a new approval, the dispatcher and every view of the same start.
pub fn decide(at: Moment, payer: Payer, model: Model) -> Decision {
    match payer {
        Payer::Changed | Payer::CannotProve => Decision::AskAgain,
        Payer::SignedOut | Payer::Uncertain => Decision::Wait,
        Payer::Same => match model {
            Model::Known => Decision::Start,
            Model::Legacy if at != Moment::Approve => Decision::Start,
            _ => Decision::Refuse(model),
        },
    }
}

impl Decision {
    pub fn reason(self, at: Moment, account: &str, step: &str) -> Option<String> {
        Some(match self {
            Self::Start => return None,
            Self::Wait if at == Moment::Answer => format!("Sign in to {account}."),
            Self::Wait => format!("Waits until you are signed in to {account}."),
            Self::AskAgain => {
                format!("Please approve {step} again. {account} cannot confirm the same sign-in.")
            }
            Self::Refuse(Model::Unreadable) if at != Moment::Approve => {
                format!("Orchard cannot read the models of {account} now. It will try again.")
            }
            Self::Refuse(Model::Unreadable) => format!(
                "Orchard cannot read the models of {account} now. Try again or choose another account."
            ),
            Self::Refuse(Model::Missing) => format!(
                "{account} does not list the model {step}. You can still try it with a tap on Start."
            ),
            Self::Refuse(Model::Alias) if at != Moment::Approve => {
                format!("{step} is a short name on {account}. Choose its full name.")
            }
            Self::Refuse(_) => format!(
                "Choose the full name of {step} on {account} before approving a later start."
            ),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_approved_start_has_one_decision() {
        use super::{
            Decision,
            Decision::{AskAgain, Refuse, Wait},
            Model::*,
            Moment::*,
            Payer::*,
            decide,
        };
        for at in [Approve, Start, Retry, Answer] {
            for model in [Known, Alias, Unreadable, Missing, Legacy] {
                for payer in [Same, SignedOut, Uncertain, Changed, CannotProve] {
                    let allowed = model == Known || (model == Legacy && at != Approve);
                    let expected = match payer {
                        Same if allowed => Decision::Start,
                        Same => Refuse(model),
                        SignedOut | Uncertain => Wait,
                        Changed | CannotProve => AskAgain,
                    };
                    let result = decide(at, payer, model);
                    assert_eq!(result, expected, "{at:?} {payer:?} {model:?}");
                    assert_eq!(
                        result.reason(at, "Claude Code", "Review").is_none(),
                        result == Decision::Start
                    );
                }
            }
        }
    }

    #[test]
    fn each_change_alone_ends_it() {
        assert_eq!(ended(Since::default()), None);
        let of = |place| Since {
            taken_back: place == 0,
            dropped: place == 1,
            left_out: place == 2,
            design: place == 3,
            waits: place == 4,
            account: place == 5,
            signed_in: place == 6,
            reopened: place == 7,
            budget: place == 8,
            starts_from: place == 9,
        };
        use Ended::*;
        for (place, why) in [
            TakenBack, Dropped, LeftOut, Design, Waits, Account, SignedIn, Reopened, Budget,
            StartsFrom,
        ]
        .into_iter()
        .enumerate()
        {
            assert_eq!(ended(of(place)), Some(why));
        }
    }
}
