//! What follows once a run on a task ended at the usage limit of its account. The owner chooses it for
//! each account. Without a choice nothing starts and they are asked. See decision 003.

use crate::{AccountKind, Budget};

/// What the owner can allow, beside being asked.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Step {
    /// Go on when the limit starts again.
    Reset,
    /// Go on now with a lighter model of the same account.
    Lighter,
    /// Go on now on another account.
    Backup,
}

impl Step {
    pub const ALL: [(Self, &'static str); 3] = [
        (Self::Reset, "reset"),
        (Self::Lighter, "lighter"),
        (Self::Backup, "backup"),
    ];

    pub fn name(self) -> &'static str {
        let found = Self::ALL.iter().find(|(known, _)| *known == self);
        found.expect("every step is listed").1
    }

    pub fn named(name: &str) -> Option<Self> {
        let found = Self::ALL.iter().find(|(_, known)| *known == name);
        found.map(|(step, _)| *step)
    }
}

/// An account, as far as these rules look at it.
#[derive(Clone, Copy, Debug)]
pub struct Account {
    pub kind: AccountKind,
    pub by_use: bool,
    /// Its agents came through a plugin, and Orchard has none any more. So nothing starts there.
    pub plugin: bool,
    pub budget: Budget,
    /// See [`crate::RoutePolicy::balanced`].
    pub balanced: bool,
}

impl Account {
    fn is_claude_plan(self) -> bool {
        self.kind == AccountKind::Claude && !self.by_use && !self.plugin
    }
}

/// Why the owner cannot choose something here.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum No {
    ClaudePlan,
    NothingStarts,
    AsksFirst,
    NoBudget,
    SameCompany,
    /// Its tool never says when a limit of it resets.
    NeverSaysWhen,
}

impl No {
    /// At the account itself, after the words that it asks the owner.
    pub fn at_the_account(self) -> &'static str {
        match self {
            Self::ClaudePlan => {
                "That is fixed for a Claude plan. Anthropic's terms let another program go on by \
                 itself only with an API key."
            }
            Self::AsksFirst => "You can change this once it may start work by itself.",
            Self::NoBudget => "You can change this once you allow it without a limit.",
            Self::NothingStarts => {
                "That is fixed, because its agents came through a plugin and nothing starts on it any \
                 more."
            }
            Self::NeverSaysWhen => {
                "That is fixed for Codex paid by use, because it never says for certain when a limit \
                 resets."
            }
            Self::SameCompany => self.as_a_backup(),
        }
    }

    /// Where the owner chooses it as the backup of another one.
    pub fn as_a_backup(self) -> &'static str {
        match self {
            Self::ClaudePlan => "Work on a Claude plan waits for your tap.",
            Self::NothingStarts => {
                "Its agents came through a plugin, and nothing starts on it any more."
            }
            Self::AsksFirst => "Let it start work by itself first.",
            // Only [`may_choose`] says the second, about the account at its limit.
            Self::NoBudget | Self::NeverSaysWhen => "Allow it without a limit first.",
            Self::SameCompany => {
                "It is a plan of the same company. A second plan may not be used to get around the \
                 limit of the first."
            }
        }
    }
}

/// Whether the owner can choose any [`Step`] for this account, or it always asks.
pub fn may_choose(account: Account) -> Result<(), No> {
    if account.plugin {
        Err(No::NothingStarts)
    } else if account.is_claude_plan() {
        Err(No::ClaudePlan)
    } else if account.by_use && account.kind == AccountKind::Codex {
        Err(No::NeverSaysWhen)
    } else {
        may_go_on(account)
    }
}

fn may_go_on(account: Account) -> Result<(), No> {
    if matches!(account.budget, Budget::NotSet | Budget::Spent) {
        Err(No::NoBudget)
    } else if !account.balanced {
        Err(No::AsksFirst)
    } else {
        Ok(())
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Starts {
    ByItself,
    /// It is proposed there, and the owner taps.
    WithATap,
}

/// How work goes on at this backup.
pub fn starts(to: Account) -> Starts {
    match to.is_claude_plan() {
        true => Starts::WithATap,
        false => Starts::ByItself,
    }
}

/// Whether work of `from` may go on at `to` when `from` is at its limit. This is about the two
/// accounts, and [`may_choose`] about `from` alone.
pub fn backup(from: Account, to: Account) -> Result<Starts, No> {
    if to.plugin || from.plugin {
        Err(No::NothingStarts)
    } else if !to.by_use && to.kind == from.kind {
        // Each kind is the tool of another company.
        Err(No::SameCompany)
    } else {
        match starts(to) {
            Starts::WithATap => Ok(Starts::WithATap),
            Starts::ByItself => may_go_on(to).map(|()| Starts::ByItself),
        }
    }
}

/// Why the owner cannot keep a rest of the limit here.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum NoRest {
    ByUse,
    Plugin,
    ClaudePlan,
}

impl NoRest {
    pub fn words(self) -> &'static str {
        match self {
            Self::ByUse => "It is paid by use, so it has no plan of which something could be left.",
            Self::Plugin => "Its agents came through a plugin, and nothing starts on it any more.",
            Self::ClaudePlan => {
                "Its tool does not tell Orchard what is left. So what you approved beforehand starts \
                 there however little that is."
            }
        }
    }
}

