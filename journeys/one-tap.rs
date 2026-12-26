//! One yes is enough. The owner approves a design and its phases start, one after the other. They answer
//! a question and the same phase goes on. Nobody taps a second time, and nothing starts twice.

mod program;

use std::{thread, time::Duration};

use program::*;
use serde_json::{Value, json};

const WORKS: &str = r#"
call take_messages {}
write notes.md New cases live beside the code.
call finish_phase {"summary": "Done", "gaps": [], "handled": "$ids"}
finish
"#;
const READS: &str = r#"
call take_messages {}
call finish_phase {"summary": "Read it", "gaps": [], "handled": "$ids"}
finish
"#;
fn scripts(place: &Place) {
    place.script("implement", WORKS);
    place.script("verify", READS);
    place.script("review", CLEAR);
}

/// A task whose design nobody approved yet.
fn new_task(orchard: &Orchard, project: &str) -> Value {
    let task = json!({
        "title": "Quiet hours", "outcome": "At night nothing rings.",
        "workflow": BUILD_A_CHANGE, "fingerprint": orchard.fingerprint(BUILD_A_CHANGE),
        "design": DESIGN,
    });
    orchard.tap(&format!("/api/projects/{project}/tasks"), &task)
}

/// “Approve and start”, for everything that is not accepted yet.
fn approve_and_start(orchard: &Orchard, task: &Value) -> (String, Value) {
    let mut body = approval(task);
    let phases = task["phaseDetails"].as_array().unwrap().iter();
    let phases: Vec<_> = (phases.filter(|phase| phase["status"] != "done"))
        .map(|phase| text(&phase["name"]))
        .collect();
    let before = task.get("startsBefore").cloned();
    body["requestId"] = new_id().into();
    body["startsItself"] = json!({
        "accountId": STAND_IN, "signedIn": orchard.signed_in(STAND_IN),
        "phases": seen_phases(task, &phases), "startsFrom": orchard.starts_from(task),
        "before": before.unwrap_or_else(|| json!({ "number": 0, "holds": false })), "keep": true,
    });
    (format!("/api/tasks/{}/approve", id(task)), body)
}

/// The same tap from a page that shows this pause.
fn in_the_pause(
    number: &Value,
    task: &Value,
    (path, mut body): (String, Value),
) -> (String, Value) {
    for part in ["startsItself", "continues"] {
        if body.get(part).is_some() {
            body[part]["pause"] = number.clone();
            body[part]["pace"] = task["pace"].clone();
        }
    }
    (path, body)
}

fn id(task: &Value) -> &str {
    text(&task["id"])
}

fn ran(task: &Value, name: &str) -> i64 {
    phase(task, name)["run"]["generation"].as_i64().unwrap_or(0)
}

/// It asked, and now its script would finish.
fn until_it_asks(orchard: &Orchard, place: &Place, task: &str) -> Value {
    place.script("implement", ASKS);
    orchard.start_phase(task, "Implement");
    let asks = orchard.until_status(task, "Implement", "asks");
    scripts(place);
    asks
}

/// Orchard looks for what may start at every change. One of these would do it.
fn stays_with(orchard: &Orchard, project: &str, task: &str, runs: i64) {
    for _ in 0..2 {
        new_task(orchard, project);
        thread::sleep(Duration::from_millis(300));
        assert_eq!(ran(&orchard.task(task), "Implement"), runs);
    }
}

