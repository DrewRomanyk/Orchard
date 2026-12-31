//! Whether the agent of the last run goes on in its own conversation, or a new one takes over from
//! the saved work. Whoever wants to know that asks here, so that there is one answer.

/// How many characters a conversation may have, as Orchard's own log counts them, so that its agent
/// still goes on. Nobody measured what is best. It is a guess of about 100,000 tokens: every request
/// brings all of them along, and a tool that has to shorten its conversation forgets by itself.
pub const LONGEST: i64 = 400_000;

/// The last run that the same agent could go on from, and what is known now. That is one of this step, or
/// of an earlier step of the same phase of the workflow, if both are for the agent of that phase.
#[derive(Clone, Copy, Debug)]
#[allow(clippy::struct_excessive_bools)] // Each is a fact of its own.
pub struct Facts<'a> {
    /// The phase begins anew, because work before it changed. So does a review of repaired work.
    pub begins_anew: bool,
    /// The conversation has work in it that is undone now, because an earlier step was opened again. Its
    /// agent would still believe in it.
    pub has_undone: bool,
    pub same_design: bool,
    pub same_account: bool,
    /// Who was signed in then and who is now. `None` if the tool did not say.
    pub people: (Option<&'a str>, Option<&'a str>),
    /// What was chosen for the last run and what is chosen now. `None` is what the tool takes by itself.
    pub chosen: (Option<&'a str>, Option<&'a str>),
    /// The model that its tool asked for by name. Whichever answered is up to the service, each time anew,
    /// also for a new agent.
    pub had: Option<&'a str>,
    pub tool_can: bool,
    /// The conversation is there, and its agent read its whole assignment in it.
    pub is_kept: bool,
    /// Nothing of the last run is left, and what it did not save was put aside.
    pub is_over: bool,
    /// The last run was to go on with it already and never got to work.
    pub was_stuck: bool,
    pub length: i64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Agent {
    /// The first of its phase.
    First,
    Same,
    New(Why),
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Why {
    BeginsAnew,
    HasUndone,
    NewDesign,
    OtherAccount,
    OtherPerson,
    UnknownPerson,
    OtherModel,
    UnknownModel,
    ToolCannot,
    NotKept,
    NotOver,
    Stuck,
    TooLong,
}

/// How the store names them, and the words after "because".
const WHY: [(Why, &str, &str); 13] = [
    (
        Why::BeginsAnew,
        "begins_anew",
        "work before this step changed",
    ),
    (
        Why::HasUndone,
        "has_undone",
        "the last one still had work in mind that is undone now",
    ),
    (
        Why::NewDesign,
        "new_design",
        "you said yes to another version",
    ),
    (Why::OtherAccount, "other_account", "the account is another"),
    (
        Why::OtherPerson,
        "other_person",
        "another person is signed in, or the account was changed",
    ),
    (
        Why::UnknownPerson,
        "unknown_person",
        "Orchard cannot tell whether the same person is signed in",
    ),
    (Why::OtherModel, "other_model", "the model is another"),
    (
        Why::UnknownModel,
        "unknown_model",
        "Orchard cannot tell which model the last one had",
    ),
    (
        Why::ToolCannot,
        "tool_cannot",
        "Orchard cannot go on with a thread in this tool",
    ),
    (
        Why::NotKept,
        "not_kept",
        "the thread of the last one is not there",
    ),
    (
        Why::NotOver,
        "not_over",
        "the last one may still be running",
    ),
    (
        Why::Stuck,
        "stuck",
        "the last one never got to work in its thread",
    ),
    (
        Why::TooLong,
        "too_long",
        "the thread of the last one was too long",
    ),
];

impl Why {
    fn row(self) -> &'static (Self, &'static str, &'static str) {
        let row = WHY.iter().find(|(known, ..)| *known == self);
        row.expect("every reason is listed")
    }

    pub fn name(self) -> &'static str {
        self.row().1
    }

    /// The words after "because".
    pub fn says(self) -> &'static str {
        self.row().2
    }

    pub fn named(name: &str) -> Option<Self> {
        let row = WHY.iter().find(|(_, known, _)| *known == name);
        row.map(|(why, ..)| *why)
    }
}

impl Agent {
    /// What the owner reads in the conversation. Nothing at the first one.
    pub fn says(self) -> Option<String> {
        match self {
            Self::First => None,
            Self::Same => Some("The same agent goes on.".into()),
            Self::New(why) => Some(format!("A new agent took over, because {}.", why.row().2)),
        }
    }
}

/// `None` for the first run of its phase. The first reason that holds is the one that is told.
///
/// The same one goes on only inside of its own phase of the workflow, and never into a review or out of
/// one, so nobody who made something reviews it here. The store looks for `last` only where that holds.
pub fn next(last: Option<Facts<'_>>) -> Agent {
    next_with_model(last, false)
}

/// A repeated request in the same conversation keeps what the tool actually asked for. An
/// alias may point to a different model today. A different request is still a new choice.
pub fn kept_model<'a>(
    (before, now): (Option<&str>, Option<&'a str>),
    recorded: Option<&'a str>,
) -> Option<&'a str> {
    if before == now { recorded.or(now) } else { now }
}

