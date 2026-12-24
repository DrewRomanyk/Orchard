//! What the owner approved to start by itself. See [`orchard_core::beforehand`].

use std::collections::{BTreeMap, BTreeSet};

use orchard_core::{
    AccountKind, Disposition, Pace, RoutePolicy, Trigger,
    beforehand::{Ended, Since, ended},
    handoff::Blocked,
    phase::Status,
};
use sqlx::{Result, Row, SqliteConnection};

use crate::{
    Store,
    board::tick,
    commands::{Refusal, Tap, Tapped, Touches},
    pauses::{For, pace},
    projects::{dispatch, kind_named},
    read::{limits, lines},
    tasks::project_of,
    values::json,
    workers::{Asks, Handed, Order, first_worker},
};

/// Which phases start by themselves, and where.
#[derive(Clone, Copy, Debug)]
pub struct ByItself<'a> {
    pub account: &'a str,
    /// By ID, in any order. None of them had a worker yet.
    pub phases: &'a [String],
    /// The Host's policy for the account.
    pub policy: RoutePolicy,
    /// Who is signed in to the tool, in a form that shows nobody. `None` if it does not say.
    pub signed_in: Option<&'a str>,
    /// The newest approval that the page knew.
    pub before: StartsShown,
    /// Each of them asks its tool for this.
    pub asks: &'a Asks,
}

/// The newest approval when the page was made: its number and whether it still held, also if nothing
/// of it was left to show. If there never was one, 0 and false. A pair never comes back, because the
/// number only goes up and an approval that ended stays ended.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct StartsShown {
    pub number: i64,
    pub holds: bool,
}

/// The same for a task whose design is approved already, with what was on screen.
#[derive(Clone, Copy, Debug)]
pub struct StartsByItself<'a> {
    pub starts: ByItself<'a>,
    /// The newest approval.
    pub publication: i64,
    /// The newest revision, which can be another one than the approved one.
    pub newest: i64,
    /// See [`crate::PlanView::version`].
    pub plan: i64,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct StartsView {
    pub number: i64,
    pub account: String,
    pub by: String,
    /// In Unix milliseconds.
    pub at: i64,
    /// The phases that it names and that had no worker yet.
    pub phases: Vec<String>,
    pub asks: Asks,
    pub ended: Option<Ended>,
    /// What starts when, or why nothing does any more.
    pub says: String,
}

/// A phase that may start now, because the owner approved it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ToStart {
    pub task: String,
    pub phase: String,
    pub account: String,
    pub asks: Asks,
    /// The account reached its usage limit, and that is not over yet.
    pub limited: bool,
    /// The number of that approval, and when it was given in Unix milliseconds.
    pub approval: i64,
    pub at: i64,
    /// Whom it was given for, see [`ByItself::signed_in`].
    pub signed_in: Option<String>,
}

/// The newest one of a task.
#[derive(Clone)]
pub(crate) struct Beforehand {
    pub number: i64,
    pub account: String,
    pub name: String,
    pub kind: AccountKind,
    pub by: String,
    pub at: i64,
    pub ended: Option<Ended>,
    pub signed_in: Option<String>,
    /// One of its phases that works now.
    pub working: Option<String>,
    /// The account has a budget. The owner can take that back after the approval.
    pub may_spend: bool,
    pub asks: Asks,
    /// Those that had no worker yet, each with its position, in order.
    pub phases: Vec<(String, u32)>,
}

impl Beforehand {
    pub fn shown(&self) -> StartsShown {
        StartsShown {
            number: self.number,
            holds: self.ended.is_none(),
        }
    }
}

impl Store {
    /// The owner approves that phases of a task start by themselves. It takes the place of an
    /// earlier one. Gives its number.
    pub async fn start_by_itself(
        &self,
        tap: Tap<'_>,
        task: &str,
        shown: StartsByItself<'_>,
    ) -> Result<Tapped<i64>> {
        let space = tap.space;
        let what = json(&(
            ("start by itself", task, named(shown.starts)),
            (shown.publication, shown.newest, shown.plan),
        ));
        let what = shown.starts.asks.with(what);
        let mut tx = self.write().await?;
        if let Some(earlier) = tap.earlier(&mut tx, &what, Touches::Task(task)).await? {
            return Ok(earlier.into());
        }
        let Some(project) = project_of(&mut tx, space, task).await? else {
            return Ok(Refusal::Missing.into());
        };
        let now: (i64, i64, i64) = sqlx::query_as(
            "SELECT (SELECT coalesce(max(number),0) FROM publications WHERE space=?1 AND task=?2),
            (SELECT max(number) FROM revisions WHERE space=?1 AND task=?2),
            (SELECT version FROM plans WHERE space=?1 AND task=?2)",
        )
        .bind(space)
        .bind(task)
        .fetch_one(&mut *tx)
        .await?;
        let same = is_as_shown(&mut tx, space, task, shown.starts).await?;
        if now != (shown.publication, shown.newest, shown.plan) || shown.publication == 0 || !same {
            return Ok(Refusal::Outdated.into());
        }
        let number = match add(&mut tx, tap, task, shown.starts).await? {
            Ok(number) => number,
            Err(refusal) => return Ok(refusal.into()),
        };
        tap.record(&mut tx, &what, task, Some(&project)).await?;
        tx.commit().await?;
        Ok(Tapped::Done(number))
    }

