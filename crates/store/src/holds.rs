//! A hold on the merge of one change, and what a merge needs that nobody taps for. The owner sets the one
//! of Orchard, and each reading says whether somebody holds it at its source. The rule is in
//! [`orchard_core::merging`], and decision 023 says why. **Whatever can merge asks [`merging`], or
//! [`stops_tap`] if the owner tapped,** in the transaction that writes it down and once more before its
//! program starts.

use orchard_core::{
    artifact::Values,
    merging::{HeldThere, InOrchard, Merging, Place, held_there},
    needs_person::Action,
};
use sqlx::{Result, SqliteConnection};

use crate::{
    OfKind, Store,
    action_rules::{name_older, what_it_is},
    artifacts::values,
    board::tick,
    commands::{Refusal, Tap, Tapped, Touches},
    drafted::{mark_of_id, mark_of_link},
    lines::place,
    values::{json, new_id},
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
/// hold on one of them is one on the other. See [`meet`].
const SAME: &str = "(SELECT o.id FROM artifacts o WHERE o.space=?1 AND (o.id=?2
    OR o.same_as=(SELECT l.same_as FROM artifacts l WHERE l.space=?1 AND l.id=?2)))";

/// With this in a query, `o` is an artifact that still says something about a hold. Nobody looks any more
/// at one without a link, of dropped work, or in an archived project, so its last word is from another
/// day. Every other one is looked at as long as the change is, see [`Store::to_look`].
pub(crate) const STILL_READ: &str =
    "EXISTS (SELECT 1 FROM artifact_links l JOIN tasks t ON t.space=l.space AND t.id=l.task
    WHERE l.space=o.space AND l.artifact=o.id AND l.ended IS NULL AND NOT EXISTS (SELECT 1
        FROM archived_projects p WHERE p.space=t.space AND p.project=t.project)
    AND NOT EXISTS (SELECT 1 FROM drops d WHERE d.space=t.space AND d.task=t.id AND d.taken_up IS NULL))";

/// Something else that knows the same change and has a word about a hold on it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct HeldElsewhere {
    pub id: String,
    /// What it is called in Orchard.
    pub title: String,
    /// It says that somebody holds it. Otherwise it cannot tell.
    pub held: bool,
}

/// The last word of everything else that knows the same change, a hold first. **One that knows holds and
/// did not say anything yet cannot tell either.**
async fn elsewhere(
    tx: &mut SqliteConnection,
    space: &str,
    artifact: &str,
) -> Result<Option<HeldElsewhere>> {
    let found: Option<(String, String, bool)> = sqlx::query_as(&format!(
        "SELECT o.id, o.title, o.hold IS 'yes' AS held FROM artifacts o
        WHERE o.space=?1 AND o.id<>?2 AND o.id IN {SAME} AND {STILL_READ}
        AND o.gone=0 AND (o.hold IS NULL OR o.hold IN ('yes','unknown')
            OR o.hold='no' AND o.why IS NOT NULL)
        ORDER BY held DESC, o.id LIMIT 1"
    ))
    .bind(space)
    .bind(artifact)
    .fetch_optional(tx)
    .await?;
    Ok(found.map(|(id, title, held)| HeldElsewhere { id, title, held }))
}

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

/// The versions that were held, with the one that is there now.
const WITH_THIS: &str = "iif(version='' OR EXISTS (SELECT 1 FROM json_each(held_versions) v
    WHERE v.value=version), held_versions, json_insert(held_versions,'$[#]',version))";

/// With this in a query, `g` is an artifact that was held at any time. Two kinds can call the same version by
/// different names, so for one that comes later this counts and not which version it was.
const EVER_HELD: &str = "(g.held_until IS NOT NULL OR g.held_versions<>'[]')";