/// A choice for the retained conversation can supply a name when the tool did not record one.
pub fn next_with_model(last: Option<Facts<'_>>, keep: bool) -> Agent {
    let Some(last) = last else {
        return Agent::First;
    };
    let person = match last.people {
        (Some(then), Some(now)) if then == now => None,
        (Some(_), Some(_)) => Some(Why::OtherPerson),
        _ => Some(Why::UnknownPerson),
    };
    let now = kept_model(last.chosen, last.had);
    let model = match (last.chosen.0, now) {
        // By itself the tool can take another one today, so the old one has to be named to it.
        (None, None) => last.had.is_none().then_some(Why::UnknownModel),
        (None, Some(_)) if keep && last.had.is_none() => None,
        (_, Some(now)) if last.had.is_some() => (last.had != Some(now)).then_some(Why::OtherModel),
        // The page sends the full name, also of what was left to the tool or had a short name then.
        (then, now) => {
            (then != now && (now.is_none() || last.had != now)).then_some(Why::OtherModel)
        }
    };
    let first = |holds: bool, why| holds.then_some(why);
    let why = first(last.begins_anew, Why::BeginsAnew)
        .or(first(last.has_undone, Why::HasUndone))
        .or(first(!last.same_design, Why::NewDesign))
        .or(first(!last.same_account, Why::OtherAccount))
        .or(first(!last.tool_can, Why::ToolCannot))
        .or(first(!last.is_kept, Why::NotKept))
        .or(person)
        .or(model)
        .or(first(!last.is_over, Why::NotOver))
        .or(first(last.was_stuck, Why::Stuck))
        .or(first(last.length > LONGEST, Why::TooLong));
    why.map_or(Agent::Same, Agent::New)
}

#[cfg(test)]
mod tests {
    use super::*;

    const GOOD: Facts<'static> = Facts {
        begins_anew: false,
        has_undone: false,
        same_design: true,
        same_account: true,
        people: (Some("kim"), Some("kim")),
        chosen: (Some("large"), Some("large")),
        had: None,
        tool_can: true,
        is_kept: true,
        is_over: true,
        was_stuck: false,
        length: LONGEST,
    };

    #[test]
    fn the_same_agent_goes_on_only_if_nothing_speaks_against_it() {
        assert_eq!(next(None), Agent::First);
        assert_eq!(next(Some(GOOD)), Agent::Same);
        type Change<'a> = &'a dyn Fn(&mut Facts<'static>);
        let changed: [(Change<'_>, Why); 15] = [
            (&|f| f.begins_anew = true, Why::BeginsAnew),
            (&|f| f.has_undone = true, Why::HasUndone),
            (&|f| f.same_design = false, Why::NewDesign),
            (&|f| f.same_account = false, Why::OtherAccount),
            (&|f| f.people.1 = Some("lee"), Why::OtherPerson),
            (&|f| f.people = (None, None), Why::UnknownPerson),
            (&|f| f.people.0 = None, Why::UnknownPerson),
            (&|f| f.people.1 = None, Why::UnknownPerson),
            (&|f| f.chosen.1 = Some("small"), Why::OtherModel),
            (&|f| f.chosen.1 = None, Why::OtherModel),
            (&|f| f.tool_can = false, Why::ToolCannot),
            (&|f| f.is_kept = false, Why::NotKept),
            (&|f| f.is_over = false, Why::NotOver),
            (&|f| f.was_stuck = true, Why::Stuck),
            (&|f| f.length = LONGEST + 1, Why::TooLong),
        ];
        for (change, why) in changed {
            let mut facts = GOOD;
            change(&mut facts);
            assert_eq!(next(Some(facts)), Agent::New(why), "{facts:?}");
        }
    }

    #[test]
    fn a_model_that_nobody_chose_has_to_be_known() {
        let by_itself = Facts {
            chosen: (None, None),
            ..GOOD
        };
        assert_eq!(next(Some(by_itself)), Agent::New(Why::UnknownModel));
        assert_eq!(
            super::next_with_model(Some(by_itself), true),
            Agent::New(Why::UnknownModel)
        );
        assert_eq!(
            super::next_with_model(
                Some(Facts {
                    had: Some("large"),
                    ..by_itself
                }),
                true
            ),
            Agent::Same
        );
        assert_eq!(
            super::next_with_model(
                Some(Facts {
                    chosen: (None, Some("large")),
                    ..by_itself
                }),
                true
            ),
            Agent::Same
        );
        let named = Facts {
            had: Some("large"),
            ..by_itself
        };
        assert_eq!(next(Some(named)), Agent::Same);
    }

    #[test]
    fn a_full_name_is_no_other_model_if_the_tool_asked_for_that_one_already() {
        for then in [None, Some("big")] {
            let facts = |had, now| Facts {
                chosen: (then, now),
                had,
                ..GOOD
            };
            let next = |had, now| next(Some(facts(had, now)));
            assert_eq!(next(Some("big-2"), Some("big-2")), Agent::Same);
            let other = Agent::New(Why::OtherModel);
            assert_eq!(next(Some("big-2"), Some("big-3")), other);
            assert_eq!(next(None, Some("big-2")), other, "nobody knows it");
        }
    }

    #[test]
    fn the_short_name_of_a_conversation_keeps_its_recorded_model() {
        let original = Some("claude-opus-5-6");
        let short = Some("opus");
        assert_eq!(kept_model((short, short), original), original);
        let last = Facts {
            chosen: (short, short),
            had: original,
            ..GOOD
        };
        assert_eq!(next(Some(last)), Agent::Same);
        assert_eq!(
            next(Some(Facts {
                chosen: (short, Some("claude-opus-6")),
                ..last
            })),
            Agent::New(Why::OtherModel)
        );
    }

    #[test]
    fn every_reason_has_a_name_and_words_of_its_own() {
        for (why, name, words) in WHY {
            assert_eq!(Why::named(name), Some(why));
            let says = Agent::New(why).says().unwrap();
            assert!(says.contains(words), "{says}");
        }
        assert_eq!(Why::named("whatever"), None);
        assert_eq!(Agent::First.says(), None);
    }
}
