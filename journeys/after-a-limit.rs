//! A plan is used up in the middle of the work. The owner chose beforehand what follows, for each
//! account, or they are asked. Here the whole Host does it, with agents that are played. What may follow
//! is in `at-a-limit`.

mod program;

use std::{thread, time::Duration};

use program::*;
use serde_json::{Value, json};

/// The limit starts again an hour after it. Whoever goes on after that ends the work.
const LIMITED: &str = "== run 1\ncall get_brief {}\ncall take_messages {}\nwrite notes.md One\n\
    call save_progress {\"note\": \"The first half\", \"handled\": \"$ids\"}\nremember the first half\n\
    limit 3600\n\
    == run 2\ncall get_brief {}\ncall take_messages {}\nrecall\nappend notes.md Two\n\
    call finish_phase {\"summary\": \"Done\", \"gaps\": [], \"handled\": \"$ids\"}\nfinish\n";

fn new_task(orchard: &Orchard, project: &str, title: &str) -> String {
    orchard.add_task(project, title)
}

/// Its first run ended at the limit.
fn limited(orchard: &Orchard, project: &str, title: &str) -> String {
    let task = new_task(orchard, project, title);
    orchard.start_phase(&task, "Implement");
    until_settled(orchard, &task, 1);
    task
}

fn until_settled(orchard: &Orchard, task: &str, run: i64) -> Value {
    orchard.until(task, "Implement", |phase| {
        phase["run"]["generation"] == run
            && phase["status"] == "stopped"
            && phase.get("handoffBlocked").is_none()
    })
}

fn implement(orchard: &Orchard, task: &str) -> Value {
    phase(&orchard.task(task), "Implement").clone()
}

fn after(orchard: &Orchard, task: &str) -> Value {
    implement(orchard, task)["afterLimit"].clone()
}

fn ran(orchard: &Orchard, task: &str) -> i64 {
    let run = &implement(orchard, task)["run"]["generation"];
    run.as_i64().unwrap_or(0)
}

/// Orchard looks at every change for what may start. One of these would do it.
fn stays_with(orchard: &Orchard, project: &str, task: &str, runs: i64) {
    for _ in 0..2 {
        new_task(orchard, project, "Wakes it");
        thread::sleep(Duration::from_millis(300));
        assert_eq!(ran(orchard, task), runs);
    }
}

fn account(orchard: &Orchard, id: &str) -> Value {
    let all = orchard.get("/api/accounts");
    let found = all.as_array().unwrap().iter().find(|one| one["id"] == id);
    found.unwrap().clone()
}

/// The tap on what follows at the limit of the stand-in, as the page sends it.
fn choice(orchard: &Orchard, step: &str, onto: &str, asks: Option<&str>) -> Value {
    let now = account(orchard, STAND_IN)["atLimit"].clone();
    let mut then = json!({ "step": step, "accountId": onto });
    for (name, account) in [("signedIn", STAND_IN), ("theirs", onto)] {
        let who = orchard.signed_in(account);
        if !who.is_null() {
            then[name] = who;
        }
    }
    if let Some(model) = asks {
        then["asks"] = json!({ "model": model });
    }
    json!({ "requestId": new_id(), "number": now["number"], "holds": now["holds"], "then": then })
}

const AT_LIMIT: &str = "/api/accounts/stand-in/at-limit";

fn choose(orchard: &Orchard, step: &str, onto: &str, asks: Option<&str>) -> Value {
    let shown = orchard.tap(AT_LIMIT, &choice(orchard, step, onto, asks));
    assert_eq!(shown["atLimit"]["holds"], true, "{shown}");
    assert_eq!(shown["atLimit"]["step"], step);
    shown["atLimit"].clone()
}

/// So much time went by.
fn two_hours_later(place: &Place) {
    place.sql("UPDATE runs SET limited_until=limited_until-7200 WHERE limited_until IS NOT NULL");
}

fn row(orchard: &Orchard, task: &str) -> Value {
    let inbox = orchard.get("/api/inbox")["items"].clone();
    let all = inbox.as_array().unwrap().iter();
    let mut mine = all.filter(|item| item["taskId"] == task);
    let row = mine.next().cloned().unwrap_or_default();
    assert_eq!(mine.next(), None, "one row for one task");
    row
}

