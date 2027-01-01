use std::collections::BTreeMap;

use orchard_core::point::Point;
use orchard_core::wait::{
    Listed, Other, Refused, Step, Wait, cannot_wait, check, is_looser, lead_may_set, need_flag,
};
use sqlx::{Result, SqliteConnection};

use crate::{
    Store, Worker,
    board::{Board, Known, New, settle, tick},
    commands::{Refusal, Tap, Tapped, Touches},
    leads::may_act,
    tasks::project_of,
    values::{json, point_name, step_name},
};

/// What a task waits for and the flag that its change ships behind. It replaces all of what was
/// there before.
#[derive(Clone, Copy, Debug)]
pub struct Plan<'a> {
    /// The version that was read, see [`crate::PlanView::version`].
    pub version: i64,
    pub flag: Option<&'a str>,
    pub waits: &'a [NewWait<'a>],
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct NewWait<'a> {
    pub step: Step,
    pub on: &'a str,
    pub until: Point,
    pub why: &'a str,
}

/// What one more wait of a task would be about now.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CouldWait {
    /// The step that the task is at, which would wait.
    pub step: Step,
    /// The tasks that it cannot wait for from there, until they are merged. One that only reads is
    /// never merged, so that is until it is accepted.
    pub not: Vec<(String, Refused<String>)>,
}

/// What somebody means who only says that they wait for a task.
fn usual_end(only_reads: bool) -> Point {
    if only_reads {
        Point::Accepted
    } else {
        Point::Merged
    }
}

/// The number of steps that a wait of this task can be from. Also those that are off, because the owner can
/// switch them on. Until then such a wait holds back what follows.
async fn steps_of(tx: &mut SqliteConnection, space: &str, task: &str) -> Result<u32> {
    sqlx::query_scalar("SELECT max(coalesce(place,position)) FROM phases WHERE space=? AND task=?")
        .bind(space)
        .bind(task)
        .fetch_one(tx)
        .await
}

