// Guards rights, tap, data: no phase starts before what it waits for, and no work is lost on the way
// Runs with: slow start
// In Orchard: no, A local port, and to start a sandbox for a project's checks
//! One task builds on another one, from waiting to a complete initiative. The real program, git and
//! the owner's repository. The agents follow scripts, and the owner merges by hand, as they would.

mod program;
mod sending;

use std::{
    collections::BTreeSet,
    path::{Path, PathBuf},
    thread::sleep,
    time::{Duration, Instant},
};

use orchard_store::{SendingState, Stood, Store, There};
use program::*;
use sending::*;
use serde_json::{Value, json};

fn waits_for(orchard: &Orchard, task: &str, other: &str) {
    waits_for_all(orchard, task, &[other]);
}

fn waits_for_all(orchard: &Orchard, task: &str, others: &[&str]) {
    let version = orchard.task(task)["plan"]["version"].clone();
    let wait = |on| json!({ "on": on, "step": "phase", "phase": "Implement", "until": "merged" });
    let waits: Vec<_> = others.iter().map(wait).collect();
    let plan = json!({ "version": version, "waits": waits });
    orchard.tap(&format!("/api/tasks/{task}/waits"), &plan);
}

/// Waits until the branch of the accepted work is in the owner's repository.
fn branch_of(orchard: &Orchard, place: &Place, task: &str) -> String {
    let task = orchard.until(task, "Implement", |phase| {
        phase["delivery"]["state"] == "delivered"
    });
    let branch = text(&phase(&task, "Implement")["branch"]).to_owned();
    assert!(!place.git(&["branch", "--list", &branch]).is_empty());
    branch
}

/// Taps Start with what is on screen each time, until it is accepted. If it never is, this says why
/// the last tap was refused.
fn until_it_starts(orchard: &Orchard, what: &str, task: &str) {
    let began = Instant::now();
    loop {
        let page = orchard.task(task);
        let (path, body) = start(&page, "Implement");
        let (status, answer) = orchard.try_tap(&path, &body).expect("Orchard answers");
        if status == 200 {
            return;
        }
        assert!(
            began.elapsed() < Duration::from_secs(30),
            "{what}: refused with {status} {answer} after {:?}. POST {path} {body}. Base problem: {}. Waits: {}",
            began.elapsed(),
            phase(&page, "Implement")["baseProblem"],
            page["plan"]["waits"]
        );
        sleep(Duration::from_millis(40));
    }
}

fn texts(news: &Value) -> Vec<&str> {
    news.as_array()
        .unwrap()
        .iter()
        .map(|one| text(&one["text"]))
        .collect()
}

#[test]
fn a_task_waits_for_a_merge_and_its_initiative_ends() {
    let place = Place::new();
    scripts(&place);
    let orchard = Orchard::start(&place);
    let project = orchard.add_project_with(&place, &json!([]));
    let [alarms, bells, chimes] =
        ["Alarms", "Bells", "Chimes"].map(|title| orchard.add_task(&project, title));
    let new = json!({ "name": "Nights", "goal": "Quiet.", "reachedWhen": "Nothing rings." });
    let made = orchard.tap(&format!("/api/projects/{project}/initiatives"), &new);
    let it = format!("/api/initiatives/{}", text(&made["id"]));
    for task in [&alarms, &bells, &chimes] {
        let to = json!({ "initiativeId": made["id"] });
        orchard.tap(&format!("/api/tasks/{task}/initiative"), &to);
    }
    waits_for(&orchard, &bells, &alarms);
    waits_for(&orchard, &chimes, &bells);

    // Accepted is not merged, and a start asks the repository itself.
    orchard.accept_all(&alarms);
    let branch = branch_of(&orchard, &place, &alarms);
    let (path, body) = start(&orchard.task(&bells), "Implement");
    let (_, why) = orchard.refused(&path, &body);
    assert_eq!(why, "This phase still waits for another task.");
    let shown = orchard.task(&bells);
    let says = text(&phase(&shown, "Implement")["blockedBy"]);
    assert!(
        says.starts_with("Implement waits until “Alarms” is merged."),
        "{says}"
    );

    // The Host dies, and the owner merges meanwhile. The next one sees it by itself and says so.
    orchard.signal("-9");
    orchard.died();
    place.git(&["merge", "--quiet", "--no-ff", "-m", "Alarms", &branch]);
    let orchard = Orchard::start(&place);
    until("the merge is seen", || {
        orchard.task(&alarms)["stage"] == "done"
    });
    let news = orchard.get("/api/news");
    let freed = "“Alarms” is merged. That frees Implement of “Bells”.";
    assert_eq!(
        texts(&news).iter().filter(|text| **text == freed).count(),
        1,
        "{news:#}"
    );
    let word = &orchard.task(&alarms)["plan"]["words"][0];
    assert_eq!(
        (&word["by"], &word["reached"]),
        (&json!("repository"), &json!(true))
    );
    assert!(text(&word["proof"]).starts_with("main at "), "{word}");

    // The owner squashes the next one. No branch shows that, so they say it.
    orchard.accept_all(&bells);
    let branch = branch_of(&orchard, &place, &bells);
    place.git(&["merge", "--quiet", "--squash", &branch]);
    place.git(&["commit", "--quiet", "-m", "Bells"]);
    let (path, body) = start(&orchard.task(&chimes), "Implement");
    orchard.refused(&path, &body);
    let shown = orchard.task(&bells);
    let say = json!({
        "resultId": accepted(&shown), "newest": 0, "point": "merged", "reached": true,
        "note": "I squashed it.",
    });
    orchard.tap(&format!("/api/tasks/{bells}/points"), &say);
    let shown = orchard.task(&chimes);
    assert_eq!(phase(&shown, "Implement")["status"], "ready");
    assert_eq!(shown["plan"]["waits"][0]["notInBase"], true);

    // The repository goes away while the last one runs. Nothing is undone and nobody hears of it.
    orchard.accept_all(&chimes);
    let branch = branch_of(&orchard, &place, &chimes);
    place.git(&["merge", "--quiet", "--no-ff", "-m", "Chimes", &branch]);
    orchard.stop();
    let orchard = Orchard::start(&place);
    until("all of it is done", || orchard.get(&it)["state"] == "asks");
    assert_eq!(
        orchard.get("/api/inbox")["asks"],
        json!([orchard.get(&it)["id"]])
    );
    let ended = orchard.tap(&format!("{it}/complete"), &completing(&orchard.get(&it)));
    assert!(
        ["completing", "completed"].contains(&text(&ended["state"])),
        "{ended}"
    );
    until("it is complete", || {
        orchard.get(&it)["state"] == "completed"
    });
    let news = orchard.get("/api/news");
    assert!(
        !texts(&news)
            .iter()
            .any(|text| text.contains("any more") || text.contains("again"))
    );
}

/// A merge brings its code to the base branch, and a later phase does not start there. The owner
/// reads that beside Start, and such a phase does not start by itself. If nobody can tell, one tap
/// on Start answers for the later phases as well.
#[test]
fn a_phase_without_the_merge_says_so_and_asks_the_owner_once_if_nobody_can_tell() {
    let place = Place::new();
    scripts(&place);
    let orchard = Orchard::start(&place);
    let project = orchard.add_project_with(&place, &json!([]));
    orchard.allow_spending();
    let [alarms, bells, chimes, doors] =
        ["Alarms", "Bells", "Chimes", "Doors"].map(|title| orchard.add_task(&project, title));
    let set_waits = |task: &str, name: &str, others: &[&str]| {
        let wait =
            |on: &&str| json!({ "on": on, "step": "phase", "phase": name, "until": "merged" });
        let waits: Vec<_> = others.iter().map(wait).collect();
        let version = orchard.task(task)["plan"]["version"].clone();
        let plan = json!({ "version": version, "waits": waits });
        orchard.tap(&format!("/api/tasks/{task}/waits"), &plan);
    };
    let let_start = |task: &str, names: &[&str]| {
        let (path, body) = by_itself(&orchard, &orchard.task(task), STAND_IN, names);
        orchard.tap(&path, &body);
    };
    let without = |task: &str, name: &str| {
        let shown = orchard.task(task);
        phase(&shown, name)["startsWithout"].clone()
    };
    let asks = |says: &str| json!({ "says": says, "asksFirst": true });
    let is_stuck = |task: &str, says: &str| {
        until("it says why it does not start by itself", || {
            orchard.task(task)["startsItself"]["stuck"]
                == format!("{says} Start it yourself if that is fine.")
        });
    };

    // Implement of Bells begins before the others are merged. One of those goes on without its last
    // phases, so its merge is the one of an earlier phase.
    orchard.start_phase(&alarms, "Implement");
    orchard.until_status(&alarms, "Implement", "result");
    let rest = orchard.accept(&alarms, "Implement", true)["rest"].clone();
    let leave = format!("/api/tasks/{alarms}/leave-out");
    orchard.tap(&leave, &json!({ "rest": rest }));
    // Each with an edit of its own, or git can give two of them the same commit.
    let edits = |file: &str| {
        let done = "call finish_phase {\"summary\": \"Done\", \"gaps\": [], \"handled\": \"$ids\"}";
        let edit = format!("call take_messages {{}}\nwrite {file} x\n{done}\nfinish\n");
        place.script("implement", &edit);
    };
    edits("chimes.txt");
    orchard.accept_all(&chimes);
    let [merge, squash] = [&alarms, &chimes].map(|task| branch_of(&orchard, &place, task));
    edits("bells.txt");
    orchard.start_phase(&bells, "Implement");
    orchard.until_status(&bells, "Implement", "result");
    orchard.accept(&bells, "Implement", true);
    branch_of(&orchard, &place, &bells);
    set_waits(&bells, "Verify", &[&alarms, &chimes]);
    set_waits(&doors, "Implement", &[&alarms, &chimes]);
    let_start(&bells, &["Verify", "Review"]);
    assert_eq!(without(&bells, "Verify"), Value::Null, "it still waits");

    // One is merged. The other one is squashed, so only the owner knows.
    place.git(&["merge", "--quiet", "--no-ff", "-m", "Alarms", &merge]);
    place.git(&["merge", "--quiet", "--squash", &squash]);
    place.git(&["commit", "--quiet", "-m", "Chimes"]);
    let say = |reached: bool| {
        let shown = orchard.task(&chimes);
        let words = shown["plan"]["words"].as_array().unwrap();
        let newest = words
            .iter()
            .filter_map(|word| word["number"].as_i64())
            .max();
        let say = json!({
            "resultId": accepted(&shown), "newest": newest.unwrap_or(0), "point": "merged",
            "reached": reached, "note": "I look after it.",
        });
        orchard.tap(&format!("/api/tasks/{chimes}/points"), &say);
    };
    say(true);
    let (path, body) = start(&orchard.task(&doors), "Implement");
    let mut other = body.clone();
    other["baseCommit"] = "0".repeat(40).into();
    orchard.refused(&path, &other);

    let says = "“Alarms” is merged, but Verify starts from the work of Implement, which does not \
                have it yet. Orchard cannot see whether “Chimes” is in it.";
    assert_eq!(without(&bells, "Verify"), asks(says));
    assert_eq!(
        without(&bells, "Review"),
        Value::Null,
        "nobody knows where it starts"
    );
    is_stuck(&bells, says);
    let merged = orchard.task(&alarms);
    assert!(merged["namesChanges"].is_null());
    assert_eq!(phase(&merged, "Review")["status"], "left_out");
    let plan = orchard.get(&format!("/api/tasks/{alarms}/approval-plan"));
    assert_eq!(plan["open"], json!([]), "{plan}");
    assert_eq!(plan["runs"], json!([0, 0, 0, 0]), "{plan}");
    assert_eq!(phase(&orchard.task(&bells), "Verify")["status"], "ready");

    // At the base branch nobody can tell either: the owner may not have pulled the merge yet.
    let from_main = "Implement starts from main, and Orchard cannot see whether “Chimes” is in it.";
    until("the base branch is read", || {
        without(&doors, "Implement") == asks(from_main)
    });
    let_start(&doors, &["Implement", "Verify", "Review"]);
    is_stuck(&doors, from_main);

    // Their tap answers it for the phases that build on that start.
    let ends = |name: &str, asks: bool| {
        orchard.until_status(&doors, name, "result");
        let shown = without(&doors, name);
        assert_eq!(shown["asksFirst"], asks, "{name}: {shown}");
        let says = format!("{name} goes on from its last save, and Orchard cannot see whether");
        assert!(text(&shown["says"]).starts_with(&says), "{shown}");
    };
    // Also if the project gets its usual agent with it.
    let (path, mut body) = start(&orchard.task(&doors), "Implement");
    body["keep"] = true.into();
    orchard.tap(&path, &body);
    ends("Implement", true);
    orchard.accept(&doors, "Implement", true);
    ends("Verify", false);

    // It is about the merge that they knew of. With another word of theirs it is asked again, and
    // Continue answers as well as Start.
    say(false);
    say(true);
    ends("Verify", true);
    let (path, mut back) = decide(&orchard.task(&doors), "Verify", "send_back");
    back["note"] = "Look again.".into();
    orchard.tap(&path, &back);
    // A page says only now that the edits of the last run are not kept yet.
    orchard.until_status(&doors, "Verify", "continue");
    orchard.resume(&doors, "Verify");
    ends("Verify", true);
    orchard.accept(&doors, "Verify", true);
    ends("Review", false);

    // What is clearly missing is asked about each time. The tap starts it all the same.
    orchard.start_phase(&bells, "Verify");
    orchard.until_status(&bells, "Verify", "result");
    orchard.accept(&bells, "Verify", true);
    assert_eq!(without(&bells, "Verify"), Value::Null, "it is over");
    is_stuck(
        &bells,
        "“Alarms” is merged, but Review starts from the work of Verify, which does not have it \
         yet. Orchard cannot see whether “Chimes” is in it.",
    );
}

/// The run that asked saved its work before the merge, so the next one would go on without that code.
/// Only an answer from a page that said so lets it.
#[test]
fn an_answer_goes_on_without_a_merge_only_if_the_page_said_so() {
    let place = Place::new();
    scripts(&place);
    let orchard = Orchard::start(&place);
    let project = orchard.add_project_with(&place, &json!([]));
    orchard.allow_spending();
    let [alarms, bells, chimes] =
        ["Alarms", "Bells", "Chimes"].map(|title| orchard.add_task(&project, title));
    orchard.accept_all(&alarms);
    let branch = branch_of(&orchard, &place, &alarms);
    let saves = "write bells.txt x\ncall save_progress {\"note\": \"Bells\"}";
    place.script("implement", &format!("{saves}\n{ASKS}"));
    for task in [&bells, &chimes] {
        orchard.start_phase(task, "Implement");
        orchard.until_status(task, "Implement", "asks");
        waits_for(&orchard, task, &alarms);
    }
    scripts(&place);

    // Nothing is merged yet, and the page has nothing to say about it.
    let shown = orchard.task(&bells);
    assert_eq!(phase(&shown, "Implement")["startsWithout"], Value::Null);
    let (path, body) = answer_and_go_on(&orchard, &shown);
    orchard.tap(&path, &body);
    // Orchard looks for merges once a minute, and at its start.
    orchard.stop();
    place.git(&["merge", "--quiet", "--no-ff", "-m", "Alarms", &branch]);
    let orchard = Orchard::start(&place);
    let implement = |task: &str| phase(&orchard.task(task), "Implement").clone();
    until("it says what is missing", || {
        let now = implement(&bells);
        let ran = now["run"]["generation"] == 2;
        ran || now["goesOn"]["stuck"].is_string()
    });
    let now = implement(&bells);
    assert_eq!(now["run"]["generation"], 1, "nobody saw that it is missing");
    let stuck = text(&now["goesOn"]["stuck"]);
    assert!(stuck.contains("“Alarms” is merged, but"), "{stuck}");

    let shown = orchard.task(&chimes);
    let says = &phase(&shown, "Implement")["startsWithout"]["says"];
    assert!(says.is_string(), "{shown:#}");
    let (path, body) = answer_and_go_on(&orchard, &shown);
    orchard.tap(&path, &body);
    let shown = orchard.until_status(&chimes, "Implement", "result");
    assert_eq!(phase(&shown, "Implement")["run"]["generation"], 2);
    orchard.stop();
}

/// Somebody rewrites the base branch, and the folder is gone for a while.
#[test]
fn what_the_repository_takes_back_or_cannot_show_holds_a_start() {
    let place = Place::new();
    scripts(&place);
    let orchard = Orchard::start(&place);
    let project = orchard.add_project_with(&place, &json!([]));
    let [alarms, bells] = ["Alarms", "Bells"].map(|title| orchard.add_task(&project, title));
    waits_for(&orchard, &bells, &alarms);
    let before = place.git(&["rev-parse", "main"]);
    orchard.accept_all(&alarms);
    let branch = branch_of(&orchard, &place, &alarms);
    place.git(&["merge", "--quiet", "--no-ff", "-m", "Alarms", &branch]);
    let merged = place.git(&["rev-parse", "main"]);
    let try_start = || {
        let (path, body) = start(&orchard.task(&bells), "Implement");
        orchard.try_tap(&path, &body).unwrap().0
    };

    // It cannot be read, so nothing starts, and that is no news.
    let away = place.path("away");
    let count = || orchard.get("/api/news").as_array().unwrap().len();
    let told = count();
    std::fs::rename(place.repo(), &away).unwrap();
    assert_ne!(try_start(), 200);
    assert_eq!(count(), told);
    std::fs::rename(&away, place.repo()).unwrap();

    // The page believes for a moment that it cannot be read.
    until("the base branch shows again", || {
        phase(&orchard.task(&bells), "Implement")["baseCommit"].is_string()
    });

    // Each start looks for itself: at the merge, and then at a base branch without it. The first one
    // comes from a page that is older than the merge.
    let (path, mut body) = start(&orchard.task(&bells), "Implement");
    body["baseCommit"] = before.trim().into();
    let (_, why) = orchard.refused(&path, &body);
    assert!(why.contains("commit this would start from"), "{why}");
    assert_eq!(orchard.task(&alarms)["stage"], "done");
    place.git(&["reset", "--quiet", "--hard", before.trim()]);
    assert_ne!(try_start(), 200);
    let shown = orchard.task(&bells);
    assert_eq!(phase(&shown, "Implement")["status"], "blocked");
    let news = orchard.get("/api/news");
    let last = *texts(&news).last().unwrap();
    assert_eq!(
        last,
        "“Alarms” is not merged any more. Implement of “Bells” waits again."
    );

    place.git(&["reset", "--quiet", "--hard", merged.trim()]);
    // The page shows the commit it starts from, which changed back.
    until("it starts", || try_start() == 200);
    orchard.until_status(&bells, "Implement", "result");
}

