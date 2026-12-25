//! What the owner sends becomes an artifact of its task: opened by its kind or by `gh`, there only once
//! whatever stops on the way, and never something that belongs to somebody else. A folder stands in for
//! GitHub, and the kind is a small one of a stranger that reads and writes there.

mod program;
#[allow(dead_code)] // Each journey uses its own part of it.
mod sending;

use std::{fs, os::unix::fs::PermissionsExt, path::PathBuf};

use program::*;
use sending::*;
use serde_json::{Value, json};

const KIND: &str = "cafe/pull";

/// The files `refuses`, `claims`, `other`, `dies` and `finds-nothing` in the folder of [`GH`] with
/// `kind-` before them change how it answers. It writes down every question.
const PROGRAM: &str = r#"
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
const here = (name) => new URL(name, HERE);
const is = (mode) => existsSync(here(`kind-${mode}`));
const say = (line) => process.stdout.write(JSON.stringify(line) + "\n");
const asked = JSON.parse(readFileSync(0, "utf8"));
appendFileSync(here("kind-asked"), JSON.stringify(asked) + "\n");
const all = () => JSON.parse(readFileSync(here("all"), "utf8"));
const link = ({ number }) => `https://github.com/tide/timer/pull/${number}`;
const look = (id) => {
  const one = all().find(({ number }) => id === `node-${number}`);
  if (!one) return { id, gone: "It is not there." };
  return { id, reading: { title: one.title, link: link(one), version: one.head.sha, fields: { state: one.state, draft: one.draft }, entries: [], data: {} } };
};
switch (asked.question) {
  case "find": {
    const one = all().find((each) => link(each) === asked.text);
    say(one && !is("finds-nothing") ? { found: { id: `node-${one.number}`, title: one.title, link: link(one) } } : { failed: "GitHub does not answer." });
    break;
  }
  case "look":
    for (const { id } of asked.artifacts) say(look(id));
    break;
  case "act":
    appendFileSync(here("merges"), asked.artifact.id + "\n");
    say({ did: { says: "It is merged." } });
    break;
  case "create": {
    const { commit: { id, base }, input: { title, text, draft }, place } = asked;
    if (is("refuses")) { say({ refused: "This sign-in may open nothing here." }); break; }
    const repo = { full_name: "tide/timer" };
    const one = { number: 7, title, body: text, draft, state: "open", merged_at: null, head: { sha: is("other") ? "1".repeat(40) : id, repo }, base: { ref: base, repo } };
    if (!is("claims")) { writeFileSync(here("all"), JSON.stringify([one])); appendFileSync(here("opened"), "7\n"); }
    if (is("dies")) process.kill(process.pid, "SIGKILL");
    say({ did: { says: "It is open.", made: { id: "node-7", title, link: link(one), place } } });
  }
}
say({ done: true });
"#;

struct Desk {
    place: Place,
    /// The repository there, and the folder of [`GH`].
    there: PathBuf,
    github: PathBuf,
}

impl Desk {
    fn new() -> Self {
        let place = Place::new();
        let (there, github) = made_up_github(&place);
        let kind = place.data().join("kinds/pull");
        fs::create_dir_all(&kind).unwrap();
        for folder in [place.data(), place.data().join("kinds")] {
            fs::set_permissions(folder, fs::Permissions::from_mode(0o700)).unwrap();
        }
        let says = json!({
            "format": 1, "name": KIND, "version": "1.0.0", "title": "Pull request",
            "description": "A pull request.", "command": ["node", "./main.mjs"],
            "finds": [{"says": "Its address", "example": "https://github.com/cafe/shop/pull/1",
                "starts": ["https://github.com/"]}],
            "fields": [
                {"name": "state", "title": "State", "type": "choice", "values": ["open", "closed"]},
                {"name": "draft", "title": "Draft", "type": "yes_no"}],
            "events": [{"name": "changed", "says": "It has other commits", "suggests": "batch",
                "when": {"field": "version", "changes": true}}],
            "creates": {"from": "commit", "title": "Open", "says": "Opens it.",
                "input": [{"name": "title", "title": "Title", "type": "text"},
                    {"name": "text", "title": "Text", "type": "long_text"},
                    {"name": "draft", "title": "As a draft", "type": "yes_no"}],
                "changes": "It is open.", "seenByOthers": true, "canBeUndone": false},
            "actions": [{"name": "merge", "title": "Merge", "says": "Merges it.", "input": [],
                "changes": "It is merged.", "protects": "Its commit is the one you saw.",
                "seenByOthers": true, "canBeUndone": false}],
            "reaches": ["Only a folder."],
        });
        fs::write(kind.join("kind.json"), says.to_string()).unwrap();
        let here = json!(format!(
            "file://{}/",
            github.canonicalize().unwrap().display()
        ));
        let program = PROGRAM.replace("HERE", &here.to_string());
        fs::write(kind.join("main.mjs"), program).unwrap();
        Self {
            place,
            there,
            github,
        }
    }

