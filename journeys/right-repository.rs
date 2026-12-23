//! A folder can say that it belongs to any repository on this computer. The owner sees which one
//! before they connect it, and Orchard never uses another one after that.

mod program;

use std::{fs, path::Path};

use program::*;
use serde_json::{Value, json};

const BUILD: &str = "Implement";
const FINISH: &str = "write quiet.txt Hush.\n\
    call finish_phase {\"summary\": \"Quiet\", \"gaps\": []}\nfinish\n";

/// Every branch of a repository, with its commit.
fn branches(repo: &Path) -> String {
    let format = "--format=%(refname) %(objectname)";
    git(repo, &["for-each-ref", format, "refs/heads"])
}

fn look(host: &Orchard, folder: &Path) -> Value {
    host.get(&format!("/api/repository?folder={}", folder.display()))
}

fn project(folder: &Path, git: &Value) -> Value {
    json!({
        "name": "Bells", "repo": folder, "git": git, "base": "main",
        "checks": [{ "name": "Has a README", "command": ["test", "-s", "README.md"] }],
    })
}

/// Another repository of the owner, with a branch `main` and a file of its own.
fn private_one(place: &Place) -> std::path::PathBuf {
    let other = place.path("private");
    git(
        place.path("").as_path(),
        &["init", "--quiet", "--initial-branch=main", "private"],
    );
    fs::write(other.join("README.md"), "Secrets\n").unwrap();
    git(&other, &["add", "."]);
    git(&other, &["commit", "--quiet", "--message=Secrets"]);
    other
}

#[test]
fn a_folder_that_belongs_elsewhere_needs_exactly_the_path_the_owner_saw() {
    let place = Place::new();
    place.script("implement", FINISH);
    let other = private_one(&place);
    let host = Orchard::start(&place);
    assert_eq!(
        look(&host, &place.repo()),
        json!({ "git": place.repo().join(".git"), "inside": true })
    );

    // Something downloaded can look like a project and be another one.
    let folder = place.path("download");
    fs::create_dir(&folder).unwrap();
    let elsewhere = format!("gitdir: {}\n", other.join(".git").display());
    fs::write(folder.join(".git"), &elsewhere).unwrap();
    let seen = look(&host, &folder);
    assert_eq!(seen, json!({ "git": other.join(".git"), "inside": false }));

    // A tap that shows another path, or none, connects nothing.
    let own = json!(folder.join(".git"));
    let (status, why) = host.refused("/api/projects", &project(&folder, &own));
    assert_eq!(status, 409);
    assert!(why.contains(other.join(".git").to_str().unwrap()), "{why}");
    let mut silent = project(&folder, &own);
    silent.as_object_mut().unwrap().remove("git");
    assert_eq!(host.refused("/api/projects", &silent).0, 400);

    // Neither does a tap for what was there a moment ago.
    let real = format!("gitdir: {}\n", place.repo().join(".git").display());
    fs::write(folder.join(".git"), real).unwrap();
    assert_eq!(
        host.refused("/api/projects", &project(&folder, &seen["git"]))
            .0,
        409
    );
    assert_eq!(host.get("/api/projects"), json!([]));

    // With the path that is there and that they saw, it works as any other.
    let seen = look(&host, &folder);
    assert_eq!(seen["inside"], false);
    let added = host.tap("/api/projects", &project(&folder, &seen["git"]));
    assert_eq!(added["git"], seen["git"]);
    let task = host.add_task(text(&added["id"]), "Quiet hours");
    host.start_phase(&task, BUILD);
    host.until_status(&task, BUILD, "result");
    host.until_checked(&task, BUILD);
    let done = host.accept(&task, BUILD, false);
    assert_eq!(phase(&done, BUILD)["delivery"]["state"], "delivered");
    let branch = text(&phase(&done, BUILD)["branch"]);
    assert!(branches(&place.repo()).contains(branch));

    // One branch belongs to one project, whichever folder leads to it.
    let again = project(&place.repo(), &seen["git"]);
    let (_, why) = host.refused("/api/projects", &again);
    assert!(why.contains("already uses this branch"), "{why}");
}

