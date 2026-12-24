//! Which model a run asks for, and how hard it thinks. The owner chooses, in the tool's own words.
//! Orchard never puts another one in the place of what they chose.

use orchard_runner::{Effort, contract::Ability, is_a_model};
use orchard_store as store;

use super::{Orchard, Reply, blocking};
use crate::types::*;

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

impl Orchard {
    /// Whether this can be asked of the account, as far as anybody knows. A name that is not in the
    /// tool's list goes to the tool as it is, because the list can be older than the model. An
    /// effort does not: Codex passes any word on, and Claude Code goes on without it. This may ask
    /// the tool, so call it before any lock.
    pub(super) async fn can_ask(&self, account: &str, asks: &store::Asks) -> Reply<()> {
        if *asks == store::Asks::NOTHING {
            return Ok(());
        }
        for (name, what) in [(&asks.model, "a model"), (&asks.effort, "an effort")] {
            if let Some(name) = name.as_ref().filter(|name| !is_a_model(name)) {
                let why = format!("{name:?} cannot be the name of {what}.");
                return Err(Refusal::new(Problem::Invalid, why));
            }
        }
        if let Some(known) = self.of_plugin(account) {
            let can = self.offers_now(&known)?.1.can;
            return by_plugin(can.model, can.effort, asks).map_or(Ok(()), |why| Err(no(why)));
        }
        let (orchard, account) = (self.clone(), account.to_owned());
        let offered = blocking(move || orchard.tools.models(&account)).await?;
        misfit(&offered.models, asks).map_or(Ok(()), |why| Err(no(why)))
    }

    /// The same for work that starts while nobody looks on. A name that is not in the tool's list
    /// could be a mistake then, so it starts only with a tap. Without a list nobody knows, and the
    /// tool decides.
    pub(super) async fn has_what_is_asked(&self, account: &str, asks: &store::Asks) -> Reply<()> {
        self.can_ask(account, asks).await?;
        let Some(name) = &asks.model else {
            return Ok(());
        };
        let (orchard, id) = (self.clone(), account.to_owned());
        // Its answer was kept a moment ago.
        let offered = blocking(move || orchard.tools.models(&id)).await?;
        if offered.models.is_empty() || offered.models.iter().any(|model| model.name == *name) {
            return Ok(());
        }
        let by = self.account(account).await?.name;
        Err(no(format!(
            "{by} does not list the model {name}. You can still try it with a tap on Start."
        )))
    }

    /// The same for the tap that approves such work. One that was made before only shows what it did.
    pub(super) async fn can_ask_alone(
        &self,
        tap: store::Tap<'_>,
        account: &str,
        asks: &store::Asks,
    ) -> Reply<()> {
        if *asks == store::Asks::NOTHING || self.store.was_made(tap).await? {
            return Ok(());
        }
        self.has_what_is_asked(account, asks).await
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
    let chosen = |model: &&OfferedModel| asks.model.as_ref().is_none_or(|name| *name == model.name);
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
