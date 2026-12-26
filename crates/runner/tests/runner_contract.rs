//! Rust reads the same lines as every other language, and refuses the same ones.

#[path = "runner_contract/bridge.rs"]
mod bridge;
#[path = "runner_contract/schema.rs"]
mod schema;

use std::{
    collections::VecDeque,
    fs,
    path::{Path, PathBuf},
    sync::Mutex,
    thread,
    time::{Duration, Instant},
};

use orchard_runner::contract::{
    Answer, Argument, Count, Decide, Description, EACH_ASKED, Few, FullPath, Hint, Id,
    LONGEST_LINE, Left, Limit, Listed, Look, Looked, MOST_ASKED, Message, ModelsOf, Moment, Name,
    NoAnswer, Planned, Prepare, Prepared, Reply, Request, RoomFor, RoomPlan, Run, RunId, Runner,
    Set, Settled, Started, Talk, Wait, Why, Words, ask,
};
use serde_json::{Value, json};

fn folder() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../contracts/runner")
}

fn examples() -> Vec<String> {
    let files = fs::read_dir(folder()).unwrap();
    let names = files.map(|entry| entry.unwrap().file_name().into_string().unwrap());
    let names: Vec<_> = names
        .filter(|name| name.ends_with(".json"))
        .filter(|name| !name.contains("schema") && !name.contains("refused"))
        .collect();
    assert!(names.len() >= 7);
    names
}

fn load(file: &str) -> Value {
    serde_json::from_slice(&fs::read(folder().join(file)).unwrap()).unwrap()
}

fn read_request(line: &Value) -> Result<Request, NoAnswer> {
    Request::read(line.to_string().as_bytes())
}

fn read_answer(line: &Value) -> Result<Answer, NoAnswer> {
    Answer::read(line.to_string().as_bytes())
}

fn request(line: &Value) -> Request {
    read_request(line).unwrap()
}

fn answer(line: &Value) -> Answer {
    read_answer(line).unwrap()
}

/// Sends the request when everything before was heard.
fn say(talk: &mut Talk, (asked, told): &(Value, Value)) -> Result<(), NoAnswer> {
    let asked = request(asked);
    let sent = talk.sends(&asked);
    talk.exchange(sent, &asked, &answer(told))
}

/// Each request with its answer, from a file in which no calls overlap.
fn exchanges(file: &str) -> Vec<(Value, Value)> {
    let mut asked = None;
    let mut all = vec![];
    for step in load(file)["steps"].as_array().unwrap() {
        if let Some(line) = step.get("orchard") {
            asked = Some(line.clone());
        } else if let Some(line) = step.get("runner") {
            all.push((asked.take().unwrap(), line.clone()));
        }
    }
    all
}

/// The first exchange of this call in the example, with some of it changed.
fn said(call: &Value, changes: &Value) -> (Value, Value) {
    let all = exchanges("example.json");
    let found = all.into_iter().find(|(asked, _)| asked["call"] == *call);
    let (mut asked, mut told) = found.unwrap();
    for (line, side) in [(&mut asked, "request"), (&mut told, "answer")] {
        for (key, value) in changes[side].as_object().into_iter().flatten() {
            line[key] = value.clone();
        }
    }
    (asked, told)
}

fn is_contradiction(told: Result<(), NoAnswer>) -> bool {
    matches!(told, Err(NoAnswer::Contradiction(_)))
}

#[test]
fn every_example_fits() {
    for file in examples() {
        // Calls can overlap, so each request keeps the moment at which it was sent.
        let mut asked: Vec<(Request, Moment)> = vec![];
        let mut talk = Talk::default();
        for step in load(&file)["steps"].as_array().unwrap() {
            if let Some(line) = step.get("orchard") {
                let request = request(line);
                let sent = talk.sends(&request);
                asked.push((request, sent));
            } else if let Some(line) = step.get("runner") {
                let same = |(asked, _): &(Request, _)| {
                    serde_json::to_value(asked).unwrap()["call"] == line["call"]
                };
                let (request, sent) = asked.remove(asked.iter().position(same).unwrap());
                let told = talk.exchange(sent, &request, &answer(line));
                assert_eq!(told, Ok(()), "{file}: {line}");
            } else if step.get("lost").is_some() {
                asked.pop().unwrap();
            }
        }
        assert!(asked.is_empty(), "{file}");
    }
}

