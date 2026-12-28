//! What the owner keeps for a person, whatever a workflow, a rule, a Lead or an approval from before
//! says. It only ever takes away. See decision 021.

use crate::artifact::{Condition, Of, Test, Value};

/// Something that Orchard could do without a tap. **A new way by itself belongs to one of these.**
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Action {
    /// A worker or a Lead, also one that goes on.
    Start,
    /// The result of a phase, by the Lead.
    Accept,
    /// Accepted work to where the project's work goes, also a later commit.
    Push,
    Open,
    /// Any words on a pull request.
    Answer,
    Merge,
    /// More people get a flag. Turning it off is never kept back.
    Flag,
    /// Whatever else a rule does at something outside.
    Outside,
}

const PULL_REQUEST: &str = "orchard/pull-request";
const FLAG: &str = "orchard/flag-file";

impl Action {
    /// In the order of the page.
    pub const ALL: [Self; 8] = [
        Self::Start,
        Self::Accept,
        Self::Push,
        Self::Open,
        Self::Answer,
        Self::Merge,
        Self::Flag,
        Self::Outside,
    ];

    pub fn name(self) -> &'static str {
        match self {
            Self::Start => "start",
            Self::Accept => "accept",
            Self::Push => "push",
            Self::Open => "open",
            Self::Answer => "answer",
            Self::Merge => "merge",
            Self::Flag => "flag",
            Self::Outside => "outside",
        }
    }

    pub fn named(name: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|one| one.name() == name)
    }

    /// What it is by its name alone. One that merges is a merge at every kind, and one that nobody knows is
    /// still something outside.
    fn of_kind(kind: &str, runs: &str) -> Self {
        match (kind, runs) {
            (_, "merge") => Self::Merge,
            (PULL_REQUEST, "answer" | "comment") => Self::Answer,
            (FLAG, _) => Self::Flag,
            _ => Self::Outside,
        }
    }

    /// Beside its switch.
    pub fn title(self) -> &'static str {
        match self {
            Self::Start => "Start an agent",
            Self::Accept => "Accept a result",
            Self::Push => "Push a commit",
            Self::Open => "Open a pull request",
            Self::Answer => "Answer on a pull request",
            Self::Merge => "Merge a pull request",
            Self::Flag => "Open a flag for more people",
            Self::Outside => "Change anything else outside Orchard",
        }
    }

    fn doing(self) -> &'static str {
        match self {
            Self::Start => "Starting an agent",
            Self::Accept => "Accepting a result",
            Self::Push => "Pushing a commit",
            Self::Open => "Opening a pull request",
            Self::Answer => "Answering on a pull request",
            Self::Merge => "Merging a pull request",
            Self::Flag => "Opening a flag for more people",
            Self::Outside => "Changing this",
        }
    }
}

/// An action of a kind, as it is here with everything that the owner changed about it.
#[derive(Clone, Copy, Debug)]
pub struct Does<'a> {
    pub kind: &'a str,
    /// What the owner and agents call it.
    pub name: &'a str,
    /// What its program is told.
    pub runs: &'a str,
    /// How a request that it makes shows that it happened.
    pub happened: &'a [Condition],
}

impl Does<'_> {
    /// All that it is, and one of them is enough to keep it for a person. The owner can let a comment such
    /// as `/merge` stand in for the merge, and that both writes and merges.
    pub fn all(self) -> Vec<Action> {
        let merged = |one: &Condition| {
            one.of == Of::Field("state".into())
                && one.test == Test::Is(Value::Text("merged".into()))
        };
        let merges = self.happened.iter().any(merged).then_some(Action::Merge);
        let named = Action::of_kind(self.kind, self.name);
        let named = (named != Action::Outside).then_some(named);
        let mut all: Vec<_> = merges.into_iter().chain(named).collect();
        all.push(Action::of_kind(self.kind, self.runs));
        all.dedup();
        all
    }
}