    fn set(&self, name: &str, there: bool) {
        let file = self.github.join(name);
        match there {
            true => fs::write(file, "").unwrap(),
            false => fs::remove_file(file).unwrap(),
        }
    }

    fn read(&self, name: &str) -> String {
        fs::read_to_string(self.github.join(name)).unwrap_or_default()
    }

    /// What the kind was asked with this question.
    fn asked(&self, question: &str) -> Vec<Value> {
        let all = self.read("kind-asked");
        let all = all.lines().map(|line| serde_json::from_str(line).unwrap());
        all.filter(|one: &Value| one["question"] == question)
            .collect()
    }

    fn by_gh(&self) -> usize {
        self.read("asked").matches("POST").count()
    }

    fn head(&self, branch: &str) -> String {
        let named = format!("refs/heads/{branch}");
        git(&self.there, &["rev-parse", &named]).trim().to_owned()
    }

    fn branches(&self) -> usize {
        let of_orchard = ["for-each-ref", "refs/heads/orchard"];
        git(&self.there, &of_orchard).lines().count()
    }

    fn merges(&self) -> usize {
        self.read("merges").lines().count()
    }

    /// Everything that is linked or opened of this task, once.
    fn is_there_once(&self, orchard: &Orchard, task: &str) -> Value {
        until("it is linked", || {
            !orchard.task(task)["pullRequest"]["artifactId"].is_null()
        });
        let task = orchard.task(task);
        let sent = task["pullRequest"].clone();
        assert_eq!(sent["state"], "opened", "{sent}");
        assert_eq!(sent["notLinked"], false, "{sent}");
        let artifacts = task["artifacts"].as_array().unwrap();
        assert_eq!(artifacts.len(), 1, "{artifacts:?}");
        assert_eq!(artifacts[0]["artifact"]["id"], sent["artifactId"]);
        assert_eq!(self.branches(), 1);
        assert_eq!(self.head(text(&sent["branch"])), sent["commit"]);
        sent
    }
}

fn pull_request(task: &str) -> String {
    format!("/api/tasks/{task}/pull-request")
}

fn shown(orchard: &Orchard, kind: &str) -> Value {
    let all = orchard.get("/api/kinds");
    let mut all = all["attached"].as_array().unwrap().iter();
    all.find(|one| one["id"] == kind).expect("it is there")["shown"].clone()
}

fn agree(orchard: &Orchard) {
    agree_to(orchard, KIND);
}

fn agree_to(orchard: &Orchard, kind: &str) {
    let shown = json!({ "shown": shown(orchard, kind) });
    let kind = kind.replace('/', "%2F");
    orchard.tap(&format!("/api/kinds/{kind}/agree"), &shown);
}

/// The owner lets the project merge by itself.
fn merges_by_itself(orchard: &Orchard, project: &str) {
    let rule = json!({"kindId": KIND, "action": "merge", "who": "by_itself", "input": [],
        "conditions": [{"field": "state", "is": "open"}], "shown": shown(orchard, KIND), "number": 0});
    orchard.tap(&format!("/api/projects/{project}/rules"), &rule);
}

/// The only link of what was sent.
fn link(orchard: &Orchard, sent: &Value) -> Value {
    let one = orchard.get(&format!("/api/artifacts/{}", text(&sent["artifactId"])));
    assert_eq!(one["links"].as_array().unwrap().len(), 1, "{one}");
    one["links"][0].clone()
}