#[test]
fn a_changed_line_is_refused() {
    for case in load("refused.json").as_array().unwrap() {
        let side = if case.get("request").is_some() {
            "request"
        } else {
            "answer"
        };
        let (asked, told) = said(&case[side], &json!({ side: case["change"] }));
        let (asked, told) = (read_request(&asked), read_answer(&told));
        if case.get("rule").is_some() {
            assert!(asked.is_ok() && told.is_ok(), "{}", case["why"]);
        }
        if let (Ok(asked), Ok(told)) = (asked, told) {
            let mut talk = Talk::default();
            let sent = talk.sends(&asked);
            let refused = talk.exchange(sent, &asked, &told);
            assert!(is_contradiction(refused), "{}", case["why"]);
        }
    }
}

fn plan(line: &Value) -> Option<RoomPlan> {
    match read_answer(line) {
        Ok(Answer::Room(Planned::Room(plan))) => Some(*plan),
        _ => None,
    }
}

#[test]
fn a_room_that_holds_too_much_is_refused() {
    let all = load("refused-rooms.json");
    let home = Path::new(all["home"].as_str().unwrap());
    let closed = all["closed"].as_array().unwrap().iter();
    let closed: Vec<_> = closed.map(|one| Path::new(one.as_str().unwrap())).collect();
    let fits = plan(&all["room"]).unwrap();
    let with = |change: &Value| {
        let mut line = all["room"].clone();
        for (key, value) in change.as_object().unwrap() {
            line[key] = value.clone();
        }
        plan(&line)
    };
    let same = with(&all["same"]).unwrap();
    for one in [&fits, &same] {
        assert_eq!(one.check(home, &closed, Some(&fits)), Ok(()));
    }
    for case in all["refused"].as_array().unwrap() {
        let told = with(&case["change"]).map(|changed| changed.check(home, &closed, None));
        let because = case.get("because").map(|why| why.as_str().unwrap());
        match (told, because) {
            (None, None) => {}
            (Some(Err(NoAnswer::Contradiction(why))), Some(because)) => assert_eq!(why, because),
            (told, _) => panic!("{}: {told:?}", case["why"]),
        }
    }
    for (key, value) in all["changed"].as_object().unwrap() {
        let changed = with(&json!({ key: value })).unwrap();
        assert_eq!(changed.check(home, &closed, None), Ok(()), "{key}");
        let told = changed.check(home, &closed, Some(&fits));
        let another = NoAnswer::Contradiction("The owner confirmed another room");
        assert_eq!(told, Err(another), "{key}");
    }
}

#[test]
fn a_room_holds_only_what_is_really_there() {
    let place = tempfile::tempdir().unwrap();
    let root = place.path().canonicalize().unwrap();
    let at = |name: &str| root.join(name).to_str().unwrap().to_owned();
    fs::create_dir(at("tool")).unwrap();
    for name in ["tool/host", "sign-in"] {
        fs::write(at(name), "").unwrap();
    }
    std::os::unix::fs::symlink("tool", at("link")).unwrap();
    let _socket = std::os::unix::net::UnixListener::bind(at("socket")).unwrap();
    let mut line = load("refused-rooms.json")["room"].clone();
    line["program"] = json!(at("tool/host"));
    line["readable"] = json!([at("tool"), at("sign-in")]);
    // A hard link stands in for a second mount, which needs rights.
    for (name, other) in [("home", "the-home"), ("closed", "the-closed")] {
        fs::write(at(name), "").unwrap();
        fs::hard_link(at(name), at(other)).unwrap();
    }
    let (home, closed) = (at("home"), at("closed"));
    let look = |plan: RoomPlan| plan.check_disk(Path::new(&home), &[Path::new(&closed)]);
    assert_eq!(look(plan(&line).unwrap()), Ok(()));
    for (key, value) in [
        ("readable", json!([at("link")])),
        ("program", json!(at("link/host"))),
        ("readable", json!([at("gone")])),
        ("readable", json!([at("socket")])),
        ("program", json!(at("tool"))),
        ("readable", json!([at("the-home")])),
        ("readable", json!([at("the-closed")])),
    ] {
        let mut changed = line.clone();
        changed[key] = value.clone();
        let told = look(plan(&changed).unwrap());
        assert!(is_contradiction(told), "{key}: {value}");
    }
}

