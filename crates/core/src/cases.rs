//! The rules answer every case that the contracts list.

use std::collections::BTreeMap;

use serde_json::Value;

use crate::{
    initiative::{self, Refused as NotComplete, Standing, complete, standing, what_stays},
    phase::{self, Blocker, Outcome, Status, Worker, went_ahead},
    point::{Point, Reading, Source, Stage, Task, Word, change, number},
    wait::{
        Affected, Flag, Listed, Other, Refused, Step, Wait, check, holding, lead_may_set, news,
        sentence, turned,
    },
};

fn cases(text: &str, about: &str) -> Vec<Value> {
    let all: Value = serde_json::from_str(text).unwrap();
    let cases = all[about].as_array().unwrap().clone();
    assert!(!cases.is_empty(), "{about}");
    cases
}

const WAITS: &str = include_str!("../../../contracts/waits/cases.json");
const INITIATIVES: &str = include_str!("../../../contracts/initiative/cases.json");

fn waits_cases(about: &str) -> Vec<Value> {
    cases(WAITS, about)
}

fn text<'a>(value: &'a Value, field: &str) -> &'a str {
    value[field]
        .as_str()
        .unwrap_or_else(|| panic!("{field} in {value}"))
}

fn yes(value: &Value) -> bool {
    value.as_bool().unwrap_or(false)
}

fn point(name: &str) -> Point {
    match name {
        "design_approved" => Point::DesignApproved,
        "accepted" => Point::Accepted,
        "merged" => Point::Merged,
        "flag_some" => Point::FlagSome,
        "flag_everyone" => Point::FlagEveryone,
        "done" => Point::Done,
        other => panic!("no point {other}"),
    }
}

fn reading(name: &str) -> Reading {
    match name {
        "reached" => Reading::Reached,
        "unread" => Reading::Unread,
        "not_yet" => Reading::NotYet,
        "unknown" => Reading::Unknown,
        "dropped" => Reading::Dropped,
        "no_flag" => Reading::NoFlag,
        other => panic!("no reading {other}"),
    }
}

/// `designing`, `merging` or the name of a phase, and the same in a sentence.
fn step(name: &str) -> (Step, String) {
    match name {
        "designing" => (Step::Designing, "Designing".into()),
        "merging" => (Step::Merging, "Merging".into()),
        phase => {
            let all: Value = serde_json::from_str(WAITS).unwrap();
            let phases = all["phases"].as_array().unwrap();
            let at = phases.iter().position(|name| name == phase).unwrap();
            (Step::Phase(u32::try_from(at).unwrap() + 1), phase.into())
        }
    }
}

fn wait(value: &Value) -> Wait<String> {
    let usual = Wait::on(text(value, "on").into());
    let named = value["step"].as_str().map(|kind| match kind {
        "phase" => step(text(value, "phase")).0,
        kind => step(kind).0,
    });
    Wait {
        step: named.unwrap_or(usual.step),
        until: value["until"].as_str().map_or(usual.until, point),
        ..usual
    }
}

fn waits(value: &Value) -> Vec<Wait<String>> {
    value.as_array().unwrap().iter().map(wait).collect()
}

fn words(case: &Value) -> Vec<Word<'_>> {
    case["words"].as_array().unwrap().iter().map(word).collect()
}

fn word(word: &Value) -> Word<'_> {
    Word {
        source: match text(word, "by") {
            "repository" => Source::Repository,
            "owner" => Source::Owner,
            name => Source::Connector(name),
        },
        point: point(text(word, "point")),
        reached: word["yes"].as_bool().unwrap(),
        result: text(word, "result"),
        flag: word["flag"].as_str(),
        at: word["at"].as_i64().unwrap(),
        fresh: word["fresh"].as_bool().unwrap_or(true),
    }
}

fn task<'a>(case: &'a Value, words: &'a [Word<'a>]) -> Task<'a> {
    Task {
        approved: yes(&case["task"]["approved"]),
        result: case["task"]["result"].as_str(),
        flag: case["task"]["flag"].as_str(),
        dropped: yes(&case["task"]["dropped"]),
        words,
    }
}

#[test]
fn a_point_is_reached_when_somebody_who_can_know_says_so() {
    for case in waits_cases("said") {
        let words = words(&case);
        let task = task(&case, &words);
        for (name, expected) in case["reads"].as_object().unwrap() {
            let expected = reading(expected.as_str().unwrap());
            assert_eq!(
                task.reads(point(name)),
                expected,
                "{name}: {}",
                case["name"]
            );
        }
        let stage = match text(&case, "stage") {
            "open" => Stage::Open,
            "on_its_way" => Stage::OnItsWay,
            "done" => Stage::Done,
            "dropped" => Stage::Dropped,
            other => panic!("no stage {other}"),
        };
        assert_eq!(task.stage(), stage, "{}", case["name"]);
    }
}

