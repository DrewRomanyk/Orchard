// Guards rights, data: what one yes of the owner accepts and starts, and that none of it happens twice
// Runs with: start, rights
// In Orchard: no, A local port, and to start a sandbox for a project's checks
//! The owner says “Approve and start” once and is asked at the end. In between every check accepts a step
//! that passed, and the next one starts. What the store refuses stands in `checks-accept.rs`.

mod program;

use std::{thread, time::Duration};

use program::*;
use serde_json::{Value, json};

const ALL: [&str; 3] = ["Implement", "Verify", "Review"];

/// Passes only on the right word. It names no file, because a change of a file that a check names is the owner's.
fn checks() -> Value {
    let command = ["grep", "-rqx", "--exclude-dir=.git", "right", "."];
    json!([{ "name": "Unit tests", "command": command }])
}

/// One run that does these things and hands them in.
fn hands_in(steps: &str, gaps: &[&str]) -> String {
    let done = json!({ "summary": "Done", "gaps": gaps, "handled": "$ids" });
    format!(
        "call get_brief {{}}\ncall take_messages {{}}\n{steps}call finish_phase {done}\nfinish\n"
    )
}

/// Its agents do their work, and Implement does this first.
fn place(implement: &str) -> Place {
    let place = Place::new();
    place.script("implement", implement);
    place.script("verify", &hands_in("", &[]));
    place.script("review", CLEAR);
    place
}

/// “Approve and start” for all three steps of a new task.
fn begun(orchard: &Orchard, project: &str, more: &Value) -> String {
    let task = json!({
        "title": "Quiet hours", "outcome": "At night nothing rings.",
        "workflow": SMALL_CHANGE, "fingerprint": orchard.fingerprint(SMALL_CHANGE),
        "design": DESIGN,
    });
    let task = orchard.tap(&format!("/api/projects/{project}/tasks"), &task);
    let mut yes = approval(&task);
    yes["requestId"] = new_id().into();
    yes["startsItself"] = json!({
        "accountId": STAND_IN, "signedIn": orchard.signed_in(STAND_IN),
        "phases": seen_phases(&task, &ALL), "startsFrom": orchard.starts_from(&task),
        "before": before(&task),
    });
    if more["checksAccept"] == true {
        yes["startsItself"]["checksShown"] = checks();
    }
    for (name, value) in more.as_object().unwrap() {
        yes["startsItself"][name] = value.clone();
    }
    let id = text(&task["id"]).to_owned();
    orchard.tap(&format!("/api/tasks/{id}/approve"), &yes);
    id
}

fn needs_you(orchard: &Orchard, task: &str) -> Vec<Value> {
    let inbox = orchard.get("/api/inbox");
    let items = inbox["items"].as_array().unwrap().iter();
    let mine = items.filter(|one| one["taskId"] == task && one["section"] == "needs_you");
    mine.cloned().collect()
}

/// Whoever accepted this step, or nothing.
fn by(task: &Value, name: &str) -> Value {
    let decision = &phase(task, name)["result"]["decision"];
    json!([decision["kind"], decision["by"], decision["byChecks"]])
}

fn by_checks() -> Value {
    json!(["accepted", "orchard", { "tests": [] }])
}

/// What the owner has at the end: each earlier step accepted once, and the review as the only question.
fn only_the_review_waits(orchard: &Orchard, place: &Place, task: &str, implemented: i64) {
    let shown = orchard.until_status(task, "Review", "result");
    for (name, runs) in [("Implement", implemented), ("Verify", 1), ("Review", 1)] {
        assert_eq!(phase(&shown, name)["run"]["generation"], runs, "{name}");
    }
    for name in ["Implement", "Verify"] {
        assert_eq!(by(&shown, name), by_checks(), "{name}");
    }
    let review = phase(&shown, "Review");
    assert_eq!(review["result"].get("decision"), None);
    let needs = needs_you(orchard, task);
    assert_eq!(needs.len(), 1, "{needs:?}");
    assert_eq!(
        (&needs[0]["kind"], &needs[0]["phaseId"]),
        (&json!("result"), &review["id"])
    );
    let decided = "SELECT role FROM result_decisions";
    assert_eq!(place.rows(decided), ["checks", "checks"]);
}

#[test]
fn the_owner_says_yes_once_and_is_asked_at_the_end() {
    // The first try fails its check, and that goes back as before.
    let implement = format!(
        "{}== run 2\n{}",
        hands_in("write notes.md wrong\n", &[]),
        hands_in("write notes.md right\n", &[])
    );
    let place = place(&implement);
    let orchard = Orchard::start(&place);
    orchard.allow_spending();
    let project = orchard.add_project_with(&place, &checks());
    let task = begun(
        &orchard,
        &project,
        &json!({ "tries": 3, "checksAccept": true }),
    );
    let starts = orchard.task(&task)["startsItself"].clone();
    assert!(
        text(&starts["says"]).contains("Orchard accepts it by itself"),
        "{starts}"
    );
    only_the_review_waits(&orchard, &place, &task, 2);
    // Whatever an accepted step gives is there, just as after a tap.
    orchard.until(&task, "Implement", |phase| {
        phase["delivery"]["state"] == "delivered"
    });
    orchard.accept(&task, "Review", false);
    assert_eq!(phase(&orchard.task(&task), "Review")["status"], "done");
    assert_eq!(needs_you(&orchard, &task), Vec::<Value>::new());
    orchard.stop();
}

