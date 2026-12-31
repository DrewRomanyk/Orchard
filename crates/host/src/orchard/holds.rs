//! A hold on one merge, for the page of an artifact and for the owner's taps. The store asks for it before
//! anything merges, so nothing here decides whether something may happen. See decision 023.

use orchard_core::{
    artifact::Values,
    merging::{HeldThere, held_there},
};
use orchard_store::{self as store, ArtifactView, HeldElsewhere, HoldView};

use super::{
    Orchard, Reply, SPACE,
    kinds::{AllKinds, Known, scalar},
    owner::{did, tap},
    show::moment,
};
use crate::types::*;

const TAKE_AWAY: &str = "Take the hold away first if you want it merged.";

/// The fields that its program could read just now.
fn read(there: &ArtifactView) -> Values {
    match there.gone || there.why.is_some() {
        true => Values::new(),
        false => there.fields.clone(),
    }
}

fn latest(known: &Known, there: &ArtifactView, now: &Values) -> HeldThere {
    if there.held_at_source {
        HeldThere::Yes
    } else {
        held_there(known.kind.merge.as_ref(), now)
    }
}

/// Why nothing merges it now, also not by a tap.
fn stops(
    (own, other): (Option<&HoldView>, Option<&Elsewhere>),
    known: &Known,
    there: &ArtifactView,
) -> Option<String> {
    if let Some(own) = own {
        let at = moment(own.at);
        return Some(match &own.on {
            None => format!(
                "{} put this on hold in Orchard, at {at}. {TAKE_AWAY}",
                own.by
            ),
            Some((_, None)) => format!(
                "{} put this change on hold in Orchard, at {at}, in a project that is deleted now. {TAKE_AWAY}",
                own.by
            ),
            Some((_, Some(title))) => format!(
                "{} put “{title}” on hold in Orchard, at {at}, and that is the same change. {TAKE_AWAY}",
                own.by
            ),
        });
    }
    let now = read(there);
    match latest(known, there, &now) {
        HeldThere::NoSuch | HeldThere::No => other.map(|other| match other.view.held {
            true => format!(
                "It is on hold: {}. {TAKE_AWAY} If nobody needs that other one any more, unlink it.",
                said_by(other)
            ),
            false => format!(
                "Nobody can tell now whether somebody holds this merge, so it waits. “{}” is the same change \
                 in Orchard, and what it says about a hold is not known. Look at that one again, or \
                 unlink it if nobody needs it any more.",
                other.view.title
            ),
        }),
        HeldThere::Yes => Some(match holder(known, &now) {
            Some(by) => format!("It is on hold: {by}. {TAKE_AWAY}"),
            None => format!("Somebody put it on hold where it is. {TAKE_AWAY}"),
        }),
        HeldThere::Unknown => Some(
            "Nobody can tell now whether somebody holds this merge, so it waits. Look at it again."
                .into(),
        ),
    }
}

/// Something else that knows the same change, with what holds it as that one says it.
struct Elsewhere {
    view: HeldElsewhere,
    by: Option<String>,
}

fn said_by(other: &Elsewhere) -> String {
    let title = &other.view.title;
    match &other.by {
        Some(by) => format!("{by}, as “{title}” says, which is the same change in Orchard"),
        None => format!("“{title}” is the same change in Orchard, and says that somebody holds it"),
    }
}

/// What holds it at its source, in words of others.
fn holder(known: &Known, now: &Values) -> Option<String> {
    let by = now.get(&known.kind.merge.as_ref()?.held_by)?;
    match scalar(by) {
        Scalar::Text(by) => Some(by).filter(|by| !by.trim().is_empty()),
        _ => None,
    }
}

impl Orchard {
    /// The same for a tap that merges, right after somebody looked.
    pub(super) async fn on_hold(
        &self,
        known: &Known,
        there: &ArtifactView,
    ) -> Reply<Option<String>> {
        let own = self.store.hold(SPACE, &there.id).await?;
        let other = self.held_elsewhere(&there.id).await?;
        Ok(stops((own.as_ref(), other.as_ref()), known, there))
    }

    async fn held_elsewhere(&self, artifact: &str) -> Reply<Option<Elsewhere>> {
        let Some(view) = self.store.held_elsewhere(SPACE, artifact).await? else {
            return Ok(None);
        };
        let there = self.store.artifact(SPACE, &view.id).await?;
        let all = self.all_kinds().await?;
        // Its last word counts also while nobody can read it, and so does who that was.
        let by = there.filter(|_| view.held).and_then(|there| {
            let known = all.named(&there.artifact.kind)?;
            holder(known, &there.artifact.fields)
        });
        Ok(Some(Elsewhere { view, by }))
    }

