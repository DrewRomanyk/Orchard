//! The owner's rules rest for a task that came back, see [`orchard_store::RestView`]. What they would do now is asked like
//! everything else that waits for a yes, and here is the one tap that lets them act for the task again.

use std::collections::{BTreeMap, BTreeSet};

use orchard_core::artifact::Who;
use orchard_store::{self as store, LetAct, RestsAt, Would};

use super::{
    Orchard, Reply, SPACE, fault,
    owner::{did, outdated, tap},
    runs::now,
};
use crate::types::*;

const OPENS: &str = "Open the pull request of this work";
const GOES_ON: &str = "Go on with the pull request that was cut short";
/// Before the ID of an artifact, in place of the ID of a question.
const UNREAD: &str = "unread ";

fn would((id, would): (String, Would)) -> RuleWould {
    let nothing_else = |title: &str| RuleWould {
        id: id.clone(),
        title: title.into(),
        changes: None,
        artifact_id: None,
        on: None,
        still_asks: None,
    };
    match would {
        Would::Act {
            title,
            changes,
            artifact,
            on,
            still_asks,
        } => RuleWould {
            changes: Some(changes).filter(|says| !says.is_empty()),
            artifact_id: Some(artifact),
            on: Some(on),
            still_asks: still_asks.then_some(true),
            ..nothing_else(&title)
        },
        Would::Open { still_asks } => RuleWould {
            still_asks: still_asks.then_some(true),
            ..nothing_else(OPENS)
        },
        Would::GoOn => nothing_else(GOES_ON),
    }
}

impl Orchard {
    /// Only where a rule would do something now that no earlier one here names already. Nobody has to know of the
    /// others. In a pause nobody can say what would happen after it.
    pub(super) async fn rules_rest(&self, at: RestsAt<'_>) -> Reply<Vec<RulesRest>> {
        let all = self.store.resting_rules(SPACE, at).await?;
        let mut named = BTreeSet::new();
        let mut asks = vec![];
        for one in all {
            let mut is_new = false;
            for (id, _) in one.then.iter().filter(|_| !one.paused) {
                is_new |= named.insert(id.clone());
            }
            if !is_new {
                continue;
            }
            let mut then: Vec<_> = one.then.into_iter().map(would).collect();
            then.extend(self.unread(&one.task).await?);
            asks.push(RulesRest {
                task_id: one.task,
                title: one.title,
                since: one.since,
                because: one.because.says().into(),
                then,
            });
        }
        Ok(asks)
    }

    /// The artifacts of this task at which a rule may act by itself, and nobody knows how they are now. The first look
    /// that can read them again would let it act, also where it asked or the owner said no before: that was about what
    /// was read last.
    async fn unread(&self, task: &str) -> Reply<Vec<RuleWould>> {
        let mut there = self.store.artifacts(SPACE).await?;
        there.retain(|one| one.is_unread() && one.links.iter().any(|link| link.task == task));
        if there.is_empty() {
            return Ok(vec![]);
        }
        let all = self.all_kinds().await?;
        let mut unread = vec![];
        for one in there {
            let Some(known) = all.named(&one.kind).filter(|known| known.may_run()) else {
                continue;
            };
            let of_kind = known.of_kind(&one);
            let here = self.store.rules_here(SPACE, &one.id, &of_kind, now());
            let acts =
                |here: &store::RuleHere| here.task == task && here.rule.choice.who == Who::ByItself;
            if here.await?.iter().any(acts) {
                unread.push(RuleWould {
                    id: format!("{UNREAD}{}", one.id),
                    title: "What your rules allow".into(),
                    changes: Some(
                        "Orchard does not know how it is now. Your rules can act there as soon as it can read it."
                            .into(),
                    ),
                    artifact_id: Some(one.id),
                    on: Some(one.title),
                    still_asks: None,
                });
            }
        }
        Ok(unread)
    }

    /// The question comes with the tap that brought it back, and not with the next look.
    pub(super) async fn rules_ask_soon(&self, at: RestsAt<'_>) -> Reply<()> {
        self.create_soon();
        for one in self.store.resting_rules(SPACE, at).await? {
            self.rules_soon_for(&one.task).await?;
        }
        Ok(())
    }

    async fn rules_soon_for(&self, task: &str) -> Reply<()> {
        for artifact in self.artifacts_of(&[task]).await? {
            self.rules_soon(&artifact);
        }
        Ok(())
    }

    async fn artifacts_of(&self, tasks: &[&str]) -> Reply<Vec<String>> {
        let all = self.store.artifacts(SPACE).await?.into_iter();
        let theirs = all.filter(|one| {
            let mut links = one.links.iter();
            links.any(|link| tasks.contains(&&*link.task))
        });
        Ok(theirs.map(|one| one.id).collect())
    }

    pub(super) async fn let_act(
        &self,
        owner: &str,
        at: RestsAt<'_>,
        shown: LetRulesAct,
    ) -> Reply<()> {
        // What a rule would do and has not asked yet is not on screen either, so it asks now and the tap is late.
        // Before the turn, because the programs of kinds take their time.
        let tasks: Vec<_> = shown.tasks.iter().map(|one| &*one.task_id).collect();
        let mut rests_on = BTreeMap::new();
        for task in &tasks {
            let now = self.store.rules_rest_on(SPACE, task).await?;
            rests_on.insert((*task).to_owned(), now);
        }
        for artifact in self.artifacts_of(&tasks).await? {
            self.only_ask(&artifact).await;
        }
        let looked_at = self.only_ask_to_open(&tasks).await?;
        fault::point("rules asked before the tap");
        // Whatever else says what rules may do comes before this or after it.
        let _turn = self.owner_turn.lock().await;
        let tap = tap(owner, &shown.request_id);
        let mut let_act = vec![];
        for one in shown.tasks {
            let (unread, then): (BTreeSet<_>, _) =
                (one.then.into_iter()).partition(|id| id.starts_with(UNREAD));
            let now = self.unread(&one.task_id).await?;
            let now: BTreeSet<_> = now.into_iter().map(|one| one.id).collect();
            if now != unread && !self.store.was_made(tap).await? {
                return Err(outdated("What your rules would do has changed since."));
            }
            let_act.push(LetAct {
                rests_on: rests_on.get(&one.task_id).cloned().unwrap_or_default(),
                task: one.task_id,
                since: one.since,
                then,
                looked_at: looked_at.clone(),
            });
        }
        let shown = let_act;
        did(self.store.let_rules_act(tap, at, &shown).await?)?;
        self.changed();
        self.create_soon();
        for one in &shown {
            self.rules_soon_for(&one.task).await?;
        }
        Ok(())
    }
}