#[test]
fn only_another_answer_gets_a_new_number() {
    for case in waits_cases("numbers") {
        let says = word(&case["says"]);
        let number = number(&words(&case), &says);
        assert_eq!(Some(number), case["at"].as_i64(), "{}", case["name"]);
    }
}

#[test]
fn a_tap_of_the_owner_names_all_that_it_sets_and_overrules() {
    for case in waits_cases("taps") {
        let words = words(&case);
        let said = case["yes"].as_bool().unwrap();
        let tap = task(&case, &words).owner_says(point(text(&case, "point")), said);
        let tap = tap.unwrap();
        let names = |field: &str| {
            let names = case[field].as_array().unwrap().iter();
            names.map(|name| name.as_str().unwrap().to_owned())
        };
        let sets: Vec<_> = names("sets").map(|name| point(&name)).collect();
        assert_eq!(tap.sets, sets, "{}", case["name"]);
        let listed = case["words"].as_array().unwrap().iter().zip(&words);
        let overruled = tap.overrules.iter().map(|no| {
            let mut listed = listed.clone();
            let (no, _) = listed.find(|(_, word)| std::ptr::eq(*word, *no)).unwrap();
            format!("{}: {}", text(no, "by"), text(no, "point"))
        });
        let overruled: Vec<_> = overruled.collect();
        let expected: Vec<_> = names("overrules").collect();
        assert_eq!(overruled, expected, "{}", case["name"]);
    }
}

#[test]
fn a_waiting_step_says_what_it_waits_for() {
    let all: Value = serde_json::from_str(WAITS).unwrap();
    for case in waits_cases("waiting") {
        let (step, name) = step(text(&case, "step"));
        let waits = waits(&case["waits"]);
        let holding = holding(&waits, step, |on, until| {
            let known = case["reads"][on].as_object().unwrap();
            let mut known = known.iter();
            let found = known.find(|(name, _)| point(name) == until);
            reading(found.unwrap().1.as_str().unwrap())
        });
        let says = sentence(&name, &holding, |id| text(&all["titles"], id));
        assert_eq!(says.as_deref(), case["says"].as_str(), "{}", case["name"]);
        assert_eq!(holding.is_empty(), says.is_none(), "{}", case["name"]);
    }
}

#[test]
fn the_news_say_what_is_freed_and_what_waits_again() {
    let all: Value = serde_json::from_str(WAITS).unwrap();
    let title = |id: &str| text(&all["titles"], id);
    let phases = all["phases"].as_array().unwrap();
    for case in waits_cases("news") {
        let lists = case["waits"].as_object().unwrap().iter();
        let lists = lists.map(|(id, list)| (id.clone(), waits(list))).collect();
        let (task, until) = (text(&case, "task"), point(text(&case, "point")));
        let (was, is) = (reading(text(&case, "was")), reading(text(&case, "is")));
        // Everything before the point stays reached, and no other task reached anything.
        let reads = |reading: Reading| {
            move |on: &String, point: Point| {
                if on == task && point == until {
                    reading
                } else if on == task && point < until {
                    Reading::Reached
                } else {
                    Reading::NotYet
                }
            }
        };
        let at = |id: &String| case["at"][id].as_str().map(|name| step(name).0);
        let now = turned(&lists, at, reads(was), reads(is));
        let Some(reached) = change(was, is) else {
            assert!(now.freed.is_empty(), "{}", case["name"]);
            assert!(now.held.is_empty(), "{}", case["name"]);
            assert!(case["says"].is_null(), "{}", case["name"]);
            continue;
        };
        let (steps, none) = if reached {
            (now.freed, now.held)
        } else {
            (now.held, now.freed)
        };
        assert!(none.is_empty(), "{}", case["name"]);
        let begun = |id: &String| {
            let begun = case["begun"].as_array();
            begun.is_some_and(|begun| begun.iter().any(|one| one == id))
        };
        let steps = steps.iter().map(|(id, step)| Affected {
            step: match step {
                Step::Designing => "Designing",
                Step::Phase(at) => phases[*at as usize - 1].as_str().unwrap(),
                Step::Merging => "Merging",
            },
            title: title(id),
            begun: begun(id),
        });
        let steps: Vec<_> = steps.collect();
        let says = news(title(task), until, reached, &steps);
        assert_eq!(says, text(&case, "says"), "{}", case["name"]);
    }
}

#[test]
fn the_lead_makes_it_stricter_and_the_owner_looser() {
    for case in waits_cases("changes") {
        let now = case["now"].as_array().unwrap().iter().map(|value| Listed {
            wait: wait(value),
            by_owner: yes(&value["byOwner"]),
        });
        let now: Vec<_> = now.collect();
        let flag = Flag {
            name: case["flag"][0].as_str(),
            by_owner: yes(&case["flagByOwner"]),
        };
        let next = waits(&case["next"]);
        let next = (case["flag"][1].as_str(), &next[..]);
        let may = lead_may_set(yes(&case["approved"]), (flag, &now), next);
        assert_eq!(may, yes(&case["leadMay"]), "{}", case["name"]);
    }
}