#[test]
fn from_the_design_to_the_last_phase_nobody_taps_to_start() {
    let place = Place::new();
    scripts(&place);
    let orchard = Orchard::start(&place);
    let project = orchard.add_project_with(&place, &json!([]));
    let task = new_task(&orchard, &project);
    // Two screens at once. Only one of them approves.
    let taps = [(); 2].map(|()| approve_and_start(&orchard, &task));
    let statuses = thread::scope(|scope| {
        let taps = taps.each_ref().map(|(path, body)| {
            let orchard = &orchard;
            scope.spawn(move || orchard.try_tap(path, body).unwrap().0)
        });
        let mut statuses = taps.map(|tap| tap.join().unwrap());
        statuses.sort_unstable();
        statuses
    });
    assert_eq!(statuses, [200, 409]);

    // Nobody decided what the account may spend. The yes is kept, and the owner reads what is missing.
    let id = id(&task);
    let stuck = || orchard.task(id)["startsItself"]["stuck"].clone();
    while stuck().is_null() {
        thread::sleep(Duration::from_millis(40));
    }
    assert!(
        text(&stuck()).starts_with("Decide first what"),
        "{}",
        stuck()
    );
    orchard.allow_spending();
    let names = task["phases"].as_array().unwrap().iter();
    for name in names.map(|phase| text(&phase["name"])) {
        orchard.until_status(id, name, "result");
        orchard.accept(id, name, true);
    }
    let done = orchard.task(id);
    assert_eq!(done["stage"], "on_its_way");
    for phase in done["phaseDetails"].as_array().unwrap() {
        assert_eq!(phase["run"]["generation"], 1, "{phase:#}");
    }
    assert_eq!(done["startsItself"], Value::Null);
    // It asked once which agent works here.
    let agent = |orchard: &Orchard| orchard.get("/api/projects")[0]["agent"].clone();
    assert_eq!(agent(&orchard), json!({ "accountId": STAND_IN }));

    // The owner changes it there, for what is on screen. A yes elsewhere never does.
    let path = format!("/api/projects/{project}/agent");
    assert_eq!(orchard.refused(&path, &json!({})).0, 409);
    orchard.tap(&path, &json!({ "was": agent(&orchard) }));
    assert_eq!(agent(&orchard), Value::Null);
    let other = json!({ "accountId": STAND_IN, "asks": { "effort": "high" } });
    orchard.tap(&path, &json!({ "agent": other }));
    let (path, body) = approve_and_start(&orchard, &new_task(&orchard, &project));
    orchard.tap(&path, &body);
    assert_eq!(agent(&orchard), other);
    orchard.stop();
}

/// The yes is stored before anything starts. So the next Host starts what the last one owed, once.
#[test]
fn a_crash_between_the_yes_and_the_start_loses_and_doubles_nothing() {
    let place = Place::new();
    scripts(&place);
    let orchard = Orchard::start(&place);
    orchard.allow_spending();
    let project = orchard.add_project_with(&place, &json!([]));
    let task = new_task(&orchard, &project);
    let id = id(&task);
    orchard.stop();

    let orchard = Orchard::start_and_die_at(&place, Some("approve recorded"));
    let (path, approve) = approve_and_start(&orchard, &task);
    assert_eq!(orchard.try_tap(&path, &approve), None);
    orchard.died();
    place.script("implement", ASKS);
    let orchard = Orchard::start_and_die_at(&place, Some("answer recorded"));
    let asks = orchard.until_status(id, "Implement", "asks");
    // The page never got its answer, so it sends the same tap again.
    orchard.tap(&path, &approve);
    assert_eq!(ran(&orchard.task(id), "Implement"), 1);

    scripts(&place);
    let (path, answer) = answer_and_go_on(&asks);
    assert_eq!(orchard.try_tap(&path, &answer), None);
    orchard.died();
    let orchard = Orchard::start(&place);
    orchard.until_status(id, "Implement", "result");
    orchard.tap(&path, &answer);
    stays_with(&orchard, &project, id, 2);
    orchard.stop();
}

