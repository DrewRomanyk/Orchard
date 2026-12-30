// Guards rights, tap, data: words to an agent at work reach it once, stop nobody, and are never lost
//! The owner writes to an agent and it goes on with its work. Orchard keeps the words, tells the agent that
//! something waits, and the agent takes it. The real `orchard` program with real processes and a stand-in
//! for the agent, which hears Orchard while it works. The way in to Codex is in the tests of the runner.

mod program;

use std::{
    thread::sleep,
    time::{Duration, Instant},
};

use program::*;
use serde_json::{Value, json};

const PART: &str = "Implement";
const WORDS: &str = "Leave the alarm alone.";
const TOLD: &str = "I hear: The owner wrote to you while you work.";

const HEARS: &str = r#"
call get_brief {}
call take_messages {}
say I am in the middle of it.
hear
say Now I look.
call take_messages {}
write done.md Done.
call finish_phase {"summary": "Done", "gaps": [], "handled": "$ids"}
finish
"#;

const TALKS: &str = r#"
call get_brief {}
call take_messages {}
say I am in the middle of it.
hear
call take_messages {}
call reply_to_owner {"text": "I leave it alone.", "answers": "$last:n"}
call finish {"note": "Said it."}
finish
"#;

struct Story {
    place: Place,
    task: String,
}

impl Story {
    fn with(script: &str) -> (Self, Orchard) {
        let place = Place::new();
        place.script("implement", script);
        let orchard = Orchard::start(&place);
        orchard.allow_spending();
        let project = orchard.add_project_with(&place, &json!([]));
        let task = orchard.add_task(&project, "Quiet hours");
        orchard.start_phase(&task, PART);
        orchard.until(&task, PART, |part| {
            part["status"] == "working" && orchard.log_text(part).contains("in the middle of it")
        });
        (Self { place, task }, orchard)
    }

    fn part(&self, orchard: &Orchard) -> Value {
        phase(&orchard.task(&self.task), PART).clone()
    }

    fn tap(&self, orchard: &Orchard) -> (String, Value) {
        let (path, mut body) = note(&orchard.task(&self.task), PART, WORDS);
        body["steer"] = true.into();
        body["requestId"] = new_id().into();
        (path, body)
    }

    fn runs(&self) -> i64 {
        self.place.number("SELECT count(*) FROM runs").unwrap()
    }

    /// They are there once, for whoever works next, and nothing starts by itself.
    fn words_wait(&self, orchard: &Orchard) {
        for _ in 0..15 {
            assert_eq!(self.runs(), 1, "{:#}", self.part(orchard));
            sleep(Duration::from_millis(100));
        }
        let part = self.part(orchard);
        let waits = part["waiting"].as_array().unwrap().iter();
        let theirs = waits.filter(|one| one["text"] == WORDS).count();
        assert_eq!(theirs, 1, "{part:#}");
    }
}

fn times(what: &str, all: &str) -> usize {
    all.matches(what).count()
}

#[test]
fn the_same_run_gets_the_words_once_and_goes_on_with_its_work() {
    let (story, orchard) = Story::with(HEARS);
    let hears = &story.part(&orchard)["run"]["hears"];
    assert_eq!(*hears, json!({}), "it can be told, and nobody did yet");
    let (path, body) = story.tap(&orchard);
    let task = orchard.tap(&path, &body);
    assert!(phase(&task, PART)["run"]["hears"]["notTold"].is_null());
    // The answer was lost, and the page sends the same tap again.
    orchard.tap(&path, &body);
    let task = orchard.until_status(&story.task, PART, "result");
    let part = phase(&task, PART);
    let log = orchard.log_text(part);
    assert_eq!(part["run"]["generation"], 1, "{part:#}");
    assert_eq!(times(TOLD, &log), 1, "{log}");
    let (before, after) = log.split_once("Now I look.").expect(&log);
    // What it hears has no word of the owner's. They come with its messages.
    assert!(!before.contains(WORDS), "{before}");
    assert_eq!(times(WORDS, after), 1, "{after}");
    assert_eq!(waiting(part).len(), 0, "{part:#}");
    assert_eq!(part["result"]["summary"], "Done");
    assert_eq!(story.runs(), 1);
    // Once more, long after.
    orchard.tap(&path, &body);
    assert_eq!(
        story.place.number(&format!(
            "SELECT count(*) FROM events WHERE value='{WORDS}'"
        )),
        Some(1)
    );
    orchard.stop();
}

