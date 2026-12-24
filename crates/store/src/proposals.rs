//! A list of new tasks that the Lead proposes and the owner accepts with one tap, or not at all. The
//! contract is in `contracts/proposal`.

use std::collections::{BTreeMap, BTreeSet};

use orchard_core::{
    RoutePolicy,
    point::Point,
    wait::{Other, Step, Wait, check},
};
use serde::{Deserialize, Serialize};
use sqlx::{Error, Result, SqliteConnection};

use crate::{
    Store, Worker,
    beforehand::{ByItself, StartsShown, add},
    board::{Board, New, settle},
    checks::ProjectCheck,
    commands::{Refusal, Tap, Tapped, Touches},
    initiatives::Found,
    leads::may_act,
    tasks::{NewPhase, NewTask, insert, publish},
    values::{from_json, json, point_name, point_named, step_name, step_named},
    waits::{By, NewWait, Plan, Planned, set},
};

/// What the Lead sent.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct List {
    pub why: String,
    pub tasks: Vec<Line>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Line {
    /// Its name inside the list.
    pub key: String,
    pub title: String,
    pub outcome: String,
    /// As the project's settings name it.
    pub workflow: String,
    pub initiative: Option<String>,
    pub flag: Option<String>,
    pub waits: Vec<LineWait>,
    pub design: String,
    /// The tap approves the design too. Otherwise it stays a draft.
    pub accept: bool,
    pub starts: Option<Suggested>,
}

/// Which phases start by themselves, and where the Lead suggests that.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Suggested {
    pub account: String,
    /// By name.
    pub phases: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(try_from = "KeptWait", into = "KeptWait")]
pub struct LineWait {
    pub step: Step,
    pub on: On,
    pub until: Point,
    pub why: String,
}

/// The other task of a wait.
#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
pub enum On {
    /// One that exists, by its ID.
    Task(String),
    /// Another line of the list, by its key.
    New(String),
}

#[derive(Serialize, Deserialize)]
struct KeptWait {
    step: String,
    on: On,
    until: String,
    why: String,
}

impl From<LineWait> for KeptWait {
    fn from(wait: LineWait) -> Self {
        Self {
            step: step_name(wait.step),
            on: wait.on,
            until: point_name(wait.until).into(),
            why: wait.why,
        }
    }
}

impl TryFrom<KeptWait> for LineWait {
    type Error = Error;

    fn try_from(wait: KeptWait) -> Result<Self> {
        Ok(Self {
            step: step_named(&wait.step)?,
            on: wait.on,
            until: point_named(&wait.until)?,
            why: wait.why,
        })
    }
}

/// A workflow as it was when the list was made. Its tasks get exactly this one.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Workflow {
    /// What a person reads.
    pub name: String,
    /// The whole of it as JSON.
    pub snapshot: String,
    pub phases: Vec<WorkflowPhase>,
}

/// See [`NewPhase`].
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct WorkflowPhase {
    pub name: String,
    pub purpose: String,
    pub proof: String,
    pub read_only: bool,
    pub skills: Vec<String>,
}

/// Why a list cannot be, or can no longer be, with the line that it is about.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Misfit {
    /// Its key.
    pub line: String,
    pub why: Unfit,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Unfit {
    /// Another line has the same key.
    SameKey,
    NoSuchWorkflow,
    /// The workflow has no phase with this name.
    NoSuchPhase(String),
    NoSuchAccount,
    /// Each run on an account of a plugin needs its own tap.
    AccountOfPlugin,
    /// There is none with this ID in the project.
    NoSuchInitiative,
    InitiativeComplete(String),
    /// It waits for this task, which the owner dropped.
    Dropped(String),
    EmptyFlag,
    Wait(orchard_core::wait::Refused<On>),
    /// Its design is a draft, or the list says nothing about starting it.
    CannotStart,
    /// The account that the owner chose does not allow it now.
    Start(Refusal),
}