/// What was held is not merged by itself later either, so whoever takes the hold away starts nothing. A
/// look that began before now can have missed what came in the meantime, so only a later one ends that. **What
/// is on its way already does not go on either,** also if the hold is over before its program asks.
async fn mark(tx: &mut SqliteConnection, space: &str, artifact: &str) -> Result<()> {
    sqlx::query(&format!(
        "UPDATE artifacts SET held_until=looks, held_versions={WITH_THIS}
        WHERE space=?1 AND id IN {SAME}"
    ))
    .bind(space)
    .bind(artifact)
    .execute(&mut *tx)
    .await?;
    sqlx::query(&format!(
        "UPDATE artifact_actions SET held=1
        WHERE space=?1 AND artifact IN {SAME} AND state='running'"
    ))
    .bind(space)
    .bind(artifact)
    .execute(tx)
    .await?;
    Ok(())
}

/// The link of this one ends or it is gone at its source, and with that nobody asks any more whether
/// somebody holds it there. That ends a hold, so it starts nothing either.
pub(crate) async fn mark_if_held(
    tx: &mut SqliteConnection,
    space: &str,
    artifact: &str,
) -> Result<()> {
    let held: bool = sqlx::query_scalar(
        "SELECT hold IS 'yes' OR held_until IS NOT NULL FROM artifacts WHERE space=? AND id=?",
    )
    .bind(space)
    .bind(artifact)
    .fetch_one(&mut *tx)
    .await?;
    match held {
        true => mark(tx, space, artifact).await,
        false => Ok(()),
    }
}

/// The same for everything of this work, which nobody looks at from here on.
pub(crate) async fn mark_work(
    tx: &mut SqliteConnection,
    space: &str,
    (column, id): (&'static str, &str),
) -> Result<()> {
    let all: Vec<String> = sqlx::query_scalar(&format!(
        "SELECT DISTINCT l.artifact FROM artifact_links l JOIN tasks t ON t.space=l.space AND t.id=l.task
        WHERE l.space=? AND l.ended IS NULL AND {column}=?"
    ))
    .bind(space)
    .bind(id)
    .fetch_all(&mut *tx)
    .await?;
    for artifact in all {
        mark_if_held(tx, space, &artifact).await?;
    }
    Ok(())
}

/// The same as [`meet`] for all that was there before Orchard kept it. If an address has two of one kind, the
/// oldest is the same as the oldest of each other kind.
pub(crate) const SAME_SO_FAR: &str = "WITH each AS (SELECT space, id, lower(link) AS link, row_number() OVER
        (PARTITION BY space, lower(link), kind ORDER BY rowid) AS which FROM artifacts WHERE link IS NOT NULL),
    named AS (SELECT space, id, min(id) OVER (PARTITION BY space, link, which) AS name FROM each)
    UPDATE artifacts SET same_as=n.name FROM named n WHERE n.space=artifacts.space AND n.id=artifacts.id";

