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
    values::json,
};

/// What the owner said in Orchard.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct HoldView {
    pub number: i64,
    pub by: String,
    /// On the one clock.
    pub at: i64,
    /// The ID and the title of the artifact on which they set it, if that is another one that is the same change.
    pub on: Option<(String, String)>,
}

/// With this in a query, `?1` is the space and `?2` an artifact, and it is that one alone.
const ITSELF: &str = "(?2)";

/// The same with everything else that is the same change. Two kinds can know the same thing, and a hold on one
/// of them is one on the other. **What once named the same address stays the same change for good:** nobody can
/// tell which of the two went elsewhere since, so this holds too much rather than too little. See the view
/// `same_changes`.
const SAME: &str =
    "(SELECT ?2 UNION ALL SELECT s.other FROM same_changes s WHERE s.space=?1 AND s.artifact=?2)";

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
    /// Somebody holds it. Otherwise it cannot tell.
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

/// The hold of the owner that counts here, first the one on exactly this artifact.
async fn hold_on(
    tx: &mut SqliteConnection,
    space: &str,
    artifact: &str,
) -> Result<Option<HoldView>> {
    let found: Option<(i64, String, i64, String, String)> = sqlx::query_as(&format!(
        "SELECT n.number, n.by, n.at, o.id, o.title FROM needs_person n
        JOIN artifacts o ON o.space=n.space AND o.id=n.artifact
        WHERE n.space=?1 AND n.ended_at IS NULL AND n.artifact IN {SAME}
        ORDER BY n.artifact<>?2, n.number LIMIT 1"
    ))
    .bind(space)
    .bind(artifact)
    .fetch_optional(tx)
    .await?;
    Ok(found.map(|(number, by, at, id, title)| HoldView {
        number,
        by,
        at,
        on: (id != artifact).then_some((id, title)),
    }))
}

async fn own_hold(
    tx: &mut SqliteConnection,
    space: &str,
    artifact: &str,
) -> Result<Option<HoldView>> {
    let hold = hold_on(tx, space, artifact).await?;
    Ok(hold.filter(|hold| hold.on.is_none()))
}

/// The versions that were held, with the one that is there now and the one of `?2`, which is on hold.
const WITH_THIS: &str = "(SELECT json_group_array(value) FROM (
    SELECT value FROM json_each(artifacts.held_versions)
    UNION SELECT v.version FROM artifacts v
        WHERE v.space=?1 AND v.id IN (artifacts.id,?2) AND v.version<>''))";

/// With this in a query, `g` is an artifact that was held at any time. Two kinds can call the same version by
/// different names, so for one that comes later this counts and not which version it was.
const EVER_HELD: &str = "(g.held_until IS NOT NULL OR g.held_versions<>'[]')";

/// What was held is not merged by itself later either, so whoever takes the hold away starts nothing. A
/// look that began before now can have missed what came in the meantime, so only a later one ends that. **What
/// is on its way already does not go on either,** also if the hold is over before its program asks.
async fn mark(tx: &mut SqliteConnection, space: &str, artifact: &str) -> Result<()> {
    mark_in(tx, SAME, space, artifact).await
}

