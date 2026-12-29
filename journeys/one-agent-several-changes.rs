// Guards data, rights: one agent builds the changes of a task after each other, each from what is accepted
//! One task with several changes, the second on top of the first, from the design to all merges. The real
//! program, git and the owner's repository. The agents follow scripts, and the owner merges by hand. A
//! folder and a script stand in for GitHub.

mod program;
#[allow(dead_code)] // The journeys that send need more of it.
mod sending;

use std::{
    path::PathBuf,
    thread::sleep,
    time::{Duration, Instant},
};

use program::*;
use sending::{follows_its_branch, made_up_github, send_all};
use serde_json::{Value, json};

const BUILDS: &str = "call get_brief {}\ncall take_messages {}\nappend notes.md One more line.\n\
call finish_phase {\"summary\": \"Added a line\", \"gaps\": [], \"handled\": \"$ids\"}\nfinish\n";
const READS: &str = "call take_messages {}\n\
call finish_phase {\"summary\": \"Read it\", \"gaps\": [], \"handled\": \"$ids\"}\nfinish\n";

/// Longer than elsewhere, because the Host looks for a merge by hand only now and then.
fn until(what: &str, is: impl Fn() -> bool) {
    let began = Instant::now();
    while !is() {
        assert!(began.elapsed() < Duration::from_secs(90), "never: {what}");
        sleep(Duration::from_millis(50));
    }
}

fn states(task: &Value) -> Vec<&str> {
    let changes = task["changes"].as_array().unwrap().iter();
    changes.map(|change| text(&change["state"])).collect()
}

