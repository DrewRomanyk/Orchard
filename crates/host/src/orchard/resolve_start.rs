//! A prediction and a launch use the same facts. Once a choice is approved, the
//! task and project defaults are deliberately outside the lookup.
use super::{Orchard, Reply, asks, beforehand::spending, blocking, show};
use crate::types::{
    Account, AccountKind, Agent, Asks, Billed, Budget, OfferedModel, Problem, Refusal,
};
use orchard_core::beforehand::{Decision, Model, Moment, Payer, decide};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum When {
    Propose,
    Confirm,
    Tap,
    Approved(Moment),
    Resume(Moment),
    Legacy(Moment),
}

#[derive(Default)]
pub(super) struct Step<'a> {
    pub name: &'a str,
    pub own: Option<&'a Agent>,
    pub task: Option<&'a Agent>,
    pub project: Option<&'a Agent>,
    pub workflow: Option<&'a str>,
    /// A stored yes, including an explicit choice of an account that names nobody.
    pub payer: Option<Option<&'a str>>,
    pub same: bool,
    pub paused: bool,
    pub limited: bool,
}

#[derive(Debug, PartialEq, Eq)]
pub(super) struct Resolved {
    pub agent: Agent,
    pub person: Option<String>,
    pub tool: AccountKind,
    pub pays: Billed,
    pub same: bool,
    pub source: &'static str,
    pub may_spend: bool,
    /// A paused project and an unfunded step may be approved, but cannot run yet.
    pub wait: Option<String>,
}

#[derive(Debug, PartialEq, Eq)]
pub(super) struct Wait {
    pub why: String,
    pub model: Option<Model>,
    pub attempted: Option<Box<(Agent, bool)>>,
}

pub(super) fn available(account: &Account) -> Payer {
    if account.kept.is_some() || account.asking == Some(true) {
        Payer::Uncertain
    } else if account.plugin.is_some() || (!account.available && account.limit.is_none()) {
        Payer::SignedOut
    } else if account.signed_in.is_none() && account.runs_as.is_none() {
        Payer::Uncertain
    } else {
        Payer::Same
    }
}

fn offered<'a>(list: &'a [OfferedModel], name: &str) -> Option<&'a OfferedModel> {
    list.iter()
        .find(|m| m.name == name)
        .or_else(|| list.iter().find(|m| m.stands_for.as_deref() == Some(name)))
}

pub(super) fn model_state(account: &Account, list: &[OfferedModel], name: &str) -> Model {
    let named = matches!(account.kind, AccountKind::Codex | AccountKind::Claude);
    let state = asks::evidence(list, name, named);
    if state == Model::Known
        && account.kind == AccountKind::Claude
        && account.billed != Billed::ByUse
        && !list.iter().any(|m| m.stands_for.as_deref() == Some(name))
        && !(name.starts_with("claude-")
            && name.bytes().any(|b| b.is_ascii_digit())
            && !name.contains("latest"))
    {
        return Model::Alias;
    }
    state
}

