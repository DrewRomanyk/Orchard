//! A hold on the merge of one change, and what a merge needs that nobody taps for. The owner sets the one
//! of Orchard, and each reading says whether somebody holds it at its source. The rule is in
//! [`orchard_core::merging`], and decision 023 says why. Every start checks [`merge_gate`] in the write
//! that lets it proceed. Rules must also pass [`merging`].

use std::collections::BTreeMap;

use orchard_core::{
    artifact::{Look, Values},
    merging::{HeldThere, InOrchard, MergeOf, Merging, held_there},
    needs_person::{Action, orders_any_merge},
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
    /// One whose project was deleted has no title any more.
    pub on: Option<(String, Option<String>)>,
}

/// With this in a query, `?1` is the space and `?2` an artifact, and it is that one with everything else that is
/// the same change. Two kinds can know the same thing, and a hold on one
/// of them is one on the other. **What once named the same address stays the same change for good:** nobody can
/// tell which of the two went elsewhere since, so this holds too much rather than too little. See the view
/// `same_changes`. One that was deleted can be among them, and counts like any other one.
const SAME: &str =
    "(SELECT ?2 AS id UNION SELECT s.other FROM same_changes s WHERE s.space=?1 AND s.artifact=?2)";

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
    let found: Option<(i64, String, i64, String, Option<String>)> = sqlx::query_as(&format!(
        "SELECT n.number, n.by, n.at, n.artifact, o.title FROM needs_person n
        LEFT JOIN artifacts o ON o.space=n.space AND o.id=n.artifact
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

/// This one is or was held a moment ago, and with it everything that is the same change. Each of them keeps
/// what is there now, at itself and at the others. What was held is not merged by itself later either, so whoever
/// takes the hold away starts nothing. A look that began before now can have missed what came in the
/// meantime, so only a later one ends that. **What is on its way already does not go on either,** also if the hold
/// is over before its program asks.
async fn mark(tx: &mut SqliteConnection, space: &str, artifact: &str) -> Result<()> {
    let versions: Vec<(String, String)> = sqlx::query_as(&format!(
        "WITH these AS MATERIALIZED {SAME},
            live AS MATERIALIZED (SELECT a.id, a.version FROM these t
                CROSS JOIN artifacts a ON a.space=?1 AND a.id=t.id)
        SELECT id, '' FROM live UNION ALL SELECT id, version FROM live
        UNION ALL SELECT t.id, o.version FROM live t
            CROSS JOIN same_changes s ON s.space=?1 AND s.artifact=t.id
            CROSS JOIN artifacts o ON o.space=?1 AND o.id=s.other
            WHERE o.id IN (SELECT id FROM these)"
    ))
    .bind(space)
    .bind(artifact)
    .fetch_all(&mut *tx)
    .await?;
    remember(tx, space, versions).await?;
    for statement in [
        format!("UPDATE artifacts SET held_until=looks WHERE space=?1 AND id IN {SAME}"),
        format!(
            "UPDATE artifact_actions SET held=1
            WHERE space=?1 AND artifact IN {SAME} AND state='running'"
        ),
    ] {
        sqlx::query(&statement)
            .bind(space)
            .bind(artifact)
            .execute(&mut *tx)
            .await?;
    }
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
        true => changed_hold(tx, space, artifact).await,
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
    let all: Vec<(String, String, String, String)> =
        sqlx::query_as("SELECT space, id, kind, link FROM artifacts WHERE link IS NOT NULL
            UNION ALL SELECT a.space, a.id, a.kind, e.value FROM artifacts a, json_each(a.addresses) e")
            .fetch_all(&mut *tx)
            .await?;
    for (space, id, kind, link) in all {
        name(tx, &space, (&id, &kind), &link).await?;
    }
    Ok(())
}

/// Keeps that this one names this address. Gives whether it never did before.
async fn name(
    tx: &mut SqliteConnection,
    space: &str,
    (artifact, kind): (&str, &str),
    link: &str,
) -> Result<bool> {
    let done = sqlx::query(
        "INSERT OR IGNORE INTO artifact_addresses(space,artifact,kind,address) VALUES (?,?,?,?)",
    )
    .bind(space)
    .bind(artifact)
    .bind(mark_of_kind(kind))
    .bind(mark_of_link(link))
    .execute(tx)
    .await?;
    Ok(done.rows_affected() > 0)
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
    let is_back = comes_back(tx, space, (&mark_of_id(&kind, &theirs), artifact)).await?;
    let is_new = match link {
        Some(link) => name(tx, space, (artifact, &kind), &link).await?,
        None => false,
    };
    if !is_back && !is_new {
        return Ok(());
    }
    share(tx, space, artifact).await
}

async fn share(tx: &mut SqliteConnection, space: &str, artifact: &str) -> Result<()> {
    // It can be between two others now, so each of these hears from each that is the same change.
    let mut news: Vec<String> = sqlx::query_scalar(&format!(
        "INSERT OR IGNORE INTO held_versions(space,artifact,version)
        SELECT ?1, t.id, v.version FROM {SAME} i
            CROSS JOIN artifacts t ON t.space=?1 AND t.id=i.id
            CROSS JOIN same_changes s ON s.space=?1 AND s.artifact=t.id
            CROSS JOIN held_versions v ON v.space=?1 AND v.artifact=s.other
        RETURNING artifact"
    ))
    .bind(space)
    .bind(artifact)
    .fetch_all(&mut *tx)
    .await?;
    // What one of them does not know yet about the end of a hold, the others do not either. Nobody looks at a
    // deleted one, so that never knows.
    let unsure: Vec<String> = sqlx::query_scalar(&format!(
        "SELECT DISTINCT s.artifact FROM {SAME} i
            CROSS JOIN same_changes s ON s.space=?1 AND s.artifact=i.id
            CROSS JOIN held_versions v ON v.space=?1 AND v.artifact=s.other
            LEFT JOIN artifacts o ON o.space=?1 AND o.id=s.other
        WHERE o.id IS NULL OR o.held_until IS NOT NULL"
    ))
    .bind(space)
    .bind(artifact)
    .fetch_all(&mut *tx)
    .await?;
    news.extend(unsure);
    // Even two entries which already knew the same held commit can now learn of a
    // different hold. The old taps on either side no longer speak for both.
    let shared: bool = sqlx::query_scalar(&format!(
        "SELECT EXISTS(SELECT 1 FROM {SAME} s JOIN held_versions v ON v.space=?1 AND v.artifact=s.id
        WHERE s.id<>?2)"
    ))
    .bind(space)
    .bind(artifact)
    .fetch_one(&mut *tx)
    .await?;
    if !news.is_empty() || shared {
        changed_hold(tx, space, artifact).await?;
    }
    Ok(())
}

/// It is here again after its project was deleted, so what stayed of it is its own again. Gives whether there was
/// anything.
async fn comes_back(
    tx: &mut SqliteConnection,
    space: &str,
    (was, artifact): (&str, &str),
) -> Result<bool> {
    let mut rows = 0;
    for statement in [
        "UPDATE artifact_addresses SET artifact=?3 WHERE space=?1 AND artifact=?2",
        "UPDATE held_versions SET artifact=?3 WHERE space=?1 AND artifact=?2",
        "UPDATE needs_person SET artifact=?3 WHERE space=?1 AND artifact=?2 AND ended_at IS NULL",
        // Nobody looked at it since, so this version can have come while it was on hold.
        "UPDATE artifacts SET held_until=looks WHERE space=?1 AND id=?3 AND ?2=?2
            AND EXISTS (SELECT 1 FROM held_versions WHERE space=?1 AND artifact=?3)",
    ] {
        let done = sqlx::query(statement).bind(space).bind(was).bind(artifact);
        rows += done.execute(&mut *tx).await?.rows_affected();
        if rows == 0 && statement.contains("held_versions SET") {
            return Ok(false);
        }
    }
    Ok(true)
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

/// These go with their project. **Each that was ever held, or that is the same change as one that stays, goes on
/// counting for the others,** under a hash instead of its ID. So nothing that holds something now holds less or more
/// afterwards. The others leave nothing.
pub(crate) async fn forget(tx: &mut SqliteConnection, space: &str, leaving: &str) -> Result<()> {
    let stay: Vec<(String, String, String)> = sqlx::query_as(
        "SELECT g.id, g.kind, g.theirs FROM json_each(?2) l
            CROSS JOIN artifacts g ON g.space=?1 AND g.id=l.value
        WHERE EXISTS (SELECT 1 FROM held_versions v WHERE v.space=?1 AND v.artifact=g.id)
        OR EXISTS (SELECT 1 FROM same_changes s WHERE s.space=?1 AND s.artifact=g.id
            AND s.other NOT IN (SELECT value FROM json_each(?2)))",
    )
    .bind(space)
    .bind(leaving)
    .fetch_all(&mut *tx)
    .await?;
    let marks: BTreeMap<String, String> = (stay.into_iter())
        .map(|(id, kind, theirs)| (id, mark_of_id(&kind, &theirs)))
        .collect();
    let addresses: Vec<(String, String, String)> = sqlx::query_as(
        "DELETE FROM artifact_addresses WHERE space=? AND artifact IN (SELECT value FROM json_each(?))
        RETURNING artifact, kind, address",
    )
    .bind(space)
    .bind(leaving)
    .fetch_all(&mut *tx)
    .await?;
    let addresses =
        (addresses.iter()).filter_map(|(id, kind, at)| Some((marks.get(id)?, kind, at)));
    sqlx::query(
        "INSERT INTO artifact_addresses(space,artifact,kind,address)
        SELECT ?, value->>0, value->>1, value->>2 FROM json_each(?)",
    )
    .bind(space)
    .bind(json(&addresses.collect::<Vec<_>>()))
    .execute(&mut *tx)
    .await?;
    for (id, mark) in &marks {
        sqlx::query("UPDATE held_versions SET artifact=? WHERE space=? AND artifact=?")
            .bind(mark)
            .bind(space)
            .bind(id)
            .execute(&mut *tx)
            .await?;
    }
    let holds: Vec<(i64, String)> = sqlx::query_as(
        "SELECT number, artifact FROM needs_person WHERE space=? AND ended_at IS NULL
        AND artifact IN (SELECT value FROM json_each(?))",
    )
    .bind(space)
    .bind(leaving)
    .fetch_all(&mut *tx)
    .await?;
    for (number, id) in holds {
        sqlx::query("UPDATE needs_person SET artifact=? WHERE space=? AND number=?")
            .bind(marks.get(&id))
            .bind(space)
            .bind(number)
            .execute(&mut *tx)
            .await?;
    }
    // No key leads from a hold to its artifact, because the column came later.
    sqlx::query(
        "DELETE FROM needs_person WHERE space=? AND artifact IN (SELECT value FROM json_each(?))",
    )
    .bind(space)
    .bind(leaving)
    .execute(tx)
    .await?;
    Ok(())
}

/// The same for all of a kind.
fn mark_of_kind(kind: &str) -> String {
    mark_of_id("kind", kind)
}

fn mark_of_version(version: &str) -> String {
    format!("deleted {}", mark_of_id("version", version))
}

async fn remember(
    tx: &mut SqliteConnection,
    space: &str,
    versions: Vec<(String, String)>,
) -> Result<()> {
    if versions.is_empty() {
        return Ok(());
    }
    let marks: Vec<_> = versions
        .into_iter()
        .map(|(id, version)| (id, mark_of_version(&version)))
        .collect();
    sqlx::query(
        "INSERT OR IGNORE INTO held_versions(space,artifact,version)
        SELECT ?,value->>0,value->>1 FROM json_each(?)",
    )
    .bind(space)
    .bind(json(&marks))
    .execute(tx)
    .await?;
    Ok(())
}

/// A tap may still be waiting for a look, without an action row. Give the page a new reading
/// even when the commit stayed the same. No tap or draft approval from before it can count.
async fn changed_hold(tx: &mut SqliteConnection, space: &str, artifact: &str) -> Result<()> {
    for sql in [
        format!(
            "UPDATE artifacts SET merge_after=reading+1, reading=reading+1 WHERE space=?1 AND id IN {SAME}"
        ),
        format!(
            "UPDATE draft_yeses SET ended='held' WHERE space=?1 AND artifact IN {SAME} AND ended IS NULL"
        ),
    ] {
        sqlx::query(&sql)
            .bind(space)
            .bind(artifact)
            .execute(&mut *tx)
            .await?;
    }
    mark(tx, space, artifact).await
}

/// Every answer that can tell Orchard about a held commit, even if it cannot be kept as a reading.
pub enum Observation<'a> {
    Reading(&'a Look, Option<&'a MergeOf>),
    Held(Option<&'a str>),
}

pub(crate) async fn observe(
    tx: &mut SqliteConnection,
    space: &str,
    artifact: &str,
    answer: Observation<'_>,
) -> Result<()> {
    let (label, version) = match answer {
        Observation::Held(version) => (true, version),
        Observation::Reading(look, merge) => {
            if let Some(link) = &look.link {
                let kind: String =
                    sqlx::query_scalar("SELECT kind FROM artifacts WHERE space=? AND id=?")
                        .bind(space)
                        .bind(artifact)
                        .fetch_one(&mut *tx)
                        .await?;
                if name(tx, space, (artifact, &kind), link).await? {
                    share(tx, space, artifact).await?;
                }
            }
            (
                held_there(merge, &look.reading.fields) == HeldThere::Yes,
                Some(look.reading.version.as_str()),
            )
        }
    };
    if label && !at_source(tx, space, artifact).await? {
        sqlx::query("UPDATE artifacts SET hold='yes' WHERE space=? AND id=?")
            .bind(space)
            .bind(artifact)
            .execute(&mut *tx)
            .await?;
        changed_hold(tx, space, artifact).await?;
    }
    let Some(version) = version else {
        return Ok(());
    };
    // A hold just lifted still covers the first answer that could have crossed its end.
    let covered: bool = sqlx::query_scalar(&format!(
        "SELECT EXISTS(SELECT 1 FROM {SAME} t JOIN artifacts o ON o.space=?1 AND o.id=t.id
            WHERE t.id=?2 AND (o.hold='yes' OR o.held_until IS NOT NULL)
                OR o.hold='yes' AND o.gone=0 AND {STILL_READ})
        OR EXISTS(SELECT 1 FROM needs_person WHERE space=?1 AND artifact IN {SAME} AND ended_at IS NULL)"
    )).bind(space).bind(artifact).fetch_one(&mut *tx).await?;
    if covered {
        let versions = sqlx::query_as(&format!("SELECT id, ?3 FROM {SAME}"))
            .bind(space)
            .bind(artifact)
            .bind(version)
            .fetch_all(&mut *tx)
            .await?;
        remember(tx, space, versions).await?;
    }
    Ok(())
}

impl Store {
    /// Record a hold before any other question can replace this answer.
    pub async fn observe_merge(
        &self,
        space: &str,
        artifact: &str,
        answer: Observation<'_>,
    ) -> Result<()> {
        let mut tx = self.write().await?;
        observe(&mut tx, space, artifact, answer).await?;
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
                changed_hold(&mut tx, tap.space, artifact).await?;
                keep_hold(&mut tx, tap.space, artifact, (tap.owner, now)).await?
            }
        };

        tap.record(&mut tx, &what, &number.to_string(), None)
            .await?;
        tx.commit().await?;
        Ok(Tapped::Done(number))
    }

    /// The hold with this number ends. If the owner set it anew since, that is another number, so an old
    /// page loosens nothing. **This merges nothing:** what is there now waits for a tap.
    ///
    /// If it was set on something else that is the same change, it ends there. Another hold that counts here too
    /// goes on.
    pub async fn end_hold(&self, tap: Tap<'_>, artifact: &str, number: i64) -> Result<Tapped<()>> {
        let what = json(&("end the hold", artifact, number));
        let mut tx = self.write().await?;
        if let Some(earlier) = tap.earlier(&mut tx, &what, Touches::NoWork).await? {
            return Ok(earlier.into());
        }
        let now = tick(&mut tx).await?;
        let there: Option<String> = sqlx::query_scalar(&format!(
            "UPDATE needs_person SET ended_at=?4, ended_by=?5
            WHERE space=?1 AND number=?3 AND ended_at IS NULL AND artifact IN {SAME} RETURNING artifact"
        ))
        .bind(tap.space)
        .bind(artifact)
        .bind(number)
        .bind(now)
        .bind(tap.owner)
        .fetch_optional(&mut *tx)
        .await?;
        let Some(there) = there else {
            return Ok(Refusal::Outdated.into());
        };
        changed_hold(&mut tx, tap.space, &there).await?;

        tap.record(&mut tx, &what, &number.to_string(), None)
            .await?;
        tx.commit().await?;
        Ok(Tapped::Done(()))
    }
}