/// It has taken its messages before Orchard could tell it anything, and waits for more.
#[test]
fn an_agent_that_begins_faster_than_orchard_looks_hears_the_owner_too() {
    let place = Place::new();
    let there = place.path("took-its-messages");
    let took = format!("run touch {}\nhear", there.display());
    place.script("implement", &HEARS.replacen("hear", &took, 1));
    let (orchard, hold) = Orchard::start_and_hold_at(&place, "agent runs");
    orchard.allow_spending();
    let project = orchard.add_project_with(&place, &json!([]));
    let task = orchard.add_task(&project, "Quiet hours");
    hold.on();
    orchard.start_phase(&task, PART);
    hold.until_there();
    let deadline = Instant::now() + Duration::from_secs(30);
    while !there.exists() {
        assert!(Instant::now() < deadline, "it never took its messages");
        sleep(Duration::from_millis(20));
    }
    let story = Story { place, task };
    let (path, body) = story.tap(&orchard);
    orchard.tap(&path, &body);
    hold.go_on();
    let task = orchard.until_status(&story.task, PART, "result");
    let part = phase(&task, PART);
    let log = orchard.log_text(part);
    assert_eq!(times(TOLD, &log), 1, "{log}");
    assert_eq!(times(WORDS, &log), 1, "{log}");
    assert_eq!(part["run"]["generation"], 1, "{part:#}");
    orchard.stop();
}

/// The words are on their way, and the owner thinks again.
#[test]
fn words_taken_back_on_the_way_reach_nobody() {
    let (story, orchard) =
        Story::with(&HEARS.replace("say Now I look.", "wait 3\nsay Now I look."));
    let (path, body) = story.tap(&orchard);
    let task = orchard.tap(&path, &body);
    let part = phase(&task, PART);
    let told = &part["run"]["hears"]["toldAt"];
    assert!(told.is_string(), "{part:#}");
    // The same tap once more tells it nothing.
    sleep(Duration::from_millis(5));
    let again = orchard.tap(&path, &body);
    let again = &phase(&again, PART)["run"]["hears"]["toldAt"];
    assert_eq!(again, told);
    let message = &part["waiting"][0];
    assert_eq!(message["text"], WORDS, "{part:#}");
    let back = json!({
        "message": message["id"], "was": WORDS,
        "publication": task["design"]["publication"]["number"],
    });
    orchard.tap(&format!("{path}/change"), &back);
    let task = orchard.until_status(&story.task, PART, "result");
    let log = orchard.log_text(phase(&task, PART));
    assert_eq!(times(TOLD, &log), 1, "{log}");
    assert_eq!(times(WORDS, &log), 0, "{log}");
    orchard.stop();
}

#[test]
fn if_the_tool_refuses_the_words_wait_and_the_page_says_why() {
    let (story, orchard) = Story::with(
        "call get_brief {}\ncall take_messages {}\nsay I am in the middle of it.\n\
         refuse It had said its last word\nhang",
    );
    let (path, body) = story.tap(&orchard);
    orchard.tap(&path, &body);
    let is_told = |part: &Value| part["run"]["hears"]["notTold"] == "It had said its last word.";
    orchard.until(&story.task, PART, is_told);
    assert_eq!(story.part(&orchard)["status"], "working");
    story.words_wait(&orchard);
    orchard.stop();
}

/// It dies after it was told and before it took anything.
#[test]
fn an_agent_that_dies_on_the_way_leaves_the_words_and_nobody_starts() {
    let (story, orchard) = Story::with(
        "call get_brief {}\ncall take_messages {}\nsay I am in the middle of it.\nhear\ncrash 1",
    );
    let (path, body) = story.tap(&orchard);
    orchard.tap(&path, &body);
    orchard.until_status(&story.task, PART, "continue");
    story.words_wait(&orchard);
    // The page that never heard of it sends its tap again.
    orchard.tap(&path, &body);
    story.words_wait(&orchard);
    // Nobody is at work now, so another one is refused and leaves nothing.
    let (path, mut body) = story.tap(&orchard);
    body["working"] = true.into();
    orchard.refused(&path, &body);
    story.words_wait(&orchard);
    orchard.stop();
}

/// It is never done in another way instead.
#[test]
fn a_run_that_hears_nothing_refuses_and_keeps_nothing() {
    let (story, orchard) = Story::with(
        "call get_brief {}\ncall take_messages {}\nsay I am in the middle of it.\nhang",
    );
    let why = "This stand-in takes no words while it works.";
    assert_eq!(story.part(&orchard)["run"]["hears"]["whyNot"], why);
    let (path, mut body) = story.tap(&orchard);
    let (_, said) = orchard.refused(&path, &body);
    assert_eq!(said, why);
    let both = body.as_object_mut().unwrap();
    both.insert("interrupt".into(), true.into());
    let (status, said) = orchard.refused(&path, &body);
    assert_eq!(status, 400, "{said}");
    let part = story.part(&orchard);
    assert_eq!(part["status"], "working");
    assert_eq!(waiting(&part).len(), 0, "{part:#}");
    // The same words may still wait in line.
    body.as_object_mut()
        .unwrap()
        .retain(|name, _| name != "steer" && name != "interrupt");
    orchard.tap(&path, &body);
    story.words_wait(&orchard);
    orchard.stop();
}