pub(super) fn resolve_start(
    step: Step<'_>,
    at: When,
    accounts: &[(Account, Vec<OfferedModel>)],
) -> Result<Resolved, Wait> {
    let name = step.name;
    let stop = |message: &str| Wait {
        why: if name.is_empty() {
            message.into()
        } else {
            format!("{name}. {message}")
        },
        model: None,
        attempted: None,
    };
    let choose = || stop("Choose an account.");
    let proposal = at == When::Propose;
    let (source, choice) = if let Some(agent) = step.own {
        ("step", Some(agent))
    } else if !proposal {
        return Err(choose());
    } else if let Some(task) = step.task {
        ("task", Some(task))
    } else {
        ("project", step.project)
    };
    let usual = choice.and_then(|a| {
        accounts
            .iter()
            .find(|(account, _)| a.account_id == account.id)
    });
    let suggestion = step.workflow.filter(|_| proposal && step.own.is_none());
    let (account, list) = if let Some(model) = suggestion {
        let mut candidates = accounts.iter().filter(|(account, list)| {
            available(account) == Payer::Same && offered(list, model).is_some()
        });
        if let Some(pair) = candidates
            .clone()
            .find(|(a, _)| usual.is_some_and(|(b, _)| a.id == b.id))
        {
            pair
        } else {
            let only = candidates.next().ok_or_else(choose)?;
            if candidates.next().is_some()
                || only.0.signed_in.is_none()
                || accounts.iter().any(|(a, _)| a.asking == Some(true))
            {
                return Err(choose());
            }
            only
        }
    } else {
        usual.ok_or_else(choose)?
    };
    let moment = match at {
        When::Approved(m) | When::Resume(m) | When::Legacy(m) => m,
        When::Propose | When::Confirm => Moment::Approve,
        When::Tap => Moment::Start,
    };
    let mut payer = available(account);
    if payer == Payer::Same
        && let Some(expected) = step.payer
        && expected != account.signed_in.as_deref()
    {
        payer = if account.signed_in.is_none() {
            Payer::Uncertain
        } else {
            Payer::Changed
        };
    }
    let mut asked = if let Some(model) = suggestion {
        Asks {
            model: Some(model.to_owned()),
            effort: None,
        }
    } else {
        choice.and_then(|a| a.asks.clone()).unwrap_or(Asks {
            model: None,
            effort: None,
        })
    };
    if step.same && asked.model.is_none() {
        return Err(Wait {
            why: format!("Choose a model for {name}."),
            model: Some(Model::Unreadable),
            attempted: None,
        });
    }
    if proposal && !step.same {
        let found = match &asked.model {
            Some(model) => offered(list, model),
            None => list.iter().find(|one| one.is_default == Some(true)),
        };
        if let Some(m) = found {
            asked.model = Some(m.stands_for.as_ref().unwrap_or(&m.name).clone());
        }
    }
    let model = asked
        .model
        .as_deref()
        .map_or(Model::Known, |m| model_state(account, list, m));
    let model = match (at, model) {
        (When::Tap, _) => Model::Known,
        (When::Legacy(_), Model::Alias | Model::Unreadable) => Model::Legacy,
        _ => model,
    };
    let budget = spending(&account.name, show::spending(account.budget));
    let may_spend = budget.is_ok();
    let agent = Agent {
        account_id: account.id.clone(),
        asks: (asked.model.is_some() || asked.effort.is_some()).then(|| asked.clone()),
    };
    let attempted = || proposal.then(|| Box::new((agent.clone(), may_spend)));
    let decision = decide(moment, payer, model);
    let target = if matches!(decision, Decision::Refuse(_)) {
        asked.model.as_deref().unwrap_or(name)
    } else {
        name
    };
    if let Some(why) = decision.reason(moment, &account.name, target) {
        return Err(Wait {
            model: match decision {
                Decision::Refuse(m) => Some(m),
                _ => None,
            },
            attempted: attempted(),
            ..stop(&why)
        });
    }
    if let Some(why) = asks::misfit(list, &asks::asked(Some(&asked))) {
        return Err(Wait {
            attempted: attempted(),
            ..stop(&why)
        });
    }
    let wait = if step.paused && !matches!(at, When::Resume(_)) {
        Some(stop("Resume the project.").why)
    } else if step.limited && at != When::Tap {
        Some(stop(&format!("{} has reached its limit for now.", account.name)).why)
    } else if at == When::Tap || (moment == Moment::Answer && account.budget == Budget::NotSet) {
        None
    } else {
        budget.err().map(|why| stop(&why.message).why)
    };
    Ok(Resolved {
        agent,
        tool: account.kind,
        person: account.signed_in.clone(),
        pays: account.billed,
        same: step.same,
        source: if suggestion.is_some() {
            "workflow"
        } else {
            source
        },
        may_spend,
        wait,
    })
}

/// The step as approved. Neither a project edit nor another choice for the task
/// may supply anything here.
pub(super) struct Bound<'a> {
    pub phase: &'a str,
    pub account: &'a orchard_store::AccountView,
    pub asks: &'a orchard_store::Asks,
    pub person: Option<&'a str>,
    pub limited: bool,
    pub same: bool,
}

