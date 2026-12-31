// Guards rights, tap, data: one tap makes and starts all of it or nothing
// Runs with: rights
// In Orchard: no, A local port
//! The owner says what they want from a project that is not there yet, or that has no Lead. One tap
//! makes its folder, chooses its Lead and starts it with their words, or does nothing of this. Never
//! twice, never over something, and in a demo never outside of its own folder.

mod program;

use std::{
    fs,
    path::{Path, PathBuf},
    thread,
    time::{Duration, Instant},
};

use program::*;
use serde_json::{Value, json};

const WISH: &str = "Build me a recipe box";
const LEAD: &str = r#"
call get_brief {}
call take_messages {}
call reply_to_owner {"answers": "$last:n", "text": "What do you cook?"}
call finish {"note": "Asked"}
finish
"#;

/// An Orchard with one project, beside whose folder the next one goes.
fn begins(place: &Place) -> (Orchard, String) {
    place.script("lead", LEAD);
    let orchard = Orchard::start(place);
    let project = orchard.add_project_with(place, &json!([]));
    (orchard, project)
}

/// The folder that the page shows for this name.
fn free(orchard: &Orchard, name: &str) -> PathBuf {
    let shown = orchard.get(&format!(
        "/api/new-folder?name={}",
        name.replace(' ', "%20")
    ));
    text(&shown["path"]).into()
}

/// The tap that makes a project in this folder. With the same `id` it is the same tap.
fn fresh(orchard: &Orchard, folder: &Path) -> Value {
    with(orchard, folder, STAND_IN)
}

fn with(orchard: &Orchard, folder: &Path, account: &str) -> Value {
    json!({
        "requestId": new_id(), "project": { "name": "Recipe box", "folder": folder },
        "text": WISH, "accountId": account, "signedIn": orchard.signed_in(account),
    })
}

fn named(orchard: &Orchard, folder: &Path) -> Vec<Value> {
    let all = orchard.get("/api/projects");
    let all = all.as_array().unwrap().iter();
    let at = |one: &&Value| Path::new(text(&one["repo"])) == folder;
    all.filter(at).cloned().collect()
}

/// What the owner and the Lead wrote, once it answered.
fn answered(orchard: &Orchard, project: &str) -> Vec<(String, String)> {
    let path = format!("/api/projects/{project}/lead/messages");
    let began = Instant::now();
    loop {
        let all = orchard.get(&path);
        let all = all.as_array().unwrap().iter();
        let said = |one: &Value| (text(&one["from"]).to_owned(), text(&one["text"]).to_owned());
        let talk: Vec<_> = all.map(said).collect();
        if talk.iter().any(|(from, _)| from == "lead") {
            return talk;
        }
        assert!(began.elapsed().as_secs() < 30, "no answer: {talk:?}");
        thread::sleep(Duration::from_millis(40));
    }
}

fn whole_talk() -> Vec<(String, String)> {
    let pair = |from: &str, says: &str| (from.to_owned(), says.to_owned());
    vec![pair("owner", WISH), pair("lead", "What do you cook?")]
}

/// Everything beside the first project, so that nothing half made can hide there.
fn beside(folder: &Path) -> Vec<String> {
    let all = fs::read_dir(folder.parent().unwrap()).unwrap();
    let names = all.map(|one| one.unwrap().file_name().into_string().unwrap());
    let mut new: Vec<_> = names.filter(|name| name.contains("recipe")).collect();
    new.sort();
    new
}

