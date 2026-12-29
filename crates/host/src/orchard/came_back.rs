//! The owner's rules rest for a task that came back, see [`orchard_store::RestView`]. What they would do now is asked like
//! everything else that waits for a yes, and here is the one tap that lets them act for the task again.

use std::collections::BTreeSet;

use orchard_store::{LetAct, RestsAt, Would};

use super::{
    Orchard, Reply, SPACE,
    owner::{did, tap},
};
use crate::types::*;

const OPENS: &str = "Open the pull request of this work";
const GOES_ON: &str = "Go on with the pull request that was cut short";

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
        let asks = all.into_iter().filter(|one| {
            let mut is_new = false;
            for (id, _) in one.then.iter().filter(|_| !one.paused) {
                is_new |= named.insert(id.clone());
            }
            is_new
        });
        Ok(asks
            .map(|one| RulesRest {
                task_id: one.task,
                title: one.title,
                since: one.since,
                because: one.because.says().into(),
                then: one.then.into_iter().map(would).collect(),
            })
            .collect())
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
        for (artifact, _) in self.artifacts_of(&[task]).await? {
            self.rules_soon(&artifact);
        }
        Ok(())
    }

    /// Each with the number of its reading.
    async fn artifacts_of(&self, tasks: &[&str]) -> Reply<Vec<(String, i64)>> {
        let all = self.store.artifacts(SPACE).await?.into_iter();
        let theirs = all.filter(|one| {
            let mut links = one.links.iter();
            links.any(|link| tasks.contains(&&*link.task))
        });
        Ok(theirs.map(|one| (one.id, one.reading)).collect())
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
        let read = self.artifacts_of(&tasks).await?;
        for (artifact, _) in &read {
            self.only_ask(artifact).await;
        }
        let looked_at = self.only_ask_to_open(&tasks).await?;
        // Whatever else says what rules may do comes before this or after it.
        let _turn = self.owner_turn.lock().await;
        let tap = tap(owner, &shown.request_id);
        let shown: Vec<_> = (shown.tasks.into_iter())
            .map(|one| LetAct {
                task: one.task_id,
                since: one.since,
                then: one.then.into_iter().collect(),
                looked_at: looked_at.clone(),
                read: read.clone(),
            })
            .collect();
        did(self.store.let_rules_act(tap, at, &shown).await?)?;
        self.changed();
        self.create_soon();
        for one in &shown {
            self.rules_soon_for(&one.task).await?;
        }
        Ok(())
    }
}
