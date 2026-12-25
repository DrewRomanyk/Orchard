//! What is different for the owner at a kind: one text, a look at what it would change, and the yes to
//! exactly that. What it means is in [`orchard_core::effective`].

use std::sync::Arc;

use orchard_core::{
    artifact::{Asker, Reach, Values, Who, shown},
    effective::{Effective, Layer, Override, Place},
};
use orchard_packs::{self as packs, NoFit, json_of, parse_override, read_override};
use orchard_store::{ArtifactView, OverrideView, RuleHere};
use serde_json::json;
use sha2::{Digest, Sha256};

use super::{
    Orchard, Reply, SPACE,
    kinds::{Known, condition, scalar},
    nothing_here,
    owner::{did, outdated, tap},
    runs::now,
    show::moment,
};
use crate::{secret, types::*};

#[derive(Clone)]
pub(super) struct Different {
    pub view: OverrideView,
    /// Or why nobody can read it any more. Then no action of the kind can happen.
    pub says: Result<Override, String>,
}

impl Different {
    pub fn of(kind: &packs::Kind, view: OverrideView) -> Self {
        let says = parse_override(kind, &view.text).map_err(|why| {
            let why = said(why).into_iter().map(|one| one.why);
            format!(
                "What is different for you cannot be read any more: {}. Change it in Settings.",
                why.collect::<Vec<_>>().join(", ")
            )
        });
        Self { view, says }
    }

    pub fn places(&self) -> impl Iterator<Item = &String> {
        self.says.iter().flat_map(|over| over.places.keys())
    }
}

fn said(all: Vec<NoFit>) -> Vec<OverrideProblem> {
    let all = all.into_iter().map(|NoFit { at, why }| OverrideProblem {
        at,
        why: why.trim_end_matches('.').into(),
    });
    all.collect()
}

pub(super) fn from_you(layer: Layer) -> Option<FromYou> {
    match layer {
        Layer::Kind => None,
        Layer::Everywhere => Some(FromYou::Everywhere),
        Layer::Place => Some(FromYou::Place),
    }
}

/// The files alone if the owner changed nothing about this action here, so older rules go on.
pub(super) fn stands_for(files: &str, action: &Effective) -> String {
    if !action.changed && !action.may_differ {
        return files.into();
    }
    let fixed = action.fixed.iter();
    let fixed: Vec<_> = fixed
        .map(|(input, value)| (&input.name, json_of(value)))
        .collect();
    let starts = action.starts.iter();
    let starts: Vec<_> = starts.map(|(name, value)| (name, json_of(value))).collect();
    let all = json!([
        files,
        [&action.name, &action.runs, &action.title, &action.says],
        fixed,
        starts,
        action.may_differ,
        action.later.as_ref().map(|later| {
            let said = [&later.happened, &later.instead, &later.failed];
            let said = said.map(|all| all.iter().map(condition).collect::<Vec<_>>());
            let ends = [&later.also, &later.flaky, &later.real];
            json!([&later.part, later.minutes, ends, said])
        }),
    ]);
    secret::hex(&Sha256::digest(all.to_string()))
}

