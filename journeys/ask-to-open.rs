//! An agent asks for a pull request, and the owner sends it, changes it or says no. If they gave the right
//! for it, Orchard opens it once, and everything that they did not say yes to waits for them. A folder
//! stands in for GitHub.

#[allow(dead_code)] // Each journey uses its own part of it.
mod opening;
mod program;
#[allow(dead_code)] // Each journey uses its own part of it.
mod sending;

use std::fs;

use opening::*;
use program::*;
use sending::*;
use serde_json::{Value, json};

const TITLE: &str = "Ring at eight";
const TEXT: &str = "Please read this, @kim. It fixes #12.";

fn wish(title: &str) -> Value {
    json!({"why": "The team reads it there.", "input": [{"name": "title", "value": title},
        {"name": "text", "value": TEXT}, {"name": "draft", "value": "false"}]})
}

/// The worker changes a file with these steps, asks for a pull request twice and hands in.
fn works(desk: &Desk, steps: &str, wish: Option<&Value>) {
    let asks = wish.map(|wish| format!("call create_artifact {wish}\n").repeat(2));
    let script = format!(
        "call take_messages {{}}\nappend notes.txt x\n{steps}{}call finish_phase {{\"summary\": \
         \"Secret words of the worker\", \"gaps\": [\"A gap\"], \"handled\": \"$ids\"}}\nfinish\n",
        asks.unwrap_or_default()
    );
    desk.place.script("implement", &script);
}

/// A project whose only check runs this.
fn project(orchard: &Orchard, desk: &Desk, check: &[&str]) -> String {
    let checks = match check {
        [] => json!([]),
        check => json!([{ "name": "Rings", "command": check }]),
    };
    let project = orchard.add_project_with(&desk.place, &checks);
    let at = json!({ "host": "github.com", "repository": "tide/timer", "branch": "main" });
    let path = format!("/api/projects/{project}/upstream");
    orchard.tap(&path, &json!({ "upstream": at }));
    project
}

const PASSES: &[&str] = &["test", "-f", "notes.txt"];

fn begun(points: Option<&str>) -> (Desk, Orchard, String) {
    let desk = Desk::new();
    follows_its_branch(&desk.there, &desk.github);
    works(&desk, "", Some(&wish(TITLE)));
    let orchard = Orchard::start_and_die_at(&desk.place, points);
    agree(&orchard);
    let project = project(&orchard, &desk, PASSES);
    (desk, orchard, project)
}

fn may_create(project: &str) -> String {
    format!("/api/projects/{project}/may-create")
}

/// The tap that gives this right, as it is on screen.
fn right(orchard: &Orchard, project: &str, (who, draft, words): (&str, bool, bool)) -> Value {
    let now = orchard.get(&may_create(project));
    let mut choices = now["choices"].as_array().unwrap().iter();
    let is = |one: &&Value| {
        (&one["who"], &one["draft"], &one["words"]) == (&json!(who), &json!(draft), &json!(words))
    };
    let one = choices.find(is).unwrap_or_else(|| panic!("{now:#}"));
    let mut tap = with_id(one);
    tap["number"] = now["number"].clone();
    tap
}

fn allow(orchard: &Orchard, project: &str, choice: (&str, bool, bool)) -> Value {
    orchard.tap(&may_create(project), &right(orchard, project, choice))
}

fn accept_all(orchard: &Orchard, task: &str) {
    for phase in orchard.task(task)["phases"].as_array().unwrap() {
        let name = text(&phase["name"]);
        orchard.start_phase(task, name);
        orchard.until_status(task, name, "result");
        orchard.accept(task, name, true);
    }
}

/// What waits for the owner about pull requests that somebody asked for.
fn asks(orchard: &Orchard) -> Vec<Value> {
    let inbox = orchard.get("/api/inbox");
    let items = inbox["items"].as_array().unwrap().iter();
    let items = items.filter(|one| one["kind"] == "wish" && one["section"] == "needs_you");
    items.cloned().collect()
}

fn nothing_left(desk: &Desk) {
    assert_eq!(desk.branches(), 0);
    assert_eq!(desk.asked("create"), [Value::Null; 0]);
    assert_eq!(desk.by_gh(), 0);
}