#[test]
fn a_circle_is_about_steps_and_points() {
    for case in waits_cases("circles") {
        let lists = case["waits"].as_object().unwrap();
        let mut all = BTreeMap::new();
        let mut refused = false;
        for (task, list) in lists {
            let list = waits(list);
            match check(task, 3, &list, &all, |_| Some(Other { has_flag: false })) {
                Ok(()) => drop(all.insert(task.clone(), list)),
                Err(Refused::Circle(path)) => {
                    assert_eq!(path.len(), lists.len(), "{}", case["name"]);
                    refused = true;
                }
                Err(other) => panic!("{other:?}: {}", case["name"]),
            }
        }
        assert_eq!(refused, yes(&case["circle"]), "{}", case["name"]);
    }
}

#[test]
fn a_step_that_runs_is_never_stopped_by_a_wait() {
    for case in waits_cases("running") {
        let facts = phase::Facts {
            approved: true,
            previous_done: true,
            held: yes(&case["held"]),
            worker: match text(&case, "worker") {
                "never" => Worker::Never,
                "active" => Worker::Active,
                "ended" => Worker::Ended,
                other => panic!("no worker {other}"),
            },
            read_again: yes(&case["readAgain"]),
            open_question: false,
            news: false,
            outcome: match case["result"].as_str() {
                None => Outcome::Nothing,
                Some("proposed") => Outcome::Proposed,
                Some("accepted") => Outcome::Accepted,
                Some(other) => panic!("no result {other}"),
            },
        };
        let status = match text(&case, "status") {
            "ready" => Status::Ready,
            "waits" => Status::Blocked(Blocker::OtherTask),
            "read_again" => Status::Blocked(Blocker::ReadAgain),
            "working" => Status::Working,
            "result" => Status::Result,
            "done" => Status::Done,
            other => panic!("no status {other}"),
        };
        assert_eq!(phase::status(facts), status, "{}", case["name"]);
        assert_eq!(
            went_ahead(facts),
            yes(&case["wentAhead"]),
            "{}",
            case["name"]
        );
    }
}

#[test]
fn an_initiative_asks_and_only_the_owner_completes_it() {
    for case in cases(INITIATIVES, "standing") {
        let tasks = case["tasks"].as_array().unwrap().iter().map(|task| {
            let at = |field: &str| task[field].as_i64();
            match (at("done"), at("dropped")) {
                (Some(at), _) => initiative::Task::Done { at },
                (_, Some(at)) => initiative::Task::Dropped { at },
                _ => initiative::Task::Open,
            }
        });
        let tasks: Vec<_> = tasks.collect();
        let expected = match text(&case, "standing") {
            "empty" => Standing::Empty,
            "under_way" => Standing::UnderWay,
            "asks" => Standing::Asks,
            "open_again" => Standing::OpenAgain,
            "completing" => Standing::Completing,
            "completed" => Standing::Completed,
            other => panic!("no standing {other}"),
        };
        let is = standing(initiative::Facts {
            confirmed: yes(&case["confirmed"]),
            running: case["running"].as_u64().unwrap_or(0).try_into().unwrap(),
            opened_again: case["openedAgain"].as_i64(),
            tasks: &tasks,
        });
        assert_eq!(is, expected, "{}", case["name"]);
    }
    for case in cases(INITIATIVES, "completing") {
        let tasks = |field: &str| -> BTreeMap<String, String> {
            let tasks = case[field].as_object().unwrap().iter();
            tasks
                .map(|(id, state)| (id.clone(), state.as_str().unwrap().into()))
                .collect()
        };
        let (open, named) = (tasks("open"), tasks("named"));
        let expected = match text(&case, "answer") {
            "confirmed" => {
                let drops = case["drops"].as_array().unwrap().iter();
                Ok(drops.map(|id| id.as_str().unwrap()).collect())
            }
            "ask_again" => Err(NotComplete::AskAgain),
            "already" => Err(NotComplete::Already),
            other => panic!("no answer {other}"),
        };
        let is = complete(yes(&case["confirmed"]), &open, &named);
        let is = is.map(|drops| drops.into_iter().map(String::as_str).collect::<Vec<_>>());
        assert_eq!(is, expected, "{}", case["name"]);
    }
}

#[test]
fn the_warning_says_what_stays() {
    for case in cases(INITIATIVES, "stays") {
        let words = words(&case);
        let says = what_stays(
            "Draw with the new engine",
            &task(&case, &words),
            case["flagIsOnFor"].as_str(),
        );
        assert_eq!(says, text(&case, "says"), "{}", case["name"]);
    }
}
