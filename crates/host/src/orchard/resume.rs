// Decides: rights, start
//! What can go ahead without a tap after the owner resumes the project.
//! A later look at the source can still stop an action.

use orchard_core::{merging::confirmed::Step, rollout::percent};
use orchard_store::{self as store, ProjectView, TaskLine};

use super::{Orchard, Reply, SPACE, runs::now, show::title_of};
use crate::types::WouldGoOn;

impl Orchard {
    pub(super) async fn after_pause(
        &self,
        project: &ProjectView,
        tasks: &[TaskLine],
    ) -> Reply<(Vec<store::SendingView>, Vec<WouldGoOn>)> {
        let all = self.all_kinds().await?;
        let artifacts = self.store.artifacts(SPACE).await?;
        let in_project = |task: &str| tasks.iter().any(|one| one.id == task);
        let places: Vec<_> = artifacts
            .iter()
            .filter(|one| one.links.iter().any(|link| in_project(&link.task)))
            .filter_map(|there| {
                let known = all.named(&there.kind).filter(|known| known.may_run())?;
                Some(store::PauseArtifact {
                    id: there.id.clone(),
                    kind: known.of_kind(there),
                    places: known.draft_places(there),
                })
            })
            .collect();
        let then = self
            .store
            .after_pause(SPACE, &project.id, project.pause.number, &places, now())
            .await?;
        let mut actions = vec![];
        let mut add = |id, about, task: String, says| {
            actions.push(WouldGoOn {
                id,
                about,
                title: title_of(tasks, &task),
                task_id: task,
                says,
            });
        };
        for one in then.openings {
            if let Some(says) = self.opening_after_pause(&one, project).await? {
                add(one.line, one.result, one.task, says);
            }
        }
        let find = |id: &str| artifacts.iter().find(|one| one.id == id);
        for (id, one) in then.rules {
            if one.may.is_err() || super::who_may::waits_for_owner(&one) {
                continue;
            }
            if let Some(there) = find(&id)
                && let Some(known) = all.named(&there.kind)
                && let Some(action) = known.action_at(there, &one.rule.action)
                && action.impossible(&one.fields).is_none()
            {
                let says = format!("Orchard can run “{}” on “{}”.", action.title, there.title);
                add(id, one.rule.action, one.task, says);
            }
        }
        for (id, task, step) in then.confirmed {
            if let Some(there) = find(&id) {
                let what = match step {
                    Step::MakeReady => "mark ready and then merge",
                    Step::Merge => "merge",
                };
                add(
                    id,
                    there.version.clone(),
                    task,
                    format!("Orchard can {what} “{}”.", there.title),
                );
            }
        }
        for one in then.flags {
            let share = percent(one.to);
            let mut says = if one.moves {
                format!(
                    "Orchard can raise “{}” to {share} if its checks pass.",
                    one.title
                )
            } else {
                format!(
                    "Raising “{}” to {share} still needs your approval.",
                    one.title
                )
            };
            if one.reads {
                says.push_str(" An agent can read the logs before that step.");
            }
            add(one.id, one.shown, one.task, says);
        }
        Ok((then.retries, actions))
    }
}
