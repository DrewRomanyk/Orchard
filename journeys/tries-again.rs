// Guards rights, tap, data: how often a run may start again by itself
// Runs with: start
// In Orchard: no, A local port, and to start a sandbox for a project's checks
//! What fails goes back. The owner says once how often Orchard may try again. A check that failed, or an
//! agent that ended without a result, then starts the next run by itself, and each try stays to be read.
//! Everything else that ends a run, and everything that ends the yes, starts nothing. What a crash beside
//! that step does stands in `killed-host`.

mod program;

use std::{
    fs,
    path::Path,
    process::Command,
    thread,
    time::{Duration, Instant},
};

use program::*;
use serde_json::{Value, json};

const CHECK: &str = "Unit tests";

/// Passes only on the right word, and says what it found. It also passes once [`now_it_passes`].
fn checks() -> Value {
    let script = "[ -e \"$XDG_CACHE_HOME/passes\" ] && exit 0; grep -q right notes.md && exit 0; \
                  echo \"notes.md says $(cat notes.md)\"; exit 1";
    json!([{ "name": CHECK, "command": ["sh", "-c", script] }])
}

/// Of what is outside, a check sees only the downloads that the owner prepared.
fn now_it_passes(orchard: &Orchard) {
    let project = &orchard.get("/api/projects")[0];
    let prepared = Path::new(text(&project["prepared"]));
    std::fs::create_dir_all(prepared).unwrap();
    std::fs::write(prepared.join("passes"), "").unwrap();
}

/// One run that writes this and hands it in.
fn hands_in(words: &str) -> String {
    format!(
        "call get_brief {{}}\ncall take_messages {{}}\nwrite notes.md {words}\n\
         call finish_phase {{\"summary\": \"Wrote {words}\", \"gaps\": [], \"handled\": \"$ids\"}}\n\
         finish\n"
    )
}

/// The first run does the first one, and so on. The last one also counts for all later ones.
fn runs(place: &Place, all: &[String]) {
    runs_of(place, "implement", all);
}

fn runs_of(place: &Place, phase: &str, all: &[String]) {
    let steps = all.iter().enumerate();
    let steps = steps.map(|(at, one)| format!("== run {}\n{one}", at + 1));
    place.script(phase, &steps.collect::<String>());
}

struct World {
    place: Place,
    project: String,
}

fn world() -> (World, Orchard) {
    let (world, orchard, _) = world_held_at("nowhere");
    (world, orchard)
}

/// Whoever comes to this point waits, from [`Hold::on`] on.
fn world_held_at(point: &str) -> (World, Orchard, Hold) {
    let place = Place::new();
    place.script("verify", &hands_in_nothing_new("Read it"));
    place.script("review", CLEAR);
    let (orchard, held) = Orchard::start_and_hold_at(&place, point);
    orchard.allow_spending();
    let project = orchard.add_project_with(&place, &checks());
    (World { place, project }, orchard, held)
}

fn hands_in_nothing_new(says: &str) -> String {
    format!(
        "call take_messages {{}}\n\
         call finish_phase {{\"summary\": \"{says}\", \"gaps\": [], \"handled\": \"$ids\"}}\nfinish\n"
    )
}

/// “Approve and start” for these phases, with this number beside it.
fn approve(orchard: &Orchard, task: &Value, names: &[&str], tries: Option<i64>) -> (String, Value) {
    let mut body = approval(task);
    body["requestId"] = new_id().into();
    body["startsItself"] = json!({
        "accountId": STAND_IN, "signedIn": orchard.signed_in(STAND_IN),
        "phases": seen_phases(task, names), "startsFrom": orchard.starts_from(task),
        "before": before(task),
    });
    if let Some(tries) = tries {
        body["startsItself"]["tries"] = tries.into();
    }
    (format!("/api/tasks/{}/approve", text(&task["id"])), body)
}

fn new_task(orchard: &Orchard, project: &str) -> Value {
    let task = json!({
        "title": "Quiet hours", "outcome": "At night nothing rings.",
        "workflow": SMALL_CHANGE, "fingerprint": orchard.fingerprint(SMALL_CHANGE),
        "design": DESIGN,
    });
    orchard.tap(&format!("/api/projects/{project}/tasks"), &task)
}

const ALL: [&str; 3] = ["Implement", "Verify", "Review"];

/// A task that began with this number of tries.
fn begun(orchard: &Orchard, world: &World, tries: i64) -> String {
    let task = new_task(orchard, &world.project);
    let (path, body) = approve(orchard, &task, &ALL, Some(tries));
    orchard.tap(&path, &body);
    text(&task["id"]).to_owned()
}

fn ran(orchard: &Orchard, task: &str) -> i64 {
    let task = orchard.task(task);
    let run = &phase(&task, "Implement")["run"];
    run["generation"].as_i64().unwrap_or(0)
}

/// The owner opens the first phase again, which undoes what the later ones did.
fn opens_again(orchard: &Orchard, task: &Value) -> Value {
    let (first, later) = (task["phaseDetails"].as_array().unwrap())
        .split_first()
        .unwrap();
    let saves = later.iter().filter(|phase| phase["save"].is_object());
    let saves = saves
        .map(|phase| json!({ "phaseId": phase["id"], "number": phase["save"]["number"] }))
        .collect::<Vec<_>>();
    let body = json!({
        "resultId": first["result"]["id"], "publication": 1, "undoes": [], "closes": [],
        "saves": saves, "note": "Once more.",
    });
    orchard.tap(&format!("/api/phases/{}/reopen", text(&first["id"])), &body)
}

