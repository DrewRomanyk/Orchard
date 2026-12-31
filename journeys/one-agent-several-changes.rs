// Guards data, rights: one agent builds the changes of a task after each other, each from what is merged
// Runs with: rights, start
// In Orchard: no, A local port and Node
//! One task with two changes, the second on top of the first, from the design to both merges. The real
//! program, git and the owner's repository. The agents follow scripts, and the owner merges by hand.

mod program;

use std::{
    thread::sleep,
    time::{Duration, Instant},
};

use program::*;
use serde_json::{Value, json};

const BUILDS: &str = "call get_brief {}\ncall take_messages {}\nappend notes.md One more line.\n\
call finish_phase {\"summary\": \"Added a line\", \"gaps\": [], \"handled\": \"$ids\"}\nfinish\n";
const READS: &str = "call take_messages {}\n\
call finish_phase {\"summary\": \"Read it\", \"gaps\": [], \"handled\": \"$ids\"}\nfinish\n";

fn until(what: &str, is: impl Fn() -> bool) {
    let began = Instant::now();
    while !is() {
        assert!(began.elapsed() < Duration::from_secs(60), "never: {what}");
        sleep(Duration::from_millis(50));
    }
}

fn states(task: &Value) -> Vec<&str> {
    let changes = task["changes"].as_array().unwrap().iter();
    changes.map(|change| text(&change["state"])).collect()
}

/// Its agents do every step of this change, and the owner accepts each. Gives the branch of the work.
/// One that `began` needs no tap for its first step.
fn builds(orchard: &Orchard, id: &str, change: usize, began: bool) -> String {
    for name in ["Implement", "Verify", "Review"] {
        if !(began && name == "Implement") {
            let (path, body) = start(&of(&orchard.task(id), change), name);
            orchard.tap(&path, &body);
        }
        until("it has a result", || {
            phase(&of(&orchard.task(id), change), name)["status"] == "result"
        });
        let task = orchard.task(id);
        let (path, mut body) = decide(&of(&task, change), name, "accept");
        body["despiteChecks"] = true.into();
        if name == "Review" {
            assert!(task["afterAcceptance"].is_null());
            assert!(task["changes"][change]["afterAcceptance"].is_object());
            assert!(task["changes"][1 - change]["afterAcceptance"].is_null());
            let mut stale = body.clone();
            stale["effects"] = json!([{
                "kind": "open", "target": "another change", "later": false, "then": [],
            }]);
            assert_eq!(orchard.refused(&path, &stale).0, 409);
        }
        orchard.tap(&path, &body);
    }
    until("its branch is there", || {
        let task = of(&orchard.task(id), change);
        phase(&task, "Implement")["delivery"]["state"] == "delivered"
    });
    let task = of(&orchard.task(id), change);
    text(&phase(&task, "Implement")["branch"]).to_owned()
}

