//! Who may trigger an action outside without a tap. The owner's choice is in the store, what it means in
//! [`orchard_core::artifact`], and here Orchard looks once more right before anything happens.

use std::{collections::BTreeMap, sync::Arc};

use orchard_core::{
    artifact::{
        Asker, Choice, Condition as OfCore, IN_A_ROW, Limit, Needs, No, Of, Reach, Standing, Test,
        Value, Values, Who, check_choice, check_input, condition_says, needs, says,
    },
    effective::{Again as OfCoreAgain, Effective},
};
use orchard_store::{
    self as store, Allowed, ByRule, Draft, NewRule, RulePlace, RuleView, ToActFor,
};
use tokio::sync::OwnedMutexGuard;

use super::{
    Orchard, Reply, SPACE,
    acting::{Asked, operation, words},
    fault,
    kinds::{AllKinds, Known, number, scalar, value},
    nothing_here,
    owner::{did, outdated, tap},
    runs::now,
    show::moment,
};
use crate::types::*;

impl Orchard {
    pub(super) async fn show_rules(&self, project: &str) -> Reply<Rules> {
        let all = self.all_kinds().await?;
        let paused = self.project_view(project).await?.pause.now.is_some();
        let there = self.store.rules(SPACE, project).await?;
        let rules = there.into_iter().map(|rule| shown(&all, rule, paused));
        Ok(Rules {
            rules: rules.collect(),
        })
    }

    pub(super) async fn keep_rule(&self, owner: &str, project: &str, new: SetRule) -> Reply<Rules> {
        let tap = tap(owner, &new.request_id);
        let refuse = |why: String| Err(Refusal::new(Problem::Invalid, why));
        let place = match (&new.task_id, &new.artifact_id) {
            (None, None) => RulePlace::Project,
            (Some(task), None) => RulePlace::Task(task),
            (None, Some(artifact)) => RulePlace::Artifact(artifact),
            _ => return refuse("An exception is for a task or for an artifact.".into()),
        };
        let reach = match place {
            RulePlace::Project => Reach::Project,
            RulePlace::Task(_) => Reach::Task,
            RulePlace::Artifact(_) => Reach::Artifact,
        };
        let all = self.all_kinds().await?;
        // To keep or take back a right always works, also if the kind is broken or gone.
        let loosens = new.who.is_some_and(|who| who != WhoMay::Owner);
        let known = match loosens && !self.store.was_made(tap).await? {
            true => Some(all.usable(&new.kind_id)?),
            false => all.named(&new.kind_id),
        };
        if loosens && known.is_some_and(|known| known.digest != new.shown) {
            return Err(outdated("The files of its kind have changed since."));
        }
        let action = known.and_then(|known| Some((known, known.action_everywhere(&new.action)?)));
        let choice = match new.who {
            None => None,
            Some(who) => Some(Choice {
                who: match who {
                    WhoMay::Owner => Who::Owner,
                    WhoMay::Lead => Who::Lead,
                    WhoMay::Worker => Who::Worker,
                    WhoMay::ByItself => Who::ByItself,
                },
                conditions: match loosens {
                    true => new.conditions.iter().map(condition).collect::<Reply<_>>()?,
                    false => vec![],
                },
                input: BTreeMap::new(),
                every_hours: new.every_hours.filter(|_| loosens),
                ready: new.when.filter(|_| loosens),
                again: new.again.filter(|_| loosens).map(|again| OfCoreAgain {
                    tries: again.tries,
                    minutes: again.minutes,
                }),
            }),
        };
        let words = match (choice, action) {
            (Some(mut choice), Some((known, action))) => {
                if loosens {
                    choice.input = limits(&choice, &action, &new.input)?;
                    let ready = match &choice.ready {
                        None => &vec![],
                        Some(name) => {
                            let mut all = action.choices.iter();
                            let one = all.find(|one| one.name == *name);
                            &one.ok_or_else(|| nothing_here("choice"))?.conditions
                        }
                    };
                    // They come from the same files that the owner says yes to with this.
                    for one in ready.iter().chain(&action.always) {
                        if !choice.conditions.contains(one) {
                            choice.conditions.push(one.clone());
                        }
                    }
                    let names_part = |one: &OfCore| matches!(one.of, Of::Part(_));
                    if known.kind.parts.is_none() && choice.conditions.iter().any(names_part) {
                        return refuse("This kind can tell nothing about parts.".into());
                    }
                    match (&action.later, choice.again) {
                        (None, Some(_)) => {
                            return refuse(
                                "Only what asks for something can be tried again.".into(),
                            );
                        }
                        (Some(_), None) if choice.who == Who::ByItself => {
                            choice.again = Some(OfCoreAgain::default());
                        }
                        _ => {}
                    }
                    if let Err(why) = check_choice(&choice, &action.inputs, &known.kind.fields) {
                        return refuse(why);
                    }
                }
                let says = says(
                    &choice,
                    reach,
                    &action.title,
                    &action.inputs,
                    &known.kind.fields,
                );
                Some((choice, says))
            }
            (Some(_), None) if loosens => return Err(nothing_here("action")),
            (Some(choice), None) => {
                let says = says(&choice, reach, &new.action, &[], &[]);
                Some((choice, says))
            }
            (None, _) => None,
        };
        let rule = NewRule {
            kind: &new.kind_id,
            action: &new.action,
            place,
            choice: words.as_ref().map(|(choice, _)| choice),
            says: words.as_ref().map_or("", |(_, says)| says),
            digest: &new.shown,
            was: new.number,
        };
        did(self.store.set_rule(tap, project, rule, now()).await?)?;
        self.changed();
        if new.who == Some(WhoMay::ByItself) {
            self.look_for_rules(new.kind_id, project);
        }
        self.show_rules(project).await
    }

