//! One yes of the owner that also merges, as soon as it may. The store decides whether it still counts, in the
//! transaction that writes the merge down and once more before it is sent. Here Orchard looks before that, and
//! says all of it in words. See decision 024.

use std::sync::Arc;

use orchard_core::{
    artifact::{Condition as OfCore, Drafted, Of, Test, Titled, Value, Values, condition_says},
    effective::Effective,
    merging::{MergeOf, Waits},
};
use orchard_store::{
    self as store, ArtifactView, ByYes, Different, DraftYes, Ended, MergeWaits, MergeYes, OfKind,
    Stands,
};

use super::{
    Orchard, Reply, SPACE,
    acting::{Asked, Last, account_of, can_happen, operation, read_values, sent, words},
    fault,
    kinds::{Known, scalar},
    nothing_here,
    owner::{did, outdated, tap},
    runs::now,
    show::moment,
    who_may::{read_all, tasks_of, titles},
};
use crate::types::*;

const CHANGED: &str = "What this does has changed since.";

/// The merge that comes with a yes, as the owner's page sent it.
pub(super) struct WithMerge {
    pub action: String,
    pub shown: String,
    pub given: Values,
    pub seen: Values,
}

/// The same with what its program gets, and what the owner read.
pub(super) struct FullMerge {
    runs: String,
    input: Values,
    words: store::ActionWords,
    account: Option<String>,
}

impl WithMerge {
    pub fn sent(&self) -> store::SentMerge<'_> {
        store::SentMerge {
            action: &self.action,
            given: &self.given,
            shown: &self.shown,
            seen: &self.seen,
        }
    }

    pub fn full(&self, known: &Known, there: &ArtifactView) -> Reply<FullMerge> {
        let action = known.action_at(there, &self.action);
        let action = action.ok_or_else(|| nothing_here("action"))?;
        if self.shown != known.shown(&action) {
            return Err(outdated(CHANGED));
        }
        can_happen(&action)?;
        // Such as to merge although a check did not pass, which nobody can know now for later.
        let extra = action.inputs.iter().find(|one| {
            let given = self.given.contains_key(&one.name);
            one.optional && given
        });
        if let Some(one) = extra {
            let why = format!(
                "“{}” is only for a merge that happens at once, so this yes cannot say it.",
                one.title
            );
            return Err(Refusal::new(Problem::Invalid, why));
        }
        let input = sent(&action, &self.given, &there.version)?;
        Ok(FullMerge {
            words: words(&action, &input, there.acts_as.clone()),
            account: account_of(there),
            runs: action.runs,
            input,
        })
    }

    pub fn once<'a>(&'a self, full: &'a FullMerge) -> store::MergeOnce<'a> {
        store::MergeOnce {
            action: &self.action,
            runs: &full.runs,
            given: &self.given,
            input: &full.input,
            shown: &self.shown,
            words: &full.words,
            account: full.account.as_deref(),
            seen: &self.seen,
        }
    }
}

impl Orchard {
    /// The owner's one yes to exactly what is on screen. For a draft it is the tap that ends it too.
    pub(super) async fn merge_once_by_owner(
        &self,
        owner: &str,
        artifact: &str,
        yes: MergeOnce,
    ) -> Reply<Artifact> {
        let merge = WithMerge {
            action: yes.action,
            shown: yes.shown,
            given: read_values(yes.input)?,
            seen: read_values(yes.seen)?,
        };
        if let Some(ready) = yes.ready {
            let act = ActOnArtifact {
                request_id: yes.request_id,
                action: ready.action,
                input: vec![],
                version: yes.version,
                reading: yes.reading,
                shown: ready.shown,
                proposal: None,
                again_of: None,
                by_itself: yes.by_itself,
                retry_of: None,
            };
            self.act_with(owner, artifact, act, Some(merge)).await?;
            return self.show_artifact(&self.all_kinds().await?, artifact).await;
        }
        let tap = tap(owner, &yes.request_id);
        let all = self.all_kinds().await?;
        let there = self.store.artifact(SPACE, artifact).await?;
        let there = there.ok_or_else(|| nothing_here("artifact"))?.artifact;
        let known = all.usable(&there.kind)?;
        let again = self.store.was_made(tap).await?;
        if !again {
            // Something can be different since the last look, such as a hold where it is.
            let turn = self.artifacts.turn(artifact).await;
            self.look_with(&turn, &all, artifact).await?;
        }
        let owner_turn = self.owner_turn.lock().await;
        let there = self.store.artifact(SPACE, artifact).await?;
        let there = there.ok_or_else(|| nothing_here("artifact"))?.artifact;
        if !again {
            if let Some(why) = self.on_hold(known, &there).await? {
                return Err(Refusal::new(Problem::Blocked, why));
            }
            read_all(
                yes.by_itself.as_deref(),
                &self.acts_with_yes(known, &there).await?,
            )?;
        }
        let full = merge.full(known, &there)?;
        let once = merge.once(&full);
        let of_kind = known.of_kind(&there);
        let said = DraftYes {
            artifact,
            version: &yes.version,
            again: yes.again,
            names: &titles(yes.by_itself.as_deref()),
            tasks: &tasks_of(&there),
            kind: &of_kind,
            merges: Some(&once),
        };
        did(self.store.say_yes_after_draft(tap, said, now()).await?)?;
        drop(owner_turn);
        self.changed();
        self.rules_soon(artifact);
        self.show_artifact(&all, artifact).await
    }