/// A sentence for each thing that is different, everywhere first.
fn changes(known: &Known, over: &Override) -> Vec<String> {
    let kind = &known.kind;
    let mut all = Vec::new();
    let everywhere = (Place::Everywhere, String::new(), &over.defaults);
    let places = over.places.iter();
    let places = places.map(|(name, overlay)| (Place::At(name), format!("For {name}: "), overlay));
    for (place, before, overlay) in [everywhere].into_iter().chain(places) {
        // These sentences name the place themselves.
        let mut allowed = Vec::new();
        let mut say = |what: String| all.push(format!("{before}{what}"));
        for (name, value) in &overlay.settings {
            if let Some((input, _)) = kind.settings.iter().find(|(one, _)| one.name == *name) {
                let value = shown(value, &input.value_titles);
                say(format!("“{}” is “{value}”.", input.title));
            }
        }
        for (name, one) in &overlay.fields {
            let Some(field) = kind.fields.iter().find(|field| field.field.name == *name) else {
                continue;
            };
            if let Some(title) = &one.title {
                say(format!("“{}” is called “{title}”.", field.title));
            }
            let title = one.title.as_ref().unwrap_or(&field.title);
            for (value, new) in &one.value_titles {
                let was = field.value_titles.get(value).unwrap_or(value);
                say(format!("At “{title}”, “{was}” is called “{new}”."));
            }
        }
        for (name, said) in &overlay.actions {
            let own = kind.action(name);
            let Some(action) = known.action_in(place, name) else {
                // A narrower place can say something more about one that is hidden everywhere.
                if said.hide == Some(true) {
                    let title = own.map_or(name, |own| &own.title);
                    say(format!(
                        "Nobody can see or trigger “{title}”, not even you."
                    ));
                }
                continue;
            };
            let title = &action.title;
            let runs = kind
                .action(&action.runs)
                .map_or(&action.runs, |runs| &runs.title);
            let mut with: Vec<_> = (action.fixed.iter())
                .map(|(input, value)| {
                    format!(
                        "“{}” is always “{}”",
                        input.title,
                        shown(value, &input.value_titles)
                    )
                })
                .collect();
            with.extend(action.starts.iter().filter_map(|(name, value)| {
                let input = action.inputs.iter().find(|input| input.name == *name)?;
                let value = shown(value, &input.value_titles);
                Some(format!("“{}” begins with “{value}”", input.title))
            }));
            let with = match with.is_empty() {
                true => String::new(),
                false => format!(" There {}.", with.join(", and ")),
            };
            match (own, &action.stands_in_for) {
                _ if said.says_only_who() => {}
                (_, Some(_)) => {
                    let instead = own.map_or(name, |own| &own.title);
                    let more = action.unprotected.as_deref().unwrap_or_default();
                    say(format!(
                        "“{title}” takes the place of “{instead}”, and nobody can reach that one. It \
                         does “{runs}”.{with} {more}"
                    ));
                }
                (None, None) => say(format!("“{title}” is new. It does “{runs}”.{with}")),
                (Some(own), None) => {
                    if said.does.is_some() {
                        say(format!("“{}” is the one of the kind.", own.title));
                    }
                    if own.title != *title {
                        say(format!("“{}” is called “{title}”.", own.title));
                    } else if said.hide == Some(false) {
                        say(format!("“{title}” is there."));
                    }
                    if !with.is_empty() {
                        say(format!("“{title}” is filled in.{with}"));
                    }
                }
            }
            if let Some(later) = action
                .later
                .as_ref()
                .filter(|_| action.from.contains_key("later"))
            {
                let tells = match &later.part {
                    Some(part) => format!("“{part}” tells how it went"),
                    None => "What Orchard reads there tells how it went".into(),
                };
                say(format!(
                    "“{title}” only asks for it. {tells}, and after {} minutes there is no answer.",
                    later.minutes
                ));
            }
            if said.says.is_some() {
                say(format!("“{title}” says: {}", action.says));
            }
            if said.who.is_some()
                && let Some(choice) = &action.who
            {
                allowed.push(action.rule(choice, reach(place), &known.fields_in(place)));
            }
        }
        all.append(&mut allowed);
    }
    all
}

