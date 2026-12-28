//! Merged is not live. A small kind of a stranger says what a place contains, and Orchard asks it about
//! the merges of the linked tasks. A folder stands in for GitHub.

#[allow(dead_code)]
mod opening;
mod program;
#[allow(dead_code)] // Each journey uses its own part of it.
mod sending;

use std::fs;

use opening::*;
use program::*;
use sending::*;
use serde_json::{Value, json};

const PLACE: &str = "cafe/place";

/// A place is a file that says which changes are there. It writes down what it was asked.
const PLACES: &str = r#"
import { appendFileSync, readFileSync } from "node:fs";
const say = (line) => process.stdout.write(JSON.stringify(line) + "\n");
const asked = JSON.parse(readFileSync(0, "utf8"));
if (asked.question === "find") say({ found: { id: asked.text, title: "The shop" } });
for (const { id, contains = [] } of asked.artifacts ?? []) {
  appendFileSync(`${id}.asked`, JSON.stringify(contains) + "\n");
  try {
    const { version, has } = JSON.parse(readFileSync(id, "utf8"));
    const answer = (change) => ({ version: change, is: has.includes(change) ? "yes" : "no", says: `It runs ${version}.` });
    say({ id, reading: { title: "The shop", version, fields: { open: true }, entries: [], contains: contains.map(answer) } });
  } catch {
    say({ id, unknown: "Nobody answers." });
  }
}
say({ done: true });
"#;

fn add_places(desk: &Desk) {
    let folder = desk.place.data().join("kinds/place");
    fs::create_dir_all(&folder).unwrap();
    let says = json!({
        "format": 1, "name": PLACE, "version": "1.0.0", "title": "Place",
        "description": "A place.", "command": ["node", "./main.mjs"], "contains": true,
        "finds": [{"says": "Its file", "example": "/shop.json", "starts": ["/"]}],
        "fields": [{"name": "open", "title": "Open", "type": "yes_no"}],
        "reaches": ["Only a file."],
    });
    fs::write(folder.join("kind.json"), says.to_string()).unwrap();
    fs::write(folder.join("main.mjs"), PLACES).unwrap();
}

/// The owner links the place to this task, without another look.
fn link_place(orchard: &Orchard, file: &str, task: &str) -> String {
    let found = orchard.get(&format!("/api/artifacts/find?text={file}"));
    let found = &found["found"][0];
    let link = json!({
        "kindId": PLACE, "theirs": found["theirs"], "taskId": task, "role": "Where it runs", "wants": [],
    });
    let artifact = orchard.tap("/api/artifacts", &link);
    format!("/api/artifacts/{}", text(&artifact["id"]))
}

/// The answers for each task: the change, and whether it is there.
fn contains(artifact: &Value) -> Vec<(&str, &str, &str)> {
    let all = artifact["contains"].as_array().unwrap().iter();
    all.map(|one| {
        (
            text(&one["taskId"]),
            text(&one["version"]),
            text(&one["is"]),
        )
    })
    .collect()
}

/// The owner sends the work and merges it with its artifact. Gives what was sent.
fn merge(desk: &Desk, orchard: &Orchard, task: &str) -> Value {
    let path = pull_request(task);
    orchard.tap(&path, &send_all(&orchard.get(&path)));
    until("it is linked", || {
        !orchard.task(task)["pullRequest"]["artifactId"].is_null()
    });
    let sent = orchard.task(task)["pullRequest"].clone();
    let artifact = format!("/api/artifacts/{}", text(&sent["artifactId"]));
    until("it was read", || orchard.get(&artifact)["reading"] != 0);
    let there = desk.there.canonicalize().unwrap();
    fs::write(desk.github.join("kind-squashes"), there.to_str().unwrap()).unwrap();
    let there = orchard.get(&artifact);
    let mut can = there["can"].as_array().unwrap().iter();
    let merge = can.find(|one| one["name"] == "merge").unwrap();
    let yes = json!({ "action": "merge", "input": [], "version": there["version"],
        "reading": there["reading"], "shown": merge["shown"] });
    let done = orchard.tap(&format!("{artifact}/act"), &yes);
    assert_eq!(done["state"], "did", "{done}");
    sent
}

fn news(task: &Value, list: &str) -> Vec<String> {
    let mut all = task["artifacts"].as_array().unwrap().iter();
    let place = all.find(|one| one["artifact"]["kindId"] == PLACE).unwrap();
    let all = place[list].as_array().unwrap().iter();
    all.map(|one| text(&one["event"]).to_owned()).collect()
}