#[test]
fn one_tap_makes_a_project_whose_lead_reads_the_words() {
    let place = Place::new();
    let (orchard, first) = begins(&place);
    let folder = free(&orchard, "Recipe box!");
    assert_eq!(
        folder.parent(),
        place.repo().canonicalize().unwrap().parent()
    );
    assert_eq!(folder.file_name().unwrap(), "recipe-box");
    assert!(!folder.exists(), "looking makes nothing");

    let mut tap = fresh(&orchard, &folder);
    tap["newInitiative"] = json!({
        "name": "Cook more", "goal": "We cook at home.", "reachedWhen": "Five evenings of seven.",
    });
    let made = orchard.tap("/api/beginnings", &tap);
    let id = text(&made["projectId"]);
    assert_eq!(git(&folder, &["symbolic-ref", "--short", "HEAD"]), "main");
    assert_eq!(git(&folder, &["log", "--format=%s"]), "Start");
    assert_eq!(git(&folder, &["status", "--porcelain"]), "");
    assert_eq!(git(&folder, &["remote"]), "");
    assert_eq!(answered(&orchard, id), whole_talk());
    let shown = named(&orchard, &folder).remove(0);
    assert_eq!(
        (&shown["name"], &shown["id"], &shown["lead"]["accountId"]),
        (&json!("Recipe box"), &json!(id), &json!(STAND_IN))
    );
    assert_eq!(shown["lead"]["startsItself"], false, "only a tap starts it");
    let aims = orchard.get("/api/initiatives");
    assert_eq!(aims[0]["name"], "Cook more");
    let told = orchard.get(&format!("/api/projects/{id}/lead/messages"));
    assert_eq!(told[0]["initiative"]["initiativeId"], aims[0]["id"]);
    assert_eq!(made["initiativeId"], aims[0]["id"]);

    // Its answer got lost, so the page sends the very same tap again.
    assert_eq!(orchard.tap("/api/beginnings", &tap), made);
    assert_eq!(orchard.get("/api/initiatives"), aims);
    assert_eq!(named(&orchard, &folder).len(), 1);
    assert_eq!(answered(&orchard, id), whole_talk());
    assert_eq!(beside(&folder), ["recipe-box"]);
    // Another tap finds something there, and so does the page.
    let (status, why) = orchard.refused("/api/beginnings", &fresh(&orchard, &folder));
    assert!(
        status == 422 && why.contains("already something"),
        "{status} {why}"
    );
    assert_eq!(
        free(&orchard, "Recipe box").file_name().unwrap(),
        "recipe-box-2"
    );

    // The project that was there gets its Lead the same way, and only its first one.
    let begin = json!({
        "projectId": first, "text": WISH, "accountId": STAND_IN,
        "signedIn": orchard.signed_in(STAND_IN),
    });
    orchard.tap("/api/beginnings", &begin);
    assert_eq!(answered(&orchard, &first), whole_talk());
    let (status, why) = orchard.refused("/api/beginnings", &begin);
    assert!(
        status == 409 && why.contains("has a Lead by now"),
        "{status} {why}"
    );
    assert_eq!(answered(&orchard, &first), whole_talk());
    orchard.stop();
}

/// With a Lead that is there already the same holds: one tap, or nothing of it.
#[test]
fn an_initiative_and_the_words_for_its_lead_are_made_together_or_not_at_all() {
    let place = Place::new();
    let (orchard, project) = begins(&place);
    orchard.allow_spending();
    let lead = json!({ "accountId": STAND_IN, "startsItself": false });
    orchard.tap(&format!("/api/projects/{project}/lead"), &lead);
    let path = format!("/api/projects/{project}/lead/messages");
    let tap = json!({
        "requestId": new_id(), "text": WISH, "accountId": STAND_IN,
        "signedIn": orchard.signed_in(STAND_IN), "generation": 0, "working": false, "newest": 0,
        "newInitiative": { "name": "Recipe box", "goal": WISH, "reachedWhen": "" },
    });
    let with = |more: Value| {
        let mut other = tap.clone();
        other["requestId"] = json!(new_id());
        for (key, value) in more.as_object().unwrap() {
            other[key] = value.clone();
        }
        other
    };
    let aim = |name: &str, day: &str| json!({ "name": name, "goal": "", "reachedWhen": "", "wantedBy": day });
    for (more, status, says) in [
        (json!({ "initiative": "i-1" }), 400, "Not both"),
        (json!({ "text": null }), 400, "Say what the Lead should do"),
        (json!({ "text": " " }), 400, "empty"),
        (
            json!({ "newInitiative": aim(" ", "2027-03-01") }),
            400,
            "The name is empty",
        ),
        (
            json!({ "newInitiative": aim("Box", "2027-02-30") }),
            400,
            "This day does not exist",
        ),
        (json!({ "signedIn": "somebody else" }), 409, ""),
        (json!({ "newest": 1 }), 409, ""),
        (json!({ "draft": 9 }), 409, ""),
    ] {
        let (was, why) = orchard.refused(&path, &with(more.clone()));
        assert!(was == status && why.contains(says), "{more}: {was} {why}");
    }
    assert_eq!(orchard.get("/api/initiatives"), json!([]));
    assert_eq!(orchard.get(&path), json!([]));
    assert_eq!(orchard.get("/api/projects")[0]["lead"]["run"], json!(null));

    let told = orchard.tap(&path, &tap);
    let made = orchard.get("/api/initiatives");
    assert_eq!(
        (&made[0]["name"], &made[0]["goal"], &made[0]["projectId"]),
        (&json!("Recipe box"), &json!(WISH), &json!(project))
    );
    assert_eq!(told[0]["initiative"]["initiativeId"], made[0]["id"]);
    // The very same tap again, and the same words from another window that has not seen them.
    assert_eq!(orchard.tap(&path, &tap)[0]["n"], told[0]["n"]);
    assert_eq!(orchard.refused(&path, &with(json!({}))).0, 409);
    assert_eq!(answered(&orchard, &project), whole_talk());
    let after = orchard.get("/api/initiatives");
    assert_eq!(
        (after.as_array().unwrap().len(), &after[0]["id"]),
        (1, &made[0]["id"])
    );
    orchard.stop();
}