fn reach(place: Place<'_>) -> Reach<'_> {
    match place {
        Place::At(place) => Reach::Place(place),
        Place::Everywhere | Place::Unknown => Reach::Everywhere,
    }
}

impl Known {
    /// Whether something would happen without a tap at a task of this artifact now.
    async fn at_once(&self, orchard: &Orchard, there: &ArtifactView) -> Reply<Vec<RuleHere>> {
        let none = Values::new();
        let of_kind = self.of_kind(there);
        let here = orchard.store.rules_here(SPACE, &there.id, &of_kind, now());
        let mut here = here.await?;
        here.retain(|one| {
            let act = of_kind.acts.get(&one.rule.action);
            let later = act.and_then(|act| act.later.as_ref());
            let part = later.and_then(|one| one.later.part.as_deref());
            let choice = &one.rule.choice;
            (choice.allows(Asker::Orchard, &none, &one.fields, one.standing, part)).is_ok()
        });
        Ok(here)
    }

    pub(super) fn shown_settings(&self) -> Vec<KindSetting> {
        let said = self
            .different
            .as_ref()
            .and_then(|one| one.says.as_ref().ok());
        let mut values = self.settings_in(Place::Everywhere);
        let all = self.kind.settings.iter().filter_map(|(input, _)| {
            let from_you =
                said.is_some_and(|over| over.defaults.settings.contains_key(&input.name));
            Some(KindSetting {
                name: input.name.clone(),
                title: input.title.clone(),
                value: scalar(&values.remove(&input.name)?),
                from: from_you.then_some(FromYou::Everywhere),
            })
        });
        all.collect()
    }

    pub(super) fn shown_different(&self, there: &[ArtifactView]) -> Option<KindOverride> {
        let Different { view, says } = self.different.as_ref()?;
        let is_used = |place: &&String| {
            let mut there = there.iter().filter(|one| one.kind == view.kind);
            there.any(|one| {
                let its = one.place.place.as_ref();
                its.is_some_and(|its| its.to_lowercase() == place.to_lowercase())
            })
        };
        let unused = says.iter().flat_map(|over| over.places.keys());
        Some(KindOverride {
            number: view.number,
            text: view.text.clone(),
            changes: says
                .as_ref()
                .map_or_else(|_| vec![], |over| changes(self, over)),
            rests: match read_override(&self.kind, &view.text) {
                Ok(_) => vec![],
                Err(why) => said(why),
            },
            unused_places: unused.filter(|place| !is_used(place)).cloned().collect(),
            by: view.by.clone(),
            at: moment(view.at),
        })
    }
}

impl Orchard {
    /// The kind as it would be with this text.
    fn with_text(known: &Known, text: &str) -> Result<Known, Vec<OverrideProblem>> {
        read_override(&known.kind, text).map_err(said)?;
        let now = known.different.as_ref().map_or(0, |one| one.view.number);
        let view = OverrideView {
            kind: known.kind.name.clone(),
            number: now,
            text: text.into(),
            files: known.digest.clone(),
            by: String::new(),
            at: 0,
        };
        Ok(known.clone().with(Some(view)))
    }

    pub(super) async fn would_change(&self, kind: &str, text: &str) -> Reply<OverrideLook> {
        let all = self.all_kinds().await?;
        let known = all.named(kind).ok_or_else(|| nothing_here("kind"))?;
        let mut look = OverrideLook {
            problems: vec![],
            changes: vec![],
            at_once: vec![],
        };
        let would = match Self::with_text(known, text) {
            Ok(would) => would,
            Err(problems) => {
                look.problems = problems;
                return Ok(look);
            }
        };
        if let Some(Ok(over)) = would.different.as_ref().map(|one| &one.says) {
            look.changes = changes(&would, over);
        }
        if !would.may_run() {
            return Ok(look);
        }
        let mut tasks = Vec::new();
        for there in self.store.artifacts(SPACE).await? {
            if there.kind == kind && !there.links.is_empty() {
                let at_once = would.at_once(self, &there).await?;
                tasks.extend(at_once.into_iter().map(|one| one.task));
            }
        }
        if !tasks.is_empty() {
            let lines = self.store.task_lines(SPACE, None).await?.into_iter();
            let lines = lines.filter(|line| tasks.contains(&line.id));
            let lines = lines.map(|line| TaskAtOnce {
                task_id: line.id,
                title: line.title,
            });
            look.at_once = lines.collect();
        }
        Ok(look)
    }

    pub(super) async fn change_kind(
        &self,
        owner: &str,
        kind: &str,
        new: SetOverride,
    ) -> Reply<Kinds> {
        let _turn = self.owner_turn.lock().await;
        let all = self.all_kinds().await?;
        let known = all.named(kind).ok_or_else(|| nothing_here("kind"))?;
        let tap = tap(owner, &new.request_id);
        if !self.store.was_made(tap).await? {
            if known.digest != new.files {
                return Err(outdated("The files of this kind have changed since."));
            }
            if let Err(problems) = Self::with_text(known, &new.text) {
                let all = problems
                    .into_iter()
                    .map(|one| format!("{}: {}.", one.at, one.why));
                let why = all.collect::<Vec<_>>().join(" ");
                return Err(Refusal::new(Problem::Invalid, why));
            }
        }
        let (text, files) = (Some(&*new.text), &new.files);
        let set = (self.store).set_override(tap, kind, text, files, new.after, now());
        did(set.await?)?;
        self.kind_is_different(kind);
        self.show_kinds().await
    }

    pub(super) async fn change_nothing(
        &self,
        owner: &str,
        kind: &str,
        remove: RemoveOverride,
    ) -> Reply<Kinds> {
        let _turn = self.owner_turn.lock().await;
        let tap = tap(owner, &remove.request_id);
        let set = (self.store).set_override(tap, kind, None, "", remove.after, now());
        did(set.await?)?;
        self.kind_is_different(kind);
        self.show_kinds().await
    }

    /// Its program may need other settings now, and what may happen by itself can be there already.
    fn kind_is_different(&self, kind: &str) {
        self.changed();
        self.look_for_rules(kind.into(), None);
    }

    pub(super) async fn is_there(
        &self,
        owner: &str,
        artifact: &str,
        confirm: ConfirmPlace,
    ) -> Reply<Artifact> {
        let tap = tap(owner, &confirm.request_id);
        did((self.store.confirm_place(tap, artifact, &confirm.place)).await?)?;
        self.changed();
        let all = self.all_kinds().await?;
        // What counts there may be another value that its program needs. If nobody can look now, the
        // artifact itself says why.
        if let Err(refusal) = self.look_now(&all, artifact).await {
            eprintln!("Nobody looked at a new place: {}", refusal.message);
        }
        self.rules_soon(artifact);
        self.show_artifact(&all, artifact).await
    }

    /// What somebody but the owner may trigger, everywhere or at a place, as an override says it.
    pub(super) fn everywhere(known: &Arc<Known>) -> Vec<RuleEverywhere> {
        let places = known.different.iter().flat_map(Different::places);
        let places = [Place::Everywhere]
            .into_iter()
            .chain(places.map(|place| Place::At(place)));
        let mut all = Vec::new();
        for place in places {
            let own = match place {
                Place::At(_) => Layer::Place,
                _ => Layer::Everywhere,
            };
            for action in known.actions_in(place) {
                let choice = action.who.as_ref().filter(|choice| {
                    choice.who != Who::Owner && action.from.get("who") == Some(&own)
                });
                let Some(choice) = choice else { continue };
                all.push(RuleEverywhere {
                    kind_id: known.kind.name.clone(),
                    who: super::who_may::who(choice.who),
                    says: action.rule(choice, reach(place), &known.fields_in(place)),
                    action: action.name,
                    title: action.title,
                    place: match place {
                        Place::At(place) => Some(place.into()),
                        _ => None,
                    },
                });
            }
        }
        all
    }
}