#[test]
fn a_place_says_whether_the_merge_of_a_task_is_there() {
    let desk = Desk::new();
    add_places(&desk);
    // Nothing comes just because it is time to look around again.
    let seldom = ("ORCHARD_LIMITS", "look around=600000");
    let orchard = Orchard::start_as(&desk.place, Some(seldom));
    agree(&orchard);
    agree_to(&orchard, PLACE);
    let (project, task) = finished_task(&orchard, &desk.place);
    let other = orchard.add_task(&project, "Bells");
    let file = desk.place.path("shop.json");
    let at = file.to_str().unwrap();
    let runs = |version: &str, has: &[&str]| {
        let says = json!({ "version": version, "has": has });
        fs::write(&file, says.to_string()).unwrap();
    };
    runs("v1", &[]);
    let place = link_place(&orchard, at, &task);
    assert_eq!(link_place(&orchard, at, &other), place);
    let look = || orchard.tap(&format!("{place}/look"), &json!({}));
    assert_eq!(look()["contains"], json!([]), "nothing was merged yet");

    // The owner merges the work, and GitHub makes a commit of its own of it.
    let sent = merge(&desk, &orchard, &task);
    let merged = desk.head("main");
    assert_ne!(sent["commit"], json!(merged));
    until("the merge is known, and the task done", || {
        orchard.get(&place)["contains"] != json!([]) && orchard.task(&task)["stage"] == "done"
    });
    let before = orchard.get(&place);
    // Without another look nobody can tell.
    let of_task = |is| vec![(&*task, &*merged, is)];
    if contains(&before) != of_task("no") {
        assert_eq!(contains(&before), of_task("cannot_tell"), "{before}");
    }
    let there = look();
    assert_eq!(contains(&there), of_task("no"), "{there}");
    assert_eq!(there["contains"][0]["says"], "It runs v1.");
    let asked = fs::read_to_string(format!("{at}.asked")).unwrap();
    let asked = asked.lines().last().unwrap().to_owned();
    assert_eq!(asked, json!([merged]).to_string());

    runs("v2", &[&merged]);
    assert_eq!(contains(&look()), of_task("yes"));
    // The task is finished, so this waits beside it and asks nobody for anything.
    let done = orchard.task(&task);
    assert_eq!(news(&done, "waiting"), ["change.arrived"], "{done:#}");
    assert_eq!(news(&orchard.task(&task), "held"), [""; 0]);
    for list in ["waiting", "held"] {
        assert_eq!(news(&orchard.task(&other), list), [""; 0], "not theirs");
    }

    // Nobody can read it. The older yes is none.
    fs::write(&file, "?").unwrap();
    assert_eq!(contains(&look()), of_task("cannot_tell"));
    runs("v1", &[]);
    let back = look();
    assert_eq!(contains(&back), of_task("no"));
    assert_eq!(news(&orchard.task(&task), "held"), ["change.left"]);
    assert_eq!(news(&orchard.task(&other), "held"), [""; 0]);
    orchard.stop();
}

/// It gets the answer as a fact, and none of the words of others that it rests on.
#[test]
fn an_agent_reads_only_what_is_there_of_its_own_task() {
    let desk = Desk::new();
    add_places(&desk);
    let orchard = Orchard::start(&desk.place);
    agree_to(&orchard, PLACE);
    let project = orchard.add_project_with(&desk.place, &json!([]));
    let [mine, other] = ["Alarms", "Bells"].map(|title| orchard.add_task(&project, title));
    let file = desk.place.path("shop.json");
    fs::write(
        &file,
        json!({"version": "v2", "has": ["c1", "c2"]}).to_string(),
    )
    .unwrap();
    let at = file.to_str().unwrap();
    let place = link_place(&orchard, at, &mine);
    link_place(&orchard, at, &other);
    for (task, commit) in [(&mine, "c1"), (&other, "c2")] {
        desk.place.sql(&format!(
            "PRAGMA foreign_keys = 0; INSERT INTO sendings(space,id,task,result,kind,host,repository,public,base,branch,parent,
                files,author,title,text,credit,at,sent_by,commit_id,state,request_there,number,stood,merged_as)
            VALUES((SELECT space FROM tasks LIMIT 1),'{commit}','{task}','r','github','github.com','cafe/shop',0,'main',
                'b','p','[]','Kim','A','','',1,'Kim','w','opened','yes',1,'merged','{commit}')"
        ));
    }
    desk.place.script("implement", "hang\n");
    let run = orchard.start_phase(&mine, "Implement");
    let run = phase(&run, "Implement");
    let id = place.rsplit('/').next().unwrap();
    let read = json!({ "artifact": id, "look": true });
    let there = call(&desk.place, run, "read_artifact", &read).unwrap();
    let expected = json!([{ "task": mine, "version": "c1", "is": "yes" }]);
    assert_eq!(there["contains"], expected, "{there}");
    let names = there["events"].as_array().unwrap().iter();
    let names: Vec<_> = names.map(|one| text(&one["event"])).collect();
    assert!(names.contains(&"change.arrived") && names.contains(&"change.left"));
    orchard.stop();
}