    /// From now on the owner is asked before each start of the task. `number` is what they saw. A
    /// phase that started already goes on, and the owner stops it there.
    pub async fn ask_first(&self, tap: Tap<'_>, task: &str, number: i64) -> Result<Tapped<()>> {
        let what = json(&("ask first", task, number));
        let mut tx = self.write().await?;
        if let Some(earlier) = tap.earlier(&mut tx, &what, Touches::Task(task)).await? {
            return Ok(earlier.into());
        }
        let one = read(&mut tx, tap.space, Some(task)).await?.remove(task);
        let one = one.filter(|one| one.number == number && one.phases.is_empty());
        if let Some(phase) = one.and_then(|one| one.working) {
            return Ok(Refusal::HasStarted(phase).into());
        }
        let ended = sqlx::query(
            "UPDATE beforehand SET ended='taken_back' WHERE number=?3 AND ended IS NULL
            AND number=(SELECT max(number) FROM beforehand WHERE space=?1 AND task=?2)",
        )
        .bind(tap.space)
        .bind(task)
        .bind(number)
        .execute(&mut *tx)
        .await?;
        if ended.rows_affected() == 0 {
            return Ok(Refusal::Outdated.into());
        }
        let project = project_of(&mut tx, tap.space, task).await?;
        tap.record(&mut tx, &what, task, project.as_deref()).await?;
        tx.commit().await?;
        Ok(Tapped::Done(()))
    }

    /// The phases that may start now without another tap. The Host starts each with
    /// [`Store::start_approved`], which looks at everything again.
    pub async fn to_start(&self, space: &str) -> Result<Vec<ToStart>> {
        ready(&mut *self.0.begin().await?, space, None).await
    }

    /// Start the first worker of a phase, because the owner approved that beforehand. `base` counts
    /// for the first phase of a task, and is the newest commit of the base branch. `signed_in` is who
    /// is signed in to the tool now, see [`ByItself::signed_in`].
    pub async fn start_approved(
        &self,
        space: &str,
        phase: &str,
        base: &str,
        order: Order<'_>,
        signed_in: Option<&str>,
    ) -> Result<std::result::Result<Handed, Refusal>> {
        let mut tx = self.write().await?;
        let task: Option<Option<String>> =
            sqlx::query_scalar("SELECT task FROM phases WHERE space=? AND id=?")
                .bind(space)
                .bind(phase)
                .fetch_optional(&mut *tx)
                .await?;
        let Some(task) = task.flatten() else {
            return Ok(Err(Refusal::Missing));
        };
        let mut found = read(&mut tx, space, Some(&task)).await?;
        let one = found.remove(&task).filter(|one| {
            let names = one.phases.iter().any(|(id, _)| id == phase);
            let same = (&*one.account, &one.asks) == (order.account, order.asks);
            one.ended.is_none() && names && same
        });
        let Some(one) = one else {
            return Ok(Err(Refusal::Handoff(Blocked::AskOwner)));
        };
        let same = match &one.signed_in {
            Some(who) => Some(&**who) == signed_in,
            None => !one.kind.says_who(),
        };
        if !same {
            sqlx::query("UPDATE beforehand SET ended='signed_in' WHERE number=?")
                .bind(one.number)
                .execute(&mut *tx)
                .await?;
            tx.commit().await?;
            return Ok(Err(Refusal::Handoff(Blocked::AskOwner)));
        }
        if pace(&mut tx, space, For::Phase(phase)).await? == Pace::Paused {
            return Ok(Err(Refusal::Handoff(Blocked::Paused)));
        }
        // Another run can have found the limit a moment ago.
        if limits(&mut *tx, space).await?.contains_key(order.account) {
            return Ok(Err(Refusal::Handoff(Blocked::Denied)));
        }
        let by = Trigger::ApprovedStart;
        let handed = first_worker(&mut tx, space, phase, base, &order, by).await?;
        if handed.is_ok() {
            tx.commit().await?;
        }
        Ok(handed.map(|(handed, _)| handed))
    }
}

