//! What the owner may send about initiatives and waits, and why some of it is not possible.

use std::collections::BTreeMap;

use orchard_core::{
    point::{NotTheirs, Point as Reached, Reading},
    wait::{Refused, Step, Wait, sentence},
};
use orchard_store::{self as store, Aim, Impossible, NewWait as Listed, TaskLine};

use crate::{desk::Reply, types::*};

/// As in `contracts/initiative/plan.schema.json` and `contracts/waits/plan.schema.json`.
const NAME: usize = 80;
const TEXT: usize = 1200;
const WHY: usize = 300;
const WAITS: usize = 20;
pub const FLAG: usize = 128;

fn invalid(message: impl Into<String>) -> Refusal {
    Refusal::new(Problem::Invalid, message)
}

fn words<'a>(what: &str, text: &'a str, most: usize) -> Reply<&'a str> {
    let text = text.trim();
    if text.is_empty() {
        return Err(invalid(format!("{what} is empty.")));
    }
    at_most(what, text, most)
}

fn at_most<'a>(what: &str, text: &'a str, most: usize) -> Reply<&'a str> {
    match text.chars().count() > most {
        true => Err(invalid(format!("{what} is longer than {most} characters."))),
        false => Ok(text),
    }
}

/// Of an initiative that is made together with a message to the Lead.
pub fn new_aim<'a>(new: &'a Option<NewAim>, there: &Option<String>) -> Reply<Option<Aim<'a>>> {
    match new {
        Some(_) if there.is_some() => Err(invalid("Name an initiative, or a new one. Not both.")),
        Some(new) => aim(&new.name, &new.goal, &new.reached_when, &new.wanted_by).map(Some),
        None => Ok(None),
    }
}

pub fn aim<'a>(
    name: &'a str,
    goal: &'a str,
    reached_when: &'a str,
    wanted_by: &'a Option<String>,
) -> Reply<Aim<'a>> {
    let wanted_by = wanted_by.as_deref();
    if wanted_by.is_some_and(|day| !is_day(day)) {
        return Err(invalid("This day does not exist."));
    }
    Ok(Aim {
        name: words("The name", name, NAME)?,
        // The owner may leave these two empty. The name has to do then.
        goal: at_most("The goal", goal.trim(), TEXT)?,
        reached_when: at_most(
            "How one sees that the goal is reached",
            reached_when.trim(),
            TEXT,
        )?,
        wanted_by,
    })
}

/// Such as 2027-01-30.
fn is_day(day: &str) -> bool {
    let digits = day.bytes().enumerate().all(|(place, byte)| match place {
        4 | 7 => byte == b'-',
        _ => byte.is_ascii_digit(),
    });
    if day.len() != 10 || !digits {
        return false;
    }
    let number = |from, to| day[from..to].parse::<u32>().unwrap_or(0);
    let (year, month, day) = (number(0, 4), number(5, 7), number(8, 10));
    let leap = year % 4 == 0 && (year % 100 != 0 || year % 400 == 0);
    let days = match month {
        2 if leap => 29,
        2 => 28,
        4 | 6 | 9 | 11 => 30,
        1..=12 => 31,
        _ => 0,
    };
    (1..=days).contains(&day)
}

/// The tasks of a warning, each with the state that was on screen.
pub fn seen(tasks: Vec<SeenTask>) -> Reply<BTreeMap<String, String>> {
    let count = tasks.len();
    let tasks = tasks.into_iter().map(|seen| (seen.task_id, seen.state));
    let tasks: BTreeMap<_, _> = tasks.collect();
    match tasks.len() == count {
        true => Ok(tasks),
        false => Err(invalid("A task is listed twice.")),
    }
}

pub fn flag(flag: &Option<String>) -> Reply<Option<&str>> {
    let good = |flag: &str| {
        let sign = |b: u8| b.is_ascii_alphanumeric() || b"._/-".contains(&b);
        flag.len() <= FLAG
            && flag.starts_with(|c: char| c.is_ascii_alphanumeric())
            && flag.bytes().all(sign)
    };
    match flag.as_deref() {
        Some(name) if !good(name) => Err(invalid(
            "The name of a flag has letters, digits, dots, slashes, hyphens and underscores.",
        )),
        flag => Ok(flag),
    }
}