async fn mark_in(
    tx: &mut SqliteConnection,
    these: &'static str,
    space: &str,
    artifact: &str,
) -> Result<()> {
    sqlx::query(&format!(
        "UPDATE artifacts SET held_until=looks, held_versions={WITH_THIS}
        WHERE space=?1 AND id IN {these}"
    ))
    .bind(space)
    .bind(artifact)
    .execute(&mut *tx)
    .await?;
    sqlx::query(&format!(
        "UPDATE artifact_actions SET held=1
        WHERE space=?1 AND artifact IN {these} AND state='running'"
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

/// The addresses of all that was there before Orchard kept them.
pub(crate) async fn addresses_so_far(tx: &mut SqliteConnection) -> Result<()> {
    let all: Vec<(String, String, String)> =
        sqlx::query_as("SELECT space, id, link FROM artifacts WHERE link IS NOT NULL")
            .fetch_all(&mut *tx)
            .await?;
    for (space, id, link) in all {
        name(tx, &space, &id, &[mark_of_link(&link)]).await?;
    }
    Ok(())
}

/// Keeps that this one names these addresses. Gives those that it never named before.
async fn name(
    tx: &mut SqliteConnection,
    space: &str,
    artifact: &str,
    addresses: &[String],
) -> Result<Vec<String>> {
    sqlx::query_scalar(
        "INSERT OR IGNORE INTO artifact_addresses(space,artifact,address)
        SELECT ?, ?, value FROM json_each(?) WHERE true RETURNING address",
    )
    .bind(space)
    .bind(artifact)
    .bind(json(&addresses))
    .fetch_all(tx)
    .await
}

/// Takes in what this one is called and where it is now, as soon as Orchard hears of it and with each look. So
/// it finds what else is the same change, and what is known of it from a project that was deleted.
pub(crate) async fn meet(tx: &mut SqliteConnection, space: &str, artifact: &str) -> Result<()> {
    let (kind, theirs, link): (String, String, Option<String>) =
        sqlx::query_as("SELECT kind, theirs, link FROM artifacts WHERE space=? AND id=?")
            .bind(space)
            .bind(artifact)
            .fetch_one(&mut *tx)
            .await?;
    let mut addresses: Vec<String> = link.iter().map(|link| mark_of_link(link)).collect();
    let own: Option<(Option<String>, i64, String, String)> = sqlx::query_as(
        "DELETE FROM holds_known WHERE space=? AND id=? RETURNING by, at, versions, addresses",
    )
    .bind(space)
    .bind(mark_of_id(&kind, &theirs))
    .fetch_optional(&mut *tx)
    .await?;
    if let Some((by, at, versions, before)) = own {
        addresses.extend(serde_json::from_str::<Vec<String>>(&before).unwrap_or_default());
        take(tx, (space, artifact), (by.as_deref(), at), &versions).await?;
    }
    let new = name(tx, space, artifact, &addresses).await?;
    if new.is_empty() {
        return Ok(());
    }
    // That one may come back too and still finds its own, so this stays.
    let known: Vec<(Option<String>, i64, String)> = sqlx::query_as(
        "SELECT by, at, versions FROM holds_known k WHERE space=? AND EXISTS (SELECT 1
            FROM json_each(k.addresses) a JOIN json_each(?) n ON n.value=a.value) ORDER BY at",
    )
    .bind(space)
    .bind(json(&new))
    .fetch_all(&mut *tx)
    .await?;
    for (by, at, versions) in known {
        take(tx, (space, artifact), (by.as_deref(), at), &versions).await?;
    }
    // What one of them does not know yet about the end of a hold, the others do not either.
    for (hears, knows) in [(SAME, ITSELF), (ITSELF, SAME)] {
        sqlx::query(&format!(
            "WITH known AS (SELECT g.held_versions FROM artifacts g
                WHERE g.space=?1 AND g.id IN {knows} AND {EVER_HELD})
            UPDATE artifacts SET held_until=coalesce(held_until,looks),
                held_versions=(SELECT json_group_array(value) FROM (
                    SELECT value FROM json_each(artifacts.held_versions)
                    UNION SELECT v.value FROM known k, json_each(k.held_versions) v))
            WHERE space=?1 AND id IN {hears} AND EXISTS (SELECT 1 FROM known)"
        ))
        .bind(space)
        .bind(artifact)
        .execute(&mut *tx)
        .await?;
    }
    Ok(())
}

/// The same change is here again after its project was deleted. The hold of the owner that nobody ended still
/// counts, and what was held waits for a tap.
async fn take(
    tx: &mut SqliteConnection,
    (space, artifact): (&str, &str),
    (by, at): (Option<&str>, i64),
    versions: &str,
) -> Result<()> {
    if let Some(by) = by
        && own_hold(tx, space, artifact).await?.is_none()
    {
        keep_hold(tx, space, artifact, (by, at)).await?;
    }
    sqlx::query(
        "UPDATE artifacts SET held_versions=(SELECT json_group_array(value) FROM (
            SELECT value FROM json_each(artifacts.held_versions) UNION SELECT value FROM json_each(?3)))
        WHERE space=?1 AND id=?2",
    )
    .bind(space)
    .bind(artifact)
    .bind(versions)
    .execute(&mut *tx)
    .await?;
    mark(tx, space, artifact).await
}