    pub(super) async fn end_merge_yes_by_owner(
        &self,
        owner: &str,
        artifact: &str,
        end: EndMergeOnce,
    ) -> Reply<Artifact> {
        let tap = tap(owner, &end.request_id);
        did((self.store.end_merge_yes(tap, artifact, end.number)).await?)?;
        self.changed();
        self.show_artifact(&self.all_kinds().await?, artifact).await
    }

    /// What the owner's rules let happen from this yes on. They act already where nothing waits for one.
    async fn acts_with_yes(&self, known: &Known, there: &ArtifactView) -> Reply<Vec<ActsThen>> {
        match known.drafted(there) {
            Drafted::Still | Drafted::Unapproved => self.acts_after_draft(known, there).await,
            Drafted::No | Drafted::Unknown | Drafted::Untold => Ok(vec![]),
        }
    }

    /// Merges what the owner said yes to, if that is what is there after another look. What was read last
    /// only says whether that look is worth it.
    pub(super) async fn merge_by_yes_at(&self, id: &str) -> Reply<()> {
        if !self.store.waits_to_merge(SPACE, id).await? {
            return Ok(());
        }
        let all = self.all_kinds().await?;
        let Some((known, there)) = self.may_merge(&all, id).await? else {
            return Ok(());
        };
        let (of_kind, account) = (known.of_kind(&there), account_of(&there));
        let yes = self
            .store
            .merge_yes(SPACE, id, &of_kind, account.as_deref(), now());
        match yes.await? {
            None | Some((_, Stands::Waits(_))) => return Ok(()),
            Some((_, Stands::Merges | Stands::Ends(_))) => {}
        }
        // Whatever changes it through Orchard comes before this look, or after the merge.
        let turn = self.artifacts.turn(id).await;
        let look = self.look_with(&turn, &all, id).await?;
        fault::point("looked for a yes");
        let Some((known, there)) = self.may_merge(&all, id).await? else {
            return Ok(());
        };
        let (of_kind, account) = (known.of_kind(&there), account_of(&there));
        let operation = operation();
        let by = ByYes {
            artifact: id,
            look,
            kind: &of_kind,
            account: account.as_deref(),
            operation: &operation,
        };
        let (begun, changed) = self.store.merge_by_yes(SPACE, by, now()).await?;
        if changed {
            self.changed();
        }
        let Some(store::MergeBegun { id: action, yes }) = begun else {
            return Ok(());
        };
        fault::point("a yes began");
        let does = known.action_at(&there, &yes.action);
        let does = does.ok_or_else(|| nothing_here("action"))?;
        let asked = Asked {
            id: Some(action),
            last: Last::Yes(Box::new(of_kind.clone()), look),
            account,
            theirs: there.theirs,
            version: yes.version,
            did_it: does.did_it,
            only_asks: does.only_asks(),
            runs: does.runs,
            input: yes.input,
            settings: of_kind.settings,
            merges: true,
            operation,
        };
        self.carry_out(known, asked, id, turn).await;
        Ok(())
    }