/// Whether the owner can keep a rest of this account's limit, see [`Rest`].
pub fn may_keep(account: Account) -> Result<(), NoRest> {
    if account.plugin {
        Err(NoRest::Plugin)
    } else if account.by_use {
        Err(NoRest::ByUse)
    } else if account.is_claude_plan() {
        Err(NoRest::ClaudePlan)
    } else {
        Ok(())
    }
}

/// What the owner keeps for themselves of the limit of an account, in percent. Below it nothing new
/// starts by itself. What runs goes on, and so do the owner's own taps.
pub const KEEPS: std::ops::RangeInclusive<u8> = 1..=99;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Rest {
    Enough,
    /// The place of the limit that has the least left.
    Below(usize),
    /// Nobody can say it, so nothing starts either.
    Unknown,
}

/// `left` has the whole percent of each limit that still counts, rounded down. The tool does not say which
/// of them a model draws on, so the smallest one decides. `unsure` means that there can be another one.
pub fn rest(keeps: u8, left: &[u8], unsure: bool) -> Rest {
    match left.iter().enumerate().min_by_key(|(_, left)| **left) {
        Some((place, left)) if *left < keeps => Rest::Below(place),
        Some(_) if !unsure => Rest::Enough,
        _ => Rest::Unknown,
    }
}

/// Whether that rest counts for what follows a limit. The lighter model is for the time when nothing is left
/// for the first one, and the tool does not say which limit is whose. So with it that model never started.
pub fn counts_the_rest(step: Step) -> bool {
    step != Step::Lighter
}

/// How often a run may go on after a reset without saving anything before the owner is asked.
pub const RESETS: usize = 2;

/// What is known at the moment when such a run ended, while the owner's choice held.
#[derive(Clone, Copy, Debug)]
pub struct Ended {
    pub step: Step,
    /// When the limit starts again, if the tool named a time, and when the run ended. In seconds.
    pub resets: Option<i64>,
    pub at: i64,
    /// Why Orchard started this run, if it was because of a limit before.
    pub came_by: Option<Step>,
    /// How many runs in a row, with this one, went on after a reset and saved nothing.
    pub fruitless: usize,
    /// It had the next model already, or its default could have been that model. Only for [`Step::Lighter`].
    pub had_it: bool,
    /// What would be next is at its own limit now.
    pub next_is_limited: bool,
}

/// Why the owner is asked although they chose something. It never changes again for the same run.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Asks {
    NoTime,
    TwoResets,
    /// It already went on somewhere else because of a limit.
    Stepped,
    SameModel,
    NextIsLimited,
}

/// How the store names them, and what the owner reads.
const ASKS: [(Asks, &str, &str); 5] = [
    (
        Asks::NoTime,
        "no_time",
        "it cannot tell for certain when the limit resets",
    ),
    (
        Asks::TwoResets,
        "two_resets",
        "the agent went on after two resets and saved nothing",
    ),
    (
        Asks::Stepped,
        "stepped",
        "it already went on with another agent because of a limit",
    ),
    (
        Asks::SameModel,
        "same_model",
        "the agent may have had the lighter model already",
    ),
    (
        Asks::NextIsLimited,
        "next_is_limited",
        "what you chose for this is at its limit too",
    ),
];

impl Asks {
    fn row(self) -> &'static (Self, &'static str, &'static str) {
        let row = ASKS.iter().find(|(known, ..)| *known == self);
        row.expect("every reason is listed")
    }

    pub fn name(self) -> &'static str {
        self.row().1
    }

    pub fn named(name: &str) -> Option<Self> {
        let row = ASKS.iter().find(|(_, known, _)| *known == name);
        row.map(|(why, ..)| *why)
    }

    /// After "Orchard asks you, because".
    pub fn words(self) -> &'static str {
        self.row().2
    }
}

