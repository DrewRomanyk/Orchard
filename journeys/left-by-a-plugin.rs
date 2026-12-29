// Guards room, rights, data: a run that a plugin left keeps its place until the owner looked for its agent
//! Until version 81 a plugin could start agents in another product. Orchard cannot ask any more whether such
//! an agent works on, so it never takes one for ended. The owner is told where to look, and only their
//! word about exactly this run lets another agent begin. No Orchard starts such a run any more, so each
//! case turns a real one into one of a plugin while no Host is there.
#![cfg(unix)]

mod program;

use std::{
    fs,
    path::PathBuf,
    process::Command,
    thread::sleep,
    time::{Duration, Instant},
};

use program::*;
use serde_json::{Value, json};

const BUILD: &str = "Implement";
const HANDS_IN: &str = r#"
call get_brief {}
write whole.txt All.
call save_progress {"note": "Written"}
call take_messages {}
call finish_phase {"summary": "Quiet", "gaps": [], "handled": "$ids"}
finish
"#;
const HANGS: &str = "call get_brief {}\nwrite half.txt Half of it.\nhang";

/// Asks again until this gives something.
fn soon<T>(what: &str, is: impl Fn() -> Option<T>) -> T {
    let began = Instant::now();
    loop {
        if let Some(it) = is() {
            return it;
        }
        assert!(began.elapsed().as_secs() < 30, "never {what}");
        sleep(Duration::from_millis(40));
    }
}

fn left_runs(orchard: &Orchard) -> Vec<Value> {
    orchard.get("/api/left-runs").as_array().unwrap().clone()
}

fn the_left_run(orchard: &Orchard) -> Value {
    soon("asked", || left_runs(orchard).pop())
}

fn looked(orchard: &Orchard, run: &Value) -> Value {
    let path = format!("/api/left-runs/{}/looked", text(&run["phaseId"]));
    orchard.tap(&path, &json!({ "generation": run["generation"] }))
}

/// Kills the Host while agents work, gives their runs to a plugin, and starts it again.
fn again_as_of_a_plugin(place: &Place, orchard: Orchard) -> Orchard {
    orchard.signal("-KILL");
    orchard.died();
    give_to_a_plugin(place);
    Orchard::start(place)
}

/// A worker that wrote something and works on.
fn at_work(place: &Place) -> (Orchard, String) {
    place.script("implement", HANGS);
    let orchard = Orchard::start(place);
    let task = orchard.add_task(&orchard.add_project(place), "Quiet hours");
    orchard.start_phase(&task, BUILD);
    let half = || {
        place
            .data()
            .join("work")
            .read_dir()
            .ok()?
            .find(|work| work.as_ref().unwrap().path().join("half.txt").exists())
    };
    soon("written", half).unwrap();
    (orchard, task)
}

/// `of-t3`. No Host may be there.
fn has_an_account_of_a_plugin(place: &Place) {
    for add in [
        "INSERT INTO plugins (space, id, folder, name) VALUES ('home', 't3-code', '/gone', 't3-code')",
        "INSERT INTO accounts (space, id, name, kind) VALUES ('home', 'of-t3', 'Codex there', 'codex')",
        "INSERT INTO plugin_accounts (space, account, plugin, theirs, pays, reach, shown)
        VALUES ('home', 'of-t3', 't3-code', 'x', '', '', '')",
    ] {
        place.sql(add);
    }
}

fn went_back(place: &Place) -> (bool, String) {
    let asked = Command::new(env!("CARGO_BIN_EXE_orchard"))
        .args(["go-back", "--data"])
        .arg(place.data())
        .output()
        .unwrap();
    let said = String::from_utf8(asked.stderr).unwrap();
    (asked.status.success(), said)
}