/// It was asked about for sure, because the page of the task says why it waits.
fn waits(orchard: &Orchard, task: &str, why: &str) {
    until(why, || !orchard.task(task)["wish"]["problem"].is_null());
    let wish = orchard.task(task)["wish"].clone();
    assert!(text(&wish["problem"]).contains(why), "{why}: {wish}");
    assert_eq!(wish["state"], "asks", "{wish}");
    let all = asks(orchard);
    assert_eq!(all.len(), 1, "{all:?}");
    assert_eq!(all[0]["detail"], wish["problem"]);
}

fn message(desk: &Desk, commit: &Value) -> String {
    git(&desk.there, &["log", "-1", "--format=%B", text(commit)])
}

#[test]
fn what_a_worker_asks_for_is_in_the_form_of_the_owner_and_leaves_with_their_tap() {
    let (desk, orchard, project) = begun(None);
    let task = orchard.add_task(&project, "Alarms");
    orchard.start_phase(&task, "Implement");
    orchard.until_status(&task, "Implement", "result");
    let waiting = orchard.task(&task)["wish"].clone();
    assert_eq!(
        (&waiting["state"], &waiting["by"], &waiting["why"]),
        (
            &json!("waits"),
            &json!("agent"),
            &json!("The team reads it there.")
        )
    );
    assert_eq!(asks(&orchard), [Value::Null; 0]);
    let kept = desk.place.number("SELECT count(*) FROM create_wishes");
    assert_eq!(kept, Some(1), "asked twice is asked once");
    orchard.accept(&task, "Implement", true);
    orchard.accept_all(&task);

    let wish = orchard.task(&task)["wish"].clone();
    assert_eq!(wish["state"], "asks", "{wish}");
    assert_eq!(wish["id"], waiting["id"]);
    let all = asks(&orchard);
    assert_eq!((all.len(), &all[0]["why"]), (1, &wish["why"]), "{all:?}");
    nothing_left(&desk);

    let path = pull_request(&task);
    let would = orchard.get(&path);
    assert_eq!(would["title"], TITLE);
    let says = text(&would["text"]);
    assert!(says.starts_with("Please read this, "), "{says}");
    assert!(
        !says.contains("@kim") && !says.contains("fixes #12"),
        "{says}"
    );
    assert!(says.contains("Made with Orchard by"), "{says}");
    assert_eq!(would["textDoes"], Value::Null);
    let shown = &would["wish"];
    assert_eq!(shown["gave"], json!(["draft", "text", "title"]), "{shown}");
    assert_eq!(
        (&shown["ownTitle"], &shown["id"]),
        (&json!("Alarms"), &wish["id"])
    );
    assert!(text(&shown["ownText"]).contains("Secret words of the worker"));

    // Whoever did not see it says yes to something else.
    let mut send = with_id(&send_all(&would));
    assert_eq!(orchard.refused(&path, &send).0, 409);
    send["wish"] = shown["id"].clone();
    send["requestId"] = new_id().into();
    send["title"] = "Alarms at eight".into();
    orchard.tap(&path, &send);
    let sent = desk.is_there_once(&orchard, &task);
    assert_eq!(sent["title"], "Alarms at eight");
    assert_eq!(sent["allowedBy"], Value::Null);
    assert!(message(&desk, &sent["commit"]).starts_with("Alarms at eight\n"));
    // The same tap again, after an answer that got lost.
    orchard.tap(&path, &send);
    assert_eq!(desk.asked("create").len(), 1);
    assert_eq!(orchard.task(&task)["wish"], Value::Null);
    assert_eq!(asks(&orchard), [Value::Null; 0]);
}