/// Whether what the owner chose may follow. The first reason against it is the one that they read.
pub fn after(run: Ended) -> Result<(), Asks> {
    let first = |holds: bool, why| holds.then_some(why);
    let why = match run.step {
        // Otherwise it could go round between two accounts for ever.
        _ if matches!(run.came_by, Some(Step::Lighter | Step::Backup)) => Some(Asks::Stepped),
        // One that is over already says nothing about the next one.
        _ if run.resets.is_none_or(|at| at <= run.at) => Some(Asks::NoTime),
        // The owner can have chosen another step since.
        _ if run.fruitless >= RESETS => Some(Asks::TwoResets),
        Step::Reset => None,
        Step::Lighter => {
            first(run.had_it, Asks::SameModel).or(first(run.next_is_limited, Asks::NextIsLimited))
        }
        Step::Backup => first(run.next_is_limited, Asks::NextIsLimited),
    };
    why.map_or(Ok(()), Err)
}

/// Why a choice counts no more. It never comes back.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Over {
    TakenBack,
    Account,
    Person,
    SignedOut,
    Earlier,
    Budget,
    AsksFirst,
    Model,
}

const OVER: [(Over, &str, &str); 8] = [
    (Over::TakenBack, "taken_back", "you took that back"),
    (
        Over::Account,
        "account",
        "an account in your choice was changed",
    ),
    (Over::Person, "person", "another person is signed in"),
    (
        Over::SignedOut,
        "signed_out",
        "an account in your choice signed out",
    ),
    (
        Over::Earlier,
        "earlier",
        "Orchard doesn't know who was signed in when you allowed this",
    ),
    (
        Over::Budget,
        "budget",
        "you turned off automatic starts for an account in your choice",
    ),
    (
        Over::AsksFirst,
        "asks_first",
        "an account in your choice asks you first again",
    ),
    (
        Over::Model,
        "model",
        "the model that you chose is not listed any more",
    ),
];