/// `at` says which hold it is, because no other one began at the same time. Something else can have the same
/// one only if that came from here.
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

/// These go with their project. What else is the same change gets the hold of the owner and what was held, and
/// where each of them was.
pub(crate) async fn hand_over(tx: &mut SqliteConnection, space: &str, leaving: &str) -> Result<()> {
    // Each one that leaves, with each that stays and is the same change.
    const PAIRS: &str = "(SELECT artifact AS gone, other AS stays FROM same_changes WHERE space=?1
        AND artifact IN (SELECT value FROM json_each(?2))
        AND other NOT IN (SELECT value FROM json_each(?2)))";
    keep_known(tx, space, leaving).await?;
    for statement in [
        format!(
            "UPDATE artifacts SET held_until=looks, held_versions=(SELECT json_group_array(value)
                FROM (SELECT value FROM json_each(artifacts.held_versions)
                    UNION SELECT v.value FROM {PAIRS} p JOIN artifacts g ON g.space=?1 AND g.id=p.gone,
                        json_each(g.held_versions) v WHERE p.stays=artifacts.id))
            WHERE space=?1 AND id IN (SELECT p.stays FROM {PAIRS} p JOIN artifacts g
                ON g.space=?1 AND g.id=p.gone WHERE g.hold IS 'yes' OR {EVER_HELD})"
        ),
        format!(
            "INSERT OR IGNORE INTO needs_person(space,artifact,action,at,by)
            SELECT n.space, p.stays, n.action, n.at, n.by FROM needs_person n JOIN {PAIRS} p
                ON p.gone=n.artifact WHERE n.space=?1 AND n.ended_at IS NULL ORDER BY n.number"
        ),
        // Last, because this says what is the same change.
        format!(
            "INSERT OR IGNORE INTO artifact_addresses(space,artifact,address)
            SELECT a.space, p.stays, a.address FROM {PAIRS} p JOIN artifact_addresses a
                ON a.space=?1 AND a.artifact=p.gone"
        ),
    ] {
        sqlx::query(&statement)
            .bind(space)
            .bind(leaving)
            .execute(&mut *tx)
            .await?;
    }
    Ok(())
}

/// If one of them comes back, it begins as it was.
async fn keep_known(tx: &mut SqliteConnection, space: &str, leaving: &str) -> Result<()> {
    let gone: Vec<(String, String, String, String, String)> = sqlx::query_as(&format!(
        "SELECT g.id, g.kind, g.theirs, g.held_versions, (SELECT json_group_array(a.address)
            FROM artifact_addresses a WHERE a.space=g.space AND a.artifact=g.id) FROM artifacts g
        WHERE g.space=?1 AND g.id IN (SELECT value FROM json_each(?2)) AND (g.hold IS 'yes' OR {EVER_HELD})"
    ))
    .bind(space)
    .bind(leaving)
    .fetch_all(&mut *tx)
    .await?;
    for (id, kind, theirs, versions, addresses) in gone {
        let (by, at) = match own_hold(tx, space, &id).await? {
            Some(hold) => (Some(hold.by), hold.at),
            None => (None, tick(tx).await?),
        };
        let versions: Vec<String> = serde_json::from_str(&versions).unwrap_or_default();
        let versions: Vec<_> = versions.iter().map(|one| mark_of_version(one)).collect();
        sqlx::query(
            "INSERT OR REPLACE INTO holds_known(space,id,kind,by,at,versions,addresses)
            VALUES (?,?,?,?,?,?,?)",
        )
        .bind(space)
        .bind(mark_of_id(&kind, &theirs))
        .bind(mark_of_kind(&kind))
        .bind(by)
        .bind(at)
        .bind(json(&versions))
        .bind(addresses)
        .execute(&mut *tx)
        .await?;
    }
    Ok(())
}