#[test]
fn a_worker_that_a_plugin_left_blocks_its_task_until_the_owner_looked() {
    let place = Place::new();
    let (orchard, task) = at_work(&place);
    let token = |id: &str| {
        place
            .data()
            .join(format!("private/runs/{id}-1/secret/token"))
    };
    let id = text(&phase(&orchard.task(&task), BUILD)["id"]).to_owned();
    let secret = fs::read(token(&id)).unwrap();
    let orchard = again_as_of_a_plugin(&place, orchard);

    let run = the_left_run(&orchard);
    assert_eq!(
        (&run["phaseId"], &run["generation"]),
        (&json!(id), &json!(1))
    );
    let says = text(&run["says"]);
    for part in [
        "Implement of \"Quiet hours\"",
        "through T3 Code",
        "cannot ask",
    ] {
        assert!(says.contains(part), "{says}");
    }
    let folder = PathBuf::from(text(&run["folder"]));
    assert!(folder.join("half.txt").is_file(), "it may still work there");
    assert_eq!(orchard.get("/api/inbox")["leftRuns"], 1);
    let log = soon("told", || {
        let log = orchard.log_text(phase(&orchard.task(&task), BUILD));
        log.contains("Nothing else starts in this task")
            .then_some(log)
    });
    assert_eq!(log.matches("through T3 Code").count(), 1, "{log}");

    let (path, tap) = resume(&orchard.task(&task), BUILD);
    let (_, why) = orchard.refused(&path, &tap);
    assert!(why.contains("not confirmed"), "{why}");
    // Its agent can work on, but it is no worker of this task any more.
    fs::create_dir_all(token(&id).parent().unwrap()).unwrap();
    // In use Orchard keeps its address. Here each start gets another one.
    let mut its_file: Value = serde_json::from_slice(&secret).unwrap();
    its_file["host"] = format!("127.0.0.1:{}", orchard.port()).into();
    fs::write(token(&id), its_file.to_string()).unwrap();
    let theirs = json!({ "id": id, "run": { "generation": 1 } });
    let saved = call(
        &place,
        &theirs,
        "save_progress",
        &json!({ "note": "Still here" }),
    );
    let why = saved.unwrap_err();
    assert!(why.contains("This run has ended"), "{why}");

    // Another start of Orchard changes nothing about it, and says nothing twice.
    orchard.stop();
    assert_eq!(
        place.rows("SELECT CAST(stopped AS TEXT) FROM workers"),
        ["0"]
    );
    let orchard = Orchard::start(&place);
    assert_eq!(the_left_run(&orchard), run);
    assert!(folder.join("half.txt").is_file());
    let other = json!({ "phaseId": id, "generation": 2 });
    let path = format!("/api/left-runs/{id}/looked");
    let (status, _) = orchard.refused(&path, &json!({ "generation": other["generation"] }));
    assert_eq!((status, left_runs(&orchard).len()), (409, 1));

    assert_eq!(looked(&orchard, &run), json!([]));
    let stopped = orchard.until(&task, BUILD, |phase| phase["handoffBlocked"].is_null());
    let log = orchard.log_text(phase(&stopped, BUILD));
    assert!(
        log.contains("You looked for the agent of this run"),
        "{log}"
    );
    assert_eq!(log.matches("through T3 Code").count(), 1, "{log}");
    assert_eq!(orchard.get("/api/inbox")["leftRuns"], 0);
    // What it had written is kept beside the save, as after any other stop.
    assert_eq!(
        phase(&stopped, BUILD)["run"]["setAside"]["files"],
        1,
        "{stopped:#}"
    );
    place.script("implement", HANDS_IN);
    orchard.resume(&task, BUILD);
    orchard.until_status(&task, BUILD, "result");
    orchard.stop();
}

/// It counted only once the plugin itself saw nothing of the agent any more, and nobody looks for the owner now.
#[test]
fn what_the_owner_accepted_for_a_whole_account_ends_none_of_its_runs() {
    let place = Place::new();
    let (orchard, task) = at_work(&place);
    orchard.signal("-KILL");
    orchard.died();
    give_to_a_plugin(&place);
    place.sql(
        "INSERT INTO plugin_accounts (space, account, plugin, theirs, pays, reach, shown)
        VALUES ('home', 'stand-in', 't3-code', 'x', '', '', '')",
    );
    place.sql(
        "INSERT INTO accepted_risks (space, account, number, accepts, at)
        VALUES ('home', 'stand-in', 1, 1, '2026-12-20T09:00:00.000Z')",
    );
    let orchard = Orchard::start(&place);
    let run = the_left_run(&orchard);
    // It says so only once it found no word of the owner about this run.
    soon("told", || {
        let log = orchard.log_text(phase(&orchard.task(&task), BUILD));
        (log.contains("Nothing else starts in this task")).then_some(())
    });
    assert_eq!(the_left_run(&orchard), run);
    assert!(!phase(&orchard.task(&task), BUILD)["handoffBlocked"].is_null());
    orchard.stop();
}