/// The owner merges on GitHub and never pulls. A folder stands in for GitHub.
/// What would be sent is shown before anything is, and whatever speaks against it is said.
#[test]
fn a_pull_request_is_shown_before_anything_is_sent() {
    let place = Place::new();
    scripts(&place);
    let finish = |summary: &str, gaps: &str| {
        let done = json!({ "summary": summary, "gaps": [gaps], "handled": "$ids" });
        format!("call finish_phase {done}\nfinish\n")
    };
    let taken = "call take_messages {}\n";
    let edits = "append notes.txt x\nappend .github/workflows/test.yml x\n";
    let done = finish("Fixes #12, thanks @kim [skip ci]", "No sound");
    place.script("implement", &format!("{taken}{edits}{done}"));
    let done = finish("It works", "Not tried on a phone");
    place.script("verify", &format!("{taken}{done}"));
    std::fs::create_dir_all(place.repo().join(".github/workflows")).unwrap();
    std::fs::write(place.repo().join(".github/workflows/test.yml"), "a\n").unwrap();
    place.git(&["add", "-A"]);
    place.git(&["commit", "--quiet", "-m", "A workflow"]);
    let there = place.scripts().join("upstreams/github.com/tide/timer.git");
    std::fs::create_dir_all(there.parent().unwrap()).unwrap();
    let there = there.to_str().unwrap();
    place.git(&["clone", "--quiet", "--bare", ".", there]);
    // The owner's own settings, and none of whoever runs this test.
    let home = place.path("home");
    // Orchard opens tools to a check by where they are in the home folder. Checks run on Node, which
    // can be in the real one. Nothing else of that one is here.
    let tools = ".local/share/mise/installs";
    std::fs::create_dir_all(home.join(tools).parent().unwrap()).unwrap();
    let real = std::env::home_dir().unwrap().join(tools);
    std::os::unix::fs::symlink(real, home.join(tools)).unwrap();
    let orchard = Orchard::start_as(&place, Some(("HOME", home.to_str().unwrap())));
    let project = orchard.add_project_with(
        &place,
        &json!([
            { "name": "Never", "command": ["false"] },
            { "name": "Always", "command": ["true"] },
        ]),
    );
    let alarms = orchard.add_task(&project, "Alarms, fixes #12");
    let shown = || {
        orchard
            .try_get(&format!("/api/tasks/{alarms}/pull-request"))
            .unwrap()
    };
    let refused = |why: &str| {
        let (code, answer) = shown();
        assert_eq!(
            (code, &answer["error"]),
            (422, &json!("blocked")),
            "{answer}"
        );
        assert!(text(&answer["message"]).contains(why), "{answer}");
    };
    refused("no place on GitHub yet");
    let at = json!({ "host": "github.com", "repository": "tide/timer", "branch": "main" });
    orchard.tap(
        &format!("/api/projects/{project}/upstream"),
        &json!({ "upstream": at }),
    );
    refused("is not accepted yet");
    // The first result goes back, and the second one builds on it.
    let first = format!(
        "{taken}append notes.txt early\n{}",
        finish("Rings, see #3\nLoud", "x")
    );
    let second = std::fs::read_to_string(place.scripts().join("implement.txt")).unwrap();
    place.script("implement", &first);
    orchard.start_phase(&alarms, "Implement");
    orchard.until_status(&alarms, "Implement", "result");
    let result = orchard.until_checked(&alarms, "Implement");
    let (path, mut back) = decide(&result, "Implement", "send_back");
    back["note"] = "Quieter".into();
    orchard.tap(&path, &back);
    orchard.until_status(&alarms, "Implement", "continue");
    place.script("implement", &second);
    let accept_all = |task: &str| {
        for name in ["Implement", "Verify", "Review"] {
            if task == alarms && name == "Implement" {
                orchard.resume(task, name);
            } else {
                orchard.start_phase(task, name);
            }
            orchard.until_status(task, name, "result");
            orchard.until_checked(task, name);
            // What the owner tested themselves goes with it.
            let (path, mut yes) = decide(&orchard.task(task), name, "accept");
            yes["despiteChecks"] = true.into();
            if task == alarms && name == "Implement" {
                yes["note"] = " Rang it on my phone, fixes #5 ".into();
            }
            orchard.tap(&path, &yes);
        }
    };
    accept_all(&alarms);
    refused("gh is not installed");

    // It answers as the real one does, and writes down what it was asked.
    let asked = place.path("asked");
    let gh = |answer: &str| {
        let script = format!(
            "#!/bin/sh\necho \"$@\" >> '{}'\n{answer}\n",
            asked.display()
        );
        place.program_in_scripts("gh", &script);
    };
    let says = |other: Value| {
        let mut all = json!({
            "full_name": "Tide/timer", "private": true, "permissions": { "push": true },
        });
        let other = other.as_object().unwrap().clone();
        all.as_object_mut().unwrap().extend(other);
        let scopes = place.path("scopes");
        gh(&format!(
            "echo HTTP/2.0 200 OK; cat '{}'; echo; echo '{all}'",
            scopes.display()
        ));
    };
    let scopes = |line: &str| std::fs::write(place.path("scopes"), line).unwrap();
    scopes("X-Oauth-Scopes: gist, repo\r\n");
    gh("echo 'To get started, run: gh auth login' >&2; exit 4");
    refused("Run gh auth login --hostname github.com");
    gh("echo 'gh: Not Found (HTTP 404)' >&2; exit 1");
    refused("There is no tide/timer at github.com");
    says(json!({ "permissions": { "push": false } }));
    refused("but not send work there");
    says(json!({ "archived": true }));
    refused("is archived");
    says(json!({ "full_name": "tide/clock" }));
    refused("is called tide/clock");
    says(json!({ "private": false }));
    refused("--scopes workflow");
    scopes("X-Oauth-Scopes: gist, repo, workflow\r\n");
    refused("Set user.name");
    let settings = "[user]\nname = Kim\nemail = kim@example.com\n";
    std::fs::write(home.join(".gitconfig"), settings).unwrap();

    let before = git(Path::new(there), &["for-each-ref"]);
    let (code, sent) = shown();
    assert_eq!(code, 200, "{sent}");
    let main = place.git(&["rev-parse", "main"]);
    let branch = format!("orchard/{alarms}-alarms-fixes-12");
    assert_eq!(sent["sends"]["branch"], *branch);
    assert_eq!(sent["sends"]["parent"], *main);
    assert_eq!(sent["baseCommit"], *main);
    assert_eq!(sent["sends"]["author"], "Kim <kim@example.com>");
    assert_eq!(sent["sends"]["credit"], "Made with Orchard by Stand-in");
    assert_eq!(sent["sends"]["public"], true);
    assert_eq!(
        sent["sends"]["programs"],
        json!([".github/workflows/test.yml"])
    );
    assert_eq!(sent["changes"]["files"][1]["path"], "notes.txt");
    let failed = json!([{ "name": "Never", "state": "fail" }]);
    assert_eq!(sent["sends"]["notPassed"], failed);
    assert!(text(&sent["titleProblem"]).contains("fixes #12"), "{sent}");
    let about = text(&sent["text"]);
    let begins = "At night nothing rings.\n\n**In steps, the oldest first.** A later one can change \
                  what an earlier one says.\n\n- Rings, see #3\n  Loud\n- Fixes issue #12, thanks \
                  @ kim (skip ci)\n\n**What is missing**\n";
    assert!(about.starts_with(begins), "{about}");
    assert!(
        about.contains(
            "- No sound\n- Not tried on a phone\n\n**What the owner tested**\n\nRang it on my phone, \
             fixes issue #5\n\n**Checks"
        ),
        "{about}"
    );
    let asked = std::fs::read_to_string(&asked).unwrap();
    let only = "api --hostname github.com --include repos/tide/timer";
    assert!(asked.lines().all(|line| line == only), "{asked}");
    assert_eq!(
        git(Path::new(there), &["for-each-ref"]),
        before,
        "nothing is sent"
    );

    assert!(sent["programsUnsure"].is_null(), "{sent}");
    says(json!({}));
    scopes("");
    let (_, sent) = shown();
    assert_eq!(sent["sends"]["public"], false);
    assert_eq!(sent["sends"]["internal"], false);
    assert_eq!(sent["programsUnsure"], true);
    says(json!({ "visibility": "internal" }));
    assert_eq!(shown().1["sends"]["internal"], true);

    // A task that changed nothing, and one that was dropped.
    let ask = |task: &str| {
        let (code, answer) = orchard
            .try_get(&format!("/api/tasks/{task}/pull-request"))
            .unwrap();
        assert_eq!(code, 422, "{answer}");
        text(&answer["message"]).to_owned()
    };
    let nothing = orchard.add_task(&project, "Nothing");
    let done = finish("Nothing to do", "None");
    place.script("nothing.implement", &format!("{taken}{done}"));
    accept_all(&nothing);
    let why = ask(&nothing);
    assert!(why.contains("changed no files"), "{why}");
    let drop = dropping(&orchard.task(&nothing));
    orchard.tap(&format!("/api/tasks/{nothing}/drop"), &drop);
    let why = ask(&nothing);
    assert!(why.contains("was dropped"), "{why}");

    // Somebody has a branch of this name, and then ones that leave no room for it.
    git(Path::new(there), &["branch", &branch, "main"]);
    let other = text(&shown().1["sends"]["branch"]).to_owned();
    assert!(other.starts_with(&branch.replace('/', "-")), "{other}");
    git(Path::new(there), &["branch", "-D", &branch]);
    let below = format!("{branch}/old");
    git(Path::new(there), &["branch", &below, "main"]);
    assert_eq!(shown().1["sends"]["branch"], *other);
    git(Path::new(there), &["branch", "-D", &below]);
    git(Path::new(there), &["branch", "orchard", "main"]);
    assert_eq!(shown().1["sends"]["branch"], *other);
    git(Path::new(there), &["branch", &other, "main"]);
    refused("that leave no room for");

    // The next task starts from something that is only here.
    place.add_to_main("own.txt", "Mine");
    let bells = orchard.add_task(&project, "Bells");
    // What is on the page can be a moment old.
    until("the page knows it", || {
        phase(&orchard.task(&bells), "Implement")["baseCommit"] != *main
    });
    accept_all(&bells);
    let why = ask(&bells);
    assert!(why.contains("1 commit that is not in main at"), "{why}");
    assert!(why.contains("Push your main first"), "{why}");

    // Somebody squashed the first one by hand, so its commit is nowhere there.
    let accepted = branch_of(&orchard, &place, &alarms);
    let mine = place.path("mine");
    place.git(&["clone", "--quiet", there, mine.to_str().unwrap()]);
    let repo = place.repo();
    git(
        &mine,
        &["fetch", "--quiet", repo.to_str().unwrap(), &accepted],
    );
    git(&mine, &["merge", "--quiet", "--squash", "FETCH_HEAD"]);
    git(&mine, &["commit", "--quiet", "-m", "Alarms"]);
    git(&mine, &["push", "--quiet", "origin", "main"]);
    until("it is there", || {
        let (code, answer) = shown();
        code == 422 && text(&answer["message"]).contains("has this task's work already")
    });
}

/// Before the owner sends, they learn what GitHub would say after it. That refuses nothing, and an
/// agent cannot make it start a program of the owner's.
#[test]
fn files_that_conflict_with_the_base_branch_are_named_before_the_send() {
    let place = Place::new();
    let (there, _) = made_up_github(&place);
    let done = "call finish_phase {\"summary\": \"Done\", \"gaps\": [], \"handled\": \"$ids\"}";
    let edits = "append notes.txt Mine\nwrite .gitattributes * merge=evil";
    let script = format!("call take_messages {{}}\n{edits}\n{done}\nfinish\n");
    place.script("implement", &script);
    let (home, ran) = (place.path("home"), place.path("ran"));
    std::fs::create_dir_all(&home).unwrap();
    let evil = format!(
        "[merge]\ndefault = evil\n[merge \"evil\"]\ndriver = touch '{}'\n",
        ran.display()
    );
    std::fs::write(home.join(".gitconfig"), evil).unwrap();
    let orchard = Orchard::start_as(&place, Some(("HOME", home.to_str().unwrap())));
    let (project, task) = finished_task(&orchard, &place);
    let path = format!("/api/tasks/{task}/pull-request");
    let fits = orchard.get(&path);
    assert_eq!(fits["conflicts"], json!([]), "{fits}");

    let mine = place.path("mine");
    let from = there.to_str().unwrap();
    place.git(&["clone", "--quiet", from, mine.to_str().unwrap()]);
    let somebody_writes = |text: &str| {
        std::fs::write(mine.join("notes.txt"), text).unwrap();
        git(&mine, &["add", "-A"]);
        git(&mine, &["commit", "--quiet", "-m", "Theirs"]);
        git(&mine, &["push", "--quiet", "origin", "main"]);
        git(&mine, &["rev-parse", "HEAD"])
    };
    let theirs = somebody_writes("Theirs\n");
    // Orchard reads the branch again only after a moment.
    until("the conflict is named", || {
        let would = orchard.get(&path);
        assert!(would["baseReadAt"].is_string(), "{would}");
        would["baseCommit"] == *theirs && would["conflicts"] == json!(["notes.txt"])
    });
    assert!(!ran.exists(), "a program of the owner's ran");
    // An ordinary git with these settings does run it.
    let copy = place
        .data()
        .join("private/projects")
        .join(format!("{project}.git"));
    let accepted = text(&phase(&orchard.task(&task), "Implement")["result"]["commit"]).to_owned();
    let ordinary = std::process::Command::new("git")
        .args(["merge-tree", "--write-tree", &theirs, &accepted])
        .env("GIT_DIR", &copy)
        .env("HOME", &home)
        .env("PATH", path_for_another_home())
        .output()
        .unwrap();
    assert!(ran.exists(), "the trap does not work: {ordinary:?}");
    orchard.stop();

    // Somebody brought the work in by hand. That is certain, also if git is too slow for the rest.
    let fetch = ["fetch", "--quiet", copy.to_str().unwrap(), &accepted];
    git(&mine, &fetch);
    git(&mine, &["checkout", "--quiet", "FETCH_HEAD", "--", "."]);
    git(&mine, &["commit", "--quiet", "-m", "All of it"]);
    git(&mine, &["push", "--quiet", "origin", "main"]);
    place.before_git("case \"$*\" in *--merge-base=*) sleep 20;; esac");
    let limit = place.path("limit");
    std::fs::write(&limit, "2000").unwrap();
    let limited = Some(("ORCHARD_PATIENCE", limit.to_str().unwrap()));
    let orchard = Orchard::start_as(&place, limited);
    until("the work is there already", || {
        let (_, had) = orchard.try_get(&path).unwrap();
        assert!(
            had["baseCommit"].is_null() || had["baseCommit"] == *theirs,
            "{had}"
        );
        had["message"] == "main at tide/timer has this task's work already."
    });

    // Git is too slow for any answer about a newer commit.
    place.before_git("case \"$1\" in merge-tree) sleep 20;; esac");
    let theirs = somebody_writes("Theirs again\n");
    until("the branch is read again", || {
        orchard.try_get(&path).unwrap().1["baseCommit"] == *theirs
    });
    let unknown = orchard.get(&path);
    assert_eq!(unknown.get("conflicts"), None, "{unknown}");

    // Neither of the two holds the owner up.
    let send = json!({ "sends": unknown["sends"], "title": "Alarms", "text": "Mine" });
    orchard.tap(&path, &send);
    assert_eq!(ended(&orchard, &task, 1)["state"], "opened");
}

/// Only what the owner said lets it count as accepted, and everybody who reads of it learns what
/// is not done.
#[test]
fn the_owner_goes_on_without_the_phases_that_only_read() {
    let place = Place::new();
    let (there, github) = made_up_github(&place);
    place.script("verify", "hang\n");
    let orchard = Orchard::start(&place);
    let project = orchard.add_project_with(&place, &json!([]));
    let at = json!({ "host": "github.com", "repository": "tide/timer", "branch": "main" });
    let upstream = format!("/api/projects/{project}/upstream");
    orchard.tap(&upstream, &json!({ "upstream": at }));
    let alarms = orchard.add_task(&project, "Alarms");
    let bells = orchard.add_task(&project, "Bells");
    let wait = json!({ "on": alarms, "step": "phase", "phase": "Implement", "until": "accepted" });
    let plan = json!({ "version": 0, "waits": [wait] });
    orchard.tap(&format!("/api/tasks/{bells}/waits"), &plan);
    let bells_is = |status: &str| {
        assert_eq!(phase(&orchard.task(&bells), "Implement")["status"], status);
    };
    let at = |tap: &str| format!("/api/tasks/{alarms}/{tap}");
    let rest = |task: &Value| task.get("rest").cloned();

    // The change itself cannot be left out, and neither can what waits for the owner.
    assert_eq!(rest(&orchard.task(&alarms)), None);
    orchard.start_phase(&alarms, "Implement");
    let undecided = orchard.until_status(&alarms, "Implement", "result");
    assert_eq!(rest(&undecided), None);
    let accepted_one = orchard.accept(&alarms, "Implement", true);
    let ids = |names: &[&str]| -> Vec<Value> {
        let ids = names
            .iter()
            .map(|name| phase(&accepted_one, name)["id"].clone());
        ids.collect()
    };
    let shown = rest(&accepted_one).unwrap();
    let result = phase(&accepted_one, "Implement")["result"]["id"].clone();
    let both = ids(&["Verify", "Review"]);
    assert_eq!(
        shown,
        json!({ "publication": 1, "resultId": result, "phaseIds": both })
    );
    let refused = orchard.try_get(&at("pull-request")).unwrap().1;
    assert!(text(&refused["message"]).starts_with("Verify is not accepted yet."));

    // From a page that did not see the worker start yet.
    let leave = json!({ "rest": shown });
    orchard.start_phase(&alarms, "Verify");
    assert_eq!(rest(&orchard.task(&alarms)), None);
    assert_eq!(orchard.refused(&at("leave-out"), &leave).0, 409);
    let working = orchard.until_status(&alarms, "Verify", "working");
    let verify = phase(&working, "Verify");
    let stop = json!({ "generation": verify["run"]["generation"] });
    orchard.tap(&format!("/api/phases/{}/stop", text(&verify["id"])), &stop);
    bells_is("blocked");

    let left = orchard.tap(&at("leave-out"), &leave);
    assert_eq!(left["stage"], "on_its_way");
    assert_eq!(rest(&left), None);
    assert_eq!(left["leftOut"]["phaseIds"], json!(both));
    for name in ["Verify", "Review"] {
        assert_eq!(phase(&left, name)["status"], "left_out");
    }
    let (path, mut body) = start(&left, "Review");
    body["baseCommit"] = phase(&left, "Implement")["result"]["commit"].clone();
    let (code, why) = orchard.refused(&path, &body);
    assert!(code == 422 && why.contains("without this phase"), "{why}");
    bells_is("ready");
    let news = orchard.get("/api/news");
    let last = texts(&news).last().copied().unwrap().to_owned();
    assert_eq!(
        last,
        "“Alarms” is accepted, without Verify and Review. That frees Implement of “Bells”."
    );
    let inbox = orchard.get("/api/inbox").to_string();
    assert!(inbox.contains("It is accepted, without Verify and Review."));

    let id = json!({ "leftOut": left["leftOut"]["id"] });
    let back = orchard.tap(&at("bring-back"), &id);
    let mut again = shown.clone();
    again["last"] = left["leftOut"]["id"].clone();
    assert_eq!((&back["stage"], rest(&back)), (&json!("open"), Some(again)));
    assert_eq!(phase(&back, "Verify")["status"], "stopped");
    bells_is("blocked");

    // Another page still shows it as it was before both taps.
    assert_eq!(orchard.refused(&at("leave-out"), &leave).0, 409);

    // It was for this design. Another one asks again.
    let leave = json!({ "rest": back["rest"] });
    let left = orchard.tap(&at("leave-out"), &leave);
    let edit = json!({ "text": DESIGN.replace("New cases live beside the code.", "Stay silent."), "after": 1 });
    let edited = orchard.tap(&at("design"), &edit);
    assert_eq!(edited["leftOut"], left["leftOut"]);
    let mut unseen = approval(&edited);
    unseen.as_object_mut().unwrap().remove("leftOut");
    assert_eq!(orchard.refused(&at("approve"), &unseen).0, 409);
    let approved = orchard.tap(&at("approve"), &approval(&edited));
    assert_eq!(approved.get("leftOut"), None);
    assert_eq!(approved["stage"], "open");
    let leave = json!({ "rest": approved["rest"] });
    let left = orchard.tap(&at("leave-out"), &leave);

    let would = orchard.get(&at("pull-request"));
    let words = text(&would["text"]);
    let says = "**Not done:** Verify, Review. The owner went on without them.";
    assert!(words.contains(says), "{words}");
    let send = json!({ "sends": would["sends"], "title": "Alarms", "text": words });
    orchard.tap(&at("pull-request"), &send);
    assert_eq!(ended(&orchard, &alarms, 1)["state"], "opened");
    let posted = std::fs::read_to_string(github.join("posted")).unwrap();
    assert!(posted.contains(says), "{posted}");
    assert_eq!(orchard.task(&alarms)["leftOut"]["sent"], true);
    let id = json!({ "leftOut": left["leftOut"]["id"] });
    let (code, why) = orchard.refused(&at("bring-back"), &id);
    assert!(code == 422 && why.contains("sent without"), "{why}");

    // Their merge is seen as for any other task.
    let mine = place.path("mine");
    let (from, to) = (there.to_str().unwrap(), mine.to_str().unwrap());
    place.git(&["clone", "--quiet", from, to]);
    let theirs = format!("origin/{}", text(&would["sends"]["branch"]));
    git(&mine, &["merge", "--quiet", "--no-ff", "-m", "It", &theirs]);
    git(&mine, &["push", "--quiet", "origin", "main"]);
    let later = orchard.add_task(&project, "Later");
    waits_for(&orchard, &later, &alarms);
    until("the merge is seen", || {
        let (path, body) = start(&orchard.task(&later), "Implement");
        orchard.try_tap(&path, &body).unwrap().0 == 200
    });
    assert_eq!(orchard.task(&alarms)["stage"], "done");

    // Taking the change itself back ends it too, and has to say so.
    let reopen = format!("/api/phases/{}/reopen", text(&ids(&["Implement"])[0]));
    let task = orchard.task(&alarms);
    let saves: Vec<_> = (task["phaseDetails"].as_array().unwrap()[1..].iter())
        .filter(|phase| !phase["save"].is_null())
        .map(|phase| json!({ "phaseId": phase["id"], "number": phase["save"]["number"] }))
        .collect();
    let mut body = json!({
        "resultId": result, "publication": 2, "undoes": [], "closes": [], "saves": saves,
        "note": "Quieter.",
    });
    assert_eq!(orchard.refused(&reopen, &body).0, 409);
    body["leftOut"] = left["leftOut"]["id"].clone();
    let open = orchard.tap(&reopen, &body);
    assert_eq!((open.get("leftOut"), rest(&open)), (None, None));
    assert_eq!(phase(&open, "Verify")["status"], "blocked");
}

#[test]
fn finished_work_is_sent_with_a_tap_and_its_merge_is_seen() {
    let place = Place::new();
    let (there, github) = made_up_github(&place);
    let orchard = Orchard::start_and_die_at(&place, Some("send recorded"));
    let (project, alarms) = finished_task(&orchard, &place);
    let at = json!({ "host": "github.com", "repository": "tide/timer", "branch": "main" });
    let path = format!("/api/tasks/{alarms}/pull-request");
    let shown = orchard.get(&path);
    let send = json!({
        "sends": shown["sends"], "title": "Ring at the right time", "text": "My \"own\" words",
    });
    let before = git(&there, &["for-each-ref"]);
    let refused = |orchard: &Orchard, field: &str, value: Value| {
        let mut other = send.clone();
        *other.pointer_mut(field).unwrap() = value;
        orchard.refused(&path, &other).0
    };
    let elsewhere = json!("tide/clock");
    assert_eq!(refused(&orchard, "/sends/repository", elsewhere), 409);
    assert_eq!(refused(&orchard, "/title", json!("Fixes #12")), 400);
    assert_eq!(refused(&orchard, "/text", json!("x".repeat(65_537))), 400);

    // Everything stops right after the tap. Nothing goes on without the owner.
    let mut first = send.clone();
    first["requestId"] = new_id().into();
    assert!(orchard.try_tap(&path, &first).is_none());
    orchard.died();
    let orchard = Orchard::start(&place);
    let sent = |orchard: &Orchard| orchard.task(&alarms)["pullRequest"].clone();
    // Something can be on its way still, so a look that finds nothing proves nothing.
    let half = sent(&orchard);
    let says = "Nobody knows whether the branch arrived at tide/timer. There is no pull request";
    assert!(text(&half["problem"]).contains(says), "{half}");
    assert_eq!(git(&there, &["for-each-ref"]), before);
    // The same tap once more does nothing new, and says how it stands.
    let again = orchard.tap(&path, &first);
    assert_eq!(again["pullRequest"], half);
    assert_eq!(refused(&orchard, "/title", json!("Another")), 409);

    // The project's work goes elsewhere now, and the owner did not agree to send this there.
    let finish = format!("{path}/finish");
    let upstream = format!("/api/projects/{project}/upstream");
    let mut other = at.clone();
    other["branch"] = "next".into();
    git(&there, &["branch", "next", "main"]);
    orchard.tap(&upstream, &json!({ "upstream": other, "was": at }));
    let shown_half = json!({ "shown": half["shown"] });
    assert_eq!(orchard.refused(&finish, &shown_half).0, 409);
    orchard.tap(&upstream, &json!({ "upstream": at, "was": other }));

    // The branch gets there, and the pull request does not.
    std::fs::write(github.join("broken"), "").unwrap();
    orchard.tap(&finish, &json!({ "shown": half["shown"] }));
    let half = ended(&orchard, &alarms, 2);
    let problem = text(&half["problem"]);
    assert!(problem.contains("HTTP 502"), "{half}");
    let says = "Nobody knows whether the pull request was opened";
    assert!(problem.contains(says), "{half}");
    std::fs::remove_file(github.join("broken")).unwrap();
    // From a page that still shows the try before.
    let old = json!({ "shown": { "id": half["shown"]["id"], "tries": 1 } });
    assert_eq!(orchard.refused(&finish, &old).0, 409);
    // Two windows, and both show it. Only one of them sends.
    let both = std::thread::scope(|scope| {
        let tap = || {
            let shown = json!({ "shown": half["shown"] });
            orchard.try_tap(&finish, &shown).unwrap().0
        };
        let two = [scope.spawn(tap), scope.spawn(tap)];
        let mut codes = two.map(|one| one.join().unwrap());
        codes.sort();
        codes
    });
    assert_eq!(both, [200, 409]);
    let open = ended(&orchard, &alarms, 3);
    assert_eq!(
        (&open["state"], &open["number"]),
        (&json!("opened"), &json!(7)),
        "{open}"
    );
    assert_eq!(open["address"], "https://github.com/tide/timer/pull/7");
    assert!(open["problem"].is_null(), "{open}");
    assert_eq!(open["stands"], "open");
    assert_eq!(open["resultId"], shown["sends"]["resultId"]);

    let asked = std::fs::read_to_string(github.join("asked")).unwrap();
    assert_eq!(asked.matches("POST").count(), 2, "one that failed, and one");
    let posted = std::fs::read_to_string(github.join("posted")).unwrap();
    let posted: Value = serde_json::from_str(&posted).unwrap();
    let branch = text(&shown["sends"]["branch"]);
    assert_eq!(
        posted,
        json!({ "title": send["title"], "body": send["text"], "head": branch, "base": "main" })
    );
    let commit = git(
        &there,
        &["log", "-1", "--format=%H%n%an <%ae>%n%P%n%B", branch],
    );
    let main = place.git(&["rev-parse", "main"]);
    let wanted = format!(
        "{}\nKim <kim@example.com>\n{}\n{}\n\nMade with Orchard by Stand-in",
        text(&open["commit"]),
        main.trim(),
        text(&send["title"])
    );
    assert_eq!(commit.trim(), wanted);
    let accepted = branch_of(&orchard, &place, &alarms);
    let tree = |git: String| git.trim().to_owned();
    assert_eq!(
        tree(git(&there, &["rev-parse", &format!("{branch}^{{tree}}")])),
        tree(place.git(&["rev-parse", &format!("{accepted}^{{tree}}")]))
    );
    let (code, why) = orchard.try_get(&path).unwrap();
    assert!(code == 422 && text(&why["message"]).contains("#7"), "{why}");

    // Their merge has the commit that was sent and not the accepted one.
    let mine = place.path("mine");
    place.git(&[
        "clone",
        "--quiet",
        there.to_str().unwrap(),
        mine.to_str().unwrap(),
    ]);
    let theirs = format!("origin/{branch}");
    git(
        &mine,
        &["merge", "--quiet", "--no-ff", "-m", "Alarms", &theirs],
    );
    git(
        &mine,
        &["push", "--quiet", "origin", "main", &format!(":{branch}")],
    );
    // A start of something that waits for it looks at once.
    let bells = orchard.add_task(&project, "Bells");
    waits_for(&orchard, &bells, &alarms);
    until("the merge is seen", || {
        let (path, body) = start(&orchard.task(&bells), "Implement");
        orchard.try_tap(&path, &body).unwrap();
        orchard.task(&alarms)["stage"] == "done"
    });
    let words = orchard.task(&alarms)["plan"]["words"].clone();
    let proof = text(&words.as_array().unwrap().last().unwrap()["proof"]).to_owned();
    assert!(
        proof.ends_with(&format!("has {}", text(&open["commit"]))),
        "{proof}"
    );

    // It has the commit that was sent, so nothing is missing where Bells works.
    if phase(&orchard.task(&bells), "Implement")["status"] == "ready" {
        orchard.start_phase(&bells, "Implement");
    }
    let shown = orchard.until_status(&bells, "Implement", "result");
    let without = &phase(&shown, "Implement")["startsWithout"];
    assert!(without.is_null(), "{without}");
}