    async fn may_merge<'a>(
        &self,
        all: &'a super::kinds::AllKinds,
        id: &str,
    ) -> Reply<Option<(&'a Arc<Known>, ArtifactView)>> {
        let there = self.store.artifact(SPACE, id).await?;
        Ok(there.and_then(|there| {
            let known = all.named(&there.artifact.kind);
            Some((known.filter(|known| known.may_run())?, there.artifact))
        }))
    }

    /// The one yes that the owner can say here, or the one that they said.
    pub(super) async fn one_yes(
        &self,
        known: &Arc<Known>,
        there: &ArtifactView,
    ) -> Reply<Option<OneYes>> {
        let of_kind = known.of_kind(there);
        let Some(merge) = known
            .kind
            .merge
            .as_ref()
            .filter(|merge| merge.yes.is_some())
        else {
            return Ok(None);
        };
        let account = account_of(there);
        let said = self
            .store
            .merge_yes(SPACE, &there.id, &of_kind, account.as_deref(), now())
            .await?;
        let given = said
            .as_ref()
            .and_then(|(yes, how)| given(known, there, yes, how));
        let offer = match known.may_run() {
            true => self.yes_offer(known, there, &of_kind).await?,
            false => None,
        };
        let seen = match (&offer, &said) {
            (Some((_, seen)), _) => seen,
            (None, Some((yes, _))) if given.is_some() => &yes.seen,
            _ => return Ok(None),
        };
        let titled = known.fields_at(there);
        Ok(Some(OneYes {
            once: once(merge, there, seen, &titled),
            stays: stays(merge, seen, &titled),
            ends_if: (merge.yes.iter().flat_map(|yes| &yes.ends_if))
                .map(|one| condition_says(one, &titled))
                .collect(),
            offer: offer.map(|(offer, _)| offer),
            given,
        }))
    }

    async fn yes_offer(
        &self,
        known: &Arc<Known>,
        there: &ArtifactView,
        of_kind: &OfKind,
    ) -> Reply<Option<(OneYesOffer, Values)>> {
        let Some(can) = self.store.merge_offer(SPACE, &there.id, of_kind).await? else {
            return Ok(None);
        };
        let drafted = known.drafted(there);
        // The tap that merges at once is the same yes there, and says more about this moment.
        if can.waits.is_none() && matches!(drafted, Drafted::No | Drafted::Unapproved) {
            return Ok(None);
        }
        let may = |action: &Effective| action.rests.is_none();
        if (known.action_at(there, &can.action)).is_none_or(|action| !may(&action)) {
            return Ok(None);
        }
        let ready = match drafted {
            Drafted::Still => {
                let all = known.actions_at(there).into_iter();
                let mut all = all.filter(|one| known.is_yes_after_draft(one) && may(one));
                let Some(one) = all.find(|one| known.impossible(there, one).is_none()) else {
                    return Ok(None);
                };
                Some(ReadyFirst {
                    shown: known.shown(&one),
                    action: one.name,
                    title: one.title,
                    says: one.says,
                })
            }
            _ => None,
        };
        let offer = OneYesOffer {
            action: can.action,
            ready,
            again: there.draft.again,
            by_itself: self.acts_with_yes(known, there).await?,
            seen: (can.seen.iter())
                .map(|(name, value)| InputValue {
                    name: name.clone(),
                    value: scalar(value),
                })
                .collect(),
        };
        Ok(Some((offer, can.seen)))
    }
}

/// What has to be so before it merges.
fn once(
    merge: &MergeOf,
    there: &ArtifactView,
    seen: &Values,
    titled: &[Titled],
) -> Vec<ConditionHere> {
    let nothing = Values::new();
    let now = match there.gone || there.why.is_some() {
        true => &nothing,
        false => &there.fields,
    };
    let all = |of: &[OfCore], now: &Values| {
        !of.is_empty() && of.iter().all(|one| one.holds(now) == Some(true))
    };
    let mut says = Vec::new();
    if all(&merge.no_checks, seen) && all(&merge.no_checks, now) {
        says.push(ConditionHere {
            says: "It has no check. If one begins before the merge, Orchard waits for it".into(),
            holds: Some(true),
        });
    } else {
        says.extend(merge.checked.iter().map(|one| here(one, now, titled)));
    }
    let waits_for = merge.yes.iter().flat_map(|yes| &yes.waits_for);
    let waits_for = waits_for.filter(|one| !merge.checked.contains(one));
    says.extend(waits_for.map(|one| here(one, now, titled)));
    says
}

fn here(one: &OfCore, now: &Values, titled: &[Titled]) -> ConditionHere {
    ConditionHere {
        says: condition_says(one, titled),
        holds: one.holds(now),
    }
}

