//! What an action is at one place, after everything that the owner changed about it. Whoever shows an
//! action, runs it or lets it happen takes it from here. `contracts/artifact` has the words.

use std::collections::{BTreeMap, BTreeSet};

use crate::artifact::{Choice, Condition, Input, Of, Value, Values};

/// An action as its kind describes it.
#[derive(Clone, Debug, PartialEq)]
pub struct Action {
    pub name: String,
    pub title: String,
    pub says: String,
    pub inputs: Vec<Input>,
    pub changes: String,
    pub protects: String,
    pub risk: Option<String>,
    pub did_it: bool,
    pub seen_by_others: bool,
    pub can_be_undone: bool,
    pub suggests: Vec<Condition>,
    /// They stand in every rule, whatever the owner chooses.
    pub always: Vec<Condition>,
    /// If one of them is known not to hold, the action cannot work. They allow nothing.
    pub possible_if: Vec<Condition>,
    /// The fields that it changes itself.
    pub sets: Vec<String>,
    /// How to tell what became of it, if its program can answer that it only asked.
    pub later: Option<Later>,
    pub choices: Vec<Ready>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Effective {
    /// What the owner, rules and agents call it.
    pub name: String,
    /// The action of the kind that its program gets.
    pub runs: String,
    /// The action of the kind that nobody can reach here any more, because this one took its place.
    pub stands_in_for: Option<String>,
    pub title: String,
    pub says: String,
    /// What somebody can still say about it. The fixed ones are not here.
    pub inputs: Vec<Input>,
    pub fixed: Vec<(Input, Value)>,
    /// What a form begins with, and what counts if an agent leaves it out.
    pub starts: Values,
    pub changes: String,
    pub protects: String,
    pub risk: Option<String>,
    pub did_it: bool,
    pub seen_by_others: bool,
    pub can_be_undone: bool,
    pub suggests: Vec<Condition>,
    pub always: Vec<Condition>,
    pub possible_if: Vec<Condition>,
    pub sets: Vec<String>,
    /// Its outcome comes later, and this says how to tell.
    pub later: Option<Later>,
    pub choices: Vec<Ready>,
    /// What the owner chose for everywhere or for this place.
    pub who: Option<Choice>,
    /// Where each of its values comes from. One that is not here is the kind's.
    pub from: BTreeMap<String, Layer>,
    /// The owner changed something about it here.
    pub changed: bool,
    /// Why nobody can do it any more, such as that the kind lost what it needs.
    pub rests: Option<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Layer {
    Kind,
    Everywhere,
    Place,
}

/// How to tell what became of an action that only asks.
#[derive(Clone, Debug, PartialEq)]
pub struct Later {
    /// The part that tells how it went.
    pub part: Option<String>,
    /// Other parts of the same request. They only tell why it failed.
    pub also: Vec<String>,
    /// All of them together. Without any, that its part passed.
    pub happened: Vec<Condition>,
    /// Proves it too: how the action that this one stands in for tells that it happened.
    pub instead: Vec<Condition>,
    pub failed: Vec<Condition>,
    /// After that long without an outcome there was no answer.
    pub minutes: u32,
    /// Outcomes of the kind, or names in `also`.
    pub flaky: Vec<String>,
    pub real: Vec<String>,
}

/// A whole choice under one name, which a kind offers for "by itself".
#[derive(Clone, Debug, PartialEq)]
pub struct Ready {
    pub name: String,
    pub title: String,
    pub says: String,
    pub conditions: Vec<Condition>,
}

/// How often a rule asks once more after a failure.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Again {
    /// All of them for one version together.
    pub tries: u32,
    /// Before the second one. Each later pause is three times as long.
    pub minutes: u32,
}

impl Effective {
    /// Whatever its program says, it only asked. For what the kind calls a request itself, only the
    /// answer tells.
    pub fn only_asks(&self) -> bool {
        self.later.is_some() && self.from.get("later").is_some_and(|at| *at != Layer::Kind)
    }
}

impl Later {
    /// It only reports about what was asked for, and says nothing about the content.
    pub fn is_own(&self, part: &str) -> bool {
        self.part.iter().chain(&self.also).any(|own| own == part)
    }