#[test]
fn a_lead_and_a_thread_hear_the_owner_too() {
    let place = Place::new();
    place.script("lead", TALKS);
    place.script("thread", TALKS);
    let orchard = Orchard::start(&place);
    let project = orchard.add_project_with(&place, &json!([]));
    orchard.add_lead(&project);
    let signed_in = orchard.signed_in(STAND_IN);
    let lead = format!("/api/projects/{project}/lead");
    let write = |text: &str, working: bool, newest: &Value| {
        json!({
            "text": text, "accountId": STAND_IN, "signedIn": signed_in,
            "generation": i64::from(working), "working": working, "newest": newest,
        })
    };
    orchard.tap(
        &format!("{lead}/messages"),
        &write("Make it quiet.", false, &json!(0)),
    );
    let begin = json!({ "text": "Why?", "accountId": STAND_IN, "signedIn": signed_in });
    let thread = orchard.tap("/api/threads", &begin);
    let thread = format!("/api/threads/{}", text(&thread["id"]));
    let log = |path: &str| orchard.get(&format!("{path}/log")).to_string();
    let until = |path: &str, words: &str| {
        let deadline = Instant::now() + Duration::from_secs(30);
        while !log(path).contains(words) {
            assert!(Instant::now() < deadline, "never {words}: {}", log(path));
            sleep(Duration::from_millis(40));
        }
    };
    for path in [&lead, &thread] {
        until(path, "in the middle of it");
    }
    let hears = |run: &Value| assert_eq!(run["hears"], json!({}), "{run:#}");
    hears(&orchard.get("/api/projects")[0]["lead"]["run"]);
    hears(&orchard.get(&thread)["run"]);
    let newest = orchard.get(&thread)["newest"].clone();
    let mut sent = Vec::new();
    for (path, newest) in [(&lead, json!(1)), (&thread, newest)] {
        let mut body = write(WORDS, true, &newest);
        body["steer"] = true.into();
        body["requestId"] = new_id().into();
        let mut none = body.clone();
        none.as_object_mut().unwrap().remove("text");
        let (status, why) = orchard.refused(&format!("{path}/messages"), &none);
        assert_eq!(status, 400, "{why}");
        // Whoever wants both gets neither.
        let mut both = body.clone();
        both["interrupt"] = true.into();
        let (status, why) = orchard.refused(&format!("{path}/messages"), &both);
        assert_eq!(status, 400, "{why}");
        orchard.tap(&format!("{path}/messages"), &body);
        until(path, "The owner can read it now.");
        assert_eq!(times(TOLD, &log(path)), 1, "{}", log(path));
        orchard.tap(&format!("{path}/messages"), &body);
        sent.push(body);
    }
    assert_eq!(place.number("SELECT count(*) FROM runs"), Some(2));
    for table in ["lead_messages", "thread_messages"] {
        let kept = format!("SELECT count(*) FROM {table} WHERE says='{WORDS}'");
        assert_eq!(place.number(&kept), Some(1), "{table}");
    }
    // The answer was lost, and the project has no Lead since. It arrived all the same.
    let deadline = Instant::now() + Duration::from_secs(30);
    while place.number("SELECT count(*) FROM workers WHERE state='active'") != Some(0) {
        assert!(Instant::now() < deadline, "they are done");
        sleep(Duration::from_millis(40));
    }
    let was = json!({ "accountId": STAND_IN, "startsItself": true });
    orchard.tap(&lead, &json!({ "startsItself": false, "was": was }));
    let messages = format!("{lead}/messages");
    assert_eq!(orchard.tap(&messages, &sent[0]), orchard.get(&messages));
    sent[0]["requestId"] = new_id().into();
    let (status, why) = orchard.refused(&messages, &sent[0]);
    assert_eq!(status, 404, "{why}");
    orchard.stop();
}

/// A played Claude Code. It says that it was told, and then works on in another turn, in which nothing more
/// can come.
const CLAUDE: &str = r#"here=$(dirname "$0")
case "$*" in
  auth*) exec echo '{"loggedIn":true,"authMethod":"claude.ai","email":"anna@example.invalid","orgId":"7"}';;
  *--replay-user-messages*) ;;
  *--input-format*) exit 1;; # It is asked for its models.
