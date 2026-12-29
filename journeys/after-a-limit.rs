// Guards rights, tap, data: after a limit it goes on once, and only as the owner chose
//! A plan is used up in the middle of the work. The owner chose beforehand what follows, for each
//! account, or they are asked. Here the whole Host does it, with agents that are played. What may follow
//! is in `at-a-limit`.

mod program;

use std::{
    thread,
    time::{Duration, Instant},
};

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
    place.sql(
        "UPDATE runs SET limited_until=iif(limited_until>0, limited_until-7200, limited_until),
        ended_at=strftime('%Y-%m-%dT%H:%M:%fZ',ended_at,'-2 hours') WHERE limited_until IS NOT NULL",
    );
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
    let orchard = Orchard::start(&place);
    let project = settle_in(&place, &orchard);
    (place, orchard, project)
}

fn settle_in(place: &Place, orchard: &Orchard) -> String {
    place.script("implement", LIMITED);
    orchard.allow_spending();
    orchard.add_project_with(place, &json!([]))
}

/// The stand-in names nobody by itself, but does so if it is asked.
fn signs_in(place: &Place, name: &str) {
    std::fs::write(place.scripts().join("signed-in"), name).unwrap();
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
    // Nobody asks before the reset, but the page says when somebody will.
    let waits = row(&orchard, &task);
    assert_eq!(waits["section"], "waiting", "{waits}");
    let says = "Stand-in is at its limit. Orchard asks you after the reset.";
    assert_eq!(waits["detail"], says);
    assert!(implement(&orchard, &task)["asksAt"].is_string());
    assert_eq!(implement(&orchard, &task).get("limitIsOver"), None);
    // What the owner leaves there for the next worker changes nothing about the limit.
    let (path, words) = note(&orchard.task(&task), "Implement", "Mind the bells");
    orchard.tap(&path, &words);
    let noted = implement(&orchard, &task);
    assert_eq!(noted["status"], "continue");
    assert!(noted["asksAt"].is_string());
    assert_eq!(row(&orchard, &task)["detail"], says);
    two_hours_later(&place);
    stays_with(&orchard, &project, &task, 1);
    assert_eq!(row(&orchard, &task)["section"], "needs_you");
    assert_eq!(implement(&orchard, &task).get("asksAt"), None);
    assert_eq!(implement(&orchard, &task)["limitIsOver"], true);
    // A time that had passed before the run ended says nothing about the limit that it reached.
    place.sql("UPDATE runs SET limited_until=limited_until-86400 WHERE limited_until>0");
    assert_eq!(implement(&orchard, &task).get("limitIsOver"), None);
    // What they choose now is for the next time.
    choose(&orchard, "reset", STAND_IN, None);
    stays_with(&orchard, &project, &task, 1);
    orchard.stop();
}

/// Nothing changes at the moment of the reset, and an open page still has to hear that somebody is asked.
#[test]
fn an_open_page_hears_when_it_is_asked() {
    let (place, orchard, project) = world();
    place.script("implement", "limit 10\n");
    let task = limited(&orchard, &project, "Alarms");
    assert_eq!(row(&orchard, &task)["section"], "waiting");
    let events = orchard.events();
    let resets = place.number("SELECT max(limited_until) FROM runs").unwrap();
    let is_over = || {
        let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH);
        now.unwrap().as_secs() >= u64::try_from(resets).unwrap()
    };
    let named = format!("\"{task}\"");
    // Nothing else changes, and otherwise Orchard looks only once a minute. What came before says nothing.
    let hears = |line: String| line.contains(&named) && is_over();
    // Signs of life come without an end, so each wait only takes what is left of one time for all.
    let until = Instant::now() + Duration::from_secs(40);
    let left = || until.saturating_duration_since(Instant::now());
    let mut lines = std::iter::from_fn(|| events.recv_timeout(left()).ok());
    assert!(lines.any(hears), "nobody said that {task} changed");
    let asks = row(&orchard, &task);
    assert_eq!(asks["section"], "needs_you");
    let says = "The limit of Stand-in has reset. Continue when you want.";
    assert_eq!(asks["detail"], says);
    assert_eq!(implement(&orchard, &task).get("asksAt"), None);
    orchard.stop();
}