/// The phases that may start now without another tap, or the ones that only the pause of this project
/// holds.
pub(crate) async fn ready(
    tx: &mut SqliteConnection,
    space: &str,
    paused: Option<&str>,
) -> Result<Vec<ToStart>> {
    let mut all = read(tx, space, None).await?;
    all.retain(|_, one| one.ended.is_none() && !one.phases.is_empty());
    if all.is_empty() {
        return Ok(Vec::new());
    }
    let held: Vec<String> = sqlx::query_scalar("SELECT task FROM held_tasks WHERE space=?")
        .bind(space)
        .fetch_all(&mut *tx)
        .await?;
    let held: BTreeSet<_> = held.into_iter().collect();
    all.retain(|task, _| held.contains(task) == paused.is_some());
    let limited = limits(&mut *tx, space).await?;
    let mut found = Vec::new();
    for task in lines(tx, space, paused).await? {
        let Some(one) = all.remove(&task.id) else {
            continue;
        };
        let ready = task.phases.into_iter().find(|p| p.status == Status::Ready);
        let ready = ready.filter(|phase| one.phases.iter().any(|(id, _)| *id == phase.id));
        if let Some(phase) = ready {
            found.push(ToStart {
                task: task.id,
                phase: phase.id,
                limited: limited.contains_key(&one.account),
                account: one.account,
                asks: one.asks,
                approval: one.number,
                at: one.at,
                signed_in: one.signed_in,
            });
        }
    }
    Ok(found)
}

fn named(starts: ByItself<'_>) -> (&str, BTreeSet<&str>, (i64, bool)) {
    let phases = starts.phases.iter().map(String::as_str);
    let StartsShown { number, holds } = starts.before;
    (starts.account, phases.collect(), (number, holds))
}

/// Whether the owner saw what is there now. Otherwise a late tap could bring back what they took
/// back since. Ask this before the tap changes anything.
pub(crate) async fn is_as_shown(
    tx: &mut SqliteConnection,
    space: &str,
    task: &str,
    starts: ByItself<'_>,
) -> Result<bool> {
    let now = read(tx, space, Some(task)).await?.remove(task);
    Ok(now.map_or_else(StartsShown::default, |one| one.shown()) == starts.before)
}

/// What a tap that also approves the design has to compare. Empty without one, as it was before.
pub(crate) fn told(starts: Option<ByItself<'_>>) -> String {
    starts.map_or_else(String::new, |starts| starts.asks.with(json(&named(starts))))
}

/// Save it for the design and the waits of now.
pub(crate) async fn add(
    tx: &mut SqliteConnection,
    tap: Tap<'_>,
    task: &str,
    starts: ByItself<'_>,
) -> Result<std::result::Result<i64, Refusal>> {
    let space = tap.space;
    let (account, phases, _) = named(starts);
    let by = Trigger::ApprovedStart;
    // Nothing starts yet, so a pause does not count here. It counts at the start.
    match dispatch(tx, space, account, starts.policy, by, For::Nothing).await? {
        None => return Ok(Err(Refusal::Missing)),
        Some(Disposition::EligibleForDispatch) => {}
        Some(Disposition::Inbox) => return Ok(Err(Refusal::Handoff(Blocked::AskOwner))),
        Some(Disposition::Block) => return Ok(Err(Refusal::Handoff(Blocked::Denied))),
    }
    let kind: String = sqlx::query_scalar("SELECT kind FROM accounts WHERE space=? AND id=?")
        .bind(space)
        .bind(account)
        .fetch_one(&mut *tx)
        .await?;
    if starts.signed_in.is_none() && kind_named(&kind).says_who() {
        return Ok(Err(Refusal::NobodyNamed));
    }
    let new: Vec<String> = sqlx::query_scalar(
        "SELECT phase FROM phase_facts WHERE space=? AND task=? AND generation IS NULL AND left_out=0",
    )
    .bind(space)
    .bind(task)
    .fetch_all(&mut *tx)
    .await?;
    if phases.is_empty() || !phases.iter().all(|phase| new.iter().any(|id| id == phase)) {
        return Ok(Err(Refusal::Outdated));
    }
    let at = tick(tx).await?;
    let number: i64 = sqlx::query_scalar(
        "INSERT INTO beforehand(space,task,at,by,account,signed_in,asked_model,asked_effort,
            publication,revision,plan)
        SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8,
            (SELECT max(number) FROM publications WHERE space=?1 AND task=?2),
            (SELECT max(number) FROM revisions WHERE space=?1 AND task=?2),
            (SELECT version FROM plans WHERE space=?1 AND task=?2) RETURNING number",
    )
    .bind(space)
    .bind(task)
    .bind(at)
    .bind(tap.owner)
    .bind(account)
    .bind(starts.signed_in)
    .bind(&starts.asks.model)
    .bind(&starts.asks.effort)
    .fetch_one(&mut *tx)
    .await?;
    for phase in phases {
        sqlx::query("INSERT INTO beforehand_phases(number,space,phase) VALUES (?,?,?)")
            .bind(number)
            .bind(space)
            .bind(phase)
            .execute(&mut *tx)
            .await?;
    }
    Ok(Ok(number))
}