/// The last Orchard with plugins kept such a word at the tap, and gave the place away only once the plugin saw
/// nothing of the agent any more.
#[test]
fn a_word_about_a_run_that_was_not_over_yet_is_asked_for_again() {
    let place = Place::new();
    let (orchard, task) = at_work(&place);
    orchard.signal("-KILL");
    orchard.died();
    give_to_a_plugin(&place);
    place.sql(
        "INSERT INTO unproven_ends (space, phase, generation, accepted_at, why)
        SELECT space, phase, generation, '2026-12-20T09:00:00.000Z', 'Its start broke off'
        FROM plugin_runs",
    );
    let orchard = Orchard::start(&place);
    let run = the_left_run(&orchard);
    soon("told", || {
        let log = orchard.log_text(phase(&orchard.task(&task), BUILD));
        (log.contains("Nothing else starts in this task")).then_some(())
    });
    assert!(!phase(&orchard.task(&task), BUILD)["handoffBlocked"].is_null());

    looked(&orchard, &run);
    orchard.until(&task, BUILD, |phase| phase["handoffBlocked"].is_null());
    assert_eq!(left_runs(&orchard), Vec::<Value>::new());
    orchard.stop();
}

/// The next run goes on with the files of the one before. So whoever wrote to that agent had a hand in the
/// result too, and the owner and the Lead are told.
#[test]
fn that_somebody_wrote_to_the_agent_of_a_plugin_stays_with_the_work() {
    let place = Place::new();
    place.script("lead", "hang\n");
    let (orchard, task) = at_work(&place);
    orchard.signal("-KILL");
    orchard.died();
    give_to_a_plugin(&place);
    place.sql("UPDATE plugin_runs SET steered = 1");
    let orchard = Orchard::start(&place);
    looked(&orchard, &the_left_run(&orchard));
    orchard.until(&task, BUILD, |phase| phase["handoffBlocked"].is_null());

    let project = text(&orchard.get("/api/projects")[0]["id"]).to_owned();
    orchard.add_lead(&project);
    let packs = orchard.get("/api/packs");
    let mut flows =
        (packs.as_array().unwrap().iter()).flat_map(|pack| pack["workflows"].as_array().unwrap());
    let shown = flows.find(|one| one["id"] == BUILD_A_CHANGE).unwrap();
    let phases = shown["phases"].as_array().unwrap().iter().map(|phase| {
        let is_leads = phase["name"] == BUILD;
        let who = if is_leads { "lead_when_sure" } else { "owner" };
        json!({ "phase": phase["name"], "who": who, "needs": [] })
    });
    let set = json!({
        "workflow": BUILD_A_CHANGE, "fingerprint": shown["fingerprint"],
        "phases": phases.collect::<Vec<_>>(), "leadAccountId": STAND_IN,
    });
    orchard.tap(&format!("/api/projects/{project}/accepts"), &set);
    place.script("implement", HANDS_IN);
    orchard.resume(&task, BUILD);
    let view = orchard.until(&task, BUILD, |phase| {
        phase["result"]["offer"]["with"] == "lead"
    });
    let result = &phase(&view, BUILD)["result"];
    let expected = json!({ "word": "yes", "products": ["T3 Code"], "plugins": ["t3-code"] });
    assert_eq!(result["steered"], expected);

    let lead = "SELECT phase FROM runs JOIN phases ON id = phase WHERE task IS NULL";
    let lead = soon("at work", || place.rows(lead).pop());
    let lead = json!({ "id": lead, "run": { "generation": 1 } });
    call(&place, &lead, "take_messages", &json!({})).unwrap();
    let part = json!({ "resultId": result["id"], "part": 1 });
    let read = call(&place, &lead, "read_result", &part).unwrap();
    let pieces = read["pieces"].as_array().unwrap();
    let at = pieces.iter().position(|one| one["about"] == "steered");
    let at = at.expect("it says so before the words of the worker");
    let says = "Somebody also wrote to this agent in T3 Code.";
    assert_eq!(pieces[at]["text"], says);
    assert_eq!(pieces[at + 1]["about"], "workerSays");
    let yes = json!({ "resultId": result["id"], "answer": "accept", "reason": "It fits." });
    let done = call(&place, &lead, "answer_result", &yes).unwrap();
    assert_eq!(done["accepted"], true, "{done:#}");
    orchard.stop();
}