#[test]
fn a_line_that_languages_read_differently_is_refused() {
    for case in load("refused-lines.json").as_array().unwrap() {
        let read = match (case["request"].as_str(), case["answer"].as_str()) {
            (Some(line), None) => Request::read(line.as_bytes()).err(),
            (None, Some(line)) => Answer::read(line.as_bytes()).err(),
            _ => panic!("It is one of the two"),
        };
        assert!(
            matches!(read, Some(NoAnswer::Unreadable(_))),
            "{}",
            case["why"]
        );
    }
}

#[test]
fn a_newer_format_is_named_before_anything_new_in_it() {
    let line = json!({"call": "describe", "format": 2, "colour": "green"});
    let Err(NoAnswer::Unreadable(why)) = read_answer(&line) else {
        panic!("It was read");
    };
    assert_eq!(why, "It speaks format 2, and Orchard only format 1");
}

#[test]
fn a_line_has_a_longest_length() {
    let mut line = json!({"call": "stop", "left": "nothing"})
        .to_string()
        .into_bytes();
    line.resize(LONGEST_LINE, b' ');
    assert!(Answer::read(&line).is_ok());
    line.push(b' ');
    assert!(Answer::read(&line).is_err());
}

#[test]
fn a_line_that_does_not_fit_what_was_said_is_refused_and_changes_nothing() {
    for story in load("refused-stories.json").as_array().unwrap() {
        let steps = story["steps"].as_array().unwrap();
        let mut lines: Vec<_> = steps.iter().map(|step| said(&step["call"], step)).collect();
        let (asked, told) = lines.pop().unwrap();
        let mut talk = Talk::default();
        for line in &lines {
            say(&mut talk, line).unwrap();
        }
        let asked = request(&asked);
        let sent = talk.sends(&asked);
        let before = format!("{talk:?}");
        let told = talk.exchange(sent, &asked, &answer(&told));
        assert!(is_contradiction(told), "{}", story["why"]);
        assert_eq!(format!("{talk:?}"), before, "{}", story["why"]);
    }
}

/// The same stories again, but the last request was sent before the first answer was heard.
/// What only contradicts something that Orchard did not know yet is no fault.
#[test]
fn an_answer_to_an_older_request_has_to_fit_only_what_was_known_then() {
    for story in load("refused-stories.json").as_array().unwrap() {
        let steps = story["steps"].as_array().unwrap();
        let mut lines: Vec<_> = steps.iter().map(|step| said(&step["call"], step)).collect();
        let (asked, told) = lines.pop().unwrap();
        let mut talk = Talk::default();
        let asked = request(&asked);
        let sent = talk.sends(&asked);
        // Two requests with different notes contradict each other whichever answer comes first.
        let before = lines.iter().try_for_each(|line| say(&mut talk, line));
        let told = before.and_then(|()| talk.exchange(sent, &asked, &answer(&told)));
        assert!(told.is_ok() || is_contradiction(told.clone()));
        assert_eq!(told.is_ok(), story["older"] == "fits", "{}", story["why"]);
    }
}

#[test]
fn an_answer_belongs_to_its_call() {
    let (_, stopped) = said(&json!("stop"), &Value::Null);
    for call in ["look", "describe"] {
        let (asked, _) = said(&json!(call), &Value::Null);
        assert!(is_contradiction(say(
            &mut Talk::default(),
            &(asked, stopped.clone())
        )));
    }
}

#[test]
fn runs_do_not_mix_and_a_settled_one_is_forgotten() {
    let mut talk = Talk::default();
    let empty = format!("{:?}", talk).len();
    for run in ["a-run-of-its-own-1", "a-run-of-its-own-2"] {
        for call in ["prepare", "go", "look"] {
            let line = said(&json!(call), &json!({"request": {"run": run}}));
            say(&mut talk, &line).unwrap();
        }
    }
    for run in ["a-run-of-its-own-1", "a-run-of-its-own-2"] {
        talk.forget(&RunId::try_from(run.to_owned()).unwrap());
    }
    assert_eq!(format!("{talk:?}").len(), empty);
}