fn draft(would: &Value) -> Value {
    let mut send = send_all(would);
    send["title"] = "Ring at eight".into();
    send["text"] = "Mine".into();
    send["draft"] = true.into();
    send
}

fn opens(orchard: &Orchard, project: &str, was: &Value, kind: &str) -> Value {
    let mut next = was.clone();
    next["opens"] = kind.into();
    let path = format!("/api/projects/{project}/upstream");
    let mut tap = with_id(&json!({ "upstream": next, "was": was }));
    orchard.tap(&path, &tap);
    // The same tap says one thing only.
    tap["upstream"]["opens"] = "another/one".into();
    let (_, why) = orchard.refused(&path, &tap);
    assert!(why.contains("already sent with something else"), "{why}");
    next
}

fn take_off(orchard: &Orchard, link: &Value) {
    let off = json!({ "number": link["number"] });
    orchard.tap(&format!("/api/links/{}/unlink", text(&link["id"])), &off);
}

fn at_github() -> Value {
    json!({ "host": "github.com", "repository": "tide/timer", "branch": "main" })
}

#[test]
fn the_kind_opens_what_the_owner_agreed_to_and_the_task_has_it_once() {
    let desk = Desk::new();
    follows_its_branch(&desk.there, &desk.github);
    let orchard = Orchard::start(&desk.place);
    agree(&orchard);
    let (project, task) = finished_task(&orchard, &desk.place);
    merges_by_itself(&orchard, &project);
    let path = pull_request(&task);
    let would = orchard.get(&path);
    let becomes = json!({ "kindId": KIND, "title": "Pull request", "opens": true });
    assert_eq!(would["sends"]["becomes"], becomes);
    // Whoever agreed to something else about that agreed to nothing.
    let mut other = draft(&would);
    other["sends"]["becomes"]["opens"] = false.into();
    assert_eq!(orchard.refused(&path, &other).0, 409);
    assert_eq!(desk.asked("create"), [Value::Null; 0]);

    let tap = with_id(&draft(&would));
    orchard.tap(&path, &tap);
    let sent = desk.is_there_once(&orchard, &task);
    assert_eq!(
        (&sent["number"], &sent["draft"]),
        (&json!(7), &json!(true)),
        "{sent}"
    );
    let asked = desk.asked("create");
    assert_eq!(asked.len(), 1);
    let mut asked = asked[0].clone();
    let operation = asked["operation"].take();
    assert!(!text(&operation).is_empty());
    let question = json!({
        "question": "create", "place": "github.com/tide/timer", "operation": null,
        "commit": {"id": sent["commit"], "branch": sent["branch"], "base": "main"},
        "input": {"title": "Ring at eight", "text": "Mine", "draft": true},
    });
    for (name, value) in question.as_object().unwrap() {
        assert_eq!(asked[name], *value, "{name}");
    }
    assert_eq!(desk.by_gh(), 0);
    // The owner's yes named this kind, so what they chose for it counts at once.
    let linked = link(&orchard, &sent);
    assert_eq!(
        (&linked["confirmed"], &linked["by"]),
        (&json!(true), &json!("owner"))
    );
    until("the rule acts", || desk.merges() == 1);

    // A later commit goes onto it. That opens nothing, and it is no draft of its own.
    better(&orchard, &task, "Quieter.");
    let would = orchard.get(&path);
    assert_eq!(would["sends"]["onto"], 7);
    assert!(would["sends"]["becomes"].is_null(), "{would}");
    let mut again = send_all(&would);
    again["draft"] = true.into();
    assert_eq!(orchard.refused(&path, &again).0, 400);
    let sending = orchard.tap(&path, &send_all(&would));
    let of = &sending["pullRequest"]["artifactId"];
    assert_eq!(*of, sent["artifactId"], "it stays on the card meanwhile");
    until("the later one is there", || {
        orchard.task(&task)["pullRequest"]["onto"] == true
            && orchard.task(&task)["pullRequest"]["state"] == "opened"
    });
    let later = desk.is_there_once(&orchard, &task);
    assert_eq!(later["artifactId"], sent["artifactId"]);
    assert_eq!(desk.asked("create").len(), 1);

    // What the owner takes off stays off.
    take_off(&orchard, &linked);
    orchard.stop();
    let found = desk.asked("find").len();
    let orchard = Orchard::start(&desk.place);
    orchard.tap(&path, &tap);
    assert_eq!(orchard.task(&task)["artifacts"], json!([]));
    assert_eq!(orchard.task(&task)["pullRequest"]["notLinked"], false);
    assert_eq!(desk.asked("find").len(), found);
}