/// Finds what else is the same change: something of another kind that names the same address now. **They stay
/// together from then on,** also if one of them gets another address, such as after its repository moved, and
/// the other hears of that later or never. Two of one kind are never the same, because their kind says so.
/// So if this one begins to name the address of another change, it goes over to that one, unless something that
/// it is with still names the address as well.
pub(crate) async fn meet(tx: &mut SqliteConnection, space: &str, artifact: &str) -> Result<()> {
    // Whoever was asked last knows best what is there now.
    let there: Vec<String> = sqlx::query_scalar(
        "SELECT o.id FROM artifacts a JOIN artifacts o ON o.space=a.space AND o.id<>a.id
            AND lower(o.link)=lower(a.link) AND (a.same_as IS NULL OR o.same_as IS NOT a.same_as)
        WHERE a.space=? AND a.id=? ORDER BY o.read_at DESC, o.rowid",
    )
    .bind(space)
    .bind(artifact)
    .fetch_all(&mut *tx)
    .await?;
    for other in there {
        let theirs = same(tx, space, &other).await?;
        let mut ours = same(tx, space, artifact).await?;
        if ours.contains(&other) {
            continue;
        }
        let (contradict, stays): (bool, bool) = sqlx::query_as(
            "WITH mine AS (SELECT * FROM artifacts WHERE space=?1 AND id IN (SELECT value FROM json_each(?3))),
                theirs AS (SELECT * FROM artifacts WHERE space=?1 AND id IN (SELECT value FROM json_each(?4)))
            SELECT EXISTS (SELECT 1 FROM mine m JOIN theirs t ON t.kind=m.kind),
                EXISTS (SELECT 1 FROM artifacts a WHERE a.space=?1 AND a.id=?2 AND (
                    EXISTS (SELECT 1 FROM theirs t WHERE t.kind=a.kind)
                    OR EXISTS (SELECT 1 FROM mine m WHERE m.id<>a.id AND lower(m.link)=lower(a.link))))",
        )
        .bind(space)
        .bind(artifact)
        .bind(json(&ours))
        .bind(json(&theirs))
        .fetch_one(&mut *tx)
        .await?;
        if stays && contradict {
            continue;
        }
        if contradict {
            part(tx, space, artifact).await?;
            ours = vec![artifact.to_owned()];
        }
        // What one side does not know yet about the end of a hold, the other does not either.
        for (knows, hears) in [(&ours, &theirs), (&theirs, &ours)] {
            sqlx::query(&format!(
                "UPDATE artifacts SET held_until=looks WHERE space=?1 AND held_until IS NULL
                AND id IN (SELECT value FROM json_each(?2)) AND EXISTS (SELECT 1 FROM artifacts g
                    WHERE g.space=?1 AND g.id IN (SELECT value FROM json_each(?3)) AND {EVER_HELD})"
            ))
            .bind(space)
            .bind(json(hears))
            .bind(json(knows))
            .execute(&mut *tx)
            .await?;
        }
        let all: Vec<_> = ours.iter().chain(&theirs).collect();
        let together = new_id(&mut *tx, "same").await?;
        sqlx::query(
            "UPDATE artifacts SET same_as=? WHERE space=? AND id IN (SELECT value FROM json_each(?))",
        )
        .bind(together)
        .bind(space)
        .bind(json(&all))
        .execute(&mut *tx)
        .await?;
    }
    Ok(())
}

/// This one and everything that is the same change.
async fn same(tx: &mut SqliteConnection, space: &str, artifact: &str) -> Result<Vec<String>> {
    sqlx::query_scalar(&format!(
        "SELECT id FROM artifacts WHERE space=?1 AND id IN {SAME} ORDER BY id"
    ))
    .bind(space)
    .bind(artifact)
    .fetch_all(tx)
    .await
}

/// This one is about another change than the others from here on. **Whatever was on hold stays so on both
/// sides,** each with a hold of its own: one tap too many takes that away, and one too few would merge.
async fn part(tx: &mut SqliteConnection, space: &str, artifact: &str) -> Result<()> {
    let hold = hold_on(tx, space, artifact).await?;
    let others = same(tx, space, artifact).await?;
    let others: Vec<_> = others.iter().filter(|one| *one != artifact).collect();
    sqlx::query(&format!(
        "UPDATE artifacts SET held_versions=(SELECT json_group_array(value) FROM (SELECT DISTINCT v.value
            FROM artifacts g, json_each(g.held_versions) v WHERE g.space=?1 AND g.id IN {SAME}))
        WHERE space=?1 AND id IN {SAME}"
    ))
    .bind(space)
    .bind(artifact)
    .execute(&mut *tx)
    .await?;
    sqlx::query("UPDATE artifacts SET same_as=NULL WHERE space=? AND id=?")
        .bind(space)
        .bind(artifact)
        .execute(&mut *tx)
        .await?;
    let (Some(hold), Some(other)) = (hold, others.first()) else {
        return Ok(());
    };
    for side in [artifact, other] {
        if hold_on(tx, space, side).await?.is_none() {
            keep_hold(tx, space, side, (&hold.by, hold.at)).await?;
        }
    }
    Ok(())
}

async fn keep_hold(
    tx: &mut SqliteConnection,
    space: &str,
    artifact: &str,
    (by, at): (&str, i64),
) -> Result<i64> {
    sqlx::query_scalar(
        "INSERT INTO needs_person(space,artifact,action,at,by) VALUES (?,?,?,?,?) RETURNING number",
    )
    .bind(space)
    .bind(artifact)
    .bind(Action::Merge.name())
    .bind(at)
    .bind(by)
    .fetch_one(tx)
    .await
}