/// Nothing can go on there before the longer one is over, whatever the run of this task heard.
#[test]
fn a_longer_limit_of_the_account_is_waited_for_too() {
    let (place, orchard, project) = world();
    let first = limited(&orchard, &project, "Alarms");
    two_hours_later(&place);
    let over = implement(&orchard, &first);
    assert_eq!(over["limitIsOver"], true, "{over}");
    // Nobody named a time for this one, so it moves no promise, and the owner is still asked.
    place.script("implement", "limit\n");
    limited(&orchard, &project, "Chimes");
    let asks = implement(&orchard, &first);
    assert_eq!(
        (asks.get("limitIsOver"), asks.get("asksAt")),
        (None, None),
        "{asks}"
    );
    assert_eq!(row(&orchard, &first)["section"], "needs_you");
    place.script("implement", LIMITED);
    let second = limited(&orchard, &project, "Bells");
    let longer = implement(&orchard, &second)["asksAt"].clone();
    assert!(longer.is_string());
    let waits = implement(&orchard, &first);
    assert_eq!(waits.get("limitIsOver"), None, "{waits}");
    assert_eq!(waits["asksAt"], longer);
    assert_eq!(row(&orchard, &first)["section"], "waiting");
    orchard.stop();
}

/// The agent has ended, and Orchard still writes down its last words. What the owner chooses now is for the
/// next one.
#[test]
fn a_choice_after_the_end_does_not_count_for_it() {
    let place = Place::lasting();
    let (orchard, hold) = Orchard::start_and_hold_at(&place, "end heard");
    let project = settle_in(&place, &orchard);
    let task = new_task(&orchard, &project, "Alarms");
    hold.on();
    orchard.start_phase(&task, "Implement");
    hold.until_there();
    choose(&orchard, "lighter", STAND_IN, Some("gpt-6-luna"));
    hold.go_on();
    until_settled(&orchard, &task, 1);
    assert_eq!(after(&orchard, &task), Value::Null);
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
        // The tool can have rounded it down.
        assert!(text(&next["at"]) > text(&until), "{next} {until}");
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
    assert_eq!(next["says"], "Orchard asks you, because you wanted that.");
    assert_eq!(row(&orchard, &task)["section"], "needs_you");
    two_hours_later(&place);
    orchard.until_status(&other, "Implement", "result");
    stays_with(&orchard, &project, &task, 1);
    orchard.resume(&task, "Implement");
    orchard.until_status(&task, "Implement", "result");
    orchard.stop();
}

/// The tool says more about that if somebody asks it, and only then can a start be for the same person.
#[test]
fn it_goes_on_only_for_whoever_was_signed_in() {
    let place = Place::lasting();
    let orchard = Orchard::start_with_old_answers(&place);
    let project = settle_in(&place, &orchard);
    let signed_in = |name: &str| signs_in(&place, name);
    signed_in("");
    let (status, why) = orchard.refused(AT_LIMIT, &choice(&orchard, "reset", STAND_IN, None));
    assert_eq!(status, 422, "{why}");
    assert!(why.contains("does not say who is signed in"), "{why}");
    signed_in("anna");
    choose(&orchard, "reset", STAND_IN, None);
    let task = limited(&orchard, &project, "Alarms");
    let other = limited(&orchard, &project, "Bells");
    // As long as nobody knows, it waits and says so.
    signed_in("");
    two_hours_later(&place);
    new_task(&orchard, &project, "Wakes it");
    let stuck = orchard.until(&task, "Implement", |phase| {
        phase["afterLimit"]["stuck"].is_string()
    });
    let why = phase(&stuck, "Implement")["afterLimit"]["stuck"].clone();
    assert!(
        text(&why).contains("does not say who is signed in"),
        "{why}"
    );
    assert_eq!(row(&orchard, &task)["section"], "needs_you");
    signed_in("ben");
    new_task(&orchard, &project, "Wakes it");
    for task in [&task, &other] {
        orchard.until(task, "Implement", |phase| {
            phase["afterLimit"]["next"] == "asks"
        });
        let says = "What you chose for this limit ended, because another person is signed in.";
        assert_eq!(after(&orchard, task)["says"], says);
    }
    signed_in("anna");
    stays_with(&orchard, &project, &task, 1);
    orchard.stop();
}

