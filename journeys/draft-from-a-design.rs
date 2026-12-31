// Guards leaves, rights, tap, data: a draft opens only by the yes to its design, says who can read it, and opens once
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
    let task = orchard.draft_task(project, title, SMALL_CHANGE, DESIGN);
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
    assert_eq!(link(orchard, &sent)["confirmed"], true, "{sent:#}");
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
    let task = orchard.draft_task(&project, "Alarms", SMALL_CHANGE, DESIGN);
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
    assert_eq!(desk.merges(), 0, "it is a draft still");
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

/// No choice of the owner acts at a draft, whoever ends it, until they say yes to what is there. With that
/// tap they read what it does.
#[test]
fn a_choice_that_acts_by_itself_waits_until_the_owner_says_yes_after_the_draft() {
    let (desk, orchard, project) = begun(Orchard::start);
    let task = drafts(&orchard, &project, "Alarms");
    // It is nothing that the sentence of the design named, so the draft opens as before.
    merges_by_itself(&orchard, &project);
    let sent = has(&desk, &orchard, &task, &hands_in(&orchard, &task));
    let id = text(&sent["artifactId"]).to_owned();
    let shown = || orchard.get(&format!("/api/artifacts/{id}"));
    let look = || orchard.tap(&format!("/api/artifacts/{id}/look"), &json!({}));
    let rests = || {
        look();
        sleep(Duration::from_millis(1500));
        assert_eq!(desk.merges(), 0);
        let now = shown();
        let rule = &now["rules"][0];
        assert_eq!(
            rule["who"], "by_itself",
            "the choice stays in sight: {now:#}"
        );
        text(&rule["rests"]).to_owned()
    };
    assert!(rests().contains("nothing happens at a draft by itself"));
    let now = shown();
    assert_eq!(now["afterDraft"]["still"], true, "{now:#}");
    let names = now["afterDraft"]["byItself"].clone();
    assert!(text(&names[0]["title"]).contains("Merge"), "{names:#}");
    assert!(names.as_array().unwrap().len() == 1, "{names:#}");

    // Another task that it belongs to is no way around that, and accepting the work says nothing about it.
    let other = orchard.add_task(&project, "Beside it");
    let would = format!("/api/artifacts/would?task={other}&kind={KIND}&theirs=node-7");
    assert_eq!(orchard.get(&would)["byItself"], json!([]));
    let new = json!({ "kindId": KIND, "theirs": "node-7", "taskId": other, "role": "Mine too",
        "wants": [], "byItself": [] });
    orchard.tap("/api/artifacts", &new);
    orchard.accept(&task, "Implement", true);
    orchard.accept_all(&task);
    assert!(rests().contains("draft"));
    let path = format!("/api/artifacts/{id}/after-draft");
    let yes = |more: Value| {
        let mut body = json!({ "version": shown()["version"], "again": 0, "byItself": names });
        body.as_object_mut()
            .unwrap()
            .extend(more.as_object().unwrap().clone());
        body
    };
    let (status, why) = orchard.refused(&path, &yes(json!({})));
    assert_eq!(status, 409, "it is one still: {why}");

    // Somebody else ends the draft at GitHub.
    at_github(&desk, |one| one["draft"] = false.into());
    assert!(rests().contains("only after your yes to exactly what is there now"));
    assert_eq!(shown()["afterDraft"]["still"], false);
    for (wrong, why) in [
        (json!({ "version": "older" }), "another commit"),
        (json!({ "again": 1 }), "it was a draft more often"),
        (json!({ "byItself": [] }), "nobody read what acts then"),
    ] {
        assert_eq!(orchard.refused(&path, &yes(wrong)).0, 409, "{why}");
    }
    assert_eq!(desk.merges(), 0);
    let now = orchard.tap(&path, &yes(json!({})));
    assert_eq!(now["afterDraft"], Value::Null, "{now:#}");
    look();
    until("the choice acts", || desk.merges() == 1);
}