/// The words of an agent get into the pull request only if the owner said yes to that, and never into
/// the commit, whose words count.
#[test]
fn with_the_right_it_opens_once_and_the_commit_has_no_word_of_an_agent() {
    for words in [true, false] {
        let (desk, orchard, project) = begun(None);
        merges_by_itself(&orchard, &project);
        let now = allow(&orchard, &project, ("worker", true, words));
        let says = text(&now["now"]["says"]);
        for part in [
            "If the worker of a task asks for it",
            "github.com/tide/timer for main",
            "Kim <kim@example.com>",
            "“Merge” can happen by itself",
        ] {
            assert!(says.contains(part), "{part}: {says}");
        }
        assert_eq!(now["now"]["rests"], Value::Null, "{now:#}");
        let task = orchard.add_task(&project, "Alarms");
        accept_all(&orchard, &task);
        let sent = desk.is_there_once(&orchard, &task);
        assert_eq!(sent["allowedBy"], says);
        assert_eq!(sent["draft"], true, "the owner said that");
        let asked = desk.asked("create");
        assert_eq!(asked.len(), 1);
        let input = &asked[0]["input"];
        assert_eq!(input["title"], if words { TITLE } else { "Alarms" });
        assert_eq!(sent["title"], input["title"]);
        let body = text(&input["text"]);
        assert_eq!(body.starts_with("Please read this"), words, "{body}");
        assert!(body.contains("Made with Orchard by"), "{body}");
        assert_eq!(body.contains("- Rings: passed"), !words, "{body}");
        for word in ["Secret words", "A gap", "@kim", "fixes #12"] {
            assert!(!body.contains(word), "{word}: {body}");
        }
        let message = message(&desk, &sent["commit"]);
        assert!(message.starts_with("Alarms\n"), "{message}");
        for word in ["Ring", "read this", "Secret", "gap"] {
            assert!(!message.contains(word), "{word}: {message}");
        }
        // The other choice of the owner counts for it at once, as the sentence said.
        until("the rule acts", || desk.merges() == 1);
        assert_eq!(asks(&orchard), [Value::Null; 0]);

        // A second result goes nowhere without their tap, whoever asks.
        better(&orchard, &task, "Quieter.");
        let wish = orchard.task(&task)["wish"].clone();
        assert_eq!(wish["state"], "asks", "{wish}");
        assert_eq!(wish["allowed"], Value::Null, "{wish}");
        assert_eq!(asks(&orchard).len(), 1);
        assert_eq!(orchard.task(&task)["pullRequest"]["number"], 7);
        assert_eq!(desk.head(text(&sent["branch"])), sent["commit"]);
        assert_eq!(desk.asked("create").len(), 1);
        let would = orchard.get(&pull_request(&task));
        assert_eq!(would["sends"]["onto"], 7);
        assert_eq!(would["wish"]["gave"], json!(["title"]), "{would:#}");
    }
}

#[test]
fn nothing_leaves_before_the_owner_accepted_or_after_they_sent_it_back() {
    let (desk, orchard, project) = begun(None);
    allow(&orchard, &project, ("worker", true, true));
    let task = orchard.add_task(&project, "Alarms");
    orchard.start_phase(&task, "Implement");
    orchard.until_status(&task, "Implement", "result");
    let first = orchard.task(&task)["wish"].clone();
    assert_eq!(
        (&first["state"], &first["allowed"]),
        (&json!("waits"), &json!(true))
    );
    // The next run asks for nothing.
    works(&desk, "", None);
    let task_now = orchard.until(&task, "Implement", |phase| {
        phase["checks"]
            .as_array()
            .is_some_and(|all| all.iter().all(|one| one["state"] == "pass"))
    });
    let (path, mut back) = decide(&task_now, "Implement", "send_back");
    back["note"] = "Quieter.".into();
    orchard.tap(&path, &back);
    let old = orchard.task(&task)["wish"].clone();
    assert_eq!((&old["state"], &old["id"]), (&json!("old"), &first["id"]));
    assert!(text(&old["problem"]).contains("sent back"), "{old}");
    orchard.resume(&task, "Implement");
    orchard.until_status(&task, "Implement", "result");
    orchard.accept(&task, "Implement", true);
    orchard.accept_all(&task);
    let old = orchard.task(&task)["wish"].clone();
    assert_eq!(old["state"], "old", "{old}");
    assert_eq!(asks(&orchard), [Value::Null; 0]);
    let would = orchard.get(&pull_request(&task));
    assert_eq!(
        (&would["wish"], &would["title"]),
        (&Value::Null, &json!("Alarms"))
    );
    let mut send = send_all(&would);
    send["wish"] = first["id"].clone();
    assert_eq!(orchard.refused(&pull_request(&task), &send).0, 409);
    nothing_left(&desk);
}

type Change = fn(&Desk, &Orchard, &str);