/// Copying the project can take minutes, and a run can even wait for hours until the disk has room. Another
/// person can sign in then, and the owner can take it back.
#[test]
fn nothing_begins_if_the_yes_ended_while_it_got_ready() {
    let taken_back = "What you chose for this limit ended, because you took that back.";
    let kept = "Starting an agent always needs a person in “";
    for (who, why) in [
        (
            "ben",
            "What you chose for this limit ended, because another person is signed in.",
        ),
        (
            "",
            "Stand-in does not say who is signed in there at the moment.",
        ),
        ("anna", taken_back),
        ("anna", kept),
    ] {
        let place = Place::lasting();
        let (orchard, hold) = Orchard::start_and_hold_at(&place, "copied");
        let project = settle_in(&place, &orchard);
        signs_in(&place, "anna");
        choose(&orchard, "reset", STAND_IN, None);
        let task = limited(&orchard, &project, "Alarms");
        hold.on();
        two_hours_later(&place);
        new_task(&orchard, &project, "Wakes it");
        hold.until_there();
        signs_in(&place, who);
        if why == taken_back {
            let shown = &account(&orchard, STAND_IN)["atLimit"];
            let (number, holds) = (&shown["number"], &shown["holds"]);
            let back = json!({ "requestId": new_id(), "number": number, "holds": holds });
            orchard.tap(AT_LIMIT, &back);
        }
        if why == kept {
            needs_person(&orchard, &project);
        }
        hold.go_on();
        let ended = until_settled(&orchard, &task, 2);
        let run = phase(&ended, "Implement")["run"].clone();
        assert!(text(&run["detail"]).contains(why), "{run}");
        assert!(text(&run["detail"]).contains("The next try needs your tap."));
        let log = orchard.log_text(phase(&ended, "Implement"));
        // The log goes on from the run that ended at the limit.
        let began = log.matches("Connected. Tools:").count();
        assert_eq!(began, 1, "no second agent began: {log}");
        let holds = account(&orchard, STAND_IN)["atLimit"]["holds"].clone();
        assert_eq!(holds, who.is_empty() || why == kept);
        stays_with(&orchard, &project, &task, 2);
        orchard.stop();
    }
}

/// The owner keeps every start in this project for a person. Gives the number of that.
fn needs_person(orchard: &Orchard, project: &str) -> i64 {
    let here = format!("/api/projects/{project}/needs-person");
    let kept = orchard.tap(&here, &json!({ "action": "start" }));
    kept[0]["here"]["number"].as_i64().unwrap()
}