#[test]
fn one_agent_builds_the_second_change_on_the_first_once_that_is_merged() {
    let place = Place::new();
    // The owner merges in their own folder, so nothing else may be under way there.
    place.git(&["reset", "--quiet", "--hard"]);
    place.git(&["checkout", "--quiet", "main"]);
    place.script("implement", BUILDS);
    place.script("verify", READS);
    place.script("review", CLEAR);
    let orchard = Orchard::start(&place);
    let project = orchard.add_project_with(&place, &json!([]));
    let id = orchard.draft_task(&project, "Quiet hours", SMALL_CHANGE, TWO_CHANGES);

    // The tap says what the page showed about the changes, and without that nothing is approved.
    let task = orchard.task(&id);
    assert!(task.get("changes").is_none(), "one until it is approved");
    let names = &task["namesChanges"]["changes"];
    assert_eq!(names[0]["says"], "Goes on with the work so far");
    assert_eq!(
        names[1]["says"],
        "New, after “Quiet hours in the data” is merged"
    );
    assert_eq!(names[1]["standsOn"], "Quiet hours in the data");
    let path = format!("/api/tasks/{id}/approve");
    let blind = approval(&task);
    assert_eq!(orchard.refused(&path, &blind).0, 409);
    let mut seen = blind;
    seen["changes"] = read_changes(&task);
    let task = orchard.tap(&path, &seen);
    assert_eq!(states(&task), ["yours", "waits"]);
    assert_eq!(task["phaseDetails"].as_array().unwrap().len(), 6);
    assert_eq!(task["changesMerged"], json!({ "merged": 0, "of": 2 }));
    for name in ["pullRequest", "rest", "leftOut"] {
        assert!(task.get(name).is_none(), "{name} is of one change");
    }

    let first = builds(&orchard, &id, 0, false);
    let task = orchard.task(&id);
    assert_eq!(
        (states(&task), &task["stage"]),
        (vec!["accepted", "waits"], &json!("open"))
    );
    let page = of(&task, 1);
    let says = text(&task["changes"][1]["says"]);
    assert_eq!(says, "Waits until “Quiet hours in the data” is merged.");
    let (path, body) = start(&page, "Implement");
    assert_eq!(orchard.refused(&path, &body).0, 422);
    assert_eq!(states(&orchard.task(&id)), ["accepted", "waits"]);

    // The owner lets the next one begin by itself, and says that the first one is merged. The branch does not
    // have it yet, so nothing begins there without a tap.
    orchard.allow_spending();
    let (path, body) = by_itself(&orchard, &page, STAND_IN, &["Implement"]);
    orchard.tap(&path, &body);
    let words = task["plan"]["words"].as_array().unwrap().iter();
    let newest = words.filter_map(|word| word["number"].as_i64()).max();
    let word = json!({
        "resultId": accepted(&of(&task, 0)), "newest": newest.unwrap_or(0), "point": "merged", "reached": true,
        "note": "",
    });
    orchard.tap(&format!("/api/tasks/{id}/points"), &word);
    let says = "Implement starts from main, and Orchard cannot see whether “Quiet hours in the data” is \
                in it.";
    until("it says why it does not begin", || {
        orchard.task(&id)["startsItself"]["stuck"]
            == format!("{says} Start it yourself if that is fine.")
    });
    let task = orchard.task(&id);
    assert_eq!(states(&task), ["merged", "yours"]);
    let next = phase(&of(&task, 1), "Implement").clone();
    assert_eq!(
        next["startsWithout"],
        json!({ "says": says, "asksFirst": true })
    );
    // The same agent goes on.
    let first_step = phase(&of(&task, 0), "Implement")["id"].clone();
    assert_eq!(next["sameAgent"]["phaseId"], first_step);

    // The Host dies, and the owner merges meanwhile.
    orchard.signal("-9");
    orchard.died();
    place.git(&["merge", "--quiet", "--no-ff", "-m", "The data", &first]);
    let orchard = Orchard::start(&place);
    until("it begins once the branch has the merge", || {
        phase(&of(&orchard.task(&id), 1), "Implement")["run"]["generation"] == 1
    });
    let task = orchard.task(&id);
    assert_eq!(
        (&task["stage"], &task["changesMerged"]["merged"]),
        (&json!("open"), &json!(1))
    );

    let main = place.git(&["rev-parse", "main"]);
    let second = builds(&orchard, &id, 1, true);
    assert_ne!(first, second);
    let task = orchard.task(&id);
    let built = phase(&of(&task, 1), "Implement").clone();
    assert_eq!(built["baseCommit"], *main);
    let log = orchard.log_text(&built);
    assert!(log.contains("Quiet hours on the page"), "{log}");
    assert_eq!(
        (states(&task), &task["stage"]),
        (vec!["merged", "accepted"], &json!("on_its_way"))
    );
    let notes = place.git(&["show", &format!("{second}:notes.md")]);
    assert_eq!(notes.matches("One more line.").count(), 2, "{notes}");

    place.git(&["merge", "--quiet", "--no-ff", "-m", "The page", &second]);
    until("all of it is merged", || {
        orchard.task(&id)["stage"] == "done"
    });
    let task = orchard.task(&id);
    assert_eq!(task["changesMerged"], json!({ "merged": 2, "of": 2 }));
}

