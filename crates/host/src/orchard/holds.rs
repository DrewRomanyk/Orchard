//! A hold on one merge, for the page of an artifact and for the owner's taps. The store asks for it before
//! anything merges, so nothing here decides whether something may happen. See decision 023.

use std::sync::Arc;

use orchard_core::{
    artifact::Values,
    merging::{HeldThere, held_there},
};
use orchard_store::{
    self as store, ActionState, ActionView, ArtifactView, HeldElsewhere, HoldView,
};

use super::{
    Orchard, Reply, SPACE,
    kinds::{Known, scalar},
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

/// Why nothing merges it now, also not by a tap.
fn stops(
    (own, other): (Option<&HoldView>, Option<&HeldElsewhere>),
    known: &Known,
    there: &ArtifactView,
) -> Option<String> {
    if let Some(own) = own {
        let at = moment(own.at);
        return Some(format!(
            "{} put this on hold in Orchard, at {at}. {TAKE_AWAY}",
            own.by
        ));
    }
    let now = read(there);
    let merge = known.kind.merge.as_ref();
    match held_there(merge, &now) {
        HeldThere::NoSuch | HeldThere::No => other.map(|other| match other.held {
            true => format!(
                "It is on hold: {}. {TAKE_AWAY} If nobody needs that other one any more, unlink it.",
                said_by(other)
            ),
            false => format!(
                "Nobody can tell now whether somebody holds this merge, so it waits. “{}” is the same change \
                 in Orchard, and what it says about a hold is not known. Look at that one again, or \
                 unlink it if nobody needs it any more.",
                other.title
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

fn said_by(other: &HeldElsewhere) -> String {
    format!(
        "“{}” is the same change in Orchard, and says that somebody holds it",
        other.title
    )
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
        let other = self.store.held_elsewhere(SPACE, &there.id).await?;
        Ok(stops((own.as_ref(), other.as_ref()), known, there))
    }

    /// Absent if nothing here can merge it, or if it is merged. And why its merges cannot be tapped now.
    pub(super) async fn merge_hold(
        &self,
        known: Option<&Arc<Known>>,
        there: &ArtifactView,
        actions: &[ActionView],
    ) -> Reply<(Option<MergeHold>, Option<String>)> {
        let own = self.store.hold(SPACE, &there.id).await?;
        let shown = own.as_ref().map(|own| OwnHold {
            number: own.number,
            by: own.by.clone(),
            at: moment(own.at),
        });
        let Some(known) = known else {
            let only_own = shown.map(|own| MergeHold {
                own: Some(own),
                there: None,
                unknown: false,
                under_way: false,
            });
            return Ok((only_own, None));
        };
        let other = self.store.held_elsewhere(SPACE, &there.id).await?;
        let of_kind = known.of_kind(there);
        let kind = (&*known.kind.name, &of_kind);
        let now = read(there);
        let all = known.actions_at(there);
        let mut merges = all.iter().filter(|one| known.merges(kind, one)).peekable();
        let can = merges.peek().is_some();
        let is_merged = merges.any(|one| {
            let happened = one.later.as_ref().map(|later| &later.happened);
            happened.is_some_and(|all| {
                !all.is_empty() && all.iter().all(|one| one.holds(&now) == Some(true))
            })
        });
        if shown.is_none() && (!can || is_merged) {
            return Ok((None, None));
        }
        let merge = known.kind.merge.as_ref();
        let asked = actions.iter().any(|one| {
            matches!(one.state, ActionState::Running | ActionState::Asked)
                && store::merges(kind, &one.action, &one.input)
        });
        let hold = MergeHold {
            there: match held_there(merge, &now) {
                HeldThere::Yes => Some(holder(known, &now).unwrap_or_default()),
                _ => other.as_ref().filter(|one| one.held).map(said_by),
            },
            unknown: held_there(merge, &now) == HeldThere::Unknown
                || other.as_ref().is_some_and(|one| !one.held),
            under_way: asked || merge.is_some_and(|merge| merge.is_under_way(&now)),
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