#[test]
fn an_answer_about_a_forgotten_run_is_no_fault_and_does_not_bring_it_back() {
    let mut talk = Talk::default();
    say(&mut talk, &said(&json!("prepare"), &Value::Null)).unwrap();
    let late = ["go", "look"].map(|call| {
        let (asked, told) = said(&json!(call), &Value::Null);
        let asked = request(&asked);
        (talk.sends(&asked), asked, answer(&told))
    });
    let stop = said(&json!("stop"), &json!({"answer": {"left": "nothing"}}));
    say(&mut talk, &stop).unwrap();
    let Request::Stop(Run { run, .. }) = request(&stop.0) else {
        panic!("It is another call");
    };
    talk.forget(&run);
    let forgotten = format!("{talk:?}");
    for (sent, asked, told) in late {
        assert_eq!(talk.exchange(sent, &asked, &told), Ok(()));
    }
    assert_eq!(format!("{talk:?}"), forgotten);
}

fn asks(number: usize, size: usize) -> (Value, Value) {
    let on = json!([{"id": format!("{number:03}"), "for": "question", "free": false,
        "text": "x".repeat(size / 2), "options": ["x".repeat(size - size / 2)]}]);
    let state = json!({"is": "waiting", "turn": null, "on": on});
    said(
        &json!("look"),
        &json!({"answer": {"state": state, "lines": []}}),
    )
}

#[test]
fn what_one_run_asks_is_not_endless() {
    let each = 3 + EACH_ASKED + 4000;
    let rest = MOST_ASKED % each - 3 - EACH_ASKED;
    for (more, fits) in [(0, true), (1, false)] {
        let mut talk = Talk::default();
        for number in 0..MOST_ASKED / each {
            say(&mut talk, &asks(number, 4000)).unwrap();
        }
        // The same one again costs nothing, and an old ID stays used.
        say(&mut talk, &asks(0, 4000)).unwrap();
        assert!(is_contradiction(say(&mut talk, &asks(0, 3999))));
        assert_eq!(say(&mut talk, &asks(999, rest + more)).is_ok(), fits);
    }
}

#[test]
fn accounts_are_not_endless() {
    let mut talk = Talk::default();
    let account = said(&json!("describe"), &Value::Null).1["accounts"][0].clone();
    let describe = |number: usize| {
        let mut account = account.clone();
        account["id"] = json!(format!("account-{number}"));
        said(
            &json!("describe"),
            &json!({"answer": {"accounts": [account]}}),
        )
    };
    for number in 0..1000 {
        say(&mut talk, &describe(number)).unwrap();
    }
    say(&mut talk, &describe(0)).unwrap();
    assert!(is_contradiction(say(&mut talk, &describe(1000))));
}

fn text<T: TryFrom<String>>(text: &str) -> bool {
    T::try_from(text.into()).is_ok()
}

#[test]
fn each_limit_holds_on_both_sides() {
    // One of these takes four bytes, and counts once.
    let tree = |count| "🌳".repeat(count);
    assert!(text::<Id>(&tree(200)) && !text::<Id>(&tree(201)));
    assert!(text::<Why>(&tree(1000)) && !text::<Why>(&tree(1001)));
    assert!(text::<Words>(&tree(4000)) && !text::<Words>(&tree(4001)));
    assert!(text::<Message>(&tree(20_000)) && !text::<Message>(&tree(20_001)));
    assert!(text::<Argument>(&tree(4000)) && !text::<Argument>(&tree(4001)));
    assert!(text::<Argument>("") && !text::<Words>(" \n"));
    for not in ["", " a", "a ", "a\nb", "a\u{1}", "a\u{feff}", "\u{85}a"] {
        assert!(!text::<Id>(not), "{not:?}");
    }
    let letters = |count| "a".repeat(count);
    assert!(text::<RunId>(&letters(16)) && !text::<RunId>(&letters(15)));
    assert!(text::<RunId>(&letters(100)) && !text::<RunId>(&letters(101)));
    assert!(!text::<RunId>("A-RUN-OF-ITS-OWN-1") && !text::<RunId>("a_run_of_its_own_1"));
    assert!(text::<Name>(&letters(64)) && !text::<Name>(&letters(65)));
    assert!(text::<Name>("later_call") && !text::<Name>("") && !text::<Name>("later-call"));
    let path = |count: usize| format!("/{}", letters(count - 1));
    assert!(text::<FullPath>(&path(4000)) && !text::<FullPath>(&path(4001)));
    assert!(text::<FullPath>("/a/..b/.c"));
    for not in [
        "", "/", "a", "/a/", "//a", "/a/../b", "/a/./b", "/a/..", "/a\nb",
    ] {
        assert!(!text::<FullPath>(not), "{not:?}");
    }
    assert!(Count::try_from((1 << 53) - 1).is_ok() && Count::try_from(1 << 53).is_err());
    assert!(Wait::try_from(1000).is_ok() && Wait::try_from(1001).is_err());
    let few = |count| Few::<_, 1, 3>::try_from(vec![0; count]).is_ok();
    assert_eq!([0, 1, 3, 4].map(few), [false, true, true, false]);
}