    pub(super) async fn stop_rules(
        &self,
        owner: &str,
        project: &str,
        end: EndRules,
    ) -> Reply<Rules> {
        let tap = tap(owner, &end.request_id);
        did(self.store.end_rules(tap, project, now()).await?)?;
        self.changed();
        self.show_rules(project).await
    }

    /// For the page of an artifact. The owner's own choices are the start, so they are left out.
    pub(super) async fn rules_at(
        &self,
        known: Option<&Arc<Known>>,
        id: &str,
    ) -> Reply<Vec<RuleHere>> {
        let Some(known) = known else {
            return Ok(vec![]);
        };
        let of_kind = known.of_kind();
        let here = self.store.rules_here(SPACE, id, &of_kind, now());
        let mut all: Vec<RuleHere> = Vec::new();
        for one in here.await? {
            let store::RuleHere {
                rule,
                standing,
                fields,
                ..
            } = one;
            let is_there =
                |there: &RuleHere| there.project_id == rule.project && there.number == rule.number;
            // One for the project counts once, also if the artifact is linked to two of its tasks.
            if rule.choice.who == Who::Owner || all.iter().any(is_there) {
                continue;
            }
            let later = known.action_everywhere(&rule.action);
            let part = later.and_then(|action| action.later?.part);
            // What the first ask made of its own part does not matter for the next one.
            let counts = |one: &&OfCore| {
                let is_own = matches!(&one.of, Of::Part(name) if Some(name) == part.as_ref());
                !is_own || !standing.last.is_some_and(|last| last.same_version)
            };
            let waits_for = (rule.choice.conditions.iter())
                .filter(|one| one.holds(&fields) != Some(true))
                .filter(counts)
                .map(|one| {
                    let Needs { title, needs, is } = needs(one, &known.kind.fields, &fields);
                    NeededHere { title, needs, is }
                });
            let waits_for = waits_for.collect();
            let conditions = rule.choice.conditions.iter().map(|one| ConditionHere {
                says: condition_says(one, &known.kind.fields),
                holds: one.holds(&fields),
            });
            all.push(RuleHere {
                conditions: conditions.collect(),
                waits_for,
                rests: rests(&rule.choice, standing),
                who: who(rule.choice.who),
                project_id: rule.project,
                number: rule.number,
                action: rule.action,
                says: rule.says,
            });
        }
        Ok(all)
    }