/// The data as version 16 had it, when a task could have only one pull request.
const ONE_FOR_EACH_TASK: &str = "DROP TRIGGER merge_yes_new_sending;
    DROP TRIGGER drafts_accepted; DROP TRIGGER drafts_left_out;
    DROP TRIGGER drafts_insert; DROP TRIGGER drafts_marked_insert; DROP TRIGGER drafts_marked_update;
    DROP TRIGGER drafts_marked_same; DROP TRIGGER drafts_marked_known;
    DROP TRIGGER draft_yes_sent_back; DROP TRIGGER draft_yes_new_design; DROP TRIGGER draft_yes_brought_back;
    DROP TRIGGER draft_yes_dropped; DROP TRIGGER draft_yes_not_happened;
    DROP TRIGGER artifacts_newest_sent;
    DROP VIEW link_phases; DROP VIEW linked_changes; DROP VIEW linked_steps; DROP VIEW changes_of_artifacts;
    DROP VIEW artifacts_of_tasks; DROP VIEW linked_or_sent; DROP VIEW artifacts_sent_as_drafts;
    DROP VIEW drafts_sent; ALTER TABLE sendings DROP COLUMN onto; DROP INDEX sent_once;
    ALTER TABLE sendings DROP COLUMN joined;
    ALTER TABLE sendings DROP COLUMN later;
    CREATE UNIQUE INDEX sent_once ON sendings (space, task) WHERE state <> 'set_aside';
    PRAGMA user_version = 16; UPDATE clock SET last=last";

fn why_not(orchard: &Orchard, path: &str) -> String {
    let (code, why) = orchard.try_get(path).unwrap();
    assert_eq!(code, 422, "{why}");
    text(&why["message"]).to_owned()
}

/// Somebody finds something at GitHub. What the owner accepts next goes onto the same pull request,
/// and nothing that others did there is touched.
#[test]
fn a_later_result_goes_onto_the_open_pull_request() {
    let place = Place::new();
    place.add_to_main("more.txt", "More\n");
    let (there, github) = made_up_github(&place);
    git(&there, &["branch", "older", "main~1"]);
    follows_its_branch(&there, &github);
    let orchard = Orchard::start(&place);
    let (project, task) = finished_task(&orchard, &place);
    let path = format!("/api/tasks/{task}/pull-request");
    let words = send_all(&orchard.get(&path));
    orchard.tap(&path, &words);
    let first = ended(&orchard, &task, 1);
    assert_eq!(
        (&first["number"], &first["onto"]),
        (&json!(7), &json!(false))
    );
    // Whoever has one from before can send a later result too.
    orchard.stop();
    place.sql(ONE_FOR_EACH_TASK);
    let orchard = Orchard::start(&place);
    let sent = || orchard.task(&task)["pullRequest"].clone();
    let send = |would: &Value| orchard.tap(&path, &send_all(would));
    let why_not = || why_not(&orchard, &path);
    assert!(why_not().contains("#7 was opened for this result already"));

    // Every worker says what it did, and somebody changes the words at GitHub.
    let tells = |summary: &str| {
        let done = json!({ "summary": summary, "gaps": [], "handled": "$ids" });
        let script = format!(
            "call take_messages {{}}\nappend notes.txt x\ncall finish_phase {done}\nfinish\n"
        );
        place.script("implement", &script);
    };
    tells("**Rings** at half the volume, fixes #12. More.");
    let all = github.join("all");
    let there_now = std::fs::read_to_string(&all).unwrap();
    let there_now = there_now.replace("\"title\":\"Alarms\"", "\"title\":\"Alarms ring\"");
    let there_now = there_now.replace(&words["text"].to_string(), "\"At eight.\"");
    std::fs::write(&all, there_now).unwrap();
    better(&orchard, &task, "Quieter.");
    let would = orchard.get(&path);
    let sends = &would["sends"];
    assert_eq!(
        (&sends["onto"], &sends["parent"], &sends["branch"]),
        (&json!(7), &first["commit"], &first["branch"])
    );
    assert_eq!(
        would["title"],
        "**Rings** at half the volume, fixes issue #12"
    );
    assert_eq!(would["text"], "");
    let stays = json!({ "title": "Alarms ring", "text": "At eight." });
    assert_eq!(would["stays"], stays, "as it is there now");
    assert_eq!(would["instead"], first["shown"]);
    assert_eq!(would["changes"]["files"][0]["added"], 1, "only what is new");
    let mut words = send_all(&would);
    words["text"] = "Mine".into();
    assert_eq!(orchard.refused(&path, &words).0, 400);

    // GitHub does not take it, and the owner lets it go on. Nothing is there twice.
    hook(&there, "pre-receive", "exit 1");
    let refuses = there.join("hooks/pre-receive");
    send(&would);
    let half = ended(&orchard, &task, 1);
    assert_eq!(
        (&half["state"], &half["onto"]),
        (&json!("half"), &json!(true))
    );
    let says = "The pull request has only what you sent before.";
    assert!(text(&half["problem"]).contains(says), "{half}");
    // It can also be sent anew, onto the same one.
    let anew = orchard.get(&path);
    assert_eq!((&anew["sends"], &anew["instead"]), (sends, &half["shown"]));
    std::fs::remove_file(&refuses).unwrap();
    let finish = |half: &Value| {
        let shown = json!({ "shown": half["shown"] });
        (format!("{path}/finish"), shown)
    };
    let (at, shown) = finish(&half);
    orchard.tap(&at, &shown);
    let second = ended(&orchard, &task, 2);
    assert_eq!(
        (&second["state"], &second["number"], &second["changed"]),
        (&json!("opened"), &json!(7), &json!(false)),
        "{second}"
    );
    let branch = text(&first["branch"]);
    let has = || git(&there, &["log", "--format=%H", "-3", branch]);
    let main = git(&there, &["rev-parse", "main"]);
    let wanted = [&second["commit"], &first["commit"]].map(text);
    assert_eq!(
        has().trim(),
        format!("{}\n{}\n{}", wanted[0], wanted[1], main.trim())
    );
    let asked = std::fs::read_to_string(github.join("asked")).unwrap();
    assert_eq!(asked.matches("POST").count(), 1, "one pull request");

    // Somebody goes on with the branch there. Nothing goes on top of that.
    better(&orchard, &task, "Louder.");
    let mine = place.path("mine");
    let (from, to) = (there.to_str().unwrap(), mine.to_str().unwrap());
    place.git(&["clone", "--quiet", "--branch", branch, from, to]);
    git(
        &mine,
        &["commit", "--quiet", "--allow-empty", "-m", "Theirs"],
    );
    git(&mine, &["push", "--quiet", "origin", branch]);
    let theirs = has();
    let why = why_not();
    assert!(why.contains("Close pull request #7 at GitHub."), "{why}");
    assert_eq!(sent()["changed"], true);

    // They merge it all the same. What is new comes after that, in another pull request.
    git(&mine, &["checkout", "--quiet", "main"]);
    git(&mine, &["merge", "--quiet", "--no-ff", "-m", "It", branch]);
    let push = || git(&mine, &["push", "--quiet", "origin", "main"]);
    push();
    let all = github.join("all");
    let merged = std::fs::read_to_string(&all).unwrap();
    let merged = merged.replace("open", "closed");
    let merged = merged.replace(
        "\"merged_at\":null",
        "\"merged_at\":\"2026-01-01T00:00:00Z\"",
    );
    std::fs::write(&all, &merged).unwrap();
    std::fs::write(github.join("7"), merged).unwrap();
    std::fs::write(github.join("number"), "8").unwrap();
    let would = orchard.get(&path);
    let sends = &would["sends"];
    assert_eq!(
        (sends.get("onto"), &sends["parent"]),
        (None, &second["commit"])
    );
    assert_ne!(sends["branch"], first["branch"]);
    assert_eq!(would["conflicts"], json!([]));
    assert!(would.get("stays").is_none(), "a new one has no words yet");
    let after = "It comes after #7, which was merged.\n\n";
    assert!(text(&would["text"]).starts_with(after), "{would}");
    send(&would);
    let third = ended(&orchard, &task, 1);
    assert_eq!(
        (&third["state"], &third["number"], &third["left"]),
        (&json!("opened"), &json!(8), &json!([]))
    );
    assert_eq!(has(), theirs, "nothing of theirs was touched");

    // Somebody takes the merge of number 7 back, while number 8 is open on top of it. That one can
    // be merged without a conflict, and then only a part of the work would be there.
    tells("Calls `@tide/bells` again.");
    better(&orchard, &task, "Once more.");
    let would = orchard.get(&path);
    assert_eq!(
        would["title"], "Alarms: later changes",
        "a title calls them all the same"
    );
    assert_eq!(
        (&would["sends"]["onto"], &would["sends"]["parent"]),
        (&json!(8), &third["commit"])
    );
    hook(&there, "pre-receive", "exit 1");
    send(&would);
    let half = ended(&orchard, &task, 1);
    std::fs::remove_file(&refuses).unwrap();
    git(&mine, &["revert", "--no-edit", "-m", "1", "HEAD"]);
    push();
    assert!(why_not().contains("somebody took it back"));
    let (at, shown) = finish(&half);
    let (code, why) = orchard.refused(&at, &shown);
    assert!(
        code == 422 && why.contains("somebody took it back"),
        "{why}"
    );
    git(&mine, &["revert", "--no-edit", "HEAD"]);
    push();
    orchard.tap(&at, &shown);
    let fourth = ended(&orchard, &task, 2);
    assert_eq!(
        (&fourth["state"], &fourth["number"]),
        (&json!("opened"), &json!(8))
    );

    // Number 8 is closed. What was merged with number 7 is still there. Their names are not used
    // again, also if their branches are gone, and also for the same result.
    let closed = std::fs::read_to_string(&all).unwrap();
    std::fs::write(&all, closed.replace("open", "closed")).unwrap();
    git(&there, &["branch", "-D", branch, text(&third["branch"])]);
    let anew = orchard.get(&path);
    assert_eq!(anew["sends"]["parent"], second["commit"]);
    assert!(text(&anew["text"]).starts_with("It comes after #8, which was closed."));
    better(&orchard, &task, "And once more.");
    let would = orchard.get(&path);
    assert_eq!(would["sends"]["parent"], second["commit"]);
    for one in [&anew, &would] {
        let name = &one["sends"]["branch"];
        assert!(*name != first["branch"] && *name != third["branch"]);
    }

    // Others change the lines that were merged. Git cannot tell then whether a part of the work was
    // taken back, so the page says that, and nothing is refused.
    assert_eq!(would.get("mergedUnsure"), None);
    std::fs::write(mine.join("notes.txt"), "Theirs\n").unwrap();
    git(&mine, &["commit", "--quiet", "-am", "Theirs"]);
    push();
    assert_eq!(orchard.get(&path)["mergedUnsure"], true);

    // The project's work goes to an older branch now, which does not even have the start.
    let upstream = format!("/api/projects/{project}/upstream");
    let named =
        |branch| json!({ "host": "github.com", "repository": "tide/timer", "branch": branch });
    let moves = json!({ "upstream": named("older"), "was": named("main") });
    orchard.tap(&upstream, &moves);
    let why = why_not();
    assert!(why.contains("1 commit that is not in older"), "{why}");
}

/// Orchard ends right after the later commit arrived, and GitHub's pull request does not show it
/// yet. That is no "no".
#[test]
fn a_later_commit_that_arrived_right_before_a_stop_is_found() {
    let place = Place::new();
    let (there, github) = made_up_github(&place);
    follows_its_branch(&there, &github);
    let orchard = Orchard::start(&place);
    let (_, task) = finished_task(&orchard, &place);
    let path = format!("/api/tasks/{task}/pull-request");
    orchard.tap(&path, &send_all(&orchard.get(&path)));
    let first = ended(&orchard, &task, 1);
    better(&orchard, &task, "Quieter.");
    std::fs::remove_file(github.join("arrived")).unwrap();
    std::fs::write(github.join("lags"), "").unwrap();
    orchard.tap(&path, &send_all(&orchard.get(&path)));
    until("the push arrived", || github.join("arrived").exists());
    orchard.stop_with("-KILL");
    std::fs::remove_file(github.join("lags")).unwrap();

    let orchard = Orchard::start(&place);
    let why = why_not(&orchard, &path);
    let says = "can still arrive in pull request #7. Finish it, or send it anew in 10 minutes.";
    assert!(why.contains(says), "{why}");
    let half = ended(&orchard, &task, 1);
    let says = "Nobody knows whether the pull request has it.";
    assert!(text(&half["problem"]).contains(says), "{half}");
    // Now GitHub shows it.
    let all = github.join("all");
    let shows = std::fs::read_to_string(&all).unwrap();
    let shows = shows.replace(text(&first["commit"]), text(&half["commit"]));
    std::fs::write(&all, shows).unwrap();
    assert!(why_not(&orchard, &path).contains("#7 was opened for this result already"));
    let second = ended(&orchard, &task, 1);
    assert_eq!(
        (&second["state"], &second["number"]),
        (&json!("opened"), &json!(7))
    );
}

/// The pull request was closed, and the next one did not get to the end. Then somebody opens the
/// first one again. A task never has two that are open.
#[test]
fn one_that_is_open_again_gets_the_work_and_no_second_one_is_opened() {
    let place = Place::new();
    let (there, github) = made_up_github(&place);
    follows_its_branch(&there, &github);
    let orchard = Orchard::start(&place);
    let (_, task) = finished_task(&orchard, &place);
    let path = format!("/api/tasks/{task}/pull-request");
    let send = |would: &Value| orchard.tap(&path, &send_all(would));
    let posts = || {
        let asked = std::fs::read_to_string(github.join("asked")).unwrap();
        asked.matches("POST").count()
    };
    send(&orchard.get(&path));
    let first = ended(&orchard, &task, 1);
    let open = std::fs::read_to_string(github.join("all")).unwrap();
    let closed = open.replace("open", "closed");
    let seven = |now: &str| std::fs::write(github.join("7"), now).unwrap();
    std::fs::write(github.join("all"), &closed).unwrap();
    std::fs::write(github.join("number"), "8").unwrap();
    seven(&closed);
    better(&orchard, &task, "Quieter.");
    std::fs::write(github.join("refuses"), "").unwrap();
    send(&orchard.get(&path));
    let half = ended(&orchard, &task, 1);
    assert_eq!((&half["state"], posts()), (&json!("half"), 2));
    std::fs::remove_file(github.join("refuses")).unwrap();

    seven(&open);
    let (finish, shown) = (format!("{path}/finish"), json!({ "shown": half["shown"] }));
    let (code, why) = orchard.refused(&finish, &shown);
    let says = "#7 at tide/timer is open again";
    assert!(code == 422 && why.contains(says), "{why}");
    assert_eq!(orchard.get(&path)["sends"]["onto"], 7);

    // It is opened again while Orchard sends another one anew.
    seven(&closed);
    let would = orchard.get(&path);
    assert!(would["sends"].get("onto").is_none(), "{would}");
    std::fs::write(github.join("reopens"), &open).unwrap();
    send(&would);
    let half = ended(&orchard, &task, 1);
    assert!(text(&half["problem"]).contains(says), "{half}");
    assert_eq!((&half["state"], posts()), (&json!("half"), 2));

    let would = orchard.get(&path);
    assert_eq!(
        (&would["sends"]["onto"], &would["sends"]["parent"]),
        (&json!(7), &first["commit"])
    );
    send(&would);
    let last = ended(&orchard, &task, 1);
    assert_eq!(
        (&last["state"], &last["number"]),
        (&json!("opened"), &json!(7)),
        "{last}"
    );

    // Number 8 comes after it and is closed too. Then somebody opens number 7 again.
    let closes = |name: &str| {
        let one = std::fs::read_to_string(github.join("all")).unwrap();
        let one = one.replace("open", "closed");
        std::fs::write(github.join("all"), &one).unwrap();
        std::fs::write(github.join(name), one).unwrap();
    };
    closes("7");
    better(&orchard, &task, "Louder.");
    send(&orchard.get(&path));
    assert_eq!(ended(&orchard, &task, 1)["number"], 8);
    closes("8");
    better(&orchard, &task, "Once more.");
    let would = orchard.get(&path);
    seven(&open);
    let why = why_not(&orchard, &path);
    assert!(why.contains(says), "{why}");
    assert_eq!(orchard.refused(&path, &send_all(&would)).0, 422);
    seven(&closed);
    std::fs::write(github.join("refuses"), "").unwrap();
    send(&orchard.get(&path));
    let half = ended(&orchard, &task, 1);
    std::fs::remove_file(github.join("refuses")).unwrap();
    seven(&open);
    let (code, why) = orchard.refused(&finish, &json!({ "shown": half["shown"] }));
    assert!(code == 422 && why.contains(says), "{why}");
    assert_eq!(posts(), 4);
}

/// The open pull request changes a program of GitHub's, and the later result takes all of that back.
/// So it is the same as at the start, and still something to send and to be warned about.
#[test]
fn a_later_result_can_take_everything_back() {
    let place = Place::new();
    let program = ".github/workflows/check.yml";
    scripts(&place);
    let file = place.repo().join(program);
    std::fs::create_dir_all(file.parent().unwrap()).unwrap();
    std::fs::write(&file, "name: check\n").unwrap();
    place.git(&["add", program]);
    place.git(&["commit", "--quiet", "-m", "Check"]);
    let (there, github) = made_up_github(&place);
    follows_its_branch(&there, &github);
    let writes = |name: &str| {
        let done = "call finish_phase {\"summary\": \"Done\", \"gaps\": [], \"handled\": \"$ids\"}";
        let write = format!("write {program} name: {name}");
        let script = format!("call take_messages {{}}\n{write}\n{done}\nfinish\n");
        place.script("implement", &script);
    };
    writes("other");
    let orchard = Orchard::start(&place);
    let (_, task) = finished_task(&orchard, &place);
    let path = format!("/api/tasks/{task}/pull-request");
    let would = orchard.get(&path);
    assert_eq!(would["sends"]["programs"], json!([program]));
    orchard.tap(&path, &send_all(&would));
    let first = ended(&orchard, &task, 1);
    writes("check");
    better(&orchard, &task, "Not like this.");
    let would = orchard.get(&path);
    assert_eq!(
        (&would["sends"]["onto"], &would["sends"]["programs"]),
        (&json!(7), &json!([program]))
    );
    orchard.tap(&path, &send_all(&would));
    assert_eq!(ended(&orchard, &task, 1)["state"], "opened");
    let tree = |of: &str| git(&there, &["rev-parse", &format!("{of}^{{tree}}")]);
    assert_eq!(tree(text(&first["branch"])), tree("main"));
}

/// Without the space that only makes an answer readable.
fn in_one_line(log: &str) -> String {
    log.split_whitespace().collect()
}

/// What the worker of `Implement` does from now on, before it hands in a result.
fn works(place: &Place, does: &str) {
    let steps =
        format!("call get_brief {{}}\ncall take_messages {{}}\n{does}\n{HANDS_IN}\nfinish\n");
    place.script("implement", &steps);
}

const HANDS_IN: &str =
    "call finish_phase {\"summary\": \"Done\", \"gaps\": [], \"handled\": \"$ids\"}";

/// A task whose base branch others change too, in a clone of their own.
struct Shared<'a> {
    orchard: &'a Orchard,
    task: String,
    path: String,
    mine: PathBuf,
    github: PathBuf,
}

impl<'a> Shared<'a> {
    fn new(orchard: &'a Orchard, place: &Place, there: &Path, github: &Path, task: &str) -> Self {
        let mine = place.path("mine");
        let (from, to) = (there.to_str().unwrap(), mine.to_str().unwrap());
        place.git(&["clone", "--quiet", from, to]);
        Self {
            orchard,
            task: task.to_owned(),
            path: format!("/api/tasks/{task}/pull-request"),
            mine,
            github: github.to_owned(),
        }
    }

    /// The phase where the work begins.
    fn begins(&self) -> Value {
        phase(&self.orchard.task(&self.task), "Implement").clone()
    }

    fn pushes(&self) -> String {
        git(&self.mine, &["push", "--quiet", "origin", "main"]);
        git(&self.mine, &["rev-parse", "HEAD"]).trim().to_owned()
    }

    fn somebody_does(&self, does: impl Fn(&Path)) -> String {
        does(&self.mine);
        git(&self.mine, &["add", "-A"]);
        git(&self.mine, &["commit", "--quiet", "-m", "Theirs"]);
        self.pushes()
    }

    fn somebody_writes(&self, name: &str, text: &str) -> String {
        self.somebody_does(|mine| std::fs::write(mine.join(name), text).unwrap())
    }

    fn somebody_removes(&self, name: &str) -> String {
        self.somebody_does(|mine| std::fs::remove_file(mine.join(name)).unwrap())
    }