#[test]
fn a_path_is_not_within_one_that_only_starts_alike() {
    let path = |text: &str| FullPath::try_from(text.to_owned()).unwrap();
    assert!(path("/a/b").within(&path("/a")) && path("/a").within(&path("/a")));
    assert!(!path("/ab").within(&path("/a")) && !path("/a").within(&path("/a/b")));
}

#[test]
fn nothing_is_twice_in_a_set() {
    assert!(Set::<_, 0, 3>::try_from(vec![1, 2, 3]).is_ok());
    assert!(Set::<_, 0, 3>::try_from(vec![1, 2, 1]).is_err());
    assert!(Set::<_, 0, 3>::try_from(vec![1, 2, 3, 4]).is_err());
}

/// Every line of every example, and whether it is a request.
fn lines() -> Vec<(bool, Value)> {
    let mut all = vec![];
    for file in examples() {
        for step in load(&file)["steps"].as_array().unwrap() {
            for (key, asked) in [("orchard", true), ("runner", false)] {
                all.extend(step.get(key).map(|line| (asked, line.clone())));
            }
        }
    }
    all
}

/// The way to each object in this value.
fn objects(value: &Value, way: String, all: &mut Vec<String>) {
    if value.is_object() {
        all.push(way.clone());
    }
    for (key, inside) in value.as_object().into_iter().flatten() {
        objects(inside, format!("{way}/{key}"), all);
    }
    for (number, inside) in value.as_array().into_iter().flatten().enumerate() {
        objects(inside, format!("{way}/{number}"), all);
    }
}

#[test]
fn every_key_at_every_depth_is_there_once_and_nothing_else() {
    let mark = "a-place-for-text";
    for (is_request, line) in lines() {
        let refused = |text: &str, what: &str| {
            let read = if is_request {
                Request::read(text.as_bytes()).err()
            } else {
                Answer::read(text.as_bytes()).err()
            };
            assert!(read.is_some(), "{what} in {text}");
        };
        let mut ways = vec![];
        objects(&line, String::new(), &mut ways);
        for way in ways {
            let object = line.pointer(&way).unwrap().as_object().unwrap().clone();
            let change = |object: Value| {
                let mut changed = line.clone();
                *changed.pointer_mut(&way).unwrap() = object;
                changed.to_string()
            };
            for (key, value) in &object {
                let mut fewer = object.clone();
                fewer.remove(key);
                match &**key {
                    // An old plugin does not know it.
                    "steered" | "pinned" => {
                        Answer::read(change(json!(fewer)).as_bytes()).unwrap();
                    }
                    // Only a plugin that knows them gets them.
                    "programs" => drop(Request::read(change(json!(fewer)).as_bytes()).unwrap()),
                    _ => refused(&change(json!(fewer)), &format!("{key} is missing")),
                }
                let again = format!("{},{}:{value}", value, json!(key));
                let mut marked = object.clone();
                marked[key] = json!(mark);
                let twice = change(json!(marked)).replace(&json!(mark).to_string(), &again);
                refused(&twice, &format!("{key} is there twice"));
            }
            let mut more = object.clone();
            more.insert("extra".into(), json!(1));
            refused(&change(json!(more)), "One key too many");
            let values: Vec<_> = object.values().collect();
            refused(&change(json!(values)), "A list in place of an object");
        }
    }
}