/// Everything that came with this data, taken away again.
const FROM_BEFORE: &str = "ALTER TABLE sendings DROP COLUMN draft;
    ALTER TABLE sendings DROP COLUMN opens; ALTER TABLE sendings DROP COLUMN confirms;
    ALTER TABLE sendings DROP COLUMN operation; ALTER TABLE sendings DROP COLUMN artifact;
    ALTER TABLE upstreams DROP COLUMN opens;";

#[test]
fn what_gh_opened_becomes_one_too_but_no_older_rule_acts_on_it() {
    for before in [41, 43] {
        let desk = Desk::new();
        let orchard = Orchard::start(&desk.place);
        let (project, task) = finished_task(&orchard, &desk.place);
        let path = pull_request(&task);
        let would = orchard.get(&path);
        assert!(would["sends"]["becomes"].is_null(), "{would}");
        orchard.tap(&path, &draft(&would));
        let sent = ended(&orchard, &task, 1);
        assert_eq!(
            (&sent["state"], &sent["draft"], &sent["notLinked"]),
            (&json!("opened"), &json!(true), &json!(false)),
            "{sent}"
        );
        assert!(desk.read("posted").contains("\"draft\":true"));
        assert_eq!(orchard.task(&task)["artifacts"], json!([]));

        // It was open before Orchard knew of artifacts, and the owner allows the kind and a rule.
        orchard.stop();
        let older =
            format!("{FROM_BEFORE} PRAGMA user_version = {before}; UPDATE clock SET last=last");
        desk.place.sql(&older);
        let orchard = Orchard::start(&desk.place);
        agree(&orchard);
        merges_by_itself(&orchard, &project);
        orchard.stop();
        let orchard = Orchard::start(&desk.place);
        let sent = desk.is_there_once(&orchard, &task);
        assert_eq!(desk.asked("create"), [Value::Null; 0]);
        assert_eq!(desk.by_gh(), 1);
        let linked = link(&orchard, &sent);
        assert_eq!(linked["confirmed"], false, "{linked}");
        let look = format!("/api/artifacts/{}/look", text(&sent["artifactId"]));
        orchard.tap(&look, &json!({}));
        assert_eq!(desk.merges(), 0, "nobody said yes to that");
        let yes = json!({ "number": linked["number"], "role": linked["role"], "wants": [] });
        orchard.tap(&format!("/api/links/{}", text(&linked["id"])), &yes);
        orchard.tap(&look, &json!({}));
        until("the rule acts", || desk.merges() == 1);
    }
}

fn stops(point: &str, kind_dies: bool) {
    let desk = Desk::new();
    let orchard = Orchard::start_and_die_at(&desk.place, Some(point));
    agree(&orchard);
    let (_, task) = finished_task(&orchard, &desk.place);
    let path = pull_request(&task);
    let tap = draft(&orchard.get(&path));
    if kind_dies {
        desk.set("kind-dies", true);
        orchard.tap(&path, &tap);
        ended(&orchard, &task, 1);
        orchard.stop();
    } else {
        let _ = orchard.try_tap(&path, &with_id(&tap));
        orchard.died();
    }
    // The time in which an answer can still arrive is over.
    desk.set("waited", true);
    let waited = desk.github.join("waited");
    let waited = ("ORCHARD_WAITED", waited.to_str().unwrap());
    let orchard = Orchard::start_as(&desk.place, Some(waited));
    let sent = ended(&orchard, &task, 1);
    if sent["state"] == "half" {
        orchard.get(&path);
        let sent = orchard.task(&task)["pullRequest"].clone();
        if sent["state"] == "half" {
            let shown = json!({ "shown": sent["shown"] });
            orchard.tap(&format!("{path}/finish"), &shown);
        }
    }
    let sent = desk.is_there_once(&orchard, &task);
    assert_eq!(desk.read("opened"), "7\n", "{point}: opened once");
    assert_eq!(link(&orchard, &sent)["confirmed"], true, "{point}");
    assert_eq!(sent["draft"], true, "{point}");
    assert_eq!(desk.by_gh(), 0, "{point}");
}