impl Over {
    fn row(self) -> &'static (Self, &'static str, &'static str) {
        let row = OVER.iter().find(|(known, ..)| *known == self);
        row.expect("every reason is listed")
    }

    pub fn name(self) -> &'static str {
        self.row().1
    }

    pub fn named(name: &str) -> Option<Self> {
        let row = OVER.iter().find(|(_, known, _)| *known == name);
        row.map(|(why, ..)| *why)
    }

    /// After "What you chose for this limit ended, because".
    pub fn words(self) -> &'static str {
        self.row().2
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn nothing_starts_by_itself_below_the_rest_that_the_owner_keeps() {
        assert_eq!(rest(20, &[20, 90], false), Rest::Enough);
        assert_eq!(rest(20, &[90, 19], false), Rest::Below(1));
        assert_eq!(rest(20, &[7, 3, 5], true), Rest::Below(1), "surely below");
        assert_eq!(rest(20, &[90], true), Rest::Unknown);
        assert_eq!(rest(20, &[], false), Rest::Unknown);
        let counts = Step::ALL.map(|(step, _)| counts_the_rest(step));
        assert_eq!(counts, [true, false, true]);
    }

    #[test]
    fn only_a_plan_whose_tool_says_what_is_left_keeps_a_rest() {
        let google = Account {
            kind: AccountKind::Antigravity,
            ..PLAN
        };
        for account in [PLAN, google] {
            assert_eq!(may_keep(account), Ok(()));
            // It says nothing about who may start, so neither of these matters.
            let asks = Account {
                balanced: false,
                budget: Budget::NotSet,
                ..account
            };
            assert_eq!(may_keep(asks), Ok(()));
            let by_use = Account {
                by_use: true,
                ..account
            };
            assert_eq!(may_keep(by_use), Err(NoRest::ByUse));
            let plugin = Account {
                plugin: true,
                ..account
            };
            assert_eq!(may_keep(plugin), Err(NoRest::Plugin));
        }
        assert_eq!(may_keep(CLAUDE), Err(NoRest::ClaudePlan));
    }

    const PLAN: Account = Account {
        kind: AccountKind::Codex,
        by_use: false,
        plugin: false,
        budget: Budget::NoLimit,
        balanced: true,
    };
    const CLAUDE: Account = Account {
        kind: AccountKind::Claude,
        ..PLAN
    };
    const GOOGLE: Account = Account {
        kind: AccountKind::Antigravity,
        ..PLAN
    };

    fn by_use(account: Account) -> Account {
        Account {
            by_use: true,
            ..account
        }
    }

    #[test]
    fn a_claude_plan_and_an_unknown_company_always_ask() {
        // Nobody could keep a promise about a reset that its tool never names.
        assert_eq!(may_choose(by_use(PLAN)), Err(No::NeverSaysWhen));
        for account in [PLAN, GOOGLE, by_use(CLAUDE)] {
            assert_eq!(may_choose(account), Ok(()), "{account:?}");
        }
        assert_eq!(may_choose(CLAUDE), Err(No::ClaudePlan));
        for account in [PLAN, CLAUDE] {
            let plugin = Account {
                plugin: true,
                ..account
            };
            assert_eq!(may_choose(plugin), Err(No::NothingStarts));
            assert_eq!(backup(GOOGLE, plugin), Err(No::NothingStarts));
            assert_eq!(backup(plugin, GOOGLE), Err(No::NothingStarts));
        }
    }

    #[test]
    fn a_choice_needs_a_budget_and_an_account_that_does_not_ask_first() {
        for (account, why) in [
            (
                Account {
                    balanced: false,
                    ..PLAN
                },
                No::AsksFirst,
            ),
            (
                Account {
                    budget: Budget::NotSet,
                    ..PLAN
                },
                No::NoBudget,
            ),
            (
                Account {
                    budget: Budget::Spent,
                    ..PLAN
                },
                No::NoBudget,
            ),
        ] {
            assert_eq!(may_choose(account), Err(why));
            assert_eq!(backup(GOOGLE, account), Err(why));
            assert_eq!(backup(PLAN, by_use(account)), Err(why));
        }
    }

    #[test]
    fn a_backup_is_of_another_company_or_paid_by_use() {
        for (from, to, answer) in [
            (PLAN, PLAN, Err(No::SameCompany)),
            (GOOGLE, GOOGLE, Err(No::SameCompany)),
            (by_use(PLAN), PLAN, Err(No::SameCompany)),
            (PLAN, GOOGLE, Ok(Starts::ByItself)),
            (PLAN, by_use(PLAN), Ok(Starts::ByItself)),
            (PLAN, by_use(CLAUDE), Ok(Starts::ByItself)),
            (PLAN, CLAUDE, Ok(Starts::WithATap)),
            (by_use(CLAUDE), CLAUDE, Err(No::SameCompany)),
        ] {
            assert_eq!(backup(from, to), answer, "{from:?} {to:?}");
        }
        // The owner taps there, so what starts by itself does not count.
        let asks = Account {
            balanced: false,
            budget: Budget::NotSet,
            ..CLAUDE
        };
        assert_eq!(backup(PLAN, asks), Ok(Starts::WithATap));
    }

    const FIRST: Ended = Ended {
        step: Step::Reset,
        resets: Some(101),
        at: 100,
        came_by: None,
        fruitless: 0,
        had_it: false,
        next_is_limited: false,
    };

    #[test]
    fn it_goes_on_only_after_a_reset_that_somebody_named_and_that_is_to_come() {
        // The other two do not wait for it, but what nobody knows is never a reason to start something.
        for (step, _) in Step::ALL {
            let first = Ended { step, ..FIRST };
            assert_eq!(after(first), Ok(()));
            for resets in [None, Some(100), Some(99), Some(i64::MIN)] {
                assert_eq!(after(Ended { resets, ..first }), Err(Asks::NoTime));
            }
        }
    }

    #[test]
    fn after_two_resets_without_anything_saved_it_asks() {
        // Also if the owner chose another step meanwhile.
        for (step, _) in Step::ALL {
            let after = |fruitless| {
                after(Ended {
                    step,
                    came_by: Some(Step::Reset),
                    fruitless,
                    ..FIRST
                })
            };
            assert_eq!([after(0), after(1)], [Ok(()), Ok(())]);
            assert_eq!([after(2), after(3)], [Err(Asks::TwoResets); 2]);
        }
    }

    #[test]
    fn it_steps_aside_only_once() {
        for (step, _) in Step::ALL {
            for came_by in [Step::Lighter, Step::Backup] {
                let ended = Ended {
                    step,
                    came_by: Some(came_by),
                    ..FIRST
                };
                assert_eq!(after(ended), Err(Asks::Stepped), "{step:?} {came_by:?}");
            }
        }
    }

    #[test]
    fn it_does_not_go_where_the_limit_is_too() {
        for step in [Step::Lighter, Step::Backup] {
            let ended = Ended {
                step,
                next_is_limited: true,
                ..FIRST
            };
            assert_eq!(after(ended), Err(Asks::NextIsLimited));
        }
        let same = Ended {
            step: Step::Lighter,
            had_it: true,
            ..FIRST
        };
        assert_eq!(after(same), Err(Asks::SameModel));
    }

    #[test]
    fn every_word_of_the_store_comes_back() {
        for (step, name) in Step::ALL {
            assert_eq!((step.name(), Step::named(name)), (name, Some(step)));
        }
        for (why, name, words) in ASKS {
            assert_eq!((why.name(), Asks::named(name)), (name, Some(why)));
            assert_eq!(why.words(), words);
        }
        for (why, name, words) in OVER {
            assert_eq!((why.name(), Over::named(name)), (name, Some(why)));
            assert_eq!(why.words(), words);
        }
        assert_eq!(Step::named("ask"), None);
        assert_eq!(Asks::named(""), None);
        assert_eq!(Over::named(""), None);
    }
}