/// Whatever is there stays as it is, and what the tap made goes with it.
#[test]
fn a_refused_tap_leaves_nothing_behind() {
    let place = Place::new();
    let (orchard, first) = begins(&place);
    let folder = free(&orchard, "Recipe box");
    let count = "SELECT count(*) || ' ' || (SELECT count(*) FROM lead_messages) FROM projects";
    let before = place.rows(count);
    let refused = |tap: &Value, says: &str| {
        let (_, why) = orchard.refused("/api/beginnings", tap);
        assert!(why.contains(says), "{says}: {why}");
        assert_eq!(place.rows(count), before, "{says}");
    };
    // This one is found out only once the folder is there.
    let mut gone = fresh(&orchard, &folder);
    gone["draft"] = json!(99);
    refused(&gone, "");
    assert_eq!(beside(&folder), Vec::<String>::new());

    let mut nothing = fresh(&orchard, &folder);
    nothing.as_object_mut().unwrap().remove("text");
    refused(&nothing, "Say what you want");
    let mut both = fresh(&orchard, &folder);
    both["projectId"] = json!(first);
    refused(&both, "Not both");
    let mut unnamed = fresh(&orchard, &folder);
    unnamed["project"]["name"] = json!(" ");
    refused(&unnamed, "");
    refused(&fresh(&orchard, Path::new("recipes")), "full path");
    refused(
        &fresh(&orchard, &folder.join("in/there")),
        "There is no folder",
    );
    assert_eq!(beside(&folder), Vec::<String>::new());

    // An empty folder is something too, and so is a link that leads nowhere.
    fs::create_dir(&folder).unwrap();
    refused(&fresh(&orchard, &folder), "already something");
    assert_eq!(fs::read_dir(&folder).unwrap().count(), 0);
    fs::write(folder.join("soup.txt"), "Mine").unwrap();
    refused(&fresh(&orchard, &folder), "already something");
    assert_eq!(fs::read_dir(&folder).unwrap().count(), 1);
    let link = folder.with_file_name("recipe-link");
    std::os::unix::fs::symlink("/nowhere", &link).unwrap();
    refused(&fresh(&orchard, &link), "already something");
    assert_eq!(beside(&folder), ["recipe-box", "recipe-link"]);
    orchard.stop();
}

fn archiving(card: &Value) -> Value {
    json!({
        "requestId": new_id(), "newest": card["newest"], "openTasks": card["openTasks"],
        "stops": [], "pullRequests": [], "waitedForBy": [],
    })
}

