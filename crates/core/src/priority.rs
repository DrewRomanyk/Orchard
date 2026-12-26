//! How important something is, and in which order it stands before the owner.

use std::{
    cmp::Ordering,
    collections::{BTreeMap, BTreeSet},
};

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, PartialOrd, Ord)]
pub enum Priority {
    Low,
    #[default]
    Normal,
    High,
    Urgent,
}

impl Priority {
    const NAMES: [(Self, &str); 4] = [
        (Self::Low, "low"),
        (Self::Normal, "normal"),
        (Self::High, "high"),
        (Self::Urgent, "urgent"),
    ];

    /// How the store and the contracts call it.
    pub fn name(self) -> &'static str {
        let found = Self::NAMES.iter().find(|(known, _)| *known == self);
        found.expect("every priority has a name").1
    }

    pub fn named(name: &str) -> Option<Self> {
        let found = Self::NAMES.iter().find(|(_, known)| *known == name);
        found.map(|(priority, _)| *priority)
    }
}

/// Who says what the priority of something is.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum SaidBy {
    Own,
    Initiative,
    Project,
    #[default]
    Nobody,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Ranked {
    pub priority: Priority,
    pub by: SaidBy,
}

impl Ranked {
    /// A task has its initiative's, and that has its project's, unless it says its own.
    pub fn of(
        own: Option<Priority>,
        initiative: Option<Priority>,
        project: Option<Priority>,
    ) -> Self {
        let all = [
            (own, SaidBy::Own),
            (initiative, SaidBy::Initiative),
            (project, SaidBy::Project),
        ];
        let said = all.into_iter().find_map(|(said, by)| Some((said?, by)));
        said.map_or_else(Self::default, |(priority, by)| Self { priority, by })
    }
}

/// What the owner sees first.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Sorted {
    /// What holds up more tasks, then the priority, then the oldest.
    #[default]
    Blocking,
    /// The priority first, and then the same.
    Priority,
    /// The oldest, whatever else holds.
    Oldest,
}

/// What the place of something in the list rests on.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Turn<'a> {
    pub holds_up: usize,
    pub priority: Priority,
    /// As ISO 8601 in UTC, always with as many digits. What nobody can date stands last.
    pub since: Option<&'a str>,
}

impl Sorted {
    pub fn compare(self, a: Turn<'_>, b: Turn<'_>) -> Ordering {
        let holds_up = || b.holds_up.cmp(&a.holds_up);
        let priority = || b.priority.cmp(&a.priority);
        let oldest = || (a.since.is_none(), a.since).cmp(&(b.since.is_none(), b.since));
        match self {
            Self::Blocking => holds_up().then_with(priority).then_with(oldest),
            Self::Priority => priority().then_with(holds_up).then_with(oldest),
            Self::Oldest => oldest(),
        }
    }
}

/// How many tasks stand still behind each one, also those behind these. `waits` has the task that
/// waits and the one that it waits for.
pub fn held_up<'a>(
    waits: impl IntoIterator<Item = (&'a str, &'a str)>,
) -> BTreeMap<&'a str, usize> {
    let mut behind: BTreeMap<&str, BTreeSet<&str>> = BTreeMap::new();
    for (waits, on) in waits {
        behind.entry(on).or_default().insert(waits);
    }
    let count = |task: &str| {
        let mut found = BTreeSet::new();
        let mut open = vec![task];
        while let Some(next) = open.pop() {
            for one in behind.get(next).into_iter().flatten() {
                if *one != task && found.insert(*one) {
                    open.push(one);
                }
            }
        }
        found.len()
    };
    behind.keys().map(|task| (*task, count(task))).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_task_takes_what_stands_above_it_unless_it_says_its_own() {
        use Priority::{High, Low, Urgent};
        for (own, initiative, project, priority, by) in [
            (Some(Low), Some(High), Some(Urgent), Low, SaidBy::Own),
            (None, Some(High), Some(Urgent), High, SaidBy::Initiative),
            (None, None, Some(Urgent), Urgent, SaidBy::Project),
            (None, None, None, Priority::Normal, SaidBy::Nobody),
        ] {
            let ranked = Ranked::of(own, initiative, project);
            assert_eq!(ranked, Ranked { priority, by });
        }
        for (priority, name) in Priority::NAMES {
            assert_eq!(
                (priority.name(), Priority::named(name)),
                (name, Some(priority))
            );
        }
        assert_eq!(Priority::named("someday"), None);
    }

    #[test]
    fn what_holds_up_others_stands_first_and_the_owner_can_choose_otherwise() {
        let one = |name, holds_up, priority, since| {
            let weight = Turn {
                holds_up,
                priority,
                since,
            };
            (name, weight)
        };
        use Priority::{Low, Normal, Urgent};
        let all = [
            one("undated", 0, Normal, None),
            one("new", 0, Normal, Some("2026-12-24")),
            one("old", 0, Normal, Some("2026-12-20")),
            one("urgent", 0, Urgent, Some("2026-12-23")),
            one("holds one", 1, Low, Some("2026-12-22")),
            one("holds two", 2, Low, Some("2026-12-25")),
        ];
        let sorted = |by: Sorted| {
            let mut all = all;
            all.sort_by(|(_, a), (_, b)| by.compare(*a, *b));
            all.map(|(name, _)| name)
        };
        assert_eq!(
            sorted(Sorted::Blocking),
            ["holds two", "holds one", "urgent", "old", "new", "undated"]
        );
        assert_eq!(
            sorted(Sorted::Priority),
            ["urgent", "old", "new", "undated", "holds two", "holds one"]
        );
        assert_eq!(
            sorted(Sorted::Oldest),
            ["old", "holds one", "urgent", "new", "holds two", "undated"]
        );
    }

    #[test]
    fn a_task_holds_up_also_what_stands_behind_those_that_wait_for_it() {
        let waits = [("b", "a"), ("c", "b"), ("d", "a"), ("d", "c"), ("x", "y")];
        let found = held_up(waits);
        assert_eq!(
            found,
            BTreeMap::from([("a", 3), ("b", 2), ("c", 1), ("y", 1)])
        );
        // Orchard refuses a circle, and an old one must not hang the page.
        assert_eq!(held_up([("a", "b"), ("b", "a")])["a"], 1);
    }
}