/// `task` is the one that waits.
pub fn waits<'a>(task: &TaskLine, waits: &'a [NewWait]) -> Reply<Vec<Listed<'a>>> {
    if waits.len() > WAITS {
        return Err(invalid(format!("A task has at most {WAITS} waits.")));
    }
    let listed = waits.iter().map(|wait| {
        let step = match (wait.step, &wait.phase) {
            (StepKind::Designing, None) => Step::Designing,
            (StepKind::Merging, None) => Step::Merging,
            (StepKind::Phase, Some(name)) => {
                let place = task.steps().iter().position(|step| step == name);
                let place = place.and_then(|place| u32::try_from(place + 1).ok());
                Step::Phase(place.ok_or_else(|| {
                    invalid(format!("This task has no phase with the name {name}."))
                })?)
            }
            _ => return Err(invalid("Name the phase that waits, and only for a phase.")),
        };
        let why = wait.why.as_deref().unwrap_or_default().trim();
        Ok(Listed {
            step,
            on: &wait.on,
            until: point(wait.until),
            why: at_most("The reason", why, WHY)?,
        })
    });
    listed.collect()
}

pub fn point(point: Point) -> Reached {
    match point {
        Point::DesignApproved => Reached::DesignApproved,
        Point::Accepted => Reached::Accepted,
        Point::Merged => Reached::Merged,
        Point::FlagSome => Reached::FlagSome,
        Point::FlagEveryone => Reached::FlagEveryone,
        Point::Done => Reached::Done,
    }
}

/// Such as: Implement of “A” waits until “B” is merged. `step` is the part before the verb.
pub fn says<'a, Id: PartialEq>(
    step: &str,
    wait: &Wait<Id>,
    title: impl Fn(&Id) -> &'a str,
) -> String {
    sentence(step, &[(wait, Reading::NotYet)], |_| None, title).unwrap_or_default()
}

/// What of a task waits. `phase` gives the name of one of its phases, counted from 1.
pub fn step_name<'a>(step: Step, phase: impl Fn(u32) -> &'a str) -> &'a str {
    match step {
        Step::Designing => "Writing the brief",
        Step::Merging => "Merging",
        Step::Phase(place) => phase(place),
    }
}

/// Why these waits are not possible. `title` gives the title of a task, and `phase` the name of one of
/// its phases, counted from 1.
pub fn refused<'a, Id: PartialEq>(
    why: &Refused<Id>,
    own: &Id,
    title: impl Fn(&Id) -> &'a str,
    phase: impl Fn(&Id, u32) -> &'a str,
) -> String {
    let says = |task: &Id, wait: &Wait<Id>| {
        let step = step_name(wait.step, |place| phase(task, place));
        says(&format!("{step} of “{}”", title(task)), wait, &title)
    };
    match why {
        Refused::Itself => "A task cannot wait for itself.".into(),
        Refused::NoSuchTask(_) => "Orchard has no such task to wait for.".into(),
        Refused::NoSuchPhase(_) => "This task has no such phase.".into(),
        Refused::NoFlag(id) => format!(
            "“{}” ships behind no flag, so nothing can wait for one.",
            title(id)
        ),
        Refused::Repeated(wait) => format!(
            "Another wait in the list holds this back for as long already: {}",
            says(own, wait)
        ),
        Refused::Circle(circle) => {
            let each = circle.iter().map(|(id, wait)| says(id, wait));
            let each = each.collect::<Vec<_>>().join(" ");
            format!("None of these could ever start. {each}")
        }
    }
}

