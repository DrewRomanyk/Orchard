//! With the approval of a design the owner lets Orchard open the work as a draft. It opens once, as soon as
//! the work is handed in, and repairs go onto it. Nothing else follows from that yes, and whatever ends it
//! or speaks against it leaves the rest to their own tap. A folder stands in for GitHub.

#[allow(dead_code)] // Each journey uses its own part of it.
mod opening;
mod program;
#[allow(dead_code)]
mod sending;

use std::fs;
use std::thread::sleep;
use std::time::{Duration, Instant};

use opening::*;
use program::*;
use sending::*;
use serde_json::{Value, json};

fn may_draft(task: &str) -> String {
    format!("/api/tasks/{task}/may-draft")
}

/// The approval with everything on screen, and the yes to a draft beside it.
fn yes(orchard: &Orchard, task: &str) -> Value {
    let may = orchard.get(&may_draft(task));
    assert_eq!(may["why"], Value::Null, "{may:#}");
    let mut body = with_id(&approval(&orchard.task(task)));
    body["drafts"] = json!({ "says": may["says"], "shown": may["shown"] });
    body
}

fn approve(task: &str) -> String {
    format!("/api/tasks/{task}/approve")
}

/// A task whose design is approved together with that.
fn drafts(orchard: &Orchard, project: &str, title: &str) -> String {
    let task = orchard.draft_task(project, title, BUILD_A_CHANGE, DESIGN);
    let now = orchard.tap(&approve(&task), &yes(orchard, &task));
    assert!(now["drafts"]["says"].is_string(), "{now:#}");
    task
}

/// GitHub, a project whose work goes there, and an Orchard that starts like this.
fn begun(start: impl FnOnce(&Place) -> Orchard) -> (Desk, Orchard, String) {
    let desk = Desk::new();
    follows_its_branch(&desk.there, &desk.github);
    works(&desk, "", None);
    let orchard = start(&desk.place);
    agree(&orchard);
    let project = project(&orchard, &desk, PASSES);
    (desk, orchard, project)
}

fn held(point: &str) -> (Desk, Orchard, String, Hold) {
    let mut hold = None;
    let (desk, orchard, project) = begun(|place| {
        let (orchard, held) = Orchard::start_and_hold_at(place, point);
        hold = Some(held);
        orchard
    });
    (desk, orchard, project, hold.unwrap())
}

fn hands_in(orchard: &Orchard, task: &str) -> Value {
    orchard.start_phase(task, "Implement");
    result(orchard, task)
}

/// What the first phase handed in now.
fn result(orchard: &Orchard, task: &str) -> Value {
    let now = orchard.until_status(task, "Implement", "result");
    phase(&now, "Implement")["result"].clone()
}

fn send_back(orchard: &Orchard, task: &str, note: &str) {
    let now = orchard.until(task, "Implement", checks_ended);
    let (path, mut back) = decide(&now, "Implement", "send_back");
    back["note"] = note.into();
    orchard.tap(&path, &back);
}

/// The owner sends it back, and the same agent hands in again.
fn again(orchard: &Orchard, task: &str, note: &str) -> Value {
    send_back(orchard, task, note);
    orchard.resume(task, "Implement");
    result(orchard, task)
}

/// This result is there as a draft that nobody accepted yet.
fn has(desk: &Desk, orchard: &Orchard, task: &str, result: &Value) -> Value {
    let began = Instant::now();
    loop {
        let now = orchard.task(task);
        let (sent, wish) = (&now["pullRequest"], &now["wish"]);
        if sent["state"] == "opened" && sent["work"] == result["commit"] {
            break;
        }
        let late = began.elapsed() > Duration::from_secs(60);
        assert!(!late, "the draft has it: {sent:#}\n{wish:#}");
        sleep(Duration::from_millis(40));
    }
    let sent = desk.is_there_once(orchard, task);
    assert_eq!(
        (&sent["beforeYes"], &sent["draft"], &sent["resultId"]),
        (&json!(true), &json!(true), &result["id"]),
        "{sent:#}"
    );
    assert_eq!(link(orchard, &sent)["confirmed"], false, "{sent:#}");
    assert_eq!(orchard.task(task)["stage"], "open");
    sent
}