/// From now on this needs a person in the project. Gives the number of that.
fn keeps_for_a_person(orchard: &Orchard, project: &str, action: &str) -> Value {
    let here = format!("/api/projects/{project}/needs-person");
    let all = orchard.tap(&here, &json!({ "action": action }));
    let mut all = all.as_array().unwrap().iter();
    let one = all.find(|one| one["action"] == action).unwrap();
    one["here"]["number"].clone()
}

fn needs_no_person(orchard: &Orchard, project: &str, number: &Value) {
    let end = format!("/api/projects/{project}/needs-person/end");
    orchard.tap(&end, &json!({ "number": number, "shown": [], "lets": [] }));
}

/// The yes to the design does not go around that, neither for the first draft nor for a repair. The page
/// says so before the tap and at the task, and nobody asks the owner about work that they did not accept.
#[test]
fn a_push_setting_holds_existing_drafts_and_withholds_the_option() {
    const SAYS: &str = "Pushing a commit always needs a person";
    let (desk, orchard, project) = begun(Orchard::start);
    let open = drafts(&orchard, &project, "Alarms");
    let sent = has(&desk, &orchard, &open, &hands_in(&orchard, &open));
    let next = drafts(&orchard, &project, "Bells");
    let late = orchard.draft_task(&project, "Clocks", SMALL_CHANGE, DESIGN);
    let read = yes(&orchard, &late);
    let number = keeps_for_a_person(&orchard, &project, "push");

    again(&orchard, &open, "Quieter.");
    hands_in(&orchard, &next);
    for task in [&open, &next] {
        let now = orchard.task(task);
        assert!(
            now["kept"]
                .as_array()
                .unwrap()
                .iter()
                .any(|one| one["action"] == "push" && text(&one["says"]).contains(SAYS)),
            "{}",
            now["kept"]
        );
        assert_eq!(now["wish"], Value::Null);
        assert!(now["drafts"].is_object());
    }
    keeps(&desk, &orchard, &open, &sent);

    let may = orchard.get(&may_draft(&late));
    assert!(text(&may["kept"]["says"]).contains(SAYS), "{may:#}");
    assert_eq!(may["shown"], Value::Null);
    assert_eq!(may["says"], Value::Null);
    // An approval already on its way can still accept the design. No push follows.
    orchard.tap(&approve(&late), &read);
    hands_in(&orchard, &late);
    keeps(&desk, &orchard, &open, &sent);
    assert_eq!(orchard.task(&late)["pullRequest"], Value::Null);
    needs_no_person(&orchard, &project, &number);
    for task in [&open, &next, &late] {
        assert_eq!(orchard.task(task)["drafts"], Value::Null);
    }

    // Ending it lets nothing go that waited.
    keeps(&desk, &orchard, &open, &sent);
    assert_eq!(orchard.task(&next)["pullRequest"], Value::Null);
}

/// The owner saw no merge rule. A new one needs a new yes, including after a hold has ended.
#[test]
fn an_old_yes_after_a_draft_does_not_allow_a_new_merge_rule() {
    for held in [false, true] {
        let (desk, orchard, project) = begun(Orchard::start);
        let task = drafts(&orchard, &project, "Alarms");
        let sent = has(&desk, &orchard, &task, &hands_in(&orchard, &task));
        orchard.accept(&task, "Implement", true);
        orchard.accept_all(&task);
        let at = format!("/api/artifacts/{}", text(&sent["artifactId"]));
        let look = || orchard.tap(&format!("{at}/look"), &json!({}));
        let now = look();
        assert_eq!(now["afterDraft"]["still"], true, "{now:#}");
        let yes = |now: &Value| json!({ "version": now["version"], "reading": now["reading"], "again": 0, "byItself": now["afterDraft"]["byItself"] });
        let old = yes(&now);
        assert_eq!(old["byItself"], json!([]));
        let path = format!("{at}/after-draft");
        let number = keeps_for_a_person(&orchard, &project, "merge");
        merges_by_itself(&orchard, &project);
        at_github(&desk, |one| one["draft"] = false.into());
        let shown = look();
        assert_eq!(shown["afterDraft"]["still"], false);
        assert_eq!(shown["afterDraft"]["byItself"][0]["action"], "merge");
        assert_eq!(shown["rules"][0]["kept"]["action"], "merge");
        needs_no_person(&orchard, &project, &number);
        if held {
            let before = yes(&look());
            let own = orchard.tap(&format!("{at}/hold"), &json!({}));
            orchard.tap(
                &format!("{at}/hold/end"),
                &json!({"number":own["hold"]["own"]["number"]}),
            );
            assert_eq!(
                orchard.refused(&path, &before).0,
                409,
                "a hold ended that tap"
            );
        }
        let (status, why) = orchard.refused(&path, &old);
        assert_eq!(status, 409, "{why}");
        assert!(why.contains("something else"), "{why}");
        assert_eq!(desk.merges(), 0);
        let now = look();
        orchard.tap(&path, &yes(&now));
        if held {
            until("the held commit waits for the owner", || {
                look()["actions"][0]["state"] == "asks"
            });
            assert_eq!(desk.merges(), 0);
        } else {
            until("the choice acts", || desk.merges() == 1);
        }
        orchard.stop();
    }
}