    /// Absent if nothing here can merge it, or if it is merged. And why its merges cannot be tapped now.
    pub(super) async fn merge_hold(
        &self,
        kinds: &AllKinds,
        there: &ArtifactView,
    ) -> Reply<(Option<MergeHold>, Option<String>)> {
        let own = self.store.hold(SPACE, &there.id).await?;
        let shown = own.as_ref().map(|own| OwnHold {
            number: own.number,
            by: own.by.clone(),
            at: moment(own.at),
            on: own
                .on
                .as_ref()
                .map(|(_, title)| title.clone().unwrap_or_default()),
        });
        let mut queued = false;
        let mut stop_at = None;
        for (name, link, fields) in self.store.merge_sources(SPACE, &there.id).await? {
            let merge = kinds
                .named(&name)
                .and_then(|known| known.kind.merge.as_ref());
            if merge.is_some_and(|merge| merge.is_under_way(&fields)) {
                queued = true;
                stop_at = link;
                break;
            }
        }
        let Some(known) = kinds.named(&there.kind) else {
            let Some(own) = shown else {
                return Ok((None, None));
            };
            let under_way = self
                .store
                .merge_under_way(SPACE, &there.id, (&there.kind, &store::OfKind::default()))
                .await?;
            let only_own = Some(MergeHold {
                own: Some(own),
                there: None,
                unknown: false,
                under_way: under_way || queued,
                stop_at,
            });
            return Ok((only_own, None));
        };
        let other = self.held_elsewhere(&there.id).await?;
        let of_kind = known.of_kind(there);
        let kind = (&*known.kind.name, &of_kind);
        let now = read(there);
        let all = known.actions_at(there);
        let here = all.iter().filter(|one| known.merges(kind, one));
        // Somebody can merge it elsewhere, or by a comment, also if the owner hides the action for it.
        let none = Values::new();
        let own_ones = known.kind.actions.iter();
        let own_ones = own_ones.filter(|one| store::merges(kind, &one.name, &none));
        let merges = here.map(|one| one.later.as_ref());
        let merges: Vec<_> = merges
            .chain(own_ones.map(|one| one.later.as_ref()))
            .collect();
        let can = known.kind.merge.is_some() || !merges.is_empty();
        let is_merged = merges.into_iter().flatten().any(|later| {
            let all = &later.happened;
            !all.is_empty() && all.iter().all(|one| one.holds(&now) == Some(true))
        });
        if shown.is_none() && (!can || is_merged) {
            return Ok((None, None));
        }
        let source = latest(known, there, &now);
        let asked = !is_merged && self.store.merge_under_way(SPACE, &there.id, kind).await?;
        let hold = MergeHold {
            there: match source {
                HeldThere::Yes => Some(holder(known, &now).unwrap_or_default()),
                _ => other.as_ref().filter(|one| one.view.held).map(said_by),
            },
            unknown: source == HeldThere::Unknown
                || other.as_ref().is_some_and(|one| !one.view.held),
            // An unsuccessful look gives no permission and cannot cancel a known queue entry.
            under_way: asked || queued,
            stop_at,
            own: shown,
        };
        let why = stops((own.as_ref(), other.as_ref()), known, there);
        Ok((Some(hold), why))
    }

    pub(super) async fn hold_by_owner(
        &self,
        owner: &str,
        artifact: &str,
        new: HoldMerge,
    ) -> Reply<Artifact> {
        // It waits for no look and no action: what merges asks for it in the same database.
        let tap = tap(owner, &new.request_id);
        did(self.store.hold_merge(tap, artifact).await?)?;
        self.changed();
        self.rules_soon(artifact);
        self.show_artifact(&self.all_kinds().await?, artifact).await
    }

    pub(super) async fn end_hold_by_owner(
        &self,
        owner: &str,
        artifact: &str,
        end: EndHold,
    ) -> Reply<Artifact> {
        let tap = tap(owner, &end.request_id);
        did(self.store.end_hold(tap, artifact, end.number).await?)?;
        self.changed();
        let all = self.all_kinds().await?;
        // What came while it was held counts as held too, and only a look from after the end can tell.
        // Without one the next look does that.
        let _: Reply<()> = self.look_now(&all, artifact).await;
        self.rules_soon(artifact);
        self.show_artifact(&all, artifact).await
    }
}
