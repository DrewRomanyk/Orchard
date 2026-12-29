//! What the page shows about several changes of one task, and what it sends back about them with an
//! approval. The store has the rules, see decision 024.

use orchard_store::{
    ChangeShown, ChangesNamed, ChangesShown, LineView, SendingState, Stood, TaskView,
};

use super::{Orchard, Reply, SPACE};
use crate::types::{ChangeOut, NamedChange, NamedChanges, ReadChanges, Task};

/// The pull request of a change that is open now.
pub(super) fn open_number(line: &LineView) -> Option<i64> {
    match line.sending.as_ref()?.state {
        SendingState::Opened {
            number,
            stood: Stood::Open,
            ..
        } => Some(number),
        _ => None,
    }
}

/// `None` if the design names no changes and the task never had more than one.
fn shown(view: &TaskView, named: Result<ChangesNamed, String>) -> Option<NamedChanges> {
    let named = match named {
        Ok(named) => named,
        Err(why) => {
            return Some(NamedChanges {
                changes: vec![],
                out: vec![],
                wrong: Some(why),
            });
        }
    };
    if named.changes.is_empty() {
        return None;
    }
    let titles = named.changes.iter().map(|one| (&*one.name, &*one.title));
    let titles: Vec<_> = titles.collect();
    let changes = named.changes.iter().zip(&named.lines).map(|(one, line)| {
        let there = line.as_deref().and_then(|line| view.line(line));
        let says = match there {
            None => "New",
            Some(there) if there.is_merged => "Merged already",
            Some(there) if there.is_out => "Comes back",
            Some(there) if named.goes_on.as_ref() == Some(&there.id) => {
                "Goes on with the work so far"
            }
            Some(_) => "Stays",
        };
        let below = titles
            .iter()
            .find(|(name, _)| one.stands_on.as_deref() == Some(*name));
        NamedChange {
            name: one.name.clone(),
            title: one.title.clone(),
            says: says.into(),
            id: line.clone(),
            stands_on: below.map(|(_, title)| (*title).to_owned()),
        }
    });
    let out = named.out.iter().filter_map(|id| view.line(id)).map(|line| {
        let says = match open_number(line) {
            Some(number) => format!(
                "Nobody works on it any more. Pull request #{number} stays open at GitHub until somebody \
                 closes it there."
            ),
            None => "Nobody works on it any more. What was done stays in Orchard.".into(),
        };
        ChangeOut {
            id: line.id.clone(),
            title: (line.title.as_ref()).map_or_else(|| view.summary.title.clone(), Clone::clone),
            says,
        }
    });
    Some(NamedChanges {
        changes: changes.collect(),
        out: out.collect(),
        wrong: None,
    })
}

/// What the owner read about them, as it comes back with the approval.
#[derive(Default)]
pub(super) struct Read {
    named: Vec<ChangeShown>,
    out: Vec<String>,
    left_out: Vec<String>,
}

impl Read {
    pub fn of(read: Option<ReadChanges>) -> Self {
        let Some(read) = read else {
            return Self::default();
        };
        let named = read.named.into_iter().map(|one| (one.name, one.id));
        Self {
            named: named.collect(),
            out: read.out,
            left_out: read.left_out,
        }
    }

    pub fn shown(&self) -> ChangesShown<'_> {
        ChangesShown {
            named: &self.named,
            out: &self.out,
            left_out: &self.left_out,
        }
    }
}

impl Orchard {
    /// What an approval of the newest version of the design makes of the changes. The owner can approve the
    /// same one again, with other parts of the workflow.
    pub(super) async fn with_named_changes(&self, mut task: Task, view: &TaskView) -> Reply<Task> {
        // A brief that an agent designs from names nothing, whatever it says.
        let design = match &task.designing {
            Some(designing) => designing.design.as_ref(),
            None => Some(&task.design.latest),
        };
        let Some(design) = design else {
            return Ok(task);
        };
        let named = self
            .store
            .changes_named(SPACE, &view.summary.id, design.number);
        task.names_changes = shown(view, named.await?);
        Ok(task)
    }
}
