//! Actions on things outside. Orchard keeps the yes before the program runs, and never says that
//! something happened if nobody knows it.

use std::sync::Arc;

use orchard_core::{
    artifact::{Values, check_input, filled},
    effective::Effective,
    request::{State, Why},
};
use orchard_packs::{Act, Acted};
use orchard_store::{
    self as store, ActionEnd, ActionView, ActionWords, AskedView, MadeArtifact, NewAction, Stopped,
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
    /// See [`Effective::only_asks`].
    pub only_asks: bool,
    pub input: Values,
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
        let all = self.all_kinds().await?;
        let there = self.store.artifact(SPACE, artifact).await?;
        let there = there.ok_or_else(|| nothing_here("artifact"))?.artifact;
        let tap = tap(owner, &new.request_id);
        // The same tap again only wants to know what came of it, whatever changed since.
        let again = self.store.was_made(tap).await?;
        let known = match again {
            true => all.named(&there.kind).ok_or_else(|| nothing_here("kind"))?,
            false => all.usable(&there.kind)?,
        };
        if new.shown != known.digest && !again {
            return Err(outdated("The files of its kind have changed since."));
        }
        let action = known.action_at(&there, &new.action);
        let action = action.ok_or_else(|| nothing_here("action"))?;
        let input = read_input(&action, new.input)?;
        // Nobody looks and nobody else acts until it is known how this one ended.
        let turn = self.artifacts.turn(artifact).await;
        if !again {
            self.still_named(artifact, &action, &input).await?;
            // Only a run that is there before the ask is known to belong to somebody else.
            if action.later.as_ref().is_some_and(|one| one.part.is_some()) {
                self.look_with(&turn, &all, artifact).await?;
            }
        }
        let words = words(&action, &input, there.acts_as.clone());
        let operation = operation();
        let of_kind = known.of_kind();
        let begun = self.store.begin_action(
            tap,
            NewAction {
                artifact,
                action: &new.action,
                input: &input,
                version: &new.version,
                reading: new.reading,
                digest: &new.shown,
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
            only_asks: action.only_asks(),
            runs: action.runs,
            did_it: action.did_it,
            input,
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
        let (id, only_asks) = (asked.id.clone(), asked.only_asks);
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
        self.keep_end(&id, acted, only_asks).await
    }

    async fn keep_end(&self, id: &str, acted: Acted, only_asks: bool) -> Reply<Option<String>> {
        let (state, says) = match &acted {
            Acted::Did { says, asked, .. } if *asked || only_asks => {
                (store::ActionState::Asked, says)
            }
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
            let there = self.store.artifact(SPACE, &one.artifact).await?;
            let there = known.zip(there).and_then(|(known, there)| {
                Some((known, known.action_at(&there.artifact, &one.action)?))
            });
            let (Some((known, action)), Some(operation)) = (there, one.operation) else {
                continue;
            };
            // Another version of the kind can mean something else with the same words.
            if known.digest != one.digest || !action.did_it {
                continue;
            }
            let only_asks = action.only_asks();
            let _turn = self.artifacts.turn(&one.artifact).await;
            let asked = Asked {
                id: one.id.clone(),
                theirs: one.theirs,
                version: one.version,
                runs: action.runs,
                did_it: true,
                only_asks,
                input: one.input,
                operation,
            };
            let said = self.ask_kind(known, move |kind, ask| kind.did_it(ask, &asked.of()).0);
            if let Ok(acted @ (Acted::Did { .. } | Acted::DidNot(_))) = said.await {
                self.keep_end(&one.id, acted, only_asks).await?;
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
        did(self
            .store
            .settle_action(tap, id, said.happened, now())
            .await?)?;
        self.changed();
        self.show_action(id).await
    }

    async fn show_action(&self, id: &str) -> Reply<ArtifactAction> {
        let there = self.store.action(SPACE, id).await?;
        let there = there.ok_or_else(|| nothing_here("action"))?;
        let mut all = self.actions_here(&there.artifact).await?.into_iter();
        let one = all.find(|one| one.id == id);
        Ok(one.unwrap_or_else(|| shown(there)))
    }

    pub(super) async fn actions_here(&self, artifact: &str) -> Reply<Vec<ArtifactAction>> {
        let all = self.store.actions_of(SPACE, artifact).await?;
        let tries = all.iter().map(|one| tries(one, &all)).collect::<Vec<_>>();
        let shown = all.into_iter().zip(tries).map(|(one, tries)| {
            let mut one = shown(one);
            if let Some(request) = &mut one.request {
                request.tries = tries;
            }
            one
        });
        Ok(shown.collect())
    }
}

/// The words of the kind for exactly this one, as the owner reads them before the yes.
pub(super) fn words(action: &Effective, input: &Values, acts_as: Option<String>) -> ActionWords {
    let filled = |text: &str| filled(text, &action.inputs, input);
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

/// What somebody wants an action to get, if the kind takes it.
pub(super) fn read_input(action: &Effective, given: Vec<InputValue>) -> Reply<Values> {
    let mut input = Values::new();
    let refuse = |why: String| Err(Refusal::new(Problem::Invalid, why));
    for InputValue { name, value } in given {
        let value = kinds::value(&name, &value)?;
        if input.insert(name.clone(), value).is_some() {
            return refuse(format!("{name} is there twice."));
        }
    }
    match check_input(&action.inputs, &input) {
        Ok(()) => Ok(input),
        Err(why) => refuse(why),
    }
}

/// Everything that was asked for with this one since the count began, out of `all`, which begins with
/// the newest.
fn tries(one: &ActionView, all: &[ActionView]) -> Vec<AskedOnce> {
    if one.request.as_ref().is_none_or(|request| request.replaced) {
        return vec![];
    }
    let same = all.iter().filter(|other| {
        other.action == one.action && other.version == one.version && other.at <= one.at
    });
    let mut tries = vec![];
    for other in same {
        let Some(request) = &other.request else {
            continue;
        };
        tries.push(AskedOnce {
            action_id: other.id.clone(),
            at: moment(request.asked_at.or(other.decided_at).unwrap_or(other.at)),
            state: asked_state(request.state),
            why: request.why.map(asked_why),
            outcome: request.outcome.clone(),
            link: request.link.clone(),
        });
        if request.new_count {
            break;
        }
    }
    tries.reverse();
    tries
}

pub(super) fn asked_state(state: Option<State>) -> AskedState {
    match state {
        None => AskedState::Sending,
        Some(State::Asked) => AskedState::Asked,
        Some(State::Running) => AskedState::Running,
        Some(State::Happened) => AskedState::Happened,
        Some(State::Failed) => AskedState::Failed,
        Some(State::NoAnswer) => AskedState::NoAnswer,
    }
}

fn asked_why(why: Why) -> AskedWhy {
    match why {
        Why::Real => AskedWhy::Real,
        Why::Flaky => AskedWhy::Flaky,
        Why::Unknown => AskedWhy::Unknown,
        Why::Silent => AskedWhy::Silent,
        Why::Unended => AskedWhy::Unended,
        Why::Passed => AskedWhy::Passed,
    }
}

fn request(view: AskedView, happened_to: Option<String>) -> AskedOutside {
    AskedOutside {
        state: asked_state(view.state),
        also: view.also,
        tries: vec![],
        why: view.why.map(asked_why),
        part: view.part,
        outcome: view.outcome,
        link: view.link,
        since: view.asked_at.map(moment),
        until: view.until.map(moment),
        next_at: view.next_at.map(moment),
        stopped: view.stopped.map(|stopped| match stopped {
            Stopped::NewVersion => AskedStop::NewVersion,
            Stopped::Real => AskedStop::Real,
            Stopped::Condition => AskedStop::Condition,
            Stopped::NoRule => AskedStop::NoRule,
            Stopped::LastTry => AskedStop::LastTry,
            Stopped::Kind => AskedStop::Kind,
            Stopped::Rule => AskedStop::Rule,
            Stopped::Settled => AskedStop::Settled,
        }),
        happened_to,
    }
}

pub(super) fn shown(view: ActionView) -> ArtifactAction {
    let happened_to = view.after.filter(|after| *after != view.version);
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
            store::ActionState::Asked => ActionState::Asked,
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
        request: view.request.map(|one| request(one, happened_to)),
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