/// Nothing opens, and the task says why.
fn waits(orchard: &Orchard, task: &str, why: &str) {
    until(why, || !orchard.task(task)["wish"]["problem"].is_null());
    let wish = orchard.task(task)["wish"].clone();
    assert!(text(&wish["problem"]).contains(why), "{why}: {wish}");
}

/// What its pull request has did not change, however long somebody waits.
fn keeps(desk: &Desk, orchard: &Orchard, task: &str, was: &Value) {
    sleep(Duration::from_millis(1500));
    assert_eq!(desk.head(text(&was["branch"])), was["commit"]);
    assert_eq!(desk.asked("create").len(), 1);
    let now = orchard.task(task)["pullRequest"].clone();
    assert_eq!(now["commit"], was["commit"], "{now:#}");
}

/// Something is different at GitHub about the only pull request.
fn at_github(desk: &Desk, change: impl FnOnce(&mut Value)) {
    let all = desk.github.join("all");
    let mut there: Value = serde_json::from_str(&fs::read_to_string(&all).unwrap()).unwrap();
    change(&mut there[0]);
    fs::write(&all, there.to_string()).unwrap();
}

#[test]
fn an_approved_design_opens_one_draft_and_every_repair_goes_onto_it() {
    let (desk, orchard, project) = begun(Orchard::start);
    merges_by_itself(&orchard, &project);
    let task = orchard.draft_task(&project, "Alarms", BUILD_A_CHANGE, DESIGN);
    let may = orchard.get(&may_draft(&task));
    let says = text(&may["says"]);
    for part in [
        "As soon as the work of this task is handed in",
        "as a draft pull request, before anybody accepted it",
        "github.com/tide/timer for main",
        "It is private",
        "The author is Kim <kim@example.com>, and the account kim at github.com opens it",
        "Everything else waits for you",
    ] {
        assert!(says.contains(part), "{part}: {says}");
    }
    assert!(!says.contains("Merge"), "{says}");
    let yes = yes(&orchard, &task);
    let now = orchard.tap(&approve(&task), &yes);
    assert_eq!(now["drafts"]["says"], says);
    // The same tap again, after an answer that got lost.
    orchard.tap(&approve(&task), &yes);
    assert_eq!(
        desk.place.number("SELECT count(*) FROM draft_rights"),
        Some(1)
    );
    nothing_left(&desk);

    let first = has(&desk, &orchard, &task, &hands_in(&orchard, &task));
    assert_eq!(first["title"], "Alarms");
    assert_eq!(first["allowedBy"], says);
    let asked = desk.asked("create");
    let input = &asked[0]["input"];
    assert_eq!(
        (&input["title"], &input["draft"]),
        (&json!("Alarms"), &json!(true))
    );
    let body = text(&input["text"]);
    assert!(body.contains("before anybody accepted the work"), "{body}");
    assert!(body.contains("Made with Orchard by"), "{body}");
    for word in ["Secret words", "A gap", "passed"] {
        assert!(!body.contains(word), "{word}: {body}");
    }

    let second = has(&desk, &orchard, &task, &again(&orchard, &task, "Quieter."));
    assert_ne!(second["commit"], first["commit"]);
    assert_eq!(second["onto"], true);
    let parent = git(
        &desk.there,
        &["rev-parse", &format!("{}^", text(&second["commit"]))],
    );
    assert_eq!(
        parent.trim(),
        text(&first["commit"]),
        "nothing is overwritten"
    );
    let message = git(
        &desk.there,
        &["log", "-1", "--format=%B", text(&second["commit"])],
    );
    assert!(message.starts_with("Alarms: later changes\n"), "{message}");
    assert!(!message.contains("Secret"), "{message}");
    assert_eq!(desk.asked("create").len(), 1);
    assert_eq!(
        desk.merges(),
        0,
        "no choice of the owner acts on what nobody accepted"
    );

    // Accepting it sends nothing, and only then the pull request is the one of the accepted work.
    orchard.accept(&task, "Implement", true);
    let now = orchard.accept_all(&task);
    let sent = &now["pullRequest"];
    assert_eq!(sent["beforeYes"], false, "{sent:#}");
    assert_eq!(sent["resultId"], json!(accepted(&now)));
    assert_eq!(now["stage"], "on_its_way");
    keeps(&desk, &orchard, &task, &second);
    assert_eq!(desk.merges(), 0, "it is not confirmed yet");
    let (status, why) = orchard.try_get(&pull_request(&task)).unwrap();
    assert_eq!(status, 422, "it is there already: {why}");

    // Somebody merges it at GitHub, and the task is done by that.
    let mine = desk.place.path("mine");
    let (from, to) = (desk.there.to_str().unwrap(), mine.to_str().unwrap());
    desk.place.git(&["clone", "--quiet", from, to]);
    let branch = format!("origin/{}", text(&second["branch"]));
    git(&mine, &["merge", "--quiet", "--no-ff", "-m", "It", &branch]);
    git(&mine, &["push", "--quiet", "origin", "HEAD:main"]);
    at_github(&desk, |one| {
        one["state"] = "closed".into();
        one["merged_at"] = "2026-01-01T00:00:00Z".into();
    });
    orchard.stop();
    let orchard = Orchard::start(&desk.place);
    until("the merge is found", || {
        orchard.task(&task)["stage"] == "done"
    });
}

