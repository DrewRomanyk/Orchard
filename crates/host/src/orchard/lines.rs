//! What the page shows about several changes of one task, and what it sends back about them with an
//! approval. The store has the rules, see decision 024.

use orchard_store::{ChangeShown, ChangesNamed, ChangesShown, LineView, Stays, TaskView};

use super::{Orchard, Reply, SPACE};
use crate::types::{ChangeOut, NamedChange, NamedChanges, ReadChanges, Task};

/// The pull request of a change that is open now.
pub(super) fn open_number(line: &LineView) -> Option<i64> {
    line.sending.as_ref()?.state.open_number()
}

/// What stays outside of a change on which nobody works any more. Orchard closes nothing by itself.
pub(super) fn stays_outside(stays: Stays) -> String {
    match stays {
        Some(number) => {
            format!("Pull request #{number} stays open at GitHub until somebody closes it there.")
        }
        None => {
            "Sending it has not finished, so a branch or a pull request of it may be at GitHub."
                .into()
        }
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
                if_starts: None,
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
            Some(there) if named.merged.contains(&there.id) => "Merged already",
            Some(there) if named.back.contains(&there.id) => "Comes back",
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
            says: match below {
                Some((_, title)) => format!("{says}, after “{title}” is accepted"),
                None => says.into(),
            },
            anew: named.starts_anew(line.as_ref()).then_some(true),
            accepted_steps: line.as_ref().and_then(|id| named.accepted.get(id)).cloned(),
            merged: there
                .is_some_and(|there| named.merged.contains(&there.id))
                .then_some(true),
            id: line.clone(),
            stands_on: below.map(|(_, title)| (*title).to_owned()),
        }
    });
    let out = named.out.iter().filter_map(|id| view.line(id)).map(|line| {
        // The same look that the tap is compared with, and not that of `view`.
        let stays = named.stay.iter().find(|(id, _)| *id == line.id);
        let stays = stays.map(|(_, stays)| *stays);
        let kept = stays.map_or_else(|| "What was done stays in Orchard.".into(), stays_outside);
        let says = format!("Nobody works on it any more. {kept}");
        ChangeOut {
            id: line.id.clone(),
            pull_request: stays.flatten(),
            unfinished: (stays == Some(None)).then_some(true),
            title: (line.title.as_ref()).map_or_else(|| view.summary.title.clone(), Clone::clone),
            says,
        }
    });
    let changes: Vec<_> = changes.collect();
    let anew = changes.iter().filter(|one| one.anew == Some(true));
    let back = anew.clone().filter(|one| one.id.is_some()).count();
    let which = match (changes.len(), anew.count(), back) {
        (1, _, _) | (_, 0, _) => None,
        (_, 1, 0) => Some("the new change"),
        (_, 1, _) => Some("the change that comes back"),
        (_, _, 0) => Some("the new changes"),
        (_, n, back) if back == n => Some("the changes that come back"),
        _ => Some("the changes that are new or come back"),
    };
    Some(NamedChanges {
        if_starts: which.map(|what| format!("What you let start by itself counts for {what} too.")),
        changes,
        out: out.collect(),
        wrong: None,
    })
}

/// What the owner read about them, as it comes back with the approval.
#[derive(Default)]
pub(super) struct Read {
    named: Vec<ChangeShown>,
    out: Vec<String>,
    merged: Vec<String>,
    stay: Vec<(String, Stays)>,
    left_out: Vec<String>,
}

impl Read {
    pub fn of(read: Option<ReadChanges>) -> Self {
        let Some(read) = read else {
            return Self::default();
        };
        let merged = read.named.iter().filter(|one| one.merged == Some(true));
        let merged = merged.filter_map(|one| one.id.clone()).collect();
        let stay = read.out.iter().filter_map(|one| {
            let stays = one.pull_request.map(Some);
            let stays = stays.or((one.unfinished == Some(true)).then_some(None))?;
            Some((one.id.clone(), stays))
        });
        let named = read.named.into_iter().map(|one| (one.name, one.id));
        Self {
            merged,
            stay: stay.collect(),
            named: named.collect(),
            out: read.out.into_iter().map(|one| one.id).collect(),
            left_out: read.left_out,
        }
    }

    pub fn shown(&self) -> ChangesShown<'_> {
        ChangesShown {
            named: &self.named,
            out: &self.out,
            merged: &self.merged,
            stay: &self.stay,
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
        if task
            .design
            .publication
            .as_ref()
            .is_none_or(|p| p.revision != design.number)
        {
            task.behind = self.behind(&view.summary.id, design).await?;
        }
        let named = self
            .store
            .changes_named(SPACE, &view.summary.id, design.number);
        task.names_changes = shown(view, named.await?);
        Ok(task)
    }
}