/// Orchard looks at every change for what may start. One of these would do it.
fn stays_with(orchard: &Orchard, world: &World, task: &str, runs: i64) {
    for _ in 0..2 {
        new_task(orchard, &world.project);
        thread::sleep(Duration::from_millis(300));
        assert_eq!(ran(orchard, task), runs);
    }
}

fn next(phase: &Value) -> (&str, &str) {
    let next = &phase["tries"]["next"];
    let word = |part: &str| next[part].as_str().unwrap_or("");
    (word("is"), word("says"))
}

/// Each run gets the time that a test waits for one. On a busy computer all of them need more.
fn until_run(orchard: &Orchard, task: &str, name: &str, last: i64) {
    for run in 1..=last {
        orchard.until(task, name, |phase| {
            phase["run"]["generation"].as_i64() >= Some(run)
        });
    }
}

/// Waits until it is the owner's again.
fn until_owner(orchard: &Orchard, task: &str) -> Value {
    orchard.until(task, "Implement", |phase| {
        next(phase).0 == "owner" && phase.get("handoffBlocked").is_none()
    })
}

fn tries(phase: &Value) -> &Vec<Value> {
    phase["tries"]["all"].as_array().unwrap()
}

fn needs_you(orchard: &Orchard, task: &str) -> Vec<Value> {
    let inbox = orchard.get("/api/inbox");
    let items = inbox["items"].as_array().unwrap().iter();
    let mine = items.filter(|one| one["taskId"] == task && one["section"] == "needs_you");
    mine.cloned().collect()
}

#[test]
fn a_failed_check_goes_back_until_it_passes() {
    let (world, orchard) = world();
    let texts = ["one", "two", "right"].map(hands_in);
    runs(&world.place, &texts);
    // Orchard sent a word of nobody, and the agent reads that before anything else.
    let task = begun(&orchard, &world, 3);
    until_run(&orchard, &task, "Implement", 3);
    let done = orchard.until(&task, "Implement", |phase| {
        phase["run"]["generation"] == 3 && phase["status"] == "result" && checks_ended(phase)
    });
    let implement = phase(&done, "Implement");
    assert_eq!(implement["checks"][0]["state"], "pass");
    assert_eq!(implement["run"]["agent"], "The same agent goes on.");
    let all = tries(implement);
    let shown = |one: &Value| (one["n"].clone(), one["of"].clone(), one["because"].clone());
    let failed = json!("Unit tests failed");
    assert_eq!(
        all.iter().map(shown).collect::<Vec<_>>(),
        [
            (json!(1), json!(3), failed.clone()),
            (json!(2), json!(3), failed)
        ]
    );
    // Each one stays to be read: what failed before it, what the agent said and what it changed.
    let output = |at: usize| text(&all[at]["failed"][0]["output"]).to_owned();
    assert!(output(0).contains("says one") && output(1).contains("says two"));
    assert_eq!(all[0]["summary"], "Wrote two");
    let changed = |at: usize| {
        let (from, to) = (text(&all[at]["from"]), text(&all[at]["to"]));
        let id = text(&implement["id"]);
        orchard.get(&format!("/api/phases/{id}/changes?of={to}&since={from}"))
    };
    let lines = changed(1).to_string();
    assert!(
        lines.contains("two") && lines.contains("right") && !lines.contains("one"),
        "{lines}"
    );
    // Nobody reads another pair than one of a try.
    let (id, to) = (text(&implement["id"]), text(&all[1]["to"]));
    let base = text(&implement["baseCommit"]);
    let other = format!("/api/phases/{id}/changes?of={to}&since={base}");
    assert_eq!(orchard.try_get(&other).unwrap().0, 404);

    // The owner still accepts it, and the later phases share what is left.
    assert_eq!(needs_you(&orchard, &task)[0]["kind"], "result");
    let left = orchard.task(&task)["startsItself"].clone();
    assert_eq!(
        (left["tries"].as_i64(), left["triesUsed"].as_i64()),
        (Some(3), Some(2))
    );
    world.place.script(
        "verify",
        &format!(
            "say Bye.\ncall get_brief {{}}\nfinish\n== run 2\n{}",
            hands_in_nothing_new("Read it")
        ),
    );
    orchard.accept(&task, "Implement", false);
    until_run(&orchard, &task, "Verify", 2);
    let verified = orchard.until_status(&task, "Verify", "result");
    let verify = phase(&verified, "Verify");
    assert_eq!(
        tries(verify)[0]["because"],
        "The agent ended without a result"
    );
    assert_eq!(tries(verify)[0]["n"], 3);
    orchard.stop();
}

/// The words for the next agent are Orchard's own, and what the check printed is only data in them.
#[test]
fn the_next_agent_reads_what_failed_and_that_no_person_said_it() {
    let (world, orchard) = world();
    // The test asks for the brief itself, and only who asks first gets what is new.
    runs(&world.place, &[hands_in("one"), "hang\n".into()]);
    let task = begun(&orchard, &world, 2);
    let task = orchard.until(&task, "Implement", |phase| {
        phase["run"]["generation"] == 2 && phase["status"] == "working"
    });
    let brief = call(
        &world.place,
        phase(&task, "Implement"),
        "get_brief",
        &json!({}),
    )
    .unwrap();
    // It is the same agent, so the rest of its brief is only what is new.
    assert!(brief["goesOn"].is_string(), "{brief}");
    let returned = text(&brief["returned"]);
    for part in [
        "try 1 of 2",
        "Unit tests failed",
        "    notes.md says one",
        "nobody read",
    ] {
        assert!(returned.contains(part), "{part}: {returned}");
    }
    assert!(!returned.contains("owner sent"), "{returned}");
    let inbox = orchard.get("/api/inbox");
    let items = inbox["items"].as_array().unwrap().iter();
    let mut mine = items.filter(|one| one["taskId"] == task["id"]);
    assert_eq!(
        mine.next().unwrap()["detail"],
        "Try 1 of 2: Unit tests failed"
    );
    orchard.stop();
}

