//! The same answer before approval and when the owner taps. A workflow suggests only
//! a model. A named account, even one that disappeared, never moves to a different plan.

use super::resolve_start::{Step, When, available, resolve_start};
use super::{Orchard, Reply, SPACE, blocking, owner::outdated};
use crate::types::{
    Account, AccountKind, Agent, Asks, OfferedModel, StepAgent, StepChoice, StepPlan,
};
#[cfg(test)]
use orchard_core::beforehand::{Decision, Moment, decide};
use orchard_core::beforehand::{Model, Payer};
use orchard_store::Tap;

fn resolve(
    choice: &StepChoice,
    project: Option<&Agent>,
    accounts: &[(Account, Vec<OfferedModel>)],
) -> StepPlan {
    let source = choice.source.as_str();
    let workflow = source == "workflow";
    let selected = Agent {
        account_id: choice.account_id.clone(),
        asks: (choice.model.is_some() || choice.effort.is_some()).then(|| Asks {
            model: choice.model.clone(),
            effort: choice.effort.clone(),
        }),
    };
    let step = Step {
        name: choice.step_name.as_deref().unwrap_or(&choice.phase_id),
        own: (!matches!(source, "workflow" | "task" | "project")).then_some(&selected),
        task: (source == "task" || (workflow && !selected.account_id.is_empty()))
            .then_some(&selected),
        project,
        workflow: choice.model.as_deref().filter(|_| workflow),
        same: source == "same",
        ..Step::default()
    };
    let mut plan = StepPlan {
        phase_id: choice.phase_id.clone(),
        source: choice.source.clone(),
        account_id: String::new(),
        asks: None,
        may_spend: false,
        missing: None,
        needs_full_name: None,
        blocked: None,
    };
    let (agent, may_spend) = match resolve_start(step, When::Propose, accounts) {
        Ok(pick) => (pick.agent, pick.may_spend),
        Err(wait) => {
            plan.missing = (wait.model == Some(Model::Missing)).then_some(true);
            plan.needs_full_name =
                matches!(wait.model, Some(Model::Unreadable | Model::Alias)).then_some(true);
            plan.blocked = Some(wait.why);
            wait.attempted.map(|pair| *pair).unwrap_or_else(|| {
                let mut agent = selected;
                if workflow {
                    agent.account_id.clear();
                }
                (agent, false)
            })
        }
    };
    plan.account_id = agent.account_id;
    plan.asks = agent.asks;
    plan.may_spend = may_spend;
    plan
}

fn matches_shown(plan: &StepPlan, shown: (&str, Option<&Asks>)) -> bool {
    plan.blocked.is_none()
        && plan.missing.is_none()
        && plan.needs_full_name.is_none()
        && (plan.account_id.as_str(), plan.asks.as_ref()) == shown
}

/// The task agent is a fallback. When every step has a choice, its model starts nowhere.
pub(super) fn task_asks(
    asks: Option<&Asks>,
    choices: Option<&[StepChoice]>,
    agents: Option<&[StepAgent]>,
) -> orchard_store::Asks {
    let assigned = agents.unwrap_or_default();
    if choices.is_some_and(|steps| {
        !steps.is_empty()
            && steps
                .iter()
                .all(|step| assigned.iter().any(|one| one.phase_id == step.phase_id))
    }) {
        orchard_store::Asks::NOTHING
    } else {
        super::asks::asked(asks)
    }
}

impl Orchard {
    pub(super) async fn resolve_step(&self, choice: &StepChoice) -> Reply<StepPlan> {
        let project = match &choice.project_id {
            Some(id) => self.project_view(id).await?.agent.map(|a| Agent {
                account_id: a.account,
                asks: super::asks::shown(&a.asks),
            }),
            None => None,
        };
        let all = self.store.accounts(SPACE).await?;
        let accounts = all
            .iter()
            .filter(|a| {
                choice.source == "workflow"
                    || a.id == choice.account_id
                    || project.as_ref().is_some_and(|p| p.account_id == a.id)
            })
            .map(|a| self.tools.show(a, &all))
            .collect::<Vec<_>>();
        let orchard = self.clone();
        let choice = choice.clone();
        blocking(move || {
            let offers = accounts
                .into_iter()
                .map(|account| {
                    let list = if available(&account) == Payer::Same
                        && account.kind != AccountKind::StandIn
                    {
                        orchard.tools.models(&account.id).models
                    } else {
                        vec![]
                    };
                    (account, list)
                })
                .collect::<Vec<_>>();
            resolve(&choice, project.as_ref(), &offers)
        })
        .await
    }