#[test]
fn an_answer_lets_the_same_phase_go_on_once() {
    let place = Place::new();
    let orchard = Orchard::start(&place);
    let project = orchard.add_project_with(&place, &json!([]));
    let [task, other] = ["Alarms", "Bells"].map(|title| orchard.add_task(&project, title));
    let asks = until_it_asks(&orchard, &place, &task);

    // “Something else” without a word says nothing, and the question stays.
    let (path, body) = answer_and_go_on(&asks);
    let mut silent = body.clone();
    silent["requestId"] = new_id().into();
    silent.as_object_mut().unwrap().remove("responseId");
    let (status, why) = orchard.refused(&path, &silent);
    assert_eq!(
        (
            status,
            open_question(&orchard.task(&task))["state"].as_str()
        ),
        (400, Some("open")),
        "{why}"
    );

    // Every part of it is what was on screen.
    for (part, wrong) in [
        ("accountId", json!("codex")),
        ("plan", json!(7)),
        ("newest", json!(7)),
        ("signedIn", json!("somebody else")),
        ("pause", json!(1)),
        ("asks", json!({ "effort": "high" })),
    ] {
        let mut old = body.clone();
        old["requestId"] = new_id().into();
        old["continues"][part] = wrong;
        assert_eq!(orchard.refused(&path, &old).0, 409, "{part}");
    }

    // Two screens at once. The budget that nobody set holds back only what nobody tapped.
    let mut again = body.clone();
    again["requestId"] = new_id().into();
    let statuses = thread::scope(|scope| {
        let taps = [&body, &again].map(|body| {
            let (orchard, path) = (&orchard, &path);
            scope.spawn(move || orchard.try_tap(path, body).unwrap().0)
        });
        let mut statuses = taps.map(|tap| tap.join().unwrap());
        statuses.sort_unstable();
        statuses
    });
    assert_eq!(statuses, [200, 409]);
    let shown = orchard.until_status(&task, "Implement", "result");
    assert_eq!(ran(&shown, "Implement"), 2);
    assert_eq!(
        phase(&shown, "Implement")["goesOn"],
        Value::Null,
        "it is used up"
    );
    stays_with(&orchard, &project, &task, 2);

    // A page from before only records the answer.
    let asks = until_it_asks(&orchard, &place, &other);
    let (path, mut old) = answer_and_go_on(&asks);
    old.as_object_mut().unwrap().remove("continues");
    orchard.tap(&path, &old);
    let shown = orchard.until_status(&other, "Implement", "continue");
    assert_eq!(phase(&shown, "Implement")["goesOn"], Value::Null);
    stays_with(&orchard, &project, &other, 1);
    orchard.stop();
}

/// Whatever is in the way, the answer is kept, and the owner reads what it is.
#[test]
fn an_answer_waits_for_what_is_in_its_way() {
    let place = Place::new();
    let orchard = Orchard::start(&place);
    let project = orchard.add_project_with(&place, &json!([]));
    let titles = ["Alarms", "Bells", "Chimes"];
    let [paused, spent, taken] = titles.map(|title| orchard.add_task(&project, title));
    let [_, second, _] =
        [&paused, &spent, &taken].map(|task| until_it_asks(&orchard, &place, task));
    let goes_on = |task: &str| phase(&orchard.task(task), "Implement")["goesOn"].clone();

    let pause = format!("/api/projects/{project}/pause");
    let number = orchard.tap(&pause, &json!({ "newest": 0 }))["paused"]["number"].clone();
    for task in [&paused, &taken] {
        let asks = orchard.task(task);
        let (path, body) = in_the_pause(&number, &asks, answer_and_go_on(&asks));
        orchard.tap(&path, &body);
    }
    assert_eq!(
        goes_on(&paused)["says"],
        "It goes on once the project does."
    );
    stays_with(&orchard, &project, &paused, 1);
    assert_eq!(
        goes_on(&paused)["stuck"],
        Value::Null,
        "a pause asks nobody"
    );
    // The owner can take it back, and then it is a tap on Continue again.
    let ask = json!({ "number": goes_on(&taken)["number"] });
    orchard.tap(&format!("/api/tasks/{taken}/ask-first"), &ask);
    assert_eq!(goes_on(&taken)["holds"], false);
    // The tap that ends the pause names what starts then.
    let starts = orchard.get(&pause)["starts"].clone();
    let go_on = format!("/api/projects/{project}/go-on");
    let named = |starts: &Value| {
        let starts = starts.as_array().unwrap().iter();
        let seen = |one: &Value| json!({ "phaseId": one["phaseId"], "approval": one["approval"] });
        starts.map(seen).collect::<Vec<_>>()
    };
    assert_eq!(named(&starts).len(), 1);
    assert_eq!(
        orchard
            .refused(&go_on, &json!({ "pause": number, "starts": [] }))
            .0,
        409
    );
    orchard.tap(
        &go_on,
        &json!({ "pause": number, "starts": named(&starts) }),
    );
    let shown = orchard.until_status(&paused, "Implement", "result");
    assert_eq!(ran(&shown, "Implement"), 2);

    place.sql("UPDATE accounts SET budget='spent' WHERE id='stand-in'");
    let (path, body) = answer_and_go_on(&second);
    orchard.tap(&path, &body);
    while goes_on(&spent)["stuck"].is_null() {
        thread::sleep(Duration::from_millis(40));
    }
    assert_eq!(ran(&orchard.task(&spent), "Implement"), 1);
    let inbox = orchard.get("/api/inbox")["items"].clone();
    let mut inbox = inbox.as_array().unwrap().iter();
    let row = inbox.find(|item| item["taskId"] == spent).unwrap();
    assert_eq!(
        (&row["section"], &row["detail"]),
        (&json!("needs_you"), &goes_on(&spent)["stuck"])
    );
    let budget = json!({ "budget": "no_limit", "was": "spent" });
    orchard.tap("/api/accounts/stand-in/budget", &budget);
    let shown = orchard.until_status(&spent, "Implement", "result");
    assert_eq!(ran(&shown, "Implement"), 2);
    assert_eq!(ran(&orchard.task(&taken), "Implement"), 1);
    orchard.stop();
}