/// Each of these is the owner's, with the reason and with every try before it.
#[test]
fn the_owner_has_it_after_the_last_try_or_when_another_one_cannot_help() {
    let (world, orchard) = world();
    let ways = [
        (
            ["one", "two", "three", "four"],
            3,
            4,
            "all 3 tries are used up",
        ),
        // The number stands where the check counts something.
        (
            ["same 1", "same 2", "x", "x"],
            3,
            2,
            "twice with the same words",
        ),
        (["one", "one", "x", "x"], 3, 2, "changed no file"),
        (["one", "two", "x", "x"], 1, 2, "the one try is used up"),
    ];
    for (words, allowed, expected, why) in ways {
        runs(&world.place, &words.map(hands_in));
        let task = begun(&orchard, &world, allowed);
        until_run(&orchard, &task, "Implement", expected);
        let shown = until_owner(&orchard, &task);
        let implement = phase(&shown, "Implement");
        assert!(
            next(implement).1.contains(why),
            "{why}: {:?}",
            next(implement)
        );
        assert_eq!(implement["run"]["generation"], expected, "{why}");
        assert_eq!(tries(implement).len() as i64, expected - 1);
        let item = &needs_you(&orchard, &task)[0];
        assert!(text(&item["detail"]).contains(why), "{item}");
        stays_with(&orchard, &world, &task, expected);
        // “Ask for changes” gives one run more, as it always did.
        let (path, mut back) = decide(&shown, "Implement", "send_back");
        back["note"] = json!("Say it right.");
        back["requestId"] = new_id().into();
        back["continues"] = goes_on(&orchard, &shown, "Implement");
        orchard.tap(&path, &back);
        orchard.until(&task, "Implement", |phase| {
            phase["run"]["generation"] == expected + 1 && phase["status"] == "result"
        });
    }
    orchard.stop();
}

/// Today's way: with 0, and from a page that does not know the number.
#[test]
fn without_a_number_nothing_goes_back() {
    let (world, orchard) = world();
    runs(&world.place, &[hands_in("one"), hands_in("right")]);
    for tries in [None, Some(0)] {
        let task = new_task(&orchard, &world.project);
        let (path, body) = approve(&orchard, &task, &ALL, tries);
        orchard.tap(&path, &body);
        let id = text(&task["id"]);
        let failed = orchard.until_checked(id, "Implement");
        assert_eq!(phase(&failed, "Implement").get("tries"), None);
        stays_with(&orchard, &world, id, 1);
        assert_eq!(needs_you(&orchard, id)[0]["detail"], "Wrote one");
    }
    // Nor can a page ask for more than there are.
    let task = new_task(&orchard, &world.project);
    for wrong in [4, -1] {
        let (path, body) = approve(&orchard, &task, &ALL, Some(wrong));
        let (status, why) = orchard.refused(&path, &body);
        assert!(
            status == 400 && why.contains("3 times at most"),
            "{status}: {why}"
        );
    }
    orchard.stop();
}

/// The agent never called Orchard, and nobody can read whether it did. That is no word about the work.
#[test]
fn a_read_that_fails_starts_no_try() {
    let (world, orchard) = world();
    // The start reads that table too, so it goes only once the agent is there.
    let (gone, waits) = (world.place.path("gone"), world.place.path("waits.sh"));
    let until = format!("until [ -e '{}' ]; do sleep 0.05; done", gone.display());
    fs::write(&waits, until).unwrap();
    let first = format!(
        "say I begin\nrun sh {}\nsay Bye.\nfinish\n",
        waits.display()
    );
    runs(&world.place, &[first, hands_in("right")]);
    let task = begun(&orchard, &world, 3);
    let deadline = Instant::now() + Duration::from_secs(60);
    while !orchard
        .log_text(phase(&orchard.task(&task), "Implement"))
        .contains("I begin")
    {
        assert!(Instant::now() < deadline, "it never began");
        thread::sleep(Duration::from_millis(40));
    }
    world.place.rows("ALTER TABLE reached RENAME TO away");
    fs::write(gone, "").unwrap();
    // The page reads that table too, so it comes back once the end of the run is on record.
    let over = "SELECT ending FROM runs WHERE ending IS NOT NULL";
    while world.place.rows(over).is_empty() {
        assert!(Instant::now() < deadline, "it never ended");
        thread::sleep(Duration::from_millis(40));
    }
    world.place.rows("ALTER TABLE away RENAME TO reached");
    let ended = orchard.until_status(&task, "Implement", "stopped");
    assert_eq!(phase(&ended, "Implement").get("tries"), None, "{ended}");
    stays_with(&orchard, &world, &task, 1);
    let run = &phase(&ended, "Implement")["run"];
    let says = text(&run["detail"]);
    assert!(says.contains("could not read whether"), "{run}");
    orchard.stop();
}