/// A choice of the owner is about accepted work, so they say only after that whether it counts there. With
/// that tap they read what it does.
#[test]
fn a_choice_that_acts_by_itself_waits_until_the_work_is_accepted() {
    let (desk, orchard, project) = begun(Orchard::start);
    let task = drafts(&orchard, &project, "Alarms");
    // It is nothing that the sentence of the design named, so the draft opens as before.
    merges_by_itself(&orchard, &project);
    let sent = has(&desk, &orchard, &task, &hands_in(&orchard, &task));
    let shown = || orchard.get(&format!("/api/artifacts/{}", text(&sent["artifactId"])));
    let confirm = |linked: &Value| {
        let path = format!("/api/links/{}", text(&linked["id"]));
        let body = json!({ "number": linked["number"], "role": linked["role"], "wants": [],
            "byItself": linked["byItself"], "version": shown()["version"] });
        (path, body)
    };
    let look = format!("/api/artifacts/{}/look", text(&sent["artifactId"]));
    let linked = link(&orchard, &sent);
    assert_eq!(
        (&linked["beforeYes"], &linked["byItself"]),
        (&json!(true), &Value::Null)
    );
    let (path, mut body) = confirm(&linked);
    body["byItself"] = json!([]);
    let (status, why) = orchard.refused(&path, &body);
    assert_eq!(status, 422, "{why}");
    assert!(why.contains("Accept the work first"), "{why}");
    // What the task hears of it is no such yes.
    body["byItself"] = Value::Null;
    body["role"] = "Mine".into();
    orchard.tap(&path, &body);
    let linked = link(&orchard, &sent);
    assert_eq!(
        (&linked["role"], &linked["confirmed"], &linked["beforeYes"]),
        (&json!("Mine"), &json!(false), &json!(true))
    );

    // Another task that it belongs to is no way around that.
    let other = orchard.add_task(&project, "Beside it");
    let would = format!("/api/artifacts/would?task={other}&kind={KIND}&theirs=node-7");
    let new = json!({ "kindId": KIND, "theirs": "node-7", "taskId": other, "role": "Mine too",
        "wants": [], "byItself": orchard.get(&would)["byItself"] });
    orchard.tap("/api/artifacts", &new);
    orchard.tap(&look, &json!({}));
    sleep(Duration::from_millis(1500));
    assert_eq!(desk.merges(), 0, "nobody accepted it");
    orchard.accept(&task, "Implement", true);
    orchard.accept_all(&task);
    orchard.tap(&look, &json!({}));
    sleep(Duration::from_millis(1500));
    assert_eq!(desk.merges(), 0, "accepting it says nothing about that");
    let there = shown();
    let links = there["links"].as_array().unwrap();
    assert!(
        links.len() == 2 && links.iter().all(|one| one["confirmed"] == false),
        "{there:#}"
    );
    let linked = links.iter().find(|one| one["taskId"] == *task).unwrap();
    assert_eq!(linked["beforeYes"], Value::Null);
    assert!(
        text(&linked["byItself"][0]["title"]).contains("Merge"),
        "{linked:#}"
    );
    let (path, mut body) = confirm(linked);
    let version = std::mem::replace(&mut body["version"], "older".into());
    let (status, why) = orchard.refused(&path, &body);
    assert_eq!(status, 409, "{why}");
    body["version"] = version;
    orchard.tap(&path, &body);
    orchard.tap(&look, &json!({}));
    until("the choice acts", || desk.merges() == 1);
}

