//! A hold on the merge of one change, and what a merge needs that nobody taps for. The owner sets the one
//! of Orchard, and each reading says whether somebody holds it at its source. The rule is in
//! [`orchard_core::merging`], and decision 023 says why. **Whatever can merge asks [`merging`], or
//! [`stops_tap`] if the owner tapped,** in the transaction that writes it down and once more before its
//! program starts.

use orchard_core::{
    artifact::Values,
    merging::{HeldThere, InOrchard, Merging, held_there},
    needs_person::Action,
};
use sqlx::{Result, SqliteConnection};

use crate::{
    OfKind, Store,
    action_rules::what_it_is,
    artifacts::values,
    board::tick,
    commands::{Refusal, Tap, Tapped, Touches},
    values::json,
};

/// What the owner said in Orchard.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct HoldView {
    pub number: i64,
    pub by: String,
    /// On the one clock.
    pub at: i64,
}

/// With this in a query, `?1` is the space and `?2` an artifact. Two kinds can know the same thing, and a
/// hold on one of them is one on the other.
const SAME: &str = "(SELECT o.id FROM artifacts o WHERE o.space=?1 AND (o.id=?2
    OR lower(o.link)=(SELECT lower(l.link) FROM artifacts l WHERE l.space=?1 AND l.id=?2)))";

/// The one that counts now, the oldest first.
pub(crate) async fn hold_on(
    tx: &mut SqliteConnection,
    space: &str,
    artifact: &str,
) -> Result<Option<HoldView>> {
    let found: Option<(i64, String, i64)> = sqlx::query_as(&format!(
        "SELECT number, by, at FROM needs_person WHERE space=?1 AND ended_at IS NULL
        AND artifact IN {SAME} ORDER BY number LIMIT 1"
    ))
    .bind(space)
    .bind(artifact)
    .fetch_optional(tx)
    .await?;
    Ok(found.map(|(number, by, at)| HoldView { number, by, at }))
}

/// What was held is not merged by itself later either, so whoever takes the hold away starts nothing. The
/// next look marks what came in the meantime, because `held` says that this one was held until then.
async fn mark(tx: &mut SqliteConnection, space: &str, artifact: &str) -> Result<()> {
    sqlx::query(&format!(
        "UPDATE artifacts SET held=1, held_version=version WHERE space=?1 AND id IN {SAME}"
    ))
    .bind(space)
    .bind(artifact)
    .execute(tx)
    .await?;
    Ok(())
}

impl Store {
    /// The hold of the owner on this one, if there is one.
    pub async fn hold(&self, space: &str, artifact: &str) -> Result<Option<HoldView>> {
        hold_on(&mut *self.0.begin().await?, space, artifact).await
    }