/// What came of a Lead's list.
#[derive(Debug, PartialEq, Eq)]
pub enum Proposed {
    /// Its number. It took the place of an earlier one that was open.
    Open(i64),
    Misfit(Misfit),
    Fenced,
    /// Only a project's Lead proposes.
    WrongRole,
}

/// Why nothing was created. The list stays open.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum NotAccepted {
    Misfit(Misfit),
    /// This workflow is another one now, or gone.
    WorkflowChanged(String),
    /// The project's checks are others now.
    ChecksChanged,
}

/// Where a line starts by itself, as the owner chose it.
#[derive(Clone, Copy, Debug)]
pub struct AutoStart<'a> {
    pub account: &'a str,
    /// The Host's policy for the account.
    pub policy: RoutePolicy,
    /// See [`ByItself::signed_in`].
    pub signed_in: Option<&'a str>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ProposalView {
    pub number: i64,
    pub project: String,
    /// The account that the Lead ran on, and that run.
    pub account: String,
    pub run: Worker,
    pub at: String,
    pub list: List,
    /// Each by what the lines call it.
    pub workflows: BTreeMap<String, Workflow>,
    /// The checks that test each line whose design the tap approves.
    pub checks: Vec<ProjectCheck>,
    /// `None` while it is open.
    pub decision: Option<Decision>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Decision {
    pub accepted: bool,
    /// The role, and what allowed it.
    pub decided_by: String,
    pub permission: String,
    pub who: String,
    pub at: String,
    /// The account of each line that starts by itself.
    pub starts: BTreeMap<String, String>,
    /// The task that each line became.
    pub tasks: BTreeMap<String, String>,
}

impl Store {
    /// The Lead proposes a list for its project. It takes the place of an open one. No task exists
    /// until the owner accepts it. `workflows` has at least each one that the list names. The same
    /// call again proposes nothing new.
    pub async fn propose(
        &self,
        lead: &Worker,
        call: &str,
        list: &List,
        workflows: &BTreeMap<String, Workflow>,
    ) -> Result<Proposed> {
        let Worker {
            space,
            phase,
            generation,
        } = lead;
        let mut tx = self.write().await?;
        let project: Option<String> = sqlx::query_scalar(
            "SELECT project FROM phases WHERE space=? AND id=? AND task IS NULL",
        )
        .bind(space)
        .bind(phase)
        .fetch_optional(&mut *tx)
        .await?;
        let Some(project) = project else {
            return Ok(Proposed::WrongRole);
        };
        if !may_act(&mut tx, lead).await? {
            tx.commit().await?;
            return Ok(Proposed::Fenced);
        }
        let before: Option<i64> = sqlx::query_scalar(
            "SELECT number FROM proposals WHERE space=? AND phase=? AND generation=? AND call=?",
        )
        .bind(space)
        .bind(phase)
        .bind(generation)
        .bind(call)
        .fetch_optional(&mut *tx)
        .await?;
        if let Some(before) = before {
            return Ok(Proposed::Open(before));
        }
        if let Err(misfit) = fits(&mut tx, space, &project, list, workflows).await? {
            return Ok(Proposed::Misfit(misfit));
        }
        let named: BTreeSet<_> = list.tasks.iter().map(|line| &line.workflow).collect();
        let named = workflows.iter().filter(|(name, _)| named.contains(name));
        let number = sqlx::query_scalar(
            "INSERT INTO proposals(space,project,phase,generation,call,account,list,workflows,
                checks)
            SELECT r.space, j.id, r.phase, r.generation, ?1, r.account, ?2, ?3, j.checks
            FROM runs r JOIN projects j ON j.space=r.space AND j.id=?4
            WHERE r.space=?5 AND r.phase=?6 AND r.generation=?7 RETURNING number",
        )
        .bind(call)
        .bind(json(list))
        .bind(json(&named.collect::<BTreeMap<_, _>>()))
        .bind(&project)
        .bind(space)
        .bind(phase)
        .bind(generation)
        .fetch_one(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(Proposed::Open(number))
    }

