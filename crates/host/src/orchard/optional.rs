//! What a workflow leaves to the owner, in the words of the page. What a part may do is worked out from
//! its steps, never from what the workflow or the design says about it.

use orchard_packs::{Snapshot, Workflow};
use orchard_store::{self as store, Advice, Chosen, Fixed, OptionalView, Part};

use crate::desk::OfferedOptional;
use crate::types::{
    ChosenOptional, OffStep, Optional, OptionalAdvice, OptionalPart, WorkflowPhase,
};

/// Those of a workflow, each phase before its steps.
pub fn parts(workflow: &Workflow) -> Vec<store::Optional> {
    let mut all: Vec<store::Optional> = Vec::new();
    for step in &workflow.steps {
        let phase = step.phase.as_ref().zip(step.phase_optional.as_ref());
        let worth = step
            .optional
            .as_ref()
            .or_else(|| (step.parallel == Some(true)).then_some(&step.purpose));
        let step = worth.map(|worth| (&step.name, worth));
        let its = [(Part::Phase, phase), (Part::Step, step)];
        for (part, one) in its {
            let Some((name, worth)) = one else { continue };
            if all.iter().any(|one| (one.part, &one.name) == (part, name)) {
                continue;
            }
            all.push(store::Optional {
                part,
                name: name.clone(),
                worth: worth.clone(),
            });
        }
    }
    all
}

/// Those of a workflow as an agent reads them, each with the steps that it switches on.
pub fn offered(workflow: &Workflow) -> Vec<OfferedOptional> {
    let its = |one: &store::Optional| {
        let steps = workflow.steps.iter();
        let one = std::slice::from_ref(one);
        steps
            .filter(|step| is_optional(one, &step.name, step.phase.as_deref()))
            .map(|step| step.name.clone())
            .collect()
    };
    (parts(workflow).iter())
        .map(|one| OfferedOptional {
            part: shown(one.part),
            name: one.name.clone(),
            worth: one.worth.clone(),
            phases: its(one),
        })
        .collect()
}

/// Whether a step needs a choice of the owner, for itself or for its phase.
pub fn is_optional(parts: &[store::Optional], name: &str, part_of: Option<&str>) -> bool {
    parts.iter().any(|one| match one.part {
        Part::Phase => Some(&*one.name) == part_of,
        Part::Step => one.name == name,
    })
}

/// What an agent may do there. `steps` are all of the workflow.
fn may(part: Part, name: &str, steps: &[WorkflowPhase], parts: &[store::Optional]) -> String {
    let its = steps.iter().filter(|step| match part {
        // One that is optional itself stays off with its phase on, and says this itself.
        Part::Phase => {
            step.part_of.as_deref() == Some(name) && !is_optional_itself(parts, &step.name)
        }
        Part::Step => step.name == name,
    });
    let (reads, changes): (Vec<_>, Vec<_>) = its.partition(|step| step.read_only);
    let names = |steps: Vec<&WorkflowPhase>| {
        let names: Vec<_> = steps.iter().map(|step| &*step.name).collect();
        names.join(" and ")
    };
    match (reads.is_empty(), changes.is_empty()) {
        (_, true) => "An agent only reads here and changes no files.".into(),
        (true, false) => "An agent may change files, on a branch of its own.".into(),
        (false, false) => format!(
            "An agent may change files in {}, on a branch of its own, and only reads in {}.",
            names(changes),
            names(reads)
        ),
    }
}

fn is_optional_itself(parts: &[store::Optional], name: &str) -> bool {
    parts
        .iter()
        .any(|one| one.part == Part::Step && one.name == name)
}

pub fn shown(part: Part) -> OptionalPart {
    match part {
        Part::Phase => OptionalPart::Phase,
        Part::Step => OptionalPart::Step,
    }
}

pub fn by_part(part: OptionalPart) -> Part {
    match part {
        OptionalPart::Phase => Part::Phase,
        OptionalPart::Step => Part::Step,
    }
}

