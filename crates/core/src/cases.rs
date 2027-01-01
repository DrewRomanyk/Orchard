use std::collections::{BTreeMap, BTreeSet};

use serde_json::Value;

use crate::{
    initiative::{
        self, Refused as NotComplete, Standing, Warning, complete, could_not_check, standing,
        what_stays,
    },
    phase::{self, Blocker, Outcome, Status, Worker, went_ahead},
    point::{News, Point, Reading, Source, Stage, Task, Word, number},
    wait::{
        About, Affected, Flag, Listed, Other, Refused, Sent, Step, Wait, cannot_wait, check,
        holding, in_vain, lead_may_set, news, sentence, turned,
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
        "not_yet" => Reading::NotYet,
        "unknown" => Reading::Unknown,
        "dropped" => Reading::Dropped,
        "no_flag" => Reading::NoFlag,
        other => panic!("no reading {other}"),
    }
}

fn stage(name: &str) -> Stage {
    match name {
        "open" => Stage::Open,
        "on_its_way" => Stage::OnItsWay,
        "done" => Stage::Done,
        "dropped" => Stage::Dropped,
        other => panic!("no stage {other}"),
    }
}

/// `designing`, `merging` or the name of a phase, and the same in a sentence.
fn step(name: &str) -> (Step, String) {
    match name {
        "designing" => (Step::Designing, "Writing the brief".into()),
        "merging" => (Step::Merging, "Merging".into()),
        phase => {
            let all: Value = serde_json::from_str(WAITS).unwrap();
            let phases = all["phases"].as_array().unwrap();
            let at = phases.iter().position(|name| name == phase).unwrap();
            (Step::Phase(u32::try_from(at).unwrap() + 1), phase.into())
        }
    }
}

fn named(step: Step) -> String {
    let all: Value = serde_json::from_str(WAITS).unwrap();
    match step {
        Step::Designing => "Writing the brief".into(),
        Step::Phase(at) => all["phases"][at as usize - 1].as_str().unwrap().into(),
        Step::Merging => "Merging".into(),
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
        old: false,
    }
}

fn task<'a>(case: &'a Value, words: &'a [Word<'a>]) -> Task<'a> {
    known(&case["task"], words)
}

fn known<'a>(task: &'a Value, words: &'a [Word<'a>]) -> Task<'a> {
    Task {
        approved: yes(&task["approved"]),
        result: task["result"].as_str(),
        flag: task["flag"].as_str(),
        dropped: yes(&task["dropped"]),
        words,
        ..Task::default()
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
        let stage = stage(text(&case, "stage"));
        let done = task.done(case["doneSince"].as_i64(), 9);
        assert_eq!(task.stage(done.is_some()), stage, "{}", case["name"]);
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
        let sent = |wait: &Wait<String>| match case["sent"][&wait.on].as_str()? {
            "open" => Some(Sent::Open),
            "merged" => Some(Sent::Merged),
            other => panic!("no such state: {other}"),
        };
        let says = sentence(&name, &holding, sent, |id| text(&all["titles"], id));
        assert_eq!(says.as_deref(), case["says"].as_str(), "{}", case["name"]);
        assert_eq!(holding.is_empty(), says.is_none(), "{}", case["name"]);
    }
}

