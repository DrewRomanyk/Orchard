//! When an initiative asks to be completed, and when it may be. See `contracts/initiative`.

use std::collections::BTreeMap;

use crate::point::{self, Point, Reading};

/// A task of an initiative, as its [`point::Stage`] says. `at` is when it got done or was
/// dropped, in the order in which everything happened. It is not when it came into the initiative.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Task {
    /// Neither done nor dropped. An accepted one that is still on its way is open.
    Open,
    Done {
        at: i64,
    },
    Dropped {
        at: i64,
    },
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Standing {
    /// Nothing in it is open or done, so there is nothing to compare with its goal.
    Empty,
    UnderWay,
    /// Nothing in it is open any more. The owner is asked whether it is complete.
    Asks,
    /// The owner opened it again, and nothing got done or was dropped since.
    OpenAgain,
    /// The owner confirmed it, and a worker is not confirmed stopped yet.
    Completing,
    /// Only the owner's tap leads here, and only their tap leads out.
    Completed,
}

/// Everything that decides how an initiative stands.
#[derive(Clone, Copy, Debug, Default)]
pub struct Facts<'a> {
    /// The owner confirmed that it is complete. Stored with that tap, so a restart keeps it.
    pub confirmed: bool,
    /// How many workers of its tasks are not confirmed stopped.
    pub running: usize,
    /// When the owner last opened it after it was complete.
    pub opened_again: Option<i64>,
    pub tasks: &'a [Task],
}

pub fn standing(facts: Facts<'_>) -> Standing {
    let last = facts.tasks.iter().filter_map(|task| match task {
        Task::Open => None,
        Task::Done { at } | Task::Dropped { at } => Some(*at),
    });
    let mut tasks = facts.tasks.iter();
    let done = tasks.any(|t| matches!(t, Task::Done { .. }));
    if facts.confirmed && facts.running > 0 {
        Standing::Completing
    } else if facts.confirmed {
        Standing::Completed
    } else if facts.tasks.contains(&Task::Open) {
        Standing::UnderWay
    } else if !done {
        Standing::Empty
    } else if last.max() <= facts.opened_again {
        Standing::OpenAgain
    } else {
        Standing::Asks
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Refused {
    /// The owner confirmed it before.
    Already,
    /// The open tasks or their states are not the ones in the warning. Warn again.
    AskAgain,
}

/// Whether the owner's tap confirms it, and which tasks that drops.
///
/// A task is open until it is done or dropped, see [`point::Stage`]. `open` are those of now and
/// `named` those in the warning, each with everything that its state consists of. So nothing in
/// it stays open, and nothing is dropped in a state that the owner did not see.
pub fn complete<'a, Id: Ord, State: PartialEq>(
    confirmed: bool,
    open: &'a BTreeMap<Id, State>,
    named: &BTreeMap<Id, State>,
) -> Result<Vec<&'a Id>, Refused> {
    if confirmed {
        Err(Refused::Already)
    } else if open != named {
        Err(Refused::AskAgain)
    } else {
        Ok(open.keys().collect())
    }
}

/// What the warning says about one open task: what cancelling keeps, and what it cannot take back.
/// `on_for` is how far the flag is on, in the words of a connector.
pub fn what_stays(title: &str, task: &point::Task<'_>, on_for: Option<&str>) -> String {
    let flag = match (task.flag, task.reads(Point::FlagSome)) {
        (None, _) => String::new(),
        (_, Reading::Reached) => {
            format!(
                " Its flag stays on for {}.",
                on_for.unwrap_or("some people")
            )
        }
        _ => " Its flag stays as it is.".into(),
    };
    let now = if task.reads(Point::Accepted) != Reading::Reached {
        format!("“{title}” is cancelled. Its work so far is kept.")
    } else {
        match task.reads(Point::Merged) {
            Reading::Reached => format!("“{title}” is merged and stays merged."),
            Reading::NotYet => {
                format!("“{title}” is accepted and not merged. Its result is kept.")
            }
            _ => format!(
                "“{title}” is accepted. Its result is kept. Orchard cannot see whether it is \
                merged. If it is, it stays merged."
            ),
        }
    };
    let earlier = if task.earlier_merge() {
        " What an earlier result merged stays merged."
    } else {
        ""
    };
    format!("{now}{earlier}{flag}")
}
