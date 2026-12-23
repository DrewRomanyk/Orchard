//! Rust reads the same lines as every other language, and refuses the same ones.

use std::{collections::VecDeque, fs, path::Path, sync::Mutex};

use orchard_runner::{
    Error, Result,
    contract::{
        Answer, Argument, Count, Decide, Description, Few, FullPath, Hint, Id, Left, Look, Looked,
        Message, Name, Prepare, Prepared, Reply, Request, Run, RunId, Runner, Settled, Started,
        Talk, Wait, Why, Words, ask,
    },
};
use serde_json::{Value, json};

const EXAMPLES: [&str; 5] = [
    "example.json",
    "lost-contact.json",
    "lost-start.json",
    "missed-lines.json",
    "permission-looks-idle.json",
];

fn load(file: &str) -> Value {
    let folder = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../contracts/runner");
    serde_json::from_slice(&fs::read(folder.join(file)).unwrap()).unwrap()
}

fn request(line: &Value) -> Request {
    let read: Request = serde_json::from_value(line.clone()).unwrap();
    assert_eq!(serde_json::to_value(&read).unwrap(), *line);
    read
}

fn answer(line: &Value) -> Answer {
    let read: Answer = serde_json::from_value(line.clone()).unwrap();
    assert_eq!(serde_json::to_value(&read).unwrap(), *line);
    read
}

