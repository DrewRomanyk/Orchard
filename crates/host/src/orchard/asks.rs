//! Which model a run asks for, and how hard it thinks. The owner chooses, in the tool's own words.
//! Orchard never puts another one in the place of what they chose.

use orchard_core::beforehand::{Model, Moment, Payer, decide};
use orchard_runner::is_a_model;
use orchard_store::{self as store, AccountView};

use super::{Orchard, Reply, blocking};
use crate::types::*;

pub(super) fn agent(one: Agent) -> store::Agent {
    store::Agent {
        account: one.account_id,
        asks: asked(one.asks.as_ref()),
    }
}

/// As the store keeps it.
pub(super) fn asked(asks: Option<&Asks>) -> store::Asks {
    asks.map_or(store::Asks::NOTHING, |asks| store::Asks {
        model: asks.model.clone(),
        effort: asks.effort.clone(),
    })
}

pub(super) fn shown(asks: &store::Asks) -> Option<Asks> {
    (*asks != store::Asks::NOTHING).then(|| Asks {
        model: asks.model.clone(),
        effort: asks.effort.clone(),
    })
}

fn no(why: impl Into<String>) -> Refusal {
    Refusal::new(Problem::Blocked, why)
}

/// When somebody finds out that a tool does not take what it is asked for.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum For {
    /// Right away, because the owner taps on a start. A name that is not in the tool's list goes to
    /// the tool as it is, because the list can be older than the model.
    Tap,
    /// Later, while nobody looks on: the owner approves such a start now. A name that is not in the
    /// list could be a mistake then. A tool that resolves aliases must name the full target.
    Later,
    /// It is such a start. Only a list from this moment counts, because a model can have gone since.
    Start,
    Approved(Moment),
}

impl Orchard {
    /// Whether this can be asked of the account, as far as anybody knows. An effort that is not in
    /// the tool's list starts nothing: Codex passes any word on, and Claude Code goes on without it.
    /// This may ask the tool, so call it before any lock.
    pub(super) async fn can_ask(
        &self,
        account: &AccountView,
        asks: &store::Asks,
        when: For,
    ) -> Reply<()> {
        if *asks == store::Asks::NOTHING {
            return Ok(());
        }
        for (name, what) in [(&asks.model, "a model"), (&asks.effort, "an effort")] {
            if let Some(name) = name.as_ref().filter(|name| !is_a_model(name)) {
                let why = format!("{name:?} cannot be the name of {what}.");
                return Err(Refusal::new(Problem::Invalid, why));
            }
        }
        let unfit = unfit(account, asks, when);
        let (orchard, id) = (self.clone(), account.id.clone());
        let look = move || {
            let offered = match when {
                For::Tap | For::Later => orchard.tools.models(&id),
                For::Start | For::Approved(_) => orchard.tools.models_for_a_start(&id, &unfit),
            };
            unfit(&offered.models)
        };
        blocking(look).await?.map_or(Ok(()), |why| Err(no(why)))
    }

    /// The same for a start that nobody taps, from what the tool said last. Look at this first, or a
    /// start that waits for its model asks the tool again and again.
    pub(super) async fn is_known_to_have(
        &self,
        account: &AccountView,
        asks: &store::Asks,
    ) -> Reply<()> {
        if *asks == store::Asks::NOTHING {
            return Ok(());
        }
        let unfit = unfit(account, asks, For::Start);
        let (orchard, id) = (self.clone(), account.id.clone());
        let why = blocking(move || orchard.tools.known_misfit(&id, unfit)).await?;
        why.map_or(Ok(()), |why| Err(no(why)))
    }

    /// Before the tap that approves work which starts by itself. One that was made before only shows
    /// what it did.
    pub(super) async fn can_ask_later(
        &self,
        tap: store::Tap<'_>,
        account: &str,
        asks: &store::Asks,
    ) -> Reply<()> {
        if *asks == store::Asks::NOTHING || self.store.was_made(tap).await? {
            return Ok(());
        }
        self.can_ask(&self.account(account).await?, asks, For::Later)
            .await
    }
}

/// Whether this is the model that the owner chose. The page sends the full name, because a short one
/// such as "opus" can stand for another model by the time that something starts.
fn is_named(model: &OfferedModel, name: &str) -> bool {
    model.name == name || model.stands_for.as_deref() == Some(name)
}

pub(super) fn evidence(list: &[OfferedModel], name: &str, can_name: bool) -> Model {
    if list.is_empty() {
        return if can_name {
            Model::Unreadable
        } else {
            Model::Known
        };
    }
    if list.iter().any(|one| {
        one.name == name
            && one
                .stands_for
                .as_deref()
                .is_some_and(|target| target != name)
    }) {
        Model::Alias
    } else if list.iter().any(|one| is_named(one, name)) {
        Model::Known
    } else {
        Model::Missing
    }
}