    /// The owner accepts exactly this list, and all of its tasks are created, or none. `starts` has
    /// each line that starts by itself, by its key. The others ask the owner first. `workflows` are
    /// the snapshots of today. Nothing starts here. Gives the task of each line.
    pub async fn accept_proposal(
        &self,
        tap: Tap<'_>,
        number: i64,
        starts: &BTreeMap<&str, AutoStart<'_>>,
        workflows: &BTreeMap<String, String>,
    ) -> Result<std::result::Result<Tapped<BTreeMap<String, String>>, NotAccepted>> {
        let space = tap.space;
        let chosen: BTreeMap<_, _> = starts.iter().map(|(key, at)| (key, at.account)).collect();
        let what = json(&("accept list", number, &chosen));
        let mut tx = self.write().await?;
        if let Some(earlier) = tap.earlier(&mut tx, &what, Touches::NoWork).await? {
            return Ok(Ok(earlier.into()));
        }
        let shown = match open(&mut tx, space, number).await? {
            Ok(shown) => shown,
            Err(refusal) => return Ok(Ok(refusal.into())),
        };
        let changed = (shown.workflows.iter())
            .find(|(name, then)| workflows.get(*name) != Some(&then.snapshot));
        if let Some((name, _)) = changed {
            return Ok(Err(NotAccepted::WorkflowChanged(name.clone())));
        }
        let checks: String =
            sqlx::query_scalar("SELECT checks FROM projects WHERE space=? AND id=?")
                .bind(space)
                .bind(&shown.project)
                .fetch_one(&mut *tx)
                .await?;
        if from_json::<Vec<ProjectCheck>>(&checks)? != shown.checks {
            return Ok(Err(NotAccepted::ChecksChanged));
        }
        let list = &shown.list;
        let misfit = |line: &str, why| {
            let line = line.to_owned();
            Ok(Err(NotAccepted::Misfit(Misfit { line, why })))
        };
        if let Err(why) = fits(&mut tx, space, &shown.project, list, &shown.workflows).await? {
            return Ok(Err(NotAccepted::Misfit(why)));
        }
        let can_start =
            |key: &str| (list.tasks.iter()).any(|line| line.key == key && line.starts.is_some());
        if let Some(key) = starts.keys().find(|key| !can_start(key)) {
            return misfit(key, Unfit::CannotStart);
        }

        decide(&mut tx, tap, number, true, &json(&chosen)).await?;
        let mut tasks = BTreeMap::new();
        let mut phases = BTreeMap::new();
        for line in &list.tasks {
            let (id, its) = create(&mut tx, space, &shown, line).await?;
            tasks.insert(line.key.clone(), id);
            phases.insert(&line.key, its);
        }
        // Every flag first, because a wait can be for the flag of a later line.
        for with_waits in [false, true] {
            for line in &list.tasks {
                plan(&mut tx, space, line, &tasks, with_waits).await?;
            }
        }
        for line in list.tasks.iter().filter(|line| line.accept) {
            publish(&mut tx, tap, &tasks[&line.key], 1, 1).await?;
        }
        let all: Vec<_> = (list.tasks.iter()).map(|line| &*tasks[&line.key]).collect();
        settle(&mut tx, space, &all, New::default()).await?;
        for line in &list.tasks {
            let task = &tasks[&line.key];
            sqlx::query(
                "INSERT INTO proposal_tasks(space,number,line,task,publication)
                VALUES (?,?,?,?,?)",
            )
            .bind(space)
            .bind(number)
            .bind(&line.key)
            .bind(task)
            .bind(line.accept.then_some(1))
            .execute(&mut *tx)
            .await?;
            let (Some(at), Some(what)) = (starts.get(&*line.key), &line.starts) else {
                continue;
            };
            let names = shown.workflows[&line.workflow].phases.iter();
            let of = names.zip(&phases[&line.key]);
            let of = of.filter(|(phase, _)| what.phases.contains(&phase.name));
            let of: Vec<_> = of.map(|(_, id)| id.clone()).collect();
            let by_itself = ByItself {
                account: at.account,
                phases: &of,
                policy: at.policy,
                signed_in: at.signed_in,
                before: StartsShown::default(),
            };
            if let Err(why) = add(&mut tx, tap, task, by_itself).await? {
                return misfit(&line.key, Unfit::Start(why));
            }
        }
        let project = Some(&*shown.project);
        tap.record(&mut tx, &what, &number.to_string(), project)
            .await?;
        tx.commit().await?;
        Ok(Ok(Tapped::Done(tasks)))
    }