/// What may not get worse, or be another one.
fn stays(merge: &MergeOf, seen: &Values, titled: &[Titled]) -> Vec<String> {
    let Some(yes) = &merge.yes else {
        return vec![];
    };
    let says = |name: &String, test: Test| {
        let of = Of::Field(name.clone());
        condition_says(&OfCore { of, test }, titled)
    };
    let same = yes.same.iter().filter_map(|name| {
        let was = seen.get(name)?;
        Some(says(name, Test::Is(was.clone())))
    });
    let number = |name: &String| match seen.get(name) {
        Some(Value::Number(n)) => Some(*n),
        _ => None,
    };
    let most = yes.not_more.iter();
    let most = most.filter_map(|name| Some(says(name, Test::AtMost(number(name)?))));
    // Less than nothing is not possible.
    let least = yes.not_less.iter().filter_map(|name| {
        let was = number(name).filter(|was| *was > 0.0)?;
        Some(says(name, Test::AtLeast(was)))
    });
    same.chain(most).chain(least).collect()
}

/// The one that they said, as long as it waits, merges, or asks for another one.
fn given(known: &Known, there: &ArtifactView, yes: &MergeYes, how: &Stands) -> Option<OneYesGiven> {
    let titled = known.fields_at(there);
    let mut shown = OneYesGiven {
        number: yes.number,
        by: yes.by.clone(),
        at: moment(yes.at),
        version: yes.version.clone(),
        title: yes.words.title.clone(),
        changes: yes.words.changes.clone(),
        waits: None,
        ended: None,
    };
    if yes.asks {
        shown.ended = Some(ended(yes.ended.as_ref()?, &titled));
        return Some(shown);
    }
    // What became of the merge stands with the actions, and what they ended themselves asks nothing.
    if yes.ended.is_some() || yes.became.is_some() {
        return None;
    }
    shown.waits = Some(match how {
        Stands::Merges => "Everything is there, so Orchard looks once more and merges it.".into(),
        // The next look writes that down.
        Stands::Ends(why) => format!("It is not merged like this. {}", ended(why, &titled)),
        Stands::Waits(what) => waits(what, &titled),
    });
    Some(shown)
}

fn waits(what: &MergeWaits, titled: &[Titled]) -> String {
    let what = match what {
        MergeWaits::There(waits) => match waits {
            Waits::Unknown => "Orchard could not read all of it just now, so it waits.",
            Waits::HoldUnknown => {
                "Nobody can tell now whether somebody holds this merge, so it waits."
            }
            Waits::Checks => "It waits for its checks.",
            Waits::Review => "It waits for a review that its workflow asks for.",
            Waits::For(one) => return format!("It waits until {}.", condition_says(one, titled)),
        },
        MergeWaits::Ready => "It waits until it is no draft any more.",
        MergeWaits::Settles => {
            "It became ready a moment ago, and that can start more checks. So Orchard waits a minute."
        }
        MergeWaits::Pause => "Its project is paused, so it waits.",
        MergeWaits::AtWork => "An earlier merge of it is still open, so it waits.",
    };
    what.into()
}

fn ended(why: &Ended, titled: &[Titled]) -> String {
    let title = |name: &String| {
        let field = titled.iter().find(|one| one.field.name == *name);
        field.map_or(name, |one| &one.title).clone()
    };
    match why {
        Ended::Different(Different::Field(name) | Different::Because(name)) => format!(
            "“{}” is not as it was when you said yes, or it got worse.",
            title(name)
        ),
        other => ended_short(other).into(),
    }
}

/// The same without the words of the kind, for Home.
pub(super) fn ended_short(why: &Ended) -> &'static str {
    match why {
        Ended::Changed => "There is something newer than what you said yes to.",
        Ended::DraftAgain => "Somebody made it a draft again.",
        Ended::Held => "Somebody put it on hold after your yes.",
        Ended::Different(Different::Opposed) => "Somebody wants changes first.",
        Ended::Different(Different::Kind) => {
            "The files of its artifact type, or what you changed about it, are other ones now."
        }
        Ended::Different(Different::Account) => {
            "Orchard would act as somebody else than when you said yes."
        }
        Ended::Different(Different::Field(_) | Different::Because(_)) => {
            "Something is not as it was when you said yes, or it got worse."
        }
        Ended::NeedsPerson => "You chose since then that a merge needs a person here.",
        Ended::NotDone => "Orchard tried, and it did not happen.",
        Ended::Over => "There is nothing to merge any more.",
        Ended::TakenBack => "You took it back.",
        Ended::Unlinked => "No open work has it any more.",
        Ended::Otherwise => "Its work was opened again.",
    }
}