/// None of these says anything about the work.
#[test]
fn a_stop_a_refusal_a_limit_or_a_crash_is_no_try() {
    let (world, orchard) = world();
    let mut last = String::new();
    for (script, reason) in [
        ("crash 3\n", "crashed"),
        ("call get_brief {}\nhang\n", "stop"),
    ] {
        runs(&world.place, &[script.into(), hands_in("right")]);
        let task = begun(&orchard, &world, 3);
        if reason == "stop" {
            let works = orchard.until(&task, "Implement", |phase| phase["status"] == "working");
            let run = json!({ "generation": 1 });
            let id = text(&phase(&works, "Implement")["id"]).to_owned();
            orchard.tap(&format!("/api/phases/{id}/stop"), &run);
        }
        let ended = orchard.until_status(&task, "Implement", "stopped");
        assert_eq!(phase(&ended, "Implement").get("tries"), None, "{reason}");
        stays_with(&orchard, &world, &task, 1);
        last = task;
    }
    let reasons = world
        .place
        .rows("SELECT coalesce(reason,'none') FROM runs ORDER BY rowid");
    assert_eq!(reasons, ["crashed", "none"]);
    // What the stand-in cannot do itself. Only the end without a result is about the work.
    for reason in [
        "limit",
        "refused",
        "not_allowed",
        "signed_out",
        "connection",
        "not_started",
        "not_reached",
        "closed",
        "lost",
    ] {
        let set = format!("UPDATE runs SET reason='{reason}', ending='failed'");
        world.place.sql(&set);
        let shown = orchard.task(&last);
        assert_eq!(phase(&shown, "Implement").get("tries"), None, "{reason}");
    }
    stays_with(&orchard, &world, &last, 1);
    // Closing Orchard is none either, also in the middle of a try. It goes on within the same one.
    runs(
        &world.place,
        &[
            hands_in("one"),
            "call get_brief {}\nhang\n".into(),
            hands_in("two"),
            hands_in("right"),
        ],
    );
    let task = begun(&orchard, &world, 3);
    let second = |phase: &Value| phase["run"]["generation"] == 2 && phase["status"] == "working";
    orchard.until(&task, "Implement", second);
    orchard.stop();
    let orchard = Orchard::start(&world.place);
    let closed = orchard.until_status(&task, "Implement", "stopped");
    let (is, says) = next(phase(&closed, "Implement"));
    assert!(is == "interrupted" && says.contains("Try 1 of 3"), "{says}");
    stays_with(&orchard, &world, &task, 2);
    orchard.resume(&task, "Implement");
    until_run(&orchard, &task, "Implement", 4);
    let done = orchard.until(&task, "Implement", |phase| {
        phase["run"]["generation"] == 4 && phase["status"] == "result"
    });
    let all = tries(phase(&done, "Implement"));
    let numbers: Vec<_> = all.iter().map(|one| one["n"].as_i64().unwrap()).collect();
    assert_eq!(numbers, [1, 2]);
    assert_eq!(all[0]["summary"], "Wrote two");
    orchard.stop();
}

/// Only what counts for the commit of the result, and only when everything has ended.
#[test]
fn only_the_newest_attempt_on_the_commit_of_the_result_counts() {
    let (world, orchard, held) = world_held_at("check started");
    runs(
        &world.place,
        &[hands_in("one"), hands_in("two"), hands_in("right")],
    );
    held.on();
    let task = begun(&orchard, &world, 1);
    let later = orchard.until(&task, "Implement", |phase| next(phase).0 == "later");
    held.until_there();
    assert_eq!(needs_you(&orchard, &task), Vec::<Value>::new());
    stays_with(&orchard, &world, &task, 1);
    held.go_on();
    until_run(&orchard, &task, "Implement", 2);
    let shown = until_owner(&orchard, &task);
    let second = phase(&shown, "Implement");
    assert_eq!(second["run"]["generation"], 2);
    let first = phase(&later, "Implement");
    // The old commit fails once more, and that is about nothing any more.
    let files = text(&first["result"]["commit"]);
    let again =
        format!("UPDATE checks SET state='running', attempt=attempt+1 WHERE files='{files}'");
    world.place.sql(&again);
    let fails = format!("UPDATE checks SET state='fail', output='late' WHERE files='{files}'");
    world.place.sql(&fails);
    stays_with(&orchard, &world, &task, 2);

    // The owner runs the check again, and by then it passes. So nothing failed any more.
    now_it_passes(&orchard);
    let id = text(&second["id"]);
    let rerun = json!({ "commit": second["save"]["commit"], "checks": seen_checks(second) });
    orchard.tap(&format!("/api/phases/{id}/checks"), &rerun);
    let passed = orchard.until(&task, "Implement", |phase| {
        phase["checks"][0]["state"] == "pass"
    });
    assert_eq!(next(phase(&passed, "Implement")), ("", ""));
    assert_eq!(needs_you(&orchard, &task)[0]["detail"], "Wrote two");
    orchard.stop();
}

/// The yes is over, and with it every try. The result stays.
#[test]
fn a_new_design_or_the_owner_ends_what_is_left() {
    let (world, orchard, held) = world_held_at("check started");
    runs(&world.place, &[hands_in("one"), hands_in("right")]);
    for way in ["design", "ask first"] {
        held.on();
        let id = begun(&orchard, &world, 3);
        let task = orchard.until(&id, "Implement", |phase| next(phase).0 == "later");
        held.until_there();
        if way == "design" {
            let new = json!({ "text": format!("{DESIGN}\nMore."), "after": 1 });
            orchard.tap(&format!("/api/tasks/{id}/design"), &new);
        } else {
            let number = &task["startsItself"]["number"];
            orchard.tap(
                &format!("/api/tasks/{id}/ask-first"),
                &json!({ "number": number }),
            );
        }
        held.go_on();
        let after = orchard.until_checked(&id, "Implement");
        stays_with(&orchard, &world, &id, 1);
        assert_eq!(after["startsItself"]["holds"], false, "{way}");
        assert_eq!(phase(&after, "Implement")["result"]["summary"], "Wrote one");
        let needs = needs_you(&orchard, &id);
        assert!(needs.iter().any(|one| one["kind"] == "result"), "{needs:?}");
    }
    // A run at work goes on when the owner takes the yes back, and nothing comes after it.
    runs(
        &world.place,
        &[
            hands_in("one"),
            "from-here\nwait 0.1\ncall take_messages {}\nagain nothing\nhang\n".into(),
        ],
    );
    let id = begun(&orchard, &world, 3);
    let works = orchard.until(&id, "Implement", |phase| {
        phase["run"]["generation"] == 2 && phase["status"] == "working"
    });
    let starts = &works["startsItself"];
    assert_eq!(
        starts["phaseIds"].as_array().unwrap().len(),
        2,
        "Verify and Review"
    );
    orchard.tap(
        &format!("/api/tasks/{id}/ask-first"),
        &json!({ "number": starts["number"] }),
    );
    assert_eq!(phase(&orchard.task(&id), "Implement")["status"], "working");
    orchard.stop();
}

