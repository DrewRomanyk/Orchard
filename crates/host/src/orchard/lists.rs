//! The Lead's list of new tasks, between `contracts/proposal` and the store.

use std::collections::BTreeMap;

use orchard_core::{point::Point as Reached, wait::Step};
use orchard_packs::{Pack, visible};
use orchard_store::{
    Line, LineWait, List, Misfit, On, Suggested, TaskLine, Unfit, Workflow, WorkflowPhase,
};

use super::{brief, plans};
use crate::{
    desk::{ProposeTasks, ProposedTask, ProposedWait, Reply},
    types::{Problem, Refusal, StepKind},
};

/// By what the lines call each.
pub type Workflows = BTreeMap<String, Workflow>;

pub fn nothing_kept(why: &str) -> Refusal {
    let message = format!("{why} Nothing was proposed.");
    Refusal::new(Problem::Blocked, message)
}

/// Those that the list names, as they are now. One that Orchard does not have is left out.
pub fn workflows(list: &ProposeTasks, own: &Pack, packs: &[Pack]) -> Workflows {
    let named = list.tasks.iter().filter_map(|line| {
        let id = &line.workflow;
        let kept = packs.iter().find_map(|pack| brief::kept(pack, id, own))?;
        let phases = kept.workflow.phases.into_iter().map(|phase| WorkflowPhase {
            name: phase.name,
            purpose: phase.purpose,
            proof: phase.proof,
            read_only: phase.read_only,
            skills: phase.skills,
        });
        let workflow = Workflow {
            name: kept.workflow.name,
            snapshot: kept.text,
            phases: phases.collect(),
        };
        Some((id.clone(), workflow))
    });
    named.collect()
}

pub fn list(list: ProposeTasks, workflows: &Workflows) -> Reply<List> {
    let tasks = list.tasks.into_iter().map(|task| line(task, workflows));
    Ok(List {
        why: list.why.trim().into(),
        tasks: tasks.collect::<Reply<_>>()?,
    })
}

fn line(task: ProposedTask, workflows: &Workflows) -> Reply<Line> {
    // Orchard's own sentences name the task by it, so it cannot add a line or hide something there.
    let title = task.title.split_whitespace().collect::<Vec<_>>();
    let title = visible(&title.join(" "));
    let Some(workflow) = workflows.get(&task.workflow) else {
        let why = format!(
            "“{title}” names the workflow {}, which Orchard does not have. read_plan has them all.",
            task.workflow
        );
        return Err(nothing_kept(&why));
    };
    let waits = task
        .waits
        .into_iter()
        .map(|one| wait(one, &title, workflow));
    Ok(Line {
        waits: waits.collect::<Reply<_>>()?,
        key: task.key,
        title,
        outcome: task.outcome.trim().into(),
        workflow: task.workflow,
        initiative: task.initiative,
        flag: task.flag,
        design: task.design.text,
        accept: task.design.accept,
        starts: task.starts.map(|starts| Suggested {
            account: starts.account,
            phases: starts.phases,
        }),
    })
}

fn wait(wait: ProposedWait, title: &str, workflow: &Workflow) -> Reply<LineWait> {
    let step = match (wait.step, &wait.phase) {
        (None, _) => Step::Phase(1),
        (Some(StepKind::Designing), _) => Step::Designing,
        (Some(StepKind::Merging), _) => Step::Merging,
        (Some(StepKind::Phase), name) => {
            let name = name.as_deref().unwrap_or_default();
            let place = workflow.phases.iter().position(|phase| phase.name == name);
            let place = place.and_then(|place| u32::try_from(place + 1).ok());
            Step::Phase(place.ok_or_else(|| nothing_kept(&no_such_phase(title, name)))?)
        }
    };
    let on = match (wait.on, wait.on_new) {
        (Some(id), None) => On::Task(id),
        (None, Some(key)) => On::New(key),
        // The contract refused these already.
        _ => return Err(nothing_kept("A wait has either `on` or `onNew`.")),
    };
    Ok(LineWait {
        step,
        on,
        until: wait.until.map_or(Reached::Merged, plans::point),
        why: wait.why.trim().into(),
    })
}