    /// What a new rule waits for can be there already, and the last look may be from before.
    fn look_for_rules(&self, kind: String, project: &str) {
        let project = project.to_owned();
        self.spawn(|orchard| async move {
            if let Err(refusal) = orchard.look_for_rules_of(&kind, &project).await {
                eprintln!("Nobody looked for what may act: {}", refusal.message);
            }
        });
    }

    async fn look_for_rules_of(&self, kind: &str, project: &str) -> Reply<()> {
        let all = self.all_kinds().await?;
        let Some(known) = all.named(kind).filter(|known| known.may_run()) else {
            return Ok(());
        };
        let of_kind = known.of_kind();
        let mut due = self.store.to_look(SPACE, now()).await?;
        due.retain(|one| one.kind == kind);
        let mut covered = vec![];
        for one in due {
            let here = self.store.rules_here(SPACE, &one.id, &of_kind, now());
            let mut here = here.await?.into_iter().map(|here| here.rule);
            if here.any(|rule| rule.project == project && rule.choice.who == Who::ByItself) {
                covered.push(one);
            }
        }
        self.look_and_act(known, &covered).await;
        Ok(())
    }

    /// Something changed at this artifact that can let a rule act.
    pub(super) fn rules_soon(&self, artifact: &str) {
        let artifact = artifact.to_owned();
        self.spawn(|orchard| async move { orchard.act_by_rules(&[artifact]).await });
    }

    /// Does what the owner's rules want by themselves at these. The last reading only says where it is
    /// worth looking again.
    pub(super) async fn act_by_rules(&self, ids: &[String]) {
        for id in ids {
            if self.is_closing() {
                return;
            }
            if let Err(refusal) = self.act_by_rules_at(id).await {
                eprintln!("A rule could not act: {}", refusal.message);
            }
        }
    }

    async fn act_by_rules_at(&self, id: &str) -> Reply<()> {
        if !self.store.acts_by_itself(SPACE).await? {
            return Ok(());
        }
        let Some(there) = self.store.artifact(SPACE, id).await? else {
            return Ok(());
        };
        let all = self.all_kinds().await?;
        let kind = there.artifact.kind;
        let Some(known) = all.named(&kind).filter(|known| known.may_run()) else {
            return Ok(());
        };
        let of_kind = known.of_kind();
        let here = self.store.rules_here(SPACE, id, &of_kind, now()).await?;
        for one in here {
            let choice = &one.rule.choice;
            let later = of_kind.later.get(&one.rule.action);
            let part = later.and_then(|one| one.later.part.as_deref());
            let none = Values::new();
            match choice.allows(Asker::Orchard, &none, &one.fields, one.standing, part) {
                Ok(_) => {}
                Err(No::Condition(which)) if one.standing.is_next_try() => {
                    let waits = self
                        .store
                        .next_try_waits(SPACE, &one, id, which, now())
                        .await;
                    waits?;
                    self.changed();
                    continue;
                }
                Err(_) => continue,
            }
            // Whatever changes it through Orchard comes before this look, or after the action.
            let turn = self.artifacts.turn(id).await;
            let look = self.look_with(&turn, &all, id).await?;
            fault::point("looked for a rule");
            let wanted = ToActFor {
                artifact: id,
                action: &one.rule.action,
                task: &one.task,
                draft: None,
            };
            self.act_as_allowed(known, wanted, look, turn).await?;
        }
        Ok(())
    }

    /// The same for what an agent proposed. It stays a draft if no rule of the owner allows it.
    pub(super) async fn act_for_agent(
        &self,
        all: &AllKinds,
        known: &Arc<Known>,
        draft: &store::ActionView,
        (worker, asker): (&store::Worker, Asker),
    ) -> Reply<()> {
        let Some(task) = draft.task.as_deref() else {
            return Ok(());
        };
        let of_kind = known.of_kind();
        let here = self
            .store
            .rules_here(SPACE, &draft.artifact, &of_kind, now());
        let theirs = match asker {
            Asker::Lead => Who::Lead,
            Asker::Worker => Who::Worker,
            Asker::Orchard => Who::ByItself,
        };
        let mut here = here.await?.into_iter();
        let is_theirs = here.any(|one| {
            one.task == task && one.rule.action == draft.action && one.rule.choice.who == theirs
        });
        if !is_theirs {
            return Ok(());
        }
        // If nobody can look now, the owner decides.
        let turn = self.artifacts.turn(&draft.artifact).await;
        let Ok(look) = self.look_with(&turn, all, &draft.artifact).await else {
            return Ok(());
        };
        fault::point("looked for a rule");
        let wanted = ToActFor {
            artifact: &draft.artifact,
            action: &draft.action,
            task,
            draft: Some(Draft {
                id: &draft.id,
                asker,
                worker,
            }),
        };
        self.act_as_allowed(known, wanted, look, turn).await
    }

