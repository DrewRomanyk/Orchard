//! The owner approves beforehand that phases of a task start by themselves. See decision 003.
//!
//! It is for what was on screen: the design, the account and what the task waits for. If one of
//! these changes, the owner is asked again. It holds for the first worker of each phase that it
//! names, and for nothing after that.

/// What happened since the owner approved it.
#[derive(Clone, Copy, Debug, Default)]
pub struct Since {
    pub taken_back: bool,
    /// Also if the task was taken up again.
    pub dropped: bool,
    /// The owner went on without the phases that were left.
    pub left_out: bool,
    /// Another approval, or a revision that nobody has approved yet.
    pub design: bool,
    /// The waits or the flag, also if they got stricter.
    pub waits: bool,
    /// A phase of the task got a worker on another account, or the owner took this one away.
    pub account: bool,
    /// Its tool did not say that the same person is signed in as at the approval.
    pub signed_in: bool,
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
}

impl Ended {
    pub fn words(self) -> &'static str {
        match self {
            Self::TakenBack => "you took that back",
            Self::Dropped => "it was dropped",
            Self::LeftOut => "you went on without it",
            Self::Design => "its design changed",
            Self::Waits => "its flag or what it waits for changed",
            Self::Account => "its account was taken away, or a phase started on another one",
            Self::SignedIn => "its tool does not say that the same person is signed in",
        }
    }
}

/// What it means that a tool never says who is signed in. The owner reads it before they approve, and
/// as long as that holds.
pub fn runs_as(name: &str) -> String {
    format!("Orchard cannot tell who is signed in to {name}, so it runs as whoever that is then.")
}

/// Why it does not hold any more. `None` if it does.
pub fn ended(since: Since) -> Option<Ended> {
    let reasons = [
        (since.taken_back, Ended::TakenBack),
        (since.dropped, Ended::Dropped),
        (since.left_out, Ended::LeftOut),
        (since.design, Ended::Design),
        (since.waits, Ended::Waits),
        (since.account, Ended::Account),
        (since.signed_in, Ended::SignedIn),
    ];
    let first = reasons.into_iter().find(|(is, _)| *is);
    first.map(|(_, why)| why)
}

#[cfg(test)]
mod tests {
    use super::*;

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
        };
        use Ended::{Account, Design, Dropped, LeftOut, SignedIn, TakenBack, Waits};
        for (place, why) in [
            TakenBack, Dropped, LeftOut, Design, Waits, Account, SignedIn,
        ]
        .into_iter()
        .enumerate()
        {
            assert_eq!(ended(of(place)), Some(why));
        }
    }
}