/// The newest one of each task, or of one task.
pub(crate) async fn read(
    tx: &mut SqliteConnection,
    space: &str,
    task: Option<&str>,
) -> Result<BTreeMap<String, Beforehand>> {
    let rows = sqlx::query(
        "SELECT b.number, b.task, b.account, a.name, a.kind, b.by, b.at, b.ended, b.signed_in,
        b.asked_model, b.asked_effort,
        (SELECT p.name FROM beforehand_phases s JOIN phases p ON p.space=s.space AND p.id=s.phase
            JOIN workers w ON w.space=p.space AND w.phase=p.id
            WHERE s.number=b.number AND w.state='active' LIMIT 1) AS working,
        a.budget NOT IN ('not_set', 'spent') AS may_spend,
        b.publication<>(SELECT max(n.number) FROM publications n
            WHERE n.space=b.space AND n.task=b.task)
        OR b.revision<>(SELECT max(r.number) FROM revisions r
            WHERE r.space=b.space AND r.task=b.task) AS design,
        b.plan<>p.version AS waits,
        EXISTS (SELECT 1 FROM drops d WHERE d.space=b.space AND d.task=b.task AND d.at>b.at)
            AS dropped,
        EXISTS (SELECT 1 FROM left_out o WHERE o.space=b.space AND o.task=b.task AND o.at>b.at)
            AS left_out
        FROM beforehand b JOIN accounts a ON a.space=b.space AND a.id=b.account
        JOIN plans p ON p.space=b.space AND p.task=b.task
        WHERE b.space=?1 AND (?2 IS NULL OR b.task=?2) AND b.number=
            (SELECT max(o.number) FROM beforehand o WHERE o.space=b.space AND o.task=b.task)",
    )
    .bind(space)
    .bind(task)
    .fetch_all(&mut *tx)
    .await?;
    let mut all = BTreeMap::new();
    for row in &rows {
        let number: i64 = row.try_get("number")?;
        let phases: Vec<(String, u32)> = sqlx::query_as(
            "SELECT p.id, p.position FROM beforehand_phases b
            JOIN phases p ON p.space=b.space AND p.id=b.phase
            WHERE b.number=? AND NOT EXISTS (SELECT 1 FROM workers w
                WHERE w.space=p.space AND w.phase=p.id) ORDER BY p.position",
        )
        .bind(number)
        .fetch_all(&mut *tx)
        .await?;
        let end: Option<&str> = row.try_get("ended")?;
        let since = Since {
            taken_back: end == Some("taken_back"),
            account: end == Some("account"),
            signed_in: end == Some("signed_in"),
            dropped: row.try_get("dropped")?,
            left_out: row.try_get("left_out")?,
            design: row.try_get("design")?,
            waits: row.try_get("waits")?,
        };
        let one = Beforehand {
            number,
            account: row.try_get("account")?,
            name: row.try_get("name")?,
            kind: kind_named(row.try_get("kind")?),
            by: row.try_get("by")?,
            at: row.try_get("at")?,
            ended: ended(since),
            signed_in: row.try_get("signed_in")?,
            working: row.try_get("working")?,
            may_spend: row.try_get("may_spend")?,
            asks: Asks::from(row)?,
            phases,
        };
        all.insert(row.try_get("task")?, one);
    }
    Ok(all)
}

/// A worker starts on `account`. What was approved for another one does not hold any more.
pub(crate) async fn started_on(
    tx: &mut SqliteConnection,
    space: &str,
    phase: &str,
    account: &str,
) -> Result<()> {
    sqlx::query(
        "UPDATE beforehand SET ended='account' WHERE space=?1 AND ended IS NULL AND account<>?3
        AND task=(SELECT task FROM phases WHERE space=?1 AND id=?2)",
    )
    .bind(space)
    .bind(phase)
    .bind(account)
    .execute(tx)
    .await?;
    Ok(())
}