/// Marks for each hold that counts here what that one holds. This one can be between it and a third one that
/// the hold says nothing about. Gives whether there is any.
async fn mark_what_holds(tx: &mut SqliteConnection, space: &str, artifact: &str) -> Result<bool> {
    let holding: Vec<String> = sqlx::query_scalar(&format!(
        "SELECT n.artifact FROM needs_person n
            WHERE n.space=?1 AND n.ended_at IS NULL AND n.artifact IN {SAME}
        UNION SELECT o.id FROM artifacts o WHERE o.space=?1 AND o.id<>?2 AND o.id IN {SAME}
            AND o.hold='yes' AND o.gone=0 AND {STILL_READ}"
    ))
    .bind(space)
    .bind(artifact)
    .fetch_all(&mut *tx)
    .await?;
    for one in &holding {
        mark(tx, space, one).await?;
    }
    Ok(!holding.is_empty())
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
    // Also if it was held a moment ago: this version can have come in between.
    let changed = was != (says == "yes");
    if changed {
        changed_hold(tx, space, artifact).await?;
    } else if was {
        mark(tx, space, artifact).await?;
    }
    if mark_what_holds(tx, space, artifact).await? || says == "yes" {
        return Ok(());
    }
    // The first look that began after the end is the last one that has something to mark. Another one of the same
    // change that did not look since hears of it, because it may never see this version itself.
    let versions: Vec<(String, String)> = sqlx::query_as(&format!(
        "SELECT t.id, a.version FROM artifacts a CROSS JOIN artifacts t ON t.space=?1 AND t.id IN {SAME}
        WHERE a.space=?1 AND a.id=?2 AND a.held_until IS NOT NULL AND t.held_until IS NOT NULL"
    ))
    .bind(space)
    .bind(artifact)
    .fetch_all(&mut *tx)
    .await?;
    remember(tx, space, versions).await?;
    sqlx::query("UPDATE artifacts SET held_until=NULL WHERE space=? AND id=? AND ?")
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
        "SELECT EXISTS (SELECT 1 FROM held_versions WHERE space=? AND artifact=? AND version=?)",
    )
    .bind(space)
    .bind(artifact)
    .bind(mark_of_version(version))
    .fetch_one(tx)
    .await
}

