//! Actions on things outside. Orchard keeps the yes before the program runs, and never says that
//! something happened if nobody knows it.

use std::sync::Arc;

use orchard_core::{
    artifact::{Values, filled},
    effective::Effective,
};
use orchard_packs::{Act, Acted};
use orchard_store::{
    self as store, ActionEnd, ActionView, ActionWords, MadeArtifact, NewAction, SentYes,
};
use tokio::sync::{OwnedMutexGuard, oneshot};

use super::{
    Orchard, Reply, SPACE,
    kinds::{self, Known, scalar},
    nothing_here,
    owner::{Did, did, outdated, tap},
    runs::now,
    show::moment,
};
use crate::{secret, types::*};

/// One yes, on its way to the program.
pub(super) struct Asked {
    pub id: String,
    pub theirs: String,
    pub version: String,
    /// The action of the kind that its program gets.
    pub runs: String,
    pub did_it: bool,
    pub input: Values,
    pub settings: Values,
    pub operation: String,
}

/// The source can recognize a second try of the same action by this.
pub(super) fn operation() -> String {
    format!("orchard-{}", secret::random::<16>())
}

impl Asked {
    fn of(&self) -> Act<'_> {
        Act {
            artifact: &self.theirs,
            version: &self.version,
            action: &self.runs,
            input: &self.input,
            operation: &self.operation,
            settings: &self.settings,
        }
    }
}

impl Orchard {
    pub(super) async fn act_for_owner(
        &self,
        owner: &str,
        artifact: &str,
        new: ActOnArtifact,
    ) -> Reply<ArtifactAction> {
        // Nobody looks and nobody else acts until it is known how this one ended. Where it is can change
        // with a look, and with that what the action does.
        let turn = self.artifacts.turn(artifact).await;
        let tap = tap(owner, &new.request_id);
        let given = read_values(new.input)?;
        // The same tap again only wants to know what came of it, whatever changed since.
        let sent_yes = SentYes {
            artifact,
            action: &new.action,
            given: &given,
            version: &new.version,
            reading: new.reading,
            shown: &new.shown,
            proposal: new.proposal.as_deref(),
            again_of: new.again_of.as_deref(),
        };
        if let Some(before) = self.store.acted_before(tap, sent_yes).await?
            && let Did::Before(id) | Did::Now(id) = did(before)?
        {
            return self.show_action(&id).await;
        }
        let all = self.all_kinds().await?;
        let there = self.store.artifact(SPACE, artifact).await?;
        let there = there.ok_or_else(|| nothing_here("artifact"))?.artifact;
        let known = all.usable(&there.kind)?;
        let action = known.action_at(&there, &new.action);
        let action = action.ok_or_else(|| nothing_here("action"))?;
        if new.shown != known.shown(&action) {
            return Err(outdated("What this does has changed since."));
        }
        can_happen(&action)?;
        if let Some(why) = known.impossible(&there, &action) {
            return Err(cannot(&action, &why));
        }
        let input = sent(&action, &given, &new.version)?;
        self.still_named(artifact, &action, &given).await?;
        let words = words(&action, &input, there.acts_as.clone());
        let operation = operation();
        let of_kind = known.of_kind(&there);
        let begun = self.store.begin_action(
            tap,
            NewAction {
                artifact,
                action: &new.action,
                runs: &action.runs,
                given: &given,
                input: &input,
                version: &new.version,
                reading: new.reading,
                shown: &new.shown,
                kind: &of_kind,
                words: &words,
                operation: &operation,
                proposal: new.proposal.as_deref(),
                again_of: new.again_of.as_deref(),
            },
            now(),
        );
        let id = match did(begun.await?)? {
            Did::Before(id) => return self.show_action(&id).await,
            Did::Now(id) => id,
        };
        let asked = Asked {
            id: id.clone(),
            theirs: there.theirs,
            version: new.version,
            runs: action.runs,
            did_it: action.did_it,
            input,
            settings: of_kind.settings,
            operation,
        };
        self.carry_out(known, asked, artifact, turn).await;
        self.show_action(&id).await
    }