    /// Somebody merges what was sent. The next pull request gets the number `next`.
    fn somebody_merges(&self, sent: &Value, next: &str) -> String {
        git(&self.mine, &["fetch", "--quiet"]);
        let branch = format!("origin/{}", text(&sent["branch"]));
        git(
            &self.mine,
            &["merge", "--quiet", "--no-ff", "-m", "It", &branch],
        );
        let commit = self.pushes();
        let all = self.github.join("all");
        let merged = std::fs::read_to_string(&all).unwrap();
        let merged = merged.replace("open", "closed").replace(
            "\"merged_at\":null",
            "\"merged_at\":\"2026-01-01T00:00:00Z\"",
        );
        std::fs::write(&all, &merged).unwrap();
        let number = sent["number"].to_string();
        std::fs::write(self.github.join(number), merged).unwrap();
        std::fs::write(self.github.join("number"), next).unwrap();
        commit
    }

    fn send(&self) -> (Value, Value) {
        let would = self.orchard.get(&self.path);
        self.orchard.tap(&self.path, &send_all(&would));
        (would, ended(self.orchard, &self.task, 1))
    }

    fn reopen(&self, note: &str) {
        let now = self.orchard.task(&self.task);
        let phases = now["phaseDetails"].as_array().unwrap();
        let undoes = phases[1..].iter().map(|one| one["result"]["id"].clone());
        let saves = phases[1..].iter().filter(|one| !one["save"].is_null());
        let saves =
            saves.map(|one| json!({ "phaseId": one["id"], "number": one["save"]["number"] }));
        let body = json!({
            "resultId": phases[0]["result"]["id"], "publication": 1, "closes": [], "note": note,
            "undoes": undoes.collect::<Vec<_>>(), "saves": saves.collect::<Vec<_>>(),
        });
        let id = text(&phases[0]["id"]);
        self.orchard.tap(&format!("/api/phases/{id}/reopen"), &body);
    }

    /// Where the page asks what a tap would bring into the newest save.
    fn would_bring(&self, name: &str, commit: &str) -> String {
        let phase = phase(&self.orchard.task(&self.task), name).clone();
        let save = phase["save"]["number"].as_i64().unwrap_or(0);
        let id = text(&phase["id"]);
        format!("/api/phases/{id}/newer-base?of={commit}&save={save}")
    }

    /// As a page does: where git takes longer than a page waits, the answer comes later.
    fn hears_what_comes(&self, commit: &str) -> Value {
        let path = self.would_bring("Implement", commit);
        let heard = std::cell::RefCell::new(Value::Null);
        until("it is known what would come in", || {
            let (code, said) = self.orchard.try_get(&path).unwrap();
            assert!(code == 200 || goes_on_asking(&said), "{said}");
            heard.replace(said);
            code == 200
        });
        heard.into_inner()
    }

    fn bring(&self, commit: &str) -> (String, Value) {
        let (path, mut body) = resume(&self.orchard.task(&self.task), "Implement");
        body["newerBase"] = commit.into();
        (path, body)
    }

    /// A tap reads the branch again, if that was not done just now. Nobody waits a minute for it here.
    fn is_offered(&self, commit: &str) {
        until("the newer base is offered", || {
            let (to, body) = self.bring(&"1".repeat(40));
            let (code, why) = self.orchard.refused(&to, &body);
            assert_eq!(code, 409, "{why}");
            assert!(why.contains("another newest commit"), "{why}");
            self.begins()["newerBase"] == *commit
        });
    }

    fn until_result(&self) {
        self.orchard.until_status(&self.task, "Implement", "result");
    }

    /// The owner reopens the work and brings the newest base branch in. What the worker reads and
    /// Orchard says of it is in the answer, without any spaces.
    fn goes_on_with(&self, commit: &str) -> String {
        self.reopen("Go on.");
        self.is_offered(commit);
        let would = self.hears_what_comes(commit);
        let (to, body) = self.bring(commit);
        self.orchard.tap(&to, &body);
        self.until_result();
        would.to_string() + &in_one_line(&self.orchard.log_text(&self.begins()))
    }

    /// The owner accepts all of it.
    fn rest(&self) {
        self.orchard.accept(&self.task, "Implement", true);
        for name in ["Verify", "Review"] {
            self.orchard.resume(&self.task, name);
            self.orchard.until_status(&self.task, name, "result");
            self.orchard.accept(&self.task, name, true);
        }
    }

    fn goes_on(&self) {
        self.reopen("Go on.");
        self.orchard.resume(&self.task, "Implement");
        self.until_result();
        self.rest();
    }
}

fn goes_on_asking(said: &Value) -> bool {
    said["message"]
        == "Git did not answer in time. Orchard goes on asking it, and the answer comes here."
}

/// On a busy computer git needs longer than a page waits. It is asked once all the same, and the page
/// hears when it answered.
#[test]
fn what_would_come_in_is_told_later_if_git_is_slow() {
    let place = Place::new();
    let (there, github) = made_up_github(&place);
    follows_its_branch(&there, &github);
    works(&place, "write notes.txt Mine");
    place.before_git("");
    let limit = place.path("limit");
    let limited = Some(("ORCHARD_PATIENCE", limit.to_str().unwrap()));
    let orchard = Orchard::start_as(&place, limited);
    let (project, task) = finished_task(&orchard, &place);
    let task = Shared::new(&orchard, &place, &there, &github, &task);
    let theirs = task.somebody_writes("notes.txt", "Theirs\n");
    task.reopen("Quieter.");
    task.is_offered(&theirs);

    let (slow, merges) = (place.path("slow"), place.path("merges"));
    std::fs::write(&slow, "").unwrap();
    place.before_git(&format!(
        "case \"$1\" in merge-tree) echo one >> '{}'; while [ -e '{}' ]; do sleep 0.1; done;; esac",
        merges.display(),
        slow.display()
    ));
    let path = task.would_bring("Implement", &theirs);
    let asks = || orchard.try_get(&path).unwrap();
    std::fs::write(&limit, "300").unwrap();
    until("git is at work on it", || {
        let (_, said) = asks();
        assert!(goes_on_asking(&said), "{said}");
        merges.exists()
    });
    let (_, said) = asks();
    assert!(goes_on_asking(&said), "{said}");
    let news = orchard.events();
    std::fs::remove_file(slow).unwrap();
    // Nothing else tells only of the project here.
    let its = format!("\"projects\":[\"{project}\"]");
    until("the page is told to look again", || {
        news.try_iter().any(|line| line.contains(&its))
    });
    let (code, said) = asks();
    assert_eq!(
        (code, &said["conflicts"]),
        (200, &json!(["notes.txt"])),
        "{said}"
    );
    let merged = std::fs::read_to_string(merges).unwrap();
    assert_eq!(merged.lines().count(), 1, "nobody began anew");
}

/// One git that never ends keeps nobody waiting for it for good.
#[test]
fn what_would_come_in_is_given_up_if_git_hangs() {
    let place = Place::new();
    let (there, github) = made_up_github(&place);
    follows_its_branch(&there, &github);
    works(&place, "write notes.txt Mine");
    place.before_git("");
    let orchard = Orchard::start_as(&place, Some(("ORCHARD_LIMITS", "what comes=7000")));
    let (_, task) = finished_task(&orchard, &place);
    let task = Shared::new(&orchard, &place, &there, &github, &task);
    let theirs = task.somebody_writes("notes.txt", "Theirs\n");
    task.reopen("Quieter.");
    task.is_offered(&theirs);

    let hangs = place.path("hangs");
    std::fs::write(&hangs, "").unwrap();
    place.before_git(&format!(
        "case \"$*\" in *'rev-list --count'*) while [ -e '{}' ]; do sleep 0.1; done;; esac",
        hangs.display()
    ));
    let path = task.would_bring("Implement", &theirs);
    let (_, said) = orchard.try_get(&path).unwrap();
    assert!(goes_on_asking(&said), "{said}");
    until("it is given up", || {
        let (code, said) = orchard.try_get(&path).unwrap();
        assert_ne!(code, 200, "{said}");
        said.to_string().contains("did not answer for a minute")
    });
    std::fs::remove_file(hangs).unwrap();
}

/// The base branch goes on while a task is open. The owner brings it in with Continue. The next
/// worker gets both sides of what does not fit, and cannot hand in a result before that is solved.
/// The open pull request then gets one commit that says to GitHub what came in.
#[test]
fn the_newest_base_branch_comes_into_open_work_when_the_owner_wants_it() {
    let place = Place::new();
    let (there, github) = made_up_github(&place);
    follows_its_branch(&there, &github);
    let script = |does: &str| works(&place, does);
    script("write notes.txt Mine");
    let orchard = Orchard::start(&place);
    let (_, task) = finished_task(&orchard, &place);
    let task = Shared::new(&orchard, &place, &there, &github, &task);
    let (path, mine) = (&task.path, &task.mine);
    let (_, first) = task.send();
    let before = task.begins();
    assert_eq!(before.get("newerBase"), None, "it is accepted");

    task.somebody_writes("other.txt", "Theirs\n");
    let theirs = task.somebody_writes("notes.txt", "Theirs\n");

    task.reopen("Quieter.");
    task.is_offered(&theirs);

    let name = "main at github.com/tide/timer";
    let said = json!({ "branch": name, "commits": 2, "conflicts": ["notes.txt"], "takenBack": [] });
    let would = task.would_bring("Implement", &theirs);
    assert_eq!(task.hears_what_comes(&theirs), said);
    let refuses = |path: &str| orchard.try_get(path).unwrap().0;
    assert_eq!(refuses(&format!("{would}1")), 409, "there is no such save");
    assert_eq!(refuses(&task.would_bring("Verify", &theirs)), 422);

    // Handing it in at once is refused. The run goes on, and solves it.
    script(&format!("{HANDS_IN}\nwrite notes.txt Mine and theirs"));
    let (to, mut body) = task.bring(&theirs);
    body["requestId"] = "bring-it-in-1".into();
    let again = orchard.tap(&to, &body);
    assert_eq!(orchard.tap(&to, &body)["id"], again["id"], "the same tap");
    task.until_result();
    let now = task.begins();
    let log = orchard.log_text(&now);
    let says = format!("Brought in the newest {name}. This did not fit: notes.txt.");
    assert!(log.contains(&says), "{log}");
    assert!(
        log.contains("Both sides of a conflict are still in notes.txt."),
        "{log}"
    );
    assert!(
        in_one_line(&log).contains("\"conflicts\":[\"notes.txt\"]"),
        "{log}"
    );
    assert_eq!(now["baseCommit"], *theirs, "the work begins there now");
    assert_eq!(now["save"]["number"], 3);
    let changed = |commit: &Value| {
        let id = text(&now["id"]);
        let of = orchard.get(&format!("/api/phases/{id}/changes?of={}", text(commit)));
        let files = of["files"].as_array().unwrap().iter();
        let files: Vec<_> = files.map(|file| text(&file["path"]).to_owned()).collect();
        (of["from"].clone(), files)
    };
    let own = vec!["notes.txt".to_owned()];
    assert_eq!(
        changed(&now["save"]["commit"]),
        (json!(theirs), own.clone())
    );
    assert_eq!(
        changed(&before["save"]["commit"]),
        (before["baseCommit"].clone(), own),
        "what was accepted before still shows what it showed"
    );
    task.rest();
    let (would, second) = task.send();
    let sends = &would["sends"];
    assert_eq!(
        (&sends["onto"], &sends["parent"], &sends["joined"]),
        (&json!(7), &first["commit"], &json!(theirs))
    );
    assert_eq!(would["conflicts"], json!([]));
    assert_eq!(would["changes"]["files"].as_array().unwrap().len(), 1);
    assert_eq!(
        (&second["state"], &second["changed"]),
        (&json!("opened"), &json!(false))
    );
    let at = |commit: &Value| git(&there, &["show", "-s", "--format=%P", text(commit)]);
    let parents = format!("{} {theirs}", text(&first["commit"]));
    assert_eq!(at(&second["commit"]).trim(), parents);

    // They merge it as a squash, and somebody goes on. The next pull request starts from there.
    git(mine, &["fetch", "--quiet"]);
    let branch = format!("origin/{}", text(&first["branch"]));
    git(mine, &["merge", "--quiet", "--squash", &branch]);
    let newest = task.somebody_writes("third.txt", "Theirs\n");
    let all = github.join("all");
    let closed = std::fs::read_to_string(&all)
        .unwrap()
        .replace("open", "closed");
    std::fs::write(&all, &closed).unwrap();
    std::fs::write(github.join("7"), closed).unwrap();
    std::fs::write(github.join("number"), "8").unwrap();
    task.reopen("Louder.");
    task.is_offered(&newest);
    script("append notes.txt Louder");
    let (to, body) = task.bring(&newest);
    orchard.tap(&to, &body);
    task.until_result();
    let log = orchard.log_text(&task.begins());
    assert!(in_one_line(&log).contains("\"conflicts\":[]"), "{log}");
    task.rest();
    let (would, third) = task.send();
    assert_eq!(
        (&would["sends"]["parent"], would["sends"].get("joined")),
        (&json!(newest), None)
    );
    assert_eq!(would["changes"]["files"][0]["added"], 1, "only what is new");
    assert_eq!(
        (&third["state"], &third["number"]),
        (&json!("opened"), &json!(8))
    );

    // Number 8 is merged after the newer base came into the work, so that one does not have it. The
    // next commit goes on top of what was sent, and only what is new counts as this task's.
    task.reopen("Softer.");
    let newest = task.somebody_writes("fourth.txt", "Theirs\n");
    task.is_offered(&newest);
    script("append notes.txt Softer");
    let (to, body) = task.bring(&newest);
    orchard.tap(&to, &body);
    task.until_result();
    git(mine, &["fetch", "--quiet"]);
    let branch = format!("origin/{}", text(&third["branch"]));
    git(mine, &["merge", "--quiet", "--no-ff", "-m", "It", &branch]);
    git(mine, &["push", "--quiet", "origin", "main"]);
    let merged = std::fs::read_to_string(&all).unwrap();
    let merged = merged.replace("open", "closed");
    let merged = merged.replace(
        "\"merged_at\":null",
        "\"merged_at\":\"2026-01-01T00:00:00Z\"",
    );
    std::fs::write(&all, merged).unwrap();
    task.rest();
    let would = orchard.get(path);
    let sends = &would["sends"];
    assert_eq!(
        (sends.get("onto"), &sends["parent"], &sends["joined"]),
        (None, &third["commit"], &json!(newest))
    );
    assert_eq!(would["conflicts"], json!([]));
    git(mine, &["revert", "--no-edit", "-m", "1", "HEAD"]);
    git(mine, &["push", "--quiet", "origin", "main"]);
    assert!(why_not(&orchard, path).contains("somebody took it back"));

    // The owner brings that in too. Then it is known where the work goes on from, and the next
    // commit has all that the task still wants.
    let newest = git(mine, &["rev-parse", "HEAD"]).trim().to_owned();
    task.reopen("All of it.");
    task.is_offered(&newest);
    script("write notes.txt All");
    let (to, body) = task.bring(&newest);
    orchard.tap(&to, &body);
    task.until_result();
    task.rest();
    assert_eq!(orchard.get(path)["sends"]["parent"], *newest);
}

/// Somebody takes work back that was merged. Then the next commit would arrive without it, however
/// often the base branch came in before. Whoever brings that in hears of it, though git sees no
/// conflict.
#[test]
fn work_that_somebody_took_back_is_never_lost_without_a_word() {
    let place = Place::new();
    let (there, github) = made_up_github(&place);
    follows_its_branch(&there, &github);
    let all = ["one.txt", "two.txt", "three.txt"];
    works(
        &place,
        &all.map(|name| format!("write {name} Mine")).join("\n"),
    );
    let orchard = Orchard::start(&place);
    let (_, task) = finished_task(&orchard, &place);
    let task = Shared::new(&orchard, &place, &there, &github, &task);
    let (_, first) = task.send();

    // Number 7 is merged and comes in with the base branch. Number 8 has only what is new.
    let newest = task.somebody_merges(&first, "8");
    works(&place, "write more.txt Mine");
    let log = task.goes_on_with(&newest);
    assert_eq!(log.matches("takenBack").count(), 1, "{log}");
    assert!(log.contains("\"takenBack\":[]"), "{log}");
    task.rest();
    let (would, second) = task.send();
    assert_eq!(would["changes"]["files"].as_array().unwrap().len(), 1);
    assert_eq!(second["number"], 8, "{second}");
    task.somebody_merges(&second, "9");

    // Somebody takes a part of number 7 back. The newest one that is merged has nothing of that.
    works(&place, "append more.txt Louder");
    task.goes_on();
    assert_eq!(orchard.get(&task.path)["sends"]["parent"], second["commit"]);
    let newest = task.somebody_removes("one.txt");
    let why = why_not(&orchard, &task.path);
    assert!(why.contains("somebody took it back, in one.txt."), "{why}");
    works(&place, "write more.txt Mine and louder");
    let log = task.goes_on_with(&newest);
    assert_eq!(
        log.matches("\"takenBack\":[\"one.txt\"]").count(),
        2,
        "{log}"
    );
    let says = "Somebodytookworkofthistaskoutthereagain:one.txt.";
    assert!(log.contains(says), "{log}");
    task.rest();
    assert_eq!(orchard.get(&task.path)["sends"]["parent"], *newest);

    // That one is known now. Another one is not.
    task.somebody_removes("two.txt");
    let why = why_not(&orchard, &task.path);
    assert!(why.contains("somebody took it back, in two.txt."), "{why}");
}

/// A worker can solve a conflict by keeping what the task had. Then no file is another one than at
/// GitHub, and the pull request there needs the commit all the same.
#[test]
fn the_side_of_the_task_can_be_all_that_solves_a_conflict() {
    let place = Place::new();
    let (there, github) = made_up_github(&place);
    follows_its_branch(&there, &github);
    works(&place, "write notes.txt Mine");
    let orchard = Orchard::start(&place);
    let (_, task) = finished_task(&orchard, &place);
    let task = Shared::new(&orchard, &place, &there, &github, &task);
    let (_, first) = task.send();

    // Others add a file and take it out again. The pull request has nothing to learn from that.
    task.somebody_writes("extra.txt", "Theirs\n");
    let newest = task.somebody_removes("extra.txt");
    task.goes_on_with(&newest);
    task.rest();
    let why = why_not(&orchard, &task.path);
    assert!(
        why.contains("the same files as what you sent before"),
        "{why}"
    );

    let programs = ".github/workflows/theirs.yml";
    task.somebody_does(|mine| {
        std::fs::create_dir_all(mine.join(".github/workflows")).unwrap();
        std::fs::write(mine.join(programs), "on: push\n").unwrap();
    });
    task.somebody_writes("other.txt", "Theirs\n");
    let theirs = task.somebody_writes("notes.txt", "Theirs\n");

    // The first worker ends without a result. Nothing else can come in before one is there.
    place.script("implement", "call get_brief {}\nfinish\n");
    task.reopen("Go on.");
    task.is_offered(&theirs);
    let (to, body) = task.bring(&theirs);
    orchard.tap(&to, &body);
    until("the run is over", || task.begins()["status"] == "continue");
    let newer = task.somebody_writes("other.txt", "Theirs too\n");
    until("the page hears it too", || {
        let (code, why) = orchard
            .try_get(&task.would_bring("Implement", &newer))
            .unwrap();
        code == 422 && text(&why["message"]).contains("came into this work already")
    });
    let (to, body) = task.bring(&newer);
    let (code, why) = orchard.refused(&to, &body);
    assert!(
        code == 422 && why.contains("came into this work already"),
        "{why}"
    );
    works(&place, "write notes.txt Mine");
    orchard.resume(&task.task, "Implement");
    task.until_result();
    let briefs = || {
        let log = in_one_line(&orchard.log_text(&task.begins()));
        log.matches("\"conflicts\":[\"notes.txt\"]").count()
    };
    assert_eq!(briefs(), 2, "the second worker hears of it too");
    task.rest();

    let (would, second) = task.send();
    let sends = &would["sends"];
    assert_eq!(
        (&sends["onto"], &sends["joined"], &sends["programs"]),
        (&json!(7), &json!(theirs), &json!([])),
        "what others run there is not this task's"
    );
    assert_eq!(would["conflicts"], json!([]));
    assert_eq!(second["state"], "opened", "{second}");
    let sent = text(&second["commit"]);
    let parents = git(&there, &["show", "-s", "--format=%P", sent]);
    assert_eq!(
        parents.trim(),
        format!("{} {theirs}", text(&first["commit"]))
    );
    git(&there, &["merge-tree", "--write-tree", "main", sent]);
    assert!(why_not(&orchard, &task.path).contains("was opened for this result already"));

    // It is merged. What others do with their own files later is no loss of this work.
    task.somebody_merges(&second, "8");
    task.somebody_removes("other.txt");
    works(&place, "append notes.txt Louder");
    task.goes_on();
    assert_eq!(briefs(), 2, "after a result it is over");
    let would = orchard.get(&task.path);
    assert_eq!(would["sends"]["parent"], second["commit"]);
    assert_eq!(would["changes"]["files"].as_array().unwrap().len(), 1);

    // Somebody rewrites the base branch, and the owner takes that over. Then nobody could tell what
    // others did from this task's work.
    task.reopen("Go on.");
    let mine = &task.mine;
    git(mine, &["checkout", "--quiet", "--orphan", "anew"]);
    git(mine, &["commit", "--quiet", "-m", "Anew"]);
    git(mine, &["push", "--quiet", "--force", "origin", "anew:main"]);
    let anew = git(mine, &["rev-parse", "HEAD"]);
    place.git(&["fetch", "--quiet", there.to_str().unwrap(), "main"]);
    place.git(&["reset", "--quiet", "--hard", "FETCH_HEAD"]);
    let (to, body) = task.bring(anew.trim());
    until("the rewritten one is refused", || {
        let (code, why) = orchard.refused(&to, &body);
        assert!(
            code == 422 || why.contains("another newest commit"),
            "{why}"
        );
        why.contains("rewrote its history")
    });
    let why = why_not(&orchard, &task.would_bring("Implement", anew.trim()));
    assert!(why.contains("rewrote its history"), "{why}");

    // It goes back behind the start. The page hears why, and not that nothing would come in.
    let back = git(mine, &["rev-list", "--max-parents=0", &theirs]);
    let to = format!("{}:main", back.trim());
    git(mine, &["push", "--quiet", "--force", "origin", &to]);
    place.git(&["reset", "--quiet", "--hard", back.trim()]);
    // The page reads the branch again for that, and nobody has to tap or to wait a minute.
    let says = "does not have the commit that this work began at";
    let asks = task.would_bring("Implement", back.trim());
    until("the page hears of the old one", || {
        why_not(&orchard, &asks).contains(says)
    });
}