    async fn act_as_allowed(
        &self,
        known: &Arc<Known>,
        what: ToActFor<'_>,
        look: i64,
        turn: OwnedMutexGuard<()>,
    ) -> Reply<()> {
        let there = self.store.artifact(SPACE, what.artifact).await?;
        let there = there.ok_or_else(|| nothing_here("artifact"))?.artifact;
        let Some(action) = known.action_at(&there, what.action) else {
            return Ok(());
        };
        let nameable = self.nameable(what.artifact).await?;
        let operation = operation();
        let said = |input: &Values| {
            check_input(&action.inputs, input)?;
            nameable.check(&action, input)?;
            Ok(words(&action, input, there.acts_as.clone()))
        };
        let of_kind = known.of_kind();
        let wanted = ByRule {
            what,
            look,
            kind: &of_kind,
            operation: &operation,
            words: &said,
        };
        let (id, version, input) = match self.store.begin_by_rule(SPACE, wanted, now()).await? {
            Allowed::Now { id, version, input } => (id, version, input),
            Allowed::No(_) => return Ok(()),
        };
        fault::point("a rule began");
        let asked = Asked {
            id,
            theirs: there.theirs,
            version,
            runs: action.runs.clone(),
            did_it: action.did_it,
            only_asks: action.only_asks(),
            input,
            operation,
        };
        self.carry_out(known, asked, what.artifact, turn).await;
        Ok(())
    }
}

fn who(who: Who) -> WhoMay {
    match who {
        Who::Owner => WhoMay::Owner,
        Who::Lead => WhoMay::Lead,
        Who::Worker => WhoMay::Worker,
        Who::ByItself => WhoMay::ByItself,
    }
}

const FILES_CHANGED: &str = "The files of its kind have changed. Save it again to say yes to them.";
const PAUSED: &str = "The project is paused.";

/// Why a rule does nothing here now, although all of its conditions may hold.
fn rests(choice: &Choice, standing: Standing) -> Option<String> {
    let by_itself = choice.who == Who::ByItself;
    let hours = choice.every_hours.unwrap_or(0);
    let why = if standing.rests {
        FILES_CHANGED
    } else if standing.paused {
        PAUSED
    } else if !standing.confirmed {
        "An agent linked this. Confirm the link first."
    } else if standing.in_a_row >= IN_A_ROW {
        return Some(format!(
            "It happened {IN_A_ROW} times in a row. It goes on once you did something here."
        ));
    } else if standing.at_work {
        "What it would ask for is at work already."
    } else if by_itself && standing.is_next_try() {
        match standing.last.and_then(|last| last.next_in) {
            None => "It failed, and Orchard does not try again by itself for this version.",
            Some(0) => return None,
            Some(_) => "It failed. The next try comes after a pause.",
        }
    } else if standing.last.is_some_and(|last| last.same_version) {
        "It was asked for already."
    } else if by_itself && standing.acted_on_version {
        "It was done or tried for this version already."
    } else if standing
        .last_ago
        .is_some_and(|ago| ago < hours * 60 * 60_000)
    {
        "It happened not long ago, so it waits."
    } else if by_itself && standing.same_grounds && !choice.goes_on() {
        "It was done or tried already, and nothing that it names is different since."
    } else {
        return None;
    };
    Some(why.into())
}