/// A final check or an intermediate reading can be newer than the fields on file.
async fn at_source(tx: &mut SqliteConnection, space: &str, artifact: &str) -> Result<bool> {
    sqlx::query_scalar("SELECT hold IS 'yes' FROM artifacts WHERE space=? AND id=?")
        .bind(space)
        .bind(artifact)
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

/// The commit that still counts for the change. A newer sending or another push gives no right.
pub(crate) const AS_SENT: &str = "s.state='opened' AND s.later IS NULL AND s.as_sent=1";

/// Orchard sends exactly the files of a result, so what is known about those holds for that commit.
async fn in_orchard(
    tx: &mut SqliteConnection,
    (space, artifact): (&str, &str),
    version: &str,
) -> Result<InOrchard> {
    let own =
        hold_on(tx, space, artifact).await?.is_some() || at_source(tx, space, artifact).await?;
    let other = elsewhere(tx, space, artifact).await?;
    let (checked, opposed, by_owner, asked, awaited): (bool, bool, bool, bool, bool) = sqlx::query_as(&format!(
        "WITH matching AS (SELECT s.task,s.line,s.files,s.artifact=?2 AS here FROM sendings s
                WHERE s.space=?1 AND s.commit_id=?3 AND ?3<>'' AND {AS_SENT}),
            sent AS (SELECT DISTINCT task,line,files FROM matching WHERE here
                OR NOT EXISTS (SELECT 1 FROM matching WHERE here)),
            -- Unidentified commits can carry objections but never approval or passing checks.
            unclear AS (SELECT 1 WHERE (SELECT count(DISTINCT line) FROM sent)>1
                OR EXISTS (SELECT 1 FROM changes_of_artifacts c WHERE c.space=?1 AND c.artifact=?2
                    AND NOT EXISTS (SELECT 1 FROM matching m WHERE m.line=c.line))),
            foreign_one AS (SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM matching WHERE here)),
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
            EXISTS (SELECT 1 FROM asked WHERE NOT is_clear UNION ALL SELECT 1 FROM unclear)"
    ))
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