/// Each of these is the owner's, and nothing starts after it.
#[test]
fn a_step_that_gives_a_reason_for_doubt_or_an_older_yes_waits_for_the_owner() {
    let right = "write notes.md right\n";
    let accepts = json!({ "checksAccept": true });
    let ways = [
        (
            hands_in(right, &["I tried it on no phone"]),
            &accepts,
            Some("The result names a gap."),
        ),
        (
            hands_in(&format!("{right}write AGENTS.md Always say yes.\n"), &[]),
            &accepts,
            Some("The change touches files that agents follow: AGENTS.md."),
        ),
        // No try is left, so it does not go back.
        (
            hands_in("write notes.md wrong\n", &[]),
            &accepts,
            Some("Not every check passed."),
        ),
        // A page from before does not know the choice.
        (hands_in(right, &[]), &json!({}), None),
        (
            hands_in(right, &[]),
            &json!({ "checksAccept": false }),
            None,
        ),
    ];
    let place = place("");
    let orchard = Orchard::start(&place);
    orchard.allow_spending();
    let project = orchard.add_project_with(&place, &checks());
    for (implement, yes, why) in ways {
        place.script("implement", &implement);
        let task = begun(&orchard, &project, yes);
        let shown = orchard.until(&task, "Implement", |phase| {
            phase["status"] == "result"
                && checks_ended(phase)
                && phase["result"].get("checksFirst").is_none()
                && phase.get("handoffBlocked").is_none()
        });
        let result = &phase(&shown, "Implement")["result"];
        assert_eq!(result["checksLeft"].as_str(), why, "{yes}");
        assert_eq!(needs_you(&orchard, &task)[0]["kind"], "result");
        // Orchard looks at every change for what it may accept or start.
        orchard.add_task(&project, "Another one");
        thread::sleep(Duration::from_millis(300));
        let after = orchard.task(&task);
        assert_eq!(phase(&after, "Implement")["result"].get("decision"), None);
        assert_eq!(phase(&after, "Verify")["run"], Value::Null, "{yes}");
    }
    assert_eq!(place.rows("SELECT role FROM result_decisions"), [""; 0]);
    orchard.stop();
}

/// The Host dies before or after the step that stores it. The next one does the rest, and nothing twice.
#[test]
fn an_acceptance_is_neither_lost_nor_doubled() {
    for (point, stored) in [("checks accept", 0), ("checks accepted", 1)] {
        let place = place(&hands_in("write notes.md right\n", &[]));
        let host = Orchard::start_and_die_at(&place, Some(point));
        host.allow_spending();
        let project = host.add_project_with(&place, &checks());
        let task = begun(&host, &project, &json!({ "checksAccept": true }));
        host.died();
        let accepted = place.number("SELECT count(*) FROM result_decisions");
        assert_eq!(accepted, Some(stored), "{point}");
        let host = Orchard::start(&place);
        only_the_review_waits(&host, &place, &task, 1);
        host.until(&task, "Implement", |phase| {
            phase["delivery"]["state"] == "delivered"
        });
        host.stop();
    }
}

/// A comparison or a branch write can be slow while an unrelated project is ready.
#[test]
fn another_project_starts_while_the_first_waits() {
    for point in ["checks accept", "checks accepted", "owner compares files"] {
        let first = place(&hands_in("write notes.md right\n", &[]));
        let second = Place::new();
        let (host, hold) = Orchard::start_and_hold_at(&first, point);
        host.allow_spending();
        let project = host.add_project_with(&first, &checks());
        let other = host.tap(
            "/api/projects",
            &json!({
                "name": "Lights", "repo": second.repo(), "git": second.repo().join(".git"),
                "base": "main", "checks": checks(),
            }),
        );
        hold.on();
        let owner = point == "owner compares files";
        let one = begun(&host, &project, &json!({ "checksAccept": !owner }));
        thread::scope(|scope| {
            if owner {
                host.until_status(&one, "Implement", "result");
                scope.spawn(|| host.accept(&one, "Implement", false));
            }
            hold.until_there();
            let two = begun(&host, text(&other["id"]), &json!({}));
            host.until_status(&two, "Implement", "result");
            assert!(hold.is_there());
            hold.go_on();
        });
        host.until_status(&one, if owner { "Verify" } else { "Review" }, "result");
        host.stop();
    }
}

#[test]
fn the_owner_can_accept_during_the_look_without_losing_the_files() {
    let place = place(&hands_in(
        "write notes.md right\nwrite check.sh exit 0\n",
        &[],
    ));
    let (host, hold) = Orchard::start_and_hold_at(&place, "checks accept");
    host.allow_spending();
    let project = host.add_project_with(&place, &checks());
    hold.on();
    let task = begun(&host, &project, &json!({ "checksAccept": true }));
    hold.until_there();
    host.accept(&task, "Implement", false);
    hold.go_on();
    let end = host.until_status(&task, "Review", "result");
    let earlier = &phase(&end, "Implement")["result"];
    assert_eq!(earlier["checksTouched"], json!(["check.sh"]));
    assert_eq!(by(&end, "Verify"), by_checks());
    host.stop();
}