fn shown(all: &AllKinds, rule: RuleView, paused: bool) -> ActionRule {
    let known = all.named(&rule.kind);
    let action = known.and_then(|known| known.action_everywhere(&rule.action));
    let choice = &rule.choice;
    let is_owner = choice.who == Who::Owner;
    let rests = match known {
        None => Some("Its kind is not there."),
        Some(known) if known.digest != rule.digest || !known.may_run() => Some(FILES_CHANGED),
        Some(_) if paused => Some(PAUSED),
        Some(_) => None,
    };
    let limit = |(name, limit): (&String, &Limit)| {
        let (mut is, mut from, mut steps) = (None, None, None);
        let (mut least, mut most) = (None, None);
        match limit {
            Limit::Is(value) => is = Some(scalar(value)),
            Limit::Step {
                from: field,
                step,
                at_least,
                at_most,
            } => {
                from = Some(field.clone());
                steps = Some(number(*step));
                (least, most) = (*at_least, *at_most);
            }
            Limit::Within { at_least, at_most } => (least, most) = (*at_least, *at_most),
            Limit::Open => return None,
        }
        Some(InputLimit {
            name: name.clone(),
            is,
            from,
            step: steps,
            at_least: least.map(number),
            at_most: most.map(number),
        })
    };
    ActionRule {
        title: action.map_or_else(|| rule.action.clone(), |action| action.title),
        who: who(choice.who),
        conditions: (choice.conditions.iter())
            .map(super::kinds::condition)
            .collect(),
        input: choice.input.iter().filter_map(limit).collect(),
        every_hours: choice.every_hours,
        when: choice.ready.clone(),
        again: choice.again.map(|again| Again {
            tries: again.tries,
            minutes: again.minutes,
        }),
        rests: rests.filter(|_| !is_owner).map(Into::into),
        kind_id: rule.kind,
        action: rule.action,
        says: rule.says,
        by: rule.by,
        at: moment(rule.at),
        number: rule.number,
        task_id: rule.task,
        artifact_id: rule.artifact,
    }
}

fn a_number(name: &str, given: &Scalar) -> Reply<f64> {
    match value(name, given)? {
        Value::Number(n) => Ok(n),
        _ => {
            let why = format!("{name} needs a number as its limit.");
            Err(Refusal::new(Problem::Invalid, why))
        }
    }
}

fn condition(given: &Condition) -> Reply<OfCore> {
    let name = &*given.field;
    let test = match (&given.is, &given.at_least, &given.at_most) {
        (Some(is), None, None) => Test::Is(value(name, is)?),
        (None, Some(least), None) => Test::AtLeast(a_number(name, least)?),
        (None, None, Some(most)) => Test::AtMost(a_number(name, most)?),
        _ => {
            let why = "A condition has exactly one of `is`, `atLeast` and `atMost`.";
            return Err(Refusal::new(Problem::Invalid, why));
        }
    };
    Ok(OfCore {
        of: Of::at(&given.field),
        test,
    })
}

/// What each input may be. One that the owner did not limit is open, so the agent writes it. By itself
/// nobody writes anything, and the core refuses that.
fn limits(
    choice: &Choice,
    action: &Effective,
    given: &[InputLimit],
) -> Reply<BTreeMap<String, Limit>> {
    let refuse = |why: String| Err(Refusal::new(Problem::Invalid, why));
    let mut all = BTreeMap::new();
    for one in given {
        let of = |n: &Option<Scalar>| n.as_ref().map(|n| a_number(&one.name, n)).transpose();
        let (at_least, at_most) = (of(&one.at_least)?, of(&one.at_most)?);
        let bounded = at_least.is_some() || at_most.is_some();
        let limit = match (&one.is, &one.from, &one.step) {
            (Some(is), None, None) if !bounded => Limit::Is(value(&one.name, is)?),
            (None, Some(from), Some(step)) => Limit::Step {
                from: from.clone(),
                step: a_number(&one.name, step)?,
                at_least,
                at_most,
            },
            (None, None, None) if bounded => Limit::Within { at_least, at_most },
            _ => return refuse(format!("The limit of {} makes no sense.", one.name)),
        };
        if all.insert(one.name.clone(), limit).is_some() {
            return refuse(format!("{} is there twice.", one.name));
        }
    }
    if choice.who != Who::ByItself {
        for input in &action.inputs {
            all.entry(input.name.clone()).or_insert(Limit::Open);
        }
    }
    Ok(all)
}