/// A yes for one phase holds as long as a try is left, also when that phase works already.
#[test]
fn a_yes_with_tries_can_be_taken_back_after_its_last_start() {
    let (world, orchard) = world();
    runs(&world.place, &["call get_brief {}\nhang\n".into()]);
    for (tries, by) in [(1, "budget"), (1, "ask first"), (0, "")] {
        let task = new_task(&orchard, &world.project);
        let (path, body) = approve(&orchard, &task, &["Implement"], Some(tries));
        orchard.tap(&path, &body);
        let id = text(&task["id"]);
        let works = orchard.until(id, "Implement", |phase| phase["status"] == "working");
        if tries == 0 {
            assert_eq!(works.get("startsItself"), None);
            continue;
        }
        let starts = &works["startsItself"];
        assert!(text(&starts["says"]).contains("once at most"), "{starts}");
        if by == "ask first" {
            let number = json!({ "number": starts["number"] });
            orchard.tap(&format!("/api/tasks/{id}/ask-first"), &number);
            let after = orchard.task(id);
            assert_eq!(after["startsItself"]["holds"], false);
            assert_eq!(phase(&after, "Implement")["status"], "working");
            continue;
        }
        // What the account may spend ends it too, because a try would spend it.
        let budget = |now: &str, was: &str| {
            let set = json!({ "budget": now, "was": was, "later": true });
            orchard.tap("/api/accounts/stand-in/budget", &set);
        };
        budget("not_set", "no_limit");
        assert_eq!(orchard.task(id)["startsItself"]["holds"], false);
        budget("no_limit", "not_set");
    }
    orchard.stop();
}

/// The owner decides in the moment in which Orchard would send it back. The first one that is stored
/// counts.
#[test]
fn the_owner_and_orchard_cannot_both_act_on_one_result() {
    let (world, orchard, held) = world_held_at("try is due");
    runs(
        &world.place,
        &[hands_in("one"), "call get_brief {}\nhang\n".into()],
    );
    held.on();
    let task = begun(&orchard, &world, 3);
    held.until_there();
    let shown = orchard.task(&task);
    let (path, mut accept) = decide(&shown, "Implement", "accept");
    accept["despiteChecks"] = json!(true);
    accept["requestId"] = new_id().into();
    thread::scope(|scope| {
        let tap = scope.spawn(|| orchard.try_tap(&path, &accept).unwrap().0);
        thread::sleep(Duration::from_millis(200));
        held.go_on();
        let status = tap.join().unwrap();
        let tried = world.place.number("SELECT count(*) FROM went_on").unwrap();
        let expected = match status {
            200 => (0, "done"),
            409 => (1, "working"),
            other => panic!("{other}"),
        };
        let now = orchard.task(&task);
        assert_eq!((tried, text(&phase(&now, "Implement")["status"])), expected);
    });
    orchard.stop();
}

/// The yes was for one person. If somebody else is signed in when a try is due, it ends, and the page
/// says why.
#[test]
fn somebody_else_who_signed_in_ends_the_yes() {
    let (world, orchard, held) = world_held_at("check started");
    runs(&world.place, &[hands_in("one"), hands_in("right")]);
    held.on();
    let task = begun(&orchard, &world, 3);
    orchard.until(&task, "Implement", |phase| next(phase).0 == "later");
    held.until_there();
    // The stand-in knows one person only. So the yes was for another one.
    for whose in ["beforehand", "runs"] {
        (world.place).sql(&format!("UPDATE {whose} SET signed_in='somebody else'"));
    }
    held.go_on();
    let shown = orchard.until(&task, "Implement", |phase| {
        checks_ended(phase) && orchard.task(&task)["startsItself"]["holds"] == false
    });
    let says = text(&orchard.task(&task)["startsItself"]["says"]).to_owned();
    assert!(says.contains("the same person is signed in"), "{says}");
    assert_eq!(phase(&shown, "Implement")["result"]["summary"], "Wrote one");
    stays_with(&orchard, &world, &task, 1);
    assert_eq!(needs_you(&orchard, &task).last().unwrap()["kind"], "result");
    orchard.stop();
}