/// What the owner did not say yes to waits for them with the reason, and nothing of it is outside.
fn waits_after(check: &[&str], steps: &str, title: &str, change: Change, why: &str) {
    let desk = Desk::new();
    let asks = wish(title);
    works(&desk, steps, Some(&asks));
    let orchard = Orchard::start(&desk.place);
    agree(&orchard);
    let project = project(&orchard, &desk, check);
    allow(&orchard, &project, ("by_itself", false, true));
    change(&desk, &orchard, &project);
    let task = orchard.add_task(&project, "Alarms");
    accept_all(&orchard, &task);
    waits(&orchard, &task, why);
    nothing_left(&desk);
    // Their own tap still sends it.
    let would = orchard.get(&pull_request(&task));
    assert_eq!(
        would["wish"]["problem"],
        orchard.task(&task)["wish"]["problem"]
    );
}

fn no_change(_: &Desk, _: &Orchard, _: &str) {}

#[test]
fn work_that_the_owner_has_to_look_at_waits_for_them() {
    let ci = "run mkdir -p .github/workflows\nappend .github/workflows/ci.yml on: push\n";
    waits_after(&[], "", TITLE, no_change, "No check ran");
    waits_after(&["false"], "", TITLE, no_change, "Not every check");
    waits_after(PASSES, ci, TITLE, no_change, ".github/workflows/ci.yml");
}

#[test]
fn another_place_or_author_than_the_owner_said_yes_to_waits_for_them() {
    waits_after(
        PASSES,
        "",
        TITLE,
        |desk, _, _| desk.set("public", true),
        "More people can read",
    );
    waits_after(
        PASSES,
        "",
        TITLE,
        |desk, _, _| drop(desk.place.git(&["config", "user.name", "Lee"])),
        "Its author would be Lee",
    );
    waits_after(
        PASSES,
        "",
        TITLE,
        |desk, orchard, project| {
            git(&desk.there, &["branch", "next", "main"]);
            let was = json!({ "host": "github.com", "repository": "tide/timer", "branch": "main" });
            let mut next = was.clone();
            next["branch"] = "next".into();
            let path = format!("/api/projects/{project}/upstream");
            orchard.tap(&path, &json!({ "upstream": next, "was": was }));
        },
        "You allowed this for main",
    );
}

#[test]
fn what_happens_afterwards_or_how_it_is_opened_is_part_of_the_yes() {
    waits_after(
        PASSES,
        "",
        TITLE,
        |_, orchard, project| merges_by_itself(orchard, project),
        "“Merge” can happen by itself there too",
    );
    waits_after(
        PASSES,
        "",
        TITLE,
        |_, orchard, _| differs(orchard, json!({"create": {"title": "Open it"}}), json!({})),
        "has changed since you allowed this",
    );
}

/// The Lead accepted it, so nobody but the owner can say that it leaves.
#[test]
fn a_result_that_only_the_lead_accepted_waits_for_the_owner() {
    let (desk, orchard, project) = begun(None);
    allow(&orchard, &project, ("by_itself", true, false));
    let pausing = orchard.get(&format!("/api/projects/{project}/pause"));
    let pause = json!({ "newest": pausing["newest"] });
    let task = orchard.add_task(&project, "Alarms");
    for phase in orchard.task(&task)["phases"].as_array().unwrap() {
        orchard.start_phase(&task, text(&phase["name"]));
        orchard.until_status(&task, text(&phase["name"]), "result");
        if phase
            == orchard.task(&task)["phases"]
                .as_array()
                .unwrap()
                .last()
                .unwrap()
        {
            break;
        }
        orchard.accept(&task, text(&phase["name"]), true);
    }
    // While the project is paused the right rests.
    orchard.tap(&format!("/api/projects/{project}/pause"), &pause);
    orchard.accept_all(&task);
    let now = orchard.get(&may_create(&project));
    assert_eq!(now["now"]["rests"], "This project is paused.");
    nothing_left(&desk);
    orchard.stop();
    desk.place.sql("UPDATE result_decisions SET role='lead', permission='setting', setting=1, generation=1, reason='Fine.'");
    let orchard = Orchard::start(&desk.place);
    nothing_left(&desk);
    let pausing = orchard.get(&format!("/api/projects/{project}/pause"));
    let on = json!({ "pause": pausing["newest"], "starts": [] });
    orchard.tap(&format!("/api/projects/{project}/go-on"), &on);
    waits(&orchard, &task, "The Lead accepted");
    nothing_left(&desk);
}