/// The limits of the lists come from the schemas, so the two cannot drift apart.
#[test]
fn every_list_ends_where_its_schema_says() {
    let schemas = [load("request.schema.json"), load("answer.schema.json")];
    let tried = [
        (0, "local/properties/readable", "prepare", "/place/readable"),
        (
            0,
            "local/properties/tools/properties/args",
            "prepare",
            "/place/tools/args",
        ),
        (
            0,
            "local/properties/programs/properties/readable",
            "prepare",
            "/place/programs/readable",
        ),
        (
            0,
            "local/properties/programs/properties/path",
            "prepare",
            "/place/programs/path",
        ),
        (
            0,
            "local/properties/programs/properties/variables",
            "prepare",
            "/place/programs/variables",
        ),
        (1, "describe/properties/accounts", "describe", "/accounts"),
        (
            1,
            "account/properties/calls",
            "describe",
            "/accounts/0/calls",
        ),
        (1, "seen/properties/lines", "look", "/lines"),
        (1, "state/oneOf/2/properties/on", "look", "/state/on"),
        (
            1,
            "question/properties/options",
            "look",
            "/state/on/0/options",
        ),
        (1, "room/properties/args", "room", "/args"),
        (1, "room/properties/readable", "room", "/readable"),
        (1, "room/properties/servers", "room", "/servers"),
        (1, "models/properties/models", "models", "/models"),
    ];
    for (side, place, call, way) in tried {
        let list = schemas[side].pointer(&format!("/$defs/{place}")).unwrap();
        let most = usize::try_from(list["maxItems"].as_u64().unwrap()).unwrap();
        let question = json!({"id": "1", "for": "question", "text": "Which?", "options": [],
            "free": true});
        let state = json!({"is": "waiting", "turn": null, "on": [question]});
        let change = if way.starts_with("/state") {
            json!({"answer": {"state": state}})
        } else {
            Value::Null
        };
        let lines = said(&json!(call), &change);
        let read = |length: usize| {
            let mut line = [&lines.0, &lines.1][side].clone();
            let list = line.pointer_mut(way).unwrap();
            let one = list.get(0).cloned();
            let all = (0..length).map(|number| match way.rsplit('/').next().unwrap() {
                "readable" => json!(format!("/{number}")),
                "calls" => json!("a".repeat(number + 1)),
                "options" | "args" => json!(number.to_string()),
                "servers" => json!(format!("s{number}.example.com:443")),
                _ => one.clone().unwrap(),
            });
            *list = all.collect();
            let line = line.to_string();
            if side == 0 {
                Request::read(line.as_bytes()).is_ok()
            } else {
                Answer::read(line.as_bytes()).is_ok()
            }
        };
        assert!(read(most) && !read(most + 1), "{way}");
        let least = list["minItems"].as_u64().unwrap_or(0);
        assert_eq!(read(0), least == 0, "{way}");
    }
}

#[test]
fn an_optional_call_that_nobody_knows_yet_is_no_error() {
    let mut account = said(&json!("describe"), &Value::Null).1["accounts"][0].clone();
    account["calls"] = json!(["hint", "interrupt"]);
    let (_, told) = said(
        &json!("describe"),
        &json!({"answer": {"accounts": [account]}}),
    );
    let Answer::Describe(told) = answer(&told) else {
        panic!("It is another call");
    };
    let calls: Vec<_> = told.accounts[0].calls.iter().map(|name| &**name).collect();
    assert_eq!(calls, ["hint", "interrupt"]);
}

fn soon() -> Limit {
    Limit::new(Duration::from_secs(60))
}

#[test]
fn a_call_ends_when_its_time_is_up_or_nobody_wants_it() {
    let start = Instant::now();
    let short = Limit::new(Duration::from_millis(20));
    assert!(!short.is_over() && short.left() <= Duration::from_millis(20));
    assert!(!short.pause(Duration::from_secs(60)) && short.is_over());

    let limit = soon();
    assert!(limit.pause(Duration::from_millis(5)) && !limit.is_over());
    assert!(limit.left() > Duration::from_secs(30));
    let waits = limit.clone();
    let call = thread::spawn(move || waits.pause(Duration::from_secs(30)));
    thread::sleep(Duration::from_millis(20));
    limit.give_up();
    assert!(!call.join().unwrap() && limit.is_over());
    assert!(!limit.pause(Duration::from_secs(30)) && limit.left().is_zero());
    assert!(start.elapsed() < Duration::from_secs(20), "It waited on");
}

/// A runner that says what the example says, to show that the trait can carry all of it.
struct Script(Mutex<VecDeque<Answer>>);

impl Script {
    fn next(&self) -> Answer {
        self.0.lock().unwrap().pop_front().unwrap()
    }
}

macro_rules! scripted {
    ($($method:ident, $ask:ty, $call:ident, $told:ty;)*) => {
        $(fn $method(&self, _: &$ask, _: &Limit) -> Result<$told, NoAnswer> {
            let Answer::$call(told) = self.next() else {
                panic!("Another call was next");
            };
            Ok(told)
        })*
    };
}