/// Data of the version before this one. A yes from then never said a number, so it has none.
#[test]
fn a_yes_from_before_has_no_tries() {
    let (world, orchard) = world();
    runs(&world.place, &[hands_in("one"), hands_in("right")]);
    let task = new_task(&orchard, &world.project);
    let (path, body) = approve(&orchard, &task, &ALL, None);
    orchard.tap(&path, &body);
    let id = text(&task["id"]);
    orchard.until_checked(id, "Implement");
    orchard.stop();
    for back in [
        "DROP TABLE went_on",
        "ALTER TABLE beforehand_phases DROP COLUMN review_rounds",
        "ALTER TABLE beforehand DROP COLUMN tries",
        "ALTER TABLE runs DROP COLUMN reason",
        "PRAGMA user_version = 54",
    ] {
        world.place.rows(back);
    }
    let orchard = Orchard::start(&world.place);
    let after = orchard.task(id);
    let starts = &after["startsItself"];
    assert_eq!(
        (&starts["holds"], &starts["tries"]),
        (&json!(true), &json!(0))
    );
    assert_eq!(phase(&after, "Implement").get("tries"), None);
    stays_with(&orchard, &world, id, 1);
    // Sending the same tap again changes nothing.
    let again = orchard.tap(&path, &body);
    assert_eq!(again["startsItself"]["number"], starts["number"]);
    let mut other = body.clone();
    other["startsItself"]["tries"] = json!(2);
    assert_eq!(orchard.refused(&path, &other).0, 400, "it is another yes");
    orchard.stop();
}

/// The owner goes on themselves while another person is signed in. Then what the first one allowed is over,
/// also when they are back before the check fails.
#[test]
fn a_run_for_somebody_else_ends_the_yes_for_good() {
    let (world, orchard) = world();
    runs(&world.place, &["crash 3\n".into(), hands_in("one")]);
    let id = begun(&orchard, &world, 3);
    orchard.until_status(&id, "Implement", "stopped");
    let mine = world
        .place
        .rows("SELECT signed_in FROM beforehand")
        .remove(0);
    (world.place).sql("UPDATE beforehand SET signed_in='somebody else'");
    orchard.resume(&id, "Implement");
    orchard.until(&id, "Implement", |phase| phase["run"]["generation"] == 2);
    let ended = || world.place.rows("SELECT ended FROM beforehand") == ["signed_in"];
    orchard.until(&id, "Implement", |_| ended());
    (world.place).sql(&format!("UPDATE beforehand SET signed_in='{mine}'"));
    let after = orchard.until_checked(&id, "Implement");
    assert_eq!(phase(&after, "Implement").get("tries"), None);
    stays_with(&orchard, &world, &id, 2);
    orchard.stop();
}

/// The owner took back what the account may spend while everything was accepted. Opening the work again
/// does not bring that yes back.
#[test]
fn a_yes_that_ended_while_its_phase_was_accepted_stays_ended() {
    let (world, orchard) = world();
    runs(
        &world.place,
        &[
            hands_in("right"),
            "call get_brief {}\ncall take_messages {}\nfinish\n".into(),
        ],
    );
    let task = new_task(&orchard, &world.project);
    let (path, body) = approve(&orchard, &task, &["Implement"], Some(3));
    orchard.tap(&path, &body);
    let id = text(&task["id"]);
    orchard.until_status(id, "Implement", "result");
    let done = orchard.accept(id, "Implement", false);
    for (now, was) in [("not_set", "no_limit"), ("no_limit", "not_set")] {
        let set = json!({ "budget": now, "was": was, "later": true });
        orchard.tap("/api/accounts/stand-in/budget", &set);
    }
    let reopened = opens_again(&orchard, &done);
    assert_ne!(reopened["startsItself"]["holds"], true);
    orchard.resume(id, "Implement");
    orchard.until(id, "Implement", |phase| {
        phase["run"]["generation"] == 2 && phase["run"]["ending"] == "failed"
    });
    stays_with(&orchard, &world, id, 2);
    orchard.stop();
}

/// Two tasks can have one commit and another command under the same name. Then this one waits for nobody
/// but the owner.
#[test]
fn a_check_that_another_command_took_the_place_of_is_for_the_owner() {
    let (world, orchard) = world();
    runs(&world.place, &[hands_in("right")]);
    let task = begun(&orchard, &world, 3);
    orchard.until_checked(&task, "Implement");
    (world.place).sql("UPDATE check_commands SET item='[\"Unit tests\",[\"true\"]]'");
    let shown = orchard.task(&task);
    let implement = phase(&shown, "Implement");
    assert_eq!(implement["checks"][0]["state"], "waiting");
    assert_eq!(implement.get("tries"), None);
    let needs = needs_you(&orchard, &task);
    assert_eq!(needs[0]["kind"], "result", "{needs:?}");
    stays_with(&orchard, &world, &task, 1);
    orchard.stop();
}

/// Verify ended without a result while the project was paused, so a try waited. Then the owner opened
/// Implement again. What Verify did is undone by that, and there is nothing to try again.
#[test]
fn what_the_owner_undid_starts_no_try() {
    let (world, orchard) = world();
    runs(&world.place, &[hands_in("right"), hands_in("right again")]);
    (world.place).script("verify", "call get_brief {}\nwait 2\nfinish\n");
    let id = begun(&orchard, &world, 3);
    orchard.until_checked(&id, "Implement");
    orchard.accept(&id, "Implement", false);
    // A worker can be working while the Host still checks the start. A pause then stops it.
    orchard.until(&id, "Verify", |phase| {
        phase["status"] == "working" && orchard.log_text(phase).contains("get_brief")
    });
    let pause = format!("/api/projects/{}/pause", world.project);
    let paused = orchard.tap(&pause, &json!({ "newest": 0 }));
    let ended = orchard.until(&id, "Verify", |phase| {
        phase["run"]["ending"] == "failed" && phase.get("handoffBlocked").is_none()
    });
    assert_eq!(next(phase(&ended, "Verify")).0, "again");

    opens_again(&orchard, &ended);
    let now = orchard.task(&id);
    let (path, mut body) = resume(&now, "Implement");
    body["pause"] = paused["paused"]["number"].clone();
    body["pace"] = now["pace"].clone();
    orchard.tap(&path, &body);
    orchard.until(&id, "Implement", |phase| {
        phase["run"]["generation"] == 2 && phase["status"] == "result"
    });
    let after = orchard.accept(&id, "Implement", false);
    assert_eq!(phase(&after, "Verify").get("tries"), None);
    stays_with(&orchard, &world, &id, 2);
    let after = orchard.task(&id);
    assert_eq!(phase(&after, "Verify")["run"]["generation"], 1);
    orchard.stop();
}