#[test]
fn a_no_of_the_owner_counts_for_the_same_work_whoever_asks_again() {
    let (desk, orchard, project) = begun(None);
    let task = orchard.add_task(&project, "Alarms");
    orchard.start_phase(&task, "Implement");
    orchard.until_status(&task, "Implement", "result");
    let id = orchard.task(&task)["wish"]["id"].clone();
    let path = format!("/api/tasks/{task}/wish/decline");
    let no = with_id(&json!({ "wish": id }));
    assert_eq!(orchard.tap(&path, &no)["wish"], Value::Null);
    orchard.tap(&path, &no);
    let (status, _) = orchard.refused(&path, &json!({ "wish": id }));
    assert_eq!(status, 409);

    allow(&orchard, &project, ("by_itself", true, false));
    orchard.accept(&task, "Implement", true);
    // A later run that changes nothing hands in the same commit and asks as well.
    let asks_again = format!(
        "call take_messages {{}}\ncall create_artifact {}\ncall finish_phase {{\"summary\": \
         \"Fine\", \"gaps\": [], \"handled\": \"$ids\"}}\nfinish\n",
        wish("Another title")
    );
    desk.place.script("default", &asks_again);
    orchard.accept_all(&task);
    let log = orchard.log_text(phase(&orchard.task(&task), "Verify"));
    assert!(log.contains("orchard create_artifact"), "{log}");
    assert_eq!(asks(&orchard), [Value::Null; 0]);
    assert_eq!(orchard.task(&task)["wish"], Value::Null);
    orchard.stop();
    let orchard = Orchard::start(&desk.place);
    // Another task of the same project opens, so Orchard looked at both.
    desk.place.script("default", "call take_messages {}\ncall finish_phase {\"summary\": \"Done\", \"gaps\": [], \"handled\": \"$ids\"}\nfinish\n");
    let other = orchard.add_task(&project, "Louder");
    accept_all(&orchard, &other);
    until("the other one is open", || {
        orchard.task(&other)["pullRequest"]["state"] == "opened"
    });
    assert_eq!(orchard.task(&task)["pullRequest"], Value::Null);
    assert_eq!(desk.asked("create").len(), 1);
}

/// Orchard dies there, and the next one finds what is there.
fn stops(point: &str) {
    let desk = Desk::new();
    follows_its_branch(&desk.there, &desk.github);
    works(&desk, "", Some(&wish(TITLE)));
    let orchard = Orchard::start(&desk.place);
    agree(&orchard);
    let project = project(&orchard, &desk, PASSES);
    allow(&orchard, &project, ("worker", true, true));
    let task = orchard.add_task(&project, "Alarms");
    orchard.stop();
    let orchard = Orchard::start_and_die_at(&desk.place, Some(point));
    orchard.start_phase(&task, "Implement");
    if point != "wish kept" {
        for name in ["Implement", "Verify", "Review"] {
            if name != "Implement" {
                orchard.start_phase(&task, name);
            }
            orchard.until_status(&task, name, "result");
            let now = orchard.until(&task, name, checks_ended);
            let (path, body) = decide(&now, name, "accept");
            // The last one can be answered or not.
            let _ = orchard.try_tap(&path, &with_id(&body));
        }
    }
    orchard.died();
    // The time in which something can still arrive there is over.
    desk.set("waited", true);
    let waited = desk.github.join("waited");
    let waited = ("ORCHARD_WAITED", waited.to_str().unwrap());
    let orchard = Orchard::start_as(&desk.place, Some(waited));
    if point == "wish kept" {
        let kept = orchard.task(&task)["wish"].clone();
        assert_eq!(kept["state"], "waits", "{kept}");
        orchard.resume(&task, "Implement");
        orchard.until_status(&task, "Implement", "result");
        orchard.accept(&task, "Implement", true);
        orchard.accept_all(&task);
    }
    let sent = desk.is_there_once(&orchard, &task);
    assert_eq!(sent["title"], TITLE, "{point}");
    assert_eq!(desk.read("opened"), "7\n", "{point}: opened once");
    let open = "SELECT count(*) FROM create_wishes WHERE state<>'replaced'";
    assert_eq!(desk.place.number(open), Some(1), "{point}");
    assert_eq!(asks(&orchard), [Value::Null; 0]);
}