#[test]
fn the_words_for_each_change_match_what_a_tap_does() {
    let place = Place::new();
    place.script("implement", BUILDS);
    let orchard = Orchard::start(&place);
    let project = orchard.add_project_with(&place, &json!([]));
    let independent = TWO_CHANGES.replace("stands on: data", "stands on: nothing");
    let single = TWO_CHANGES
        .split_once("\n\n```change\nname: page")
        .unwrap()
        .0;
    for (name, design, expected) in [
        ("One", single, None),
        ("Independent", &independent, Some("Implement can start.")),
        (
            "Stack",
            TWO_CHANGES,
            Some("Waits until “Quiet hours in the data” is merged."),
        ),
        (
            "Removed",
            &independent,
            Some("Not in the design any more. Nobody works on it."),
        ),
        ("Returned", &independent, Some("Implement is not finished.")),
    ] {
        let id = orchard.draft_task(&project, name, SMALL_CHANGE, design);
        let path = format!("/api/tasks/{id}/approve");
        let before = orchard.task(&id);
        let mut seen = approval(&before);
        if expected.is_some() {
            assert_eq!(
                before["namesChanges"]["ifStarts"],
                "What you let start by itself counts for the new change too."
            );
        }
        if name == "Stack" {
            assert_eq!(
                before["namesChanges"]["changes"][1]["says"],
                "New, after “Quiet hours in the data” is merged"
            );
        }
        seen["changes"] = read_changes(&before);
        seen["requestId"] = new_id().into();
        let task = orchard.tap(&path, &seen);
        let again = orchard.tap(&path, &seen);
        assert_eq!(task["changes"], again["changes"]);
        seen["requestId"] = new_id().into();
        assert_eq!(orchard.refused(&path, &seen).0, 409);
        let Some(expected) = expected else {
            assert!(task.get("changes").is_none());
            assert_eq!(phase(&task, "Implement")["status"], "ready");
            continue;
        };
        let (begin, body) = start(&of(&task, 1), "Implement");
        match name {
            "Removed" => {
                let revision =
                    json!({ "text": single, "after": task["design"]["latest"]["number"] });
                let shown = orchard.tap(&format!("/api/tasks/{id}/design"), &revision);
                let mut yes = approval(&shown);
                yes["changes"] = read_changes(&shown);
                orchard.tap(&path, &yes);
                orchard.refused(&begin, &body);
            }
            "Returned" => {
                orchard.tap(&begin, &body);
                until("the second has a result", || {
                    phase(&of(&orchard.task(&id), 1), "Implement")["status"] == "result"
                });
                let result = of(&orchard.task(&id), 1);
                let (where_to, mut back) = decide(&result, "Implement", "send_back");
                back["note"] = "Try again".into();
                orchard.tap(&where_to, &back);
                let now = orchard.task(&id);
                assert_eq!(phase(&of(&now, 1), "Implement")["status"], "continue");
                assert_eq!(phase(&of(&now, 0), "Implement")["status"], "ready");
            }
            "Stack" => assert_eq!(orchard.refused(&begin, &body).0, 422),
            _ => {
                assert_eq!(task["changes"][1]["says"], expected);
                orchard.tap(&begin, &body);
                until("the independent change ran", || {
                    phase(&of(&orchard.task(&id), 1), "Implement")["status"] == "result"
                });
                continue;
            }
        }
        let now = orchard.task(&id);
        assert_eq!(now["changes"][1]["says"], expected, "{name}");
        assert_eq!(now["changes"][1]["stage"], "open", "{name}");
    }
}

#[test]
fn only_one_of_three_changes_is_next() {
    let place = Place::new();
    place.script("implement", "hang\n");
    let orchard = Orchard::start(&place);
    let project = orchard.add_project_with(&place, &json!([]));
    let mut design = TWO_CHANGES.replace("stands on: data", "stands on: nothing");
    design.push_str("\n\n```change\nname: tests\ntitle: The tests\nstands on: nothing\n```\n");
    let id = orchard.draft_task(&project, "Three", SMALL_CHANGE, &design);
    let before = orchard.task(&id);
    let mut seen = approval(&before);
    seen["changes"] = read_changes(&before);
    let task = orchard.tap(&format!("/api/tasks/{id}/approve"), &seen);
    let (begin, body) = start(&of(&task, 0), "Implement");
    orchard.tap(&begin, &body);
    until("the first is at work", || {
        states(&orchard.task(&id))[0] == "working"
    });
    let task = orchard.task(&id);
    assert_eq!(task["changes"][1]["says"], "Next, once the agent is free.");
    assert_eq!(task["changes"][2]["says"], "Waits for the agent.");
    orchard.stop();
}