/// The same for all of a kind.
fn mark_of_kind(kind: &str) -> String {
    mark_of_id("kind", kind)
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

    /// The hold of the owner that counts for this one, if there is one.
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
        let number = match own_hold(&mut tx, tap.space, artifact).await? {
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
    ///
    /// If it was set on something else that is the same change, it ends there. So does what came from that where
    /// its project was deleted, but not on another one of the same kind, because that is another change.
    pub async fn end_hold(&self, tap: Tap<'_>, artifact: &str, number: i64) -> Result<Tapped<()>> {
        let what = json(&("end the hold", artifact, number));
        let mut tx = self.write().await?;
        if let Some(earlier) = tap.earlier(&mut tx, &what, Touches::NoWork).await? {
            return Ok(earlier.into());
        }
        let now = tick(&mut tx).await?;
        let there: Option<(String, i64, String, String)> = sqlx::query_as(&format!(
            "SELECT o.id, n.at, o.kind, o.theirs FROM needs_person n
            JOIN artifacts o ON o.space=n.space AND o.id=n.artifact
            WHERE n.space=?1 AND n.number=?3 AND n.ended_at IS NULL AND n.artifact IN {SAME}"
        ))
        .bind(tap.space)
        .bind(artifact)
        .bind(number)
        .fetch_optional(&mut *tx)
        .await?;
        let Some((there, at, kind, theirs)) = there else {
            return Ok(Refusal::Outdated.into());
        };
        let ended: Vec<String> = sqlx::query_scalar(
            "UPDATE needs_person SET ended_at=?3, ended_by=?4 WHERE space=?1 AND ended_at IS NULL
            AND at=?5 AND (artifact=?2 OR artifact IN
                (SELECT o.id FROM artifacts o WHERE o.space=?1 AND o.kind<>?6))
            RETURNING artifact",
        )
        .bind(tap.space)
        .bind(&there)
        .bind(now)
        .bind(tap.owner)
        .bind(at)
        .bind(&kind)
        .fetch_all(&mut *tx)
        .await?;
        for one in ended {
            mark(&mut tx, tap.space, &one).await?;
        }
        sqlx::query("UPDATE holds_known SET by=NULL WHERE space=? AND at=? AND (id=? OR kind<>?)")
            .bind(tap.space)
            .bind(at)
            .bind(mark_of_id(&kind, &theirs))
            .bind(mark_of_kind(&kind))
            .execute(&mut *tx)
            .await?;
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
    let own = hold_on(tx, space, artifact).await?;
    let here = says == "yes" || own.as_ref().is_some_and(|own| own.on.is_none());
    // Also if it was held a moment ago: this version can have come in between.
    if was || here {
        mark(tx, space, artifact).await?;
    }
    if here {
        return Ok(());
    }
    if own.is_some() || (elsewhere(tx, space, artifact).await?).is_some_and(|one| one.held) {
        // Whatever holds that one says nothing about a third one that is only the same as this.
        return mark_in(tx, ITSELF, space, artifact).await;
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

/// Whether exactly this version was held at any time, wherever Orchard saw that. Then only a tap merges it.
pub(crate) async fn was_held(
    tx: &mut SqliteConnection,
    space: &str,
    artifact: &str,
    version: &str,
) -> Result<bool> {
    sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM artifacts a, json_each(a.held_versions) v
            WHERE a.space=? AND a.id=? AND v.value IN (?,?))",
    )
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
            known AS (SELECT line FROM changes_of_artifacts WHERE space=?1 AND artifact=?2
                UNION ALL SELECT line FROM linked_changes WHERE space=?1 AND artifact=?2),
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