#[test]
fn a_stop_before_anything_leaves_opens_it_once_all_the_same() {
    ["wish kept", "create ready", "create recorded"]
        .into_iter()
        .for_each(stops);
}

#[test]
fn a_stop_while_it_leaves_opens_it_once_all_the_same() {
    ["kind asked", "sending ended"].into_iter().for_each(stops);
}

/// Orchard tries once more by itself. After that the owner hears of it.
#[test]
fn one_that_fails_goes_on_once_and_then_waits_for_the_owner() {
    let (desk, orchard, project) = begun(None);
    desk.set("kind-refuses", true);
    allow(&orchard, &project, ("by_itself", true, false));
    let task = orchard.add_task(&project, "Alarms");
    accept_all(&orchard, &task);
    ended(&orchard, &task, 1);
    assert_eq!(desk.asked("create").len(), 1);
    let half = |orchard: &Orchard| {
        let inbox = orchard.get("/api/inbox");
        let items = inbox["items"].as_array().unwrap().iter();
        items.filter(|one| one["kind"] == "pull_request").count()
    };
    assert_eq!(half(&orchard), 0, "Orchard goes on with it");
    orchard.stop();
    let orchard = Orchard::start(&desk.place);
    ended(&orchard, &task, 2);
    assert_eq!(half(&orchard), 1);
    orchard.stop();
    let orchard = Orchard::start(&desk.place);
    let sent = orchard.task(&task)["pullRequest"].clone();
    assert_eq!(sent["shown"]["tries"], 2, "{sent}");
    assert_eq!(desk.asked("create").len(), 2);

    // A right that is gone does not go on with anything, and the owner still can.
    desk.set("kind-refuses", false);
    let finish = json!({ "shown": sent["shown"] });
    orchard.tap(&format!("{}/finish", pull_request(&task)), &finish);
    desk.is_there_once(&orchard, &task);
}

/// One stopped on its way, and then something changes about the right that sent it.
fn does_not_go_on_after(change: Change) -> String {
    let (desk, orchard, project) = begun(None);
    desk.set("kind-refuses", true);
    allow(&orchard, &project, ("by_itself", true, false));
    let task = orchard.add_task(&project, "Alarms");
    accept_all(&orchard, &task);
    ended(&orchard, &task, 1);
    change(&desk, &orchard, &project);
    desk.set("kind-refuses", false);
    orchard.stop();
    let orchard = Orchard::start(&desk.place);
    let half = || {
        let inbox = orchard.get("/api/inbox");
        let mut items = inbox["items"].as_array().unwrap().iter();
        items.any(|one| one["kind"] == "pull_request")
    };
    until("it is for the owner now", half);
    assert_eq!(desk.asked("create").len(), 1);
    let sent = orchard.task(&task)["pullRequest"].clone();
    assert_eq!(
        (&sent["state"], &sent["shown"]["tries"]),
        (&json!("half"), &json!(1))
    );
    text(&sent["problem"]).to_owned()
}

#[test]
fn a_right_that_ended_or_is_about_something_else_goes_on_with_nothing() {
    does_not_go_on_after(|_, orchard, project| {
        let number = orchard.get(&may_create(project))["number"].clone();
        let end = with_id(&json!({ "number": number }));
        let now = orchard.tap(&may_create(project), &end);
        assert_eq!((&now["now"], &now["number"]), (&Value::Null, &json!(0)));
        orchard.tap(&may_create(project), &end);
    });
    let why = does_not_go_on_after(|desk, _, _| {
        desk.place.git(&["config", "user.name", "Lee"]);
    });
    assert!(why.contains("Its author would be Lee"), "{why}");
}

#[test]
fn a_new_right_opens_nothing_that_was_accepted_before() {
    let (desk, orchard, project) = begun(None);
    works(&desk, "", None);
    let old = orchard.add_task(&project, "Louder");
    accept_all(&orchard, &old);
    allow(&orchard, &project, ("by_itself", true, false));
    let new = orchard.add_task(&project, "Alarms");
    accept_all(&orchard, &new);
    // Orchard looks at the older one first.
    desk.is_there_once(&orchard, &new);
    assert_eq!(orchard.task(&old)["pullRequest"], Value::Null);
    assert_eq!(orchard.task(&old)["wish"], Value::Null);
}