#[test]
fn the_news_say_what_is_freed_and_what_waits_again() {
    let all: Value = serde_json::from_str(WAITS).unwrap();
    let title = |id: &str| text(&all["titles"], id);
    for case in waits_cases("news") {
        let lists = case["waits"].as_object().unwrap();
        let mut tasks = case["tasks"].as_object().unwrap().clone();
        let mut words: BTreeMap<String, Value> = BTreeMap::new();
        let mut said: BTreeMap<_, _> = tasks
            .keys()
            .map(|id| (id.clone(), case["announced"][id].as_str().map(point)))
            .collect();
        let mut done: BTreeMap<_, _> = tasks.keys().map(|id| (id.clone(), None)).collect();
        // Words that nobody read since the flag of their task last changed.
        let mut old = BTreeSet::new();
        let listed = |field: &str, id: &str| {
            let list = case[field].as_array();
            list.is_some_and(|list| list.iter().any(|one| one == id))
        };
        let mut free: BTreeMap<_, _> = lists
            .keys()
            .map(|id| (id.clone(), listed("free", id)))
            .collect();
        for (number, event) in case["events"].as_array().unwrap().iter().enumerate() {
            let before = tasks.clone();
            let changed = |field: &str| event[field].as_object().cloned().unwrap_or_default();
            tasks.extend(changed("tasks"));
            words.extend(changed("words"));
            let mut heard: BTreeMap<_, Vec<_>> = BTreeMap::new();
            for (id, said) in &words {
                for said in said.as_array().unwrap() {
                    let key = (
                        id.clone(),
                        format!("{} {} {}", said["by"], said["point"], said["flag"]),
                    );
                    let word = word(said);
                    if word.fresh {
                        old.remove(&key);
                    } else if before[id]["flag"] != tasks[id]["flag"] {
                        old.insert(key.clone());
                    }
                    let old = old.contains(&key);
                    heard.entry(id).or_default().push(Word { old, ..word });
                }
            }
            let words = heard;
            let find = |id: &String| {
                let words = words.get(id).map_or(&[][..], |words| &words[..]);
                let Some(task) = tasks.get(id) else {
                    return Some(Task::default());
                };
                Some(Task {
                    new_flag: before[id]["flag"] != task["flag"],
                    ..known(task, words)
                })
            };
            let dropped = tasks
                .iter()
                .find(|(id, task)| yes(&task["dropped"]) && !yes(&before[*id]["dropped"]));
            let mut about = None;
            for (id, said) in &mut said {
                let (now, news) = find(id).unwrap().news(*said);
                *said = now;
                if let Some(news) = news {
                    assert!(about.is_none(), "{}: one at a time", case["name"]);
                    about = Some((title(id), news));
                }
            }
            let mut steps = Vec::new();
            for (id, free) in &mut free {
                let at = case["at"][id].as_str().map(step);
                let kind = at.as_ref().map(|(step, _)| *step);
                if let Some(now) = turned(&waits(&lists[id]), kind, *free, find) {
                    *free = now;
                    steps.push((at.unwrap().1, title(id), now, listed("begun", id)));
                }
            }
            let steps: Vec<_> = steps
                .iter()
                .map(|(step, title, free, begun)| Affected {
                    step,
                    title,
                    free: *free,
                    begun: *begun,
                })
                .collect();
            let mut never = Vec::new();
            for id in lists.keys() {
                let at = case["at"][id].as_str().map(|at| step(at).0);
                let vain = dropped
                    .and_then(|(on, _)| in_vain(&waits(&lists[id]), at, (on, &find(on).unwrap())));
                never.extend(vain.map(|step| (named(step), title(id))));
            }
            if let (None, Some((on, _)), false) = (about, dropped, never.is_empty()) {
                about = Some((title(on), News::DROPPED));
            }
            let about = about.map(|(title, news)| About {
                title,
                news,
                without: &[],
            });
            let never: Vec<_> = never
                .iter()
                .map(|(step, title)| (&**step, *title))
                .collect();
            let says = (about.is_some() || !steps.is_empty()).then(|| news(about, &steps, &never));
            let name = &case["name"];
            assert_eq!(says.as_deref(), event["says"].as_str(), "{name}: {number}");
            for (id, since) in &mut done {
                let now = find(id).unwrap();
                *since = now.done(*since, i64::try_from(number).unwrap());
                for (name, expected) in event["reads"][id].as_object().into_iter().flatten() {
                    let expected = reading(expected.as_str().unwrap());
                    assert_eq!(
                        now.reads(point(name)),
                        expected,
                        "{} {number}: {name}",
                        case["name"]
                    );
                }
                if let Some(expected) = event["stage"][id].as_str() {
                    let is = now.stage(since.is_some());
                    assert_eq!(is, stage(expected), "{name}: {number}");
                }
            }
        }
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
        let may = lead_may_set(yes(&case["approved"]), (flag, &now), next, |_| false);
        assert_eq!(may, yes(&case["leadMay"]), "{}", case["name"]);
    }
}