fn world() -> (Place, Orchard, String) {
    let place = Place::lasting();
    place.script("implement", LIMITED);
    let orchard = Orchard::start(&place);
    orchard.allow_spending();
    let project = orchard.add_project_with(&place, &json!([]));
    (place, orchard, project)
}

/// Also for every account from before the owner could choose.
#[test]
fn without_a_choice_the_owner_is_asked() {
    let (place, orchard, project) = world();
    let first = account(&orchard, STAND_IN)["atLimit"].clone();
    assert_eq!(
        (&first["number"], &first["holds"]),
        (&json!(0), &json!(false))
    );
    let task = limited(&orchard, &project, "Alarms");
    assert_eq!(after(&orchard, &task), Value::Null);
    assert_eq!(
        implement(&orchard, &task)["run"]["atLimit"],
        true,
        "no failure"
    );
    assert_eq!(row(&orchard, &task)["section"], "needs_you");
    two_hours_later(&place);
    stays_with(&orchard, &project, &task, 1);
    // What they choose now is for the next time.
    choose(&orchard, "reset", STAND_IN, None);
    stays_with(&orchard, &project, &task, 1);
    orchard.stop();
}

#[test]
fn the_same_agent_goes_on_once_after_the_reset_also_with_another_host() {
    let (place, orchard, project) = world();
    choose(&orchard, "reset", STAND_IN, None);
    let tasks = ["Alarms", "Bells"].map(|title| limited(&orchard, &project, title));
    for task in &tasks {
        let next = after(&orchard, task);
        assert_eq!(next["next"], "goes_on", "{next}");
        assert_eq!(next["accountId"], STAND_IN);
        let until = account(&orchard, STAND_IN)["limit"]["until"].clone();
        assert!(
            text(&next["at"])[..16] <= text(&until)[..16],
            "{next} {until}"
        );
        let row = row(&orchard, task);
        assert_eq!(
            row["section"], "waiting",
            "nobody has to do anything: {row}"
        );
        assert!(text(&row["detail"]).contains("when the limit of"), "{row}");
        stays_with(&orchard, &project, task, 1);
    }
    assert!(orchard.stop().success());
    let orchard = Orchard::start(&place);
    for task in &tasks {
        stays_with(&orchard, &project, task, 1);
    }
    assert!(orchard.stop().success());

    two_hours_later(&place);
    let orchard = Orchard::start(&place);
    for task in &tasks {
        let done = orchard.until_status(task, "Implement", "result");
        let phase = phase(&done, "Implement");
        assert_eq!(phase["run"]["generation"], 2);
        assert_eq!(phase.get("afterLimit"), None);
        assert!(
            orchard.log_text(phase).contains("the first half"),
            "the same conversation"
        );
    }
    let waiting = "SELECT count(*) FROM after_limits WHERE next IS NULL";
    assert_eq!(place.number(waiting), Some(0));
    for task in &tasks {
        stays_with(&orchard, &project, task, 2);
    }
    orchard.stop();
}

/// Killed at any point of it, the phase has at most this one more run, and never two.
#[test]
fn a_host_that_dies_beside_it_starts_nothing_twice() {
    let (place, orchard, project) = world();
    choose(&orchard, "reset", STAND_IN, None);
    let tasks = ["Alarms", "Bells", "Chimes"].map(|title| limited(&orchard, &project, title));
    orchard.stop();
    two_hours_later(&place);
    for point in ["limit is over", "went on after a limit", "start recorded"] {
        Orchard::dies_at(&place, point);
        let twice =
            "SELECT count(*) FROM after_limits a WHERE next IS NOT NULL AND next<>generation+1";
        assert_eq!(place.number(twice), Some(0));
    }
    let orchard = Orchard::start(&place);
    for task in &tasks {
        let ended = |phase: &Value| {
            phase["run"]["generation"] == 2
                && ["result", "stopped"].contains(&text(&phase["status"]))
        };
        orchard.until(task, "Implement", ended);
    }
    for task in &tasks {
        stays_with(&orchard, &project, task, 2);
    }
    orchard.stop();
}