    /// An older page just named the task agent. Its explicit choices still go through
    /// the same checks on sign-in, account, model, workflow and step membership.
    pub(super) async fn check_plan(
        &self,
        tap: Tap<'_>,
        choices: Option<&[StepChoice]>,
        phases: &[String],
        default: (&str, Option<&Asks>),
        agents: Option<&[StepAgent]>,
    ) -> Reply<()> {
        let Some(choices) = choices else {
            return if agents.is_none() || self.store.was_made(tap).await? {
                Ok(())
            } else {
                Err(outdated("The list does not say who starts each step."))
            };
        };
        if self.store.was_made(tap).await? {
            return Ok(());
        }
        let changed = || outdated("Who would start a step has changed.");
        let expected: std::collections::BTreeSet<_> = phases.iter().collect();
        let seen: std::collections::BTreeSet<_> = choices.iter().map(|c| &c.phase_id).collect();
        if seen != expected || seen.len() != choices.len() || expected.len() != phases.len() {
            return Err(changed());
        }
        for choice in choices {
            if !matches!(
                choice.source.as_str(),
                "owner" | "task" | "project" | "workflow" | "lead" | "previous" | "same"
            ) || (choice.source == "same"
                && !agents
                    .unwrap_or_default()
                    .iter()
                    .any(|a| a.phase_id == choice.phase_id))
                || (choice.source == "workflow" && choice.model.is_none())
                || (choice.source == "task" && choice.account_id != default.0)
            {
                return Err(changed());
            }
            let plan = self.resolve_step(choice).await?;
            let shown = agents
                .unwrap_or_default()
                .iter()
                .find(|a| a.phase_id == choice.phase_id)
                .map_or(default, |a| (a.account_id.as_str(), a.asks.as_ref()));
            if !matches_shown(&plan, shown) {
                return Err(changed());
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::orchard::{accounts::Tools, beforehand::may_spend};
    use orchard_core::{AccountKind as Kind, Budget};
    use orchard_store::AccountView;
    use std::path::Path;

    #[test]
    fn the_host_names_the_same_wait_as_the_page() {
        let page: serde_json::Value =
            serde_json::from_str(include_str!("../../../../web/tests/start-decisions.json"))
                .unwrap();
        for (key, at, step) in [
            ("approve", Moment::Approve, "the start"),
            ("start", Moment::Start, "Build"),
            ("retry", Moment::Retry, "the retry"),
            ("answer", Moment::Answer, "the start"),
        ] {
            let row = &page["moments"][key];
            for (i, payer) in [
                Payer::Same,
                Payer::SignedOut,
                Payer::Uncertain,
                Payer::Changed,
                Payer::CannotProve,
            ]
            .into_iter()
            .enumerate()
            {
                assert_eq!(page["payers"][i], format!("{payer:?}"));
                for (j, model) in [
                    Model::Known,
                    Model::Alias,
                    Model::Unreadable,
                    Model::Missing,
                    Model::Legacy,
                ]
                .into_iter()
                .enumerate()
                {
                    assert_eq!(page["models"][j], format!("{model:?}"));
                    let line = if i == 0 {
                        &row["same"][j]
                    } else {
                        &row["others"][i - 1]
                    };
                    let expected = line.as_str().map(|id| page["words"][id].as_str().unwrap());
                    let decision = decide(at, payer, model);
                    let what = if matches!(decision, Decision::Refuse(_)) {
                        "opus"
                    } else {
                        step
                    };
                    assert_eq!(
                        decision.reason(at, "Claude Code", what).as_deref(),
                        expected,
                        "{at:?} {payer:?} {model:?}"
                    );
                    assert_eq!(decision == Decision::Start, expected.is_none());
                }
            }
        }
    }

    #[test]
    fn the_agent_shown_and_the_one_that_may_start_agree() {
        let scripts = tempfile::tempdir().unwrap();
        let tools = Tools::of_demo(Path::new("/orchard"), scripts.path());
        let view = |id: &str, budget| AccountView {
            id: id.into(),
            name: id.into(),
            kind: Kind::Claude,
            budget,
            balanced: false,
            by_use: None,
            plugin: None,
            limit: None,
            at_limit: None,
            keeps: None,
        };
        let offers = || {
            ["opus", "latest"]
                .into_iter()
                .map(|name| OfferedModel {
                    name: name.into(),
                    title: None,
                    stands_for: Some("claude-opus-5".into()),
                    efforts: None,
                    is_default: None,
                })
                .collect::<Vec<_>>()
        };
        for source in ["task", "owner"] {
            for listed in [true, false] {
                for identity in ["in", "out", "unknown"] {
                    for budget in [Budget::NoLimit, Budget::NotSet] {
                        let id = if source == "task" { "codex" } else { "claude" };
                        let selected = view(id, budget);
                        let mut account = tools.show(&selected, &[]);
                        account.available = identity != "out";
                        account.signed_in = (identity == "in").then(|| "person".into());
                        account.runs_as = None;
                        let mut accounts = vec![(account, if listed { offers() } else { vec![] })];
                        if source == "owner" {
                            accounts
                                .push((tools.show(&view("codex", Budget::NoLimit), &[]), offers()));
                        }
                        let choice = StepChoice {
                            phase_id: "Review".into(),
                            project_id: None,
                            step_name: None,
                            source: source.into(),
                            account_id: id.into(),
                            model: Some(if listed { "opus" } else { "claude-opus-5" }.into()),
                            effort: Some("high".into()),
                        };
                        let plan = resolve(&choice, None, &accounts);
                        let asks = Asks {
                            model: Some("claude-opus-5".into()),
                            effort: Some("high".into()),
                        };
                        assert_eq!(plan.account_id, id);
                        assert_eq!(plan.asks.as_ref(), Some(&asks));
                        assert_eq!(
                            matches_shown(&plan, (id, Some(&asks))),
                            identity == "in" && listed
                        );
                        assert_eq!(plan.may_spend, may_spend(&selected).is_ok());
                        assert_eq!(
                            plan.blocked.is_none() && plan.may_spend,
                            identity == "in" && listed && budget == Budget::NoLimit
                        );
                        assert!(!matches_shown(&plan, ("other", Some(&asks))));
                        assert!(!matches_shown(&plan, (id, None)));
                        if listed {
                            for count in [1, 2] {
                                accounts[0].1 = offers();
                                accounts[0].1.truncate(count);
                                assert_eq!(
                                    resolve(&choice, None, &accounts).asks.as_ref(),
                                    Some(&asks)
                                );
                                for offered in &mut accounts[0].1 {
                                    offered.stands_for = Some("claude-opus-6".into());
                                }
                                let moved = resolve(&choice, None, &accounts);
                                assert!(!matches_shown(&moved, (id, Some(&asks))));
                                assert_eq!(
                                    moved.asks.unwrap().model.as_deref(),
                                    Some("claude-opus-6")
                                );
                            }
                        }
                    }
                }
            }
        }
        let suggested = StepChoice {
            phase_id: "Review".into(),
            project_id: None,
            step_name: None,
            source: "workflow".into(),
            account_id: "codex".into(),
            model: Some("opus".into()),
            effort: None,
        };
        let mut accounts = [("codex", vec![]), ("claude", offers())]
            .map(|(id, list)| (tools.show(&view(id, Budget::NoLimit), &[]), list));
        let was = resolve(&suggested, None, &accounts);
        assert_eq!(was.account_id, "claude");
        accounts[0].1 = offers();
        assert!(!matches_shown(
            &resolve(&suggested, None, &accounts),
            (&was.account_id, was.asks.as_ref())
        ));
    }
}