/// An answer goes with a budget that nobody ever set. But here the owner took it back while the answer
/// waited, and that is their newer word.
#[test]
fn what_the_owner_takes_back_from_an_account_ends_an_answer_that_waits() {
    let place = Place::new();
    let orchard = Orchard::start(&place);
    orchard.allow_spending();
    let project = orchard.add_project_with(&place, &json!([]));
    let titles = ["Alarms", "Bells"];
    let [task, other] = titles.map(|title| orchard.add_task(&project, title));
    let asks = until_it_asks(&orchard, &place, &task);
    // The approval of phases waits as well.
    let (path, body) = by_itself(&orchard, &orchard.task(&other), STAND_IN, &["Verify"]);
    orchard.tap(&path, &body);

    let limited = |until: &str| {
        place.rows(&format!(
            "UPDATE runs SET limited_until={until} RETURNING phase"
        ))
    };
    limited("unixepoch()+3600");
    let (path, body) = answer_and_go_on(&asks);
    orchard.tap(&path, &body);
    let goes_on = || phase(&orchard.task(&task), "Implement")["goesOn"].clone();
    while goes_on()["stuck"].is_null() {
        thread::sleep(Duration::from_millis(40));
    }
    assert!(text(&goes_on()["stuck"]).contains("limit"));

    let budget = |now: &str, was: &str| {
        let set = json!({ "budget": now, "was": was });
        orchard.tap("/api/accounts/stand-in/budget", &set);
    };
    budget("not_set", "no_limit");
    let says = "It does not go on by itself any more, because you took back what its account may \
                spend.";
    assert_eq!(goes_on()["says"], says);
    assert_eq!(orchard.task(&other)["startsItself"]["holds"], false);
    limited("NULL");
    stays_with(&orchard, &project, &task, 1);
    // Giving it again is no yes to this run.
    budget("no_limit", "not_set");
    stays_with(&orchard, &project, &task, 1);
    orchard.resume(&task, "Implement");
    orchard.until_status(&task, "Implement", "result");
    orchard.stop();
}

/// A new design goes on where the old one was, with everything that is not accepted.
#[test]
fn a_new_design_goes_on_with_what_is_left() {
    let place = Place::new();
    scripts(&place);
    let orchard = Orchard::start(&place);
    orchard.allow_spending();
    let project = orchard.add_project_with(&place, &json!([]));
    let task = orchard.add_task(&project, "Alarms");
    orchard.start_phase(&task, "Implement");
    orchard.until_status(&task, "Implement", "result");
    let new = json!({ "text": format!("{DESIGN}\nMore.\n"), "after": 1 });
    let shown = orchard.tap(&format!("/api/tasks/{task}/design"), &new);
    let (path, body) = approve_and_start(&orchard, &shown);
    orchard.tap(&path, &body);
    let shown = orchard.until(&task, "Implement", |phase| {
        phase["status"] == "result" && phase["run"]["generation"] == 2
    });
    assert_eq!(phase(&shown, "Implement")["run"]["revision"], 2);
    orchard.accept(&task, "Implement", true);
    orchard.until_status(&task, "Verify", "result");

    // One that fails asks the owner. The yes was for one run.
    let other = new_task(&orchard, &project);
    place.script("implement", "crash 1\n");
    let (path, body) = approve_and_start(&orchard, &other);
    orchard.tap(&path, &body);
    orchard.until_status(id(&other), "Implement", "stopped");
    stays_with(&orchard, &project, id(&other), 1);
    orchard.stop();
}