/// It is merged and not done, because its flag is off. So there is nothing to send any more. Then
/// somebody takes the merge back at GitHub, and the owner says so.
#[test]
fn what_is_merged_behind_a_flag_is_not_sent_and_asks_for_nothing() {
    let place = Place::new();
    let (there, github) = made_up_github(&place);
    let orchard = Orchard::start(&place);
    let (_, alarms) = finished_task(&orchard, &place);
    let at = |rest: &str| format!("/api/tasks/{alarms}/{rest}");
    let plan = json!({ "version": 0, "flag": "alarms", "waits": [] });
    orchard.tap(&at("waits"), &plan);
    let would = orchard.get(&at("pull-request"));
    let asks = || {
        let inbox = orchard.get("/api/inbox");
        let mut items = inbox["items"].as_array().unwrap().iter();
        items.any(|item| item["kind"] == "pull_request" && item["section"] == "needs_you")
    };
    let says_merged = |reached: bool| {
        until("the owner said it", || {
            let task = orchard.task(&alarms);
            let words = task["plan"]["words"].as_array().unwrap().iter();
            let newest = words.filter_map(|word| word["number"].as_i64()).max();
            let say = json!({
                "resultId": would["sends"]["resultId"], "flag": "alarms", "newest": newest.unwrap_or(0),
                "point": "merged", "reached": reached,
            });
            orchard.try_tap(&at("points"), &say).unwrap().0 == 200
        });
        orchard.task(&alarms)
    };
    let refused = |why: &str| {
        let (code, answer) = orchard.try_get(&at("pull-request")).unwrap();
        assert!(code == 422, "{answer}");
        assert!(text(&answer["message"]).contains(why), "{answer}");
    };

    std::fs::write(github.join("refuses"), "").unwrap();
    let send = json!({ "sends": would["sends"], "title": "Alarms", "text": "Mine" });
    orchard.tap(&at("pull-request"), &send);
    assert_eq!(ended(&orchard, &alarms, 1)["state"], "half");
    assert!(asks());

    let merged = says_merged(true);
    assert_eq!(merged["stage"], "on_its_way");
    assert_eq!(
        merged["plan"]["merged"],
        json!([would["sends"]["resultId"]])
    );
    assert!(!asks(), "there is nothing to finish");
    refused("This task is merged already.");

    let accepted = branch_of(&orchard, &place, &alarms);
    let (mine, repo) = (place.path("mine"), place.repo());
    let from = there.to_str().unwrap();
    place.git(&["clone", "--quiet", from, mine.to_str().unwrap()]);
    git(
        &mine,
        &["fetch", "--quiet", repo.to_str().unwrap(), &accepted],
    );
    git(
        &mine,
        &["merge", "--quiet", "--no-ff", "-m", "Alarms", "FETCH_HEAD"],
    );
    git(&mine, &["revert", "--no-edit", "-m", "1", "HEAD"]);
    git(&mine, &["push", "--quiet", "origin", "main"]);
    let not_merged = says_merged(false);
    assert_eq!(not_merged["plan"]["merged"], json!([]));
    assert!(asks());
    until("the branch is read again", || {
        let answer = orchard.try_get(&at("pull-request")).unwrap().1;
        let why = answer["message"].as_str().unwrap_or_default();
        why.starts_with("The history of main at tide/timer contains")
    });
    refused("even if somebody took the work back there since");
}

#[test]
fn a_squash_is_seen_by_the_commit_that_github_names_for_it() {
    let place = Place::new();
    let (there, github) = made_up_github(&place);
    let orchard = Orchard::start(&place);
    let (project, alarms) = finished_task(&orchard, &place);
    let path = format!("/api/tasks/{alarms}/pull-request");
    let shown = orchard.get(&path);
    let send = json!({ "sends": shown["sends"], "title": "Alarms", "text": "Mine" });
    orchard.tap(&path, &send);
    let open = ended(&orchard, &alarms, 1);
    assert_eq!(open["stands"], "open", "{open}");

    // A start of something that waits for it looks at once.
    let bells = orchard.add_task(&project, "Bells");
    waits_for(&orchard, &bells, &alarms);
    let sees = |what: &str, seen: &dyn Fn(&Value) -> bool| {
        until(what, || {
            let (path, body) = start(&orchard.task(&bells), "Implement");
            orchard.try_tap(&path, &body).unwrap();
            seen(&orchard.task(&alarms))
        });
        orchard.task(&alarms)
    };
    let all = github.join("all");
    let listed = std::fs::read_to_string(&all).unwrap();
    std::fs::write(&all, "nothing").unwrap();
    let task = sees("nobody can be asked", &|task| {
        !task["pullRequest"]["problem"].is_null()
    });
    let problem = text(&task["pullRequest"]["problem"]);
    assert!(problem.contains("cannot ask how it stands now"), "{task}");

    // They squash it, and remove the branch.
    let mine = place.path("mine");
    let (from, to) = (there.to_str().unwrap(), mine.to_str().unwrap());
    place.git(&["clone", "--quiet", from, to]);
    let branch = text(&open["branch"]);
    let theirs = format!("origin/{branch}");
    git(&mine, &["merge", "--quiet", "--squash", &theirs]);
    git(&mine, &["commit", "--quiet", "-m", "Alarms (#7)"]);
    let gone = format!(":{branch}");
    git(&mine, &["push", "--quiet", "origin", "main", &gone]);
    let squashed = git(&mine, &["rev-parse", "HEAD"]).trim().to_owned();

    // One with something else in it proves nothing, whatever became of it.
    let sent = text(&open["commit"]);
    let names = |head: &str, merged: &str| {
        let mut one = serde_json::from_str::<Value>(&listed).unwrap()[0].clone();
        one["head"]["sha"] = head.into();
        one["state"] = "closed".into();
        one["merged_at"] = serde_json::from_str(merged).unwrap();
        one["merge_commit_sha"] = squashed.as_str().into();
        std::fs::write(&all, json!([one]).to_string()).unwrap();
    };
    names(&"1".repeat(40), "null");
    let task = sees("it is closed", &|task| {
        task["pullRequest"]["stands"] == "closed"
    });
    let problem = text(&task["pullRequest"]["problem"]);
    assert!(
        problem.contains("something else than what you sent"),
        "{task}"
    );
    assert!(!problem.contains("cannot ask"), "{task}");
    assert_eq!(task["pullRequest"]["changed"], true);
    assert_eq!(task["stage"], "on_its_way");

    names(sent, "\"2026-01-01T00:00:00Z\"");
    let task = sees("the squash is seen", &|task| task["stage"] == "done");
    assert_eq!(task["pullRequest"]["stands"], "merged");
    let words = task["plan"]["words"].as_array().unwrap();
    let proof = text(&words.last().unwrap()["proof"]);
    let wanted = format!("has {squashed}, which GitHub names for the merge of pull request #7");
    assert!(proof.ends_with(&wanted), "{proof}");
}

#[test]
fn a_start_asks_about_what_it_waits_for_and_about_nothing_that_is_over() {
    let place = Place::new();
    let (_, github) = made_up_github(&place);
    let orchard = Orchard::start(&place);
    let (project, alarms) = finished_task(&orchard, &place);
    let bells = orchard.add_task(&project, "Bells");
    orchard.accept_all(&bells);
    for (task, number) in [(&alarms, "7"), (&bells, "8")] {
        std::fs::write(github.join("number"), number).unwrap();
        // The list that is looked through for one of the same branch.
        std::fs::write(github.join("all"), "[]").unwrap();
        let path = format!("/api/tasks/{task}/pull-request");
        let sends = orchard.get(&path)["sends"].clone();
        orchard.tap(
            &path,
            &json!({ "sends": sends, "title": "It", "text": "Mine" }),
        );
        assert_eq!(ended(&orchard, task, 1)["number"].to_string(), number);
        std::fs::copy(github.join("all"), github.join(number)).unwrap();
    }
    let now = |number: &str, was: &str, is: &str| {
        let one = std::fs::read_to_string(github.join(number)).unwrap();
        assert!(one.contains(was), "{one}");
        std::fs::write(github.join(number), one.replace(was, is)).unwrap();
    };
    let chimes = orchard.add_task(&project, "Chimes");
    let try_start = || {
        let (path, body) = start(&orchard.task(&chimes), "Implement");
        orchard.try_tap(&path, &body).unwrap();
    };
    let sent = |task: &str| orchard.task(task)["pullRequest"].clone();

    // It does not wait for the first one, which would get no answer.
    waits_for(&orchard, &chimes, &bells);
    std::fs::write(github.join("silent-7"), "").unwrap();
    now("8", "open", "closed");
    try_start();
    assert_eq!(sent(&bells)["stands"], "closed");

    // Now it does, and that one is gone. The other one can be asked all the same.
    waits_for_all(&orchard, &chimes, &[&alarms, &bells]);
    std::fs::rename(github.join("silent-7"), github.join("gone-7")).unwrap();
    now("8", "closed", "open");
    // Nobody asks twice within these.
    sleep(Duration::from_secs(5));
    try_start();
    assert_eq!(sent(&bells)["stands"], "open");
    let problem = sent(&alarms)["problem"].clone();
    assert!(
        text(&problem).contains("There is no pull request #7 in tide/timer"),
        "{problem}"
    );

    // The owner says that one is merged, and drops the other one. Nobody asks about them again.
    let shown = orchard.task(&alarms);
    let say = json!({
        "resultId": accepted(&shown), "newest": 0, "point": "merged", "reached": true,
        "note": "By hand.",
    });
    orchard.tap(&format!("/api/tasks/{alarms}/points"), &say);
    let drop = dropping(&orchard.task(&bells));
    orchard.tap(&format!("/api/tasks/{bells}/drop"), &drop);
    std::fs::remove_file(github.join("asked")).unwrap();
    sleep(Duration::from_secs(5));
    try_start();
    assert!(sent(&alarms)["problem"].is_null());
    let asked = std::fs::read_to_string(github.join("asked")).unwrap_or_default();
    assert!(!asked.contains("pulls/"), "{asked}");
}

#[test]
fn another_pull_request_takes_the_place_of_a_half_one_once_that_cannot_arrive() {
    let place = Place::new();
    let (there, github) = made_up_github(&place);
    let answers = |how: &str, on: bool| {
        let file = github.join(how);
        if on {
            std::fs::write(file, "").unwrap();
        } else {
            std::fs::remove_file(file).unwrap();
        }
    };
    let (orchard, hold) = Orchard::start_and_hold_at(&place, "send recorded");
    let (_, task) = finished_task(&orchard, &place);
    let path = format!("/api/tasks/{task}/pull-request");
    let send = |shown: &Value| {
        let mut send = json!({ "sends": shown["sends"], "title": "Alarms", "text": "Mine" });
        if let Some(old) = shown.get("instead") {
            send["instead"] = old.clone();
        }
        send
    };

    // What the owner hears of it under "Needs you".
    let rows = |orchard: &Orchard| {
        let items = orchard.get("/api/inbox")["items"].clone();
        let items = items.as_array().unwrap().iter();
        let ours = items.filter(|item| item["kind"] == "pull_request");
        ours.cloned().collect::<Vec<_>>()
    };
    let row = |orchard: &Orchard, half: &Value| {
        let [row] = &rows(orchard)[..] else {
            panic!("{half}");
        };
        assert_eq!(
            (&row["taskId"], &row["section"]),
            (&json!(task), &json!("needs_you"))
        );
        assert_eq!(row["detail"], half["problem"]);
        row["id"].clone()
    };

    // The tap is written down, and then nothing about the task can be read for a while.
    let first = orchard.get(&path);
    assert!(
        rows(&orchard).is_empty(),
        "nobody has to send accepted work"
    );
    answers("refuses", true);
    hold.on();
    std::thread::scope(|scope| {
        scope.spawn(|| orchard.try_tap(&path, &send(&first)));
        hold.until_there();
        place.sql("ALTER TABLE revisions RENAME TO away; UPDATE clock SET last=last");
        hold.go_on();
    });
    until("it was sent", || github.join("posted").exists());
    place.sql("ALTER TABLE away RENAME TO revisions; UPDATE clock SET last=last");
    let half = ended(&orchard, &task, 1);
    let problem = text(&half["problem"]);
    assert!(
        problem.contains("no pull request for main has this commit"),
        "{half}"
    );
    let first_row = row(&orchard, &half);
    // It is known what is there, so a look that fails has nothing to add.
    let all = github.join("all");
    let hide = || std::fs::rename(&all, github.join("away")).unwrap();
    let show = || std::fs::rename(github.join("away"), &all).unwrap();
    let cannot_look = |orchard: &Orchard| {
        let (code, why) = orchard.try_get(&path).unwrap();
        assert_ne!(code, 200, "{why}");
        text(&why["message"]).to_owned()
    };
    let problem_of = |orchard: &Orchard| orchard.task(&task)["pullRequest"]["problem"].clone();
    hide();
    cannot_look(&orchard);
    assert_eq!(problem_of(&orchard), half["problem"]);
    show();
    // Its result was taken back, so there is nothing to finish now.
    let result = text(&half["resultId"]);
    let superseded = |yes| format!("UPDATE results SET superseded={yes} WHERE id='{result}'");
    place.sql(&superseded(1));
    assert!(rows(&orchard).is_empty());
    place.sql(&superseded(0));

    // Only the commit that the owner agreed to goes on.
    let finish = format!("{path}/finish");
    place.sql("UPDATE sendings SET commit_id=parent");
    orchard.tap(&finish, &json!({ "shown": half["shown"] }));
    let other = ended(&orchard, &task, 2);
    let problem = text(&other["problem"]);
    assert!(problem.contains("another commit"), "{other}");
    place.sql(&format!(
        "UPDATE sendings SET commit_id='{}'",
        text(&half["commit"])
    ));
    let half = orchard.task(&task)["pullRequest"].clone();
    assert_ne!(
        row(&orchard, &half),
        first_row,
        "another try that failed is news"
    );

    let waited = place.path("waited");
    // The owner agreed to send it to a repository that only a few could read. The data is of a
    // version that did not ask whether the company can.
    let orchard = {
        orchard.stop();
        place.sql(ONE_FOR_EACH_TASK);
        place.sql(
            "ALTER TABLE sendings DROP COLUMN internal; ALTER TABLE sendings DROP COLUMN merged_as;
            ALTER TABLE sendings DROP COLUMN let_be;
            PRAGMA user_version = 13;
            UPDATE clock SET last=last",
        );
        Orchard::start_as(&place, Some(("ORCHARD_WAITED", waited.to_str().unwrap())))
    };
    assert_eq!(orchard.task(&task)["pullRequest"], half);
    let shown = json!({ "shown": half["shown"] });
    answers("internal", true);
    let (code, why) = orchard.refused(&finish, &shown);
    assert!(code == 422 && why.contains("in the company"), "{why}");
    answers("internal", false);
    answers("public", true);
    let (code, why) = orchard.refused(&finish, &shown);
    assert!(code == 422 && why.contains("Everybody can read"), "{why}");

    // GitHub said no to the first one, so another one can take its place at once.
    let second = orchard.get(&path);
    assert_eq!(second["instead"], half["shown"]);
    assert_eq!(second["sends"]["public"], true);
    // What the owner wrote for the first one is still theirs.
    assert_eq!(
        (&second["title"], &second["text"]),
        (&json!("Alarms"), &json!("Mine"))
    );
    assert_ne!(second["sends"]["branch"], first["sends"]["branch"]);
    // The first branch stays there, and the owner has to hear about it.
    let branches = |all: &Value| {
        let all = all.as_array().unwrap().iter();
        all.map(|one| one["branch"].clone()).collect::<Vec<_>>()
    };
    let one = |shown: &Value| vec![shown["sends"]["branch"].clone()];
    assert_eq!(branches(&second["leaves"]), one(&first));
    answers("refuses", false);
    answers("broken", true);
    orchard.tap(&path, &send(&second));
    let half = ended(&orchard, &task, 1);
    assert_eq!(half["branch"], second["sends"]["branch"]);
    assert_eq!(branches(&half["left"]), one(&first));

    // Of this one only the answer was lost. A third one could be a second pull request.
    let (code, why) = orchard.try_get(&path).unwrap();
    let why = text(&why["message"]);
    assert!(code == 422 && why.contains("in 10 minutes"), "{why}");
    let mut third = send(&second);
    third["instead"] = half["shown"].clone();
    assert_eq!(orchard.refused(&path, &third).0, 422);
    assert!(rows(&orchard).is_empty(), "it can still arrive by itself");

    answers("broken", false);
    hide();
    cannot_look(&orchard);
    assert_eq!(
        problem_of(&orchard),
        half["problem"],
        "it is too early to say why"
    );
    assert!(rows(&orchard).is_empty());

    // The time of day says that it was long ago, but it can jump.
    place.sql("UPDATE sendings SET unsure_since=0 WHERE state='half'");
    cannot_look(&orchard);
    assert_eq!(problem_of(&orchard), half["problem"]);
    show();
    let (code, why) = orchard.try_get(&path).unwrap();
    let why = text(&why["message"]);
    assert!(code == 422 && why.contains("in 10 minutes"), "{why}");
    hide();

    // Ten minutes later GitHub does not answer. Only the owner can go on now, and hears why. Nobody
    // is called before Orchard has looked, such as after a night with the computer closed.
    std::fs::write(&waited, "").unwrap();
    assert!(rows(&orchard).is_empty());
    let why = cannot_look(&orchard);
    let waits = orchard.task(&task)["pullRequest"].clone();
    assert!(text(&waits["problem"]).contains(&why), "{waits}");
    row(&orchard, &waits);
    // They leave it as it is, but only what they read.
    let leave = format!("{path}/leave");
    let left = |problem: &Value| json!({ "shown": waits["shown"], "problem": problem });
    assert_eq!(orchard.refused(&leave, &left(&half["problem"])).0, 409);
    row(&orchard, &waits);
    let alone = orchard.tap(&leave, &left(&waits["problem"]))["pullRequest"].clone();
    assert_eq!(
        (&alone["letBe"], &alone["problem"]),
        (&json!(true), &waits["problem"])
    );
    assert!(rows(&orchard).is_empty());
    cannot_look(&orchard);
    assert!(rows(&orchard).is_empty(), "it stays so");
    assert_eq!(problem_of(&orchard), waits["problem"], "it is said once");
    // They try it once more after all, and it fails again. That waits for them like the first time.
    let finish = format!("{path}/finish");
    orchard.tap(&finish, &json!({ "shown": waits["shown"] }));
    let half = ended(&orchard, &task, 2);
    assert_eq!(half["letBe"], false);
    cannot_look(&orchard);
    row(&orchard, &orchard.task(&task)["pullRequest"]);
    show();
    let old = format!("refs/heads/{}", text(&first["sends"]["branch"]));
    git(&there, &["update-ref", "-d", &old]);
    let third = orchard.get(&path);
    assert_eq!(third["instead"], half["shown"]);
    assert_eq!(branches(&third["leaves"]), one(&second));
    orchard.tap(&path, &send(&third));
    let opened_view = ended(&orchard, &task, 1);
    assert_eq!(opened_view["state"], "opened", "{opened_view}");
    assert_eq!(branches(&opened_view["left"]), one(&second));
    assert!(rows(&orchard).is_empty());

    // An answer can come late. One about an earlier try, or about one that was opened, is no news.
    orchard.stop();
    place.sql(
        "UPDATE sendings SET state='half', number=NULL, stood=NULL, request_there='no', tries=2
        WHERE state='opened'",
    );
    let runtime = tokio::runtime::Runtime::new().unwrap();
    runtime.block_on(async {
        let data = place.data().join("private/orchard.db");
        let store = Store::open(&data).await.unwrap();
        let state = async || {
            let view = store.task("home", &task).await.unwrap().unwrap();
            view.lines[0].sending.clone().unwrap().state
        };
        let half = SendingState::Half {
            why: "Late".into(),
            seen: String::new(),
        };
        let opened = |number| SendingState::Opened {
            number,
            as_sent: true,
            draft: false,
            stood: Stood::Open,
            merged_as: None,
            by_us: true,
            created: false,
        };
        let there = |request| There {
            branch: Some(true),
            request: Some(request),
        };
        let id = text(&opened_view["shown"]["id"]);
        let says = async |tries, state: &SendingState, request| {
            let said = store.sent("home", (id, tries), state, there(request));
            said.await.unwrap();
        };
        says(1, &opened(8), true).await;
        assert!(matches!(state().await, SendingState::Half { .. }));
        // Two looks can overlap. The one that ends late knows nothing newer.
        let unsure = There {
            branch: Some(true),
            request: None,
        };
        let sent = store.sent("home", (id, 2), &half, unsure);
        sent.await.unwrap();
        let view = async || {
            store
                .task("home", &task)
                .await
                .unwrap()
                .unwrap()
                .lines
                .remove(0)
                .sending
                .unwrap()
        };
        let was = view().await;
        assert!(store.looked("home", &was, there(false), "").await.unwrap());
        assert!(!store.looked("home", &was, unsure, "Late").await.unwrap());
        assert_eq!(
            (view().await.there, view().await.unsure_since),
            (there(false), None)
        );
        says(2, &opened(9), true).await;
        says(2, &half, false).await;
        assert_eq!(state().await, opened(9));
    });
}

#[test]
fn a_pull_request_that_arrives_after_a_stop_is_found_and_no_second_one_is_sent() {
    let place = Place::new();
    let (there, github) = made_up_github(&place);
    let (orchard, hold) = Orchard::start_and_hold_at(&place, "send asked");
    let (_, task) = finished_task(&orchard, &place);
    let path = format!("/api/tasks/{task}/pull-request");
    let shown = orchard.get(&path);
    let send = json!({
        "requestId": new_id(), "sends": shown["sends"], "title": "Alarms", "text": "Mine",
    });

    // The same tap twice at once. The slower one only shows what the other one did.
    std::fs::write(github.join("slow"), "").unwrap();
    hold.on();
    std::thread::scope(|scope| {
        let slower = scope.spawn(|| orchard.try_tap(&path, &send).unwrap());
        hold.until_there();
        orchard.tap(&path, &send);
        hold.go_on();
        let (code, said) = slower.join().unwrap();
        assert_eq!(code, 200, "{said}");
    });
    let posted = || -> Option<Value> {
        serde_json::from_slice(&std::fs::read(github.join("posted")).ok()?).ok()
    };
    until("it is being opened", || posted().is_some());
    let sending = orchard.task(&task)["pullRequest"].clone();
    assert_eq!(sending["state"], "sending");
    let finish = json!({ "shown": sending["shown"] });
    assert_eq!(orchard.refused(&format!("{path}/finish"), &finish).0, 409);

    // Orchard is killed, and its `gh` with it. But GitHub has the request.
    orchard.stop_with("-KILL");
    let orchard = Orchard::start(&place);
    let half = ended(&orchard, &task, 1);
    let unknown = "Nobody knows whether the pull request was opened";
    assert!(text(&half["problem"]).contains(unknown), "{half}");
    let refused = || {
        let (code, why) = orchard.try_get(&path).unwrap();
        assert_eq!(code, 422, "{why}");
        text(&why["message"]).to_owned()
    };
    let why = refused();
    assert!(why.contains("in 10 minutes"), "{why}");
    std::fs::remove_file(github.join("slow")).unwrap();
    // A `gh` that went on would open it now.
    std::thread::sleep(Duration::from_millis(500));
    let all = github.join("all");
    assert_eq!(std::fs::read_to_string(&all).unwrap(), "[]");
    let posted = posted().unwrap();
    let head = format!("refs/heads/{}", text(&posted["head"]));
    let there = format!("--git-dir={}", there.display());
    let sha = place.git(&[&there, "rev-parse", &head]);
    let opened = json!([{
        "number": 7, "title": posted["title"], "body": posted["body"],
        "user": { "login": "kim" }, "state": "open", "draft": false, "merged_at": null,
        "head": { "sha": sha.trim(), "repo": { "full_name": "tide/timer" } },
        "base": { "ref": "main", "repo": { "full_name": "tide/timer" } },
    }]);
    std::fs::write(&all, opened.to_string()).unwrap();
    let why = refused();
    assert!(why.contains("#7 was opened"), "{why}");
    let opened = ended(&orchard, &task, 1);
    assert_eq!(opened["state"], "opened", "{opened}");
    let asked = std::fs::read_to_string(github.join("asked")).unwrap();
    assert_eq!(asked.matches("POST").count(), 1);
}