    /// Nothing merges this one from here on, not even a tap of the owner. This only takes away, so it
    /// counts from an old page too. Gives its number.
    pub async fn hold_merge(&self, tap: Tap<'_>, artifact: &str) -> Result<Tapped<i64>> {
        let what = json(&("hold the merge", artifact));
        let mut tx = self.write().await?;
        if let Some(earlier) = tap.earlier(&mut tx, &what, Touches::NoWork).await? {
            return Ok(earlier.into());
        }
        let there: bool =
            sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM artifacts WHERE space=? AND id=?)")
                .bind(tap.space)
                .bind(artifact)
                .fetch_one(&mut *tx)
                .await?;
        if !there {
            return Ok(Refusal::Missing.into());
        }
        let number = match hold_on(&mut tx, tap.space, artifact).await? {
            Some(hold) => hold.number,
            None => {
                let now = tick(&mut tx).await?;
                sqlx::query_scalar(
                    "INSERT INTO needs_person(space,artifact,action,at,by) VALUES (?,?,?,?,?)
                    RETURNING number",
                )
                .bind(tap.space)
                .bind(artifact)
                .bind(Action::Merge.name())
                .bind(now)
                .bind(tap.owner)
                .fetch_one(&mut *tx)
                .await?
            }
        };
        mark(&mut tx, tap.space, artifact).await?;
        tap.record(&mut tx, &what, &number.to_string(), None)
            .await?;
        tx.commit().await?;
        Ok(Tapped::Done(number))
    }

    /// The hold with this number ends. If the owner set it anew since, that is another number, so an old
    /// page loosens nothing. **This merges nothing:** what is there now waits for a tap.
    pub async fn end_hold(&self, tap: Tap<'_>, artifact: &str, number: i64) -> Result<Tapped<()>> {
        let what = json(&("end the hold", artifact, number));
        let mut tx = self.write().await?;
        if let Some(earlier) = tap.earlier(&mut tx, &what, Touches::NoWork).await? {
            return Ok(earlier.into());
        }
        let now = tick(&mut tx).await?;
        let ended = sqlx::query(&format!(
            "UPDATE needs_person SET ended_at=?3, ended_by=?4
            WHERE space=?1 AND number=?5 AND ended_at IS NULL AND artifact IN {SAME}"
        ))
        .bind(tap.space)
        .bind(artifact)
        .bind(now)
        .bind(tap.owner)
        .bind(number)
        .execute(&mut *tx)
        .await?;
        if ended.rows_affected() == 0 {
            return Ok(Refusal::Outdated.into());
        }
        mark(&mut tx, tap.space, artifact).await?;
        tap.record(&mut tx, &what, &number.to_string(), None)
            .await?;
        tx.commit().await?;
        Ok(Tapped::Done(()))
    }
}

/// What a new reading says about a hold at its source. While nobody can tell, the last word counts.
pub(crate) async fn read_hold(
    tx: &mut SqliteConnection,
    (space, artifact): (&str, &str),
    kind: &OfKind,
    now: &Values,
) -> Result<()> {
    let held = match held_there(kind.merge.as_ref(), now) {
        HeldThere::Yes => Some(true),
        HeldThere::No | HeldThere::NoSuch => Some(false),
        HeldThere::Unknown => None,
    };
    // Also if it was held a moment ago: this version can have come in between.
    sqlx::query(&format!(
        "UPDATE artifacts SET held=coalesce(?3,held),
            held_version=iif(held=1 OR ?3 IS 1 OR EXISTS (SELECT 1 FROM needs_person n
                WHERE n.space=?1 AND n.ended_at IS NULL AND n.artifact IN {SAME}), version, held_version)
        WHERE space=?1 AND id=?2"
    ))
    .bind(space)
    .bind(artifact)
    .bind(held)
    .execute(tx)
    .await?;
    Ok(())
}

/// Whether exactly this version was held. Then only a tap merges it.
pub(crate) async fn was_held(
    tx: &mut SqliteConnection,
    space: &str,
    artifact: &str,
    version: &str,
) -> Result<bool> {
    sqlx::query_scalar(&format!(
        "SELECT EXISTS (SELECT 1 FROM artifacts WHERE space=?1 AND id IN {SAME} AND held_version=?3)"
    ))
    .bind(space)
    .bind(artifact)
    .bind(version)
    .fetch_one(tx)
    .await
}

/// Whether this merges, and what speaks against that if nobody taps for it. `now` is empty if nobody could
/// read it.
pub(crate) async fn merging(
    tx: &mut SqliteConnection,
    (space, artifact): (&str, &str),
    kind: (&str, &OfKind),
    (action, says): (&str, &Values),
    (version, now): (&str, &Values),
) -> Result<Merging> {
    if !merges(kind, action, says) {
        return Ok(Merging::Free);
    }
    let here = in_orchard(tx, (space, artifact), version).await?;
    Ok(Merging::of(kind.1.merge.as_ref(), now, here))
}

/// What anybody could take for a merge counts as one, see [`orchard_core::needs_person::Does::all`].
pub fn merges(kind: (&str, &OfKind), action: &str, says: &Values) -> bool {
    what_it_is(kind, action, says).contains(&Action::Merge)
}