/// How many of the first phases of a task design.
fn designs(case: &Value) -> impl Fn(&String) -> u32 {
    |id| {
        u32::from(
            case["designs"]
                .as_array()
                .is_some_and(|all| all.iter().any(|one| *one == id.as_str())),
        )
    }
}

#[test]
fn a_circle_is_about_steps_and_points() {
    for case in waits_cases("circles") {
        let lists = case["waits"].as_object().unwrap();
        let designs = designs(&case);
        let mut all = BTreeMap::new();
        let mut refused = false;
        for (task, list) in lists {
            let list = waits(list);
            match check(task, 3, &list, &all, &designs, |_| {
                Some(Other {
                    has_flag: false,
                    followed: false,
                })
            }) {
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

/// What the owner can choose from and what is refused afterwards are one rule.
#[test]
fn what_cannot_be_chosen_is_what_would_be_refused() {
    for case in waits_cases("circles") {
        let lists = case["waits"].as_object().unwrap();
        let designs = designs(&case);
        let (last, list) = lists.iter().next_back().unwrap();
        let mut list = waits(list);
        let wait = list.pop().unwrap();
        let mut all: BTreeMap<_, _> = lists.iter().map(|(id, l)| (id.clone(), waits(l))).collect();
        all.insert(last.clone(), list);
        let others = [(wait.on.clone(), wait.until), ("free".into(), wait.until)];
        let not = cannot_wait(last, 3, wait.step, &all, &designs, others.clone(), |_| {
            false
        });
        let circle = not
            .iter()
            .any(|(on, why)| *on == wait.on && matches!(why, Refused::Circle(_)));
        assert_eq!(circle, yes(&case["circle"]), "{}", case["name"]);
        assert!(not.iter().all(|(on, _)| on != "free"), "{}", case["name"]);

        all.entry(last.clone()).or_default().push(Wait {
            step: wait.step,
            on: "free".into(),
            until: wait.until,
        });
        let again = cannot_wait(last, 3, wait.step, &all, &designs, others, |_| false);
        let free = again.iter().find(|(on, _)| on == "free");
        assert!(
            matches!(free, Some((_, Refused::Repeated(_)))),
            "{}",
            case["name"]
        );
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
            waits: false,
            below: phase::Below::Usual,
            elsewhere: false,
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
            let tasks = case[field].as_object().into_iter().flatten();
            tasks
                .map(|(id, state)| (id.clone(), state.to_string()))
                .collect()
        };
        let warning = |open, unchecked| Warning {
            open: tasks(open),
            unchecked: tasks(unchecked),
        };
        let now = warning("open", "unchecked");
        let named = warning("named", "namedUnchecked");
        let expected = match text(&case, "answer") {
            "confirmed" => {
                let drops = case["drops"].as_array().unwrap().iter();
                Ok(drops.map(|id| id.as_str().unwrap()).collect())
            }
            "ask_again" => Err(NotComplete::AskAgain),
            "already" => Err(NotComplete::Already),
            other => panic!("no answer {other}"),
        };
        let is = complete(yes(&case["confirmed"]), &now, &named);
        let is = is.map(|drops| drops.into_iter().map(String::as_str).collect::<Vec<_>>());
        assert_eq!(is, expected, "{}", case["name"]);
    }
}

#[test]
fn the_warning_says_what_stays() {
    for case in cases(INITIATIVES, "unchecked") {
        let says = could_not_check("Draw with the new engine", text(&case, "lastRead"));
        assert_eq!(says, text(&case, "says"), "{}", case["name"]);
    }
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