pub fn chosen(choices: Vec<ChosenOptional>) -> Vec<Chosen> {
    let choices = choices.into_iter().map(|one| Chosen {
        part: by_part(one.part),
        name: one.name,
        on: one.on,
    });
    choices.collect()
}

fn advice(advice: &Advice) -> OptionalAdvice {
    OptionalAdvice {
        on: advice.on,
        why: advice.why.clone(),
    }
}

/// Those of a workflow. Without a choice each is off. `None` without any.
pub fn of(
    parts: &[store::Optional],
    steps: &[WorkflowPhase],
    advised: &[Advice],
    chosen: &[Chosen],
) -> Option<Vec<Optional>> {
    let shown = parts.iter().map(|one| {
        let says = (advised.iter()).find(|says| (says.part, &says.name) == (one.part, &one.name));
        Optional {
            review_group: steps
                .iter()
                .find(|s| one.part == Part::Step && s.name == one.name && s.parallel == Some(true))
                .and_then(|s| s.part_of.clone()),
            part: shown(one.part),
            name: one.name.clone(),
            worth: one.worth.clone(),
            may: may(one.part, &one.name, steps, parts),
            on: (chosen.iter())
                .any(|choice| choice.on && (choice.part, &choice.name) == (one.part, &one.name)),
            advice: says.map(advice),
            fixed: None,
        }
    });
    Some(shown.collect()).filter(|all: &Vec<_>| !all.is_empty())
}

/// Those of a task, with what the newest approval chose.
pub fn of_task(view: &store::TaskView, snapshot: Option<&Snapshot>) -> Option<Vec<Optional>> {
    let workflow = &snapshot?.workflow;
    let steps: Vec<_> = workflow
        .steps
        .iter()
        .map(super::show::workflow_step)
        .collect();
    let mut all = of(&parts(workflow), &steps, &[], &[])?;
    for one in &mut all {
        let is_it = |view: &&OptionalView| (shown(view.part), &view.name) == (one.part, &one.name);
        // The database has each. One that it does not know could never be switched on.
        let Some(now) = view.optional.iter().find(is_it) else {
            continue;
        };
        one.on = now.on == Some(true);
        one.advice = now.advice.as_ref().map(advice);
        one.fixed = now.fixed.map(fixed);
    }
    Some(all)
}

fn fixed(why: Fixed) -> String {
    match why {
        Fixed::Done => "Its work is accepted. To leave it out, open that again first.",
        Fixed::Passed => {
            "Later work has begun without it. To switch it on, open the result before it again first."
        }
        Fixed::PassedFirst => "Later work has begun without it. Make a new task for it.",
        Fixed::Sent => "The task was sent without it. Make a new task for it.",
        Fixed::Merged => "The task was merged without it. Make a new task for it.",
    }
    .into()
}

/// The steps that are off, each with how many of the listed ones come before it.
pub fn off(task: &store::TaskSummary) -> Option<Vec<OffStep>> {
    let changes: Vec<_> = task.plan.changes.iter().map(|one| Some(&*one.id)).collect();
    let place = |line: Option<&str>| changes.iter().position(|one| *one == line);
    // Nobody is shown a step of a change that the design left out. One that designs is of none.
    let steps = (task.off.iter())
        .filter(|step| step.line.is_none() || place(step.line.as_deref()).is_some());
    let steps = steps.map(|step| {
        let own = (place(step.line.as_deref()), step.number);
        let before =
            (task.phases.iter()).filter(|phase| (place(phase.line.as_deref()), phase.number) < own);
        OffStep {
            shares_agent: step.shares_agent.then_some(true),
            id: step.id.clone(),
            name: step.name.clone(),
            after: before.count(),
            generation: step.generation,
            read_only: step.read_only,
            part_of: step.part_of.clone(),
            change_id: (step.line.as_deref())
                .and_then(|line| task.change_of_several(line))
                .map(|one| one.id.clone()),
        }
    });
    Some(steps.collect()).filter(|all: &Vec<_>| !all.is_empty())
}
