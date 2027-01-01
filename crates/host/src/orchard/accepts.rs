//! Who accepts the results of a workflow in a project, for the owner to see, set and take back. See
//! decision 012. The Host reads the workflow and its marks from the pack, and never from the page.

use std::collections::BTreeSet;

use orchard_core::{
    accept::{Misfit, Need, Who},
    lead::OnlyByTap as Only,
};

use orchard_store::{Accepts, SetNow, SetPhase, SetWhoAccepts, WhoAcceptsView};
use serde_json::{Map, Value};

use super::{
    Orchard, Reply, SPACE, brief, nothing_here,
    owner::{Did, did, outdated, tap},
    show::accept_need,
};
use crate::types::{
    AcceptBy, AcceptNeed, AcceptSetting, AcceptWho, OnlyByTap, Problem, Refusal, SeenSetting,
    SetAccepts, SinceSet, TakeBackAccepts, WhoAccepts, WorkflowChange,
};

impl Orchard {
    pub(super) async fn show_accepts(&self, project: &str) -> Reply<WhoAccepts> {
        self.project_view(project).await?;
        let settings = self.store.who_accepts(SPACE, project).await?;
        let only_by_tap = self.store.lead_only_by_tap(SPACE, project).await?;
        let flows = self.workflows().await?;
        Ok(WhoAccepts {
            lead_acts: self.store.lead_acts(SPACE, project).await?,
            settings: (settings.into_iter())
                .map(|one| {
                    let kept = flows.resolve(project, &one.workflow);
                    shown(one, kept)
                })
                .collect(),
            only_by_tap: only_by_tap.map(|why| match why {
                Only::Plan => OnlyByTap::Plan,
                Only::Spent => OnlyByTap::Spent,
                Only::NoBudget => OnlyByTap::NoBudget,
                Only::AccountAsks => OnlyByTap::AccountAsks,
                Only::LeadAsks => OnlyByTap::LeadAsks,
                Only::CheckSignIn => OnlyByTap::CheckSignIn,
            }),
        })
    }

    pub(super) async fn set_who_accepts(
        &self,
        owner: &str,
        project: &str,
        set: SetAccepts,
    ) -> Reply<WhoAccepts> {
        let tap = tap(owner, &set.request_id);
        let was = (set.was)
            .map(|SeenSetting { number, ended }| orchard_store::SeenSetting { number, ended });
        let turn = self.owner_turn.lock().await;
        let choices: Vec<_> = set.phases.into_iter().map(stored).collect();
        if let Some(previous) = self
            .store
            .agreed_before(
                tap,
                project,
                (&set.workflow, &set.fingerprint),
                &choices,
                set.lead_account_id.as_deref(),
                was,
            )
            .await?
        {
            did(previous)?;
            drop(turn);
            return self.show_accepts(project).await;
        }
        let kept = self.workflows().await?.resolve(project, &set.workflow);
        let kept = kept.ok_or_else(|| nothing_here("workflow"))?;
        if kept.fingerprint != set.fingerprint {
            return Err(outdated("The pack of this workflow has changed."));
        }
        let workflow = &kept.workflow;
        let names = workflow.steps.iter().map(|step| &step.name);
        if !names.eq(choices.iter().map(|one| &one.phase)) {
            let why = "These are not the phases of this workflow, so nothing was changed.";
            return Err(Refusal::new(Problem::Invalid, why));
        }
        let phases: Vec<_> = (workflow.steps.iter().zip(choices))
            .map(|(step, one)| SetPhase {
                read_only: step.read_only,
                is_review: step.is_review(),
                designs: step.is_design(),
                accepts: one,
            })
            .collect();
        let new = SetWhoAccepts {
            workflow: &workflow.id,
            fingerprint: &set.fingerprint,
            snapshot: &kept.text,
            phases: &phases,
            lead: set.lead_account_id.as_deref(),
        };
        let done = did(self.store.set_who_accepts(tap, project, new, was).await?)?;
        drop(turn);
        if let Did::Now(SetNow::Misfit(misfit)) = done {
            let why = misfit_words(misfit, |place| &phases[place].accepts.phase);
            return Err(Refusal::new(Problem::Invalid, why));
        }
        self.changed();
        self.show_accepts(project).await
    }