/// What one more wait of `own` would be about, with a reason for each task that cannot be meant.
pub fn could_wait(could: store::CouldWait, own: &TaskLine, tasks: &[TaskLine]) -> CouldWait {
    let title = |id: &String| title_of(tasks, id);
    let phase = |id: &String, place| phase_of(tasks, id, place);
    let (step, name) = match could.step {
        Step::Designing => (StepKind::Designing, None),
        Step::Phase(place) => (StepKind::Phase, Some(phase(&own.id, place).to_owned())),
        Step::Merging => (StepKind::Merging, None),
    };
    let not = could.not.into_iter().map(|(on, why)| CannotWait {
        why: match &why {
            // The list in question is not on screen, only the task.
            Refused::Repeated(_) => "This task waits for it already.".into(),
            Refused::Circle(circle) => {
                let between = circle.iter().find(|(_, wait)| wait.on == own.id);
                match between.filter(|(id, _)| *id != on) {
                    None => "It waits for this task, so both would wait for ever.".into(),
                    Some((id, _)) => format!(
                        "It waits for “{}”, which waits for this task. So all would wait for ever.",
                        title(id)
                    ),
                }
            }
            why => refused(why, &own.id, title, phase),
        },
        task_id: on,
    });
    CouldWait {
        step,
        phase: name,
        not: not.collect(),
    }
}

pub fn title_of<'a>(tasks: &'a [TaskLine], id: &str) -> &'a str {
    let task = tasks.iter().find(|task| task.id == id);
    task.map_or("", |task| &task.title)
}

pub fn phase_of<'a>(tasks: &'a [TaskLine], id: &str, place: u32) -> &'a str {
    let task = tasks.iter().find(|task| task.id == id);
    let step = task.and_then(|task| task.steps().get(place as usize - 1).copied());
    step.unwrap_or("A phase")
}

/// Why a plan cannot be set. `own` is the task that it is for, and `tasks` are all of them.
pub fn impossible(why: &Impossible, own: &TaskLine, tasks: &[TaskLine]) -> Refusal {
    let title = |id: &String| title_of(tasks, id);
    let (problem, message) = match why {
        Impossible::Wait(why) => {
            let problem = match why {
                Refused::NoSuchTask(_) => Problem::NotFound,
                _ => Problem::Blocked,
            };
            let phase = |id: &String, place| phase_of(tasks, id, place);
            (problem, refused(why, &own.id, title, phase))
        }
        Impossible::EmptyFlag => return invalid("The flag has no name."),
        Impossible::FlagNeeded(ids) => {
            let titles = ids.iter().map(|id| format!("“{}”", title(id)));
            let titles = titles.collect::<Vec<_>>().join(", ");
            let message =
                format!("The flag has to stay, because these tasks wait for it: {titles}.");
            (Problem::Blocked, message)
        }
    };
    Refusal::new(problem, message)
}

pub fn not_theirs(why: NotTheirs) -> Refusal {
    let words = match why {
        NotTheirs::OrchardKnows => {
            "Orchard knows this itself. Approve the brief or accept the result instead."
        }
        NotTheirs::NotAccepted => "There is no accepted result yet that this could be about.",
        NotTheirs::NothingToMerge => {
            "This task only reads what somebody else wrote, so it is done once you accept it."
        }
        NotTheirs::NoFlag => "This task ships behind no flag.",
        NotTheirs::NotMerged => {
            "Its flag is about all changes of this task, and one of them is not merged. Say of each change \
             first that it is merged."
        }
    };
    Refusal::new(Problem::Blocked, words)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_real_day_is_one() {
        for day in ["2027-01-30", "2028-02-29", "2000-02-29", "2027-12-31"] {
            assert!(is_day(day), "{day}");
        }
        for day in [
            "2027-02-29",
            "2100-02-29",
            "2027-04-31",
            "2027-13-01",
            "2027-00-10",
            "2027-01-00",
            "2027-1-30",
            "27-01-30",
            "2027/01/30",
            "2027-01-3x",
            "2027-01-30 ",
            "tomorrow",
            "",
        ] {
            assert!(!is_day(day), "{day}");
        }
    }

    #[test]
    fn a_flag_has_a_plain_name() {
        for name in ["new-charts", "team/New_charts.2"] {
            assert_eq!(flag(&Some(name.into())).unwrap(), Some(name));
        }
        assert_eq!(flag(&None).unwrap(), None);
        for name in ["", "-x", "new charts", "“x”", &"x".repeat(129)] {
            assert!(flag(&Some(name.into())).is_err(), "{name}");
        }
    }
}
