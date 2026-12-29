//! Which model a run asks for, and how hard it thinks. The owner chooses, in the tool's own words.
//! Orchard never puts another one in the place of what they chose.

use orchard_runner::{Effort, contract::Ability, is_a_model};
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
    /// list could be a mistake then. Without a list nobody knows, and the tool decides.
    Later,
    /// It is such a start. Only a list from this moment counts, because a model can have gone since.
    Start,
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
        if let Some(known) = self.of_plugin(&account.id) {
            let can = self.offers_now(&known)?.1.can;
            return by_plugin(can.model, can.effort, asks).map_or(Ok(()), |why| Err(no(why)));
        }
        let unfit = unfit(account, asks, when != For::Tap);
        let (orchard, id) = (self.clone(), account.id.clone());
        let look = move || {
            let offered = match when {
                For::Tap | For::Later => orchard.tools.models(&id),
                For::Start => orchard.tools.models_for_a_start(&id, &unfit),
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
        // A plugin says what it can choose, and that costs no question. See [`Self::can_ask`].
        if *asks == store::Asks::NOTHING || self.of_plugin(&account.id).is_some() {
            return Ok(());
        }
        let unfit = unfit(account, asks, true);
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

/// Why a tool that offers these cannot be asked for this. `listed` if its list has to have the model.
fn unfit(
    account: &AccountView,
    asks: &store::Asks,
    listed: bool,
) -> impl Fn(&[OfferedModel]) -> Option<String> + use<> {
    let (by, asks) = (account.name.clone(), asks.clone());
    move |offered| {
        let missing = || {
            let name = asks.model.as_ref().filter(|_| listed)?;
            let there = offered.is_empty() || offered.iter().any(|model| is_named(model, name));
            (!there).then(|| {
                format!(
                    "{by} does not list the model {name}. You can still try it with a tap on Start."
                )
            })
        };
        misfit(offered, &asks).or_else(missing)
    }
}

/// Why the plugin cannot be asked for this.
fn by_plugin(model: Ability, effort: Ability, asks: &store::Asks) -> Option<String> {
    if asks.model.is_some() && model == Ability::No {
        return Some("The plugin of this account cannot choose a model.".into());
    }
    let word = asks.effort.as_ref()?;
    if effort == Ability::No {
        return Some("The plugin of this account cannot choose an effort.".into());
    }
    let none = Effort::named(word).is_none();
    none.then(|| format!("A plugin takes only low, medium or high as an effort, and not {word}."))
}

/// Why no model of the list has this effort. Nobody knows if the list is empty, or says nothing about
/// the model.
fn misfit(offered: &[OfferedModel], asks: &store::Asks) -> Option<String> {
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
        let asked = asks("claude-opus-5", "high");
        let unfit = unfit(&account, &asked, true);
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

    #[test]
    fn a_plugin_is_asked_only_for_what_it_can_choose() {
        use Ability::{No, Unknown, Yes};
        let both = asks("big", "high");
        for can in [Yes, Unknown] {
            assert_eq!(by_plugin(can, can, &both), None);
        }
        assert!(by_plugin(No, Yes, &both).unwrap().contains("a model"));
        assert!(by_plugin(Yes, No, &both).unwrap().contains("an effort"));
        assert_eq!(by_plugin(No, No, &store::Asks::NOTHING), None);
        // Its contract has no word for this one.
        let max = by_plugin(Yes, Yes, &asks("", "max")).unwrap();
        assert!(max.ends_with("not max."), "{max}");
    }
}