/// Each request with its answer. One whose answer was lost is left out.
fn exchanges(file: &str) -> Vec<(Value, Value)> {
    let example = load(file);
    let mut asked = None;
    let mut all = vec![];
    for step in example["steps"].as_array().unwrap() {
        if let Some(line) = step.get("orchard") {
            request(line);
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

#[test]
fn every_example_fits_and_is_written_again_as_it_was() {
    let folder = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../contracts/runner");
    let mut files: Vec<_> = fs::read_dir(folder)
        .unwrap()
        .map(|entry| entry.unwrap().file_name().into_string().unwrap())
        .filter(|name| name.ends_with(".json"))
        .filter(|name| !name.contains("schema") && !name.contains("refused"))
        .collect();
    files.sort();
    assert_eq!(files, EXAMPLES);
    for file in EXAMPLES {
        let mut talk = Talk::default();
        for (asked, told) in exchanges(file) {
            talk.exchange(&request(&asked), &answer(&told)).unwrap();
        }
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
        let asked = serde_json::from_value::<Request>(asked);
        let told = serde_json::from_value::<Answer>(told);
        let only_a_rule = case.get("rule").is_some();
        assert_eq!(
            asked.is_ok() && told.is_ok(),
            only_a_rule,
            "{}",
            case["why"]
        );
        if let (Ok(asked), Ok(told)) = (asked, told) {
            let refused = Talk::default().exchange(&asked, &told);
            assert!(matches!(refused, Err(Error::Refused(_))), "{}", case["why"]);
        }
    }
}

#[test]
fn a_line_that_does_not_fit_what_was_said_is_refused_and_changes_nothing() {
    for story in load("refused-stories.json").as_array().unwrap() {
        let steps = story["steps"].as_array().unwrap();
        let mut talk = Talk::default();
        let lines = steps.iter().map(|step| {
            let (asked, told) = said(&step["call"], step);
            (request(&asked), answer(&told))
        });
        let mut lines: Vec<_> = lines.collect();
        let (asked, told) = lines.pop().unwrap();
        for (asked, told) in &lines {
            talk.exchange(asked, told).unwrap();
        }
        let before = format!("{talk:?}");
        let refused = talk.exchange(&asked, &told);
        assert!(
            matches!(refused, Err(Error::Refused(_))),
            "{}",
            story["why"]
        );
        assert_eq!(format!("{talk:?}"), before, "{}", story["why"]);
    }
}

#[test]
fn an_answer_belongs_to_its_call() {
    let (look, _) = said(&json!("look"), &Value::Null);
    let (describe, _) = said(&json!("describe"), &Value::Null);
    let (_, stopped) = said(&json!("stop"), &Value::Null);
    for asked in [look, describe] {
        let refused = Talk::default().exchange(&request(&asked), &answer(&stopped));
        assert!(refused.is_err());
    }
}

#[test]
fn runs_do_not_mix() {
    let mut talk = Talk::default();
    for run in ["a-run-of-its-own-1", "a-run-of-its-own-2"] {
        for call in ["prepare", "go", "look"] {
            let change = json!({"request": {"run": run}, "answer": {}});
            let (asked, told) = said(&json!(call), &change);
            talk.exchange(&request(&asked), &answer(&told)).unwrap();
        }
    }
}

#[test]
fn a_name_can_become_known_later() {
    let mut talk = Talk::default();
    let working = |turn: Value, thread: Value| {
        let state = json!({"is": "working", "turn": turn});
        let change = json!({"answer": {"state": state, "thread": thread}});
        let (asked, told) = said(&json!("look"), &change);
        (request(&asked), answer(&told))
    };
    for name in [json!(null), json!("one"), json!(null)] {
        let (asked, told) = working(name.clone(), name);
        talk.exchange(&asked, &told).unwrap();
    }
    let (asked, told) = working(json!("two"), json!(null));
    assert!(talk.exchange(&asked, &told).is_err());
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
    for not in ["", " a", "a ", "a\nb", "a\u{1}"] {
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
fn what_is_twice_in_a_list_is_refused() {
    let tools = said(&json!("prepare"), &Value::Null).0["place"].clone();
    let mut place = tools;
    place["tools"]["names"] = json!(["get_brief", "get_brief"]);
    let mut account = said(&json!("describe"), &Value::Null).1["accounts"][0].clone();
    account["calls"] = json!(["hint", "hint"]);
    let question = |options: Value| {
        let on = json!([{"id": "1", "for": "question", "text": "Which?", "options": options,
            "free": true}]);
        json!({"answer": {"state": {"is": "waiting", "turn": null, "on": on}}})
    };
    let (asked, _) = said(&json!("prepare"), &json!({"request": {"place": place}}));
    assert!(serde_json::from_value::<Request>(asked).is_err());
    let twice = [
        said(
            &json!("describe"),
            &json!({"answer": {"accounts": [account]}}),
        ),
        said(&json!("look"), &question(json!(["One", "One"]))),
    ];
    for (_, told) in twice {
        assert!(serde_json::from_value::<Answer>(told).is_err());
    }
    let (_, told) = said(&json!("look"), &question(json!(["One", "Two"])));
    answer(&told);
}

#[test]
fn every_key_has_to_be_there() {
    for (asked, told) in exchanges("example.json") {
        request(&asked);
        answer(&told);
        for key in asked.as_object().unwrap().keys() {
            let mut line = asked.clone();
            line.as_object_mut().unwrap().remove(key);
            assert!(
                serde_json::from_value::<Request>(line).is_err(),
                "{key} of {asked}"
            );
        }
        for key in told.as_object().unwrap().keys() {
            let mut line = told.clone();
            line.as_object_mut().unwrap().remove(key);
            assert!(
                serde_json::from_value::<Answer>(line).is_err(),
                "{key} of {told}"
            );
        }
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

/// A runner that says what the example says, to show that the trait can carry all of it.
struct Script(Mutex<VecDeque<Answer>>);

impl Script {
    fn next(&self) -> Answer {
        self.0.lock().unwrap().pop_front().unwrap()
    }
}

macro_rules! scripted {
    ($($method:ident, $ask:ty, $call:ident, $told:ty;)*) => {
        $(fn $method(&self, _: &$ask) -> $told {
            let Answer::$call(told) = self.next() else {
                panic!("Another call was next");
            };
            told
        })*
    };
}

impl Runner for Script {
    fn describe(&self) -> Result<Description> {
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
    }
}

#[test]
fn the_trait_carries_every_call() {
    let lines = exchanges("example.json");
    let answers = lines.iter().map(|(_, told)| answer(told)).collect();
    let script = Script(Mutex::new(answers));
    for (asked, told) in &lines {
        assert_eq!(ask(&script, &request(asked)).unwrap(), answer(told));
    }
}

/// It has only what every runner needs.
struct Plain;

impl Runner for Plain {
    fn describe(&self) -> Result<Description> {
        Err(Error::Failed("Nobody is signed in".into()))
    }
    fn prepare(&self, _: &Prepare) -> Prepared {
        Prepared::Prepared {}
    }
    fn go(&self, _: &Run) -> Started {
        Started::Started {}
    }
    fn look(&self, _: &Look) -> Looked {
        Looked::Unseen {
            why: Why::try_from("Not now".to_owned()).unwrap(),
        }
    }
    fn stop(&self, _: &Run) -> Left {
        Left::Nothing {}
    }
}

#[test]
fn an_optional_call_that_a_runner_does_not_have_does_nothing() {
    for call in ["hint", "decide", "answer"] {
        let (asked, _) = said(&json!(call), &Value::Null);
        let told = ask(&Plain, &request(&asked)).unwrap();
        assert_eq!(
            serde_json::to_value(told).unwrap(),
            json!({"call": call, "is": "outdated"})
        );
    }
    assert!(ask(&Plain, &Request::Describe {}).is_err());
}