fn with_id(tap: &Value) -> Value {
    let mut tap = tap.clone();
    tap["requestId"] = new_id().into();
    tap
}

#[test]
fn a_stop_right_after_the_tap_or_before_the_kind_opens_nothing_twice() {
    stops("send recorded", false);
    stops("kind asked", false);
}

#[test]
fn an_answer_that_was_lost_is_looked_up() {
    stops("nowhere", true);
    stops("sending ended", false);
}

#[test]
fn a_stop_before_the_link_links_it_once() {
    stops("sending kept", false);
    stops("sending found", false);
}

#[test]
fn only_the_link_is_tried_again_while_nobody_finds_it() {
    let desk = Desk::new();
    desk.set("kind-finds-nothing", true);
    let orchard = Orchard::start(&desk.place);
    agree(&orchard);
    let (_, task) = finished_task(&orchard, &desk.place);
    let path = pull_request(&task);
    orchard.tap(&path, &draft(&orchard.get(&path)));
    let sent = ended(&orchard, &task, 1);
    assert_eq!(sent["state"], "opened", "{sent}");
    assert_eq!(sent["notLinked"], true, "{sent}");
    until("it was looked for", || !desk.asked("find").is_empty());
    assert_eq!(orchard.task(&task)["artifacts"], json!([]));
    orchard.stop();
    desk.set("kind-finds-nothing", false);
    let orchard = Orchard::start(&desk.place);
    desk.is_there_once(&orchard, &task);
    assert_eq!(desk.asked("create").len(), 1);
}

#[test]
fn one_that_the_owner_took_off_before_orchard_found_it_stays_off() {
    let desk = Desk::new();
    desk.set("kind-finds-nothing", true);
    let orchard = Orchard::start(&desk.place);
    agree(&orchard);
    let (_, task) = finished_task(&orchard, &desk.place);
    let path = pull_request(&task);
    orchard.tap(&path, &draft(&orchard.get(&path)));
    ended(&orchard, &task, 1);
    until("it was looked for", || !desk.asked("find").is_empty());
    desk.set("kind-finds-nothing", false);
    let own = json!({"kindId": KIND, "theirs": "node-7", "taskId": task, "role": "Mine",
        "wants": []});
    let one = orchard.tap("/api/artifacts", &own);
    take_off(&orchard, &one["links"][0]);
    orchard.stop();
    let orchard = Orchard::start(&desk.place);
    until("Orchard found it", || {
        !orchard.task(&task)["pullRequest"]["artifactId"].is_null()
    });
    let task = orchard.task(&task);
    assert_eq!(task["pullRequest"]["artifactId"], one["id"]);
    assert_eq!(task["artifacts"], json!([]));
}

#[test]
fn with_two_kinds_that_can_the_one_that_the_owner_chose_has_it() {
    const FIRST: &str = "acme/pull";
    let desk = Desk::new();
    let kinds = desk.place.data().join("kinds");
    fs::create_dir(kinds.join("acme")).unwrap();
    for file in ["kind.json", "main.mjs"] {
        let says = fs::read_to_string(kinds.join("pull").join(file)).unwrap();
        fs::write(kinds.join("acme").join(file), says.replace(KIND, FIRST)).unwrap();
    }
    let orchard = Orchard::start(&desk.place);
    agree(&orchard);
    agree_to(&orchard, FIRST);
    let (project, task) = finished_task(&orchard, &desk.place);
    let path = pull_request(&task);
    let nobody = &orchard.get(&path)["sends"]["becomes"];
    assert!(nobody.is_null(), "Orchard picks none: {nobody}");
    opens(&orchard, &project, &at_github(), KIND);
    let would = orchard.get(&path);
    assert_eq!(would["sends"]["becomes"]["kindId"], KIND);
    orchard.tap(&path, &draft(&would));
    let sent = desk.is_there_once(&orchard, &task);
    let one = orchard.get(&format!("/api/artifacts/{}", text(&sent["artifactId"])));
    assert_eq!(one["kindId"], KIND);
    assert_eq!(link(&orchard, &sent)["confirmed"], true);
}