    /// The owner does not want this list. It creates nothing.
    pub async fn decline_proposal(&self, tap: Tap<'_>, number: i64) -> Result<Tapped<()>> {
        let what = json(&("decline list", number));
        let mut tx = self.write().await?;
        if let Some(earlier) = tap.earlier(&mut tx, &what, Touches::NoWork).await? {
            return Ok(earlier.into());
        }
        let shown = match open(&mut tx, tap.space, number).await? {
            Ok(shown) => shown,
            Err(refusal) => return Ok(refusal.into()),
        };
        decide(&mut tx, tap, number, false, "{}").await?;
        let project = Some(&*shown.project);
        tap.record(&mut tx, &what, &number.to_string(), project)
            .await?;
        tx.commit().await?;
        Ok(Tapped::Done(()))
    }

    /// One of them, also one that was decided or that a newer one replaced.
    pub async fn proposal(&self, space: &str, number: i64) -> Result<Option<ProposalView>> {
        read(&mut *self.0.begin().await?, space, number).await
    }

    /// The newest one of a project, whether it is open or not.
    pub async fn newest_proposal(
        &self,
        space: &str,
        project: &str,
    ) -> Result<Option<ProposalView>> {
        let mut tx = self.0.begin().await?;
        let number: Option<i64> =
            sqlx::query_scalar("SELECT max(number) FROM proposals WHERE space=? AND project=?")
                .bind(space)
                .bind(project)
                .fetch_one(&mut *tx)
                .await?;
        match number {
            Some(number) => read(&mut tx, space, number).await,
            None => Ok(None),
        }
    }

    /// The project and the number of each one that is open, oldest first.
    pub async fn open_proposals(&self, space: &str) -> Result<Vec<(String, i64)>> {
        sqlx::query_as(
            "SELECT project, max(number) AS newest FROM proposals WHERE space=?1 GROUP BY project
            HAVING newest NOT IN (SELECT number FROM proposal_decisions WHERE space=?1)
            ORDER BY newest",
        )
        .bind(space)
        .fetch_all(&self.0)
        .await
    }
}

/// The one that the owner decides about, or why they cannot.
async fn open(
    tx: &mut SqliteConnection,
    space: &str,
    number: i64,
) -> Result<std::result::Result<ProposalView, Refusal>> {
    let Some(shown) = read(tx, space, number).await? else {
        return Ok(Err(Refusal::Missing));
    };
    let newest: i64 =
        sqlx::query_scalar("SELECT max(number) FROM proposals WHERE space=? AND project=?")
            .bind(space)
            .bind(&shown.project)
            .fetch_one(tx)
            .await?;
    Ok(match newest == number && shown.decision.is_none() {
        true => Ok(shown),
        false => Err(Refusal::Outdated),
    })
}

