// Guards room, rights, data: a run that a plugin left keeps its place until the owner looked for its agent
// Runs with: start, data
// In Orchard: no, A local port
//! Until version 76 a plugin could start agents in another product. Orchard cannot ask any more whether such
//! an agent works on, so it never takes one for ended. The owner is told where to look, and only their
//! word about exactly this run lets another agent begin. No Orchard starts such a run any more, so each
//! case turns a real one into one of a plugin while no Host is there.
#![cfg(unix)]

mod program;

use std::{
    fs,
    os::unix::fs::PermissionsExt,
    path::PathBuf,
    process::Command,
    sync::mpsc::{RecvTimeoutError, channel},
    thread::{sleep, spawn},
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

fn went_back(place: &Place, more: &[&str]) -> (bool, String) {
    let asked = Command::new(env!("CARGO_BIN_EXE_orchard"))
        .args(["go-back", "--data"])
        .arg(place.data())
        .args(more)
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
    let folders = ["work", "scratch", "private/runs"]
        .map(|folder| place.data().join(folder).join(format!("{id}-1")));
    let all_there = || {
        for folder in &folders {
            assert!(folder.is_dir(), "{} is gone", folder.display());
        }
    };
    all_there();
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
        "does not know which conversation",
        "a title like \"Quiet hours: Implement\", with the names that these had",
    ] {
        assert!(says.contains(part), "{says}");
    }
    assert_eq!(
        (&run["account"], &run["plugin"], &run["notes"]),
        (&json!("Codex there"), &json!("/gone/mine"), &Value::Null)
    );
    let folder = PathBuf::from(text(&run["folder"]));
    assert!(folder.join("half.txt").is_file(), "it may still work there");
    assert_eq!(orchard.get("/api/inbox")["leftRuns"], 1);
    let log = soon("told", || {
        let log = orchard.log_text(phase(&orchard.task(&task), BUILD));
        log.contains("Nothing else starts in this task")
            .then_some(log)
    });
    assert_eq!(log.matches("through T3 Code").count(), 1, "{log}");
    // What was to settle this run waits for the owner by now, so it removes nothing before.
    all_there();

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
    all_there();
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

/// Whatever fails after the step to the newer data, no agent saves for a run that the owner is asked about.
#[test]
fn a_run_that_a_plugin_left_is_over_before_anything_else_can_fail() {
    let place = Place::new();
    let (orchard, task) = at_work(&place);
    let id = text(&phase(&orchard.task(&task), BUILD)["id"]).to_owned();
    orchard.signal("-KILL");
    orchard.died();
    give_to_a_plugin(&place);
    // Orchard tries it again right after its start, so each try has to fail.
    let (fails, mut failed) = (place.path("fail"), 0);
    let (over, is_over) = channel::<()>();
    let keeps_failing = spawn(move || {
        while is_over.recv_timeout(Duration::from_millis(1)) == Err(RecvTimeoutError::Timeout) {
            if !fails.exists() {
                fs::write(&fails, "").unwrap();
                failed += 1;
            }
        }
        failed
    });
    let (orchard, _) = Orchard::start_and_fail_at(&place, "end recorded");
    let run = the_left_run(&orchard);
    assert_eq!(run["phaseId"], json!(id));

    let token = place
        .data()
        .join(format!("private/runs/{id}-1/secret/token"));
    let mut its_file: Value = serde_json::from_slice(&fs::read(&token).unwrap()).unwrap();
    its_file["host"] = format!("127.0.0.1:{}", orchard.port()).into();
    fs::write(&token, its_file.to_string()).unwrap();
    let theirs = json!({ "id": id, "run": { "generation": 1 } });
    let note = json!({ "note": "Still here" });
    let why = call(&place, &theirs, "save_progress", &note).unwrap_err();
    assert!(why.contains("This run has ended"), "{why}");
    orchard.stop();
    drop(over);
    // The first one only lets the first try fail.
    assert!(keeps_failing.join().unwrap() > 1, "nothing failed");
}

/// A plugin can have any name, and the owner can have confirmed its account again, with another product, while
/// this agent worked. So only the confirmation that the run was for says where to look.
#[test]
fn the_product_is_the_one_that_the_owner_confirmed_for_this_run_and_never_a_guess() {
    let place = Place::new();
    let (orchard, task) = at_work(&place);
    orchard.signal("-KILL");
    orchard.died();
    give_to_a_plugin(&place);
    place.sql("UPDATE plugins SET name = 't3-code'");
    let says = || {
        let orchard = Orchard::start(&place);
        let run = the_left_run(&orchard);
        soon("told", || {
            let log = orchard.log_text(phase(&orchard.task(&task), BUILD));
            log.contains("Nothing else starts in this task")
                .then_some(())
        });
        let log = orchard.log_text(phase(&orchard.task(&task), BUILD));
        orchard.stop();
        (text(&run["says"]).to_owned(), log)
    };
    let nobody_knows =
        "through the plugin mine-1. Orchard does not know in which product that was.";
    // The same words, confirmed a second time, are another confirmation too.
    let confirmed = [
        ("confirmed_at = '2026-12-24T09:00:00.000Z'", "T3 Code"),
        (
            "shown = json_set(shown, '$.product', 'Another one')",
            "Another one",
        ),
    ];
    for (again, last) in confirmed {
        place.sql(&format!("UPDATE plugin_accounts SET {again}"));
        let (said, log) = says();
        assert!(said.contains(nobody_knows), "{said}");
        let hint = format!("The last one that you confirmed for its account is {last}, and it can");
        assert!(
            said.contains(&hint) && said.contains("First look in that product"),
            "{said}"
        );
        assert!(
            log.contains("through the plugin mine-1 and") && !log.contains(last),
            "{log}"
        );
    }
    for unknown in ["", "[1]", r#"{"name": "Codex"}"#, r#"{"product": 7}"#] {
        place.sql(&format!("UPDATE plugin_accounts SET shown = '{unknown}'"));
        let (said, _) = says();
        assert!(said.contains(nobody_knows), "{unknown}: {said}");
        assert!(!said.contains("The last one"), "{unknown}: {said}");
    }
}

/// The older Orchard has its plugins, and they need what they wrote down to end what they started.
#[test]
fn what_a_plugin_wrote_down_about_its_run_is_there_after_going_back() {
    let place = Place::new();
    let (orchard, task) = at_work(&place);
    let id = text(&phase(&orchard.task(&task), BUILD)["id"]).to_owned();
    orchard.signal("-KILL");
    orchard.died();
    give_to_a_plugin(&place);
    let notes = place.data().join(format!("private/plugin-notes/{id}-1"));
    for folder in [notes.parent().unwrap(), &notes] {
        fs::create_dir(folder).unwrap();
        fs::set_permissions(folder, fs::Permissions::from_mode(0o700)).unwrap();
    }
    let file = notes.join("notes.json");
    fs::write(&file, "Which thread").unwrap();
    let is_there = || assert_eq!(fs::read_to_string(&file).unwrap(), "Which thread");

    let orchard = Orchard::start(&place);
    let run = the_left_run(&orchard);
    assert_eq!(run["notes"], json!(notes.display().to_string()));
    looked(&orchard, &run);
    // Its other folders go once it is over.
    let work = place.data().join(format!("work/{id}-1"));
    orchard.until(&task, BUILD, |phase| phase["handoffBlocked"].is_null());
    soon("tidy", || (!work.exists()).then_some(()));
    is_there();
    orchard.stop();
    Orchard::start(&place).stop();
    is_there();

    // From before the step, this data still has the run at work, so its owner has to say that they looked.
    let (is_back, why) = went_back(&place, &["75", "--runs-may-go-on"]);
    assert!(is_back, "{why}");
    is_there();
    let version = place.rows("SELECT CAST(user_version AS TEXT) FROM pragma_user_version");
    assert_eq!(version, ["75"]);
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
        "INSERT INTO accepted_risks (space, account, number, accepts, at)
        VALUES ('home', 'of-t3', 1, 1, '2026-12-20T09:00:00.000Z')",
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
    let shown = flows.find(|one| one["id"] == SMALL_CHANGE).unwrap();
    let phases = shown["phases"].as_array().unwrap().iter().map(|phase| {
        let is_leads = phase["name"] == BUILD;
        let who = if is_leads { "lead_when_sure" } else { "owner" };
        json!({ "phase": phase["name"], "who": who, "needs": [] })
    });
    let set = json!({
        "workflow": SMALL_CHANGE, "fingerprint": shown["fingerprint"],
        "phases": phases.collect::<Vec<_>>(), "leadAccountId": STAND_IN,
    });
    orchard.tap(&format!("/api/projects/{project}/accepts"), &set);
    place.script("implement", HANDS_IN);
    orchard.resume(&task, BUILD);
    let view = orchard.until(&task, BUILD, |phase| {
        phase["result"]["offer"]["with"] == "lead"
    });
    let result = &phase(&view, BUILD)["result"];
    let expected = json!({ "word": "yes", "products": ["T3 Code"], "plugins": ["mine-1"] });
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
    // A tap from before the upgrade must not silently become a message for another agent.
    for (path, table, newest) in [
        (lead, "lead_messages", json!(1)),
        (
            format!("{thread}/messages"),
            "thread_messages",
            now["newest"].clone(),
        ),
    ] {
        let kept = || {
            place
                .number(&format!("SELECT count(*) FROM {table}"))
                .unwrap()
        };
        let before = kept();
        for how in ["steer", "interrupt"] {
            let message = json!({
                "text": "Look at the flag.", "accountId": "of-t3", "generation": 1,
                "working": true, "newest": newest, (how): true,
            });
            let (_, why) = orchard.refused(&path, &message);
            assert_eq!(
                why,
                "Orchard cannot send words to an agent that a plugin started."
            );
            assert_eq!(kept(), before);
        }
    }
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

/// Such an answer would wait for good, and the owner would think that somebody goes on with it.
#[test]
fn no_words_of_the_owner_wait_for_an_account_of_a_plugin() {
    let place = Place::new();
    let orchard = Orchard::start(&place);
    let project = orchard.add_project_with(&place, &json!([]));
    let asks = orchard.add_task(&project, "Alarms");
    place.script("implement", ASKS);
    orchard.start_phase(&asks, BUILD);
    orchard.until_status(&asks, BUILD, "asks");
    let result = orchard.add_task(&project, "Bells");
    place.script("implement", HANDS_IN);
    orchard.start_phase(&result, BUILD);
    orchard.until_status(&result, BUILD, "result");
    orchard.stop();
    has_an_account_of_a_plugin(&place);
    place.sql("UPDATE runs SET account = 'of-t3'");

    let orchard = Orchard::start(&place);
    let approvals = || place.rows("SELECT task FROM beforehand");
    let (path, mut body) = answer_and_go_on(&orchard, &orchard.task(&asks));
    body["continues"]["signedIn"] = Value::Null;
    let (_, why) = orchard.refused(&path, &body);
    assert!(why.contains("nothing starts on this account"), "{why}");
    let shown = orchard.task(&result);
    let (back, mut no) = decide(&shown, BUILD, "send_back");
    no["note"] = "Shorter.".into();
    no["continues"] = goes_on(&orchard, &shown, BUILD);
    no["continues"]["signedIn"] = Value::Null;
    let (_, why) = orchard.refused(&back, &no);
    assert!(why.contains("nothing starts on this account"), "{why}");
    assert_eq!(approvals(), Vec::<String>::new());
    assert_eq!(phase(&orchard.task(&result), BUILD)["status"], "result");

    // The same words count without that, and the owner chooses who goes on.
    for (path, mut body) in [(path, body), (back, no)] {
        body.as_object_mut().unwrap().remove("continues");
        body["requestId"] = new_id().into();
        orchard.tap(&path, &body);
    }
    assert_eq!(approvals(), Vec::<String>::new());
    orchard.resume(&asks, BUILD);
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
    let (is_back, why) = went_back(&place, &[]);
    assert!(!is_back);
    assert!(
        why.contains("Implement of \"Quiet hours\"") && why.contains("through mine-1"),
        "{why}"
    );
}