/// Why nobody can set this plan.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Impossible {
    Wait(Refused<String>),
    /// A flag has a name. Leave it out if there is none.
    EmptyFlag,
    /// These tasks wait for a point that only the flag gives.
    FlagNeeded(Vec<String>),
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Planned {
    /// The version of what counts now. The same plan again changes nothing and gives the same.
    Set(i64),
    Impossible(Impossible),
    /// Something could start or be done earlier with it. The old plan still counts.
    OwnerDecides,
    /// The task is dropped, or its initiative is complete.
    Refused(Refusal),
    Outdated,
    Missing,
    Fenced,
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum By {
    Owner,
    Lead,
}

impl Known {
    pub(crate) fn wait_target(&self) -> Other {
        Other {
            has_flag: self.flag.is_some(),
            followed: self.follow_end.is_some(),
        }
    }
}

impl Board {
    fn follows(&self, id: &str) -> bool {
        self.find(id)
            .is_some_and(|other| other.follow_end.is_some())
    }
}

impl Store {
    /// The owner sets what a task waits for. They may make it looser.
    pub async fn set_plan(
        &self,
        tap: Tap<'_>,
        task: &str,
        plan: Plan<'_>,
    ) -> Result<std::result::Result<Tapped<i64>, Impossible>> {
        let waits = plan.waits.iter();
        let waits = waits.map(|w| (step_name(w.step), w.on, point_name(w.until), w.why));
        let waits: Vec<_> = waits.collect();
        let what = json(&("plan", task, plan.version, plan.flag, waits));
        let mut tx = self.write().await?;
        if let Some(earlier) = tap.earlier(&mut tx, &what, Touches::Task(task)).await? {
            return Ok(Ok(earlier.into()));
        }
        let version = match set(&mut tx, tap.space, task, plan, By::Owner).await? {
            Planned::Set(version) => version,
            Planned::Impossible(why) => return Ok(Err(why)),
            Planned::Missing => return Ok(Ok(Refusal::Missing.into())),
            Planned::Outdated | Planned::OwnerDecides | Planned::Refused(_) | Planned::Fenced => {
                return Ok(Ok(Refusal::Outdated.into()));
            }
        };
        let project = project_of(&mut tx, tap.space, task).await?;
        tap.record(&mut tx, &what, task, project.as_deref()).await?;
        tx.commit().await?;
        Ok(Ok(Tapped::Done(version)))
    }

    /// What the owner can choose from to let this task wait for one more. `None` if it is not there.
    pub async fn could_wait(&self, space: &str, task: &str) -> Result<Option<CouldWait>> {
        let mut tx = self.0.begin().await?;
        let board = Board::read(&mut tx, space).await?;
        let Some(known) = board.find(task) else {
            return Ok(None);
        };
        let words = board.words();
        // What is merged is at no step. Only its merging is left to name.
        let step = board.look(&words).step(known).unwrap_or(Step::Merging);
        let all = board
            .tasks
            .iter()
            .map(|known| (known.id.clone(), known.list()));
        let all: BTreeMap<_, _> = all.collect();
        let steps = steps_of(&mut tx, space, task).await?;
        let others = board
            .tasks
            .iter()
            .filter(|other| other.id != known.id && other.dropped.is_none() && !other.archived);
        let others = others.map(|other| {
            (
                other.id.clone(),
                if other.follow_end.is_some() {
                    Point::Done
                } else {
                    usual_end(other.only_reads)
                },
            )
        });
        let not = cannot_wait(
            &known.id,
            steps,
            step,
            &all,
            |id| board.designs(id),
            others,
            |id| board.follows(id),
        );
        Ok(Some(CouldWait { step, not }))
    }

    /// The Lead of the task's project sets it. It counts at once unless something could start
    /// earlier with it. See [`lead_may_set`].
    pub async fn plan(&self, lead: &Worker, task: &str, plan: Plan<'_>) -> Result<Planned> {
        let mut tx = self.write().await?;
        if !may_act(&mut tx, lead).await? {
            tx.commit().await?;
            return Ok(Planned::Fenced);
        }
        let its_own: bool = sqlx::query_scalar(
            "SELECT EXISTS (SELECT 1 FROM phases l JOIN tasks t
                ON t.space=l.space AND t.project=l.project
            WHERE l.space=? AND l.id=? AND l.task IS NULL AND t.id=?)",
        )
        .bind(&lead.space)
        .bind(&lead.phase)
        .bind(task)
        .fetch_one(&mut *tx)
        .await?;
        if !its_own {
            return Ok(Planned::Missing);
        }
        if let Some(why) = Touches::Task(task).refused(&mut tx, &lead.space).await? {
            return Ok(Planned::Refused(why));
        }
        let planned = set(&mut tx, &lead.space, task, plan, By::Lead).await?;
        tx.commit().await?;
        Ok(planned)
    }
}