    pub(super) async fn take_back_who_accepts(
        &self,
        owner: &str,
        project: &str,
        back: TakeBackAccepts,
    ) -> Reply<WhoAccepts> {
        let turn = self.owner_turn.lock().await;
        let tap = tap(owner, &back.request_id);
        let done = (self.store).take_back_who_accepts(tap, project, &back.numbers);
        did(done.await?)?;
        drop(turn);
        self.changed();
        self.show_accepts(project).await
    }
}

fn misfit_words<'a>(misfit: Misfit, name: impl Fn(usize) -> &'a String) -> String {
    match misfit {
        Misfit::OwnerWithNeeds(place) => format!(
            "You accept {} yourself, so there is nothing that has to hold first.",
            name(place)
        ),
        Misfit::NoReviewBefore(place) => format!(
            "No review of what was changed last has come before {} ends, so it cannot be a \
             condition.",
            name(place)
        ),
        Misfit::OnlyTheOwnerApproves(place) => format!(
            "In {} an agent works out the design, and only you approve a design.",
            name(place)
        ),
        Misfit::ReviewWithoutChecks(place) => format!(
            "For {}, the word of the review is a condition only together with the checks.",
            name(place)
        ),
    }
}

fn stored(one: AcceptBy) -> Accepts {
    let needs = one.needs.into_iter().map(|need| match need {
        AcceptNeed::ChecksPassed => Need::ChecksPassed,
        AcceptNeed::IndependentReview => Need::IndependentReview,
    });
    Accepts {
        phase: one.phase,
        who: match one.who {
            AcceptWho::Owner => Who::Owner,
            AcceptWho::LeadWhenSure => Who::LeadWhenSure,
        },
        needs: needs.collect(),
    }
}

fn shown(one: WhoAcceptsView, kept: Option<brief::Kept>) -> AcceptSetting {
    let (since, changes) = match &kept {
        None => (SinceSet::Gone, vec![]),
        Some(kept) if kept.text == one.snapshot => (SinceSet::Same, vec![]),
        Some(kept) => (SinceSet::Changed, changes(&one.snapshot, &kept.text)),
    };
    let phases = one.phases.into_iter().map(|one| AcceptBy {
        phase: one.phase,
        who: match one.who {
            Who::Owner => AcceptWho::Owner,
            Who::LeadWhenSure => AcceptWho::LeadWhenSure,
        },
        needs: one.needs.into_iter().map(accept_need).collect(),
    });
    AcceptSetting {
        number: one.number,
        workflow: one.workflow,
        phases: phases.collect(),
        at: one.at,
        since,
        changes,
        lead_account_id: one.lead,
        ended_at: one.ended_at,
        fingerprint: kept.map(|kept| kept.fingerprint),
    }
}

/// Every difference between two workflows as tasks keep them. It knows no field by name, so none is
/// forgotten when a workflow gets another one.
pub(super) fn changes(was: &str, now: &str) -> Vec<WorkflowChange> {
    let read = |text| serde_json::from_str::<Value>(text).unwrap_or(Value::Null);
    let mut all = vec![];
    compare(&mut vec![], Some(&read(was)), Some(&read(now)), &mut all);
    all
}

fn compare(
    place: &mut Vec<String>,
    was: Option<&Value>,
    now: Option<&Value>,
    all: &mut Vec<WorkflowChange>,
) {
    if was == now {
        return;
    }
    let parts = match (was, now) {
        (Some(Value::Object(was)), Some(Value::Object(now))) => Some((was.clone(), now.clone())),
        (Some(Value::Object(was)), None) => Some((was.clone(), Map::new())),
        (None, Some(Value::Object(now))) => Some((Map::new(), now.clone())),
        (Some(Value::Array(was)), Some(Value::Array(now))) => by_name(was).zip(by_name(now)),
        _ => None,
    };
    let Some((was, now)) = parts else {
        all.push(WorkflowChange {
            place: place.clone(),
            was: was.map(words),
            now: now.map(words),
        });
        return;
    };
    let names: Vec<_> = {
        let mut seen = BTreeSet::new();
        let all = was.keys().chain(now.keys());
        all.filter(|name| seen.insert(*name)).collect()
    };
    for name in names {
        place.push(name.clone());
        compare(place, was.get(name), now.get(name), all);
        place.pop();
    }
}

