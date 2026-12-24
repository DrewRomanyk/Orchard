//! The owner thinks something over with an agent, in a thread that belongs to no project. The real
//! `orchard` program over real HTTP, with real processes. Only the agent's thinking is a script.
#![cfg(unix)]

mod program;

use std::{
    fs,
    thread::sleep,
    time::{Duration, Instant},
};

use orchard_host::Tool;
use program::*;
use serde_json::{Value, json};

/// Leaves a file, too, which no save holds.
const ANSWERS: &str = r#"
call get_brief {}
call take_messages {}
write late.txt Written in between.
call reply_to_owner {"answers": 1, "text": "The cache is missing."}
call finish {"note": "Said why"}
finish

== run 2
call take_messages {}
call reply_to_owner {"answers": 3, "text": "One line is enough."}
call finish {"note": "Said how much"}
finish
"#;

fn started(orchard: &Orchard, says: &str) -> Value {
    let begin = json!({ "text": says, "accountId": STAND_IN, "signedIn": STAND_IN });
    orchard.tap("/api/threads", &begin)
}

fn at(thread: &Value, what: &str) -> String {
    format!("/api/threads/{}{what}", text(&thread["id"]))
}

/// What the page sends when the owner writes, or only starts an agent for what waits.
fn write(thread: &Value, says: Option<&str>) -> Value {
    let mut body = json!({
        "accountId": STAND_IN, "signedIn": STAND_IN, "generation": thread["run"]["generation"],
        "working": thread["status"] == "working", "newest": thread["newest"], "reviewed": false,
    });
    if let Some(says) = says {
        body["text"] = says.into();
    }
    body
}

/// Nothing of its last run is left, so the next one can start.
fn until(orchard: &Orchard, thread: &Value, status: &str) -> Value {
    let deadline = Instant::now() + Duration::from_secs(60);
    loop {
        let now = orchard.get(&at(thread, ""));
        if now["status"] == status && now["isEnding"] == false {
            return now;
        }
        assert!(Instant::now() < deadline, "not {status}: {now:#}");
        sleep(Duration::from_millis(40));
    }
}

fn says(orchard: &Orchard, thread: &Value) -> Vec<String> {
    let talk = orchard.get(&at(thread, "/messages"));
    let talk = talk.as_array().unwrap().iter();
    talk.map(|one| format!("{}: {}", text(&one["from"]), text(&one["text"])))
        .collect()
}

fn log(orchard: &Orchard, thread: &Value) -> String {
    let lines = orchard.get(&at(thread, "/log"));
    let lines = lines.as_array().unwrap().iter();
    lines
        .map(|line| format!("{}\n", text(&line["text"])))
        .collect()
}

/// The run of a thread as [`call`] wants it.
fn run_of(place: &Place, generation: i64) -> Value {
    let phases = place.rows("SELECT phase FROM threads");
    json!({ "id": phases[0], "run": { "generation": generation } })
}

#[test]
fn the_owner_asks_reads_and_asks_on_without_a_project() {
    let place = Place::new();
    place.script("thread", ANSWERS);
    let orchard = Orchard::start(&place);
    orchard.allow_spending();
    let heard = orchard.events();
    let thread = started(&orchard, " Why is the export slow?\nIt was fast. ");
    assert_eq!(thread["begins"], "Why is the export slow?");
    let first = until(&orchard, &thread, "idle");
    let (ending, waits) = (&first["run"]["ending"], &first["waits"]);
    assert_eq!((ending, waits), (&json!("finished"), &json!(false)));
    // What it left in its folder is kept apart, and the next run begins with nothing.
    assert_eq!(first["run"]["setAside"]["files"], 1);

    let told = orchard.tap(&at(&thread, "/messages"), &write(&first, Some("How much?")));
    assert_eq!(
        (&told["status"], &told["newest"]),
        (&json!("working"), &json!(3))
    );
    until(&orchard, &thread, "idle");
    let talk = [
        "owner: Why is the export slow?\nIt was fast.",
        "agent: The cache is missing.",
        "owner: How much?",
        "agent: One line is enough.",
    ];
    assert_eq!(says(&orchard, &thread), talk);
    // Its own words went to the second run, and its brief names no project.
    let read = log(&orchard, &thread);
    assert_eq!(read.matches("The cache is missing.").count(), 1, "{read}");
    assert!(read.contains("\"phase\": \"Thread\""), "{read}");
    assert!(!read.contains("\"project\""), "{read}");

    assert_eq!(orchard.get("/api/projects"), json!([]));
    assert_eq!(orchard.get("/api/tasks"), json!([]));
    assert_eq!(orchard.get("/api/inbox")["threads"], json!([]));
    let named = format!("\"threads\":[\"{}\"]", text(&thread["id"]));
    assert!(heard.try_iter().any(|event| event.contains(&named)));
    for folder in ["work", "scratch", "readable", "private/runs"] {
        // They go once the owner can already write again.
        let deadline = Instant::now() + Duration::from_secs(60);
        while fs::read_dir(place.data().join(folder)).is_ok_and(|left| left.count() > 0) {
            assert!(Instant::now() < deadline, "something stays in {folder}");
            sleep(Duration::from_millis(40));
        }
    }
    assert!(orchard.stop().success());
}