/// The folder of a project can be gone for now, as on a disk that is not here. Another repository at that
/// place would pass for its own.
#[test]
fn no_project_begins_at_the_place_of_another_one() {
    let place = Place::new();
    let (orchard, _) = begins(&place);
    let folder = free(&orchard, "Recipe box");
    let made = orchard.tap("/api/beginnings", &fresh(&orchard, &folder));
    answered(&orchard, text(&made["projectId"]));
    let away = folder.with_file_name("elsewhere");
    fs::rename(&folder, &away).unwrap();
    let next = folder.with_file_name("recipe-box-2");
    let refused = |tap: &Value| {
        assert_eq!(free(&orchard, "Recipe box"), next);
        let (status, why) = orchard.refused("/api/beginnings", tap);
        assert!(
            status == 422 && why.contains("the place of the project Recipe box"),
            "{status} {why}"
        );
        assert_eq!(beside(&folder), Vec::<String>::new());
    };
    refused(&fresh(&orchard, &folder));
    // Also once it is archived, because it can come back.
    let path = format!("/api/projects/{}/archive", text(&made["projectId"]));
    let began = Instant::now();
    // Its Lead can still be stopping.
    while orchard
        .try_tap(&path, &archiving(&orchard.get(&path)))
        .is_none_or(|(status, _)| status != 200)
    {
        assert!(began.elapsed().as_secs() < 30, "it is still there");
        thread::sleep(Duration::from_millis(40));
    }
    refused(&fresh(&orchard, &folder));
    fs::rename(&away, &folder).unwrap();
    orchard.stop();
}

#[test]
fn two_windows_at_once_make_one_project() {
    let place = Place::new();
    let (orchard, _) = begins(&place);
    let folder = free(&orchard, "Recipe box");
    let taps = [fresh(&orchard, &folder), fresh(&orchard, &folder)];
    let mut told: Vec<_> = thread::scope(|scope| {
        let taps = taps.each_ref().map(|tap| {
            let orchard = &orchard;
            scope.spawn(move || orchard.try_tap("/api/beginnings", tap).unwrap().0)
        });
        taps.map(|tap| tap.join().unwrap()).into()
    });
    told.sort_unstable();
    assert_eq!(told, [200, 422]);
    let made = named(&orchard, &folder);
    assert_eq!(made.len(), 1);
    assert_eq!(answered(&orchard, text(&made[0]["id"])), whole_talk());
    assert_eq!(beside(&folder), ["recipe-box"]);
    orchard.stop();
}

/// The Host dies between the folder and the project, or right after both. The owner taps again, and
/// all of it is there once.
#[test]
fn a_tap_that_the_host_did_not_survive_is_finished_by_the_same_tap() {
    for (point, is_made) in [("folder made", false), ("lead started", true)] {
        let place = Place::new();
        let (orchard, _) = begins(&place);
        let folder = free(&orchard, "Recipe box");
        let tap = fresh(&orchard, &folder);
        orchard.stop();
        let orchard = Orchard::start_and_die_at(&place, Some(point));
        assert_eq!(orchard.try_tap("/api/beginnings", &tap), None, "{point}");
        orchard.died();
        assert!(folder.join(".git").is_dir(), "{point}");

        let orchard = Orchard::start(&place);
        assert_eq!(
            named(&orchard, &folder).len(),
            usize::from(is_made),
            "{point}"
        );
        // Only that tap knows the folder as its own.
        let (status, _) = orchard.refused("/api/beginnings", &fresh(&orchard, &folder));
        assert_eq!(status, 422, "{point}");
        let made = orchard.tap("/api/beginnings", &tap);
        assert_eq!(named(&orchard, &folder).len(), 1, "{point}");
        assert_eq!(beside(&folder), ["recipe-box"], "{point}");
        let id = text(&made["projectId"]);
        let owner = |project: &str| {
            let talk = orchard.get(&format!("/api/projects/{project}/lead/messages"));
            let talk = talk.as_array().unwrap().iter();
            talk.filter(|one| one["from"] == "owner").count()
        };
        assert_eq!(owner(id), 1, "{point}");
        orchard.stop();
    }
}