/// Where the owner can say it. The widest comes first.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum Level {
    Space,
    Project,
    Initiative,
}

/// **The one rule.** Any level is enough, so the strictest of them wins, and no other level gives it
/// back. If there are more, this is the widest, because without that one the others would not matter.
pub fn strictest<T>(all: impl IntoIterator<Item = (Level, T)>) -> Option<(Level, T)> {
    all.into_iter().min_by_key(|(level, _)| *level)
}

/// Why it waits, in one sentence. `name` is that of the project or the initiative.
pub fn says(action: Action, level: Level, name: &str) -> String {
    let doing = action.doing();
    match level {
        Level::Space => format!("{doing} always needs a person in this space."),
        Level::Project => format!("{doing} always needs a person in “{name}”."),
        Level::Initiative => format!("{doing} always needs a person in the initiative “{name}”."),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_action_has_its_own_name_and_words() {
        for action in Action::ALL {
            assert_eq!(Action::named(action.name()), Some(action));
            let same = |other: &&Action| other.title() == action.title();
            assert_eq!(Action::ALL.iter().filter(same).count(), 1, "{action:?}");
        }
        assert_eq!(Action::named("marge"), None);
    }

    #[test]
    fn any_level_is_enough_and_the_widest_one_is_named() {
        use Level::{Initiative, Project, Space};
        assert_eq!(strictest::<()>([]), None);
        for level in [Space, Project, Initiative] {
            assert_eq!(strictest([(level, ())]), Some((level, ())));
        }
        let all = [(Initiative, 3), (Space, 1), (Project, 2)];
        assert_eq!(strictest(all), Some((Space, 1)));
        assert_eq!(strictest([all[0], all[2]]), Some((Project, 2)));
    }

    #[test]
    fn whatever_a_rule_can_do_belongs_to_one_of_them() {
        let of = Action::of_kind;
        assert_eq!(of(PULL_REQUEST, "merge"), Action::Merge);
        assert_eq!(of("mine/other-host", "merge"), Action::Merge);
        assert_eq!(of(PULL_REQUEST, "answer"), Action::Answer);
        assert_eq!(of(PULL_REQUEST, "comment"), Action::Answer);
        assert_eq!(of(PULL_REQUEST, "close"), Action::Outside);
        assert_eq!(of(FLAG, "set_share"), Action::Flag);
        assert_eq!(of("orchard/jira-ticket", "comment"), Action::Outside);
        assert_eq!(of("mine/other", "something new"), Action::Outside);
    }

    #[test]
    fn what_stands_in_for_a_merge_is_one_too() {
        let is = |name, runs, state: &str| {
            let happened = [Condition {
                of: Of::Field("state".into()),
                test: Test::Is(Value::Text(state.into())),
            }];
            let does = Does {
                kind: PULL_REQUEST,
                name,
                runs,
                happened: &happened,
            };
            does.all()
        };
        assert_eq!(is("merge", "merge", "merged"), [Action::Merge]);
        assert_eq!(is("answer", "answer", "open"), [Action::Answer]);
        assert_eq!(is("close", "close", "closed"), [Action::Outside]);
        assert_eq!(is("run_ci", "comment", "open"), [Action::Answer]);
        let both = [Action::Merge, Action::Answer];
        assert_eq!(is("merge", "comment", "open"), both);
        assert_eq!(is("land", "comment", "merged"), both);
    }

    #[test]
    fn it_says_where_that_was_chosen() {
        let says = |level| says(Action::Merge, level, "Ridgeline");
        let begins = "Merging a pull request always needs a person in ";
        assert_eq!(says(Level::Space), format!("{begins}this space."));
        assert_eq!(says(Level::Project), format!("{begins}“Ridgeline”."));
        let of_initiative = format!("{begins}the initiative “Ridgeline”.");
        assert_eq!(says(Level::Initiative), of_initiative);
    }
}