/// `other` opens it with somebody else's commit, and `claims` opens nothing.
fn says_it_did(mode: &str) {
    let desk = Desk::new();
    desk.set(mode, true);
    let orchard = Orchard::start(&desk.place);
    agree(&orchard);
    let (_, task) = finished_task(&orchard, &desk.place);
    let path = pull_request(&task);
    orchard.tap(&path, &draft(&orchard.get(&path)));
    let sent = ended(&orchard, &task, 1);
    assert_eq!(sent["state"], "half", "{mode}: {sent}");
    assert!(sent["artifactId"].is_null(), "{mode}: {sent}");
    assert_eq!(orchard.task(&task)["artifacts"], json!([]), "{mode}");
}

#[test]
fn what_a_kind_only_claims_is_no_pull_request() {
    says_it_did("kind-claims");
    says_it_did("kind-other");
}

#[test]
fn a_branch_of_somebody_else_stays_and_the_kind_hears_nothing() {
    let desk = Desk::new();
    let orchard = Orchard::start(&desk.place);
    agree(&orchard);
    let (_, task) = finished_task(&orchard, &desk.place);
    let path = pull_request(&task);
    let would = orchard.get(&path);
    let branch = text(&would["sends"]["branch"]);
    git(&desk.there, &["branch", branch, "main"]);
    let theirs = desk.head(branch);
    // It came after Orchard had looked, or Orchard would name another one.
    let _ = orchard.try_tap(&path, &with_id(&draft(&would)));
    until("the tap is over", || {
        orchard.task(&task)["pullRequest"]["state"] != "sending"
    });
    assert_eq!(desk.head(branch), theirs);
    assert_eq!(desk.asked("create"), [Value::Null; 0]);
    assert_eq!(orchard.task(&task)["artifacts"], json!([]));
}

#[test]
fn a_kind_that_refuses_leaves_the_choice_of_another_way() {
    let desk = Desk::new();
    desk.set("kind-refuses", true);
    let orchard = Orchard::start(&desk.place);
    agree(&orchard);
    let (project, task) = finished_task(&orchard, &desk.place);
    let path = pull_request(&task);
    orchard.tap(&path, &draft(&orchard.get(&path)));
    let half = ended(&orchard, &task, 1);
    let why = text(&half["problem"]);
    assert!(why.contains("This sign-in may open nothing here."), "{why}");
    assert!(
        why.contains("choose that in the project's settings"),
        "{why}"
    );
    assert_eq!(desk.by_gh(), 0, "nobody chose that yet");

    let at = format!("/api/projects/{project}/upstream");
    let mut nobody = at_github();
    nobody["opens"] = "cafe/nobody".into();
    let nobody = json!({ "upstream": nobody, "was": at_github() });
    let (code, why) = orchard.refused(&at, &nobody);
    assert!((400..500).contains(&code), "{why}");
    let gh = opens(&orchard, &project, &at_github(), "gh");
    assert_eq!(orchard.get("/api/projects")[0]["upstream"]["opens"], "gh");
    let old = json!({ "upstream": gh, "was": at_github() });
    assert_eq!(orchard.refused(&at, &old).0, 409);

    let would = orchard.get(&path);
    assert_eq!(would["sends"]["becomes"]["opens"], false, "{would}");
    orchard.tap(&path, &draft(&would));
    until("it is linked", || {
        !orchard.task(&task)["pullRequest"]["artifactId"].is_null()
    });
    let sent = orchard.task(&task)["pullRequest"].clone();
    assert_eq!((desk.by_gh(), desk.asked("create").len()), (1, 1));
    // The owner read that it becomes one of this kind.
    assert_eq!(link(&orchard, &sent)["confirmed"], true);
}