/// A task with two phases that change files, and 3 tries for both.
fn begun_bug(orchard: &Orchard, world: &World) -> String {
    let bug = "engineering/fix-a-bug";
    let task = json!({
        "title": "Quiet hours", "outcome": "At night nothing rings.", "workflow": bug,
        "fingerprint": orchard.fingerprint(bug), "design": DESIGN,
    });
    let task = orchard.tap(&format!("/api/projects/{}/tasks", world.project), &task);
    let (path, body) = approve(orchard, &task, &["Reproduce", "Fix"], Some(3));
    orchard.tap(&path, &body);
    text(&task["id"]).to_owned()
}

fn hands_in_run(orchard: &Orchard, id: &str, name: &str, run: i64) -> Value {
    until_run(orchard, id, name, run);
    orchard.until(id, name, |phase| {
        phase["run"]["generation"] == run && phase["status"] == "result" && checks_ended(phase)
    })
}

/// The owner stops this run of Fix, and nothing of it is left.
fn stops_run(orchard: &Orchard, id: &str, run: i64) -> Value {
    let works = orchard.until(id, "Fix", |phase| {
        phase["run"]["generation"] == run && phase["status"] == "working"
    });
    let path = format!("/api/phases/{}/stop", text(&phase(&works, "Fix")["id"]));
    orchard.tap(&path, &json!({ "generation": run }));
    orchard.until(id, "Fix", |phase| {
        let over = ["stopped", "continue"].contains(&text(&phase["status"]));
        over && phase.get("handoffBlocked").is_none()
    })
}

/// A try from before the owner opened earlier work again says nothing about the run after it. It only
/// counts as used.
#[test]
fn a_try_that_the_owner_undid_is_not_the_last_one() {
    let (world, orchard) = world();
    (world.place).script("reproduce", &hands_in("zero"));
    let ends = "call get_brief {}\ncall take_messages {}\nfinish\n";
    let steps = [
        hands_in("one"),
        hands_in("right"),
        ends.into(),
        hands_in("right"),
    ];
    runs_of(&world.place, "fix", &steps);
    let id = &begun_bug(&orchard, &world);
    let hands = |name: &str, run: i64| hands_in_run(&orchard, id, name, run);
    hands("Reproduce", 1);
    orchard.accept(id, "Reproduce", true);
    let tried = hands("Fix", 2);

    opens_again(&orchard, &tried);
    orchard.resume(id, "Reproduce");
    hands("Reproduce", 2);
    orchard.accept(id, "Reproduce", true);
    orchard.until_status(id, "Fix", "continue");
    orchard.resume(id, "Fix");
    let after = hands("Fix", 4);
    let tries = tries(phase(&after, "Fix"));
    let counted: Vec<_> = tries.iter().map(|one| &one["n"]).collect();
    assert_eq!(counted, [1, 2]);
    orchard.stop();
}

/// A try that was stopped ends with the work that the owner opened again. Whoever takes over hears nothing
/// of it, and what they hand in is not its result, also not after the work was opened once more.
#[test]
fn a_stopped_try_ends_when_the_owner_opens_earlier_work_again() {
    let (world, orchard) = world();
    (world.place).script("reproduce", &hands_in("zero"));
    let hangs = "call get_brief {}\nhang\n";
    let steps = [
        hands_in("one"),
        hangs.into(),
        hangs.into(),
        hands_in("two"),
        hands_in("right"),
    ];
    runs_of(&world.place, "fix", &steps);
    let id = &begun_bug(&orchard, &world);
    let hands = |name: &str, run: i64| hands_in_run(&orchard, id, name, run);
    let works_on = |run: i64| {
        let works = orchard.until(id, "Fix", |phase| {
            phase["run"]["generation"] == run && phase["status"] == "working"
        });
        let brief = call(&world.place, phase(&works, "Fix"), "get_brief", &json!({})).unwrap();
        (works, brief)
    };
    let anew = |task: &Value, run: i64| {
        opens_again(&orchard, task);
        orchard.resume(id, "Reproduce");
        hands("Reproduce", run);
        orchard.accept(id, "Reproduce", true);
        orchard.until_status(id, "Fix", "continue")
    };
    hands("Reproduce", 1);
    orchard.accept(id, "Reproduce", true);
    let (works, brief) = works_on(2);
    let stopped = stops_run(&orchard, id, 2);
    assert!(text(&brief["returned"]).contains("try 1 of 3"), "{brief}");
    assert_eq!(phase(&works, "Fix")["tries"]["now"], 2);
    assert_eq!(next(phase(&stopped, "Fix")).0, "interrupted");

    let waits = anew(&stopped, 2);
    let fix = phase(&waits, "Fix");
    assert_eq!(next(fix).0, "", "there is no try to continue");
    assert_eq!(tries(fix).len(), 1, "it stays to be read");
    assert_eq!(waits["startsItself"]["triesUsed"], 1);
    orchard.resume(id, "Fix");
    let (works, brief) = works_on(3);
    let returned = brief["returned"].as_str().unwrap_or("");
    let undone = returned.contains("try 1") || returned.contains("says one");
    assert!(!undone, "it was told to repair undone work: {returned}");
    let fix = phase(&works, "Fix");
    assert_eq!(fix["tries"].get("now"), None);
    let on = |shown: &Value| {
        let inbox = shown["items"].as_array().unwrap().iter();
        let mut mine = inbox.filter(|one| one["taskId"] == *id.as_str());
        text(&mine.next().unwrap()["detail"]).to_owned()
    };
    assert!(!on(&orchard.get("/api/inbox")).contains("Try 1"));
    let stopped = stops_run(&orchard, id, 3);
    assert_eq!(next(phase(&stopped, "Fix")).0, "");

    let nothing_of_later = |task: &Value| {
        let first = &tries(phase(task, "Fix"))[0];
        assert_eq!(first["n"], 1);
        assert_eq!((first.get("summary"), first.get("to")), (None, None));
    };
    // The next one fails the check, which is a no to the work as it is now.
    orchard.resume(id, "Fix");
    let after = hands("Fix", 5);
    nothing_of_later(&after);
    let all = tries(phase(&after, "Fix"));
    assert_eq!((all.len(), &all[1]["n"]), (2, &json!(2)));
    assert_eq!(all[1]["summary"], "Wrote right");
    assert!(text(&all[1]["failed"][0]["output"]).contains("says two"));

    // The end of the first one is where the owner opened the work first.
    let again = anew(&after, 3);
    nothing_of_later(&again);
    orchard.resume(id, "Fix");
    let after = hands("Fix", 6);
    nothing_of_later(&after);
    assert_eq!(tries(phase(&after, "Fix"))[1]["summary"], "Wrote right");
    orchard.stop();
}