fn no_such_phase(title: &str, name: &str) -> String {
    format!("The workflow of “{title}” has no phase with the name {name}.")
}

/// What a Lead may know of these tasks. It can wait for one of another project, but does not learn how
/// that is called.
pub fn known_to_lead(project: &str, mut tasks: Vec<TaskLine>) -> Vec<TaskLine> {
    for task in tasks.iter_mut().filter(|task| task.project != project) {
        task.title = task.id.clone();
        task.phases.clear();
    }
    tasks
}

/// Why the store did not take the list, for the Lead.
pub fn not_proposed(why: &Misfit, list: &List, all: &Workflows, tasks: &[TaskLine]) -> Refusal {
    nothing_kept(&misfit(why, list, all, tasks))
}

/// What does not fit, in a sentence. `tasks` are those that exist.
fn misfit(why: &Misfit, list: &List, workflows: &Workflows, tasks: &[TaskLine]) -> String {
    let find = |key: &str| list.tasks.iter().find(|line| line.key == key);
    let title = |on: &On| match on {
        On::Task(id) => plans::title_of(tasks, id),
        On::New(key) => find(key).map_or("", |line| &line.title),
    };
    let phase = |on: &On, place: u32| match on {
        On::Task(id) => plans::phase_of(tasks, id, place),
        On::New(key) => {
            let workflow = find(key).and_then(|line| workflows.get(&line.workflow));
            let phase = workflow.and_then(|one| one.phases.get(place as usize - 1));
            phase.map_or("A phase", |phase| &phase.name)
        }
    };
    let own = On::New(why.line.clone());
    let its = title(&own);
    match &why.why {
        Unfit::SameKey => format!("Two tasks of this list have the key {}.", why.line),
        Unfit::NoSuchWorkflow => format!("“{its}” names a workflow that Orchard does not have."),
        Unfit::NoSuchPhase(name) => no_such_phase(its, name),
        Unfit::NoSuchAccount => format!("“{its}” names an account that Orchard does not have."),
        Unfit::AccountOfPlugin => format!(
            "“{its}” cannot start by itself on this account of a plugin, because each run there \
             needs a tap of its own."
        ),
        Unfit::NoSuchInitiative => {
            format!("“{its}” names an initiative that this project does not have.")
        }
        Unfit::InitiativeComplete(name) => {
            format!("“{its}” cannot go into “{name}”, because that initiative is complete.")
        }
        Unfit::Dropped(id) => format!(
            "“{its}” waits for “{}”, which was dropped.",
            plans::title_of(tasks, id)
        ),
        Unfit::EmptyTitle => format!("The task {} of this list has no title.", why.line),
        Unfit::DesignWaits(on) => format!(
            "The design of “{its}” cannot be approved with this list, because designing still \
             waits for “{}”. It has to stay a draft.",
            title(on)
        ),
        Unfit::EmptyFlag => format!("The flag of “{its}” has no name."),
        Unfit::Wait(orchard_core::wait::Refused::NoSuchTask(On::New(key))) => {
            format!("“{its}” waits for {key}, which is no key of this list.")
        }
        Unfit::Wait(orchard_core::wait::Refused::NoSuchTask(On::Task(id))) => {
            format!("“{its}” waits for the task {id}, which does not exist.")
        }
        Unfit::Wait(why) => {
            let words = plans::refused(why, &own, title, phase);
            format!("The waits of “{its}” do not fit. {words}")
        }
        Unfit::CannotStart => format!(
            "“{its}” cannot start by itself, because the list does not have its design approved \
             or names no phase."
        ),
        Unfit::Start(_) => format!("“{its}” cannot start by itself now."),
    }
}