/// Orchard sends exactly the files of a result, so what is known about those holds for that commit.
async fn in_orchard(
    tx: &mut SqliteConnection,
    (space, artifact): (&str, &str),
    version: &str,
) -> Result<InOrchard> {
    let held = hold_on(tx, space, artifact).await?.is_some();
    let (checked, opposed, by_owner, asked, awaited): (bool, bool, bool, bool, bool) = sqlx::query_as(
        "WITH sent AS (SELECT DISTINCT s.task, s.line, s.files FROM sendings s
                WHERE s.space=?1 AND s.commit_id=?2 AND ?2<>''),
            states AS (SELECT c.state FROM sent s JOIN phases p ON p.space=?1 AND p.line=s.line
                JOIN check_states c ON c.space=?1 AND c.phase=p.id AND c.files=s.files),
            words AS (SELECT r.review AS word, r.decision,
                    r.decision IS 'accepted' AND EXISTS (SELECT 1 FROM result_decisions d
                        WHERE d.space=r.space AND d.result=r.id AND d.role='owner') AS by_owner
                FROM sent s JOIN phases p ON p.space=?1 AND p.task=s.task AND p.line=s.line
                JOIN results r ON r.space=p.space AND r.phase=p.id AND r.files=s.files
                WHERE r.superseded=0),
            -- The reviews of the work that are on, each with whether it found nothing in these files.
            asked AS (SELECT EXISTS (SELECT 1 FROM results r WHERE r.space=p.space AND r.phase=p.id
                    AND r.files=s.files AND r.superseded=0 AND r.review='clear') AS is_clear
                FROM sent s JOIN phases p ON p.space=?1 AND p.task=s.task AND p.line=s.line
                WHERE p.review=1
                AND NOT EXISTS (SELECT 1 FROM steps_off x WHERE x.space=p.space AND x.phase=p.id)
                AND NOT EXISTS (SELECT 1 FROM left_out_now o WHERE o.space=p.space
                    AND o.line=p.line AND o.position<p.position))
        SELECT EXISTS (SELECT 1 FROM states) AND NOT EXISTS (SELECT 1 FROM states WHERE state<>'pass'),
            EXISTS (SELECT 1 FROM words WHERE word='findings' AND NOT by_owner OR decision='sent_back'),
            EXISTS (SELECT 1 FROM words WHERE by_owner), EXISTS (SELECT 1 FROM asked),
            EXISTS (SELECT 1 FROM asked WHERE NOT is_clear)",
    )
    .bind(space)
    .bind(version)
    .fetch_one(tx)
    .await?;
    Ok(InOrchard {
        held,
        checked,
        opposed,
        reviewed: if asked { !awaited } else { by_owner },
        awaited,
    })
}

/// What stops the owner's own tap: a hold, or that nobody can tell whether there is one.
pub(crate) async fn stops_tap(
    tx: &mut SqliteConnection,
    (space, artifact): (&str, &str),
    kind: (&str, &OfKind),
    (action, says): (&str, &Values),
) -> Result<Option<Refusal>> {
    if !merges(kind, action, says) {
        return Ok(None);
    }
    if hold_on(tx, space, artifact).await?.is_some() {
        return Ok(Some(Refusal::Held));
    }
    let (fields, readable): (String, bool) = sqlx::query_as(
        "SELECT fields, gone=0 AND why IS NULL AND read_at IS NOT NULL FROM artifacts
        WHERE space=? AND id=?",
    )
    .bind(space)
    .bind(artifact)
    .fetch_one(tx)
    .await?;
    let now = match readable {
        true => values(&fields)?,
        false => Values::new(),
    };
    Ok(match held_there(kind.1.merge.as_ref(), &now) {
        HeldThere::Yes => Some(Refusal::Held),
        HeldThere::Unknown => Some(Refusal::HoldUnknown),
        HeldThere::No | HeldThere::NoSuch => None,
    })
}