async fn read(tx: &mut SqliteConnection, space: &str, number: i64) -> Result<Option<ProposalView>> {
    type Row = (String, String, i64, String, String, String, String, String);
    let row: Option<Row> = sqlx::query_as(
        "SELECT project,phase,generation,account,at,list,workflows,checks FROM proposals
        WHERE space=? AND number=?",
    )
    .bind(space)
    .bind(number)
    .fetch_optional(&mut *tx)
    .await?;
    let Some((project, phase, generation, account, at, list, workflows, checks)) = row else {
        return Ok(None);
    };
    type Decided = (bool, String, String, String, String, String);
    let decided: Option<Decided> = sqlx::query_as(
        "SELECT accepted,decided_by,permission,who,at,starts FROM proposal_decisions
        WHERE space=? AND number=?",
    )
    .bind(space)
    .bind(number)
    .fetch_optional(&mut *tx)
    .await?;
    let decision = match decided {
        None => None,
        Some((accepted, decided_by, permission, who, at, starts)) => {
            let tasks: Vec<(String, String)> =
                sqlx::query_as("SELECT line,task FROM proposal_tasks WHERE space=? AND number=?")
                    .bind(space)
                    .bind(number)
                    .fetch_all(tx)
                    .await?;
            Some(Decision {
                accepted,
                decided_by,
                permission,
                who,
                at,
                starts: from_json(&starts)?,
                tasks: tasks.into_iter().collect(),
            })
        }
    };
    let space = space.to_owned();
    Ok(Some(ProposalView {
        number,
        project,
        account,
        run: Worker {
            space,
            phase,
            generation,
        },
        at,
        list: from_json(&list)?,
        workflows: from_json(&workflows)?,
        checks: from_json(&checks)?,
        decision,
    }))
}

/// The role and the permission come from here and never from a request. Only a tap of the owner gets
/// this far.
async fn decide(
    tx: &mut SqliteConnection,
    tap: Tap<'_>,
    number: i64,
    accepted: bool,
    starts: &str,
) -> Result<()> {
    sqlx::query(
        "INSERT INTO proposal_decisions(space,number,accepted,decided_by,permission,who,starts)
        VALUES (?,?,?,'owner','own_tap',?,?)",
    )
    .bind(tap.space)
    .bind(number)
    .bind(accepted)
    .bind(tap.owner)
    .bind(starts)
    .execute(tx)
    .await?;
    Ok(())
}

/// The task of one line and its phases. Its design is by the Lead.
async fn create(
    tx: &mut SqliteConnection,
    space: &str,
    shown: &ProposalView,
    line: &Line,
) -> Result<(String, Vec<String>)> {
    let workflow = &shown.workflows[&line.workflow];
    let phases = workflow.phases.iter().map(|phase| NewPhase {
        name: &phase.name,
        purpose: &phase.purpose,
        proof: &phase.proof,
        read_only: phase.read_only,
        skills: &phase.skills,
    });
    let new = NewTask {
        project: &shown.project,
        title: &line.title,
        outcome: &line.outcome,
        design: &line.design,
        workflow: &workflow.name,
        snapshot: &workflow.snapshot,
        phases: &phases.collect::<Vec<_>>(),
    };
    let made = insert(tx, space, &shown.account, new).await?;
    if let Some(initiative) = &line.initiative {
        sqlx::query("INSERT INTO members(space,task,project,initiative) VALUES (?,?,?,?)")
            .bind(space)
            .bind(&made.0)
            .bind(&shown.project)
            .bind(initiative)
            .execute(tx)
            .await?;
    }
    Ok(made)
}

/// The flag and the waits of one line, as if the owner had set them on its new task.
async fn plan(
    tx: &mut SqliteConnection,
    space: &str,
    line: &Line,
    tasks: &BTreeMap<String, String>,
    with_waits: bool,
) -> Result<()> {
    let waits = line.waits.iter().filter(|_| with_waits);
    let waits = waits.map(|wait| NewWait {
        step: wait.step,
        on: match &wait.on {
            On::Task(id) => id,
            On::New(key) => &tasks[key],
        },
        until: wait.until,
        why: &wait.why,
    });
    let task = &tasks[&line.key];
    let version = sqlx::query_scalar("SELECT version FROM plans WHERE space=? AND task=?")
        .bind(space)
        .bind(task)
        .fetch_one(&mut *tx)
        .await?;
    let plan = Plan {
        version,
        flag: line.flag.as_deref(),
        waits: &waits.collect::<Vec<_>>(),
    };
    match set(tx, space, task, plan, By::Owner).await? {
        Planned::Set(_) => Ok(()),
        // The whole list was looked at in this transaction.
        other => Err(Error::Protocol(format!(
            "{} does not fit: {other:?}",
            line.key
        ))),
    }
}