/// These go with their project. What else knows the same change keeps the hold of the owner, and what was
/// held stays held.
pub(crate) async fn hand_over(tx: &mut SqliteConnection, space: &str, leaving: &str) -> Result<()> {
    // Each one that leaves, with each that stays and knows the same change.
    const PAIRS: &str = "(SELECT g.id AS gone, s.id AS stays FROM artifacts g JOIN artifacts s
        ON s.space=g.space AND s.same_as=g.same_as
        WHERE g.space=?1 AND g.id IN (SELECT value FROM json_each(?2))
        AND s.id NOT IN (SELECT value FROM json_each(?2)))";
    for statement in [
        format!(
            "UPDATE artifacts SET held_until=looks, held_versions=(SELECT json_group_array(value)
                FROM (SELECT value FROM json_each(artifacts.held_versions)
                    UNION SELECT v.value FROM {PAIRS} p JOIN artifacts g ON g.space=?1 AND g.id=p.gone,
                        json_each(g.held_versions) v WHERE p.stays=artifacts.id))
            WHERE space=?1 AND id IN (SELECT p.stays FROM {PAIRS} p JOIN artifacts g
                ON g.space=?1 AND g.id=p.gone WHERE g.hold IS 'yes' OR g.held_until IS NOT NULL
                OR g.held_versions<>'[]')"
        ),
        // One of several is enough, because a hold counts for all of them.
        format!(
            "UPDATE needs_person AS n SET artifact=(SELECT min(p.stays) FROM {PAIRS} p
                WHERE p.gone=n.artifact)
            WHERE n.number IN (SELECT min(o.number) FROM needs_person o JOIN {PAIRS} p
                ON p.gone=o.artifact WHERE o.space=?1 AND o.ended_at IS NULL GROUP BY p.stays)
            AND NOT EXISTS (SELECT 1 FROM needs_person k JOIN {PAIRS} p ON p.stays=k.artifact
                WHERE p.gone=n.artifact AND k.space=?1 AND k.ended_at IS NULL)"
        ),
    ] {
        sqlx::query(&statement)
            .bind(space)
            .bind(leaving)
            .execute(&mut *tx)
            .await?;
    }
    keep_known(tx, space, leaving).await
}

/// Nobody that stays knows these changes, so nothing else says that somebody holds them. If one comes back,
/// it begins as it was.
async fn keep_known(tx: &mut SqliteConnection, space: &str, leaving: &str) -> Result<()> {
    let gone: Vec<(String, String, String, Option<String>, bool)> = sqlx::query_as(&format!(
        "SELECT g.id, g.kind, g.theirs, g.link, g.hold IS 'yes' OR {EVER_HELD} FROM artifacts g
        WHERE g.space=?1 AND g.id IN (SELECT value FROM json_each(?2)) AND NOT EXISTS (SELECT 1
            FROM artifacts s WHERE s.space=g.space AND s.same_as=g.same_as
            AND s.id NOT IN (SELECT value FROM json_each(?2)))"
    ))
    .bind(space)
    .bind(leaving)
    .fetch_all(&mut *tx)
    .await?;
    for (id, kind, theirs, link, held) in gone {
        let (by, at) = match hold_on(tx, space, &id).await? {
            Some(hold) => (Some(hold.by), hold.at),
            None if held => (None, tick(tx).await?),
            None => continue,
        };
        let versions: Vec<String> = sqlx::query_scalar(&format!(
            "SELECT DISTINCT v.value FROM artifacts g, json_each(g.held_versions) v
            WHERE g.space=?1 AND g.id IN {SAME}"
        ))
        .bind(space)
        .bind(&id)
        .fetch_all(&mut *tx)
        .await?;
        let versions: Vec<_> = versions.iter().map(|one| mark_of_version(one)).collect();
        let marks = marks_of(&kind, &theirs, link.as_deref());
        sqlx::query(
            "INSERT OR REPLACE INTO holds_known(space,mark,by,at,versions,of_address)
            SELECT ?1, value, ?2, ?3, ?5, key>0 FROM json_each(?4)",
        )
        .bind(space)
        .bind(by)
        .bind(at)
        .bind(marks)
        .bind(json(&versions))
        .execute(&mut *tx)
        .await?;
    }
    Ok(())
}

