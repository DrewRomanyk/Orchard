//! When an initiative asks to be completed, and when it may be. See `contracts/initiative`.

use std::collections::BTreeSet;

/// A task of an initiative. `at` is its place in the order in which everything happened.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Task {
    /// Neither accepted nor dropped.
    Open,
    Accepted {
        at: i64,
    },
    Dropped {
        at: i64,
    },
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Standing {
    /// Nothing in it is open or accepted, so there is nothing to compare with its goal.
    Empty,
    UnderWay,
    /// Its last task was accepted or dropped. The owner is asked whether it is complete.
    Asks,
    /// The owner opened it again, and nothing was accepted or dropped since.
    OpenAgain,
    /// Only the owner's tap leads here, and only their tap leads out.
    Completed,
}

/// `opened_again` is when the owner last opened it after it was complete.
pub fn standing(completed: bool, opened_again: Option<i64>, tasks: &[Task]) -> Standing {
    let last = tasks.iter().filter_map(|task| match task {
        Task::Open => None,
        Task::Accepted { at } | Task::Dropped { at } => Some(*at),
    });
    let accepted = tasks.iter().any(|t| matches!(t, Task::Accepted { .. }));
    if completed {
        Standing::Completed
    } else if tasks.contains(&Task::Open) {
        Standing::UnderWay
    } else if !accepted {
        Standing::Empty
    } else if last.max() <= opened_again {
        Standing::OpenAgain
    } else {
        Standing::Asks
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Refused {
    Already,
    /// The open tasks are not the ones that were on screen.
    Outdated,
}

/// Whether the owner's tap completes it, and which tasks that drops. Nothing in it stays open, and
/// nothing is dropped that the owner did not see. `named` are the open tasks that were on screen.
pub fn complete<'a, Id: Ord>(
    completed: bool,
    open: &'a BTreeSet<Id>,
    named: &BTreeSet<Id>,
) -> Result<&'a BTreeSet<Id>, Refused> {
    if completed {
        Err(Refused::Already)
    } else if open != named {
        Err(Refused::Outdated)
    } else {
        Ok(open)
    }
}