#[test]
fn an_approval_without_it_opens_nothing_and_an_old_page_gives_nothing() {
    let (desk, orchard, project) = begun(Orchard::start);
    let task = orchard.add_task(&project, "Alarms");
    assert_eq!(orchard.task(&task)["drafts"], Value::Null);
    hands_in(&orchard, &task);
    stays_so(&orchard, &desk, &task);
    nothing_left(&desk);
    assert_eq!(orchard.task(&task)["wish"], Value::Null);

    // Something is different than on screen, so the design is not approved either.
    let next = orchard.draft_task(&project, "Bells", BUILD_A_CHANGE, DESIGN);
    let late = yes(&orchard, &next);
    desk.set("public", true);
    let (status, why) = orchard.refused(&approve(&next), &late);
    assert_eq!(status, 409, "{why}");
    assert_eq!(orchard.task(&next)["design"]["publication"], Value::Null);
    let says = orchard.get(&may_draft(&next))["says"].clone();
    assert!(text(&says).contains("Everybody can read it"), "{says}");
    let late = yes(&orchard, &next);

    // Without a place no pull request comes of it, and nobody is asked.
    let at = orchard.get("/api/projects")[0]["upstream"].clone();
    let was = json!({ "host": at["host"], "repository": at["repository"], "branch": at["branch"] });
    orchard.tap(
        &format!("/api/projects/{project}/upstream"),
        &json!({ "was": was }),
    );
    assert_eq!(orchard.get(&may_draft(&next)), json!({}));
    let (status, why) = orchard.refused(&approve(&next), &late);
    assert_eq!(status, 409, "{why}");
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum Ends {
    /// Nobody approved the newer version yet.
    Design,
    Pause,
    AskFirst,
}

fn end(orchard: &Orchard, (project, task): (&str, &str), how: Ends) {
    match how {
        Ends::Design => {
            let new = json!({ "text": format!("{DESIGN}\nMore.\n"), "after": 1 });
            orchard.tap(&format!("/api/tasks/{task}/design"), &new);
        }
        Ends::Pause => {
            pause(orchard, project);
            go_on(orchard, project);
        }
        Ends::AskFirst => {
            let number = orchard.task(task)["drafts"]["number"].clone();
            let path = format!("/api/tasks/{task}/end-drafts");
            assert_eq!(orchard.refused(&path, &json!({ "number": 99 })).0, 409);
            let end = with_id(&json!({ "number": number }));
            orchard.tap(&path, &end);
            orchard.tap(&path, &end);
        }
    }
}

/// The owner ends it, before the draft is there or while a repair is still to come.
fn ends(how: Ends, after_the_first: bool) {
    let (desk, orchard, project) = begun(Orchard::start);
    let task = drafts(&orchard, &project, "Alarms");
    let first = after_the_first.then(|| has(&desk, &orchard, &task, &hands_in(&orchard, &task)));
    end(&orchard, (&project, &task), how);
    assert_eq!(orchard.task(&task)["drafts"], Value::Null, "{how:?}");
    match &first {
        Some(first) => {
            again(&orchard, &task, "Quieter.");
            keeps(&desk, &orchard, &task, first);
        }
        None => {
            hands_in(&orchard, &task);
            stays_so(&orchard, &desk, &task);
            nothing_left(&desk);
        }
    }
    // Not after a restart either.
    orchard.stop();
    let orchard = Orchard::start(&desk.place);
    match &first {
        Some(first) => keeps(&desk, &orchard, &task, first),
        None => stays_so(&orchard, &desk, &task),
    }
}

#[test]
fn a_newer_design_a_pause_and_a_word_of_the_owner_end_it() {
    for how in [Ends::Design, Ends::Pause, Ends::AskFirst] {
        std::thread::scope(|all| {
            for after_the_first in [false, true] {
                all.spawn(move || ends(how, after_the_first));
            }
        });
    }
}

/// The owner decides while Orchard sends the draft. Until it asks for the pull request that still counts.
#[test]
fn what_the_owner_decides_on_the_way_stops_it() {
    // All at once are more programs than a busy computer starts in time.
    for point in [
        "create chosen",
        "create held",
        "create pushes",
        "create opens",
    ] {
        std::thread::scope(|all| {
            for how in [
                Some(Ends::Design),
                Some(Ends::AskFirst),
                Some(Ends::Pause),
                None,
            ] {
                all.spawn(move || on_the_way(point, how));
            }
        });
    }
}

/// `None` is a no.
fn on_the_way(point: &str, how: Option<Ends>) {
    let began = point != "create chosen";
    if how.is_none() && !began {
        return;
    }
    let (desk, orchard, project, hold) = held(point);
    let task = drafts(&orchard, &project, "Alarms");
    hold.on();
    hands_in(&orchard, &task);
    hold.until_there();
    let about = format!("{point}, {how:?}");
    match how {
        Some(how) => end(&orchard, (&project, &task), how),
        None => {
            let id = orchard.task(&task)["pullRequest"]["wish"].clone();
            orchard.tap(&wish_tap(&task, "decline"), &json!({ "wish": id }));
        }
    }
    hold.go_on();
    if began {
        let half = ended(&orchard, &task, 1);
        assert_eq!(half["state"], "half", "{about}: {half}");
        assert_eq!(half["beforeYes"], true, "{about}");
    }
    stays_so(&orchard, &desk, &task);
    assert_eq!(orchard.task(&task)["drafts"], Value::Null, "{about}");
    // What comes next waits for the owner too, and they still can send it once they accepted it.
    works(&desk, "", None);
    if how != Some(Ends::Design) {
        again(&orchard, &task, "Quieter.");
        stays_so(&orchard, &desk, &task);
        orchard.accept(&task, "Implement", true);
        orchard.accept_all(&task);
        let path = pull_request(&task);
        orchard.tap(&path, &send_all(&orchard.get(&path)));
        let sent = desk.is_there_once(&orchard, &task);
        assert_eq!(sent["beforeYes"], false, "{about}");
        assert_eq!(sent["draft"], false, "{about}");
    }
}

/// The next result is there while the first one is still on its way. It goes on top, and nothing twice.
#[test]
fn a_repair_that_is_faster_than_the_first_draft_goes_on_top_of_it() {
    let (desk, orchard, project, hold) = held("create opens");
    let task = drafts(&orchard, &project, "Alarms");
    hold.on();
    hands_in(&orchard, &task);
    hold.until_there();
    let next = again(&orchard, &task, "Quieter.");
    hold.go_on();
    has(&desk, &orchard, &task, &next);
    assert_eq!(desk.asked("create").len(), 1);
    assert_eq!(desk.read("opened"), "7\n");
}

/// Orchard dies there, and the next one finds what is there.
fn stops(point: &str, at_the_repair: bool) {
    let (desk, orchard, project) = begun(Orchard::start);
    let task = drafts(&orchard, &project, "Alarms");
    if at_the_repair {
        has(&desk, &orchard, &task, &hands_in(&orchard, &task));
        send_back(&orchard, &task, "Quieter.");
    }
    orchard.stop();
    let orchard = Orchard::start_and_die_at(&desk.place, Some(point));
    match at_the_repair {
        true => orchard.resume(&task, "Implement"),
        false => orchard.start_phase(&task, "Implement"),
    };
    orchard.died();
    // The time in which something can still arrive there is over.
    desk.set("waited", true);
    let waited = desk.github.join("waited");
    let waited = ("ORCHARD_WAITED", waited.to_str().unwrap());
    let orchard = Orchard::start_as(&desk.place, Some(waited));
    has(&desk, &orchard, &task, &result(&orchard, &task));
    assert_eq!(desk.read("opened"), "7\n", "{point}: opened once");
    assert_eq!(desk.by_gh(), 0, "{point}");
}

#[test]
fn a_stop_at_any_point_opens_one_and_sends_each_result_once() {
    std::thread::scope(|all| {
        for point in [
            "create ready",
            "create recorded",
            "kind asked",
            "sending ended",
        ] {
            all.spawn(move || stops(point, false));
        }
        for point in ["create ready", "create recorded", "sending ended"] {
            all.spawn(move || stops(point, true));
        }
    });
}

type Change = fn(&Desk, &Orchard, &str);

/// What the owner did not say yes to opens nothing. The task says why, and their own tap still sends it.
fn waits_after(steps: &str, change: Change, why: &str) {
    let (desk, orchard, project) = begun(Orchard::start);
    works(&desk, steps, None);
    let task = drafts(&orchard, &project, "Alarms");
    change(&desk, &orchard, &project);
    hands_in(&orchard, &task);
    waits(&orchard, &task, why);
    stays_so(&orchard, &desk, &task);
    nothing_left(&desk);
    let inbox = orchard.get("/api/inbox");
    let mut items = inbox["items"].as_array().unwrap().iter();
    assert!(!items.any(|one| one["kind"] == "wish"), "{inbox}");
    orchard.accept(&task, "Implement", true);
    orchard.accept_all(&task);
    assert_eq!(orchard.task(&task)["wish"]["state"], "asks");
    orchard.get(&pull_request(&task));
    nothing_left(&desk);
}

#[test]
fn what_the_owner_did_not_say_yes_to_opens_nothing() {
    let ci = "run mkdir -p .github/workflows\nappend .github/workflows/ci.yml on: push\n";
    let all: [(&str, Change, &str); 5] = [
        (ci, |_, _, _| {}, ".github/workflows/ci.yml"),
        (
            "",
            |desk, _, _| desk.set("public", true),
            "More people can read",
        ),
        (
            "",
            |desk, _, _| signs_in(desk, "kim", 34),
            "The account kim would open it",
        ),
        (
            "",
            |desk, _, _| drop(desk.place.git(&["config", "user.name", "Lee"])),
            "Its author would be Lee",
        ),
        (
            "",
            |_, orchard, _| differs(orchard, json!({"create": {"title": "Open it"}}), json!({})),
            "has changed since you allowed this",
        ),
    ];
    std::thread::scope(|scope| {
        for (steps, change, why) in all {
            scope.spawn(move || waits_after(steps, change, why));
        }
    });
}

/// Somebody did something with it at GitHub. A repair does not go there, and nothing takes its place.
#[test]
fn nothing_goes_onto_one_that_somebody_took_over() {
    type Change = fn(&mut Value);
    let all: [(&str, Change); 4] = [
        ("closed", |one| one["state"] = "closed".into()),
        ("merged", |one| {
            one["state"] = "closed".into();
            one["merged_at"] = "2026-01-01T00:00:00Z".into();
        }),
        ("no draft any more", |one| one["draft"] = false.into()),
        ("other commits", |one| {
            one["head"]["sha"] = "1".repeat(40).into()
        }),
    ];
    std::thread::scope(|scope| {
        for (what, change) in all {
            scope.spawn(move || {
                let (desk, orchard, project) = begun(Orchard::start);
                let task = drafts(&orchard, &project, "Alarms");
                let first = has(&desk, &orchard, &task, &hands_in(&orchard, &task));
                at_github(&desk, change);
                again(&orchard, &task, "Quieter.");
                keeps(&desk, &orchard, &task, &first);
                orchard.stop();
                let orchard = Orchard::start(&desk.place);
                keeps(&desk, &orchard, &task, &first);
                assert_eq!(desk.branches(), 1, "{what}");
            });
        }
    });
}

/// Nobody hears whether it arrived. Orchard looks there, and asks for no second one.
#[test]
fn an_answer_that_gets_lost_is_looked_up() {
    let (desk, orchard, project) = begun(Orchard::start);
    desk.set("kind-dies", true);
    let task = drafts(&orchard, &project, "Alarms");
    let result = hands_in(&orchard, &task);
    has(&desk, &orchard, &task, &result);
    assert_eq!(desk.asked("create").len(), 1);
    assert_eq!(desk.read("opened"), "7\n");
}

/// The owner accepts the first phase, and the draft is there or on its way. A later phase that hands in
/// nothing new changes nothing about it.
#[test]
fn accepting_while_it_leaves_sends_nothing_else() {
    let (desk, orchard, project, hold) = held("create opens");
    let task = drafts(&orchard, &project, "Alarms");
    hold.on();
    hands_in(&orchard, &task);
    hold.until_there();
    orchard.accept(&task, "Implement", true);
    orchard.accept_all(&task);
    let now = orchard.task(&task);
    assert_eq!(now["pullRequest"]["beforeYes"], false, "{now:#}");
    let path = pull_request(&task);
    assert_eq!(orchard.try_get(&path).unwrap().0, 422, "it is being sent");
    hold.go_on();
    until("it is open", || {
        orchard.task(&task)["pullRequest"]["state"] == "opened"
    });
    let sent = desk.is_there_once(&orchard, &task);
    assert_eq!(sent["resultId"], json!(accepted(&orchard.task(&task))));
    assert_eq!(desk.asked("create").len(), 1);
}