/// Data of number 63 did not say where a try ended. The last time that its phase began anew is known, and a
/// try that was only interrupted goes on.
#[test]
fn a_try_of_number_63_ends_where_its_phase_began_anew() {
    let (world, orchard) = world();
    (world.place).script("reproduce", &hands_in("zero"));
    let hangs = "call get_brief {}\nhang\n";
    let steps = [hands_in("one"), hangs.into(), hands_in("two")];
    runs_of(&world.place, "fix", &steps);
    let ids = [(); 2].map(|()| {
        let id = begun_bug(&orchard, &world);
        hands_in_run(&orchard, &id, "Reproduce", 1);
        orchard.accept(&id, "Reproduce", true);
        stops_run(&orchard, &id, 2);
        id
    });
    let [undone, interrupted] = &ids;
    opens_again(&orchard, &orchard.task(undone));
    orchard.stop();
    for back in [
        "DROP TRIGGER workers_undone",
        "ALTER TABLE workers DROP COLUMN undone_after",
        "PRAGMA user_version = 63",
    ] {
        world.place.rows(back);
    }
    let orchard = Orchard::start(&world.place);
    let copies = world.place.data().join("private/before");
    assert!(copies.join("data-63").exists(), "what was there is kept");
    let now = |id: &str| phase(&orchard.task(id), "Fix")["tries"]["now"].as_i64();
    assert_eq!((now(undone), now(interrupted)), (None, Some(2)));

    // Going back also takes back that the owner opened the work again, and with it the end of the try.
    opens_again(&orchard, &orchard.task(interrupted));
    assert_eq!(now(interrupted), None);
    orchard.stop();
    let back = Command::new(own(env!("CARGO_BIN_EXE_orchard")))
        .args(["go-back", "63", "--data"])
        .arg(world.place.data())
        .output()
        .unwrap();
    let why = String::from_utf8_lossy(&back.stderr);
    assert!(back.status.success(), "{why}");
    let columns = "SELECT name FROM pragma_table_info('workers') WHERE name='undone_after'";
    assert_eq!(world.place.rows(columns), [""; 0], "it is the data of then");
    let orchard = Orchard::start(&world.place);
    let now = |id: &str| phase(&orchard.task(id), "Fix")["tries"]["now"].as_i64();
    assert_eq!((now(undone), now(interrupted)), (None, Some(2)));
    orchard.resume(interrupted, "Fix");
    let after = hands_in_run(&orchard, interrupted, "Fix", 3);
    assert_eq!(tries(phase(&after, "Fix"))[0]["summary"], "Wrote two");
    orchard.stop();
}

#[test]
fn a_result_is_ready_while_its_retry_waits_for_the_account() {
    let (world, orchard, check) = world_held_at("check started");
    runs(&world.place, &[hands_in("one")]);
    check.on();
    let task = begun(&orchard, &world, 1);
    orchard.until(&task, "Implement", |phase| next(phase).0 == "later");
    check.until_there();

    // Another run reaches the limit before the failed check sends this result back.
    world.place.script("implement", "limit 3600\n");
    let other = orchard.add_task(&world.project, "Bells");
    orchard.start_phase(&other, "Implement");
    orchard.until_status(&other, "Implement", "stopped");
    check.go_on();

    let shown = orchard.until(&task, "Implement", |phase| next(phase).0 == "again");
    assert_eq!(phase(&shown, "Implement")["status"], "result");
    let inbox = orchard.get("/api/inbox");
    let mut rows = inbox["items"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|item| item["taskId"] == task);
    let row = rows.next().unwrap();
    assert_eq!(rows.next(), None);
    assert_eq!(row["section"], "waiting", "{row}");
    assert_eq!(
        row["detail"],
        "A result is ready. Stand-in has reached its limit for now."
    );
    assert_eq!(ran(&orchard, &task), 1);
    orchard.stop();
}