#[test]
fn a_merge_on_github_is_seen_and_built_on_without_a_pull() {
    let place = Place::new();
    scripts(&place);
    let there = place.scripts().join("upstreams/github.com/tide/timer.git");
    std::fs::create_dir_all(there.parent().unwrap()).unwrap();
    let there = there.to_str().unwrap();
    place.git(&["clone", "--quiet", "--bare", ".", there]);
    let mine = place.path("mine");
    place.git(&["clone", "--quiet", there, mine.to_str().unwrap()]);
    let orchard = Orchard::start(&place);
    let project = orchard.add_project_with(&place, &json!([]));
    let [alarms, bells, chimes, doors] =
        ["Alarms", "Bells", "Chimes", "Doors"].map(|title| orchard.add_task(&project, title));
    waits_for(&orchard, &bells, &alarms);
    waits_for(&orchard, &chimes, &alarms);

    let at = format!("/api/projects/{project}/upstream");
    let named =
        |branch| json!({ "host": "github.com", "repository": "tide/timer", "branch": branch });
    let (code, why) = orchard.refused(&at, &json!({ "upstream": named("mian") }));
    assert_eq!(code, 400, "{why}");
    assert!(why.contains("mian at github.com/tide/timer"), "{why}");
    assert!(orchard.get("/api/projects")[0]["upstream"].is_null());
    let set = orchard.tap(&at, &json!({ "upstream": named("main") }));
    assert!(set["upstream"]["readAt"].is_string(), "{set:#}");
    // Another page still shows none.
    assert_eq!(orchard.refused(&at, &json!({})).0, 409);

    let own = place.git(&["rev-parse", "main"]);
    orchard.accept_all(&alarms);
    let branch = branch_of(&orchard, &place, &alarms);
    place.git(&["push", "--quiet", there, &branch]);
    let theirs = format!("origin/{branch}");
    git(&mine, &["fetch", "--quiet"]);
    git(
        &mine,
        &["merge", "--quiet", "--no-ff", "-m", "Alarms", &theirs],
    );
    git(&mine, &["push", "--quiet", "origin", "main"]);
    let merged = git(&mine, &["rev-parse", "main"]);
    let try_start = |task: &str| {
        let (path, body) = start(&orchard.task(task), "Implement");
        orchard.try_tap(&path, &body).unwrap()
    };
    until("it starts", || try_start(&bells).0 == 200);
    assert_eq!(orchard.task(&alarms)["stage"], "done");
    let merge = || {
        let words = orchard.task(&alarms)["plan"]["words"].clone();
        words.as_array().unwrap().last().unwrap().clone()
    };
    let proof = format!("main at github.com/tide/timer at {} has ", merged.trim());
    assert!(text(&merge()["proof"]).starts_with(&proof), "{}", merge());
    let view = orchard.until_status(&bells, "Implement", "result");
    assert_eq!(phase(&view, "Implement")["baseCommit"], merged.trim());
    assert_eq!(
        place.git(&["rev-parse", "main"]),
        own,
        "the owner's branch stays"
    );

    // GitHub is away. What was read last counts, and the project says why it is old.
    let away = place.path("away");
    let told = orchard.events();
    // Nothing of this is stored, so only the Host itself can tell a page that is open.
    let hears = |what: &str| {
        let everything = |line: String| {
            let said = line.strip_prefix("data:").map(str::trim);
            said == Some(r#"{"tasks":[],"projects":[],"threads":[],"artifacts":[]}"#)
        };
        until(what, || told.try_iter().any(everything));
    };
    std::fs::rename(there, &away).unwrap();
    let project = || orchard.get("/api/projects")[0]["upstream"].clone();
    until("it says so", || {
        let (path, mut body) = start(&orchard.task(&chimes), "Implement");
        body["baseCommit"] = "0".repeat(40).into();
        orchard.refused(&path, &body);
        project()["problem"].is_string()
    });
    assert!(project()["problemSince"].is_string());
    hears("a page hears that it cannot be read");
    let shown = orchard.task(&chimes);
    assert_eq!(phase(&shown, "Implement")["baseCommit"], merged.trim());
    std::fs::rename(&away, there).unwrap();

    until("it is read again", || {
        let (path, mut body) = start(&orchard.task(&chimes), "Implement");
        body["baseCommit"] = "0".repeat(40).into();
        orchard.refused(&path, &body);
        project()["problem"].is_null()
    });
    hears("a page hears that it can be read again");

    // The owner takes the place away while a start still reads. It does not start from there.
    let (held, here) = (place.path("held"), place.path("here"));
    std::fs::write(&held, "").unwrap();
    place.before_git(&format!(
        "case \"$*\" in *:refs/orchard/base/*)
            echo > {}; while [ -e {} ]; do sleep 0.05; done;;
        esac",
        here.display(),
        held.display()
    ));
    let (path, body) = start(&orchard.task(&doors), "Implement");
    assert_eq!(body["baseCommit"], merged.trim());
    std::thread::scope(|scope| {
        let started = scope.spawn(|| orchard.try_tap(&path, &body).unwrap());
        until("the start reads", || here.exists());
        orchard.tap(&at, &json!({ "was": named("main") }));
        std::fs::remove_file(&held).unwrap();
        let (code, why) = started.join().unwrap();
        assert_eq!(code, 409, "{why}");
        assert!(text(&why["message"]).contains("changed"), "{why}");
    });
    place.before_git("");
    orchard.tap(&at, &json!({ "upstream": named("main") }));

    // Both have something of their own now, and Orchard does not choose.
    place.add_to_main("own.txt", "Mine");
    until("a start names both", || {
        let (path, mut body) = start(&orchard.task(&chimes), "Implement");
        body["baseCommit"] = "0".repeat(40).into();
        orchard.refused(&path, &body).1.contains("Each has commits")
    });
    let shown = orchard.task(&chimes);
    let shown = phase(&shown, "Implement");
    assert!(shown["baseCommit"].is_null(), "{shown}");
    assert!(
        text(&shown["baseProblem"]).contains("Each has commits"),
        "{shown}"
    );
    let settings = project();
    assert_eq!(settings["problem"], shown["baseProblem"]);
    assert!(settings["problemSince"].is_null(), "{settings}");
    // The merge is where it was, whatever else is there.
    let still = merge();
    assert_eq!(
        (&still["reached"], &still["fresh"]),
        (&json!(true), &json!(true)),
        "{still}"
    );
}

/// Two projects. While the first repository is gone, nobody can tell whether the merge still holds.
#[test]
fn a_start_waits_while_the_repository_of_the_other_project_is_gone() {
    let (place, other) = (Place::new(), Place::new());
    scripts(&place);
    let orchard = Orchard::start(&place);
    let project = orchard.add_project_with(&place, &json!([]));
    let alarms = orchard.add_task(&project, "Alarms");
    let project = orchard.add_project_with(&other, &json!([]));
    let bells = orchard.add_task(&project, "Bells");
    waits_for(&orchard, &bells, &alarms);
    orchard.accept_all(&alarms);
    let branch = branch_of(&orchard, &place, &alarms);
    place.git(&["merge", "--quiet", "--no-ff", "-m", "Alarms", &branch]);

    // A start from another commit than the one on screen looks, and is refused in any case.
    let look = || {
        let (path, mut body) = start(&orchard.task(&bells), "Implement");
        body["baseCommit"] = "0".repeat(40).into();
        orchard.refused(&path, &body);
        orchard.task(&bells)["plan"]["waits"][0]["reads"].clone()
    };
    assert_eq!(look(), "reached");
    let told = orchard.get("/api/news");
    let first = "“Alarms” is merged. That frees Implement of “Bells”.";
    assert_eq!(texts(&told).last(), Some(&first), "also the first one");
    let away = place.path("away");
    std::fs::rename(place.repo(), &away).unwrap();
    let (path, body) = start(&orchard.task(&bells), "Implement");
    let (_, why) = orchard.refused(&path, &body);
    assert_eq!(why, "This phase still waits for another task.");
    assert_eq!(look(), "unknown");

    // The next look sees it again. None of this is news.
    std::fs::rename(&away, place.repo()).unwrap();
    assert_eq!(look(), "reached");

    // The owner cuts the history off, and the merge is behind the cut. Then they get it back.
    let all = place.path("all");
    let all = all.to_str().unwrap();
    place.git(&["commit", "--quiet", "--allow-empty", "-m", "Later"]);
    place.git(&["clone", "--quiet", "--bare", ".", all]);
    let from = format!("file://{all}");
    place.git(&["fetch", "--quiet", "--depth=1", &from, "main"]);
    assert_eq!(look(), "unknown");
    place.git(&["fetch", "--quiet", "--unshallow", &from, "main"]);
    assert_eq!(look(), "reached");
    assert_eq!(orchard.get("/api/news"), told);
    orchard.start_phase(&bells, "Implement");
}

/// Orchard's own copy was made again, so it has only what the base branch leads to.
#[test]
fn a_commit_that_is_gone_hides_no_other_merge() {
    let place = Place::new();
    scripts(&place);
    // The same change in the same second would be the same commit, and then both are merged.
    let own = "call take_messages {}\nappend chimes.txt x\n\
               call finish_phase {\"summary\": \"Done\", \"gaps\": [], \"handled\": \"$ids\"}\nfinish\n";
    place.script("chimes.implement", own);
    let orchard = Orchard::start(&place);
    let project = orchard.add_project_with(&place, &json!([]));
    let [alarms, chimes] = ["Alarms", "Chimes"].map(|title| orchard.add_task(&project, title));
    for task in [&alarms, &chimes] {
        orchard.accept_all(task);
    }
    let branch = branch_of(&orchard, &place, &alarms);
    branch_of(&orchard, &place, &chimes);
    place.git(&["merge", "--quiet", "--no-ff", "-m", "Alarms", &branch]);
    orchard.stop();
    let copy = format!("private/projects/{project}.git");
    std::fs::remove_dir_all(place.data().join(copy)).unwrap();
    let orchard = Orchard::start(&place);
    until("the merge is seen", || {
        orchard.task(&alarms)["stage"] == "done"
    });
    assert_eq!(orchard.task(&chimes)["stage"], "on_its_way");
}

fn before_fetch(place: &Place, project: &str, does: &str) {
    place.before_git(&format!(
        r#"case "$GIT_DIR" in */projects/{project}.git)
            case " $* " in *" --update-shallow "*) {does};; esac;;
        esac"#
    ));
}

/// Git takes as long as it likes to read one of two repositories.
#[test]
fn a_slow_repository_holds_up_only_what_waits_for_it() {
    // Both paths contain the slow project's ID, as a random folder name sometimes does.
    let place = Place::at(tempfile::Builder::new().prefix("j1").tempdir().unwrap());
    let other = Place::new();
    scripts(&place);
    scripts(&other);
    place.before_git("");
    let limit = place.path("limit");
    let limited = Some(("ORCHARD_PATIENCE", limit.to_str().unwrap()));
    let orchard = Orchard::start_as(&place, limited);
    let slow = orchard.add_project_with(&place, &json!([]));
    assert_eq!(slow, "j1");
    let alarms = orchard.add_task(&slow, "Alarms");
    let quick = orchard.add_project_with(&other, &json!([]));
    let [bells, chimes, doors] =
        ["Bells", "Chimes", "Doors"].map(|title| orchard.add_task(&quick, title));
    waits_for(&orchard, &chimes, &bells);
    waits_for(&orchard, &doors, &alarms);
    orchard.accept_all(&bells);
    orchard.accept_all(&alarms);
    let branch = branch_of(&orchard, &other, &bells);
    other.git(&["merge", "--quiet", "--no-ff", "-m", "Bells", &branch]);

    let marker = place.path("slow");
    std::fs::write(&marker, "").unwrap();
    before_fetch(
        &place,
        &slow,
        &format!("while [ -e '{}' ]; do sleep 0.1; done", marker.display()),
    );
    // This one asks the slow repository, and goes on asking after it was refused.
    let (path, body) = start(&orchard.task(&doors), "Implement");
    let began = Instant::now();
    let (_, why) = orchard.refused(&path, &body);
    assert!(
        why.starts_with("The repository of Bells did not answer within 10"),
        "{why}"
    );
    assert!(began.elapsed() < Duration::from_secs(20));
    // Nobody gives up on the slow one from here on. So whatever waits for it does not start, however
    // long everything else takes on this computer.
    std::fs::write(&limit, "600000").unwrap();
    until_it_starts(&orchard, "Chimes starts", &chimes);
    assert!(marker.exists());

    std::fs::remove_file(marker).unwrap();
    let branch = branch_of(&orchard, &place, &alarms);
    place.git(&["merge", "--quiet", "--no-ff", "-m", "Alarms", &branch]);
    until_it_starts(&orchard, "Doors starts", &doors);
}

/// The page keeps Start off until it is known which commit the work starts at. It loads everything again with each
/// message, so one that says nothing new would have slow repositories read for ever.
#[test]
fn a_page_hears_of_a_commit_from_a_slow_repository_and_only_if_it_is_new() {
    let place = Place::new();
    place.before_git("");
    let orchard = Orchard::start(&place);
    let project = orchard.add_project_with(&place, &json!([]));
    let task = orchard.add_task(&project, "Alarms");
    orchard.stop();
    let (slow, asked) = (place.path("slow"), place.path("asked"));
    before_fetch(
        &place,
        &project,
        &format!(
            "echo >> '{}'; while [ -e '{}' ]; do sleep 0.1; done",
            asked.display(),
            slow.display()
        ),
    );
    std::fs::write(&slow, "").unwrap();
    // This one has not read it yet.
    let orchard = Orchard::start(&place);
    let base = || phase(&orchard.task(&task), "Implement")["baseCommit"].clone();
    assert_eq!(base(), Value::Null);
    let news = orchard.events();
    let its = format!("\"projects\":[\"{project}\"]");
    let hears = || news.try_iter().any(|line| line.contains(&its));
    std::fs::remove_file(&slow).unwrap();
    until("the page is told to look again", hears);
    let first = place.git(&["rev-parse", "main"]);
    assert_eq!(base(), first);

    // The next read takes as long. Until it ends, what was known is shown.
    let read_again = || {
        std::fs::write(&slow, "").unwrap();
        let _ = std::fs::remove_file(&asked);
        until("git is asked again", || {
            assert_eq!(base(), first);
            asked.exists()
        });
    };
    read_again();
    hears();
    std::fs::remove_file(&slow).unwrap();
    // The answer comes once that read has ended.
    assert_eq!(base(), first);
    std::thread::sleep(Duration::from_millis(500));
    assert!(!hears(), "nothing is new");

    read_again();
    place.add_to_main("bells.txt", "At night nothing rings.\n");
    std::fs::remove_file(&slow).unwrap();
    until("the page is told of the new commit", hears);
    assert_eq!(base(), place.git(&["rev-parse", "main"]));
}

/// Bells waits until Alarms is merged, and it is. Each read of the repository of Alarms takes longer
/// than a start waits for it.
struct Slow {
    orchard: Orchard,
    /// Of Alarms.
    project: String,
    bells: String,
    reads: PathBuf,
}

impl Slow {
    /// Bells belongs to the project of `other`, or else to the same one.
    fn new(place: &Place, other: Option<&Place>, approve: impl Fn(&Orchard, &str)) -> Self {
        scripts(place);
        place.before_git("");
        let (limit, reads) = (place.path("limit"), place.path("reads"));
        let limited = Some(("ORCHARD_PATIENCE", limit.to_str().unwrap()));
        let orchard = Orchard::start_as(place, limited);
        let project = orchard.add_project_with(place, &json!([]));
        let of_bells = other.map(|other| orchard.add_project_with(other, &json!([])));
        let alarms = orchard.add_task(&project, "Alarms");
        let bells = orchard.add_task(of_bells.as_ref().unwrap_or(&project), "Bells");
        waits_for(&orchard, &bells, &alarms);
        orchard.accept_all(&alarms);
        approve(&orchard, &bells);
        let branch = branch_of(&orchard, place, &alarms);
        std::fs::write(&reads, "").unwrap();
        let slow = Self {
            orchard,
            project,
            bells,
            reads,
        };
        slow.each_read(place, "sleep 1.5");
        std::fs::write(&limit, "500").unwrap();
        place.git(&["merge", "--quiet", "--no-ff", "-m", "Alarms", &branch]);
        slow
    }

    fn each_read(&self, place: &Place, does: &str) {
        before_fetch(
            place,
            &self.project,
            &format!("echo read >> '{}'; {does}", self.reads.display()),
        );
    }

    fn count(&self) -> usize {
        std::fs::read_to_string(&self.reads)
            .unwrap()
            .lines()
            .count()
    }

    /// The tap of a page that was loaded now.
    fn tap(&self) -> (String, Value) {
        start(&self.orchard.task(&self.bells), "Implement")
    }

    fn is_too_slow(&self, (path, body): &(String, Value)) {
        let (_, why) = self.orchard.refused(path, body);
        assert!(why.contains("did not answer within"), "{why}");
    }

    /// A tap that is refused, and a page from after the merge was seen. Nothing is read any more.
    fn is_refused_once(&self) -> (String, Value) {
        self.is_too_slow(&self.tap());
        until("the merge is seen", || {
            phase(&self.orchard.task(&self.bells), "Implement")["status"] != "blocked"
        });
        let tap = self.tap();
        sleep(Duration::from_secs(2));
        tap
    }
}

/// The refusal says that a later try works, so what was read since then counts for it.
#[test]
fn a_repository_slower_than_a_start_waits_holds_it_up_only_once() {
    let place = Place::new();
    let slow = Slow::new(&place, None, |_, _| {});
    slow.is_too_slow(&slow.tap());
    let began = Instant::now();
    until("Bells starts", || {
        let (path, body) = slow.tap();
        slow.orchard.try_tap(&path, &body).unwrap().0 == 200
    });
    println!("{} reads in {:?}", slow.count(), began.elapsed());
}

/// The merge is taken back after the page was loaded. The repository can say so in time again.
#[test]
fn a_repository_that_is_quick_again_is_asked_anew() {
    let place = Place::new();
    let slow = Slow::new(&place, None, |_, _| {});
    let (path, body) = slow.is_refused_once();
    slow.each_read(&place, "true");
    std::fs::write(place.path("limit"), "10000").unwrap();
    place.git(&["reset", "--quiet", "--hard", "HEAD^"]);
    let (_, why) = slow.orchard.refused(&path, &body);
    assert!(!why.contains("did not answer"), "{why}");
}

/// Nobody knows more after a read that failed, so it is no answer for the next try.
#[test]
fn a_slow_read_that_failed_does_not_count_later() {
    let place = Place::new();
    let slow = Slow::new(&place, None, |_, _| {});
    let tap = slow.tap();
    sleep(Duration::from_secs(2));
    slow.each_read(&place, "sleep 1.5; exit 1");
    slow.is_too_slow(&tap);
    sleep(Duration::from_secs(2));
    slow.is_too_slow(&tap);
}

/// The merge was seen in another branch than the project has now.
#[test]
fn a_look_at_another_branch_does_not_count_later() {
    let (place, other) = (Place::new(), Place::new());
    let slow = Slow::new(&place, Some(&other), |_, _| {});
    let (path, body) = slow.is_refused_once();
    place.git(&["branch", "old", "HEAD^"]);
    let projects = slow.orchard.get("/api/projects");
    let mut projects = projects.as_array().unwrap().iter();
    let was = projects.find(|one| one["id"] == *slow.project).unwrap();
    let change = json!({
        "name": was["name"], "base": "old", "checks": was["checks"],
        "was": { "name": was["name"], "base": was["base"], "checks": was["checks"] },
    });
    let settings = format!("/api/projects/{}/settings", slow.project);
    slow.orchard.tap(&settings, &change);
    slow.is_too_slow(&(path, body));
}

/// What starts by itself tries again after each change.
#[test]
fn a_slow_repository_does_not_stop_what_starts_by_itself() {
    let place = Place::new();
    let slow = Slow::new(&place, None, |orchard, bells| {
        let budget = json!({ "budget": "no_limit", "was": "not_set", "later": true });
        orchard.tap("/api/accounts/stand-in/budget", &budget);
        let (path, body) = by_itself(orchard, &orchard.task(bells), STAND_IN, &["Implement"]);
        orchard.tap(&path, &body);
    });
    // The look once a minute would find the merge. A Host that starts looks at once.
    let limit = place.path("limit");
    slow.orchard.stop();
    let limited = Some(("ORCHARD_PATIENCE", limit.to_str().unwrap()));
    let slow = Slow {
        orchard: Orchard::start_as(&place, limited),
        ..slow
    };
    let began = Instant::now();
    until("Bells starts", || {
        slow.orchard.add_task(&slow.project, "Another");
        sleep(Duration::from_millis(300));
        phase(&slow.orchard.task(&slow.bells), "Implement")["run"] != Value::Null
    });
    println!("{} reads in {:?}", slow.count(), began.elapsed());
}

/// The merge comes while the tap is on its way. A worker must not start without that code.
#[test]
fn a_merge_during_a_start_makes_its_commit_an_older_one() {
    let place = Place::new();
    scripts(&place);
    place.before_git("");
    let orchard = Orchard::start(&place);
    let project = orchard.add_project_with(&place, &json!([]));
    let [alarms, bells] = ["Alarms", "Bells"].map(|title| orchard.add_task(&project, title));
    waits_for(&orchard, &bells, &alarms);
    orchard.accept_all(&alarms);
    let branch = branch_of(&orchard, &place, &alarms);
    let (path, body) = start(&orchard.task(&bells), "Implement");
    let marker = place.path("merge");
    std::fs::write(&marker, "").unwrap();
    // The first one that reads the branch still gets the older commit.
    place.before_git(&format!(
        "case \"$*\" in *--update-shallow*)
            if rm {} 2>/dev/null; then
                $git \"$@\"
                status=$?
                env -i PATH=$PATH $git -C {} -c user.name=D -c user.email=d@localhost \\
                    merge --quiet --no-ff -m Alarms {branch} >&2
                exit $status
            fi;;
        esac",
        marker.display(),
        place.repo().display(),
    ));
    let (_, why) = orchard.refused(&path, &body);
    assert!(!marker.exists());
    assert!(
        why.contains("commit this would start from") || why.contains("still waits"),
        "{why}"
    );
    assert!(phase(&orchard.task(&bells), "Implement")["run"].is_null());
    until_it_starts(&orchard, "it starts with the merge", &bells);
}