/// Its account says who paid, and nothing about the tool that worked.
#[test]
fn a_brief_names_no_tool_for_work_that_a_plugin_ran() {
    let place = Place::new();
    place.script("implement", HANDS_IN);
    let orchard = Orchard::start(&place);
    let task = orchard.add_task(&orchard.add_project(&place), "Quiet hours");
    orchard.start_phase(&task, BUILD);
    orchard.until_status(&task, BUILD, "result");
    orchard.accept(&task, BUILD, false);
    orchard.stop();
    has_an_account_of_a_plugin(&place);
    place.sql("UPDATE runs SET account = 'of-t3'");

    place.script("verify", "hang\n");
    let orchard = Orchard::start(&place);
    orchard.start_phase(&task, "Verify");
    let at_work = "SELECT phase FROM runs WHERE process_group IS NOT NULL AND account <> 'of-t3'";
    let next = soon("at work", || place.rows(at_work).pop());
    let next = json!({ "id": next, "run": { "generation": 1 } });
    let brief = call(&place, &next, "get_brief", &json!({})).unwrap();
    let by = &brief["earlier"][0]["by"];
    assert_eq!(by["account"], "Codex there");
    assert_eq!(by["tool"], "Unknown. A plugin ran it.");
    orchard.stop();
}

/// The plugin was asked, but never told to start its agent. So there is none to look for.
#[test]
fn a_worker_that_its_plugin_never_started_asks_nobody() {
    let place = Place::new();
    let (orchard, task) = at_work(&place);
    orchard.signal("-KILL");
    orchard.died();
    give_to_a_plugin(&place);
    place.sql("UPDATE plugin_runs SET go_at = NULL");
    let orchard = Orchard::start(&place);
    // Only a run that is over keeps its edits apart. One that waited for the owner would never get there.
    let view = orchard.until(&task, BUILD, |phase| {
        phase["run"]["setAside"]["files"] == 1 && phase["handoffBlocked"].is_null()
    });
    assert_eq!(left_runs(&orchard), Vec::<Value>::new());
    let log = orchard.log_text(phase(&view, BUILD));
    assert!(!log.contains("T3 Code"), "{log}");
    place.script("implement", HANDS_IN);
    orchard.resume(&task, BUILD);
    orchard.until_status(&task, BUILD, "result");
    orchard.stop();
}