    /// Every part that says something about it, the one that tells how it went first.
    pub fn parts(&self) -> impl Iterator<Item = &String> {
        let conditions = self.happened.iter().chain(&self.failed);
        let named = conditions.filter_map(|one| match &one.of {
            Of::Part(name) => Some(name),
            Of::Field(_) => None,
        });
        let all: BTreeSet<_> = named.chain(&self.also).collect();
        let part = self.part.as_ref();
        part.into_iter()
            .chain(all.into_iter().filter(move |name| Some(*name) != part))
    }
}

impl Default for Again {
    fn default() -> Self {
        Self {
            tries: 3,
            minutes: 5,
        }
    }
}

/// One run of something that an artifact is made of, such as a check of a pull request.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Part {
    pub name: String,
    pub version: String,
    /// Another one for each new run.
    pub run: String,
    pub state: PartState,
    pub outcome: Option<String>,
    pub link: Option<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PartState {
    /// There is no run for this version. Only a condition says it, and never a reading.
    Missing,
    Running,
    Passed,
    Failed,
    Skipped,
}

impl PartState {
    pub const ALL: [Self; 5] = [
        Self::Missing,
        Self::Running,
        Self::Passed,
        Self::Failed,
        Self::Skipped,
    ];

    pub fn name(self) -> &'static str {
        match self {
            Self::Missing => "missing",
            Self::Running => "running",
            Self::Passed => "passed",
            Self::Failed => "failed",
            Self::Skipped => "skipped",
        }
    }
}

/// The only way to an action of a kind.
pub fn effective(kind: &[Action]) -> Vec<Effective> {
    kind.iter().map(of_kind).collect()
}

fn of_kind(action: &Action) -> Effective {
    let Action {
        name,
        title,
        says,
        inputs,
        changes,
        protects,
        risk,
        did_it,
        seen_by_others,
        can_be_undone,
        suggests,
        always,
        possible_if,
        sets,
        later,
        choices,
    } = action.clone();
    Effective {
        runs: name.clone(),
        name,
        stands_in_for: None,
        title,
        says,
        inputs,
        fixed: vec![],
        starts: Values::new(),
        changes,
        protects,
        risk,
        did_it,
        seen_by_others,
        can_be_undone,
        suggests,
        always,
        possible_if,
        sets,
        later,
        choices,
        who: None,
        from: BTreeMap::new(),
        changed: false,
        rests: None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::artifact::Test;

    #[test]
    fn without_a_word_of_the_owner_an_action_is_what_its_kind_says() {
        let condition = |field: &str| {
            vec![Condition {
                of: Of::Field(field.into()),
                test: Test::Is(Value::YesNo(true)),
            }]
        };
        let merge = Action {
            name: "merge".into(),
            title: "Merge".into(),
            says: "Merges it.".into(),
            inputs: vec![],
            changes: "It is merged.".into(),
            protects: "The commit is this one.".into(),
            risk: Some("Nobody can undo it.".into()),
            did_it: true,
            seen_by_others: true,
            can_be_undone: false,
            suggests: condition("approved"),
            always: condition("ready"),
            possible_if: condition("open"),
            sets: vec!["state".into()],
            later: None,
            choices: vec![],
        };
        let close = Action {
            name: "close".into(),
            ..merge.clone()
        };
        let all = effective(&[merge.clone(), close]);
        let names: Vec<_> = all.iter().map(|one| (&*one.name, &*one.runs)).collect();
        assert_eq!(names, [("merge", "merge"), ("close", "close")]);
        let one = &all[0];
        assert_eq!(
            (&one.always, &one.possible_if, &one.suggests),
            (&merge.always, &merge.possible_if, &merge.suggests)
        );
        assert_eq!((&one.risk, &one.protects), (&merge.risk, &merge.protects));
        assert_eq!((one.stands_in_for.as_ref(), one.changed), (None, false));
        assert_eq!((one.who.as_ref(), one.rests.as_ref()), (None, None));
    }
}