/// Tab A shows the task, something changes in tab B, and then the tap of tab A arrives.
fn is_late(orchard: &Orchard, (path, body): &(String, Value)) {
    let (status, why) = orchard.refused(path, body);
    assert_eq!(status, 409, "{why}");
}

fn edit(orchard: &Orchard, task: &str) -> Value {
    let new = json!({ "text": format!("{DESIGN}\nMore.\n"), "after": 1 });
    orchard.tap(&format!("/api/tasks/{task}/design"), &new)
}

/// It ran and was stopped since. Then the set of those at work looks as it did before.
#[test]
fn a_late_approval_brings_no_stopped_phase_back() {
    let place = Place::new();
    place.script("implement", "hang\n");
    let orchard = Orchard::start(&place);
    orchard.allow_spending();
    let project = orchard.add_project_with(&place, &json!([]));
    let task = orchard.add_task(&project, "Alarms");
    let approve = approve_and_start(&orchard, &edit(&orchard, &task));
    orchard.start_phase(&task, "Implement");
    let working = orchard.until_status(&task, "Implement", "working");
    let stop = text(&phase(&working, "Implement")["id"]);
    let stop = format!("/api/phases/{stop}/stop");
    orchard.tap(&stop, &json!({ "generation": 1 }));
    orchard.until_status(&task, "Implement", "stopped");
    scripts(&place);
    is_late(&orchard, &approve);
    stays_with(&orchard, &project, &task, 1);
    orchard.stop();
}

/// The design got an edit that nobody approved yet, and a worker would start with it on record.
#[test]
fn an_answer_from_before_an_edit_starts_nothing() {
    let place = Place::new();
    let orchard = Orchard::start(&place);
    orchard.allow_spending();
    let project = orchard.add_project_with(&place, &json!([]));
    let task = orchard.add_task(&project, "Bells");
    let answer = answer_and_go_on(&until_it_asks(&orchard, &place, &task));
    edit(&orchard, &task);
    is_late(&orchard, &answer);
    let shown = orchard.task(&task);
    assert_eq!(open_question(&shown)["state"], "open");
    stays_with(&orchard, &project, &task, 1);
    orchard.stop();
}

/// The branch that the work would start from, or that its merges are looked for in, is another one now.
#[test]
fn a_yes_counts_only_for_the_branches_that_were_on_screen() {
    let place = Place::new();
    let orchard = Orchard::start(&place);
    orchard.allow_spending();
    place.git(&["branch", "next"]);
    let project = orchard.add_project_with(&place, &json!([]));
    let settings = |base: &str, was: &str| {
        let path = format!("/api/projects/{project}/settings");
        let named = |base: &str| json!({ "name": "Bells", "base": base, "checks": [] });
        let mut body = named(base);
        body["was"] = named(was);
        orchard.tap(&path, &body);
    };
    let name = orchard.get("/api/projects")[0]["name"].clone();
    assert_eq!(name, "Bells");
    let outside = |now: Value, was: Value| {
        let mut body = json!({});
        for (part, value) in [("upstream", now), ("was", was)] {
            if !value.is_null() {
                body[part] = value;
            }
        }
        orchard.tap(&format!("/api/projects/{project}/upstream"), &body);
    };
    let asks = orchard.add_task(&project, "Alarms");
    let shown = until_it_asks(&orchard, &place, &asks);
    let unstarted = new_task(&orchard, &project);
    let late = |orchard: &Orchard| {
        let mut answer = answer_and_go_on(&shown);
        answer.1["continues"]["startsFrom"] = orchard.starts_from(&shown);
        [answer, approve_and_start(orchard, &unstarted)]
    };

    let there = place.scripts().join("upstreams/github.com/tide/timer.git");
    std::fs::create_dir_all(there.parent().unwrap()).unwrap();
    place.git(&["clone", "--quiet", "--bare", ".", there.to_str().unwrap()]);

    // The tap comes from a page that is older than the change.
    let taps = late(&orchard);
    settings("next", "main");
    for tap in &taps {
        is_late(&orchard, tap);
    }
    let taps = late(&orchard);
    let github = json!({ "host": "github.com", "repository": "tide/timer", "branch": "main" });
    outside(github.clone(), Value::Null);
    for tap in &taps {
        is_late(&orchard, tap);
    }
    assert_eq!(ran(&orchard.task(id(&unstarted)), "Implement"), 0);

    // The change comes while the yes waits. The pause keeps both here until then.
    let waits = |change: &dyn Fn()| {
        let paused = orchard.get("/api/projects")[0]["paused"]["number"].clone();
        assert_eq!(paused, Value::Null);
        let newest = orchard.get(&format!("/api/projects/{project}/pause"))["newest"].clone();
        let pause = format!("/api/projects/{project}/pause");
        let number = orchard.tap(&pause, &json!({ "newest": newest }))["paused"]["number"].clone();
        let task = new_task(&orchard, &project);
        let tap = in_the_pause(&number, &task, approve_and_start(&orchard, &task));
        orchard.tap(&tap.0, &tap.1);
        assert_eq!(orchard.task(id(&task))["startsItself"]["holds"], true);
        change();
        let ended = orchard.task(id(&task))["startsItself"].clone();
        assert_eq!(ended["holds"], false);
        let says = text(&ended["says"]);
        assert!(
            says.contains("you changed where its project's work starts"),
            "{says}"
        );
        let on = json!({ "pause": number, "starts": [] });
        orchard.tap(&format!("/api/projects/{project}/go-on"), &on);
        stays_with(&orchard, &project, id(&task), 0);
    };
    waits(&|| outside(Value::Null, github.clone()));
    // Back and forth is no way to bring it back.
    waits(&|| {
        settings("main", "next");
        settings("next", "main");
    });
    stays_with(&orchard, &project, &asks, 1);
    orchard.stop();
}