esac
echo '{"type":"system","subtype":"init","model":"m","mcp_servers":[{"name":"orchard","status":"connected"}]}'
echo '{"type":"assistant","message":{"content":[{"type":"text","text":"I am in the middle of it."}]}}'
case "$*" in *--replay-user-messages*) read -r task;; *) exec sleep 60;; esac
read -r more
id=$(echo "$more" | sed 's/.*"uuid":"\([^"]*\)".*/\1/')
echo "$more" > "$here/heard.new"
mv "$here/heard.new" "$here/heard"
echo '{"type":"result","subtype":"success","is_error":false,"result":"Done","user_message_uuids":["'"$id"'"]}'
read -r more && exit 1
echo '{"type":"system","subtype":"init","model":"m","mcp_servers":[{"name":"orchard","status":"connected"}]}'
echo '{"type":"assistant","message":{"content":[{"type":"text","text":"I look at it now."}]}}'
until [ -e "$here/enough" ]; do sleep 0.1; done
echo '{"type":"result","subtype":"success","is_error":false,"result":"Done"}'
exit 0
"#;

/// Until a real run has shown that words reach it, only a trial switches it on.
#[test]
fn claude_code_hears_the_owner_only_in_a_trial() {
    for is_trial in [false, true] {
        let place = Place::lasting();
        made_up(&place, "claude")(CLAUDE);
        let trial = is_trial.then_some(("ORCHARD_STEERS_CLAUDE", "1"));
        let orchard = Orchard::start_as(&place, trial);
        let shown = orchard.tap("/api/accounts/claude/ask", &json!({}));
        orchard.tap(
            "/api/accounts/claude/budget",
            &json!({ "budget": "no_limit", "was": "not_set" }),
        );
        let why = "Orchard has not tried with a real Claude Code yet whether words reach it while it works.";
        let expected = if is_trial { Value::Null } else { why.into() };
        assert_eq!(shown["account"]["cannot"]["steer"], expected, "{shown:#}");
        let project = orchard.add_project_with(&place, &json!([]));
        let task = orchard.add_task(&project, "Quiet hours");
        let shown = orchard.until(&task, PART, |part| part["baseCommit"].is_string());
        let (path, mut body) = start(&shown, PART);
        orchard.choose(&mut body, "claude");
        orchard.tap(&path, &body);
        orchard.until(&task, PART, |part| {
            part["status"] == "working" && orchard.log_text(part).contains("in the middle of it")
        });
        let story = Story { place, task };
        let (path, mut body) = story.tap(&orchard);
        // As the page makes them. Claude Code takes no other ID.
        body["requestId"] = "0199a1b2-0000-4000-8000-000000000001".into();
        let heard = story.place.path("tools/heard");
        if is_trial {
            orchard.tap(&path, &body);
            orchard.until(&story.task, PART, |part| {
                orchard.log_text(part).contains("I look at it now")
            });
            // It works on, but nothing gets in any more. So the owner reads that before anything is kept.
            let (path, mut body) = story.tap(&orchard);
            body["requestId"] = "0199a1b2-0000-4000-8000-000000000002".into();
            let (_, said) = orchard.refused(&path, &body);
            assert_eq!(said, "The agent takes no more messages in this run.");
            let part = story.part(&orchard);
            assert_eq!(waiting(&part).len(), 1);
            assert_eq!(part["run"]["hears"]["whyNot"], said, "{part:#}");
            std::fs::write(story.place.path("tools/enough"), "").unwrap();
            orchard.until(&story.task, PART, |part| part["status"] != "working");
            let heard = std::fs::read_to_string(heard).unwrap();
            assert!(
                heard.contains("The owner wrote to you while you work."),
                "{heard}"
            );
            assert!(!heard.contains(WORDS), "{heard}");
            assert!(heard.contains("000000000001"), "{heard}");
            // It never took them.
            story.words_wait(&orchard);
        } else {
            let (_, said) = orchard.refused(&path, &body);
            assert_eq!(said, why);
            assert!(!heard.exists());
            assert_eq!(waiting(&story.part(&orchard)).len(), 0);
        }
        orchard.stop();
    }
}

/// The words are kept before anybody is told. Then Orchard dies, and its agent with it.
#[test]
fn a_host_that_dies_before_it_tells_the_agent_loses_nothing() {
    let place = Place::new();
    place.script("implement", HEARS);
    let orchard = Orchard::start_and_die_at(&place, Some("words kept"));
    orchard.allow_spending();
    let project = orchard.add_project_with(&place, &json!([]));
    let task = orchard.add_task(&project, "Quiet hours");
    orchard.start_phase(&task, PART);
    orchard.until(&task, PART, |part| {
        orchard.log_text(part).contains("in the middle of it")
    });
    let story = Story { place, task };
    let (path, body) = story.tap(&orchard);
    orchard.try_tap(&path, &body);
    orchard.died();
    let next = Orchard::start(&story.place);
    next.until_status(&story.task, PART, "continue");
    story.words_wait(&next);
    next.tap(&path, &body);
    story.words_wait(&next);
    next.stop();
}