/// Also if they once let that happen by itself. Their tap names what acts from then on.
#[test]
fn only_the_owner_ends_the_draft_and_they_read_what_acts_then() {
    let (desk, orchard, project) = begun(Orchard::start);
    // The kind knew no drafts yet when they chose that.
    let file = desk.place.data().join("kinds/pull/kind.json");
    let knows = fs::read_to_string(&file).unwrap();
    let mut before: Value = serde_json::from_str(&knows).unwrap();
    before.as_object_mut().unwrap().remove("draft").unwrap();
    fs::write(&file, before.to_string()).unwrap();
    agree(&orchard);
    let rules = format!("/api/projects/{project}/rules");
    orchard.tap(&rules, &rule_by_itself(&orchard, "ready"));
    fs::write(&file, knows).unwrap();
    agree(&orchard);
    merges_by_itself(&orchard, &project);
    let (_, why) = orchard.refused(&rules, &rule_by_itself(&orchard, "ready"));
    assert!(why.contains("always your own tap"), "{why}");

    let task = drafts(&orchard, &project, "Alarms");
    let sent = has(&desk, &orchard, &task, &hands_in(&orchard, &task));
    // Its workflow asks for a review, and nothing merges by itself before that ended.
    orchard.accept(&task, "Implement", true);
    orchard.accept_all(&task);
    let at = format!("/api/artifacts/{}", text(&sent["artifactId"]));
    orchard.tap(&format!("{at}/look"), &json!({}));
    sleep(Duration::from_millis(1500));
    assert_eq!((desk.read("readys"), desk.merges()), (String::new(), 0));
    let now = orchard.get(&at);
    let mut rules = now["rules"].as_array().unwrap().iter();
    let old = rules.find(|one| one["action"] == "ready").unwrap();
    assert_eq!(old["who"], "by_itself", "it stays in sight: {old:#}");
    assert!(
        text(&old["rests"]).contains("Only you can do this now"),
        "{old:#}"
    );

    let mut can = now["can"].as_array().unwrap().iter();
    let ready = can.find(|one| one["name"] == "ready").unwrap();
    assert_eq!(ready["onlyYou"], true, "{ready:#}");
    let names = &now["afterDraft"]["byItself"];
    assert_eq!(
        names.as_array().unwrap().len(),
        1,
        "only the merge: {names:#}"
    );
    let mut yes = json!({ "action": "ready", "input": [], "version": now["version"],
        "reading": now["reading"], "shown": ready["shown"], "byItself": [] });
    let act = format!("{at}/act");
    assert_eq!(
        orchard.refused(&act, &yes).0,
        409,
        "nobody read what acts then"
    );
    assert_eq!(desk.read("readys"), "");
    yes["byItself"] = names.clone();
    assert_eq!(orchard.tap(&act, &yes)["state"], "did");
    orchard.tap(&format!("{at}/look"), &json!({}));
    until("the choice acts", || desk.merges() == 1);
    assert_eq!(desk.read("readys").lines().count(), 1);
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
    let next = orchard.draft_task(&project, "Bells", SMALL_CHANGE, DESIGN);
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
    let (desk, orchard, project) = begun(|place| {
        // Even a second push of the same commit leaves the branch looking right.
        place.before_git(&format!(
            r#"if [ "$1" = push ]; then echo push >> '{}'; fi"#,
            place.path("pushes").display()
        ));
        Orchard::start(place)
    });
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
    let pushes = fs::read_to_string(desk.place.path("pushes")).unwrap();
    assert_eq!(
        pushes.lines().count(),
        if at_the_repair { 2 } else { 1 },
        "{point}: one push per result"
    );
    assert_eq!(desk.by_gh(), 0, "{point}");
}