#[test]
fn what_is_opened_another_way_since_is_out_of_date_and_nobody_can_send_it() {
    let (desk, orchard, project) = begun(None);
    let task = orchard.add_task(&project, "Alarms");
    orchard.accept_all(&task);
    let path = pull_request(&task);
    let would = orchard.get(&path);
    let mut send = send_all(&would);
    send["wish"] = would["wish"]["id"].clone();
    assert_eq!(asks(&orchard).len(), 1);
    let is_old = |says: &str| {
        let wish = orchard.task(&task)["wish"].clone();
        assert_eq!(wish["state"], "old", "{wish}");
        assert!(text(&wish["problem"]).contains(says), "{says}: {wish}");
        assert_eq!(asks(&orchard), [Value::Null; 0]);
        let (status, _) = orchard.refused(&path, &send);
        assert!([409, 422].contains(&status), "{status}");
        nothing_left(&desk);
    };
    differs(&orchard, json!({"create": {"title": "Open it"}}), json!({}));
    is_old("different since");
    hides(&orchard);
    is_old("hid");
    differs(&orchard, json!({}), json!({}));
    let now = orchard.task(&task);
    assert_eq!(now["wish"]["state"], "asks", "it is as it was");
    // The owner fixed the draft at the kind, so no agent can say something else and no right either.
    let fixed = json!({"create": {"with": {"draft": true}}});
    differs(&orchard, fixed, json!({}));
    let choices = orchard.get(&may_create(&project))["choices"].clone();
    let choices = choices.as_array().unwrap().clone();
    assert!(!choices.is_empty());
    assert!(
        choices.iter().all(|one| one["draft"] == true),
        "{choices:?}"
    );
    works(&desk, "", Some(&wish("Louder")));
    better(&orchard, &task, "Louder.");
    let log = orchard.log_text(phase(&orchard.task(&task), "Implement"));
    assert!(log.contains("always"), "{log}");
}

#[test]
fn a_dropped_task_and_a_task_with_later_work_say_that_it_is_out_of_date() {
    let (desk, orchard, project) = begun(None);
    let task = orchard.add_task(&project, "Alarms");
    orchard.accept_all(&task);
    works(&desk, "", None);
    better(&orchard, &task, "Quieter.");
    let old = orchard.task(&task)["wish"].clone();
    assert_eq!(old["state"], "old", "{old}");
    assert_eq!(orchard.get(&pull_request(&task))["wish"], Value::Null);
    works(&desk, "", Some(&wish(TITLE)));
    better(&orchard, &task, "Louder.");
    assert_eq!(orchard.task(&task)["wish"]["state"], "asks");
    let drop = dropping(&orchard.task(&task));
    orchard.tap(&format!("/api/tasks/{task}/drop"), &drop);
    let old = orchard.task(&task)["wish"].clone();
    assert!(text(&old["problem"]).contains("dropped"), "{old}");
    assert_eq!(asks(&orchard), [Value::Null; 0]);
    nothing_left(&desk);
}

/// A right is for what comes after it. Older work leaves only once somebody asks for it since.
#[test]
fn a_lead_asks_for_accepted_work_and_a_new_right_opens_nothing_old() {
    let (desk, orchard, project) = begun(None);
    works(&desk, "", None);
    desk.place.script("lead", "hang\n");
    let (old, asked) = (
        orchard.add_task(&project, "Louder"),
        orchard.add_task(&project, "Alarms"),
    );
    orchard.accept_all(&old);
    orchard.accept_all(&asked);
    orchard.add_lead(&project);
    allow(&orchard, &project, ("lead", true, false));
    let write = json!({ "text": "Ask for Alarms.", "accountId": "stand-in",
        "signedIn": orchard.signed_in("stand-in"), "generation": 0, "working": false,
        "newest": 0, "reviewed": false });
    orchard.tap(&format!("/api/projects/{project}/lead/messages"), &write);
    let of_lead = "SELECT phase FROM runs JOIN phases ON id=phase WHERE task IS NULL";
    until("the Lead runs", || !desk.place.rows(of_lead).is_empty());
    let id = desk.place.rows(of_lead).remove(0);
    let lead = json!({ "id": id, "run": { "generation": 1 } });
    let ask = |given: Value| call(&desk.place, &lead, "create_artifact", &given);
    let no = ask(json!({ "input": [], "why": "It is done." })).unwrap_err();
    assert!(no.contains("`task`"), "{no}");
    let no = ask(json!({ "task": "t-99", "input": [], "why": "It is done." })).unwrap_err();
    assert!(no.contains("cannot"), "{no}");
    let mine = json!({ "task": asked, "input": [], "why": "It is done." });
    ask(mine.clone()).unwrap();
    until("it is open", || {
        orchard.task(&asked)["pullRequest"]["state"] == "opened"
    });
    desk.is_there_once(&orchard, &asked);
    let again = ask(mine).unwrap();
    assert_eq!(again["state"], "opened", "{again}");
    assert_eq!(again["link"], "https://github.com/tide/timer/pull/7");
    assert_eq!(orchard.task(&old)["pullRequest"], Value::Null);
    assert_eq!(desk.asked("create").len(), 1);
}