impl Runner for Script {
    fn describe(&self, _: &Limit) -> Result<Description, NoAnswer> {
        let Answer::Describe(told) = self.next() else {
            panic!("Another call was next");
        };
        Ok(told)
    }

    scripted! {
        prepare, Prepare, Prepare, Prepared;
        go, Run, Go, Started;
        look, Look, Look, Looked;
        stop, Run, Stop, Left;
        hint, Hint, Hint, Settled;
        decide, Decide, Decide, Settled;
        answer, Reply, Answer, Settled;
        room, RoomFor, Room, Planned;
        models, ModelsOf, Models, Listed;
    }
}

#[test]
fn the_trait_carries_every_call() {
    let lines = exchanges("example.json");
    let answers = lines.iter().map(|(_, told)| answer(told)).collect();
    let script = Script(Mutex::new(answers));
    for (asked, told) in &lines {
        assert_eq!(
            ask(&script, &request(asked), &soon()).unwrap(),
            answer(told)
        );
    }
}

/// It has only what every runner needs, and its product never answers.
struct Plain;

fn nobody_answers<T>(limit: &Limit) -> Result<T, NoAnswer> {
    while limit.pause(Duration::from_secs(60)) {}
    Err(NoAnswer::TimeUp)
}

impl Runner for Plain {
    fn describe(&self, limit: &Limit) -> Result<Description, NoAnswer> {
        nobody_answers(limit)
    }
    fn prepare(&self, _: &Prepare, limit: &Limit) -> Result<Prepared, NoAnswer> {
        nobody_answers(limit)
    }
    fn go(&self, _: &Run, limit: &Limit) -> Result<Started, NoAnswer> {
        nobody_answers(limit)
    }
    fn look(&self, _: &Look, limit: &Limit) -> Result<Looked, NoAnswer> {
        nobody_answers(limit)
    }
    fn stop(&self, _: &Run, limit: &Limit) -> Result<Left, NoAnswer> {
        nobody_answers(limit)
    }
}

#[test]
fn a_call_that_ran_out_of_time_is_not_an_honest_unknown() {
    for call in ["describe", "prepare", "go", "look", "stop"] {
        let (asked, _) = said(&json!(call), &Value::Null);
        let limit = Limit::new(Duration::from_millis(5));
        assert_eq!(ask(&Plain, &request(&asked), &limit), Err(NoAnswer::TimeUp));
    }
}

#[test]
fn an_optional_call_that_a_runner_does_not_have_does_nothing() {
    for call in ["hint", "decide", "answer"] {
        let (asked, _) = said(&json!(call), &Value::Null);
        let told = ask(&Plain, &request(&asked), &soon()).unwrap();
        assert_eq!(
            serde_json::to_value(told).unwrap(),
            json!({"call": call, "is": "outdated"})
        );
    }
    let (asked, _) = said(&json!("room"), &Value::Null);
    let told = ask(&Plain, &request(&asked), &soon()).unwrap();
    assert!(matches!(told, Answer::Room(Planned::Refused { .. })));
    let (asked, _) = said(&json!("models"), &Value::Null);
    let told = ask(&Plain, &request(&asked), &soon()).unwrap();
    assert!(matches!(told, Answer::Models(Listed::Unknown { .. })));
}

/// Whoever freed the run's place has to know that it was too early.
#[test]
fn only_work_after_the_end_takes_the_end_back() {
    let answers = |call: &str, answer: Value| said(&json!(call), &json!({ "answer": answer }));
    let look = |state: Value| {
        let nothing_new = json!({"state": state, "lines": [], "next": "0", "last": false});
        let (mut asked, told) = answers("look", nothing_new);
        asked["after"] = Value::Null;
        (asked, told)
    };
    let works = look(json!({"is": "working", "turn": null}));
    let over = look(json!({"is": "over", "turn": null, "end": {"is": "unknown"}}));
    let nothing = answers("stop", json!({"left": "nothing"}));
    for end in [&nothing, &over] {
        let mut talk = Talk::default();
        say(&mut talk, end).unwrap();
        let fault = say(&mut talk, &works).unwrap_err();
        assert!(fault.takes_the_end_back(), "{fault:?}");
    }
    let mut talk = Talk::default();
    say(&mut talk, &nothing).unwrap();
    let left = answers("stop", json!({"left": "something", "why": "It runs."}));
    let fault = say(&mut talk, &left).unwrap_err();
    assert!(is_contradiction(Err(fault.clone())) && !fault.takes_the_end_back());
}