impl Orchard {
    /// Call outside the owner's turn. The tool may need a fresh look even for a prediction.
    pub(super) async fn resolve_bound(&self, bound: Bound<'_>, at: When) -> Reply<Resolved> {
        let (view, position) = self.phase_in_task(bound.phase).await?;
        let name = &view.summary.phases[position].name;
        let id = &bound.account.id;
        let agent = Agent {
            account_id: id.clone(),
            asks: asks::shown(bound.asks),
        };
        let current = self.tools.show(bound.account, &[]);
        let list = if *bound.asks == orchard_store::Asks::NOTHING {
            vec![]
        } else {
            let orchard = self.clone();
            let account = current.clone();
            let asks = bound.asks.clone();
            blocking(move || {
                orchard
                    .tools
                    .models_for_a_start(&account.id, |models| {
                        asks::unlisted(&account, models, &asks)
                    })
                    .models
            })
            .await?
        };
        let held = Step {
            name,
            own: Some(&agent),
            payer: Some(bound.person),
            limited: bound.limited,
            same: bound.same,
            ..Step::default()
        };
        let decision = resolve_start(held, at, &[(current, list)]).map_err(|wait| {
            Refusal::new(
                if matches!(wait.model, Some(Model::Missing | Model::Alias)) {
                    Problem::Blocked
                } else {
                    Problem::Busy
                },
                wait.why,
            )
        })?;
        if let Some(why) = &decision.wait {
            return Err(Refusal::new(Problem::Busy, why.clone()));
        }
        Ok(decision)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::orchard::accounts::Tools;
    use orchard_core::{AccountKind as Kind, Budget as Spending};
    use orchard_store::AccountView;
    use std::path::Path;

    fn claude() -> (Account, Vec<OfferedModel>) {
        let dir = tempfile::tempdir().unwrap();
        let tools = Tools::of_demo(Path::new("/orchard"), dir.path());
        let mut account = tools.show(
            &AccountView {
                id: "reviewer".into(),
                name: "Claude Code".into(),
                kind: Kind::Claude,
                budget: Spending::NoLimit,
                balanced: false,
                by_use: None,
                plugin: None,
                limit: None,
                at_limit: None,
                keeps: None,
            },
            &[],
        );
        account.available = true;
        account.asking = None;
        account.signed_in = Some("first".into());
        account.runs_as = None;
        account.billed = Billed::Plan;
        (
            account,
            vec![OfferedModel {
                name: "opus".into(),
                title: None,
                stands_for: Some("claude-opus-5".into()),
                efforts: None,
                is_default: Some(true),
            }],
        )
    }

    #[test]
    fn a_prediction_and_a_start_use_the_same_evidence() {
        let original = claude();
        let chosen = Agent {
            account_id: original.0.id.clone(),
            asks: Some(Asks {
                model: Some("opus".into()),
                effort: Some("high".into()),
            }),
        };
        let view = std::slice::from_ref(&original);
        let default = Agent {
            account_id: "removed".into(),
            asks: None,
        };
        let allowed = resolve_start(
            Step {
                name: "Review",
                own: Some(&chosen),
                task: Some(&default),
                ..Step::default()
            },
            When::Propose,
            view,
        )
        .unwrap();
        assert_eq!(
            allowed.agent.asks.as_ref().unwrap().model.as_deref(),
            Some("claude-opus-5")
        );
        assert_eq!(
            allowed.agent.asks.as_ref().unwrap().effort.as_deref(),
            Some("high")
        );
        let unresolved = Agent {
            asks: None,
            ..chosen.clone()
        };
        for moment in [Moment::Start, Moment::Retry, Moment::Answer] {
            for case in [
                "ready",
                "removed",
                "out",
                "changed",
                "uncertain",
                "missing",
                "unreadable",
                "empty",
                "moved",
                "limit",
                "paused",
                "same",
            ] {
                let mut all = vec![original.clone()];
                match case {
                    "removed" => all.clear(),
                    "out" => all[0].0.available = false,
                    "changed" => all[0].0.signed_in = Some("second".into()),
                    "uncertain" => all[0].0.asking = Some(true),
                    "missing" => all[0].1[0].name = "other".into(),
                    "unreadable" | "empty" => all[0].1.clear(),
                    "moved" => all[0].1[0].stands_for = Some("claude-opus-6".into()),
                    _ => {}
                }
                if case == "missing" {
                    all[0].1[0].stands_for = None;
                }
                let run = |at, paused| {
                    resolve_start(
                        Step {
                            name: "Review",
                            own: Some(if case == "same" {
                                &unresolved
                            } else {
                                &allowed.agent
                            }),
                            task: Some(&default),
                            project: Some(&default),
                            payer: Some(allowed.person.as_deref()),
                            same: case == "same",
                            paused,
                            limited: case == "limit",
                            ..Step::default()
                        },
                        at,
                        &all,
                    )
                };
                let preview = run(When::Resume(moment), true);
                let launch = run(When::Approved(moment), false);
                assert_eq!(preview, launch, "{moment:?} {case}");
                let reason = match &launch {
                    Ok(choice) => choice.wait.as_deref(),
                    Err(why) => Some(why.why.as_str()),
                };
                assert_eq!(
                    reason.is_none(),
                    matches!(case, "ready" | "paused"),
                    "{case}: {launch:?}"
                );
                if let Some(reason) = reason {
                    assert!(reason.contains("Review"), "{reason}");
                }
                if case == "paused" {
                    assert!(run(When::Approved(moment), true).unwrap().wait.is_some());
                }
            }
        }
        let mut moving = original;
        moving.1[0].stands_for = None;
        let one = &[moving];
        let chosen = Step {
            name: "Review",
            own: Some(&chosen),
            ..Step::default()
        };
        assert_eq!(
            resolve_start(chosen, When::Propose, one).unwrap_err().model,
            Some(Model::Alias)
        );
        let choice = Step {
            name: "Review",
            own: Some(&unresolved),
            same: true,
            ..Step::default()
        };
        assert_eq!(
            resolve_start(choice, When::Propose, one).unwrap_err().why,
            "Choose a model for Review."
        );
    }
}