#[test]
fn the_right_is_one_sentence_that_the_owner_saw() {
    let (desk, orchard, project) = begun(None);
    let path = may_create(&project);
    let tap = right(&orchard, &project, ("worker", true, false));
    let mut other = tap.clone();
    other["says"] = "Everything is fine.".into();
    assert_eq!(orchard.refused(&path, &other).0, 409);
    let mut lead = tap.clone();
    lead["who"] = "lead".into();
    assert_eq!(orchard.refused(&path, &lead).0, 409, "there is no Lead");
    orchard.tap(&path, &tap);
    // The same tap again changes nothing, and another one from the same screen is too late.
    assert_eq!(orchard.tap(&path, &tap)["number"], 1);
    let (_, why) = orchard.refused(&path, &with_id(&json!({ "number": 0 })));
    assert!(!why.is_empty());

    // The setting for actions cannot give it, and ends it with everything else.
    let of_action = json!({"kindId": KIND, "action": "create", "who": "by_itself", "input": [],
        "conditions": [], "shown": shown(&orchard, KIND), "number": 0});
    let (_, why) = orchard.refused(&format!("/api/projects/{project}/rules"), &of_action);
    assert!(why.contains("its own setting"), "{why}");
    assert_eq!(
        orchard.get(&format!("/api/projects/{project}/rules"))["rules"],
        json!([])
    );
    orchard.tap(&format!("/api/projects/{project}/rules/end"), &json!({}));
    assert_eq!(orchard.get(&path)["now"], Value::Null);

    // GitHub's program has no kind that the owner agreed to, so only they can use it.
    let at = json!({ "host": "github.com", "repository": "tide/timer", "branch": "main" });
    opens(&orchard, &project, &at, "gh");
    let now = orchard.get(&path);
    assert_eq!(now["choices"], json!([]), "{now}");
    assert!(text(&now["why"]).contains("gh"), "{now}");
    nothing_left(&desk);
}

#[test]
fn data_from_right_before_goes_on_and_nothing_of_it_opens_by_itself() {
    let desk = Desk::new();
    let (sent, project) = from_before(&desk, include_str!("from-44.sql"));
    let before = desk.place.rows("SELECT title || text FROM sendings");
    let orchard = Orchard::start(&desk.place);
    agree(&orchard);
    let accepted = "t12";
    let now = orchard.task(sent);
    assert_eq!(now["pullRequest"]["state"], "opened", "{now}");
    assert_eq!(
        (&now["wish"], &now["pullRequest"]["allowedBy"]),
        (&Value::Null, &Value::Null)
    );
    let rules = orchard.get(&format!("/api/projects/{project}/rules"));
    assert_eq!(rules["rules"][0]["action"], "merge", "{rules}");
    let now = orchard.get(&may_create(&project));
    assert_eq!((&now["number"], &now["now"]), (&json!(0), &Value::Null));
    allow(&orchard, &project, ("by_itself", true, false));
    orchard.stop();
    let orchard = Orchard::start(&desk.place);
    assert_eq!(orchard.task(accepted)["pullRequest"], Value::Null);
    assert_eq!(desk.asked("create"), [Value::Null; 0]);
    let after = desk.place.rows("SELECT title || text FROM sendings");
    assert_eq!(after, before);
    // The numbers of the rules go on.
    let numbers = desk
        .place
        .rows("SELECT number || action FROM action_rules ORDER BY number");
    assert_eq!(numbers.last().unwrap(), "2create", "{numbers:?}");
    assert!(fs::metadata(desk.place.data()).is_ok());
}