#[test]
fn ask_me_instead_holds_for_this_run() {
    let (place, orchard, project) = world();
    choose(&orchard, "reset", STAND_IN, None);
    let task = limited(&orchard, &project, "Alarms");
    let other = limited(&orchard, &project, "Bells");
    let path = format!(
        "/api/phases/{}/ask-at-limit",
        text(&implement(&orchard, &task)["id"])
    );
    let (status, why) = orchard.refused(&path, &json!({ "generation": 7 }));
    assert_eq!(status, 409, "{why}");
    orchard.tap(&path, &json!({ "generation": 1 }));
    let next = after(&orchard, &task);
    assert_eq!(next["next"], "asks");
    assert_eq!(next["says"], "It asks you, because you wanted that.");
    assert_eq!(row(&orchard, &task)["section"], "needs_you");
    two_hours_later(&place);
    orchard.until_status(&other, "Implement", "result");
    stays_with(&orchard, &project, &task, 1);
    orchard.resume(&task, "Implement");
    orchard.until_status(&task, "Implement", "result");
    orchard.stop();
}

/// The first model is what new work gets after the reset, because the choice changes nothing else.
#[test]
fn a_lighter_model_goes_on_at_once() {
    let (place, orchard, project) = world();
    let (status, why) = orchard.refused(AT_LIMIT, &choice(&orchard, "lighter", STAND_IN, None));
    assert_eq!(status, 422, "it has to be named: {why}");
    choose(&orchard, "lighter", STAND_IN, Some("gpt-6-luna"));
    let task = new_task(&orchard, &project, "Alarms");
    orchard.start_phase(&task, "Implement");
    let done = orchard.until_status(&task, "Implement", "result");
    let run = &phase(&done, "Implement")["run"];
    assert_eq!(
        (&run["generation"], &run["asks"]["model"]),
        (&json!(2), &json!("gpt-6-luna"))
    );
    assert!(
        account(&orchard, STAND_IN)["limit"].is_object(),
        "the first one still waits"
    );
    two_hours_later(&place);
    let other = new_task(&orchard, &project, "Bells");
    orchard.start_phase(&other, "Implement");
    orchard.until(&other, "Implement", |phase| phase["run"]["generation"] == 2);
    let first = implement(&orchard, &other)["history"][0].clone();
    assert_eq!(first.get("asks"), None);
    orchard.stop();
}

/// Everything about a backup is agreed on beforehand, also who is signed in there. Nobody goes on where
/// the model that the owner named is gone.
#[test]
fn a_backup_goes_on_and_ends_with_its_model() {
    let place = Place::lasting();
    place.script("implement", LIMITED);
    let says = made_up_codex(&place);
    says(
        "case $1 in debug) cat \"$(dirname \"$0\")/models\";; *) echo Logged in using ChatGPT;; esac",
    );
    let offers = |name: &str| {
        let list = json!({ "models": [{ "slug": name, "visibility": "list" }] });
        std::fs::write(place.path("tools/models"), list.to_string()).unwrap();
    };
    offers("six");
    let orchard = Orchard::start(&place);
    orchard.allow_spending();
    let project = orchard.add_project_with(&place, &json!([]));
    let ask = || orchard.tap("/api/accounts/codex/ask", &json!({}));
    ask();
    let backup = || {
        let choice = account(&orchard, STAND_IN)["atLimit"].clone();
        let mut all = choice["backups"].as_array().unwrap().clone();
        all.retain(|one| one["accountId"] == "codex");
        all.remove(0)
    };
    assert_eq!(
        backup()["whyNot"],
        "You did not decide yet what it may spend."
    );
    let (status, why) = orchard.refused(AT_LIMIT, &choice(&orchard, "backup", "codex", None));
    assert_eq!(status, 422, "{why}");
    let budget = json!({ "budget": "no_limit", "was": "not_set" });
    orchard.tap("/api/accounts/codex/budget", &budget);
    assert_eq!(backup().get("whyNot"), None);
    let (status, why) = orchard.refused(
        AT_LIMIT,
        &choice(&orchard, "backup", "codex", Some("seven")),
    );
    assert_eq!(status, 422);
    assert!(why.contains("does not list the model seven"), "{why}");

    choose(&orchard, "backup", "codex", Some("six"));
    let task = new_task(&orchard, &project, "Alarms");
    orchard.start_phase(&task, "Implement");
    orchard.until(&task, "Implement", |phase| phase["run"]["generation"] == 2);
    let run = implement(&orchard, &task)["run"].clone();
    assert_eq!(
        (&run["accountId"], &run["asks"]["model"]),
        (&json!("codex"), &json!("six"))
    );

    offers("five");
    ask();
    let task = limited_soon(&orchard, &project, "Bells");
    orchard.until(&task, "Implement", |phase| {
        phase["afterLimit"]["next"] == "asks"
    });
    let why = "It asks you, because its tool does not list the model any more.";
    assert_eq!(after(&orchard, &task)["says"], why);
    let ended = account(&orchard, STAND_IN)["atLimit"].clone();
    assert_eq!(
        (&ended["holds"], &ended["ended"]),
        (&json!(false), &json!(why))
    );
    assert_eq!(row(&orchard, &task)["section"], "needs_you");
    offers("six");
    ask();
    stays_with(&orchard, &project, &task, 1);
    orchard.stop();
}

