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

/// The files in the folder of [`GH`] whose names begin with `kind-` change how it answers: `more` is a
/// commit of somebody else on top of ours, `late` is there only once somebody moves it to `all`, `job`
/// is a check that passed, and `squashes` has the repository where a merge makes a commit of its own. It
/// writes down every question.
const PROGRAM: &str = r#"
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
const here = (name) => new URL(name, HERE);
const is = (mode) => existsSync(here(`kind-${mode}`));
const say = (line) => process.stdout.write(JSON.stringify(line) + "\n");
const asked = JSON.parse(readFileSync(0, "utf8"));
appendFileSync(here("kind-asked"), JSON.stringify(asked) + "\n");
if (asked.question === "create") writeFileSync(here("kind-login"), process.env.GH_CONFIG_DIR ?? "");
const place = is("no-place") ? undefined : is("moves") ? "github.com/tide/clock" : "github.com/tide/timer";
const all = () => JSON.parse(readFileSync(here("all"), "utf8"));
const link = ({ number }) => `https://github.com/tide/timer/pull/${number}`;
const squash = (one) => {
  const git = (...what) => execFileSync("git", ["--git-dir", readFileSync(here("kind-squashes"), "utf8"), ...what], { encoding: "utf8" }).trim();
  const made = git("-c", "user.name=Kim", "-c", "user.email=kim@example.com", "commit-tree", `${one.head.sha}^{tree}`, "-p", "main", "-m", one.title);
  if (!is("lags")) git("update-ref", "refs/heads/main", made);
  writeFileSync(here("all"), JSON.stringify([{ ...one, state: "closed", merged_at: "2026-01-01T00:00:00Z", merge_commit_sha: made }]));
};
const look = ({ id, follow = [] }) => {
  const one = all().find(({ number }) => id === `node-${number}`);
  if (!one) return { id, gone: "It is not there." };
  const parts = is("job") ? follow.map(({ name, version }) => ({ name, version, run: "1", state: "passed" })) : [];
  return { id, reading: { parts, title: one.title, place, link: link(one), version: one.head.sha, fields: { state: one.state, draft: one.draft }, entries: [], data: {} } };
};
switch (asked.question) {
  case "find": {
    const one = all().find((each) => link(each) === asked.text);
    const found = is("finds-another") ? { number: 8, title: "Of somebody else" } : one;
    say(one && !is("finds-nothing") ? { found: { id: `node-${is("wrong-id") ? 8 : found.number}`, title: found.title, link: link(found), place } } : { failed: "GitHub does not answer." });
    break;
  }
  case "look":
    for (const one of asked.artifacts) say(look(one));
    break;
  case "act":
    appendFileSync(here(`${asked.action}s`), asked.artifact.id + "\n");
    if (asked.action === "merge" && is("squashes")) squash(all()[0]);
    say({ did: { says: asked.action === "merge" ? "It is merged." : "It is there." } });
    break;
  case "create": {
    const { commit: { id, base }, input: { title, text, draft }, place: at } = asked;
    if (is("refuses")) { say({ refused: "This sign-in may open nothing here." }); break; }
    const repo = { full_name: "tide/timer" };
    const one = { number: 7, title, body: text, user: { login: is("theirs") ? "sam" : "kim" }, draft: draft && !is("no-draft"), state: "open", merged_at: null, head: { sha: is("other") || is("more") ? "1".repeat(40) : id, repo }, base: { ref: base, repo } };
    if (is("more")) writeFileSync(here("commits"), JSON.stringify([{ sha: id }, { sha: one.head.sha }]));
    if (!is("claims")) { writeFileSync(here(is("late") ? "late" : "all"), JSON.stringify([one])); appendFileSync(here("opened"), "7\n"); }
    if (is("dies")) process.kill(process.pid, "SIGKILL");
    say({ did: { says: "It is open.", made: { id: "node-7", title, link: link(one), place: at } } });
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
            "place": {"title": "Repository", "example": "github.com/cafe/shop"},
            "settings": [{"name": "team", "title": "Team", "type": "text", "value": "nobody"}],
            "events": [{"name": "changed", "says": "It has other commits", "suggests": "batch",
                "when": {"field": "version", "changes": true}}],
            "creates": {"from": "commit", "title": "Open", "says": "Opens it.",
                "input": [{"name": "title", "title": "Title", "type": "text"},
                    {"name": "text", "title": "Text", "type": "long_text"},
                    {"name": "draft", "title": "As a draft", "type": "yes_no"}],
                "changes": "It is open.", "seenByOthers": true, "canBeUndone": false},
            "actions": [{"name": "merge", "title": "Merge", "says": "Merges it.", "input": [],
                "changes": "It is merged.", "protects": "Its commit is the one you saw.",
                "seenByOthers": true, "canBeUndone": false},
                {"name": "comment", "title": "Comment", "says": "Writes a comment.",
                "input": [{"name": "text", "title": "Text", "type": "long_text"}],
                "changes": "It has your comment.", "protects": "Nothing.", "canAsk": true,
                "seenByOthers": true, "canBeUndone": false}],
            "parts": {"title": "Check", "outcomes": {"timed_out": "ran out of time"}},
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

    fn comments(&self) -> usize {
        self.read("comments").lines().count()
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

fn kind(orchard: &Orchard, kind: &str) -> Value {
    let all = orchard.get("/api/kinds");
    let mut all = all["attached"].as_array().unwrap().iter();
    let one = all.find(|one| one["id"] == kind);
    one.expect("it is there").clone()
}

fn shown(orchard: &Orchard, of: &str) -> Value {
    kind(orchard, of)["shown"].clone()
}

/// What the owner wants to be different, everywhere and at places.
fn differs(orchard: &Orchard, defaults: Value, places: Value) {
    let text =
        json!({"format": 1, "kind": KIND, "defaults": {"actions": defaults}, "places": places});
    let now = kind(orchard, KIND);
    let after = now.pointer("/override/number").cloned();
    let new = json!({
        "text": text.to_string(), "after": after.unwrap_or(json!(0)), "files": now["shown"],
    });
    let path = format!("/api/kinds/{}/override", KIND.replace('/', "%2F"));
    orchard.tap(&path, &new);
}

fn agree(orchard: &Orchard) {
    agree_to(orchard, KIND);
}

fn agree_to(orchard: &Orchard, kind: &str) {
    let now = self::kind(orchard, kind);
    let mut shown = json!({ "shown": now["shown"] });
    if let Some(number) = now.pointer("/override/number") {
        shown["override"] = number.clone();
    }
    let kind = kind.replace('/', "%2F");
    orchard.tap(&format!("/api/kinds/{kind}/agree"), &shown);
}

/// The owner lets the project merge by itself.
fn merges_by_itself(orchard: &Orchard, project: &str) {
    let kind = kind(orchard, KIND);
    let mut all = kind["actions"].as_array().unwrap().iter();
    let merge = all.find(|one| one["name"] == "merge").unwrap();
    let rule = json!({"kindId": KIND, "action": "merge", "who": "by_itself", "input": [],
        "conditions": [{"field": "state", "is": "open"}], "shown": merge["shown"], "number": 0});
    orchard.tap(&format!("/api/projects/{project}/rules"), &rule);
}

/// The titles of what can happen by itself, as the page names them.
fn named(by_itself: &Value) -> Vec<&str> {
    let all = by_itself.as_array().unwrap().iter();
    all.map(|one| text(&one["title"])).collect()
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
    let merge = json!({"action": "merge", "title": "Merge", "shown": shown(&orchard, KIND)});
    let mut becomes = json!({
        "kindId": KIND, "title": "Pull request", "opens": true, "byItself": [merge],
        "shown": shown(&orchard, KIND),
    });
    assert_eq!(would["sends"]["becomes"], becomes);
    assert_eq!(would["create"]["title"], "Open", "{would}");
    assert_eq!(
        orchard.get(&format!("/api/tasks/{task}"))["artifacts"],
        json!([])
    );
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
        "format": 1, "question": "create", "place": "github.com/tide/timer", "operation": null,
        "commit": {"id": sent["commit"], "branch": sent["branch"], "base": "main"},
        "input": {"title": "Ring at eight", "text": "Mine", "draft": true},
        "settings": {"team": "nobody"},
    });
    assert_eq!(asked, question, "and it hears nothing else");
    assert_eq!(desk.by_gh(), 0);
    // The owner's yes named this kind, so what they chose for it counts at once.
    let linked = link(&orchard, &sent);
    assert_eq!(
        (&linked["confirmed"], &linked["by"]),
        (&json!(true), &json!("owner"))
    );
    until("the rule acts", || desk.merges() == 1);

    // A later commit goes onto it. That opens nothing, and it is no draft of its own. The rule counts
    // for it all the same.
    better(&orchard, &task, "Quieter.");
    let would = orchard.get(&path);
    assert_eq!(would["sends"]["onto"], 7);
    becomes["opens"] = false.into();
    becomes.as_object_mut().unwrap().remove("shown");
    assert_eq!(would["sends"]["becomes"], becomes);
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

/// Data that an older program wrote. What was sent there is open as #7. Gives the task and its project.
fn from_before(desk: &Desk, dump: &str) -> (&'static str, String) {
    let private = desk.place.data().join("private");
    fs::create_dir(&private).unwrap();
    fs::set_permissions(&private, fs::Permissions::from_mode(0o700)).unwrap();
    let folder = desk.place.path("").display().to_string();
    let dump = dump.replace("{place}", folder.trim_end_matches('/'));
    desk.place.new_database(&dump);
    let one = |question: &str| desk.place.rows(question).remove(0);
    let repo = json!({"full_name": "tide/timer"});
    let there = json!([{"number": 7, "title": "Ring at eight", "body": "Mine", "draft": false,
        "state": "open", "merged_at": null, "base": {"ref": "main", "repo": repo},
        "head": {"sha": one("SELECT commit_id FROM sendings"), "repo": repo}}]);
    fs::write(desk.github.join("all"), there.to_string()).unwrap();
    ("t2", one("SELECT id FROM projects"))
}

#[test]
fn what_gh_opened_becomes_one_too_but_no_older_rule_acts_on_it() {
    for dump in [include_str!("from-41.sql"), include_str!("from-42.sql")] {
        let desk = Desk::new();
        let (task, project) = from_before(&desk, dump);
        // The owner allows the kind and a rule, and only then Orchard looks for what nobody follows.
        let orchard = Orchard::start(&desk.place);
        agree(&orchard);
        merges_by_itself(&orchard, &project);
        orchard.stop();
        let orchard = Orchard::start(&desk.place);
        until("it is linked", || {
            !orchard.task(task)["pullRequest"]["artifactId"].is_null()
        });
        let now = orchard.task(task);
        let sent = &now["pullRequest"];
        assert_eq!(
            (&sent["state"], &sent["notLinked"], &sent["problem"]),
            (&json!("opened"), &json!(false), &Value::Null)
        );
        // The other one is what the owner followed before.
        assert_eq!(now["artifacts"].as_array().unwrap().len(), 2, "{now}");
        assert_eq!((desk.asked("create").len(), desk.by_gh()), (0, 0));
        let linked = link(&orchard, sent);
        assert_eq!(linked["confirmed"], false, "{linked}");
        let look = format!("/api/artifacts/{}/look", text(&sent["artifactId"]));
        orchard.tap(&look, &json!({}));
        assert_eq!(desk.merges(), 0, "nobody said yes to that");
        let yes = json!({ "number": linked["number"], "role": linked["role"], "wants": [],
            "byItself": linked["byItself"] });
        orchard.tap(&format!("/api/links/{}", text(&linked["id"])), &yes);
        orchard.tap(&look, &json!({}));
        until("the rule acts", || desk.merges() == 1);
    }
}

/// How the newest action at what was sent went, after another look there.
fn request(orchard: &Orchard, sent: &Value) -> Value {
    let look = format!("/api/artifacts/{}/look", text(&sent["artifactId"]));
    orchard.tap(&look, &json!({}))["actions"][0].clone()
}

#[test]
fn data_from_right_before_keeps_the_link_what_was_asked_for_and_what_is_different() {
    let desk = Desk::new();
    let (task, _) = from_before(&desk, include_str!("from-43.sql"));
    let orchard = Orchard::start(&desk.place);
    agree(&orchard);
    // It looks for what nobody follows yet as soon as it starts.
    orchard.stop();
    let orchard = Orchard::start(&desk.place);
    until("it is known as the same", || {
        !orchard.task(task)["pullRequest"]["artifactId"].is_null()
    });
    let now = orchard.task(task);
    let (sent, artifacts) = (&now["pullRequest"], now["artifacts"].as_array().unwrap());
    assert_eq!(sent["state"], "opened", "{sent}");
    assert_eq!(artifacts.len(), 1, "{artifacts:?}");
    assert_eq!(artifacts[0]["artifact"]["id"], sent["artifactId"]);
    let linked = link(&orchard, sent);
    assert_eq!(
        (&linked["by"], &linked["confirmed"]),
        (&json!("owner"), &json!(true))
    );
    let merge = |orchard: &Orchard| {
        let kind = kind(orchard, KIND);
        let mut all = kind["actions"].as_array().unwrap().iter();
        all.find(|one| one["name"] == "merge").unwrap()["title"].clone()
    };
    assert_eq!(merge(&orchard), "Merge with the bot");

    let asked = request(&orchard, sent);
    assert_eq!(asked["request"]["state"], "no_answer", "{asked}");
    // An answer that comes later still counts.
    desk.set("kind-job", true);
    let asked = request(&orchard, sent);
    assert_eq!(asked["request"]["state"], "happened", "{asked}");
    assert_eq!((desk.comments(), desk.by_gh()), (0, 0));
    assert_eq!(desk.asked("create"), [Value::Null; 0]);
}

/// The bot is asked at once, and until its job ends nothing goes on top of what it may merge.
#[test]
fn what_was_just_opened_is_read_and_a_rule_asks_a_bot_to_merge_it() {
    let desk = Desk::new();
    // Nothing comes just because it is time to look around again.
    let seldom = ("ORCHARD_LIMITS", "look around=600000");
    let orchard = Orchard::start_as(&desk.place, Some(seldom));
    agree(&orchard);
    let by_bot = json!({"merge": {"title": "Merge with the bot", "does": "comment",
        "with": {"text": "/merge"}, "later": {"part": "bot/merge"},
        "who": {"may": "by_itself", "conditions": [{"field": "state", "is": "open"}]}}});
    differs(&orchard, json!({}), json!({ HERE: { "actions": by_bot } }));
    let (_, task) = finished_task(&orchard, &desk.place);
    let path = pull_request(&task);
    let would = orchard.get(&path);
    let becomes = &would["sends"]["becomes"];
    assert_eq!(named(&becomes["byItself"]), ["Merge with the bot"]);
    orchard.tap(&path, &draft(&would));
    let sent = desk.is_there_once(&orchard, &task);
    until("the bot is asked", || desk.comments() == 1);
    let asked = request(&orchard, &sent);
    assert_eq!(asked["title"], "Merge with the bot", "{asked}");
    assert_eq!(asked["request"]["state"], "asked", "{asked}");

    better(&orchard, &task, "Quieter.");
    let later = send_all(&orchard.get(&path));
    let (code, why) = orchard.refused(&path, &later);
    assert_eq!(code, 422, "{why}");
    assert!(why.contains("Something was asked for"), "{why}");
    desk.set("kind-job", true);
    let asked = request(&orchard, &sent);
    assert_eq!(asked["request"]["state"], "happened", "{asked}");
    orchard.tap(&path, &later);
    assert_eq!(ended(&orchard, &task, 1)["onto"], true);
    assert_eq!((desk.asked("create").len(), desk.merges()), (1, 0));
}

/// Bells waits until Alarms is merged, and the owner merges it with its artifact. Nothing comes just because
/// it is time to look around again.
fn merges_what_another_task_waits_for(base_lags: bool) {
    let desk = Desk::new();
    let seldom = ("ORCHARD_LIMITS", "look around=600000");
    let orchard = Orchard::start_as(&desk.place, Some(seldom));
    agree(&orchard);
    let (project, task) = finished_task(&orchard, &desk.place);
    let next = orchard.add_task(&project, "Bells");
    let wait = json!({ "on": task, "step": "phase", "phase": "Implement", "until": "merged" });
    let plan = json!({ "version": orchard.task(&next)["plan"]["version"], "waits": [wait] });
    orchard.tap(&format!("/api/tasks/{next}/waits"), &plan);
    let says = || {
        let task = orchard.task(&next);
        let says = task["plan"]["says"].as_str().unwrap_or_default();
        says.to_owned()
    };
    let waits = "Implement waits until “Alarms” is merged.";
    // Nobody was asked for a merge yet, so only the owner could say it.
    assert_eq!(
        says(),
        format!("{waits} Orchard cannot see whether “Alarms” is merged. Say so once it is true.")
    );
    let path = pull_request(&task);
    orchard.tap(&path, &send_all(&orchard.get(&path)));
    let sent = desk.is_there_once(&orchard, &task);
    assert_eq!(
        says(),
        format!("{waits} Orchard asks GitHub once a minute whether “Alarms” is merged.")
    );
    let artifact = format!("/api/artifacts/{}", text(&sent["artifactId"]));
    until("it was read", || orchard.get(&artifact)["reading"] != 0);

    let there = desk.there.canonicalize().unwrap();
    fs::write(desk.github.join("kind-squashes"), there.to_str().unwrap()).unwrap();
    if base_lags {
        desk.set("kind-lags", true);
    }
    let there = orchard.get(&artifact);
    let mut can = there["can"].as_array().unwrap().iter();
    let merge = can.find(|one| one["name"] == "merge").unwrap();
    let yes = json!({ "action": "merge", "input": [], "version": there["version"],
        "reading": there["reading"], "shown": merge["shown"] });
    let done = orchard.tap(&format!("{artifact}/act"), &yes);
    assert_eq!(done["state"], "did", "{done}");
    if base_lags {
        let known = "GitHub says that “Alarms” is merged. Orchard looks for that in the base branch \
                     once a minute.";
        until("what GitHub says is known", || {
            says() == format!("{waits} {known}")
        });
        assert_eq!(
            phase(&orchard.task(&next), "Implement")["status"],
            "blocked"
        );
    } else {
        until("the merge is known", || says().is_empty());
        assert_eq!(phase(&orchard.task(&next), "Implement")["status"], "ready");
    }
}

#[test]
fn what_waits_for_a_merge_is_free_right_after_it() {
    merges_what_another_task_waits_for(false);
}

#[test]
fn a_merge_that_only_github_shows_yet_is_said_and_starts_nothing() {
    merges_what_another_task_waits_for(true);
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
            let shown = json!({ "shown": sent["shown"], "byItself": sent["becomes"]["byItself"] });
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

/// The kind may open for this task. Gives the project, the task and its path.
fn ready(desk: &Desk, orchard: &Orchard) -> (String, String, String) {
    agree(orchard);
    let (project, task) = finished_task(orchard, &desk.place);
    let path = pull_request(&task);
    (project, task, path)
}

#[test]
fn only_the_one_that_orchard_looked_at_is_linked() {
    let desk = Desk::new();
    desk.set("kind-finds-another", true);
    let orchard = Orchard::start(&desk.place);
    let (_, task, path) = ready(&desk, &orchard);
    orchard.tap(&path, &draft(&orchard.get(&path)));
    assert_eq!(ended(&orchard, &task, 1)["number"], 7);
    until("it was looked for", || !desk.asked("find").is_empty());
    // This waits for what goes on in it.
    orchard.stop();
    let orchard = Orchard::start(&desk.place);
    until("it was looked for again", || desk.asked("find").len() == 2);
    orchard.stop();
    desk.set("kind-finds-another", false);
    let orchard = Orchard::start(&desk.place);
    let sent = desk.is_there_once(&orchard, &task);
    assert_eq!(link(&orchard, &sent)["confirmed"], true);
    let one = orchard.get(&format!("/api/artifacts/{}", text(&sent["artifactId"])));
    assert_eq!(one["link"], sent["address"]);
}

/// It is opened, but as something else than the owner agreed to. `late` if Orchard sees that only when
/// it looks for a lost answer.
fn opens_something_else(mode: &str, late: bool, says: &str) {
    let desk = Desk::new();
    desk.set(mode, true);
    if late {
        desk.set("kind-late", true);
        desk.set("kind-dies", true);
    }
    let orchard = Orchard::start(&desk.place);
    let (project, task, path) = ready(&desk, &orchard);
    merges_by_itself(&orchard, &project);
    orchard.tap(&path, &draft(&orchard.get(&path)));
    if late {
        assert_eq!(ended(&orchard, &task, 1)["state"], "half", "{mode}");
        fs::rename(desk.github.join("late"), desk.github.join("all")).unwrap();
        // The page asks what would be sent anew, and that looks first.
        let _ = orchard.try_get(&path);
    }
    until("it is linked", || {
        !orchard.task(&task)["pullRequest"]["artifactId"].is_null()
    });
    let sent = orchard.task(&task)["pullRequest"].clone();
    assert_eq!(sent["state"], "opened", "{mode}");
    let why = text(&sent["problem"]);
    assert!(why.contains(says), "{mode}: {why}");
    assert_eq!(link(&orchard, &sent)["confirmed"], false, "{mode}");
    let look = format!("/api/artifacts/{}/look", text(&sent["artifactId"]));
    orchard.tap(&look, &json!({}));
    assert_eq!(desk.merges(), 0, "{mode}: nobody said yes to that");
    if mode == "kind-no-draft" && !late {
        follows_its_branch(&desk.there, &desk.github);
        better(&orchard, &task, "Quieter.");
        let would = orchard.get(&path);
        assert_eq!(would["sends"]["onto"], 7);
        assert!(would["sends"]["becomes"].is_null(), "{would}");
    }
}

/// Before the kind found it, somebody adds a commit to it, or takes theirs out again.
fn changes_before_the_link(theirs_first: bool) {
    let desk = Desk::new();
    desk.set("kind-finds-nothing", true);
    if theirs_first {
        desk.set("kind-more", true);
    }
    let orchard = Orchard::start(&desk.place);
    let (_, task, path) = ready(&desk, &orchard);
    orchard.tap(&path, &draft(&orchard.get(&path)));
    let sent = ended(&orchard, &task, 1);
    assert_eq!(sent["changed"], theirs_first, "{sent}");
    orchard.stop();
    let (ours, theirs) = (text(&sent["commit"]).to_owned(), "1".repeat(40));
    let (was, now) = match theirs_first {
        true => (&theirs, &ours),
        false => (&ours, &theirs),
    };
    let all = desk.read("all").replace(was, now);
    fs::write(desk.github.join("all"), all).unwrap();
    let orchard = Orchard::start(&desk.place);
    until("Orchard sees it", || {
        orchard.task(&task)["pullRequest"]["changed"] != theirs_first
    });
    orchard.stop();
    desk.set("kind-finds-nothing", false);
    let orchard = Orchard::start(&desk.place);
    let sent = desk.is_there_once(&orchard, &task);
    assert_eq!(link(&orchard, &sent)["confirmed"], false, "{theirs_first}");
}

#[test]
fn what_changes_before_the_link_waits_for_the_owner_too() {
    changes_before_the_link(false);
    changes_before_the_link(true);
}

#[test]
fn what_goes_onto_one_that_was_opened_again_opens_nothing() {
    let desk = Desk::new();
    follows_its_branch(&desk.there, &desk.github);
    let orchard = Orchard::start(&desk.place);
    let (project, task, path) = ready(&desk, &orchard);
    merges_by_itself(&orchard, &project);
    orchard.tap(&path, &draft(&orchard.get(&path)));
    let first = desk.is_there_once(&orchard, &task);
    let state = |is: &str| {
        let was = if is == "open" { "closed" } else { "open" };
        let (was, is) = [was, is].map(|one| format!("\"state\":\"{one}\"")).into();
        let all = desk.read("all").replace(&was, &is);
        fs::write(desk.github.join("all"), all).unwrap();
    };
    better(&orchard, &task, "Quieter.");
    state("closed");
    let would = orchard.get(&path);
    assert_eq!(would["sends"]["becomes"]["opens"], true, "{would}");
    desk.set("kind-refuses", true);
    orchard.tap(&path, &draft(&would));
    assert_eq!(ended(&orchard, &task, 1)["state"], "half");
    state("open");
    let would = orchard.get(&path);
    assert_eq!(would["sends"]["onto"], 7, "{would}");
    let merge = json!({"action": "merge", "title": "Merge", "shown": shown(&orchard, KIND)});
    let becomes = json!({
        "kindId": KIND, "title": "Pull request", "opens": false, "byItself": [merge],
    });
    assert_eq!(would["sends"]["becomes"], becomes);
    orchard.tap(&path, &send_all(&would));
    until("the later one is there", || {
        let sent = &orchard.task(&task)["pullRequest"];
        sent["onto"] == true && sent["state"] == "opened"
    });
    assert_eq!(
        orchard.task(&task)["pullRequest"]["artifactId"],
        first["artifactId"]
    );
    assert_eq!(desk.asked("create").len(), 2);
}

#[test]
fn what_is_not_exactly_what_the_owner_sent_waits_for_their_yes() {
    opens_something_else("kind-more", false, "Somebody changed");
    opens_something_else(
        "kind-no-draft",
        false,
        "It was no draft when Orchard first saw it",
    );
}

#[test]
fn the_same_counts_for_one_that_is_found_after_a_lost_answer() {
    opens_something_else("kind-more", true, "Somebody changed");
    opens_something_else(
        "kind-no-draft",
        true,
        "It was no draft when Orchard first saw it",
    );
    opens_something_else("kind-theirs", true, "Somebody else may have opened it");
}

/// Its number came back from the opening, or it has the owner's account and words.
#[test]
fn what_certainly_is_the_owners_is_confirmed_at_once() {
    for (mode, opener) in [("kind-theirs", KIND), ("lost", "gh")] {
        let desk = Desk::new();
        desk.set(mode, true);
        let orchard = Orchard::start(&desk.place);
        let (project, task, path) = ready(&desk, &orchard);
        opens(&orchard, &project, &at_github(), opener);
        orchard.tap(&path, &draft(&orchard.get(&path)));
        let sent = desk.is_there_once(&orchard, &task);
        assert_eq!(link(&orchard, &sent)["confirmed"], true, "{mode}: {sent}");
        assert!(sent["problem"].is_null(), "{mode}: {sent}");
    }
}

#[test]
fn after_a_lost_answer_the_kind_is_not_asked_again_for_ten_minutes() {
    let desk = Desk::new();
    desk.set("kind-late", true);
    desk.set("kind-dies", true);
    let orchard = Orchard::start(&desk.place);
    let (project, task, path) = ready(&desk, &orchard);
    merges_by_itself(&orchard, &project);
    orchard.tap(&path, &draft(&orchard.get(&path)));
    let half = ended(&orchard, &task, 1);
    assert_eq!(half["state"], "half", "{half}");
    assert_eq!(named(&half["becomes"]["byItself"]), ["Merge"], "{half}");
    let finish = format!("{path}/finish");
    let shown = json!({ "shown": half["shown"], "byItself": half["becomes"]["byItself"] });
    let (code, why) = orchard.refused(&finish, &shown);
    assert_eq!(code, 422, "{why}");
    assert!(why.contains("finish it in 10 minutes"), "{why}");
    assert_eq!(desk.asked("create").len(), 1);

    fs::rename(desk.github.join("late"), desk.github.join("all")).unwrap();
    let (_, why) = orchard.refused(&finish, &shown);
    assert!(why.contains("It is there: pull request #7"), "{why}");
    let sent = desk.is_there_once(&orchard, &task);
    assert!(sent["becomes"].is_null(), "{sent}");
    assert_eq!(link(&orchard, &sent)["confirmed"], true);
    assert_eq!(desk.asked("create").len(), 1);
}

#[test]
fn another_kind_does_not_take_the_place_of_the_one_that_the_owner_named() {
    const FIRST: &str = "acme/pull";
    let desk = Desk::new();
    desk.set("kind-finds-nothing", true);
    let kinds = desk.place.data().join("kinds");
    let orchard = Orchard::start(&desk.place);
    let (_, task, path) = ready(&desk, &orchard);
    orchard.tap(&path, &draft(&orchard.get(&path)));
    ended(&orchard, &task, 1);
    until("it was looked for", || !desk.asked("find").is_empty());
    fs::create_dir(kinds.join("acme")).unwrap();
    for file in ["kind.json", "main.mjs"] {
        let says = fs::read_to_string(kinds.join("pull").join(file)).unwrap();
        fs::write(kinds.join("acme").join(file), says.replace(KIND, FIRST)).unwrap();
    }
    agree_to(&orchard, FIRST);
    orchard.stop();
    desk.set("kind-finds-nothing", false);
    // Its files are other ones than those that the owner agreed to.
    let program = kinds.join("pull/main.mjs");
    let was = fs::read_to_string(&program).unwrap();
    fs::write(&program, format!("{was}\n// Newer")).unwrap();
    let found = desk.asked("find").len();
    let orchard = Orchard::start(&desk.place);
    std::thread::sleep(std::time::Duration::from_secs(1));
    assert_eq!(desk.asked("find").len(), found);
    assert_eq!(orchard.task(&task)["pullRequest"]["notLinked"], true);
    orchard.stop();
    fs::write(&program, was).unwrap();
    let orchard = Orchard::start(&desk.place);
    let sent = desk.is_there_once(&orchard, &task);
    let one = orchard.get(&format!("/api/artifacts/{}", text(&sent["artifactId"])));
    assert_eq!(one["kindId"], KIND);
    assert_eq!(link(&orchard, &sent)["confirmed"], true);
}

/// Another window changes who opens it, after Orchard looked and before the tap is written down.
#[test]
fn whoever_opens_it_is_still_the_one_that_the_owner_chose_in_the_step_of_the_tap() {
    let desk = Desk::new();
    let (orchard, hold) = Orchard::start_and_hold_at(&desk.place, "send ready");
    let (project, task, path) = ready(&desk, &orchard);
    let meanwhile = |path: &str, tap: &Value, change: &dyn Fn()| {
        hold.on();
        std::thread::scope(|scope| {
            let tapped = scope.spawn(|| orchard.refused(path, tap));
            hold.until_there();
            change();
            hold.go_on();
            tapped.join().unwrap()
        })
    };
    let tap = with_id(&draft(&orchard.get(&path)));
    let (code, why) = meanwhile(&path, &tap, &|| {
        opens(&orchard, &project, &at_github(), "gh");
    });
    assert_eq!(code, 409, "{why}");
    assert!(orchard.task(&task)["pullRequest"].is_null());
    assert_eq!((desk.by_gh(), desk.asked("create").len()), (0, 0));

    // The same for Finish.
    let mut gh = at_github();
    gh["opens"] = "gh".into();
    let kind = opens(&orchard, &project, &gh, KIND);
    desk.set("kind-refuses", true);
    orchard.tap(&path, &draft(&orchard.get(&path)));
    let half = ended(&orchard, &task, 1);
    let shown = with_id(&json!({ "shown": half["shown"] }));
    let finish = format!("{path}/finish");
    let (code, why) = meanwhile(&finish, &shown, &|| {
        opens(&orchard, &project, &kind, "gh");
    });
    assert_eq!(code, 409, "{why}");
    let (_, why) = orchard.refused(&finish, &json!({ "shown": half["shown"] }));
    assert!(why.contains("You chose somebody else"), "{why}");
    assert_eq!((desk.by_gh(), desk.asked("create").len()), (0, 1));
}

/// `as_agreed` if the first one was exactly what the owner sent.
fn a_later_one_before_the_link(as_agreed: bool) {
    let desk = Desk::new();
    follows_its_branch(&desk.there, &desk.github);
    desk.set("kind-finds-nothing", true);
    if !as_agreed {
        desk.set("kind-no-draft", true);
    }
    let orchard = Orchard::start(&desk.place);
    let (project, task, path) = ready(&desk, &orchard);
    merges_by_itself(&orchard, &project);
    orchard.tap(&path, &draft(&orchard.get(&path)));
    ended(&orchard, &task, 1);
    better(&orchard, &task, "Quieter.");
    let would = orchard.get(&path);
    let by_itself = &would["sends"]["becomes"]["byItself"];
    match as_agreed {
        true => assert_eq!(named(by_itself), ["Merge"]),
        false => assert!(by_itself.is_null(), "{would}"),
    }
    orchard.tap(&path, &send_all(&would));
    until("the later one is there", || {
        let sent = &orchard.task(&task)["pullRequest"];
        sent["onto"] == true && sent["state"] == "opened"
    });
    orchard.stop();
    desk.set("kind-finds-nothing", false);
    let orchard = Orchard::start(&desk.place);
    let sent = desk.is_there_once(&orchard, &task);
    assert_eq!(link(&orchard, &sent)["confirmed"], as_agreed);
}

#[test]
fn a_later_commit_keeps_the_yes_that_opened_it() {
    a_later_one_before_the_link(true);
    a_later_one_before_the_link(false);
}

#[test]
fn an_exception_for_the_task_and_a_link_that_ended_say_that_nothing_happens_by_itself() {
    let desk = Desk::new();
    follows_its_branch(&desk.there, &desk.github);
    let orchard = Orchard::start(&desk.place);
    let (project, task, path) = ready(&desk, &orchard);
    merges_by_itself(&orchard, &project);
    let rule = json!({"kindId": KIND, "action": "merge", "who": "owner", "input": [],
        "conditions": [], "shown": shown(&orchard, KIND), "number": 0, "taskId": task});
    orchard.tap(&format!("/api/projects/{project}/rules"), &rule);
    let would = orchard.get(&path);
    assert_eq!(would["sends"]["becomes"]["byItself"], json!([]));
    orchard.tap(&path, &draft(&would));
    let sent = desk.is_there_once(&orchard, &task);
    take_off(&orchard, &link(&orchard, &sent));
    better(&orchard, &task, "Quieter.");
    let would = orchard.get(&path);
    assert!(would["sends"]["becomes"].is_null(), "{would}");
}

#[test]
fn two_taps_at_once_open_one() {
    let desk = Desk::new();
    let orchard = Orchard::start(&desk.place);
    let (_, task, path) = ready(&desk, &orchard);
    let tap = draft(&orchard.get(&path));
    let twice = |path: &str, tap: &Value| {
        std::thread::scope(|scope| {
            let both = [(); 2].map(|()| scope.spawn(|| orchard.try_tap(path, tap).unwrap().0));
            let mut both = both.map(|one| one.join().unwrap());
            both.sort_unstable();
            both
        })
    };
    desk.set("kind-refuses", true);
    assert_eq!(twice(&path, &tap), [200, 409]);
    let half = ended(&orchard, &task, 1);
    assert_eq!(desk.asked("create").len(), 1);
    desk.set("kind-refuses", false);
    let shown = json!({ "shown": half["shown"] });
    assert_eq!(twice(&format!("{path}/finish"), &shown), [200, 409]);
    desk.is_there_once(&orchard, &task);
    assert_eq!(desk.asked("create").len(), 2);
    assert_eq!(desk.read("opened"), "7\n");
}

#[test]
fn a_title_with_signs_that_nobody_sees_is_refused() {
    let desk = Desk::new();
    let orchard = Orchard::start(&desk.place);
    let (_, task, path) = ready(&desk, &orchard);
    let mut tap = draft(&orchard.get(&path));
    for sign in ['\u{200b}', '\u{202e}'] {
        tap["title"] = format!("Ring{sign} at eight").into();
        let (code, why) = orchard.refused(&path, &tap);
        assert_eq!(code, 400, "{why}");
        assert!(why.contains("signs that nobody can see"), "{why}");
    }
    assert!(orchard.task(&task)["pullRequest"].is_null());
}

const HERE: &str = "github.com/Tide/Timer";

#[test]
fn what_is_different_at_one_repository_counts_there_and_nowhere_else() {
    let desk = Desk::new();
    let orchard = Orchard::start(&desk.place);
    let (_, task, path) = ready(&desk, &orchard);
    let before = orchard.get(&path);
    assert_eq!(before["sends"]["becomes"]["shown"], shown(&orchard, KIND));
    let there = json!({
        "settings": {"team": "Night shift"},
        "actions": {
            "create": {"title": "Open for the shop", "with": {"draft": true}, "starts": {"text": "Ask @kim. Fixes #12"}},
            "merge": {"who": {"may": "by_itself", "conditions": [{"field": "state", "is": "open"}]}},
        },
    });
    // Nothing of what counts at another one is here, and not even the old question is another one.
    differs(&orchard, json!({}), json!({"github.com/tide/clock": there}));
    let would = orchard.get(&path);
    for part in ["sends", "create", "title", "text", "draft"] {
        assert_eq!(would[part], before[part]);
    }

    differs(&orchard, json!({}), json!({ HERE: there }));
    let (code, why) = orchard.refused(&path, &draft(&would));
    assert_eq!(code, 409, "nobody said yes to this: {why}");
    let would = orchard.get(&path);
    let create = &would["create"];
    assert_eq!(create["title"], "Open for the shop", "{would}");
    assert_eq!(create["shown"], would["sends"]["becomes"]["shown"]);
    assert_ne!(create["shown"], before["create"]["shown"]);
    assert_eq!(
        (&would["draft"], &would["text"]),
        (&json!(true), &json!("Ask @kim. Fixes #12"))
    );
    let does = "On GitHub, “@kim” would call them, “Fixes #12” would close that issue.";
    assert_eq!(
        (&would["textDoes"], &before["textDoes"]),
        (&json!(does), &Value::Null)
    );
    assert_eq!(named(&would["sends"]["becomes"]["byItself"]), ["Merge"]);
    let mut other = draft(&would);
    other["draft"] = false.into();
    let (code, why) = orchard.refused(&path, &other);
    assert!(
        code == 400 && why.contains("“As a draft” is always “yes”"),
        "{why}"
    );
    assert_eq!(desk.asked("create"), [Value::Null; 0]);

    orchard.tap(&path, &draft(&would));
    desk.is_there_once(&orchard, &task);
    let asked = desk.asked("create");
    assert_eq!(asked[0]["settings"], json!({"team": "Night shift"}));
    assert_eq!(asked[0]["input"]["draft"], true);
    until("what the owner allowed there happens", || {
        desk.merges() == 1
    });
}

#[test]
fn where_the_owner_hid_it_nobody_opens_one_in_its_place() {
    let desk = Desk::new();
    desk.set("kind-refuses", true);
    let orchard = Orchard::start(&desk.place);
    let (project, task, path) = ready(&desk, &orchard);
    orchard.tap(&path, &draft(&orchard.get(&path)));
    let half = ended(&orchard, &task, 1);
    let hide = json!({ HERE: {"actions": {"create": {"hide": true}}} });
    differs(&orchard, json!({}), hide);
    let hidden = |(code, why): (u16, String)| {
        assert_eq!(code, 422, "{why}");
        assert!(
            why.contains("You hid “Open” of the kind Pull request for github.com/tide/timer"),
            "{why}"
        );
    };
    let would_not = || {
        let (code, no) = orchard.try_get(&path).unwrap();
        (code, text(&no["message"]).to_owned())
    };
    hidden(would_not());
    hidden(orchard.refused(
        &format!("{path}/finish"),
        &json!({ "shown": half["shown"] }),
    ));
    let mut named = at_github();
    named["opens"] = KIND.into();
    let at = format!("/api/projects/{project}/upstream");
    hidden(orchard.refused(&at, &json!({ "upstream": named, "was": at_github() })));
    assert_eq!((desk.by_gh(), desk.asked("create").len()), (0, 1));

    // One that does not fit any more, or that nobody can read, is no way around it either.
    let was = desk.place.number("SELECT max(number) FROM kind_overrides");
    for (text, says) in [
        (
            r#"{"format":1,"kind":"cafe/pull","defaults":{"actions":{"create":{"does":"merge"}}}}"#,
            "nothing else can stand in for it",
        ),
        ("{}", "cannot be read any more"),
    ] {
        desk.place.sql(&format!(
            "UPDATE kind_overrides SET text='{text}' WHERE number={}",
            was.unwrap()
        ));
        let (code, why) = would_not();
        assert!(code == 422 && why.contains(says), "{why}");
    }

    // The owner can say that somebody else does it.
    opens(&orchard, &project, &at_github(), "gh");
    let would = orchard.get(&path);
    assert_eq!(would["sends"]["becomes"]["opens"], false, "{would}");
    assert!(would["create"].is_null() && would["sends"]["becomes"]["shown"].is_null());
    orchard.tap(&path, &draft(&would));
    until("gh opened it", || desk.by_gh() == 1);
    assert_eq!(desk.asked("create").len(), 1);
}

/// Another window lets more happen by itself, after Orchard looked and right before anything is sent. The
/// yes was not one to that, whether a rule of the project says it or what is different for the owner.
#[test]
fn a_rule_that_begins_during_the_tap_needs_a_yes_of_its_own() {
    let desk = Desk::new();
    let (orchard, hold) = Orchard::start_and_hold_at(&desk.place, "send ready");
    let (project, task, path) = ready(&desk, &orchard);
    let who = json!({"may": "by_itself", "conditions": [{"field": "state", "is": "open"}]});
    let begins = |more: Value| differs(&orchard, json!({}), json!({ HERE: { "actions": more } }));
    let no = "Your rules let something else happen by itself now. Look at it again.";
    let meanwhile = |path: &str, tap: &Value, begins: &dyn Fn()| {
        hold.on();
        std::thread::scope(|scope| {
            let tapped = scope.spawn(|| orchard.refused(path, tap));
            hold.until_there();
            begins();
            hold.go_on();
            let (code, why) = tapped.join().unwrap();
            assert_eq!((code, &*why), (409, no));
        });
    };
    let would = orchard.get(&path);
    assert_eq!(named(&would["sends"]["becomes"]["byItself"]), [""; 0]);
    let rule = || merges_by_itself(&orchard, &project);
    meanwhile(&path, &draft(&would), &rule);
    assert_eq!((desk.asked("create").len(), desk.branches()), (0, 0));

    // It says so now. That one ended is no reason to refuse.
    desk.set("kind-refuses", true);
    let mut would = orchard.get(&path);
    assert_eq!(named(&would["sends"]["becomes"]["byItself"]), ["Merge"]);
    let close = json!({"action": "close", "title": "Close", "shown": "ended"});
    let by_itself = &mut would["sends"]["becomes"]["byItself"];
    by_itself.as_array_mut().unwrap().push(close);
    orchard.tap(&path, &draft(&would));
    let half = ended(&orchard, &task, 1);
    assert_eq!(half["state"], "half", "{half}");
    assert_eq!(named(&half["becomes"]["byItself"]), ["Merge"], "{half}");

    // The same before it goes on.
    let finish = format!("{path}/finish");
    let shown = |of: &Value| json!({"shown": of["shown"], "byItself": of["becomes"]["byItself"]});
    let asked = desk.asked("create").len();
    let (code, why) = orchard.refused(&finish, &json!({ "shown": half["shown"] }));
    assert_eq!((code, &*why), (409, no));
    let thank = json!({"thank": {"title": "Say thanks", "does": "comment",
        "with": {"text": "Thanks"}, "who": who}});
    meanwhile(&finish, &shown(&half), &|| begins(thank.clone()));
    assert_eq!(desk.asked("create").len(), asked);
    let half = orchard.task(&task)["pullRequest"].clone();
    let both = ["Merge", "Say thanks"];
    assert_eq!(named(&half["becomes"]["byItself"]), both, "{half}");
    desk.set("kind-refuses", false);
    orchard.tap(&finish, &shown(&half));
    desk.is_there_once(&orchard, &task);
}

/// Another window changes how it is opened, after Orchard looked and before the kind is asked.
#[test]
fn the_yes_is_for_how_it_was_opened_then() {
    let desk = Desk::new();
    let (orchard, hold) = Orchard::start_and_hold_at(&desk.place, "send ready");
    let (_, task, path) = ready(&desk, &orchard);
    let tap = with_id(&draft(&orchard.get(&path)));
    hold.on();
    std::thread::scope(|scope| {
        let tapped = scope.spawn(|| orchard.tap(&path, &tap));
        hold.until_there();
        let create = json!({"with": {"text": "Why?"}, "starts": {"title": "Another"}});
        let team = json!({ HERE: {
            "settings": {"team": "Night shift"}, "actions": {"create": create},
        } });
        differs(&orchard, json!({}), team);
        hold.go_on();
        tapped.join().unwrap();
    });
    let half = ended(&orchard, &task, 1);
    let why = "How the kind Pull request opens it has changed since you sent this. Send it anew.";
    assert!(text(&half["problem"]).contains(why), "{half}");
    let finish = json!({ "shown": half["shown"] });
    let (code, no) = orchard.refused(&format!("{path}/finish"), &finish);
    assert!(code == 409 && no.contains(why), "{no}");
    assert_eq!(
        (desk.by_gh(), desk.asked("create").len(), desk.branches()),
        (0, 0, 0)
    );
    // What the owner wrote before stays, but for what they fixed since.
    let would = orchard.get(&path);
    assert_eq!(
        (&would["title"], &would["text"]),
        (&json!("Ring at eight"), &json!("Why?"))
    );
    orchard.tap(&path, &send_all(&would));
    desk.is_there_once(&orchard, &task);
    let asked = desk.asked("create");
    assert_eq!(
        (asked.len(), &asked[0]["settings"]["team"]),
        (1, &json!("Night shift"))
    );
}

/// The kind never says where it is, so what counts there could be something else. And GitHub calls the
/// repository by another name, so Orchard does not know which exception counts.
#[test]
fn where_nobody_knows_the_place_nothing_happens_by_itself() {
    let desk = Desk::new();
    follows_its_branch(&desk.there, &desk.github);
    desk.set("kind-no-place", true);
    let orchard = Orchard::start(&desk.place);
    let (project, task, path) = ready(&desk, &orchard);
    let merges = json!({"merge": {"who": {"may": "by_itself", "conditions": [{"field": "state", "is": "open"}]}}});
    let clock = json!({"github.com/tide/clock": {"actions": {"merge": {"hide": true}, "create": {"hide": true}}}});
    differs(&orchard, merges, clock);

    desk.set("renamed", true);
    let (code, no) = orchard.try_get(&path).unwrap();
    assert!(
        code == 422 && text(&no["message"]).contains("is called tide/clock"),
        "{no}"
    );
    desk.set("renamed", false);

    let would = orchard.get(&path);
    assert_eq!(named(&would["sends"]["becomes"]["byItself"]), ["Merge"]);
    desk.set("renamed", true);
    assert_eq!(orchard.refused(&path, &draft(&would)).0, 422);
    assert_eq!((desk.asked("create").len(), desk.branches()), (0, 0));
    desk.set("renamed", false);
    orchard.tap(&path, &draft(&would));
    let sent = desk.is_there_once(&orchard, &task);
    let look = format!("/api/artifacts/{}/look", text(&sent["artifactId"]));
    orchard.tap(&look, &json!({}));
    // Also not by a rule that the owner saves for exactly this one now.
    let one = orchard.get(&format!("/api/artifacts/{}", text(&sent["artifactId"])));
    let mut can = one["can"].as_array().unwrap().iter();
    let merge = can.find(|one| one["name"] == "merge").unwrap();
    let rule = json!({"kindId": KIND, "action": "merge", "who": "by_itself", "input": [],
        "artifactId": sent["artifactId"], "conditions": [{"field": "state", "is": "open"}],
        "shown": merge["shown"], "number": 0});
    orchard.tap(&format!("/api/projects/{project}/rules"), &rule);
    orchard.tap(&look, &json!({}));
    assert_eq!(desk.merges(), 0);
    better(&orchard, &task, "Quieter.");
    let would = orchard.get(&path);
    assert_eq!(would["sends"]["onto"], 7);
    assert_eq!(would["sends"]["becomes"]["byItself"], json!([]), "{would}");
}

/// GitHub calls the repository by another name as soon as the pull request is there. The owner's yes
/// named what counts at the old one.
#[test]
fn what_counts_where_it_was_not_sent_to_waits_for_the_owner() {
    let desk = Desk::new();
    let orchard = Orchard::start(&desk.place);
    let (_, task, path) = ready(&desk, &orchard);
    let merges = json!({"merge": {"who": {"may": "by_itself", "conditions": [{"field": "state", "is": "open"}]}}});
    let clock = json!({"github.com/tide/clock": {"actions": merges}});
    differs(&orchard, json!({}), clock);
    let would = orchard.get(&path);
    assert_eq!(named(&would["sends"]["becomes"]["byItself"]), [""; 0]);
    desk.set("kind-moves", true);
    orchard.tap(&path, &draft(&would));
    let sent = desk.is_there_once(&orchard, &task);
    let at = format!("/api/artifacts/{}", text(&sent["artifactId"]));
    until("it was read", || orchard.get(&at)["reading"] != 0);
    let moved = orchard.get(&at);
    assert_eq!(
        (&moved["place"], &moved["placeBefore"]),
        (
            &json!("github.com/tide/clock"),
            &json!("github.com/tide/timer")
        ),
        "{moved}"
    );
    assert_eq!(named(&moved["byItself"]), ["Merge"]);
    orchard.tap(&format!("{at}/look"), &json!({}));
    std::thread::sleep(std::time::Duration::from_millis(1500));
    assert_eq!(desk.merges(), 0);
    let yes = json!({"place": moved["place"], "byItself": moved["byItself"]});
    orchard.tap(&format!("{at}/place"), &yes);
    until("it is merged", || desk.merges() == 1);
}

/// Another task has it already, and Orchard read it at another place than the owner sent it to.
#[test]
fn one_that_orchard_knows_at_another_place_waits_for_the_owners_yes() {
    let desk = Desk::new();
    desk.set("kind-finds-nothing", true);
    desk.set("kind-moves", true);
    let orchard = Orchard::start(&desk.place);
    let (project, task, path) = ready(&desk, &orchard);
    orchard.tap(&path, &draft(&orchard.get(&path)));
    ended(&orchard, &task, 1);
    let another = orchard.add_task(&project, "Another");
    let new = json!({"kindId": KIND, "theirs": "node-7", "taskId": another, "role": "Theirs", "wants": []});
    let there = orchard.tap("/api/artifacts", &new);
    assert_eq!(there["place"], "github.com/tide/clock", "{there}");
    orchard.stop();
    desk.set("kind-finds-nothing", false);
    let orchard = Orchard::start(&desk.place);
    desk.is_there_once(&orchard, &task);
    let there = orchard.get(&format!("/api/artifacts/{}", text(&there["id"])));
    let mut links = there["links"].as_array().unwrap().iter();
    let ours = links.find(|one| one["taskId"] == *task).unwrap();
    assert_eq!(ours["confirmed"], false, "{there}");
}

#[test]
fn a_rule_for_what_the_action_was_before_is_not_named() {
    let desk = Desk::new();
    let orchard = Orchard::start(&desk.place);
    let (project, _, path) = ready(&desk, &orchard);
    merges_by_itself(&orchard, &project);
    let by_itself = || orchard.get(&path)["sends"]["becomes"]["byItself"].clone();
    let called = json!({"actions": {"merge": {"title": "Merge now"}}});
    differs(
        &orchard,
        json!({}),
        json!({"github.com/tide/clock": called}),
    );
    assert_eq!(named(&by_itself()), ["Merge"]);
    differs(&orchard, json!({}), json!({ HERE: called }));
    assert_eq!(by_itself(), json!([]));
}

/// While the commit is on its way, something changes. Then nobody opens anything, and the page says that
/// the branch is there.
fn changes_on_the_way(
    allowed: bool,
    change: &dyn Fn(&Orchard, &str),
    says: &str,
) -> (Desk, Orchard, String) {
    let desk = Desk::new();
    follows_its_branch(&desk.there, &desk.github);
    let orchard = Orchard::start(&desk.place);
    if allowed {
        agree(&orchard);
    }
    let (project, task) = finished_task(&orchard, &desk.place);
    let path = pull_request(&task);
    let would = orchard.get(&path);
    assert_eq!(would["sends"]["becomes"].is_null(), !allowed, "{would}");
    desk.set("lags", true);
    orchard.tap(&path, &draft(&would));
    until("the branch arrived", || {
        desk.github.join("arrived").exists()
    });
    change(&orchard, &project);
    desk.set("lags", false);
    let half = ended(&orchard, &task, 1);
    let why = text(&half["problem"]);
    assert!(why.contains(says), "{says}: {half}");
    assert!(why.contains("The branch was sent to tide/timer"), "{why}");
    assert_eq!((desk.by_gh(), desk.asked("create").len()), (0, 0), "{says}");
    assert_eq!(desk.branches(), 1);
    (desk, orchard, task)
}

fn hides(orchard: &Orchard) {
    let hide = json!({ HERE: {"actions": {"create": {"hide": true}}} });
    differs(orchard, json!({}), hide);
}

#[test]
fn what_changes_while_the_commit_is_on_its_way_counts() {
    let hid = "You hid “Open” of the kind Pull request for github.com/tide/timer";
    changes_on_the_way(true, &|orchard, _| hides(orchard), hid);
    let gh = |orchard: &Orchard, project: &str| {
        opens(orchard, project, &at_github(), "gh");
    };
    changes_on_the_way(true, &gh, "You chose somebody else to open pull requests");
    // The same for `gh`, which was the only one that could.
    let kind = |orchard: &Orchard, _: &str| {
        agree(orchard);
        hides(orchard);
    };
    changes_on_the_way(false, &kind, hid);

    let team = |orchard: &Orchard, _: &str| {
        differs(
            orchard,
            json!({}),
            json!({ HERE: {"settings": {"team": "Night shift"}} }),
        );
    };
    let says = "How the kind Pull request opens it has changed since you sent this. Send it anew.";
    let (desk, orchard, task) = changes_on_the_way(true, &team, says);
    let path = pull_request(&task);
    orchard.tap(&path, &draft(&orchard.get(&path)));
    until("it is opened", || {
        orchard.task(&task)["pullRequest"]["number"] == 7
    });
    assert_eq!(desk.asked("create")[0]["settings"]["team"], "Night shift");
}

/// Its files change, or nobody can read them any more, while somebody edits them.
#[test]
fn what_the_owner_hid_stays_so_while_the_kind_rests() {
    let desk = Desk::new();
    let orchard = Orchard::start(&desk.place);
    let (project, task, path) = ready(&desk, &orchard);
    hides(&orchard);
    let folder = desk.place.data().join("kinds/pull");
    let change = |file: &str, text: &str| {
        let was = fs::read_to_string(folder.join(file)).unwrap();
        fs::write(folder.join(file), format!("{was}{text}")).unwrap();
        was
    };
    let refused = |says: &str| {
        let (code, no) = orchard.try_get(&path).unwrap();
        assert!(code == 422 && text(&no["message"]).contains(says), "{no}");
    };
    refused("You hid “Open” of the kind Pull request");
    change("main.mjs", "\n// Newer");
    refused("You hid “Open” of the kind Pull request");
    let whole = change("kind.json", "}");
    refused("You hid “Open a new one” of the kind cafe/pull");
    fs::write(folder.join("kind.json"), whole).unwrap();

    // One that the owner chose stands still too, and nobody takes its place.
    differs(
        &orchard,
        json!({}),
        json!({ HERE: {"settings": {"team": "Night shift"}} }),
    );
    agree(&orchard);
    let kind = opens(&orchard, &project, &at_github(), KIND);
    change("main.mjs", "\n// Newer still");
    refused("The files of the kind Pull request have changed.");
    opens(&orchard, &project, &kind, "gh");
    orchard.tap(&path, &draft(&orchard.get(&path)));
    assert_eq!(ended(&orchard, &task, 1)["state"], "opened");
    assert_eq!((desk.by_gh(), desk.asked("create").len()), (1, 0));
}

#[test]
fn an_id_of_another_one_is_not_linked() {
    let desk = Desk::new();
    let orchard = Orchard::start(&desk.place);
    let (_, task, path) = ready(&desk, &orchard);
    let repo = json!({"full_name": "tide/timer"});
    let theirs = json!([{"number": 8, "title": "Of somebody else", "body": "", "draft": false,
        "state": "open", "merged_at": null, "base": {"ref": "main", "repo": repo},
        "head": {"sha": "8".repeat(40), "repo": repo}}]);
    fs::write(desk.github.join("all"), theirs.to_string()).unwrap();
    let own = json!({"kindId": KIND, "theirs": "node-8", "taskId": task, "role": "Mine",
        "wants": []});
    let eight = orchard.tap("/api/artifacts", &own);
    let eight = orchard.tap(
        &format!("/api/artifacts/{}/look", text(&eight["id"])),
        &json!({}),
    );
    assert_eq!(eight["link"], "https://github.com/tide/timer/pull/8");
    fs::write(desk.github.join("all"), "[]").unwrap();

    desk.set("kind-wrong-id", true);
    orchard.tap(&path, &draft(&orchard.get(&path)));
    assert_eq!(ended(&orchard, &task, 1)["state"], "opened");
    until("it was looked for", || !desk.asked("find").is_empty());
    // This waits for what goes on in it.
    orchard.stop();
    let orchard = Orchard::start(&desk.place);
    until("it was looked for again", || desk.asked("find").len() == 2);
    let sent = orchard.task(&task)["pullRequest"].clone();
    assert_eq!(
        (&sent["artifactId"], &sent["notLinked"]),
        (&Value::Null, &json!(true))
    );
    orchard.stop();
    desk.set("kind-wrong-id", false);
    let orchard = Orchard::start(&desk.place);
    until("it is linked", || {
        !orchard.task(&task)["pullRequest"]["artifactId"].is_null()
    });
    let sent = orchard.task(&task)["pullRequest"].clone();
    assert_ne!(sent["artifactId"], eight["id"]);
    assert_eq!(link(&orchard, &sent)["confirmed"], true);
}

/// Orchard pushes with the sign-in of this folder, so the kind has to find the same one.
#[test]
fn the_kind_signs_in_as_whoever_pushes() {
    let desk = Desk::new();
    let folder = desk.place.path("another-login").display().to_string();
    let orchard = Orchard::start_as(&desk.place, Some(("GH_CONFIG_DIR", &folder)));
    let (_, task, path) = ready(&desk, &orchard);
    orchard.tap(&path, &draft(&orchard.get(&path)));
    desk.is_there_once(&orchard, &task);
    assert_eq!(
        (desk.read("login").trim(), &*desk.read("kind-login")),
        (&*folder, &*folder)
    );
}