#[test]
fn a_lead_and_a_thread_that_a_plugin_left_wait_for_the_owner_too() {
    let place = Place::new();
    for name in ["lead", "thread"] {
        place.script(name, "call get_brief {}\nhang");
    }
    let orchard = Orchard::start(&place);
    let project = orchard.add_project(&place);
    orchard.add_lead(&project);
    let lead = format!("/api/projects/{project}/lead/messages");
    let ask = json!({
        "text": "What is next?", "accountId": STAND_IN, "signedIn": STAND_IN, "generation": 0,
        "working": false, "newest": 0,
    });
    orchard.tap(&lead, &ask);
    let begin = json!({ "text": "Why?", "accountId": STAND_IN, "signedIn": STAND_IN });
    let thread = orchard.tap("/api/threads", &begin);
    let thread = format!("/api/threads/{}", text(&thread["id"]));
    soon("at work", || {
        let two = "SELECT phase FROM runs WHERE process_group IS NOT NULL";
        (place.rows(two).len() == 2).then_some(())
    });

    let orchard = again_as_of_a_plugin(&place, orchard);
    let both = soon("asked", || {
        Some(left_runs(&orchard)).filter(|all| all.len() == 2)
    });
    let says = |of: &str| both.iter().any(|run| text(&run["says"]).contains(of));
    assert!(
        says("agent of a Lead through") && says("agent of a thread through"),
        "{both:?}"
    );
    let now = orchard.get(&thread);
    assert_eq!(now["isEnding"], true, "{now:#}");
    let write = json!({
        "text": "And then?", "accountId": STAND_IN, "signedIn": STAND_IN, "generation": 1,
        "working": false, "newest": now["newest"],
    });
    let (_, why) = orchard.refused(&format!("{thread}/messages"), &write);
    assert!(why.contains("not confirmed"), "{why}");

    for run in &both {
        looked(&orchard, run);
    }
    soon("over", || {
        (orchard.get(&thread)["isEnding"] == false).then_some(())
    });
    let said = orchard.tap(&format!("{thread}/messages"), &write);
    assert_eq!(said["status"], "working");
    soon("over", || {
        (orchard.get("/api/projects")[0]["lead"]["isEnding"] == false).then_some(())
    });
    orchard.stop();
}

/// Its account stays on the page, because earlier work names it.
#[test]
fn nothing_starts_on_an_account_of_a_plugin_and_no_lead_is_told_of_it() {
    let place = Place::new();
    place.script("lead", "call get_brief {}\nhang");
    let orchard = Orchard::start(&place);
    let project = orchard.add_project(&place);
    let task = orchard.add_task(&project, "Quiet hours");
    orchard.add_lead(&project);
    orchard.stop();
    has_an_account_of_a_plugin(&place);
    let orchard = Orchard::start(&place);
    let accounts = orchard.get("/api/accounts");
    let mut accounts = accounts.as_array().unwrap().iter();
    let theirs = accounts.find(|one| one["id"] == "of-t3").unwrap();
    assert_eq!(theirs["available"], false);
    assert!(text(&theirs["why"]).contains("through T3 Code"), "{theirs}");

    let (path, mut body) = start(&orchard.task(&task), BUILD);
    body["accountId"] = "of-t3".into();
    let (_, why) = orchard.refused(&path, &body);
    assert!(why.contains("through T3 Code"), "{why}");
    assert!(phase(&orchard.task(&task), BUILD)["run"].is_null());

    let ask = json!({
        "text": "What is next?", "accountId": STAND_IN, "signedIn": STAND_IN, "generation": 0,
        "working": false, "newest": 0,
    });
    orchard.tap(&format!("/api/projects/{project}/lead/messages"), &ask);
    let lead = soon("at work", || place.rows("SELECT phase FROM runs").pop());
    let lead = json!({ "id": lead, "run": { "generation": 1 } });
    let plan = call(&place, &lead, "read_plan", &json!({})).unwrap();
    let offered = plan["accounts"].as_array().unwrap().iter();
    let offered: Vec<_> = offered.map(|one| text(&one["id"])).collect();
    assert!(
        offered.contains(&STAND_IN) && !offered.contains(&"of-t3"),
        "{offered:?}"
    );
    orchard.stop();
}

/// The older Orchard would start another agent beside it.
#[test]
fn going_back_names_the_agent_that_a_plugin_left() {
    let place = Place::new();
    let (orchard, _) = at_work(&place);
    let orchard = again_as_of_a_plugin(&place, orchard);
    the_left_run(&orchard);
    orchard.stop();
    let (is_back, why) = went_back(&place);
    assert!(!is_back);
    assert!(
        why.contains("Implement of \"Quiet hours\"") && why.contains("through t3-code"),
        "{why}"
    );
}

