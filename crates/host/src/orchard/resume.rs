// Decides: rights, start
//! What can go ahead without a tap after the owner resumes the project.
//! A later look at the source can still stop an action.

use orchard_core::{
    artifact::No,
    merging::confirmed::Step,
    rollout::{WaitFor, percent},
};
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
        let mut places: Vec<_> = artifacts
            .iter()
            .filter(|one| one.links.iter().any(|link| in_project(&link.task)))
            .filter_map(|there| {
                let known = all.named(&there.kind).filter(|known| known.may_run())?;
                Some(store::PauseArtifact {
                    id: there.id.clone(),
                    kind: known.of_kind(there),
                    places: known.draft_places(there),
                    flags: vec![],
                })
            })
            .collect();
        let mut reader_waits = std::collections::BTreeMap::new();
        let of = store::RolloutsOf::Project(&project.id);
        for one in self.store.rollouts_there(SPACE, of).await? {
            if project
                .pause
                .now
                .as_ref()
                .is_some_and(|pause| pause.goes_on.contains(&one.task))
            {
                continue;
            }
            let Some(place) = places.iter_mut().find(|one_place| one_place.id == one.flag) else {
                continue;
            };
            let Some(there) = artifacts.iter().find(|there| there.id == one.flag) else {
                continue;
            };
            let Some(way) = all
                .named(&there.kind)
                .and_then(|known| super::rollouts::way(known, there, &one.schedule).ok())
            else {
                continue;
            };
            let mut reader = None;
            if let Some(logs) = &one.logs
                && let Ok(account) = self.account(&logs.agent.account).await
                && self
                    .is_known_to_have(&account, &logs.agent.asks)
                    .await
                    .is_ok()
            {
                let mut policy = self.tools.policy(&account);
                let mut waits = vec![];
                if self.tools.awaiting_sign_in(&account.id) {
                    policy.provider_allowed = true;
                    waits.push("Orchard can confirm the sign-in".to_string());
                }
                if let Some(percent) = super::limits::keeps(&account).percent
                    && self.known_to_be_kept(&account).await?.is_some()
                {
                    waits.push(format!("it can leave the {percent}% you keep"));
                }
                if self.take_room(0).is_err() {
                    waits.push("there is room on the disk".to_string());
                }
                reader_waits.insert(one.id.clone(), waits);
                reader = Some(policy);
            }
            place.flags.push(store::PauseFlag {
                id: one.id,
                turn: one.turn,
                now: self.clock(),
                digest: way.digest,
                reader,
            });
        }
        let then = self
            .store
            .after_pause(SPACE, &project.id, project.pause.number, &places, now())
            .await?;
        let mut actions = vec![];
        let mut add = |id, about, task: String, says| {
            actions.push(WouldGoOn {
                asks_again: None,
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
            if !one.without_owner() {
                continue;
            }
            let when = match one.may {
                Ok(_) => "",
                Err(No::Pause | No::TooSoon) => " when its next try is due",
                Err(No::AtWork) => " once the current run ends",
                Err(_) => continue,
            };
            if let Some(there) = find(&id)
                && let Some(known) = all.named(&there.kind)
                && let Some(action) = known.action_at(there, &one.rule.action)
                && action.impossible(&one.fields).is_none()
            {
                let says = format!(
                    "Orchard can run “{}” on “{}”{when}.",
                    action.title, there.title
                );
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
            let when = match one.waits {
                WaitFor::Checks => "if its checks pass",
                WaitFor::Merge => "once the change is merged, live and passing its checks",
                WaitFor::Release => "once the change is live and its checks pass",
                WaitFor::Flag => "once Orchard can read the flag and its checks pass",
                WaitFor::Move => "once Orchard confirms the current move and its checks pass",
                WaitFor::Retry => "on its next try if its checks pass",
                WaitFor::Logs => "once the logs and other checks are clear",
            };
            let mut says = if one.moves {
                format!("Orchard can raise “{}” to {share} {when}.", one.title)
            } else {
                format!(
                    "Raising “{}” to {share} still needs your approval.",
                    one.title
                )
            };
            if one.reads {
                let mut waits = reader_waits.remove(&one.id).unwrap_or_default();
                if one.reader_limited {
                    waits.push("its limit resets".into());
                }
                if one.reader_busy {
                    waits.push("Orchard confirms the previous reader stopped".into());
                }
                if waits.is_empty() {
                    says.push_str(" An agent can read the logs before that step.");
                } else {
                    says.push_str(&format!(
                        " An agent can read the logs once {}.",
                        waits.join(" and ")
                    ));
                }
            }
            add(one.id, one.shown, one.task, says);
        }
        Ok((then.retries, actions))
    }
}