/// The page said that the project is paused, and by now it is not.
#[test]
fn a_yes_that_was_given_in_a_pause_counts_only_in_it() {
    let place = Place::new();
    let orchard = Orchard::start(&place);
    orchard.allow_spending();
    let project = orchard.add_project_with(&place, &json!([]));
    let task = orchard.add_task(&project, "Chimes");
    until_it_asks(&orchard, &place, &task);
    let unstarted = new_task(&orchard, &project);
    let pause = format!("/api/projects/{project}/pause");
    let number = orchard.tap(&pause, &json!({ "newest": 0 }))["paused"]["number"].clone();
    let asks = orchard.task(&task);
    let taps = [
        in_the_pause(&number, &asks, answer_and_go_on(&asks)),
        in_the_pause(&number, &unstarted, approve_and_start(&orchard, &unstarted)),
    ];
    let on = json!({ "pause": number, "starts": [] });
    orchard.tap(&format!("/api/projects/{project}/go-on"), &on);
    for tap in &taps {
        is_late(&orchard, tap);
    }
    stays_with(&orchard, &project, &task, 1);
    assert_eq!(ran(&orchard.task(id(&unstarted)), "Implement"), 0);
    orchard.stop();
}

/// It is kept with the tap that chose it, so a crash loses neither, and the same tap again does not
/// bring back what the owner took away since.
#[test]
fn a_usual_agent_comes_with_its_tap_and_only_once() {
    let place = Place::new();
    scripts(&place);
    let orchard = Orchard::start(&place);
    let project = orchard.add_project_with(&place, &json!([]));
    let task = new_task(&orchard, &project);
    orchard.stop();
    let agent = |orchard: &Orchard| orchard.get("/api/projects")[0]["agent"].clone();
    let set = format!("/api/projects/{project}/agent");
    let stand_in = json!({ "accountId": STAND_IN });

    let orchard = Orchard::start_and_die_at(&place, Some("approve recorded"));
    let (path, approve) = approve_and_start(&orchard, &task);
    assert_eq!(orchard.try_tap(&path, &approve), None);
    orchard.died();
    let orchard = Orchard::start(&place);
    assert_eq!(agent(&orchard), stand_in, "after a crash");
    orchard.tap(&set, &json!({ "was": stand_in }));
    orchard.tap(&path, &approve);
    assert_eq!(agent(&orchard), Value::Null, "the same approval again");

    let other = orchard.add_task(&project, "Bells");
    let (path, mut body) = start(&orchard.task(&other), "Implement");
    body["keep"] = true.into();
    body["requestId"] = new_id().into();
    orchard.tap(&path, &body);
    assert_eq!(agent(&orchard), stand_in);
    orchard.tap(&set, &json!({ "was": stand_in }));
    orchard.tap(&path, &body);
    assert_eq!(agent(&orchard), Value::Null, "the same start again");
    orchard.stop();
}