/// The folder is swapped while a result waits for the owner.
#[test]
fn a_folder_that_leads_elsewhere_now_gets_and_gives_nothing() {
    let place = Place::new();
    place.script("implement", FINISH);
    let other = private_one(&place);
    let host = Orchard::start(&place);
    let project = host.add_project(&place);
    let task = &host.add_task(&project, "Quiet hours");
    let late = &host.add_task(&project, "Louder days");
    host.start_phase(task, BUILD);
    host.until_status(task, BUILD, "result");
    host.until_checked(task, BUILD);

    let (own, aside) = (place.repo().join(".git"), place.path("aside.git"));
    let before = (branches(&place.repo()), branches(&other));
    for link in [true, false] {
        fs::rename(&own, &aside).unwrap();
        if link {
            std::os::unix::fs::symlink(other.join(".git"), &own).unwrap();
        } else {
            let elsewhere = format!("gitdir: {}\n", other.join(".git").display());
            fs::write(&own, elsewhere).unwrap();
        }
        if link {
            // The owner's tap counts. Only the branch does not go anywhere.
            host.accept(task, BUILD, false);
        } else {
            let view = host.task(task);
            let (path, body) = retry(&view, "branch");
            host.tap(&path, &body);
        }
        let view = host.task(task);
        let delivery = &phase(&view, BUILD)["delivery"];
        assert_eq!(delivery["state"], "failed", "{delivery}");
        let why = text(&delivery["why"]);
        let (now, was) = (other.join(".git"), own.display().to_string());
        assert!(why.contains(now.to_str().unwrap()), "{why}");
        assert!(
            why.contains(&format!("You connected the one at {was}")),
            "{why}"
        );

        // Nothing starts from there either.
        let shown = host.task(late);
        let (path, mut start) = start(&shown, BUILD);
        start["baseCommit"] = git(&other, &["rev-parse", "main"]).into();
        let (_, why) = host.refused(&path, &start);
        assert!(why.contains("You connected the one at"), "{why}");
        fs::remove_file(&own).unwrap();
        fs::rename(&aside, &own).unwrap();
        assert_eq!((branches(&place.repo()), branches(&other)), before);
    }

    // Put back, everything goes on. Orchard's own copy never saw the other repository.
    let view = host.task(task);
    let (path, body) = retry(&view, "branch");
    let given = host.tap(&path, &body);
    assert_eq!(phase(&given, BUILD)["delivery"]["state"], "delivered");
    let foreign = git(&other, &["rev-parse", "main"]);
    let copies = fs::read_dir(place.data().join("private/projects")).unwrap();
    for copy in copies {
        let objects = ["cat-file", "--batch-check", "--batch-all-objects"];
        assert!(!git(&copy.unwrap().path(), &objects).contains(&foreign));
    }
}

#[test]
fn one_answer_has_the_tasks_of_every_project() {
    let place = Place::new();
    let other = private_one(&place);
    let host = Orchard::start(&place);
    assert_eq!(host.get("/api/tasks"), json!([]));
    let bells = host.add_project(&place);
    let more = host.tap(
        "/api/projects",
        &project(&other, &json!(other.join(".git"))),
    );
    let more = text(&more["id"]);
    let ids = [
        host.add_task(&bells, "Quiet hours"),
        host.add_task(more, "Louder days"),
        host.add_task(&bells, "Louder days"),
    ];

    let all = host.get("/api/tasks");
    let all = all.as_array().unwrap();
    assert_eq!(all.len(), 3);
    for id in &ids {
        assert!(all.iter().any(|task| task["id"] == **id), "{all:#?}");
    }
    // Each one is the same as in the answer about its own project.
    for project in [bells.as_str(), more] {
        let own: Vec<_> = all
            .iter()
            .filter(|task| task["projectId"] == project)
            .collect();
        assert_eq!(
            json!(own),
            host.get(&format!("/api/projects/{project}/tasks"))
        );
    }
}