/// The owner approves once, for exactly what is on screen. Everything up to their next decision
/// goes on without another tap.
#[test]
fn what_the_owner_approved_starts_one_after_the_other() {
    let place = Place::new();
    scripts(&place);
    let orchard = Orchard::start(&place);
    let project = orchard.add_project_with(&place, &json!([]));
    let [alarms, bells, chimes, doors] =
        ["Alarms", "Bells", "Chimes", "Doors"].map(|title| orchard.add_task(&project, title));
    waits_for(&orchard, &bells, &alarms);
    waits_for(&orchard, &chimes, &alarms);
    let by_itself = |task: &str, names: &[&str]| {
        let shown = orchard.task(task);
        json!({
            "accountId": STAND_IN, "phases": seen_phases(&shown, names),
            "before": before(&shown), "signedIn": STAND_IN,
            "startsFrom": orchard.starts_from(&shown),
        })
    };
    let approve = |task: &str, names: &[&str]| {
        let approval = approval(&orchard.task(task));
        let mut body = by_itself(task, names);
        for part in ["publication", "newest", "plan"] {
            body[part] = approval[part].clone();
        }
        (format!("/api/tasks/{task}/start-by-itself"), body)
    };
    let says = |task: &str| text(&orchard.task(task)["startsItself"]["says"]).to_owned();

    orchard.allow_spending();
    let names = orchard.task(&alarms)["phases"].clone();
    let names = names.as_array().unwrap().iter();
    let names: Vec<_> = names.map(|phase| text(&phase["name"])).collect();
    for (task, names) in [
        (&bells, &names[..1]),
        (&chimes, &names[..1]),
        (&alarms, &names[..]),
    ] {
        let (path, body) = approve(task, names);
        orchard.tap(&path, &body);
    }
    let waits = "Implement starts by itself with Stand-in once “Alarms” is merged.";
    assert_eq!(says(&bells), waits);
    for name in &names {
        orchard.until_status(&alarms, name, "result");
        orchard.accept(&alarms, name, true);
    }
    assert_eq!(orchard.task(&alarms)["startsItself"], Value::Null);

    // Another design ends it. The approval of that design can say it again, and another wait ends
    // that too.
    let new = json!({ "text": format!("{DESIGN}\nMore.\n"), "after": 1 });
    let shown = orchard.tap(&format!("/api/tasks/{chimes}/design"), &new);
    assert_eq!(shown["startsItself"]["holds"], false);
    let ended = |why: &str| format!("It does not start by itself any more, because {why}.");
    assert_eq!(says(&chimes), ended("its brief changed"));
    let mut again = approval(&shown);
    again["startsItself"] = by_itself(&chimes, &names[..1]);
    let shown = orchard.tap(&format!("/api/tasks/{chimes}/approve"), &again);
    assert_eq!(shown["startsItself"]["says"], waits);
    waits_for(&orchard, &chimes, &bells);
    assert_eq!(
        says(&chimes),
        ended("its flag or what it waits for changed")
    );

    // The merge is seen, also by another Host, and that starts the next task.
    let branch = branch_of(&orchard, &place, &alarms);
    orchard.stop();
    place.git(&["merge", "--quiet", "--no-ff", "-m", "Alarms", &branch]);
    let merged = place.git(&["rev-parse", "main"]);
    let orchard = Orchard::start(&place);
    let shown = orchard.until_status(&bells, "Implement", "result");
    let run = &phase(&shown, "Implement")["run"];
    assert_eq!(run["generation"], 1);
    let base = &phase(&shown, "Implement")["baseCommit"];
    assert_eq!(base, merged.trim(), "it has the code of the first one");
    assert_eq!(
        phase(&orchard.task(&chimes), "Implement")["run"],
        Value::Null
    );

    // One that should start and cannot is a matter for the owner. Orchard tries again by itself.
    let starts = |task: &str| {
        let inbox = orchard.get("/api/inbox");
        let items = inbox["items"].as_array().unwrap().iter();
        let mut items = items.filter(|item| item["taskId"] == task && item["kind"] == "start");
        items.next().map(|item| text(&item["detail"]).to_owned())
    };
    assert_eq!(starts(&doors).as_deref(), Some("Brief r1 is approved."));
    let away = place.path("away");
    std::fs::rename(place.repo(), &away).unwrap();
    let shown = orchard.task(&doors);
    let body = json!({
        "accountId": STAND_IN, "phases": seen_phases(&shown, &["Implement"]), "publication": 1,
        "newest": 1, "plan": 0, "before": before(&shown), "signedIn": STAND_IN,
        "startsFrom": orchard.starts_from(&shown),
    });
    let shown = orchard.tap(&format!("/api/tasks/{doors}/start-by-itself"), &body);
    let number = &shown["startsItself"]["number"];
    until("the owner reads why", || {
        orchard.task(&doors)["startsItself"]["stuck"].is_string()
    });
    let stuck = orchard.task(&doors)["startsItself"]["stuck"].clone();
    assert_eq!(starts(&doors).as_deref(), stuck.as_str());
    std::fs::rename(&away, place.repo()).unwrap();
    orchard.tap(
        &format!("/api/tasks/{doors}/ask-first"),
        &json!({ "number": number }),
    );
    let taken = orchard.task(&doors);
    assert_eq!(taken["startsItself"]["says"], ended("you took that back"));
    assert_eq!(taken["startsItself"]["stuck"], Value::Null);
    assert_eq!(
        orchard
            .refused(&format!("/api/tasks/{doors}/start-by-itself"), &body)
            .0,
        409
    );
    let mut body = body;
    body["before"] = before(&taken);
    let shown = orchard.tap(&format!("/api/tasks/{doors}/start-by-itself"), &body);
    assert_eq!(shown["startsItself"]["holds"], true);
    orchard.until_status(&doors, "Implement", "result");
}

/// While a project is paused, nothing in it starts by itself and nothing in it asks, also for the
/// next Host. What was approved beforehand waits, and the tap on "Go on" names it.
#[test]
fn a_paused_project_starts_nothing_over_a_restart() {
    let place = Place::new();
    scripts(&place);
    place.script(
        "implement",
        "call request_help {\"kind\": \"clarification\", \"goal\": \"g\", \"situation\": \"s\", \
         \"ask\": \"Which one?\", \"blocking\": true, \"safeDefault\": \"Wait.\"}\nfinish\n",
    );
    let orchard = Orchard::start(&place);
    orchard.allow_spending();
    let project = orchard.add_project_with(&place, &json!([]));
    let titles = ["Alarms", "Bells", "Chimes", "Doors"];
    let [alarms, bells, chimes, doors] = titles.map(|title| orchard.add_task(&project, title));
    orchard.start_phase(&doors, "Implement");
    orchard.until_status(&doors, "Implement", "asks");
    scripts(&place);
    orchard.accept_all(&alarms);
    waits_for(&orchard, &bells, &alarms);
    let (path, body) = by_itself(&orchard, &orchard.task(&bells), STAND_IN, &["Implement"]);
    orchard.tap(&path, &body);

    let pause = format!("/api/projects/{project}/pause");
    let pair = |id: &str, section: &str| (id.to_owned(), section.to_owned());
    let sections = |orchard: &Orchard| {
        let inbox = orchard.get("/api/inbox");
        let items = inbox["items"].as_array().unwrap().iter();
        let items = items.filter(|item| item["kind"] == "start" || item["kind"] == "question");
        items
            .map(|item| pair(text(&item["taskId"]), text(&item["section"])))
            .collect::<BTreeSet<_>>()
    };
    let both = |section| [&chimes, &doors].map(|id| pair(id, section)).into();
    assert_eq!(sections(&orchard), both("needs_you"));
    let shown = orchard.get(&pause);
    assert_eq!(
        shown,
        json!({ "newest": 0, "running": [], "starts": [], "goesOn": [] })
    );
    let paused = orchard.tap(&pause, &json!({ "newest": 0 }))["paused"].clone();
    assert_eq!(paused["by"], orchard.get("/api/session")["owner"]);
    assert!(paused["at"].is_string());
    assert_eq!(sections(&orchard), both("paused"));
    let there = json!([{ "projectId": project, "questions": 1, "others": 1 }]);
    assert_eq!(orchard.get("/api/inbox")["paused"], there);
    let says = orchard.task(&bells)["startsItself"]["says"].clone();
    assert!(text(&says).contains("the project is paused"), "{says}");

    // The merge that it waits for comes, and another Host sees it.
    let branch = branch_of(&orchard, &place, &alarms);
    orchard.stop();
    place.git(&["merge", "--quiet", "--no-ff", "-m", "Alarms", &branch]);
    let orchard = Orchard::start(&place);
    until("Bells is ready", || {
        orchard.get(&pause)["starts"][0].is_object()
    });
    let shown = orchard.get(&pause);
    let ready = &shown["starts"][0];
    assert_eq!(
        (&ready["title"], &ready["name"]),
        (&json!("Bells"), &json!("Implement"))
    );
    // It looks for what may start at every change. One of these would do it.
    for note in ["One", "Two"] {
        orchard.add_task(&project, note);
        sleep(Duration::from_millis(300));
    }
    let run = |task: &str| phase(&orchard.task(task), "Implement")["run"].clone();
    assert_eq!(run(&bells), Value::Null);
    assert_eq!(orchard.task(&bells)["startsItself"]["stuck"], Value::Null);
    let still = orchard.get("/api/projects")[0]["paused"].clone();
    assert_eq!(still, paused);

    // The owner's own tap starts one task, once they read that the others stay paused.
    let number = &paused["number"];
    let (path, mut body) = start(&orchard.task(&chimes), "Implement");
    let (status, why) = orchard.refused(&path, &body);
    assert_eq!(status, 409);
    assert!(why.starts_with("The project is paused now."), "{why}");
    body["pause"] = number.clone();
    let pace = || orchard.task(&chimes)["pace"].clone();
    body["pace"] = pace();
    orchard.tap(&path, &body);
    orchard.until_status(&chimes, "Implement", "result");
    let goes_on = || orchard.get("/api/projects")[0]["paused"]["goesOn"].clone();
    assert_eq!(goes_on(), json!([chimes]));
    let result = || {
        let inbox = orchard.get("/api/inbox");
        let mut items = inbox["items"].as_array().unwrap().iter();
        items.find(|item| item["kind"] == "result").unwrap()["section"].clone()
    };
    assert_eq!(result(), "needs_you");
    let hold = format!("/api/tasks/{chimes}/hold");
    let seen = pace();
    orchard.tap(&hold, &json!({ "pause": number, "pace": seen }));
    assert_eq!((goes_on(), result()), (json!([]), json!("paused")));
    // Another page still shows that it goes on, or that nobody said anything yet.
    let choose = format!("/api/tasks/{chimes}/go-on");
    for (path, old) in [(&hold, &seen), (&choose, &json!(0))] {
        let (status, _) = orchard.refused(path, &json!({ "pause": number, "pace": old }));
        assert_eq!(status, 409, "{path}");
    }
    assert_eq!(goes_on(), json!([]));
    assert_eq!(run(&bells), Value::Null);

    // Only the list that was on screen ends the pause.
    let on = format!("/api/projects/{project}/go-on");
    let (status, why) = orchard.refused(&on, &json!({ "pause": number, "starts": [] }));
    assert_eq!(status, 409);
    assert!(
        why.starts_with("What would start now has changed."),
        "{why}"
    );
    let starts = json!([{ "phaseId": ready["phaseId"], "approval": ready["approval"] }]);
    let shown = orchard.tap(&on, &json!({ "pause": number, "starts": starts }));
    assert_eq!(shown["paused"], Value::Null);
    orchard.until_status(&bells, "Implement", "result");
    assert_eq!(orchard.get("/api/inbox")["paused"], json!([]));
    let (status, why) = orchard.refused(&on, &json!({ "pause": number, "starts": [] }));
    assert_eq!(status, 409);
    assert!(
        why.starts_with("The project is not paused any more."),
        "{why}"
    );

    // A worker counts as soon as it is recorded, also while its agent is still prepared.
    let echoes = orchard.add_task(&project, "Echoes");
    let (path, body) = start(&orchard.task(&echoes), "Implement");
    orchard.tap(&path, &body);
    let shown = orchard.get(&pause);
    assert_eq!(shown["running"][0]["title"], "Echoes", "{shown}");
    let stops = json!([{ "phaseId": shown["running"][0]["phaseId"], "generation": 1 }]);
    orchard.tap(
        &pause,
        &json!({ "newest": shown["newest"], "stops": stops }),
    );
    orchard.until_status(&echoes, "Implement", "stopped");
    // It is recorded once nothing of the agent is left.
    until("the worker ended", || run(&echoes)["ending"].is_string());
    assert_eq!(run(&echoes)["ending"], "stopped");
    let why = "Stopped because you paused its project.";
    assert_eq!(run(&echoes)["detail"], why);
    let task = orchard.task(&echoes);
    assert_eq!(phase(&task, "Implement")["result"], Value::Null);
}

/// What the page knew about starting by itself, as a tap sends it.
/// Orchard starts nothing by itself on an old answer. The owner may use another sign-in since they
/// approved it, and that can cost money. Once they are signed in again, it goes on without them.
#[test]
fn what_was_approved_starts_only_on_the_sign_in_that_was_approved() {
    let place = Place::lasting();
    scripts(&place);
    let says = made_up_codex(&place);
    let orchard = Orchard::start(&place);
    let project = orchard.add_project_with(&place, &json!([]));
    let budget = json!({ "budget": "no_limit", "was": "not_set", "later": true });
    orchard.tap("/api/accounts/codex/budget", &budget);
    let ask =
        |orchard: &Orchard| orchard.tap("/api/accounts/codex/ask", &json!({}))["account"].clone();
    let run = |orchard: &Orchard, task: &str| phase(&orchard.task(task), "Verify")["run"].clone();
    let stuck = |orchard: &Orchard, task: &str| {
        let starts = orchard.task(task)["startsItself"].clone();
        starts["stuck"].as_str().map(str::to_owned)
    };
    let refused = |orchard: &Orchard, task: &str| {
        until("the owner reads why", || stuck(orchard, task).is_some());
        let why = stuck(orchard, task).unwrap();
        assert_eq!(why, "Codex is not signed in with ChatGPT.");
        assert_eq!(run(orchard, task), Value::Null);
    };

    let [alarms, bells] = ["Alarms", "Bells"].map(|title| {
        let task = orchard.add_task(&project, title);
        orchard.start_phase(&task, "Implement");
        orchard.until_status(&task, "Implement", "result");
        task
    });
    // The tool said a moment ago that it is ready, and that is all that Orchard knows.
    for task in [&alarms, &bells] {
        assert_eq!(ask(&orchard)["available"], true);
        let (path, body) = by_itself(&orchard, &orchard.task(task), "codex", &["Verify"]);
        let shown = orchard.tap(&path, &body);
        let says = text(&shown["startsItself"]["says"]);
        assert!(
            says.contains("cannot tell who is signed in to Codex"),
            "{says}"
        );
        // The owner could read the same before.
        assert!(says.contains(text(&ask(&orchard)["runsAs"])), "{says}");
    }
    says("echo Logged in using an API key");
    orchard.accept(&alarms, "Implement", true);
    refused(&orchard, &alarms);
    // Whatever else goes on here could wake it too, so let that end first.
    sleep(Duration::from_secs(2));

    says("echo Logged in using ChatGPT");
    assert_eq!(ask(&orchard)["available"], true);
    let began = Instant::now();
    until("it goes on", || run(&orchard, &alarms) != Value::Null);
    assert!(began.elapsed().as_secs() < 30, "that is no lucky minute");
    assert_eq!(stuck(&orchard, &alarms), None);

    says("echo Logged in using an API key");
    orchard.accept(&bells, "Implement", true);
    refused(&orchard, &bells);

    // Another Host knows nothing about the tool at first. That is no matter for the owner.
    orchard.stop();
    says("sleep 2; echo Logged in using ChatGPT");
    let orchard = Orchard::start(&place);
    let began = Instant::now();
    until("it goes on with the first answer", || {
        assert_eq!(stuck(&orchard, &bells), None);
        run(&orchard, &bells) != Value::Null
    });
    assert!(began.elapsed().as_secs() < 30, "that is no lucky minute");
}

/// Nothing can start by itself during a pause, so nobody asks the tool for it: not for work that was
/// approved, and not for the Lead when a worker leaves a question.
#[test]
fn a_paused_project_asks_no_tool_in_the_background() {
    let place = Place::lasting();
    scripts(&place);
    let says = made_up_codex(&place);
    std::fs::write(
        place.path("tools/models"),
        r#"{"models": [{"slug": "six", "visibility": "list", "supported_reasoning_levels": []}]}"#,
    )
    .unwrap();
    says(
        "echo $1 >> \"$(dirname \"$0\")/calls\"
        case $1 in debug) cat \"$(dirname \"$0\")/models\";; *) echo Logged in using ChatGPT;; esac",
    );
    let calls = || std::fs::read_to_string(place.path("tools/calls")).unwrap();
    // It asks before each start, however short ago the last answer was.
    let orchard = Orchard::start_with_old_answers(&place);
    let project = orchard.add_project_with(&place, &json!([]));
    let budget = json!({ "budget": "no_limit", "was": "not_set", "later": true });
    orchard.tap("/api/accounts/codex/budget", &budget);
    let asks = json!({ "model": "six" });
    let lead = json!({ "accountId": "codex", "startsItself": true, "asks": asks });
    orchard.tap(&format!("/api/projects/{project}/lead"), &lead);
    let alarms = orchard.add_task(&project, "Alarms");
    orchard.start_phase(&alarms, "Implement");
    orchard.until_status(&alarms, "Implement", "result");
    orchard.tap("/api/accounts/codex/ask", &json!({}));
    let (path, mut body) = by_itself(&orchard, &orchard.task(&alarms), "codex", &["Verify"]);
    body["asks"] = asks;
    orchard.tap(&path, &body);
    place.script(
        "implement",
        "wait 3\ncall request_help {\"kind\": \"clarification\", \"goal\": \"g\", \
         \"situation\": \"s\", \"ask\": \"Which one?\", \"blocking\": true, \
         \"safeDefault\": \"Wait.\"}\nfinish\n",
    );
    let bells = orchard.add_task(&project, "Bells");
    orchard.start_phase(&bells, "Implement");

    let pause = format!("/api/projects/{project}/pause");
    orchard.tap(&pause, &json!({ "newest": 0 }));
    // Invalidate the model list too, so both reads are due on Resume.
    orchard.tap("/api/accounts/codex/ask", &json!({}));
    let before = calls();
    orchard.accept(&alarms, "Implement", true);
    orchard.until_status(&bells, "Implement", "asks");
    until("its worker ended", || {
        phase(&orchard.task(&bells), "Implement")["run"]["ending"].is_string()
    });
    // Each change is a reason to look again.
    for title in ["Chimes", "Doors", "Echoes"] {
        orchard.add_task(&project, title);
        sleep(Duration::from_millis(500));
    }
    assert_eq!(calls(), before, "nothing asked in the background");
    let shown = orchard.get(&pause);
    assert_eq!(shown["starts"][0]["title"], "Alarms");
    assert_eq!(shown["starts"][0]["detail"], Value::Null);
    let question = orchard.task(&bells)["requests"][0].clone();
    assert_eq!(question["with"], "owner", "{question:#}");
    assert_eq!(
        calls(),
        format!("{before}login\ndebug\n"),
        "Resume checks both the sign-in and the model"
    );
    let before = calls();

    let starts = json!([{ "phaseId": shown["starts"][0]["phaseId"], "approval": 1 }]);
    let on = format!("/api/projects/{project}/go-on");
    orchard.tap(&on, &json!({ "pause": 1, "starts": starts }));
    until("it starts", || {
        phase(&orchard.task(&alarms), "Verify")["run"].is_object()
    });
    assert_ne!(calls(), before, "now it asked");
}

/// The list before "Go on" promises only what can start. The rest stands there with its reason.
#[test]
fn the_list_before_going_on_says_what_cannot_start_and_why() {
    let place = Place::lasting();
    scripts(&place);
    let says = made_up_codex(&place);
    let orchard = Orchard::start(&place);
    let project = orchard.add_project_with(&place, &json!([]));
    let budget = json!({ "budget": "no_limit", "was": "not_set", "later": true });
    orchard.tap("/api/accounts/codex/budget", &budget);
    let ask = || orchard.tap("/api/accounts/codex/ask", &json!({}));
    let task = orchard.add_task(&project, "Alarms");
    orchard.start_phase(&task, "Implement");
    orchard.until_status(&task, "Implement", "result");

    let pause = format!("/api/projects/{project}/pause");
    orchard.tap(&pause, &json!({ "newest": 0 }));
    ask();
    let shown = orchard.task(&task);
    let (path, mut body) = by_itself(&orchard, &shown, "codex", &["Verify"]);
    body["pause"] = json!(1);
    body["pace"] = shown["pace"].clone();
    orchard.tap(&path, &body);
    orchard.accept(&task, "Implement", true);
    let first = || orchard.get(&pause)["starts"][0].clone();
    assert_eq!(first()["name"], "Verify");
    assert_eq!(first()["detail"], Value::Null);

    says("echo Logged in using an API key");
    ask();
    let why = "Codex is not signed in with ChatGPT.";
    assert_eq!(first()["detail"], why);
    let starts = json!([{ "phaseId": first()["phaseId"], "approval": first()["approval"] }]);
    let on = format!("/api/projects/{project}/go-on");
    orchard.tap(&on, &json!({ "pause": 1, "starts": starts }));
    until("the owner reads the same reason at the task", || {
        orchard.task(&task)["startsItself"]["stuck"] == why
    });
    assert_eq!(phase(&orchard.task(&task), "Verify")["run"], Value::Null);
}

#[test]
fn a_later_approval_can_keep_an_unused_agent_for_future_tasks() {
    let place = Place::lasting();
    scripts(&place);
    let says = made_up_codex(&place);
    says(
        r#"case $1 in debug) echo '{"models":[{"slug":"six","visibility":"list","supported_reasoning_levels":[{"effort":"low"}]}]}' ;; *) echo Logged in using ChatGPT;; esac"#,
    );
    let orchard = Orchard::start(&place);
    let project = orchard.add_project_with(&place, &json!([]));
    let task = orchard.add_task(&project, "Alarms");
    let shown = orchard.task(&task);
    let id = &phase(&shown, "Implement")["id"];
    orchard.allow_spending();
    orchard.tap("/api/accounts/codex/ask", &json!({}));
    let (path, mut body) = by_itself(&orchard, &shown, "codex", &["Implement"]);
    let asks = json!({"model":"six","effort":"low"});
    body["asks"] = asks.clone();
    body["keep"] = json!(true);
    body["agents"] =
        json!([{"phaseId":id,"accountId":STAND_IN,"signedIn":orchard.signed_in(STAND_IN)}]);
    body["choices"] = json!([{"phaseId":id,"accountId":STAND_IN,"source":"owner"}]);
    orchard.tap(&path, &body);
    let projects = orchard.get("/api/projects");
    let kept = projects
        .as_array()
        .unwrap()
        .iter()
        .find(|p| p["id"] == project)
        .unwrap();
    assert_eq!(kept["agent"], json!({"accountId":"codex","asks":asks}));
    orchard.until_status(&task, "Implement", "result");
    assert_eq!(
        phase(&orchard.task(&task), "Implement")["run"]["accountId"],
        STAND_IN
    );
}