/// Why a tool that offers these cannot be asked for this. `listed` if its list has to have the model.
fn unfit(
    account: &AccountView,
    asks: &store::Asks,
    when: For,
) -> impl Fn(&[OfferedModel]) -> Option<String> + use<> {
    let listed = when != For::Tap;
    let (by, asks) = (account.name.clone(), asks.clone());
    let can_name = matches!(
        account.kind,
        orchard_core::AccountKind::Claude | orchard_core::AccountKind::Codex
    );
    move |offered| {
        let missing = || {
            let name = asks.model.as_ref().filter(|_| listed)?;
            let at = match when {
                For::Later => Moment::Approve,
                For::Approved(at) => at,
                For::Start => Moment::Start,
                For::Tap => return None,
            };
            let model = evidence(offered, name, can_name);
            let model = match (when, model) {
                (For::Start, Model::Alias | Model::Unreadable) => Model::Legacy,
                _ => model,
            };
            decide(at, Payer::Same, model).reason(at, &by, name)
        };
        misfit(offered, &asks).or_else(missing)
    }
}

/// Why no model of the list has this effort. Nobody knows if the list is empty, or says nothing about
/// the model.
pub(super) fn misfit(offered: &[OfferedModel], asks: &store::Asks) -> Option<String> {
    let word = asks.effort.as_ref()?;
    let chosen =
        |model: &&OfferedModel| (asks.model.as_ref()).is_none_or(|name| is_named(model, name));
    // Without a model it can be any of them.
    let chosen: Vec<_> = offered.iter().filter(chosen).collect();
    let fits =
        |model: &&OfferedModel| (model.efforts.as_ref()).is_none_or(|all| all.contains(word));
    if chosen.is_empty() || chosen.iter().any(fits) {
        return None;
    }
    Some(match &asks.model {
        None => format!("No model of this tool has the effort {word}."),
        Some(name) => match chosen[0].efforts.as_deref().unwrap_or_default() {
            [] => format!("{name} has no choice of effort."),
            all => format!(
                "{name} does not have the effort {word}. It has {}.",
                all.join(", ")
            ),
        },
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn asks(model: &str, effort: &str) -> store::Asks {
        let word = |word: &str| (!word.is_empty()).then(|| word.to_owned());
        store::Asks {
            model: word(model),
            effort: word(effort),
        }
    }

    #[test]
    fn an_effort_has_to_be_one_of_the_models_own() {
        let model = |name: &str, efforts: Option<&[&str]>| OfferedModel {
            name: name.into(),
            title: None,
            stands_for: None,
            is_default: None,
            efforts: efforts.map(|all| all.iter().map(|word| (*word).to_owned()).collect()),
        };
        let offered = [
            model("big", Some(&["low", "max"])),
            model("small", Some(&[])),
        ];
        for fine in [
            ("", ""),
            ("big", ""),
            ("big", "max"),
            ("", "low"),
            ("small", ""),
            // Newer than the list. The tool may know it.
            ("newest", "ultra"),
        ] {
            assert_eq!(misfit(&offered, &asks(fine.0, fine.1)), None, "{fine:?}");
        }
        let why = |model, effort| misfit(&offered, &asks(model, effort)).unwrap();
        let other = "big does not have the effort high. It has low, max.";
        assert_eq!(why("big", "high"), other);
        assert_eq!(why("small", "low"), "small has no choice of effort.");
        assert_eq!(
            why("", "high"),
            "No model of this tool has the effort high."
        );
        assert_eq!(misfit(&[], &asks("big", "high")), None);
        let gateway = [model("named", None)];
        assert_eq!(misfit(&gateway, &asks("named", "high")), None);
    }

    #[test]
    fn a_full_name_counts_only_as_long_as_the_tool_has_that_model() {
        let account = AccountView {
            id: "claude".into(),
            name: "Claude Code".into(),
            kind: orchard_core::AccountKind::Claude,
            budget: orchard_core::Budget::NoLimit,
            balanced: false,
            by_use: None,
            plugin: None,
            limit: None,
            at_limit: None,
            keeps: None,
        };
        let offers = |full: &str| {
            [OfferedModel {
                name: "opus".into(),
                title: None,
                stands_for: Some(full.into()),
                efforts: Some(vec!["high".into()]),
                is_default: Some(true),
            }]
        };
        let alias = asks("opus", "high");
        assert!(unfit(&account, &alias, For::Later)(&offers("claude-opus-5")).is_some());
        assert!(unfit(&account, &alias, For::Later)(&[]).is_some());
        assert!(unfit(&account, &asks("latest-opus", "high"), For::Later)(&[]).is_some());
        assert_eq!(
            unfit(&account, &alias, For::Tap)(&offers("claude-opus-5")),
            None
        );
        let asked = asks("claude-opus-5", "high");
        for list in [offers("claude-opus-5").to_vec(), vec![]] {
            assert_eq!(
                unfit(&account, &alias, For::Start)(&list),
                None,
                "older approvals keep the name they stored"
            );
            for at in [Moment::Start, Moment::Retry, Moment::Answer] {
                assert!(unfit(&account, &alias, For::Approved(at))(&list).is_some());
            }
        }
        let unfit = unfit(&account, &asked, For::Start);
        assert_eq!(unfit(&offers("claude-opus-5")), None);
        // The short name stands for a newer one by now. Nothing takes its place.
        let why = unfit(&offers("claude-opus-6")).unwrap();
        assert!(
            why.contains("does not list the model claude-opus-5"),
            "{why}"
        );
        let wrong = misfit(&offers("claude-opus-5"), &asks("claude-opus-5", "max"));
        assert!(wrong.unwrap().contains("the effort max"));
    }
}