/// That of its ID, and then that of its address.
fn marks_of(kind: &str, theirs: &str, link: Option<&str>) -> String {
    let mut marks = vec![mark_of_id(kind, theirs)];
    marks.extend(link.map(mark_of_link));
    json(&marks)
}

/// A version that was held in a project that is deleted. It stands among the others, and nobody can read what
/// it was. One that is a hash already stays as it is.
fn mark_of_version(version: &str) -> String {
    const BEGINS: &str = "deleted ";
    match version.starts_with(BEGINS) {
        true => version.into(),
        false => format!("{BEGINS}{}", mark_of_id("version", version)),
    }
}

/// The same change is here again after its project was deleted. The hold of the owner that nobody ended still
/// counts, and what was held waits for a tap. Its first look can name no address yet, so each one asks this.
async fn restore(tx: &mut SqliteConnection, space: &str, artifact: &str) -> Result<()> {
    let (kind, theirs, link): (String, String, Option<String>) =
        sqlx::query_as("SELECT kind, theirs, link FROM artifacts WHERE space=? AND id=?")
            .bind(space)
            .bind(artifact)
            .fetch_one(&mut *tx)
            .await?;
    let marks = marks_of(&kind, &theirs, link.as_deref());
    let known: Vec<(Option<String>, i64, String)> = sqlx::query_as(
        "SELECT by, at, versions FROM holds_known
        WHERE space=? AND mark IN (SELECT value FROM json_each(?)) ORDER BY at",
    )
    .bind(space)
    .bind(&marks)
    .fetch_all(&mut *tx)
    .await?;
    if known.is_empty() {
        return Ok(());
    }
    let own = known
        .iter()
        .find_map(|(by, at, _)| Some((by.as_ref()?, *at)));
    if let Some((by, at)) = own
        && hold_on(tx, space, artifact).await?.is_none()
    {
        keep_hold(tx, space, artifact, (by, at)).await?;
    }
    let versions: Vec<_> = known.iter().map(|(_, _, versions)| versions).collect();
    sqlx::query(
        "UPDATE artifacts SET held_versions=(SELECT json_group_array(value) FROM (
            SELECT value FROM json_each(artifacts.held_versions)
            UNION SELECT v.value FROM json_each(?3) k, json_each(k.value) v))
        WHERE space=?1 AND id=?2",
    )
    .bind(space)
    .bind(artifact)
    .bind(json(&versions))
    .execute(&mut *tx)
    .await?;
    mark(tx, space, artifact).await?;
    // From here on this one says it, so an end of the hold is one for good. Something else can have the
    // address of the change by now, so what only knows it by its ID stays.
    let at: Vec<_> = known.iter().map(|(_, at, _)| at).collect();
    sqlx::query(
        "DELETE FROM holds_known WHERE space=?1 AND at IN (SELECT value FROM json_each(?2))
        AND (of_address=1 OR mark IN (SELECT value FROM json_each(?3)))",
    )
    .bind(space)
    .bind(json(&at))
    .bind(marks)
    .execute(tx)
    .await?;
    Ok(())
}

impl Store {
    /// Its program found a hold at its source that no look has seen. That is its last word until the next look,
    /// also for whatever else knows the same change.
    pub async fn held_there(&self, space: &str, artifact: &str) -> Result<()> {
        let mut tx = self.write().await?;
        sqlx::query("UPDATE artifacts SET hold='yes' WHERE space=? AND id=?")
            .bind(space)
            .bind(artifact)
            .execute(&mut *tx)
            .await?;
        mark(&mut tx, space, artifact).await?;
        tx.commit().await
    }

    /// The hold of the owner on this one, if there is one.
    pub async fn hold(&self, space: &str, artifact: &str) -> Result<Option<HoldView>> {
        hold_on(&mut *self.0.begin().await?, space, artifact).await
    }