/// Its agents do every step of this change, and the owner accepts each. Gives the branch of the work.
fn builds(orchard: &Orchard, id: &str, change: usize) -> String {
    for name in ["Implement", "Verify", "Review"] {
        let (path, body) = start(&of(&orchard.task(id), change), name);
        orchard.tap(&path, &body);
        until("it has a result", || {
            phase(&of(&orchard.task(id), change), name)["status"] == "result"
        });
        let (path, mut body) = decide(&of(&orchard.task(id), change), name, "accept");
        body["despiteChecks"] = true.into();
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
fn one_agent_builds_the_second_change_on_the_accepted_work_of_the_first() {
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
    assert_eq!(names[1]["says"], "New");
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

    // Nothing can begin on work that nobody accepted.
    let page = of(&task, 1);
    let says = text(&task["changes"][1]["says"]);
    assert_eq!(says, "Waits until “Quiet hours in the data” is accepted.");
    let (path, body) = start(&page, "Implement");
    assert_eq!(orchard.refused(&path, &body).0, 422);
    assert_eq!(states(&orchard.task(&id)), ["yours", "waits"]);

    let first = builds(&orchard, &id, 0);
    let accepted = place.git(&["rev-parse", &first]);
    // The Host dies in between.
    orchard.signal("-9");
    orchard.died();
    let orchard = Orchard::start(&place);
    let task = orchard.task(&id);
    assert_eq!(
        (states(&task), &task["stage"]),
        (vec!["accepted", "yours"], &json!("open"))
    );

    // The same agent goes on, on top of the accepted work that is merged nowhere yet.
    let page = of(&task, 1);
    let begins = phase(&page, "Implement");
    assert_eq!(begins["baseCommit"], *accepted);
    assert_eq!(
        begins["sameAgent"]["phaseId"],
        phase(&of(&task, 0), "Implement")["id"]
    );
    let second = builds(&orchard, &id, 1);
    assert_ne!(first, second);
    let task = orchard.task(&id);
    let built = phase(&of(&task, 1), "Implement").clone();
    assert_eq!(built["baseCommit"], *accepted);
    assert!(built.get("newerBase").is_none(), "{built}");
    assert_ne!(built["baseMoved"], true, "that is no newer base branch");
    let log = orchard.log_text(&built);
    assert!(log.contains("Quiet hours on the page"), "{log}");
    let notes = place.git(&["show", &format!("{second}:notes.md")]);
    assert_eq!(notes.matches("One more line.").count(), 2, "{notes}");
    assert_eq!(states(&task), ["accepted", "accepted"]);
    let says = text(&task["changes"][1]["says"]);
    assert!(
        says.ends_with("“Quiet hours in the data” has to be merged before it."),
        "{says}"
    );

    place.git(&["merge", "--quiet", "--no-ff", "-m", "The data", &first]);
    until("the merge is seen", || {
        states(&orchard.task(&id)) == ["merged", "accepted"]
    });
    let task = orchard.task(&id);
    assert_eq!(
        (&task["stage"], &task["changesMerged"]["merged"]),
        (&json!("on_its_way"), &json!(1))
    );
    let says = text(&task["changes"][1]["says"]);
    assert!(!says.contains("before it"), "{says}");

    place.git(&["merge", "--quiet", "--no-ff", "-m", "The page", &second]);
    until("all of it is merged", || {
        orchard.task(&id)["stage"] == "done"
    });
    let task = orchard.task(&id);
    assert_eq!(task["changesMerged"], json!({ "merged": 2, "of": 2 }));
}

const THREE: &str = "## Outcome\n\nAt night nothing rings.\n\n## Changes\n\n\
```change\nname: data\ntitle: Quiet hours in the data\nstands on: nothing\n```\n\n\
```change\nname: page\ntitle: Quiet hours on the page\nstands on: data\n```\n\n\
```change\nname: words\ntitle: Words for quiet hours\nstands on: nothing\n```\n";

/// The owner's place at GitHub, as somebody else sees and merges it.
struct GitHub {
    place: Place,
    id: String,
    there: PathBuf,
    folder: PathBuf,
    mine: PathBuf,
}

impl GitHub {
    fn pull(&self, orchard: &Orchard, change: usize) -> Value {
        orchard.task(&self.id)["changes"][change]["pullRequest"].clone()
    }

    fn path(&self, orchard: &Orchard, change: usize) -> String {
        let line = orchard.task(&self.id)["changes"][change]["id"].clone();
        format!("/api/tasks/{}/pull-request?change={}", self.id, text(&line))
    }

    /// The tap on “Open” for this change, which gets this number there. `None` if the Host dies of it.
    fn opens(&self, orchard: &Orchard, change: usize, number: i64) -> Option<Value> {
        std::fs::write(self.folder.join("number"), number.to_string()).unwrap();
        let would = orchard.get(&self.path(orchard, change));
        let mut body = send_all(&would);
        body["requestId"] = new_id().into();
        let path = format!("/api/tasks/{}/pull-request", self.id);
        orchard.try_tap(&path, &body).map(|(code, said)| {
            assert_eq!(code, 200, "{said}");
            would
        })
    }

    /// It is there once, whatever the owner still has to say for that.
    fn is_there(&self, orchard: &Orchard, change: usize, number: i64) -> Value {
        until("it is open", || {
            if self.pull(orchard, change)["state"] == "half" {
                // A look can find it, and else the owner says to go on.
                let _ = orchard.try_get(&self.path(orchard, change));
                let sent = self.pull(orchard, change);
                let body = json!({ "shown": sent["shown"], "requestId": new_id() });
                let path = format!("/api/tasks/{}/pull-request/finish", self.id);
                let _ = orchard.try_tap(&path, &body);
            }
            self.pull(orchard, change)["state"] == "opened"
        });
        let sent = self.pull(orchard, change);
        assert_eq!(sent["number"], number, "{sent}");
        // From now on it is asked for by its number.
        let all = self.folder.join("all");
        if std::fs::read_to_string(&all).unwrap().trim() != "[]" {
            std::fs::rename(&all, self.folder.join(number.to_string())).unwrap();
            std::fs::write(&all, "[]").unwrap();
        }
        sent
    }

    fn opened(&self) -> usize {
        let asked = std::fs::read_to_string(self.folder.join("asked")).unwrap_or_default();
        asked.matches("POST").count()
    }

    fn git(&self, args: &[&str]) -> String {
        git(&self.mine, args).trim().to_owned()
    }

    /// Somebody merges it there. A squash makes one commit that is not the one that was sent.
    fn merges(&self, sent: &Value, squash: bool) -> String {
        self.git(&["fetch", "--quiet"]);
        let branch = format!("origin/{}", text(&sent["branch"]));
        match squash {
            true => {
                self.git(&["merge", "--quiet", "--squash", &branch]);
                self.git(&["commit", "--quiet", "-m", "Squashed"]);
            }
            false => {
                self.git(&["merge", "--quiet", "--no-ff", "-m", "It", &branch]);
            }
        }
        self.git(&["push", "--quiet", "origin", "HEAD:main"]);
        let main = self.git(&["rev-parse", "HEAD"]);
        let file = self.folder.join(sent["number"].to_string());
        let one = std::fs::read_to_string(&file).unwrap();
        let one = one.trim().trim_start_matches('[').trim_end_matches(']');
        let mut one: Value = serde_json::from_str(one).unwrap();
        one["state"] = "closed".into();
        one["merged_at"] = "2026-01-01T00:00:00Z".into();
        one["merge_commit_sha"] = json!(main);
        std::fs::write(&file, format!("[{one}]\n")).unwrap();
        main
    }
}

/// The owner opens what they accepted of this change again.
fn reopens(orchard: &Orchard, id: &str, change: usize) {
    let task = of(&orchard.task(id), change);
    let phases = task["phaseDetails"].as_array().unwrap();
    let undoes = phases[1..].iter().map(|one| one["result"]["id"].clone());
    let saves = phases[1..].iter().filter(|one| !one["save"].is_null());
    let saves = saves.map(|one| json!({ "phaseId": one["id"], "number": one["save"]["number"] }));
    let body = json!({
        "resultId": phases[0]["result"]["id"], "publication": 1, "closes": [], "note": "Go on.",
        "undoes": undoes.collect::<Vec<_>>(), "saves": saves.collect::<Vec<_>>(),
    });
    orchard.tap(
        &format!("/api/phases/{}/reopen", text(&phases[0]["id"])),
        &body,
    );
}

/// The agent hands in, and the owner accepts, whatever of this change is left.
fn accepts(orchard: &Orchard, id: &str, change: usize) {
    for name in ["Implement", "Verify", "Review"] {
        let now = || of(&orchard.task(id), change);
        let task = now();
        if phase(&task, name)["status"] == "ready" {
            let (path, body) = start(&task, name);
            orchard.tap(&path, &body);
        } else if phase(&task, name)["status"] == "continue" {
            let (path, body) = resume(&task, name);
            orchard.tap(&path, &body);
        }
        until("it has a result", || {
            phase(&now(), name)["status"] == "result"
        });
        let (path, mut body) = decide(&now(), name, "accept");
        body["despiteChecks"] = true.into();
        orchard.tap(&path, &body);
    }
}

/// The first is merged with a squash. The second stands on it and waits for that. The third is sent back
/// and repaired meanwhile. The Host dies at one step after another, and nothing leaves twice.
#[test]
fn three_changes_of_a_task_go_out_and_merge_each_for_itself() {
    let place = Place::new();
    let (there, folder) = made_up_github(&place);
    follows_its_branch(&there, &folder);
    place.script("implement", BUILDS);
    place.script("verify", READS);
    place.script("review", CLEAR);
    let mine = place.path("mine");
    place.git(&[
        "clone",
        "--quiet",
        there.to_str().unwrap(),
        mine.to_str().unwrap(),
    ]);

    let orchard = Orchard::start_and_die_at(&place, Some("accept recorded:6"));
    let project = orchard.add_project_with(&place, &json!([]));
    let at = json!({ "host": "github.com", "repository": "tide/timer", "branch": "main" });
    let path = format!("/api/projects/{project}/upstream");
    orchard.tap(&path, &json!({ "upstream": at }));
    let id = orchard.draft_task(&project, "Quiet hours", SMALL_CHANGE, THREE);
    let task = orchard.task(&id);
    let mut seen = approval(&task);
    seen["changes"] = read_changes(&task);
    orchard.tap(&format!("/api/tasks/{id}/approve"), &seen);
    let github = GitHub {
        place,
        id: id.clone(),
        there,
        folder,
        mine,
    };

    // The second one is built on accepted work that is nowhere but here. The Host dies as the owner
    // accepts the last step of it.
    accepts(&orchard, &id, 0);
    for name in ["Implement", "Verify"] {
        let now = || of(&orchard.task(&id), 1);
        let (path, body) = start(&now(), name);
        orchard.tap(&path, &body);
        until("it has a result", || {
            phase(&now(), name)["status"] == "result"
        });
        let (path, mut body) = decide(&now(), name, "accept");
        body["despiteChecks"] = true.into();
        orchard.tap(&path, &body);
    }
    let now = || of(&orchard.task(&id), 1);
    let (path, body) = start(&now(), "Review");
    orchard.tap(&path, &body);
    until("it has a result", || {
        phase(&now(), "Review")["status"] == "result"
    });
    let (path, mut body) = decide(&now(), "Review", "accept");
    body["despiteChecks"] = true.into();
    assert!(orchard.try_tap(&path, &body).is_none(), "it died");
    orchard.died();
    let orchard = Orchard::start_and_die_at(&github.place, Some("send recorded"));
    let task = orchard.task(&id);
    assert_eq!(states(&task), ["accepted", "accepted", "yours"]);
    assert_eq!(
        phase(&of(&task, 1), "Implement")["baseCommit"],
        phase(&of(&task, 0), "Review")["result"]["commit"]
    );

    // It goes out only on top of the first one, so that one has to be there.
    let (code, why) = orchard.try_get(&github.path(&orchard, 1)).unwrap();
    assert_eq!(code, 422, "{why}");
    let first =
        "This stands on “Quiet hours in the data”. Open the pull request of that one first.";
    assert_eq!(why["message"], first);
    assert!(github.opens(&orchard, 0, 7).is_none(), "it died");
    orchard.died();
    let orchard = Orchard::start_and_die_at(&github.place, Some("sending ended:2"));
    let first = github.is_there(&orchard, 0, 7);
    assert_eq!(github.opened(), 1);

    // The Host dies once it is open, before that is on record.
    assert!(github.pull(&orchard, 1).is_null());
    let would = github.opens(&orchard, 1, 8);
    orchard.died();
    let orchard = Orchard::start(&github.place);
    let second = github.is_there(&orchard, 1, 8);
    assert_eq!(github.opened(), 2, "each once");
    let commits = |sent: &Value| {
        let of = format!("main..{}", text(&sent["branch"]));
        git(&github.there, &["rev-list", &of])
            .lines()
            .map(str::to_owned)
            .collect::<Vec<_>>()
    };
    assert_eq!(commits(&first), [text(&first["commit"])]);
    assert_eq!(
        commits(&second),
        [text(&second["commit"]), text(&first["commit"])],
        "nothing goes along that has no pull request"
    );
    let posted = std::fs::read_to_string(github.folder.join("posted")).unwrap();
    assert!(
        posted.contains("It stands on #7. Merge that one first."),
        "{posted}"
    );
    if let Some(would) = would {
        assert_eq!(would["sends"]["parent"], first["commit"]);
        assert_eq!(would["conflicts"], json!([]));
    }

    // What the owner sends back goes on alone.
    let words = BUILDS.replace("notes.md", "words.md");
    github.place.script("implement", &words);
    let now = || of(&orchard.task(&id), 2);
    let (path, body) = start(&now(), "Implement");
    orchard.tap(&path, &body);
    let handed_in = || phase(&now(), "Implement")["status"] == "result";
    until("it has a result", handed_in);
    let (path, mut body) = decide(&now(), "Implement", "send_back");
    body["note"] = "Shorter.".into();
    orchard.tap(&path, &body);
    let task = orchard.task(&id);
    assert_eq!(states(&task), ["accepted", "accepted", "yours"]);
    for (change, sent) in [&first, &second].into_iter().enumerate() {
        let now = github.pull(&orchard, change);
        for part in ["state", "number", "commit"] {
            assert_eq!(now[part], sent[part], "{part} of {now}");
        }
    }
    accepts(&orchard, &id, 2);
    let words = {
        github.opens(&orchard, 2, 9).unwrap();
        github.is_there(&orchard, 2, 9)
    };
    assert_eq!(commits(&words), [text(&words["commit"])]);
    orchard.stop();

    // The squash is another commit than the one that the second change stands on, so git finds lines of
    // both sides. Orchard knows where the second one began.
    let main = github.merges(&first, true);
    let orchard = Orchard::start_and_die_at(&github.place, Some("newer base recorded"));
    until("the merge is seen", || {
        states(&orchard.task(&id)) == ["merged", "accepted", "accepted"]
    });
    let merged = &orchard.task(&id)["changesMerged"];
    assert_eq!(merged, &json!({ "merged": 1, "of": 3 }));
    github.git(&["fetch", "--quiet"]);
    let above = format!("origin/{}", text(&second["branch"]));
    let alone = std::process::Command::new("git")
        .args(["merge-tree", "--write-tree", "HEAD", &above])
        .current_dir(&github.mine)
        .output()
        .unwrap();
    assert_eq!(alone.status.code(), Some(1), "GitHub cannot merge it");
    reopens(&orchard, &id, 1);
    let begins = || phase(&of(&orchard.task(&id), 1), "Implement").clone();
    let brings = |commit: &str| {
        let (path, mut body) = resume(&of(&orchard.task(&id), 1), "Implement");
        body["newerBase"] = commit.into();
        (path, body)
    };
    until("the newest base is offered", || {
        // A tap reads the branch again.
        let (path, body) = brings(&"1".repeat(40));
        let (code, why) = orchard.refused(&path, &body);
        assert_eq!(code, 409, "{why}");
        begins()["newerBase"] == *main
    });
    let save = begins()["save"]["number"].as_i64().unwrap_or(0);
    let ask = format!(
        "/api/phases/{}/newer-base?of={main}&save={save}",
        text(&begins()["id"])
    );
    until("nothing is in the way", || {
        let (code, said) = orchard.try_get(&ask).unwrap();
        code == 200 && said["conflicts"] == json!([])
    });
    let (path, body) = brings(&main);
    let _ = orchard.try_tap(&path, &body);
    orchard.died();
    let orchard = Orchard::start(&github.place);
    until("the lost run is seen", || {
        let status = phase(&of(&orchard.task(&id), 1), "Implement")["status"].clone();
        status == "stopped" || status == "continue"
    });
    github.place.script("implement", BUILDS);
    let (path, body) = resume(&of(&orchard.task(&id), 1), "Implement");
    orchard.tap(&path, &body);
    accepts(&orchard, &id, 1);
    let would = github.opens(&orchard, 1, 8).unwrap();
    let sends = &would["sends"];
    assert_eq!(
        (&sends["onto"], &sends["joined"]),
        (&json!(8), &json!(main))
    );
    assert!(sends.get("standsOn").is_none(), "{sends}");
    until("the next commit is there", || {
        let now = github.pull(&orchard, 1);
        now["state"] == "opened" && now["commit"] != second["commit"]
    });
    let second = github.pull(&orchard, 1);
    assert_eq!(github.opened(), 3, "it is the same pull request");
    orchard.stop();

    github.merges(&second, false);
    github.merges(&words, false);
    let orchard = Orchard::start(&github.place);
    until("all of it is merged", || {
        orchard.task(&id)["stage"] == "done"
    });
    let task = orchard.task(&id);
    assert_eq!(task["changesMerged"], json!({ "merged": 3, "of": 3 }));
    assert_eq!(github.opened(), 3);
    orchard.stop();
}