/// The choice for the limit rests then, and the page says why. Once that ends it goes on only if they let it.
#[test]
fn where_a_start_needs_a_person_it_waits_for_a_tap() {
    for lets in [false, true] {
        let (place, orchard, project) = world();
        choose(&orchard, "reset", STAND_IN, None);
        let task = limited(&orchard, &project, "Alarms");
        let number = needs_person(&orchard, &project);
        let next = after(&orchard, &task);
        assert_eq!(next["next"], "taps", "{next}");
        assert_eq!(next.get("at"), None);
        let says = orchard.task(&task)["kept"][0]["says"].clone();
        assert_eq!(next["says"], says, "the way to the setting is found by it");
        // Before the reset nothing can go on there, so nobody is asked yet either.
        assert_eq!(row(&orchard, &task)["section"], "waiting");
        two_hours_later(&place);
        stays_with(&orchard, &project, &task, 1);
        let asks = row(&orchard, &task);
        assert_eq!(asks["section"], "needs_you", "{asks}");
        assert!(text(&asks["detail"]).contains(text(&says)), "{asks}");

        let then = orchard.get(&format!("/api/needs-person/{number}/goes-on"));
        assert_eq!(then.as_array().unwrap().len(), 1, "{then}");
        let words = text(&then[0]["says"]);
        assert!(
            words.contains("as you chose it for the limit of"),
            "{words}"
        );
        let one = json!([{ "id": then[0]["id"], "about": then[0]["about"] }]);
        let chosen = if lets { one.clone() } else { json!([]) };
        let end = json!({ "number": number, "shown": one, "lets": chosen });
        orchard.tap(&format!("/api/projects/{project}/needs-person/end"), &end);
        if lets {
            orchard.until_status(&task, "Implement", "result");
            assert_eq!(ran(&orchard, &task), 2);
        } else {
            stays_with(&orchard, &project, &task, 1);
            assert_eq!(after(&orchard, &task)["next"], "asks");
        }
        orchard.stop();
    }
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

/// How a made-up Codex answers what Orchard asks its app server, from files beside it.
const APP_SERVER: &str = "app-server) read -r one; echo '{\"id\":1,\"result\":{}}'; read -r two; \
    read -r ask; case $ask in *rateLimits*) cat \"$(dirname \"$0\")/meters\";; \
    *account/read*) echo asked >> \"$(dirname \"$0\")/asked\"; cat \"$(dirname \"$0\")/who\";; esac; cat;;";

fn answers(place: &Place, name: &str, result: &Value) {
    let line = json!({ "id": 2, "result": result });
    std::fs::write(place.path("tools").join(name), format!("{line}\n")).unwrap();
}

/// Codex says it only there.
fn is_there(place: &Place, who: &str) {
    let plan = json!({ "chatgptAccountId": "plan" });
    let who = json!({ "userId": who, "workspaceRouting": plan });
    answers(place, "who", &who);
}

/// Everything about a backup is agreed on beforehand, also who is signed in there. Nobody goes on where
/// the model that the owner named is gone.
#[test]
fn a_backup_goes_on_and_ends_with_its_model() {
    let place = Place::lasting();
    place.script("implement", LIMITED);
    let says = made_up_codex(&place);
    says(&format!(
        "case $1 in debug) cat \"$(dirname \"$0\")/models\";; {APP_SERVER} *) echo Logged in using ChatGPT;; esac"
    ));
    is_there(&place, "anna");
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
    assert_eq!(backup()["whyNot"], "Allow it without a limit first.");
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

    // The yes is about both accounts, and the page names the one that is in the way.
    let budget = |now: &str| {
        place.sql(&format!(
            "UPDATE accounts SET budget='{now}' WHERE id='stand-in'"
        ))
    };
    place.script(
        "implement",
        &LIMITED.replacen("== run 1\n", "== run 1\nwait 2\n", 1),
    );
    let waits = new_task(&orchard, &project, "Chimes");
    orchard.start_phase(&waits, "Implement");
    budget("spent");
    let shown = orchard.until(&waits, "Implement", |phase| {
        phase["afterLimit"]["stuck"].is_string()
    });
    let why = text(&phase(&shown, "Implement")["afterLimit"]["stuck"]).to_owned();
    assert!(
        why.starts_with("Stand-in has used up what you allowed."),
        "{why}"
    );
    place.script("implement", LIMITED);
    budget("no_limit");
    new_task(&orchard, &project, "Wakes it");
    orchard.until(&waits, "Implement", |phase| phase["run"]["generation"] == 2);

    // By now the backup has reached its own limit, and the end of a pause names the one that is waited for.
    place.script(
        "implement",
        &LIMITED.replacen("== run 1\n", "== run 1\nwait 2\n", 1),
    );
    let held = new_task(&orchard, &project, "Dials");
    orchard.start_phase(&held, "Implement");
    let path = format!("/api/projects/{project}");
    let paused = orchard.tap(&format!("{path}/pause"), &json!({ "newest": 0 }));
    orchard.until(&held, "Implement", |phase| phase["afterLimit"].is_object());
    place.sql("UPDATE runs SET limited_until=unixepoch()+7200 WHERE account='codex'");
    let then = orchard.get(&format!("{path}/pause"))["goesOn"].clone();
    let detail = text(&then[0]["detail"]);
    assert!(
        detail.starts_with("The limit of Codex has to reset first, so not before "),
        "{then}"
    );
    place.sql("UPDATE runs SET limited_until=NULL WHERE account='codex'");
    place.script("implement", LIMITED);
    orchard.tap(
        &format!("{path}/go-on"),
        &json!({ "pause": paused["paused"]["number"], "starts": [] }),
    );
    orchard.until(&held, "Implement", |phase| phase["run"]["generation"] == 2);

    offers("five");
    ask();
    let task = limited_soon(&orchard, &project, "Bells");
    orchard.until(&task, "Implement", |phase| {
        phase["afterLimit"]["next"] == "asks"
    });
    let why = "What you chose for this limit ended, because the model that you chose is not listed any more.";
    assert_eq!(after(&orchard, &task)["says"], why);
    let ended = account(&orchard, STAND_IN)["atLimit"].clone();
    assert_eq!(
        (&ended["holds"], &ended["ended"]),
        (&json!(false), &json!(why))
    );
    // It is the first choice again.
    assert_eq!(row(&orchard, &task)["section"], "waiting");
    assert!(implement(&orchard, &task)["asksAt"].is_string());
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
            .starts_with("Waits until the reset, then asks you. That is fixed for a Claude plan.")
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
    assert!(
        text(&ended["ended"]).contains("turned off automatic starts"),
        "{ended}"
    );
    assert_eq!(budget("no_limit", "not_set")["holds"], false);
    orchard.stop();
}

/// Codex says at a limit only "at 3:00 PM", which can be any day. What it shows of its limits right after that
/// has the time, and it also says there who is signed in.
#[test]
fn codex_goes_on_at_the_time_that_its_meters_show() {
    let place = Place::lasting();
    let says = made_up_codex(&place);
    let limit = "{\"type\":\"turn.failed\",\"error\":{\"message\":\"You have hit your usage limit. \
        Try again at 3:00 PM.\"}}";
    says(&format!(
        "case $1 in exec) echo '{limit}'; exit 1;; {APP_SERVER} *) echo Logged in using ChatGPT;; esac"
    ));
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH);
    let soon = now.unwrap().as_secs() + 3600;
    let shows = |used: u32| {
        let window = json!({ "usedPercent": used, "windowDurationMins": 300, "resetsAt": soon });
        let meters = json!({ "rateLimits": { "primary": window } });
        answers(&place, "meters", &meters);
    };
    let is_there = |who: &str| is_there(&place, who);
    is_there("anna");
    shows(100);
    let orchard = Orchard::start(&place);
    let project = orchard.add_project_with(&place, &json!([]));
    orchard.tap("/api/accounts/codex/ask", &json!({}));
    let budget = json!({ "budget": "no_limit", "was": "not_set" });
    orchard.tap("/api/accounts/codex/budget", &budget);
    let reset = || {
        let now = account(&orchard, "codex")["atLimit"].clone();
        let then = json!({ "step": "reset", "accountId": "codex" });
        json!({ "requestId": new_id(), "number": now["number"], "holds": now["holds"], "then": then })
    };
    orchard.tap("/api/accounts/codex/at-limit", &reset());
    let ends = |title: &str| {
        let task = new_task(&orchard, &project, title);
        let (path, mut body) = start(&orchard.task(&task), "Implement");
        orchard.choose(&mut body, "codex");
        orchard.tap(&path, &body);
        until_settled(&orchard, &task, 1);
        task
    };
    let task = ends("Alarms");
    let next = after(&orchard, &task);
    assert_eq!(next["next"], "goes_on", "{next}");
    let at = place.number("SELECT max(limited_until) FROM runs");
    assert_eq!(at, i64::try_from(soon).ok());
    // Nothing is used up there, so nobody knows which limit it was.
    shows(40);
    let other = ends("Bells");
    let says = "Orchard asks you, because it cannot tell for certain when the limit resets.";
    assert_eq!(after(&orchard, &other)["says"], says);
    assert_eq!(row(&orchard, &other)["section"], "needs_you");

    // It does not say who is there. That is no reason to ask it after every change.
    answers(&place, "who", &json!({}));
    two_hours_later(&place);
    new_task(&orchard, &project, "Wakes it");
    orchard.until(&task, "Implement", |phase| {
        phase["afterLimit"]["stuck"].is_string()
    });
    let asked = || std::fs::read_to_string(place.path("tools/asked")).unwrap();
    let before = asked();
    stays_with(&orchard, &project, &task, 1);
    assert_eq!(asked(), before);
    assert!(after(&orchard, &task)["stuck"].is_string());
    assert!(orchard.stop().success());

    // Codex itself looks the same, and yet somebody else is there now.
    is_there("ben");
    let orchard = Orchard::start(&place);
    orchard.until(&task, "Implement", |phase| {
        phase["afterLimit"]["next"] == "asks"
    });
    let says = "What you chose for this limit ended, because another person is signed in.";
    assert_eq!(after(&orchard, &task)["says"], says);
    assert_eq!(ran(&orchard, &task), 1);
    orchard.stop();
}