    /// Runs one that is saved as running, and answers once it is known how it ended. It goes on if
    /// whoever asked goes away. What was done can be what a rule waits for.
    pub(super) async fn carry_out(
        &self,
        known: &Arc<Known>,
        asked: Asked,
        artifact: &str,
        turn: OwnedMutexGuard<()>,
    ) {
        self.changed();
        let (ended, end) = oneshot::channel();
        let (known, artifact) = (known.clone(), artifact.to_owned());
        self.spawn(|orchard| async move {
            let kept = orchard.run_action(&known, asked).await;
            drop(turn);
            let made = match kept {
                Ok(made) => made,
                Err(refusal) => {
                    eprintln!("What came of an action was not kept: {}", refusal.message);
                    None
                }
            };
            orchard.changed();
            // What is different now is on the page before the answer, and nobody waits for more.
            for id in [Some(&artifact), made.as_ref()].into_iter().flatten() {
                if let Ok(all) = orchard.all_kinds().await {
                    let _: Reply<()> = orchard.look_now(&all, id).await;
                }
            }
            orchard.rules_soon(&artifact);
            let _: Result<(), ()> = ended.send(());
        });
        let _: Result<(), _> = end.await;
    }

    /// Runs the program for a yes that is saved, and keeps how it ended. The answer is another
    /// artifact that came of it.
    async fn run_action(&self, known: &Arc<Known>, asked: Asked) -> Reply<Option<String>> {
        let id = asked.id.clone();
        let ran = self.ask_kind(known, move |kind, ask| {
            let (acted, _) = kind.act(ask, &asked.of());
            match acted {
                Acted::Unsure(why) if asked.did_it => {
                    let (known, _) = kind.did_it(ask, &asked.of());
                    match known {
                        Acted::Unsure(_) => Acted::Unsure(why),
                        known => known,
                    }
                }
                acted => acted,
            }
        });
        // Then its program did not start.
        let acted = ran.await.unwrap_or_else(Acted::Refused);
        self.keep_end(&id, acted).await
    }

    async fn keep_end(&self, id: &str, acted: Acted) -> Reply<Option<String>> {
        let (state, says) = match &acted {
            Acted::Did { says, .. } => (store::ActionState::Did, says),
            Acted::Refused(why) => (store::ActionState::Refused, why),
            Acted::Unsure(why) => (store::ActionState::Unsure, why),
            Acted::DidNot(why) => (store::ActionState::DidNot, why),
        };
        let mut end = ActionEnd {
            state,
            says,
            version: None,
            entry: None,
            made: None,
        };
        if let Acted::Did {
            version,
            entry,
            made,
            ..
        } = &acted
        {
            end.version = version.as_deref();
            end.entry = entry.as_deref();
            end.made = made.as_ref().map(|made| MadeArtifact {
                theirs: &made.id,
                title: &made.title,
                link: made.link.as_deref(),
            });
        }
        self.store.end_action(SPACE, id, end, now()).await?;
        let kept = self.store.action(SPACE, id).await?;
        Ok(kept.and_then(|kept| kept.made))
    }

    /// The last Host ended while these ran. If their kind can say whether they happened, it is asked
    /// once, which changes nothing outside.
    pub(super) async fn settle_cut_off(&self) -> Reply<()> {
        let why = "Orchard ended before its program had answered.";
        self.store.cut_off_actions(SPACE, why, now()).await?;
        let open = self.store.open_actions(SPACE).await?.into_iter();
        let open = open.filter(|one| one.state == store::ActionState::Unsure);
        let open: Vec<_> = open.collect();
        if open.is_empty() {
            return Ok(());
        }
        let all = self.all_kinds().await?;
        for one in open {
            let known = all.named(&one.kind).filter(|known| known.may_run());
            let action = known.and_then(|known| known.kind.action(&one.runs));
            let (Some(known), Some(operation)) = (known, one.operation) else {
                continue;
            };
            // Another version of the kind can mean something else with the same words.
            let did_it = action.is_some_and(|action| action.did_it);
            if known.digest != one.digest || !did_it {
                continue;
            }
            let _turn = self.artifacts.turn(&one.artifact).await;
            let asked = Asked {
                id: one.id.clone(),
                theirs: one.theirs,
                version: one.version,
                runs: one.runs,
                did_it,
                input: one.input,
                settings: one.settings,
                operation,
            };
            let said = self.ask_kind(known, move |kind, ask| kind.did_it(ask, &asked.of()).0);
            if let Ok(acted @ (Acted::Did { .. } | Acted::DidNot(_))) = said.await {
                self.keep_end(&one.id, acted).await?;
                self.changed();
            }
        }
        Ok(())
    }

    pub(super) async fn decline(
        &self,
        owner: &str,
        id: &str,
        no: DeclineAction,
    ) -> Reply<ArtifactAction> {
        let tap = tap(owner, &no.request_id);
        did(self.store.decline_action(tap, id, now()).await?)?;
        self.changed();
        self.show_action(id).await
    }

