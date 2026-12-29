//! The owner's rules rest for a task that came back, see [`orchard_store::RestView`]. What they would do now is asked like
//! everything else that waits for a yes, and here is the one tap that lets them act for the task again.

use orchard_store::{LetAct, RestsAt, Would};

use super::{
    Orchard, Reply, SPACE,
    owner::{did, tap},
};
use crate::types::*;

const OPENS: &str = "Open the pull request of this work";
const GOES_ON: &str = "Go on with the pull request that was cut short";

fn would((id, would): (String, Would)) -> RuleWould {
    let (title, artifact) = match would {
        Would::Act {
            title,
            artifact,
            on,
            still_asks,
        } => (title, Some((artifact, on, still_asks))),
        Would::Open => (OPENS.into(), None),
        Would::GoOn => (GOES_ON.into(), None),
    };
    let still_asks = artifact.as_ref().is_some_and(|(_, _, still)| *still);
    let (artifact_id, on) = artifact.map(|(id, on, _)| (id, on)).unzip();
    RuleWould {
        id,
        title,
        artifact_id,
        on,
        still_asks: still_asks.then_some(true),
    }
}

impl Orchard {
    /// Only where a rule would do something now. Nobody has to know of the others.
    pub(super) async fn rules_rest(&self, at: RestsAt<'_>) -> Reply<Vec<RulesRest>> {
        let all = self.store.resting_rules(SPACE, at).await?;
        let asks = all.into_iter().filter(|one| !one.then.is_empty());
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
        for one in self.store.artifacts(SPACE).await? {
            if one.links.iter().any(|link| link.task == task) {
                self.rules_soon(&one.id);
            }
        }
        Ok(())
    }

    pub(super) async fn let_act(
        &self,
        owner: &str,
        at: RestsAt<'_>,
        shown: LetRulesAct,
    ) -> Reply<()> {
        // Whatever else says what rules may do comes before this or after it.
        let _turn = self.owner_turn.lock().await;
        let tap = tap(owner, &shown.request_id);
        let shown: Vec<_> = (shown.tasks.into_iter())
            .map(|one| LetAct {
                task: one.task_id,
                since: one.since,
                then: one.then.into_iter().collect(),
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