/// Whether all of these tasks could be created now. It is asked when the Lead proposes them and again
/// in the owner's tap.
async fn fits(
    tx: &mut SqliteConnection,
    space: &str,
    project: &str,
    list: &List,
    workflows: &BTreeMap<String, Workflow>,
) -> Result<std::result::Result<(), Misfit>> {
    let board = Board::read(tx, space).await?;
    let before = board.tasks.iter().map(|known| {
        let waits = known.list().into_iter().map(|wait| Wait {
            step: wait.step,
            on: On::Task(wait.on),
            until: wait.until,
        });
        (On::Task(known.id.clone()), waits.collect())
    });
    let mut all: BTreeMap<On, Vec<Wait<On>>> = before.collect();
    let mut lines = BTreeMap::new();
    for line in &list.tasks {
        if lines.insert(&*line.key, line).is_some() {
            return Ok(line.unfit(Unfit::SameKey));
        }
        let waits = line.waits.iter().map(|wait| Wait {
            step: wait.step,
            on: wait.on.clone(),
            until: wait.until,
        });
        all.insert(On::New(line.key.clone()), waits.collect());
    }
    for line in &list.tasks {
        let workflow = workflows.get(&line.workflow);
        let Some(workflow) = workflow.filter(|workflow| !workflow.phases.is_empty()) else {
            return Ok(line.unfit(Unfit::NoSuchWorkflow));
        };
        if let Some(id) = &line.initiative {
            let found = Found::read(tx, space, id).await?;
            match found.filter(|found| found.project == project) {
                None => return Ok(line.unfit(Unfit::NoSuchInitiative)),
                Some(found) if found.confirmed => {
                    return Ok(line.unfit(Unfit::InitiativeComplete(found.name)));
                }
                Some(_) => {}
            }
        }
        if (line.flag.as_ref()).is_some_and(|flag| flag.trim().is_empty()) {
            return Ok(line.unfit(Unfit::EmptyFlag));
        }
        let dropped = line.waits.iter().find_map(|wait| match &wait.on {
            On::Task(id) => board.find(id).filter(|other| other.dropped.is_some()),
            On::New(_) => None,
        });
        if let Some(other) = dropped {
            return Ok(line.unfit(Unfit::Dropped(other.id.clone())));
        }
        let find = |on: &On| {
            let has_flag = match on {
                On::Task(id) => board.find(id)?.flag.is_some(),
                On::New(key) => lines.get(&**key)?.flag.is_some(),
            };
            Some(Other { has_flag })
        };
        let own = On::New(line.key.clone());
        let phases = u32::try_from(workflow.phases.len()).expect("a workflow is short");
        if let Err(why) = check(&own, phases, &all[&own], &all, find) {
            return Ok(line.unfit(Unfit::Wait(why)));
        }
        let Some(starts) = &line.starts else { continue };
        if !line.accept || starts.phases.is_empty() {
            return Ok(line.unfit(Unfit::CannotStart));
        }
        let has = |name: &String| workflow.phases.iter().any(|phase| phase.name == *name);
        if let Some(name) = starts.phases.iter().find(|name| !has(name)) {
            return Ok(line.unfit(Unfit::NoSuchPhase(name.clone())));
        }
        let of_plugin: Option<bool> = sqlx::query_scalar(
            "SELECT EXISTS (SELECT 1 FROM plugin_accounts p WHERE p.space=a.space AND p.account=a.id)
            FROM accounts a WHERE a.space=? AND a.id=?",
        )
        .bind(space)
        .bind(&starts.account)
        .fetch_optional(&mut *tx)
        .await?;
        match of_plugin {
            None => return Ok(line.unfit(Unfit::NoSuchAccount)),
            Some(true) => return Ok(line.unfit(Unfit::AccountOfPlugin)),
            Some(false) => {}
        }
    }
    Ok(Ok(()))
}

impl Line {
    fn unfit(&self, why: Unfit) -> std::result::Result<(), Misfit> {
        Err(Misfit {
            line: self.key.clone(),
            why,
        })
    }
}