/// Its credential opens nothing that a worker or a Lead can do.
#[test]
fn an_agent_in_a_thread_has_no_way_to_a_project() {
    let place = Place::new();
    place.script("thread", "call get_brief {}\nhang\n");
    let orchard = Orchard::start(&place);
    orchard.allow_spending();
    let project = orchard.add_project(&place);
    orchard.add_task(&project, "Quiet hours");
    started(&orchard, "What is going on?");
    let run = run_of(&place, 1);
    let own = ["get_brief", "take_messages", "reply_to_owner", "finish"];
    for tool in Tool::ALL.map(Tool::name) {
        if !own.contains(&tool) {
            let why = call(&place, &run, tool, &json!({})).unwrap_err();
            assert_eq!(why, "This run has no such tool.", "{tool}");
        }
    }
    let unanswered = call(&place, &run, "finish", &json!({ "note": "Bye" })).unwrap_err();
    assert!(unanswered.contains("waits for an answer"), "{unanswered}");
    for tool in ["get_brief", "take_messages"] {
        let told = call(&place, &run, tool, &json!({})).unwrap().to_string();
        for secret in ["Bells", "Quiet hours", text(&json!(project))] {
            assert!(!told.contains(secret), "{tool}: {told}");
        }
    }
    let wrong = json!({ "answers": 7, "text": "Hm" });
    let refused = call(&place, &run, "reply_to_owner", &wrong).unwrap_err();
    assert!(refused.contains("Nothing was sent."), "{refused}");
    // Nor does anything of a task open it.
    let phase = text(&run["id"]);
    let stop = json!({ "generation": 1 });
    assert_eq!(
        orchard
            .refused(&format!("/api/phases/{phase}/stop"), &stop)
            .0,
        404
    );
}

/// A message without an answer waits, also over a crash, until the owner taps.
#[test]
fn nothing_starts_a_thread_again_but_a_tap() {
    let place = Place::new();
    place.script("thread", "call take_messages {}\nhang\n");
    let orchard = Orchard::start(&place);
    orchard.allow_spending();
    let thread = started(&orchard, "One");
    until_taken(&orchard, &thread);
    // It is at work, so another message starts nothing.
    let now = orchard.get(&at(&thread, ""));
    let more = orchard.tap(&at(&thread, "/messages"), &write(&now, Some("Two")));
    assert_eq!(
        (&more["run"]["generation"], &more["waits"]),
        (&json!(1), &json!(false))
    );
    // An older page does not know of it.
    let (status, _) = orchard.refused(&at(&thread, "/messages"), &write(&now, Some("Three")));
    assert_eq!(status, 409);

    orchard.signal("-KILL");
    orchard.died();
    let orchard = Orchard::start(&place);
    let lost = until(&orchard, &thread, "stopped");
    assert_eq!(
        (&lost["run"]["ending"], &lost["waits"]),
        (&json!("lost"), &json!(true))
    );
    assert_eq!(orchard.get("/api/inbox")["threads"], json!([thread["id"]]));
    let states = orchard.get(&at(&thread, "/messages"));
    assert!(
        states
            .as_array()
            .unwrap()
            .iter()
            .all(|one| one["state"] == "waits")
    );

    // Another run for both, without another word. The owner stops it.
    let again = orchard.tap(&at(&thread, "/messages"), &write(&lost, None));
    assert_eq!(
        (&again["status"], &again["run"]["generation"]),
        (&json!("working"), &json!(2))
    );
    let stop = json!({ "generation": 2 });
    orchard.tap(&at(&thread, "/stop"), &stop);
    let stopped = until(&orchard, &thread, "stopped");
    assert_eq!(
        (&stopped["run"]["ending"], &stopped["waits"]),
        (&json!("stopped"), &json!(true))
    );

    // Every message is read and answered by the next one.
    place.script(
        "thread",
        "call take_messages {}\ncall reply_to_owner {\"answers\": 2, \"text\": \"Both.\"}\n\
         call finish {\"note\": \"Said it\"}\nfinish\n",
    );
    orchard.tap(&at(&thread, "/messages"), &write(&stopped, None));
    let done = until(&orchard, &thread, "idle");
    assert_eq!(done["waits"], false);
    assert_eq!(
        says(&orchard, &thread),
        ["owner: One", "owner: Two", "agent: Both."]
    );
    assert_eq!(orchard.get("/api/inbox")["threads"], json!([]));
    let (status, why) = orchard.refused(&at(&thread, "/messages"), &write(&done, None));
    assert_eq!(status, 400, "there is nothing to answer: {why}");
}

fn until_taken(orchard: &Orchard, thread: &Value) {
    let deadline = Instant::now() + Duration::from_secs(60);
    while orchard.get(&at(thread, "/messages"))[0]["state"] != "with_lead" {
        assert!(Instant::now() < deadline, "nobody read it");
        sleep(Duration::from_millis(40));
    }
}

#[test]
fn a_start_says_why_it_cannot_be() {
    let place = Place::new();
    let orchard = Orchard::start(&place);
    let begin = json!({ "text": "One", "accountId": STAND_IN, "signedIn": STAND_IN });
    let with = |field: &str, value: Value| {
        let mut body = begin.clone();
        body[field] = value;
        orchard.refused("/api/threads", &body)
    };
    assert_eq!(
        with("text", " \n".into()),
        (400, "The message is empty.".into())
    );
    let (status, why) = with("text", "a".repeat(4_001).into());
    assert!(status == 400 && why.contains("4001 characters"), "{why}");
    assert_eq!(with("accountId", "nobody".into()).0, 404);
    assert_eq!(with("signedIn", "somebody".into()).0, 409);
    assert_eq!(orchard.get("/api/threads"), json!([]));
    assert_eq!(orchard.try_get("/api/threads/h1").unwrap().0, 404);
}