#[test]
fn a_stop_at_any_point_opens_one_and_sends_each_result_once() {
    // The queue runs five copies together. Seven Hosts per copy can starve the first
    // send before it reaches the stop. Run one first send and one repair at a time.
    std::thread::scope(|all| {
        all.spawn(|| {
            for point in [
                "create ready",
                "create recorded",
                "kind asked",
                "sending ended",
            ] {
                stops(point, false);
            }
        });
        for point in ["create ready", "create recorded", "sending ended"] {
            stops(point, true);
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

/// Between Orchard's look at the draft and the push there are more looks, which can take minutes.
#[test]
fn no_repair_goes_onto_one_that_became_ready_before_the_push() {
    let (desk, orchard, project, hold) = held("create pushes");
    let task = drafts(&orchard, &project, "Alarms");
    let first = has(&desk, &orchard, &task, &hands_in(&orchard, &task));
    send_back(&orchard, &task, "Quieter.");
    hold.on();
    orchard.resume(&task, "Implement");
    result(&orchard, &task);
    hold.until_there();
    at_github(&desk, |one| one["draft"] = false.into());
    hold.go_on();
    until("the task says why", || {
        let now = orchard.task(&task).to_string();
        now.contains("is no draft any more, and nobody accepted this commit yet")
    });
    assert_eq!(desk.head(text(&first["branch"])), first["commit"]);
}

/// A no holds for its own change, so the owner can still let Orchard open the others with another version of
/// the design.
#[test]
fn a_no_to_one_change_leaves_the_yes_to_drafts_of_the_others() {
    let (desk, orchard, project) = begun(Orchard::start);
    let id = orchard.draft_task(&project, "Quiet hours", SMALL_CHANGE, TWO_CHANGES);
    let mut body = with_id(&approval(&orchard.task(&id)));
    body["changes"] = read_changes(&orchard.task(&id));
    orchard.tap(&approve(&id), &body);
    hands_in(&orchard, &id);
    let says_no = |change: i64| {
        // The one who built it asked for it.
        let step = format!(
            "SELECT id FROM phases WHERE task='{id}' AND line='{id}-{change}' AND name='Implement'"
        );
        let step = desk.place.rows(&step).remove(0);
        desk.place.rows(&format!(
            "INSERT OR IGNORE INTO workers(space,phase,generation,state,automatic,own_logins,stopped)
            VALUES ('home','{step}',1,'fenced',0,0,1) RETURNING phase"
        ));
        desk.place.rows(&format!(
            "INSERT INTO create_wishes(space,id,task,line,phase,generation,by,input,why,how,state,turn,at,
                ended_by,ended_at)
            SELECT p.space,'no-{change}',p.task,'{id}-{change}',p.id,1,'agent','{{}}','','','declined',1,1,
                'drew',1 FROM phases p WHERE p.id='{step}' RETURNING id"
        ));
    };
    let writes = |design: &str| {
        let number = orchard.task(&id)["design"]["latest"]["number"].clone();
        let new = json!({ "text": design, "after": number });
        orchard.tap(&format!("/api/tasks/{id}/design"), &new);
    };
    says_no(1);
    writes(&TWO_CHANGES.replace("nothing rings", "no bell rings"));
    let may = orchard.get(&may_draft(&id));
    assert!(may["says"].is_string(), "{may:#}");
    says_no(2);
    let why = orchard.get(&may_draft(&id))["why"].clone();
    assert!(text(&why).starts_with("You said no to"), "{why}");
    writes(&format!(
        "{TWO_CHANGES}\n```change\nname: mail\ntitle: Quiet hours in the mail\nstands on: nothing\n```\n"
    ));
    let may = orchard.get(&may_draft(&id));
    assert!(may["says"].is_string(), "one more is new: {may:#}");
}

/// The owner's yes is given and still at work when they add the pull request to another task too. Nothing names
/// later what the rule of that task does, so this link does.
#[test]
fn a_link_while_the_draft_ends_names_what_acts() {
    let (desk, orchard, project, hold) = held("a kind did it");
    let task = drafts(&orchard, &project, "Alarms");
    let sent = has(&desk, &orchard, &task, &hands_in(&orchard, &task));
    let other = orchard.add_task(&project, "Beside it");
    let mut rule = rule_by_itself(&orchard, "merge");
    rule["taskId"] = other.clone().into();
    orchard.tap(&format!("/api/projects/{project}/rules"), &rule);
    let would = || {
        let would = format!("/api/artifacts/would?task={other}&kind={KIND}&theirs=node-7");
        orchard.get(&would)["byItself"].clone()
    };
    assert_eq!(would(), json!([]), "the yes is still to come");

    let at = format!("/api/artifacts/{}", text(&sent["artifactId"]));
    let now = orchard.tap(&format!("{at}/look"), &json!({}));
    let mut can = now["can"].as_array().unwrap().iter();
    let ready = can.find(|one| one["name"] == "ready").unwrap();
    let yes = json!({ "action": "ready", "input": [], "version": now["version"],
        "reading": now["reading"], "shown": ready["shown"], "byItself": [] });
    let link = |names: &Value| {
        let new = json!({ "kindId": KIND, "theirs": "node-7", "taskId": other, "role": "Mine too",
            "wants": [], "byItself": names });
        orchard.try_tap("/api/artifacts", &with_id(&new)).unwrap()
    };
    hold.on();
    std::thread::scope(|scope| {
        let ends = scope.spawn(|| orchard.tap(&format!("{at}/act"), &yes));
        hold.until_there();
        let names = would();
        assert_eq!(names[0]["action"], "merge", "{names}");
        assert_eq!(link(&json!([])).0, 409, "the owner did not read that");
        // It is saved at once, and answered when nobody is at the artifact any more.
        let links = scope.spawn(move || link(&names));
        until("it is linked", || {
            let all = orchard.get(&at)["links"].clone();
            let mut all = all.as_array().unwrap().iter();
            all.any(|one| one["taskId"] == *other && one["confirmed"] == true)
        });
        assert_eq!(desk.merges(), 0);
        hold.go_on();
        assert_eq!(links.join().unwrap().0, 200);
        assert_eq!(ends.join().unwrap()["state"], "did");
    });
    until("the rule that they read acts", || desk.merges() == 1);
}

fn only_accept(orchard: &Orchard, task: &str) {
    let now = orchard.until(task, "Implement", checks_ended);
    let (path, body) = decide(&now, "Implement", "only_accept");
    orchard.tap(&path, &body);
}

fn only_accept_at(point: &str) {
    let (desk, orchard, project, hold) = held(point);
    let task = drafts(&orchard, &project, "Alarms");
    hold.on();
    hands_in(&orchard, &task);
    hold.until_there();
    only_accept(&orchard, &task);
    hold.go_on();
    if point != "create chosen" {
        assert_eq!(ended(&orchard, &task, 1)["state"], "half", "{point}");
    }
    stays_so(&orchard, &desk, &task);
    if point != "create opens" {
        nothing_left(&desk);
    }
    assert!(orchard.task(&task)["drafts"].is_null(), "{point}");
}

#[test]
fn only_accept_stops_a_draft_before_recording_it() {
    only_accept_at("create chosen");
}

#[test]
fn only_accept_stops_a_recorded_draft_before_pushing() {
    only_accept_at("create pushes");
}

#[test]
fn only_accept_stops_a_pushed_draft_before_opening() {
    only_accept_at("create opens");
}

#[test]
fn only_accept_ends_a_draft_right_given_during_a_pause() {
    let (desk, orchard, project) = begun(Orchard::start);
    pause(&orchard, &project);
    let task = drafts(&orchard, &project, "Alarms");
    let now = orchard.until(&task, "Implement", |phase| phase["baseCommit"].is_string());
    let (path, mut body) = start(&now, "Implement");
    body["pause"] = orchard.get(&format!("/api/projects/{project}/pause"))["newest"].clone();
    body["pace"] = now["pace"].clone();
    orchard.tap(&path, &body);
    result(&orchard, &task);
    only_accept(&orchard, &task);
    go_on(&orchard, &project);
    stays_so(&orchard, &desk, &task);
    nothing_left(&desk);
    assert!(orchard.task(&task)["drafts"].is_null());
}

#[test]
fn a_draft_after_a_design_retries_from_where_building_began() {
    let (desk, orchard, project) = begun(Orchard::start);
    let task = orchard.draft_task(&project, "Alarms", BUILD_A_CHANGE, "Quiet at night.");
    let (path, body) = accepting(&orchard.task(&task));
    orchard.tap(&path, &body);
    let mine = json!({ "after": 1, "text": DESIGN, "isDesign": true, "accepted": 1 });
    orchard.tap(&format!("/api/tasks/{task}/design"), &mine);
    let mut body = yes(&orchard, &task);
    body["withoutReview"] = true.into();
    orchard.tap(&approve(&task), &body);
    orchard.stop();
    let orchard = Orchard::start_and_die_at(&desk.place, Some("create recorded"));
    orchard.start_phase(&task, "Implement");
    orchard.died();
    desk.set("waited", true);
    let waited = desk.github.join("waited");
    let orchard = Orchard::start_as(
        &desk.place,
        Some(("ORCHARD_WAITED", waited.to_str().unwrap())),
    );
    has(&desk, &orchard, &task, &result(&orchard, &task));
    assert_eq!(desk.read("opened"), "7\n");
}

/// The draft of a change goes on top of the one below, so it waits until that one is there. The owner opens
/// that one, and nobody has to say anything about the other. Once it is closed, nothing brings its work along.
#[test]
fn the_draft_of_a_change_comes_after_the_one_that_it_stands_on() {
    let (desk, orchard, project) = begun(Orchard::start);
    desk.set("kind-counts", true);
    desk.set("kind-refuses", true);
    let id = orchard.draft_task(&project, "Quiet hours", SMALL_CHANGE, TWO_CHANGES);
    let mut body = yes(&orchard, &id);
    body["changes"] = read_changes(&orchard.task(&id));
    orchard.tap(&approve(&id), &body);
    let page = |orchard: &Orchard, change: usize| of(&orchard.task(&id), change);
    let change = |orchard: &Orchard, change: usize| orchard.task(&id)["changes"][change].clone();
    let has = |orchard: &Orchard, at: usize, name: &str| {
        until("it has a result and its checks ended", || {
            let now = page(orchard, at);
            let now = phase(&now, name);
            let ended = |one: &Value| one["state"] == "pass" || one["state"] == "fail";
            now["status"] == "result" && now["checks"].as_array().unwrap().iter().all(ended)
        });
        page(orchard, at)
    };
    let works = |orchard: &Orchard, at: usize, name: &str| {
        let (path, body) = start(&page(orchard, at), name);
        orchard.tap(&path, &body);
        has(orchard, at, name)
    };

    // GitHub does not take the first one.
    for name in ["Implement", "Verify", "Review"] {
        let now = works(&orchard, 0, name);
        if name == "Implement" {
            until("it was refused", || {
                change(&orchard, 0)["pullRequest"]["state"] == "half"
            });
        }
        let (path, mut body) = decide(&now, name, "accept");
        body["despiteChecks"] = true.into();
        orchard.tap(&path, &body);
    }
    let first = change(&orchard, 0)["pullRequest"].clone();
    let implement = works(&orchard, 1, "Implement");
    sleep(Duration::from_millis(1500));
    assert_eq!(desk.branches(), 1, "the second one waits");
    let waits = change(&orchard, 1);
    assert!(waits["pullRequest"].is_null(), "{waits:#}");
    assert!(
        waits["wish"].is_null(),
        "there is nothing to decide: {waits:#}"
    );

    desk.set("kind-refuses", false);
    let finish =
        json!({ "shown": change(&orchard, 0)["pullRequest"]["shown"], "requestId": new_id() });
    orchard.tap(&format!("{}/finish", pull_request(&id)), &finish);
    until("both are open", || {
        (0..2).all(|at| change(&orchard, at)["pullRequest"]["state"] == "opened")
    });
    let [low, high] = [0, 1].map(|at| change(&orchard, at)["pullRequest"].clone());
    assert_eq!((&low["number"], &high["number"]), (&json!(7), &json!(8)));
    assert_eq!(high["beforeYes"], true, "{high:#}");
    assert_eq!(
        high["work"],
        phase(&implement, "Implement")["result"]["commit"]
    );
    let parent = |sent: &Value| {
        let of = format!("{}^", text(&sent["commit"]));
        git(&desk.there, &["rev-parse", &of]).trim().to_owned()
    };
    assert_eq!(parent(&high), text(&low["commit"]));
    assert_eq!(first["branch"], low["branch"]);
    let asked = desk.asked("create");
    let says = text(&asked.last().unwrap()["input"]["text"]);
    assert!(
        says.starts_with("It stands on #7. Merge that one first."),
        "{says}"
    );

    // The base branch goes on. That one can only come in once the first change is part of it.
    let mine = desk.place.path("mine");
    let (from, to) = (desk.there.to_str().unwrap(), mine.to_str().unwrap());
    desk.place.git(&["clone", "--quiet", from, to]);
    fs::write(mine.join("other.txt"), "Of others").unwrap();
    git(&mine, &["add", "other.txt"]);
    git(&mine, &["commit", "--quiet", "-m", "Of others"]);
    git(&mine, &["push", "--quiet", "origin", "HEAD:main"]);
    let main = git(&mine, &["rev-parse", "HEAD"]).trim().to_owned();
    let now = page(&orchard, 1);
    let (path, mut back) = decide(&now, "Implement", "send_back");
    back["note"] = "Quieter.".into();
    orchard.tap(&path, &back);
    let (path, mut body) = resume(&page(&orchard, 1), "Implement");
    body["newerBase"] = main.into();
    let (code, why) = orchard.refused(&path, &body);
    assert_eq!(code, 422, "{why}");
    assert!(why.contains("which is not merged yet"), "{why}");
    until("the newer base is known", || {
        phase(&page(&orchard, 0), "Implement")["baseMoved"] == true
    });
    let now = page(&orchard, 1);
    let begins = phase(&now, "Implement");
    assert_ne!(begins["baseMoved"], true, "it is not on that branch");
    assert!(begins["newerBase"].is_null(), "{begins:#}");
    orchard.stop();

    // Somebody closes the first one.
    let all: Value = serde_json::from_str(&desk.read("all")).unwrap();
    let mut all = all.as_array().unwrap().clone();
    all[0]["state"] = "closed".into();
    fs::write(desk.github.join("all"), json!(all).to_string()).unwrap();
    for one in &all {
        let file = desk.github.join(one["number"].to_string());
        fs::write(file, json!([one]).to_string()).unwrap();
    }
    let orchard = Orchard::start(&desk.place);
    until("it is seen", || {
        change(&orchard, 0)["pullRequest"]["stands"] == "closed"
    });
    let (path, body) = resume(&page(&orchard, 1), "Implement");
    orchard.tap(&path, &body);
    has(&orchard, 1, "Implement");
    until("the task says why", || {
        !change(&orchard, 1)["wish"]["problem"].is_null()
    });
    let wish = change(&orchard, 1)["wish"].clone();
    assert!(
        text(&wish["problem"]).contains("pull request #7 of that one was closed"),
        "{wish:#}"
    );
    assert_eq!(desk.head(text(&high["branch"])), high["commit"]);
}