/// The same without waiting for what follows.
fn limited_soon(orchard: &Orchard, project: &str, title: &str) -> String {
    let task = new_task(orchard, project, title);
    orchard.start_phase(&task, "Implement");
    orchard.until(&task, "Implement", |phase| phase["afterLimit"].is_object());
    task
}

/// The Host decides that, whatever a page sends.
#[test]
fn a_claude_plan_never_goes_on_by_itself() {
    let (place, orchard, project) = world();
    let _says = made_up(&place, "claude");
    let plan = account(&orchard, "claude")["atLimit"].clone();
    assert!(
        text(&plan["locked"])
            .starts_with("That is fixed, because work on a Claude plan never starts by itself.")
    );
    assert_eq!(plan["backups"], json!([]));
    let mut wants = choice(&orchard, "reset", "claude", None);
    wants["then"].as_object_mut().unwrap().remove("signedIn");
    wants["then"].as_object_mut().unwrap().remove("theirs");
    let (status, why) = orchard.refused("/api/accounts/claude/at-limit", &wants);
    assert_eq!(status, 422, "{why}");
    assert_eq!(place.number("SELECT count(*) FROM limit_choices"), Some(0));
    let _ = project;
    orchard.stop();
}

/// One tap counts for what was on screen.
#[test]
fn a_choice_is_for_what_the_owner_saw() {
    let (_place, orchard, _) = world();
    let old = choice(&orchard, "reset", STAND_IN, None);
    let made = choose(&orchard, "reset", STAND_IN, None);
    let again = orchard.refused(AT_LIMIT, &old);
    assert_eq!(again.0, 409, "{}", again.1);
    let mut other = choice(&orchard, "lighter", STAND_IN, Some("gpt-6-luna"));
    other["then"]["signedIn"] = "somebody else".into();
    let (status, why) = orchard.refused(AT_LIMIT, &other);
    assert_eq!(
        (status, why.contains("Another person")),
        (409, true),
        "{why}"
    );
    let back = json!({ "requestId": new_id(), "number": made["number"], "holds": true });
    let shown = orchard.tap(AT_LIMIT, &back);
    assert_eq!(shown["atLimit"]["holds"], false);
    assert_eq!(
        shown["atLimit"].get("ended"),
        None,
        "they know that themselves"
    );
    // The same tap again, after its answer was lost.
    assert_eq!(orchard.tap(AT_LIMIT, &back)["atLimit"], shown["atLimit"]);
    // Taking back what the account may spend ends it for good.
    choose(&orchard, "reset", STAND_IN, None);
    let budget = |now: &str, was: &str| {
        let set = json!({ "budget": now, "was": was });
        orchard.tap("/api/accounts/stand-in/budget", &set)["atLimit"].clone()
    };
    let ended = budget("not_set", "no_limit");
    assert_eq!(ended["holds"], false);
    assert!(text(&ended["ended"]).contains("may spend"), "{ended}");
    assert_eq!(budget("no_limit", "not_set")["holds"], false);
    orchard.stop();
}
