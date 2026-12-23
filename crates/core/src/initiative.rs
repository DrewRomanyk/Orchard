//! When an initiative asks to be completed, and when it may be. See `contracts/initiative`.

use std::collections::BTreeMap;

use crate::point::{self, Point, Reading};

/// A task of an initiative, as its [`point::Stage`] says. `at` is when it got done, see
/// [`point::Task::done`], or was dropped. It is not when it came into the initiative.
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

/// What the owner sees before the tap.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Warning<Id: Ord, State> {
    /// Each open task with everything that its state consists of.
    pub open: BTreeMap<Id, State>,
    /// Each task that is done and cannot be read now, with when it was last read.
    pub unchecked: BTreeMap<Id, State>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Refused {
    /// The owner confirmed it before.
    Already,
    /// The warning would say something else now. Warn again.
    AskAgain,
}

/// Whether the owner's tap confirms it, and which tasks that drops.
///
/// A task is open until it is done or dropped, see [`point::Stage`]. `now` is what the warning
/// would say and `named` what it said. So nothing in it stays open, and nothing is dropped in a
/// state that the owner did not see. A done task that cannot be read is named and not dropped.
pub fn complete<'a, Id: Ord, State: PartialEq>(
    confirmed: bool,
    now: &'a Warning<Id, State>,
    named: &Warning<Id, State>,
) -> Result<Vec<&'a Id>, Refused> {
    if confirmed {
        Err(Refused::Already)
    } else if now != named {
        Err(Refused::AskAgain)
    } else {
        Ok(now.open.keys().collect())
    }
}

/// What the warning says about a done task that cannot be read. `last_read` is a date and a time.
pub fn could_not_check(title: &str, last_read: &str) -> String {
    format!(
        "“{title}” was done when Orchard last looked, on {last_read}. Orchard could not check it \
        since."
    )
}

/// What the warning says about one open task: what cancelling keeps, and what it cannot take back.
/// `on_for` is how far the flag is on, if a connector can say so now.
pub fn what_stays(title: &str, task: &point::Task<'_>, on_for: Option<&str>) -> String {
    let on = |point| task.said(point) == Reading::Reached;
    let on_for = on_for
        .or(on(Point::FlagEveryone).then_some("everyone"))
        .or(on(Point::FlagSome).then_some("some people"));
    let flag = match (task.flag, on_for) {
        (None, _) => String::new(),
        (_, Some(on_for)) => format!(" Its flag stays on for {on_for}."),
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