    pub(super) async fn say_happened(
        &self,
        owner: &str,
        id: &str,
        said: SettleAction,
    ) -> Reply<ArtifactAction> {
        let tap = tap(owner, &said.request_id);
        did(self.store.settle_action(tap, id, said.happened).await?)?;
        self.changed();
        self.show_action(id).await
    }

    async fn show_action(&self, id: &str) -> Reply<ArtifactAction> {
        let there = self.store.action(SPACE, id).await?;
        there.map(shown).ok_or_else(|| nothing_here("action"))
    }

    pub(super) async fn actions_here(
        &self,
        known: Option<&Arc<Known>>,
        there: &store::ArtifactView,
    ) -> Reply<Vec<ArtifactAction>> {
        let all = self.store.actions_of(SPACE, &there.id).await?.into_iter();
        let all = all.map(|view| {
            let same_as = known
                .filter(|_| view.state == store::ActionState::Asks)
                .and_then(|known| {
                    let action = known.action_at(there, &view.action)?;
                    let given = action.given(&view.input);
                    known.same_as(there, (&action, &given), &|_| false)
                });
            ArtifactAction {
                same_as,
                ..shown(view)
            }
        });
        Ok(all.collect())
    }
}

/// The words of the kind for exactly this one, as the owner reads them before the yes.
pub(super) fn words(action: &Effective, input: &Values, acts_as: Option<String>) -> ActionWords {
    let inputs = action.all_inputs();
    let filled = |text: &str| filled(text, &inputs, input);
    ActionWords {
        title: action.title.clone(),
        changes: filled(&action.changes),
        protects: filled(&action.protects),
        risk: action.risk.as_deref().map(filled),
        acts_as,
        seen_by_others: action.seen_by_others,
        can_be_undone: action.can_be_undone,
    }
}

/// Whether anybody can do it, such as after the kind lost what it needs.
pub(super) fn can_happen(action: &Effective) -> Reply<()> {
    match &action.rests {
        None => Ok(()),
        Some(why) => Err(cannot(action, why)),
    }
}

fn cannot(action: &Effective, why: &str) -> Refusal {
    let why = format!("“{}” cannot be done now. {why}", action.title);
    Refusal::new(Problem::Blocked, why)
}

/// All that the program gets, if the action takes what somebody said.
pub(super) fn sent(action: &Effective, given: &Values, version: &str) -> Reply<Values> {
    let all = action.sent(given, version);
    all.map_err(|why| Refusal::new(Problem::Invalid, why))
}

pub(super) fn read_values(given: Vec<InputValue>) -> Reply<Values> {
    let mut input = Values::new();
    for InputValue { name, value } in given {
        let value = kinds::value(&name, &value)?;
        if input.insert(name.clone(), value).is_some() {
            let why = format!("{name} is there twice.");
            return Err(Refusal::new(Problem::Invalid, why));
        }
    }
    Ok(input)
}

pub(super) fn shown(view: ActionView) -> ArtifactAction {
    let input = view.input.iter().map(|(name, value)| InputValue {
        name: name.clone(),
        value: scalar(value),
    });
    let words = view.words;
    ArtifactAction {
        input: input.collect(),
        id: view.id,
        artifact_id: view.artifact,
        artifact: view.of,
        action: view.action,
        title: words.title,
        changes: words.changes,
        protects: words.protects,
        version: view.version,
        state: match view.state {
            store::ActionState::Asks => ActionState::Asks,
            store::ActionState::Declined => ActionState::Declined,
            store::ActionState::Outdated => ActionState::Outdated,
            store::ActionState::Running => ActionState::Running,
            store::ActionState::Did => ActionState::Did,
            store::ActionState::Refused => ActionState::Refused,
            store::ActionState::Unsure => ActionState::Unsure,
            store::ActionState::DidNot => ActionState::DidNot,
        },
        by: by(view.by),
        at: moment(view.at),
        seen_by_others: words.seen_by_others,
        can_be_undone: words.can_be_undone,
        acts_as: words.acts_as,
        risk: words.risk,
        task_id: view.task,
        why: view.why,
        decided_by: view.decided_by,
        rule: view.rule,
        decided_at: view.decided_at.map(moment),
        ended_at: view.ended_at.map(moment),
        says: view.says,
        made: view.made,
        again_of: view.again_of,
        same_as: None,
    }
}

pub(super) fn by(by: store::ActionBy) -> ActionBy {
    match by {
        store::ActionBy::Owner => ActionBy::Owner,
        store::ActionBy::Agent => ActionBy::Agent,
        store::ActionBy::Lead => ActionBy::Lead,
        store::ActionBy::Kind => ActionBy::Kind,
        store::ActionBy::Rule => ActionBy::Rule,
    }
}