#[test]
fn zz_breaks() {
    use std::{
        io::Read,
        process::{Command, Stdio},
        sync::atomic::{AtomicUsize, Ordering},
        time::{Duration, Instant},
    };
    let all: &[(&str, &str)] = &[
        (
            "",
            "a_worker_that_a_plugin_left_blocks_its_task_until_the_owner_looked",
        ),
        (
            "",
            "a_lead_and_a_thread_that_a_plugin_left_wait_for_the_owner_too",
        ),
        (
            "",
            "what_the_owner_accepted_for_a_whole_account_ends_none_of_its_runs",
        ),
        ("", "a_worker_that_its_plugin_never_started_asks_nobody"),
        (
            "",
            "a_word_about_a_run_that_was_not_over_yet_is_asked_for_again",
        ),
        (
            "",
            "that_somebody_wrote_to_the_agent_of_a_plugin_stays_with_the_work",
        ),
        ("", "a_brief_names_no_tool_for_work_that_a_plugin_ran"),
        (
            "",
            "nothing_starts_on_an_account_of_a_plugin_and_no_lead_is_told_of_it",
        ),
        (
            "notkept",
            "a_worker_that_a_plugin_left_blocks_its_task_until_the_owner_looked",
        ),
        (
            "twice",
            "a_worker_that_a_plugin_left_blocks_its_task_until_the_owner_looked",
        ),
        (
            "notkept",
            "a_lead_and_a_thread_that_a_plugin_left_wait_for_the_owner_too",
        ),
        (
            "anygen",
            "a_worker_that_a_plugin_left_blocks_its_task_until_the_owner_looked",
        ),
        (
            "riskcounts",
            "what_the_owner_accepted_for_a_whole_account_ends_none_of_its_runs",
        ),
        (
            "asksnever",
            "a_worker_that_its_plugin_never_started_asks_nobody",
        ),
        (
            "w-8",
            "a_word_about_a_run_that_was_not_over_yet_is_asked_for_again",
        ),
        (
            "notshown",
            "that_somebody_wrote_to_the_agent_of_a_plugin_stays_with_the_work",
        ),
        (
            "notread",
            "that_somebody_wrote_to_the_agent_of_a_plugin_stays_with_the_work",
        ),
        (
            "names-tool",
            "a_brief_names_no_tool_for_work_that_a_plugin_ran",
        ),
        (
            "offered",
            "nothing_starts_on_an_account_of_a_plugin_and_no_lead_is_told_of_it",
        ),
    ];
    let next = AtomicUsize::new(0);
    std::thread::scope(|scope| {
        for _ in 0..2 {
            scope.spawn(|| {
                loop {
                    let Some((word, test)) = all.get(next.fetch_add(1, Ordering::SeqCst)) else {
                        return;
                    };
                    let began = Instant::now();
                    let mut out = tempfile::tempfile().unwrap();
                    let mut child = Command::new(std::env::current_exe().unwrap())
                        .args(["--exact", test, "--nocapture"])
                        .env("XBREAK", word)
                        .stdin(Stdio::null())
                        .stdout(out.try_clone().unwrap())
                        .stderr(out.try_clone().unwrap())
                        .spawn()
                        .unwrap();
                    let mut end = "too long".to_owned();
                    while began.elapsed() < Duration::from_secs(75) {
                        if let Some(status) = child.try_wait().unwrap() {
                            end = if status.success() {
                                "PASSED".into()
                            } else {
                                "red".into()
                            };
                            break;
                        }
                        std::thread::sleep(Duration::from_millis(50));
                    }
                    let _ = child.kill();
                    let _ = child.wait();
                    use std::io::Seek;
                    out.rewind().unwrap();
                    let mut said = vec![];
                    let _ = out.read_to_end(&mut said);
                    let said = String::from_utf8_lossy(&said).into_owned();
                    let why: String = said
                        .split("panicked at ")
                        .nth(1)
                        .unwrap_or("")
                        .chars()
                        .take(420)
                        .collect();
                    println!(
                        "BREAK {word} {test}: {end} in {:.0} s {}",
                        began.elapsed().as_secs_f32(),
                        why.replace('\n', " | ")
                    );
                    if word.is_empty() && end != "PASSED" {
                        println!("CONTROL {said}");
                    }
                }
            });
        }
    });
    panic!("this only shows the list");
}