/// A tap can wait for a look, a program can wait for its turn and a rule may have prepared different input.
pub(crate) enum MergeBy<'a> {
    Tap {
        reading: i64,
        after: i64,
        ends_draft: bool,
    },
    Running {
        held: bool,
    },
    Rule(&'a str),
}

/// The last check on the actual action and input, inside the write that permits them.
pub(crate) async fn merge_gate(
    tx: &mut SqliteConnection,
    (space, artifact): (&str, &str),
    kind: (&str, &OfKind),
    (action, says): (&str, &Values),
    by: MergeBy<'_>,
) -> Result<Option<Refusal>> {
    if let MergeBy::Tap {
        reading,
        after,
        ends_draft: true,
    } = by
        && reading < after
    {
        return Ok(Some(Refusal::Outdated));
    }
    if !merges(kind, action, says) {
        return Ok(None);
    }
    if hold_on(tx, space, artifact).await?.is_some() || at_source(tx, space, artifact).await? {
        return Ok(Some(Refusal::Held));
    }
    let now = says_now(tx, space, artifact).await?;
    let other = elsewhere(tx, space, artifact).await?;
    let held = match (held_there(kind.1.merge.as_ref(), &now), other) {
        (HeldThere::Yes, _) | (_, Some(HeldElsewhere { held: true, .. })) => Some(Refusal::Held),
        (HeldThere::Unknown, _) | (_, Some(_)) => Some(Refusal::HoldUnknown),
        (HeldThere::No | HeldThere::NoSuch, None) => match by {
            MergeBy::Running { held: true } => Some(Refusal::Held),
            MergeBy::Tap { reading, after, .. } if reading < after => Some(Refusal::Outdated),
            MergeBy::Rule(version) if was_held(tx, space, artifact, version).await? => {
                Some(Refusal::Held)
            }
            _ => None,
        },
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
    Ok(place.stops_tap().then_some(Refusal::BelowNotMerged(title)))
}

impl Store {
    /// A queue can be known to just one of the kinds. The last reading still counts if
    /// its source could not be reached since.
    pub async fn merge_sources(
        &self,
        space: &str,
        artifact: &str,
    ) -> Result<Vec<(String, Option<String>, Values)>> {
        let sources: Vec<(String, Option<String>, String)> = sqlx::query_as(&format!(
            "SELECT kind,link,fields FROM artifacts WHERE space=?1 AND id IN {SAME} AND gone=0
            ORDER BY link IS NULL, id<>?2, id"
        ))
        .bind(space)
        .bind(artifact)
        .fetch_all(&self.0)
        .await?;
        sources
            .into_iter()
            .map(|(kind, link, fields)| Ok((kind, link, values(&fields)?)))
            .collect()
    }

    /// The page shows only recent actions. An earlier request can still merge a change outside Orchard.
    pub async fn merge_under_way(
        &self,
        space: &str,
        artifact: &str,
        kind: (&str, &OfKind),
    ) -> Result<bool> {
        let sql = format!(
            "SELECT x.action,coalesce(x.runs,x.action),x.input,x.version,iif(x.artifact=?2,NULL,a.kind),
                x.state='did' AND x.version<>a.version,
                EXISTS (SELECT 1 FROM json_each(x.does) d WHERE d.value='merge')
            FROM artifact_actions x
            JOIN artifacts a ON a.space=x.space AND a.id=x.artifact
            LEFT JOIN action_requests r ON r.space=x.space AND r.action=x.id
            WHERE x.space=?1 AND x.artifact IN {SAME} AND (x.state IN ('running','unsure','did')
                OR x.state='asked' AND coalesce(r.state,'') NOT IN ('failed','happened'))"
        );
        type Row = (String, String, String, String, Option<String>, bool, bool);
        let actions: Vec<Row> = sqlx::query_as(&sql)
            .bind(space)
            .bind(artifact)
            .fetch_all(&self.0)
            .await?;
        for (action, runs, input, sent, other, older, recorded) in actions {
            let input = values(&input)?;
            // Earlier versions recorded effects only for proposals. Never apply this type's overrides to another.
            let bare = OfKind::default();
            let kind = other.as_deref().map_or(kind, |name| (name, &bare));
            if (!older || orders_any_merge(&input, &sent))
                && (recorded || merges(kind, &action, &input) || merges(kind, &runs, &input))
            {
                return Ok(true);
            }
        }
        Ok(false)
    }
}
