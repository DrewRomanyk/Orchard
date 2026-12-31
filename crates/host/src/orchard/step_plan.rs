//! The same answer before approval and when the owner taps. A workflow suggests only
//! a model. A named account, even one that disappeared, never moves to a different plan.

use super::{Orchard, Reply, SPACE, blocking, owner::outdated};
use crate::types::{Account, AccountKind, Asks, OfferedModel, StepAgent, StepChoice, StepPlan};
use orchard_core::beforehand::{Decision, Model, Moment, Payer, decide};
use orchard_store::Tap;

fn payer(account: &Account) -> Payer {
    if account.plugin.is_some() || (!account.available && account.limit.is_none()) {
        Payer::SignedOut
    } else if account.signed_in.is_none() && account.runs_as.is_none() {
        Payer::Uncertain
    } else {
        Payer::Same
    }
}

fn unavailable(account: &Account) -> Option<String> {
    let at = Moment::Approve;
    decide(at, payer(account), Model::Known).reason(at, &account.name, "the start")
}

fn offered(models: &[OfferedModel], name: Option<&str>) -> Option<usize> {
    match name {
        None => models.iter().position(|one| one.is_default == Some(true)),
        Some(name) => models.iter().position(|one| one.name == name).or_else(|| {
            models
                .iter()
                .position(|one| one.stands_for.as_deref() == Some(name))
        }),
    }
}

fn resolve(choice: &StepChoice, accounts: &[(Account, Vec<OfferedModel>)]) -> StepPlan {
    let named = choice.model.as_deref();
    let usual = accounts
        .iter()
        .find(|(account, _)| account.id == choice.account_id);
    let picked = if choice.source == "workflow" {
        let mut available = accounts.iter().filter(|(account, list)| {
            unavailable(account).is_none() && offered(list, named).is_some()
        });
        let preferred = available.clone().find(|(a, _)| a.id == choice.account_id);
        preferred.or_else(|| {
            let one = available.next()?;
            (available.next().is_none()
                && one.0.signed_in.is_some()
                && !accounts.iter().any(|(a, _)| a.asking == Some(true)))
            .then_some(one)
        })
    } else {
        usual
    };
    let mut plan = StepPlan {
        phase_id: choice.phase_id.clone(),
        source: choice.source.clone(),
        account_id: if choice.source == "workflow" {
            String::new()
        } else {
            choice.account_id.clone()
        },
        asks: None,
        may_spend: false,
        missing: None,
        needs_full_name: None,
        blocked: None,
    };
    let mut model = choice.model.clone();
    if let Some((account, list)) = picked {
        plan.account_id.clone_from(&account.id);
        plan.blocked = unavailable(account);
        plan.may_spend =
            super::beforehand::spending(&account.name, super::show::spending(account.budget))
                .is_ok();
        if let Some(index) = offered(list, named).filter(|_| choice.source != "same") {
            let one = &list[index];
            model = Some(one.stands_for.as_ref().unwrap_or(&one.name).clone());
        }
        if let Some(name) = model.as_deref() {
            let named_tool = matches!(account.kind, AccountKind::Codex | AccountKind::Claude);
            let evidence = super::asks::evidence(list, name, named_tool);
            let decision = decide(Moment::Approve, payer(account), evidence);
            plan.missing = (decision == Decision::Refuse(Model::Missing)).then_some(true);
            plan.needs_full_name =
                matches!(decision, Decision::Refuse(Model::Unreadable | Model::Alias))
                    .then_some(true);
            plan.blocked = decision.reason(Moment::Approve, &account.name, name);
        }
    } else {
        plan.blocked = Some("Choose an account.".into());
    }
    if model.is_some() || choice.effort.is_some() {
        plan.asks = Some(Asks {
            model,
            effort: choice.effort.clone(),
        });
    }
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
        let all = self.store.accounts(SPACE).await?;
        let accounts = all
            .iter()
            .filter(|a| choice.source == "workflow" || a.id == choice.account_id)
            .map(|a| self.tools.show(a, &all))
            .collect::<Vec<_>>();
        let orchard = self.clone();
        let choice = choice.clone();
        blocking(move || {
            let offers = accounts
                .into_iter()
                .map(|account| {
                    let list = if unavailable(&account).is_none()
                        && account.kind != AccountKind::StandIn
                    {
                        orchard.tools.models(&account.id).models
                    } else {
                        vec![]
                    };
                    (account, list)
                })
                .collect::<Vec<_>>();
            resolve(&choice, &offers)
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
                "owner" | "task" | "workflow" | "lead" | "previous" | "same"
            ) || (choice.source == "same"
                && (choice.model.is_some()
                    || !agents
                        .unwrap_or_default()
                        .iter()
                        .any(|a| a.phase_id == choice.phase_id)))
                || (matches!(choice.source.as_str(), "workflow" | "task" | "same")
                    && choice.account_id != default.0)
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
                            source: source.into(),
                            account_id: id.into(),
                            model: Some(if listed { "opus" } else { "claude-opus-5" }.into()),
                            effort: Some("high".into()),
                        };
                        let plan = resolve(&choice, &accounts);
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
                                assert_eq!(resolve(&choice, &accounts).asks.as_ref(), Some(&asks));
                                for offered in &mut accounts[0].1 {
                                    offered.stands_for = Some("claude-opus-6".into());
                                }
                                let moved = resolve(&choice, &accounts);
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
            source: "workflow".into(),
            account_id: "codex".into(),
            model: Some("opus".into()),
            effort: None,
        };
        let mut accounts = [("codex", vec![]), ("claude", offers())]
            .map(|(id, list)| (tools.show(&view(id, Budget::NoLimit), &[]), list));
        let was = resolve(&suggested, &accounts);
        assert_eq!(was.account_id, "claude");
        accounts[0].1 = offers();
        assert!(!matches_shown(
            &resolve(&suggested, &accounts),
            (&was.account_id, was.asks.as_ref())
        ));
    }
}