/// Writes only if it answers [`Planned::Set`]. Every check runs in the transaction that writes, so
/// of two lists that would close a circle together, the second one is refused.
pub(crate) async fn set(
    tx: &mut SqliteConnection,
    space: &str,
    task: &str,
    plan: Plan<'_>,
    by: By,
) -> Result<Planned> {
    let board = Board::read(tx, space).await?;
    let Some(known) = board.find(task) else {
        return Ok(Planned::Missing);
    };
    let waits = known.waits.iter().map(|(listed, why)| NewWait {
        step: listed.wait.step,
        on: &listed.wait.on,
        until: listed.wait.until,
        why,
    });
    if known.flag.as_deref() == plan.flag && waits.eq(plan.waits.iter().copied()) {
        return Ok(Planned::Set(known.version));
    }
    if known.version != plan.version {
        return Ok(Planned::Outdated);
    }
    if plan.flag.is_some_and(|flag| flag.trim().is_empty()) {
        return Ok(Planned::Impossible(Impossible::EmptyFlag));
    }
    let next = plan.waits.iter().map(|wait| Wait {
        step: wait.step,
        on: wait.on.to_owned(),
        until: wait.until,
    });
    let next: Vec<_> = next.collect();
    let steps = steps_of(tx, space, task).await?;
    if let Err(why) = possible(&board, known, steps, plan.flag, &next) {
        return Ok(Planned::Impossible(why));
    }
    let now = known.waits.iter().map(|(listed, _)| listed.clone());
    let now: Vec<_> = now.collect();
    let new_flag = known.flag.as_deref() != plan.flag;
    // Another task may start by itself once this flag is on, and the owner approved that for the flag
    // of then. So only they change it.
    let awaited = new_flag && known.flag.is_some() && {
        let mut others = board.tasks.iter().flat_map(Known::list);
        others.any(|wait| wait.on == task && wait.until >= Point::FlagSome)
    };
    let follows = |id: &String| board.follows(id);
    let lead_may = || {
        !awaited
            && lead_may_set(
                known.approved(),
                (known.flag(), &now),
                (plan.flag, &next),
                follows,
            )
    };
    if by == By::Lead && !lead_may() {
        return Ok(Planned::OwnerDecides);
    }
    let flag_at = if new_flag {
        Some(tick(tx).await?)
    } else {
        known.flag_at
    };
    let flag_by_owner = if new_flag {
        by == By::Owner
    } else {
        known.flag_by_owner
    };
    sqlx::query(
        "UPDATE plans SET version=version+1, flag=?, flag_by_owner=?, flag_at=?
        WHERE space=? AND task=?",
    )
    .bind(plan.flag)
    .bind(flag_by_owner)
    .bind(flag_at)
    .bind(space)
    .bind(task)
    .execute(&mut *tx)
    .await?;
    sqlx::query("DELETE FROM waits WHERE space=? AND task=?")
        .bind(space)
        .bind(task)
        .execute(&mut *tx)
        .await?;
    for ((place, wait), new) in (1..).zip(&next).zip(plan.waits) {
        sqlx::query(
            "INSERT INTO waits(space,task,place,step,other,until,why,by_owner)
            VALUES (?,?,?,?,?,?,?,?)",
        )
        .bind(space)
        .bind(task)
        .bind(place)
        .bind(step_name(wait.step))
        .bind(&wait.on)
        .bind(point_name(wait.until))
        .bind(new.why)
        .bind(set_by_owner(&now, wait, by, follows))
        .execute(&mut *tx)
        .await?;
    }
    let new = New {
        flag: new_flag,
        waits: true,
        ..New::default()
    };
    settle(tx, space, &[task], new).await?;
    Ok(Planned::Set(plan.version + 1))
}

fn possible(
    board: &Board,
    known: &Known,
    steps: u32,
    flag: Option<&str>,
    next: &[Wait<String>],
) -> std::result::Result<(), Impossible> {
    let all = board
        .tasks
        .iter()
        .map(|known| (known.id.clone(), known.list()));
    let all: BTreeMap<_, _> = all.collect();
    let other = |id: &String| board.find(id).map(Known::wait_target);
    check(&known.id, steps, next, &all, |id| board.designs(id), other).map_err(Impossible::Wait)?;
    let need: Vec<_> = need_flag(&all, &known.id).into_iter().cloned().collect();
    if flag.is_none() && !need.is_empty() {
        return Err(Impossible::FlagNeeded(need));
    }
    Ok(())
}

/// What the owner set binds the Lead. A stricter wait of the Lead that takes its place binds it
/// too, or the Lead could replace what the owner set and then take that away. What the owner left
/// as the Lead set it stays the Lead's.
fn set_by_owner(
    now: &[Listed<String>],
    wait: &Wait<String>,
    by: By,
    follows: impl Fn(&String) -> bool,
) -> bool {
    let same = now.iter().find(|listed| listed.wait == *wait);
    let covers = |old: &Listed<String>| {
        !is_looser(
            std::slice::from_ref(&old.wait),
            std::slice::from_ref(wait),
            &follows,
        )
    };
    match (by, same) {
        (_, Some(same)) => same.by_owner,
        (By::Owner, None) => true,
        (By::Lead, None) => now.iter().any(|old| old.by_owner && covers(old)),
    }
}