/// The parts of a list by their names, and `order` with all the names, so another order is a
/// difference too. `None` if that does not say everything.
fn by_name(list: &[Value]) -> Option<Map<String, Value>> {
    let mut parts = Map::new();
    let mut order = vec![];
    for one in list {
        let name = one.get("name")?.as_str()?;
        order.push(name);
        if parts.insert(name.into(), one.clone()).is_some() {
            return None;
        }
    }
    let order = order.join(", ");
    let taken = parts.insert("order".into(), order.into());
    taken.is_none().then_some(parts)
}

fn words(value: &Value) -> String {
    let plain = |value: &Value| match value {
        Value::String(text) => Some(text.clone()),
        Value::Bool(_) | Value::Number(_) | Value::Null => Some(value.to_string()),
        Value::Array(_) | Value::Object(_) => None,
    };
    let list = |value: &Value| {
        let all: Option<Vec<_>> = value.as_array()?.iter().map(plain).collect();
        Some(all?.join(", "))
    };
    plain(value)
        .or_else(|| list(value))
        .unwrap_or_else(|| serde_json::to_string_pretty(value).expect("a value is JSON"))
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn differ(was: &Value, now: &Value) -> Vec<(String, Option<String>, Option<String>)> {
        let all = changes(&was.to_string(), &now.to_string()).into_iter();
        all.map(|one| (one.place.join("/"), one.was, one.now))
            .collect()
    }

    /// Also in a field that nobody thought of here.
    #[test]
    fn every_change_of_a_workflow_is_named_where_it_is() {
        let phase = |name: &str, purpose: &str| json!({ "name": name, "purpose": purpose, "readOnly": false, "skills": ["tests"] });
        let was = json!({
            "pack": "engineering",
            "workflow": { "id": "engineering/fix", "phases": [phase("Build", "Fix it."), phase("Review", "Look.")] },
            "skills": [{ "name": "tests", "text": "# Tests" }],
        });
        assert_eq!(differ(&was, &was), []);
        let mut now = was.clone();
        now["workflow"]["phases"][0]["purpose"] = "Fix it well.".into();
        now["workflow"]["phases"][0]["skills"] = json!(["tests", "care"]);
        now["workflow"]["phases"][1]["review"] = true.into();
        now["skills"][0]["text"] = "# More tests".into();
        let some = |text: &str| Some(text.to_owned());
        let at = |place: &str, was, now| (place.to_owned(), was, now);
        let expected = [
            at("skills/tests/text", some("# Tests"), some("# More tests")),
            at(
                "workflow/phases/Build/purpose",
                some("Fix it."),
                some("Fix it well."),
            ),
            at(
                "workflow/phases/Build/skills",
                some("tests"),
                some("tests, care"),
            ),
            at("workflow/phases/Review/review", None, some("true")),
        ];
        assert_eq!(differ(&was, &now), expected);

        // Another order is a change, and so is a phase that comes or goes.
        let mut now = was.clone();
        now["workflow"]["phases"] = json!([phase("Review", "Look."), phase("Build", "Fix it.")]);
        let order = "workflow/phases/order";
        let expected = [at(order, some("Build, Review"), some("Review, Build"))];
        assert_eq!(differ(&was, &now), expected);
        now["workflow"]["phases"] = json!([phase("Build", "Fix it.")]);
        let gone =
            |field: &str, was| at(&format!("workflow/phases/Review/{field}"), some(was), None);
        let expected = [
            gone("name", "Review"),
            gone("purpose", "Look."),
            gone("readOnly", "false"),
            gone("skills", "tests"),
            at(order, some("Build, Review"), some("Build")),
        ];
        assert_eq!(differ(&was, &now), expected);
        // Names that hide something are not used.
        for name in ["order", "Build"] {
            let mut was = was.clone();
            was["workflow"]["phases"][1]["name"] = name.into();
            let mut now = was.clone();
            now["workflow"]["phases"][1]["purpose"] = "Look away.".into();
            let [(place, _, now)] = &differ(&was, &now)[..] else {
                panic!("not one change")
            };
            assert_eq!(place, "workflow/phases");
            assert!(now.as_ref().unwrap().contains("Look away."));
        }
    }
}