/// A demo is for trying things, so a new project works there too, but only in the demo's own folder.
#[test]
fn a_demo_makes_projects_only_in_its_own_folder() {
    let temporary = tempfile::tempdir().unwrap();
    let elsewhere = tempfile::tempdir().unwrap();
    let orchard = Orchard::demo_in(temporary.path());
    let project = orchard.get("/api/projects")[0].clone();
    let own = Path::new(text(&project["repo"]))
        .parent()
        .unwrap()
        .to_owned();
    let folder = free(&orchard, "Recipe box");
    assert_eq!(folder, own.join("recipe-box"));
    let account = text(&project["lead"]["accountId"]).to_owned();
    let tap = |folder: &Path| with(&orchard, folder, &account);
    let outside = elsewhere.path().canonicalize().unwrap().join("recipe-box");
    for no in [&outside, &own.join("../recipe-box")] {
        let (status, why) = orchard.refused("/api/beginnings", &tap(no));
        assert!(status == 422 && why.contains("demo"), "{status} {why}");
        assert!(!no.exists());
    }
    let made = orchard.tap("/api/beginnings", &tap(&folder));
    assert_eq!(named(&orchard, &folder)[0]["id"], made["projectId"]);
    assert_eq!(fs::read_dir(elsewhere.path()).unwrap().count(), 0);
    orchard.stop();
}

#[test]
fn an_empty_project_needs_no_start_and_its_receipt_outlives_the_folder() {
    let place = Place::new();
    let orchard = Orchard::start(&place);
    let folder = place.path("empty");
    let path = "/api/new-folder";
    let tap = json!({"requestId": new_id(), "name": "Bells", "folder": folder});
    let mut bad = tap.clone();
    bad["name"] = json!("  ");
    assert_eq!(orchard.refused(path, &bad).0, 400);
    assert!(!folder.exists());
    bad["name"] = json!("Bells");
    bad["folder"] = json!(place.repo());
    let before = place.untouched_part();
    assert!(orchard.refused(path, &bad).1.contains("already something"));
    place.assert_untouched(&before);
    let project = orchard.tap(path, &tap);
    assert!(project.get("lead").is_none());
    assert_eq!(project["repo"], json!(folder));
    assert_eq!(project["base"], "main");
    assert_eq!(git(&folder, &["remote"]), "");
    assert_eq!(git(&folder, &["symbolic-ref", "--short", "HEAD"]), "main");
    fs::rename(&folder, place.path("away")).unwrap();
    assert_eq!(orchard.tap(path, &tap)["id"], project["id"]);
    assert!(!folder.exists());
    assert_eq!(named(&orchard, &folder).len(), 1);
    assert_eq!(orchard.refused(path, &bad).0, 400);
    orchard.stop();
}

#[test]
fn connecting_a_checkout_and_starting_its_lead_is_one_tap() {
    let place = Place::new();
    place.script("lead", LEAD);
    let orchard = Orchard::start(&place);
    let repo = place.repo();
    let before = place.untouched_part();
    let path = "/api/beginnings";
    let mut tap = fresh(&orchard, &repo);
    let checks = json!([{"name": "Test", "command": ["true"]}]);
    tap["project"]["checkout"] =
        json!({"git": repo.join(".git"), "base": "main", "checks": checks});
    let mut stale = tap.clone();
    stale["project"]["checkout"]["git"] = json!(place.path("other"));
    assert_eq!(orchard.refused(path, &stale).0, 409);
    let mut missing = tap.clone();
    missing["project"]["checkout"]["base"] = json!("missing");
    assert_eq!(orchard.refused(path, &missing).0, 400);
    let mut gone = tap.clone();
    gone["thread"] = json!({"threadId":"h999", "newest": 1});
    orchard.refused(path, &gone);
    assert!(named(&orchard, &repo).is_empty());
    place.assert_untouched(&before);
    let made = orchard.tap(path, &tap);
    let id = text(&made["projectId"]);
    assert_eq!(answered(&orchard, id), whole_talk());
    assert_eq!(named(&orchard, &repo)[0]["checks"], checks);
    let mut duplicate = tap.clone();
    duplicate["requestId"] = json!(new_id());
    assert!(orchard.refused(path, &duplicate).1.contains("already uses"));
    assert_eq!(named(&orchard, &repo).len(), 1);
    place.assert_untouched(&before);
    fs::rename(&repo, place.path("away")).unwrap();
    assert_eq!(orchard.tap(path, &tap), made);
    assert_eq!(orchard.refused(path, &missing).0, 400);
    assert_eq!(orchard.refused(path, &fresh(&orchard, &repo)).0, 422);
    assert!(!repo.exists());
    orchard.stop();
}