    /// What something else in Orchard says about the same change, if that stops its merge.
    pub async fn held_elsewhere(
        &self,
        space: &str,
        artifact: &str,
    ) -> Result<Option<HeldElsewhere>> {
        elsewhere(&mut *self.0.begin().await?, space, artifact).await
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
                keep_hold(&mut tx, tap.space, artifact, (tap.owner, now)).await?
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

/// What the look with this number says about a hold at its source. While nobody can tell, a hold from
/// before still counts.
pub(crate) async fn read_hold(
    tx: &mut SqliteConnection,
    (space, artifact, look): (&str, &str, i64),
    kind: &OfKind,
    now: &Values,
) -> Result<()> {
    meet(tx, space, artifact).await?;
    restore(tx, space, artifact).await?;
    name_older(tx, space, artifact, kind).await?;
    let says = match held_there(kind.merge.as_ref(), now) {
        HeldThere::NoSuch => "none",
        HeldThere::No => "no",
        HeldThere::Yes => "yes",
        HeldThere::Unknown => "unknown",
    };
    let (was, until): (bool, Option<i64>) =
        sqlx::query_as("SELECT hold IS 'yes', held_until FROM artifacts WHERE space=? AND id=?")
            .bind(space)
            .bind(artifact)
            .fetch_one(&mut *tx)
            .await?;
    let says = match says {
        "unknown" if was => "yes",
        _ => says,
    };
    sqlx::query("UPDATE artifacts SET hold=?3 WHERE space=?1 AND id=?2")
        .bind(space)
        .bind(artifact)
        .bind(says)
        .execute(&mut *tx)
        .await?;
    let holds = says == "yes"
        || hold_on(tx, space, artifact).await?.is_some()
        || (elsewhere(tx, space, artifact).await?).is_some_and(|one| one.held);
    // Also if it was held a moment ago: this version can have come in between.
    if was || holds {
        mark(tx, space, artifact).await?;
    }
    if holds {
        return Ok(());
    }
    // The first look that began after the end is the last one that has something to mark.
    sqlx::query(&format!(
        "UPDATE artifacts SET held_versions={WITH_THIS}, held_until=iif(?3,NULL,held_until)
        WHERE space=?1 AND id=?2 AND held_until IS NOT NULL"
    ))
    .bind(space)
    .bind(artifact)
    .bind(until.is_none_or(|until| until < look))
    .execute(tx)
    .await?;
    Ok(())
}

/// Whether exactly this version was held at any time. Then only a tap merges it.
pub(crate) async fn was_held(
    tx: &mut SqliteConnection,
    space: &str,
    artifact: &str,
    version: &str,
) -> Result<bool> {
    sqlx::query_scalar(&format!(
        "SELECT EXISTS (SELECT 1 FROM artifacts a, json_each(a.held_versions) v
            WHERE a.space=?1 AND a.id IN {SAME} AND v.value IN (?3,?4))"
    ))
    .bind(space)
    .bind(artifact)
    .bind(version)
    .bind(mark_of_version(version))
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
    let own = hold_on(tx, space, artifact).await?.is_some();
    let other = elsewhere(tx, space, artifact).await?;
    let (checked, opposed, by_owner, asked, awaited): (bool, bool, bool, bool, bool) = sqlx::query_as(
        &format!("WITH as_this AS (SELECT s.task, s.line, s.files, s.artifact IN {SAME} AS is_here
                FROM sendings s WHERE s.space=?1 AND s.commit_id=?3 AND ?3<>''),
            -- Two changes can have the same commit, and then only the one whose pull request this is counts.
            sent AS (SELECT DISTINCT task, line, files FROM as_this WHERE is_here IS 1
                OR NOT EXISTS (SELECT 1 FROM as_this WHERE is_here IS 1)
                OR (SELECT count(DISTINCT line) FROM as_this)=1),
            -- As long as nobody can tell which, a no of each of them counts and a yes of none.
            unclear AS (SELECT 1 WHERE (SELECT count(DISTINCT line) FROM sent)>1),
            -- Somebody put the commit of another change onto this pull request. A yes to that one is none here.
            known AS (SELECT c.line FROM changes_of_artifacts c WHERE c.space=?1 AND c.artifact=?2),
            foreign_one AS (SELECT 1 WHERE EXISTS (SELECT 1 FROM known)
                AND NOT EXISTS (SELECT 1 FROM sent WHERE line IN (SELECT line FROM known))),
            states AS (SELECT c.state FROM sent s JOIN phases p ON p.space=?1 AND p.line=s.line
                JOIN check_states c ON c.space=?1 AND c.phase=p.id AND c.files=s.files),
            words AS (SELECT r.review AS word, r.decision,
                    r.decision IS 'accepted' AND EXISTS (SELECT 1 FROM result_decisions d
                        WHERE d.space=r.space AND d.result=r.id AND d.role='owner') AS by_owner
                FROM sent s JOIN phases p ON p.space=?1 AND p.task=s.task AND p.line=s.line
                JOIN results r ON r.space=p.space AND r.phase=p.id AND r.files=s.files
                WHERE r.superseded=0),
            -- The reviews of the work that are on, also of a change that the design left out since,
            -- each with whether it found nothing in these files.
            asked AS (SELECT EXISTS (SELECT 1 FROM results r WHERE r.space=p.space AND r.phase=p.id
                    AND r.files=s.files AND r.superseded=0 AND r.review='clear') AS is_clear
                FROM sent s JOIN phases p ON p.space=?1 AND p.task=s.task AND p.line=s.line
                WHERE p.review=1
                AND NOT EXISTS (SELECT 1 FROM parts_off x WHERE x.space=p.space AND x.phase=p.id)
                AND NOT EXISTS (SELECT 1 FROM left_out_now o WHERE o.space=p.space
                    AND o.line=p.line AND o.position<p.position))
        SELECT EXISTS (SELECT 1 FROM states) AND NOT EXISTS (SELECT 1 FROM states WHERE state<>'pass')
                AND NOT EXISTS (SELECT 1 FROM unclear) AND NOT EXISTS (SELECT 1 FROM foreign_one),
            EXISTS (SELECT 1 FROM words WHERE word='findings' AND NOT by_owner OR decision='sent_back'),
            EXISTS (SELECT 1 FROM words WHERE by_owner) AND NOT EXISTS (SELECT 1 FROM foreign_one),
            EXISTS (SELECT 1 FROM asked) AND NOT EXISTS (SELECT 1 FROM foreign_one),
            EXISTS (SELECT 1 FROM asked WHERE NOT is_clear UNION ALL SELECT 1 FROM unclear)"),
    )
    .bind(space)
    .bind(artifact)
    .bind(version)
    .fetch_one(&mut *tx)
    .await?;
    Ok(InOrchard {
        held: own || other.as_ref().is_some_and(|one| one.held),
        hold_unknown: other.is_some_and(|one| !one.held),
        checked,
        opposed,
        reviewed: if asked { !awaited } else { by_owner },
        awaited,
        place: place(tx, (space, artifact), version).await?.0,
    })
}

/// What the last look says, and nothing if that could not read it.
pub(crate) async fn says_now(
    tx: &mut SqliteConnection,
    space: &str,
    artifact: &str,
) -> Result<Values> {
    let (fields, readable): (String, bool) = sqlx::query_as(
        "SELECT fields, gone=0 AND why IS NULL AND read_at IS NOT NULL FROM artifacts
        WHERE space=? AND id=?",
    )
    .bind(space)
    .bind(artifact)
    .fetch_one(tx)
    .await?;
    match readable {
        true => values(&fields),
        false => Ok(Values::new()),
    }
}

/// What stops the owner's own tap: a hold, that nobody can tell whether there is one, or an open change
/// below.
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
    let now = says_now(tx, space, artifact).await?;
    let other = elsewhere(tx, space, artifact).await?;
    let held = match (held_there(kind.1.merge.as_ref(), &now), other) {
        (HeldThere::Yes, _) | (_, Some(HeldElsewhere { held: true, .. })) => Some(Refusal::Held),
        (HeldThere::Unknown, _) | (_, Some(_)) => Some(Refusal::HoldUnknown),
        (HeldThere::No | HeldThere::NoSuch, None) => None,
    };
    if held.is_some() {
        return Ok(held);
    }
    let version: String =
        sqlx::query_scalar("SELECT version FROM artifacts WHERE space=? AND id=?")
            .bind(space)
            .bind(artifact)
            .fetch_one(&mut *tx)
            .await?;
    let (place, title) = place(tx, (space, artifact), &version).await?;
    Ok((place == Place::OnOpen).then_some(Refusal::BelowNotMerged(title)))
}