#[test]
fn resume_and_the_inbox_agree_when_the_approved_model_cannot_be_checked() {
    let place = Place::lasting();
    scripts(&place);
    let says = made_up_codex(&place);
    says(
        r#"case $1 in debug) cat "$(dirname "$0")/models";; *) echo Logged in using ChatGPT;; esac"#,
    );
    let offers = |name: &str| {
        let list =
            json!({"models":[{"slug":name, "visibility":"list", "supported_reasoning_levels":[]}]});
        std::fs::write(place.path("tools/models"), list.to_string()).unwrap();
    };
    offers("six");
    let orchard = Orchard::start(&place);
    let project = orchard.add_project_with(&place, &json!([]));
    let budget = json!({ "budget": "no_limit", "was": "not_set", "later": true });
    orchard.tap("/api/accounts/codex/budget", &budget);
    let task = orchard.add_task(&project, "Alarms");
    orchard.start_phase(&task, "Implement");
    orchard.until_status(&task, "Implement", "result");
    let pause = format!("/api/projects/{project}/pause");
    orchard.tap(&pause, &json!({ "newest": 0 }));
    let ask = || orchard.tap("/api/accounts/codex/ask", &json!({}));
    ask();
    let shown = orchard.task(&task);
    let (path, mut body) = by_itself(&orchard, &shown, "codex", &["Verify"]);
    body["pause"] = json!(1);
    body["pace"] = shown["pace"].clone();
    body["asks"] = json!({ "model": "six" });
    orchard.tap(&path, &body);
    orchard.accept(&task, "Implement", true);
    std::fs::write(place.path("tools/models"), "unreadable").unwrap();
    ask();
    let first = orchard.get(&pause)["starts"][0].clone();
    assert_eq!(first["name"], "Verify");
    let why = text(&first["detail"]);
    assert!(why.contains("Verify"), "{why}");
    let starts = json!([{ "phaseId": first["phaseId"], "approval": first["approval"] }]);
    orchard.tap(
        &format!("/api/projects/{project}/go-on"),
        &json!({ "pause": 1, "starts": starts }),
    );
    until("the owner reads the same reason", || {
        orchard.task(&task)["startsItself"]["stuck"] == why
    });
    let inbox = orchard.get("/api/inbox");
    let items: Vec<_> = inbox["items"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|item| item["taskId"] == task)
        .collect();
    assert_eq!(items.len(), 1, "{inbox:#}");
    assert_eq!(items[0]["section"], "needs_you");
    assert_eq!(items[0]["detail"], why);
    offers("five");
    ask();
    until("a different model cannot take this approval", || {
        orchard.task(&task)["startsItself"]["stuck"]
            .as_str()
            .is_some_and(|s| s.contains("six"))
    });
    let shown = orchard.task(&task);
    assert_eq!(shown["startsItself"]["holds"], true);
    assert_eq!(phase(&shown, "Verify")["run"], Value::Null);
}

/// The approval names the model and the effort, so nothing else ever starts in their place.
#[test]
fn what_was_approved_asks_for_exactly_the_model_that_was_approved() {
    let place = Place::lasting();
    scripts(&place);
    let says = made_up_codex(&place);
    says(
        "echo $1 >> \"$(dirname \"$0\")/calls\"
        case $1 in debug) cat \"$(dirname \"$0\")/models\";; *) echo Logged in using ChatGPT;; esac",
    );
    let calls = || std::fs::read_to_string(place.path("tools/calls")).unwrap();
    let lists = || calls().lines().filter(|call| *call == "debug").count();
    let offers = |names: &[&str]| {
        let of = |name: &&str| {
            json!({ "slug": name, "visibility": "list",
                "supported_reasoning_levels": [{ "effort": "low" }, { "effort": "ultra" }] })
        };
        let list = json!({ "models": names.iter().map(of).collect::<Vec<_>>() });
        std::fs::write(place.path("tools/models"), list.to_string()).unwrap();
    };
    offers(&["six", "five"]);
    let orchard = Orchard::start(&place);
    let project = orchard.add_project_with(&place, &json!([]));
    let budget = json!({ "budget": "no_limit", "was": "not_set", "later": true });
    orchard.tap("/api/accounts/codex/budget", &budget);
    let [alarms, bells, chimes] = ["Alarms", "Bells", "Chimes"].map(|title| {
        let task = orchard.add_task(&project, title);
        orchard.start_phase(&task, "Implement");
        orchard.until_status(&task, "Implement", "result");
        task
    });
    let ready = |orchard: &Orchard| {
        let known = orchard.tap("/api/accounts/codex/ask", &json!({}));
        assert_eq!(known["account"]["available"], true, "{known:#}");
    };
    let approve = |orchard: &Orchard, task: &str, asks: &Value| {
        ready(orchard);
        let (path, mut body) = by_itself(orchard, &orchard.task(task), "codex", &["Verify"]);
        body["asks"] = asks.clone();
        (path, body)
    };
    let run = |orchard: &Orchard, task: &str| phase(&orchard.task(task), "Verify")["run"].clone();

    // With a tap the owner may write any name. Here nobody would look on.
    let (path, body) = approve(&orchard, &alarms, &json!({ "model": "seven" }));
    let gone = |name: &str| {
        format!("Codex does not list the model {name}. You can still try it with a tap on Start.")
    };
    assert_eq!(orchard.refused(&path, &body), (422, gone("seven")));
    let (path, body) = approve(&orchard, &alarms, &json!({ "effort": "high" }));
    let why = "No model of this tool has the effort high.";
    assert_eq!(orchard.refused(&path, &body), (422, why.into()));

    let asks = json!({ "model": "six", "effort": "ultra" });
    for task in [&alarms, &bells, &chimes] {
        let (path, body) = approve(&orchard, task, &asks);
        assert_eq!(orchard.tap(&path, &body)["startsItself"]["asks"], asks);
    }
    orchard.accept(&alarms, "Implement", true);
    until("it starts", || run(&orchard, &alarms) != Value::Null);
    assert_eq!(run(&orchard, &alarms)["asks"], asks);
    // Its worker calls the tool too, and on a busy computer late.
    until("it ended", || run(&orchard, &alarms)["ending"].is_string());

    // The tool has another list by the time that the others could start.
    offers(&["five"]);
    ready(&orchard);
    let before = lists();
    let stuck = |task: &str| orchard.task(task)["startsItself"]["stuck"].clone();
    orchard.accept(&bells, "Implement", true);
    until("the owner reads why", || stuck(&bells).is_string());
    assert_eq!(text(&stuck(&bells)), format!("Verify. {}", gone("six")));
    assert_eq!(run(&orchard, &bells), Value::Null);
    assert_eq!(lists(), before + 1);
    // Each change here is a reason to look again, and none to ask the tool. Not even whether the
    // owner is signed in.
    let before = calls();
    offers(&["six", "five"]);
    orchard.accept(&chimes, "Implement", true);
    until("the owner reads why", || stuck(&chimes).is_string());
    for title in ["Gongs", "Horns", "Rattles"] {
        orchard.add_task(&project, title);
        std::thread::sleep(std::time::Duration::from_millis(200));
    }
    for task in [&bells, &chimes] {
        assert_eq!(text(&stuck(task)), format!("Verify. {}", gone("six")));
        assert_eq!(run(&orchard, task), Value::Null);
    }
    assert_eq!(calls(), before);
    // The owner can choose anew, or ask the tool. Then what they approved still counts.
    offers(&["five"]);
    let other = json!({ "model": "five" });
    let (path, body) = approve(&orchard, &chimes, &other);
    orchard.tap(&path, &body);
    until("it starts", || run(&orchard, &chimes) != Value::Null);
    assert_eq!(run(&orchard, &chimes)["asks"], other);
    assert_eq!(run(&orchard, &bells), Value::Null);
    offers(&["six", "five"]);
    ready(&orchard);
    until("it starts", || run(&orchard, &bells) != Value::Null);
    assert_eq!(run(&orchard, &bells)["asks"], asks);
}

/// A start without a tap goes through the same checks as the tap.
#[test]
fn what_a_tap_refuses_does_not_start_by_itself() {
    let place = Place::new();
    scripts(&place);
    let orchard = Orchard::start(&place);
    let project = orchard.add_project_with(&place, &json!([]));
    let task = orchard.add_task(&project, "Alarms");
    let budget = |to: &str, was: &str| {
        let body = json!({ "budget": to, "was": was, "later": true });
        orchard.tap("/api/accounts/stand-in/budget", &body);
    };
    budget("no_limit", "not_set");
    orchard.start_phase(&task, "Implement");
    orchard.until_status(&task, "Implement", "result");
    let (path, body) = by_itself(
        &orchard,
        &orchard.task(&task),
        STAND_IN,
        &["Verify", "Review"],
    );
    let says = "Verify starts by itself with Stand-in once Implement is accepted. Then Review does \
                too, as soon as it can.";
    assert_eq!(orchard.tap(&path, &body)["startsItself"]["says"], says);

    // A budget that is gone again ends the yes. The same tap only shows that, and brings nothing back.
    budget("not_set", "no_limit");
    let ended = "It does not start by itself any more, because you took back what its account may \
                 spend.";
    let shown = orchard.tap(&path, &body);
    assert_eq!(shown["startsItself"]["says"], ended);
    // A new one waits until the owner decides about the money, and says so.
    let (path, body) = by_itself(&orchard, &shown, STAND_IN, &["Verify", "Review"]);
    let shown = orchard.tap(&path, &body);
    let but = "But first decide what Stand-in may spend. Until then nothing starts.";
    assert_eq!(shown["startsItself"]["says"], format!("{says} {but}"));
    budget("no_limit", "not_set");
    assert_eq!(orchard.task(&task)["startsItself"]["says"], says);

    place.sql("UPDATE tasks SET snapshot='{\"workflow\": 1}'");
    orchard.accept(&task, "Implement", true);
    until("the owner reads why", || {
        orchard.task(&task)["startsItself"]["stuck"].is_string()
    });
    let shown = orchard.task(&task);
    let (path, body) = start(&shown, "Verify");
    let (_, why) = orchard.refused(&path, &body);
    assert_eq!(shown["startsItself"]["stuck"], why);
    assert!(why.contains("cannot read the workflow"), "{why}");
    assert_eq!(phase(&shown, "Verify")["run"], Value::Null);
}

/// Two people can have the same plan. The approval was for the one who was signed in then, and the
/// data does not say who that is.
#[test]
fn what_was_approved_does_not_start_for_somebody_else() {
    let place = Place::lasting();
    scripts(&place);
    let says = made_up(&place, "claude");
    let is = |who: &str| {
        says(&format!(
            "echo '{{\"loggedIn\": true, \"authMethod\": \"claude.ai\", \
             \"email\": \"{who}@example.invalid\", \"orgId\": \"7\"}}'"
        ));
    };
    is("anna");
    let orchard = Orchard::start(&place);
    let project = orchard.add_project_with(&place, &json!([]));
    let budget = json!({ "budget": "no_limit", "was": "not_set", "later": true });
    orchard.tap("/api/accounts/claude/budget", &budget);
    let shown = orchard.tap("/api/accounts/claude/ask", &json!({}))["account"].clone();
    assert_eq!(shown["available"], true, "{shown}");
    let task = orchard.add_task(&project, "Alarms");
    orchard.start_phase(&task, "Implement");
    orchard.until_status(&task, "Implement", "result");
    let (path, body) = by_itself(&orchard, &orchard.task(&task), "claude", &["Verify"]);
    assert!(!body["signedIn"].to_string().contains("anna"), "{body}");
    // Somebody else signs in while the page still shows the first one.
    let asks = || orchard.tap("/api/accounts/claude/ask", &json!({}));
    is("ben");
    asks();
    let (status, why) = orchard.refused(&path, &body);
    assert_eq!(status, 409);
    assert!(why.starts_with("Another person is signed in"), "{why}");
    let mut with_the_design = approval(&orchard.task(&task));
    with_the_design["startsItself"] = json!({
        "accountId": "claude", "phases": body["phases"], "before": body["before"],
        "signedIn": body["signedIn"], "startsFrom": body["startsFrom"],
    });
    let approve = format!("/api/tasks/{task}/approve");
    let (_, why) = orchard.refused(&approve, &with_the_design);
    assert!(why.starts_with("Another person is signed in"), "{why}");
    is("anna");
    asks();
    let shown = orchard.tap(&path, &body);
    let once = "Verify starts by itself with Claude Code once Implement is accepted.";
    assert_eq!(shown["startsItself"]["says"], once);
    let kept = place.rows("SELECT signed_in FROM beforehand").remove(0);
    assert!(kept.len() == 64 && !kept.contains("anna"), "{kept}");

    is("ben");
    orchard.accept(&task, "Implement", true);
    until("it ends", || {
        orchard.task(&task)["startsItself"]["holds"] == false
    });
    let shown = orchard.task(&task);
    let why = "It does not start by itself any more, because its tool does not say that the same \
               person is signed in.";
    assert_eq!(shown["startsItself"]["says"], why);
    assert_eq!(phase(&shown, "Verify")["run"], Value::Null);
}

/// Copying and preparing can take minutes. The tool is asked once more right before the agent
/// starts, also after a tap.
#[test]
fn no_agent_starts_on_a_sign_in_that_changed_while_it_was_prepared() {
    let place = Place::lasting();
    scripts(&place);
    let says = made_up_codex(&place);
    let orchard = Orchard::start(&place);
    let project = orchard.add_project_with(&place, &json!([]));
    let task = orchard.add_task(&project, "Alarms");
    let shown = orchard.tap("/api/accounts/codex/ask", &json!({}))["account"].clone();
    assert_eq!(shown["available"], true, "{shown}");
    let (path, mut body) = start(&orchard.task(&task), "Implement");
    orchard.choose(&mut body, "codex");
    let ran = place.path("ran");
    says(&format!(
        "echo \"$1\" >> '{}'\necho Logged in using an API key",
        ran.display()
    ));
    orchard.tap(&path, &body);
    let shown = orchard.until(&task, "Implement", |phase| {
        phase["run"]["endedAt"].is_string()
    });
    let run = &phase(&shown, "Implement")["run"];
    let why = "It could not start. Codex is not signed in with ChatGPT.";
    assert_eq!(run["detail"], why, "{run:#}");
    let ran = std::fs::read_to_string(ran).unwrap();
    assert!(ran.lines().all(|line| line != "exec"), "{ran}");
}

/// The approval is for the person that the store compared. Somebody else can sign in right after
/// that, before anything of the run has begun.
#[test]
fn no_agent_starts_for_whoever_signed_in_after_the_store_looked() {
    let place = Place::lasting();
    scripts(&place);
    let says = made_up(&place, "claude");
    let ran = place.path("ran");
    let is = |who: &str| {
        says(&format!(
            "echo \"$1\" >> '{}'\necho '{{\"loggedIn\": true, \"authMethod\": \"claude.ai\", \
             \"email\": \"{who}@example.invalid\", \"orgId\": \"7\"}}'",
            ran.display()
        ));
    };
    is("anna");
    let (orchard, hold) = Orchard::start_and_hold_at(&place, "start recorded");
    let project = orchard.add_project_with(&place, &json!([]));
    let budget = json!({ "budget": "no_limit", "was": "not_set", "later": true });
    orchard.tap("/api/accounts/claude/budget", &budget);
    let ask = || orchard.tap("/api/accounts/claude/ask", &json!({}))["account"].clone();
    assert_eq!(ask()["available"], true);
    let task = orchard.add_task(&project, "Alarms");
    let phases = ["Implement", "Verify"];
    let (path, body) = by_itself(&orchard, &orchard.task(&task), "claude", &phases);
    hold.on();
    orchard.tap(&path, &body);
    hold.until_there();
    is("ben");
    assert_eq!(ask()["available"], true);
    hold.go_on();
    let shown = orchard.until(&task, "Implement", |phase| {
        phase["run"]["endedAt"].is_string()
    });
    let run = &phase(&shown, "Implement")["run"];
    let why = "It could not start. Somebody else is signed in to Claude Code now. You approved one \
               start by itself, and this was it. The next one needs your tap.";
    assert_eq!(run["detail"], why, "{run:#}");
    let later = "It does not start by itself any more, because its tool does not say that the same person is signed in.";
    assert_eq!(shown["startsItself"]["says"], later);
    assert_eq!(shown["startsItself"]["holds"], false);
    assert_eq!(phase(&shown, "Verify")["run"], Value::Null);
    let ran = std::fs::read_to_string(ran).unwrap();
    assert!(ran.lines().all(|line| line == "auth"), "{ran}");
}

/// The owner stops it while the tool answers for the last time. The answer is good, and the stop
/// counts.
#[test]
fn a_stop_counts_until_the_agent_starts() {
    let place = Place::lasting();
    scripts(&place);
    let _says = made_up_codex(&place);
    let (orchard, hold) = Orchard::start_and_hold_at(&place, "asked again|agent runs");
    let project = orchard.add_project_with(&place, &json!([]));
    let task = orchard.add_task(&project, "Alarms");
    let shown = orchard.tap("/api/accounts/codex/ask", &json!({}))["account"].clone();
    assert_eq!(shown["available"], true, "{shown}");
    let (path, mut body) = start(&orchard.task(&task), "Implement");
    orchard.choose(&mut body, "codex");
    hold.on();
    let shown = orchard.tap(&path, &body);
    hold.until_there();
    let stop = format!(
        "/api/phases/{}/stop",
        text(&phase(&shown, "Implement")["id"])
    );
    orchard.tap(&stop, &json!({ "generation": 1 }));
    hold.on();
    hold.go_on();
    let shown = orchard.until(&task, "Implement", |phase| {
        assert!(!hold.is_there(), "an agent runs");
        phase["run"]["endedAt"].is_string()
    });
    let run = &phase(&shown, "Implement")["run"];
    assert_eq!(run["detail"], "You stopped it.", "{run:#}");
}

/// The owner started it although nobody can see the merge. That yes was for one start.
#[test]
fn after_a_limit_nothing_goes_on_without_a_merge_that_nobody_can_see() {
    let place = Place::new();
    scripts(&place);
    let orchard = Orchard::start(&place);
    let project = orchard.add_project_with(&place, &json!([]));
    orchard.allow_spending();
    let [bells, doors] = ["Bells", "Doors"].map(|title| orchard.add_task(&project, title));
    waits_for(&orchard, &doors, &bells);
    orchard.accept_all(&bells);
    let branch = branch_of(&orchard, &place, &bells);
    place.git(&["merge", "--quiet", "--squash", &branch]);
    place.git(&["commit", "--quiet", "-m", "Bells"]);
    let say = json!({
        "resultId": accepted(&orchard.task(&bells)), "newest": 0, "point": "merged", "reached": true,
        "note": "I squashed it.",
    });
    orchard.tap(&format!("/api/tasks/{bells}/points"), &say);
    let who = orchard.signed_in(STAND_IN);
    let choice = json!({ "number": 0, "holds": false, "then": {
        "step": "lighter", "accountId": STAND_IN, "asks": { "model": "gpt-6-luna" },
        "signedIn": who, "theirs": who,
    } });
    orchard.tap("/api/accounts/stand-in/at-limit", &choice);
    place.script("implement", "limit 3600\n");
    until_it_starts(&orchard, "Bells is merged", &doors);
    let shown = orchard.until(&doors, "Implement", |phase| {
        phase["afterLimit"]["stuck"].is_string()
    });
    let build = phase(&shown, "Implement");
    let stuck = text(&build["afterLimit"]["stuck"]);
    assert!(
        stuck.contains("cannot see whether “Bells” is in it."),
        "{stuck}"
    );
    assert!(
        stuck.ends_with("Start it yourself if that is fine."),
        "{stuck}"
    );
    assert_eq!(build["run"]["generation"], 1);
    orchard.stop();
}

/// Everybody who waits for a slow repository takes the same answer.
#[test]
fn many_tasks_read_a_slow_repository_only_a_few_times() {
    let place = Place::new();
    scripts(&place);
    place.before_git("");
    let orchard = Orchard::start(&place);
    let project = orchard.add_project_with(&place, &json!([]));
    let budget = json!({ "budget": "no_limit", "was": "not_set", "later": true });
    orchard.tap("/api/accounts/stand-in/budget", &budget);
    let first = orchard.add_task(&project, "First");
    let tasks = ["A", "B", "C", "D", "E", "F"].map(|title| {
        let task = orchard.add_task(&project, title);
        waits_for(&orchard, &task, &first);
        let (path, body) = by_itself(&orchard, &orchard.task(&task), STAND_IN, &["Implement"]);
        orchard.tap(&path, &body);
        task
    });
    orchard.accept_all(&first);
    let branch = branch_of(&orchard, &place, &first);
    let reads = place.path("reads");
    std::fs::write(&reads, "").unwrap();
    place.before_git(&format!(
        "case \"$*\" in *--update-shallow*) echo read >> '{}'; sleep 2;; esac",
        reads.display()
    ));
    // Another Host looks at once.
    orchard.stop();
    place.git(&["merge", "--quiet", "--no-ff", "-m", "First", &branch]);
    let orchard = Orchard::start(&place);
    let began = Instant::now();
    for task in &tasks {
        until("it starts", || {
            phase(&orchard.task(task), "Implement")["run"] != Value::Null
        });
    }
    let reads = std::fs::read_to_string(&reads).unwrap().lines().count();
    println!("{reads} reads in {:?}", began.elapsed());
    assert!(reads < 2 * tasks.len(), "{reads} reads");
}

#[test]
fn a_waiting_start_asks_again_when_the_sign_in_changed() {
    let place = Place::lasting();
    scripts(&place);
    let says = made_up_codex(&place);
    let (orchard, hold) = Orchard::start_and_hold_at(&place, "asked again");
    let project = orchard.add_project_with(&place, &json!([]));
    let budget = json!({ "budget": "no_limit", "was": "not_set", "later": true });
    orchard.tap("/api/accounts/codex/budget", &budget);
    let ask = || orchard.tap("/api/accounts/codex/ask", &json!({}))["account"]["available"].clone();
    assert_eq!(ask(), true);
    let task = orchard.add_task(&project, "Alarms");
    let (path, body) = by_itself(&orchard, &orchard.task(&task), "codex", &["Implement"]);
    hold.on();
    orchard.tap(&path, &body);
    hold.until_there();
    says("echo Not logged in; exit 1");
    assert_eq!(ask(), false);
    let ran = place.path("ran");
    says(&format!(
        "if [ \"$1\" = exec ]; then touch '{}'; fi\necho Logged in using ChatGPT",
        ran.display()
    ));
    assert_eq!(ask(), true);
    hold.go_on();
    let shown = orchard.until(&task, "Implement", |phase| {
        phase["run"]["endedAt"].is_string()
    });
    let run = &phase(&shown, "Implement")["run"];
    assert!(
        text(&run["detail"]).contains("Codex signed out. Check who is signed in and tap Continue."),
        "{run}"
    );
    assert!(!ran.exists());
}

#[test]
fn an_earlier_start_says_what_to_check() {
    let place = Place::new();
    scripts(&place);
    let (orchard, hold) = Orchard::start_and_hold_at(&place, "asked again");
    let project = orchard.add_project_with(&place, &json!([]));
    let task = orchard.add_task(&project, "Alarms");
    hold.on();
    orchard.start_phase(&task, "Implement");
    hold.until_there();
    place.sql("UPDATE runs SET sign_outs=NULL,signed_in=NULL");
    hold.go_on();
    let shown = orchard.until(&task, "Implement", |phase| {
        phase["run"]["endedAt"].is_string()
    });
    let run = &phase(&shown, "Implement")["run"];
    assert!(
        text(&run["detail"]).contains(
            "Orchard doesn't know who was signed in when you allowed this. Check and tap Continue."
        ),
        "{run}"
    );
    orchard.stop();
}
