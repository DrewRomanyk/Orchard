// Guards rights, tap, data: the Host sends a merge only for a yes that still stands, and never twice
//! One yes of the owner through the real Host: what was a draft becomes ready, waits, and is merged once. A
//! change that lies in a file plays the pull request, and its program leaves a line for all that it did.

mod program;

use std::{fs, os::unix::fs::PermissionsExt, path::PathBuf, thread::sleep, time::Duration};

use program::*;
use serde_json::{Value, json};

/// How the store waits after the end of a draft, in milliseconds.
const SETTLES: i64 = 60_000;

const PROGRAM: &str = r#"
import { appendFileSync, readFileSync, readSync, writeFileSync } from "node:fs";
const say = (line) => process.stdout.write(JSON.stringify(line) + "\n");
let text = "";
for (const byte = Buffer.alloc(1); !text.endsWith("\n") && readSync(0, byte) === 1;) text += byte;
const asked = JSON.parse(text);
const read = (id) => JSON.parse(readFileSync(id, "utf8"));
const wrote = (id, line) => appendFileSync(`${id}.log`, line + "\n");
if (asked.question === "find") say({ found: { id: asked.text, title: "Tea menu" } });
if (asked.question === "look") for (const { id } of asked.artifacts) {
  const { version, silent, lost: _, last: __, ...fields } = read(id);
  if (silent) say({ id, unknown: "Nobody answers." });
  else say({ id, reading: { title: "Tea menu", version, fields, data: { account: "kim" } } });
}
if (asked.question === "act") {
  const { artifact: { id, version }, action, operation } = asked;
  say({ mayI: true });
  let answer = "";
  for (const byte = Buffer.alloc(1); !answer.endsWith("\n") && readSync(0, byte) === 1;) answer += byte;
  const now = read(id);
  if (JSON.parse(answer).yes !== true) say({ refused: JSON.parse(answer).no });
  else if (now.version !== version || now.on_hold) say({ refused: "It is not what it was." });
  else {
    writeFileSync(id, JSON.stringify({ ...now, last: operation, ...(action === "merge" ? { merged: true } : { draft: false }) }));
    wrote(id, `${action} ${version}`);
    if (now.lost && action === "merge") process.exit(1);
    say({ did: { says: "It is done.", version } });
  }
}
if (asked.question === "did_it") {
  const now = read(asked.artifact.id);
  wrote(asked.artifact.id, "asks");
  if (now.lost === "for good") say({ unsure: "Nobody can tell." });
  else say(now.last === asked.operation ? { did: { says: "It is there.", version: now.version } } : { did_not: "It is not there." });
}
say({ done: true });
"#;

fn field(name: &str, of: &str) -> Value {
    json!({"name": name, "title": name, "type": of, "perVersion": name == "checks" || name == "green"})
}

fn is(name: &str, value: impl Into<Value>) -> Value {
    json!([{"field": name, "is": value.into()}])
}

fn kind() -> Value {
    let action = |name: &str, title: &str| {
        json!({"name": name, "title": title, "says": title, "input": [], "changes": title,
            "protects": "Exactly this version, or nothing.", "didIt": true, "asksBefore": true,
            "seenByOthers": true, "canBeUndone": name != "merge", "suggests": [],
            "sets": if name == "merge" { ["merged"] } else { ["draft"] }})
    };
    let mut fields: Vec<_> = ["draft", "was_draft", "on_hold", "green", "may", "merged"]
        .map(|name| field(name, "yes_no"))
        .into();
    fields.extend(["drafts_again", "against"].map(|name| field(name, "number")));
    fields.extend(["base", "held_by"].map(|name| field(name, "text")));
    let mut checks = field("checks", "choice");
    checks["values"] = json!(["none", "running", "passed", "failed"]);
    fields.push(checks);
    json!({"format": 1, "name": "example/change", "version": "1.0.0", "title": "Change",
    "icon": "pull_request", "description": "A change in a file.", "command": ["node", "./main.mjs"],
    "finds": [{"says": "Its file", "example": "/a.change", "starts": ["/"]}],
    "fields": fields, "entries": [], "events": [], "reaches": ["One file."], "every": 15,
    "actions": [action("merge", "Merge"), action("make_ready", "Make ready")],
    "draft": {"field": "draft", "ever": "was_draft", "again": "drafts_again", "ends": "make_ready"},
    "merge": {
        "hold": "on_hold", "heldBy": "held_by",
        "unopposed": [{"field": "against", "atMost": 0}],
        "checked": is("green", true), "noChecks": is("checks", "none"),
        "reviewed": is("green", true),
        "yes": {"action": "merge", "same": ["base"], "notMore": ["against"], "notLess": [],
            "endsIf": is("checks", "failed"), "waitsFor": is("may", true), "over": is("merged", true)}
    }})
}

struct Change {
    host: Orchard,
    place: Place,
    task: String,
    file: PathBuf,
    at: String,
}

impl Change {
    /// A draft that somebody checks right now.
    fn beside_orchard() -> (Place, PathBuf) {
        let place = Place::new();
        let kinds = place.data().join("kinds");
        fs::create_dir_all(kinds.join("change")).unwrap();
        for folder in [&place.data(), &kinds] {
            fs::set_permissions(folder, fs::Permissions::from_mode(0o700)).unwrap();
        }
        fs::write(kinds.join("change/kind.json"), kind().to_string()).unwrap();
        fs::write(kinds.join("change/main.mjs"), PROGRAM).unwrap();
        let file = place.path("").canonicalize().unwrap().join("tea.change");
        let change = json!({"version": "one", "draft": true, "was_draft": true, "drafts_again": 0,
            "on_hold": false, "green": false, "checks": "running", "may": false, "merged": false,
            "against": 0, "base": "main"});
        fs::write(&file, change.to_string()).unwrap();
        (place, file)
    }

    fn on(host: Orchard, (place, file): (Place, PathBuf)) -> Self {
        let project = host.add_project(&place);
        let task = host.add_task(&project, "New menu");
        let kinds = host.get("/api/kinds");
        let mut all = kinds["attached"].as_array().unwrap().iter();
        let shown = all.find(|one| one["id"] == "example/change");
        let shown = &shown.unwrap_or_else(|| panic!("{}", kinds["refused"]))["shown"];
        host.tap(
            "/api/kinds/example%2Fchange/agree",
            &json!({ "shown": shown }),
        );
        let new = json!({"kindId": "example/change", "theirs": file, "taskId": task, "role": "Its change",
            "wants": []});
        let artifact = host.tap("/api/artifacts", &new);
        let at = format!("/api/artifacts/{}", text(&artifact["id"]));
        Self {
            host,
            place,
            task,
            file,
            at,
        }
    }

    fn open() -> Self {
        let there = Self::beside_orchard();
        let host = Orchard::start(&there.0);
        Self::on(host, there)
    }

    fn is(&self, what: Value) {
        let mut now: Value = serde_json::from_slice(&fs::read(&self.file).unwrap()).unwrap();
        for (name, value) in what.as_object().unwrap() {
            now[name] = value.clone();
        }
        // It is read while this writes.
        let next = self.file.with_extension("next");
        fs::write(&next, now.to_string()).unwrap();
        fs::rename(next, &self.file).unwrap();
    }

    /// Everything that the source asks for is there.
    fn may(&self) {
        self.is(json!({"green": true, "checks": "passed", "may": true}));
    }

    fn now(&self) -> Value {
        self.host.get(&self.at)
    }

    fn look(&self) -> Value {
        self.host.tap(&format!("{}/look", self.at), &json!({}))
    }

    /// What the page sends for what is on screen.
    fn yes(&self) -> Value {
        let now = self.now();
        let offer = &now["oneYes"]["offer"];
        assert!(offer.is_object(), "{now}");
        let mut can = now["can"].as_array().unwrap().iter();
        let merge = can.find(|one| one["name"] == offer["action"]).unwrap();
        let mut yes = json!({"action": offer["action"], "input": [], "shown": merge["shown"],
            "version": now["version"], "reading": now["reading"], "seen": offer["seen"],
            "again": offer["again"], "byItself": offer["byItself"]});
        if let Some(ready) = offer.get("ready") {
            yes["ready"] = json!({"action": ready["action"], "shown": ready["shown"]});
        }
        yes
    }

    fn says(&self, yes: &Value) -> Value {
        self.host.tap(&format!("{}/merge-once", self.at), yes)
    }

    /// The minute after the draft is over.
    fn settles(&self) {
        let sql = "UPDATE artifact_actions SET ended_at=ended_at-";
        self.place
            .sql(&format!("{sql}{SETTLES} WHERE action='make_ready'"));
    }

    /// The owner said yes to the draft, and it is none any more.
    fn waits(&self) {
        let after = self.says(&self.yes());
        let given = &after["oneYes"]["given"];
        assert!(given["waits"].is_string(), "{after}");
        assert_eq!(self.did(), ["make_ready one"]);
        self.settles();
    }

    fn did(&self) -> Vec<String> {
        let log = fs::read_to_string(format!("{}.log", self.file.display()));
        log.unwrap_or_default().lines().map(str::to_owned).collect()
    }

    fn until(&self, what: &str, is: impl Fn(&Value) -> bool) -> Value {
        for _ in 0..300 {
            let now = self.now();
            if is(&now) {
                return now;
            }
            sleep(Duration::from_millis(100));
        }
        panic!("never {what}: {}", self.now());
    }

    fn merge_is(&self, state: &str) -> Value {
        self.until(state, |now| {
            let mut all = now["actions"].as_array().unwrap().iter();
            all.any(|one| one["action"] == "merge" && one["state"] == state)
        })
    }

    /// Nothing was merged, the owner is asked for another yes, and Home leads there.
    fn asks_again(&self, why: &str) {
        let now = self.until("asked again", |now| {
            now["oneYes"]["given"]["ended"].is_string()
        });
        let ended = text(&now["oneYes"]["given"]["ended"]);
        assert!(ended.contains(why), "{ended}");
        assert!(
            !self.did().iter().any(|did| did.starts_with("merge")),
            "{:?}",
            self.did()
        );
        let items = self.host.get("/api/inbox")["items"].clone();
        let mut items = items.as_array().unwrap().iter();
        let item = items.find(|one| one["artifactId"] == now["id"]);
        let item = item.expect("Home has it");
        assert_eq!(
            (&item["kind"], &item["taskId"]),
            (&json!("action"), &json!(self.task))
        );
        assert!(text(&item["detail"]).contains("does not count any more"));
        // There is nothing at Home that could be tapped for it.
        assert_eq!(item.get("actionId"), None, "{item}");
    }
}

#[test]
fn one_yes_to_a_draft_merges_it_once_as_soon_as_it_may() {
    let change = Change::open();
    let yes = change.yes();
    change.waits();
    // The same tap again, because its answer was lost.
    let (status, _) = (change
        .host
        .try_tap(&format!("{}/merge-once", change.at), &yes))
    .unwrap();
    assert!(status < 500);
    assert_eq!(change.did(), ["make_ready one"]);
    let now = change.look();
    let waits = text(&now["oneYes"]["given"]["waits"]);
    assert_eq!(waits, "It waits for its checks.", "{now}");
    assert_eq!(change.did(), ["make_ready one"]);

    change.may();
    change.look();
    let now = change.merge_is("did");
    assert_eq!(now.get("oneYes"), None, "{now}");
    for _ in 0..3 {
        change.look();
    }
    assert_eq!(change.did(), ["make_ready one", "merge one"]);
    let yes = "SELECT count(*) FROM draft_yeses WHERE by='owner' AND merges IS NOT NULL";
    assert_eq!(change.place.number(yes), Some(1));
    change.host.stop();
}

#[test]
fn nothing_else_than_what_was_on_screen_is_merged() {
    let change = Change::open();
    // It was another one already when the owner tapped.
    let old = change.yes();
    change.is(json!({"base": "next"}));
    let (status, why) = change
        .host
        .refused(&format!("{}/merge-once", change.at), &old);
    assert_eq!(status, 409, "{why}");
    assert_eq!(change.did(), [""; 0]);
    change.is(json!({"base": "main"}));
    change.look();

    change.waits();
    change.may();
    change.is(json!({"version": "two"}));
    change.look();
    change.asks_again("something newer");
    // A new yes is for the new one.
    change.is(json!({"green": false, "checks": "running", "may": false}));
    change.look();
    change.says(&change.yes());
    change.may();
    change.look();
    change.merge_is("did");
    assert_eq!(change.did(), ["make_ready one", "merge two"]);
    change.host.stop();
}

#[test]
fn a_source_that_does_not_answer_merges_nothing() {
    let change = Change::open();
    change.waits();
    change.may();
    change.is(json!({"silent": true}));
    change.look();
    sleep(Duration::from_millis(500));
    let now = change.now();
    assert!(
        text(&now["oneYes"]["given"]["waits"]).contains("could not read"),
        "{now}"
    );
    assert_eq!(change.did(), ["make_ready one"]);
    change.is(json!({"silent": false}));
    change.look();
    change.merge_is("did");
    assert_eq!(change.did(), ["make_ready one", "merge one"]);
    change.host.stop();
}

/// Before the merge is written down, and after it, when only its program still asks.
#[test]
fn a_hold_in_the_last_moment_stops_it() {
    for (moment, why) in [
        ("looked for a yes", "on hold after your yes"),
        ("a yes began", "did not happen"),
    ] {
        let there = Change::beside_orchard();
        let (host, hold) = Orchard::start_and_hold_at(&there.0, moment);
        let change = Change::on(host, there);
        change.waits();
        change.may();
        hold.on();
        change.look();
        hold.until_there();
        let held = change.host.tap(&format!("{}/hold", change.at), &json!({}));
        hold.go_on();
        sleep(Duration::from_millis(500));
        assert_eq!(change.did(), ["make_ready one"], "{moment}");
        // Nobody is asked while it is on hold, and its end merges nothing.
        let number = &held["hold"]["own"]["number"];
        assert_eq!(change.now()["oneYes"].get("given"), None);
        let end = json!({ "number": number });
        change.host.tap(&format!("{}/hold/end", change.at), &end);
        change.look();
        change.asks_again(why);
        change.host.stop();
    }
}

#[test]
fn a_lost_answer_is_looked_up_and_never_merged_again() {
    for (lost, state) in [("once", "did"), ("for good", "unsure")] {
        let change = Change::open();
        change.waits();
        change.is(json!({ "lost": lost }));
        change.may();
        change.look();
        change.merge_is(state);
        for _ in 0..3 {
            change.look();
        }
        assert_eq!(
            change.did(),
            ["make_ready one", "merge one", "asks"],
            "{lost}"
        );
        change.host.stop();
    }
}

#[test]
fn an_orchard_that_ended_right_before_the_merge_asks_again() {
    let there = Change::beside_orchard();
    let (host, hold) = Orchard::start_and_hold_at(&there.0, "a yes began");
    let change = Change::on(host, there);
    change.waits();
    change.may();
    hold.on();
    change.look();
    hold.until_there();
    change.host.signal("-KILL");
    let Change {
        host,
        place,
        task,
        file,
        at,
    } = change;
    host.died();
    let host = Orchard::start(&place);
    let change = Change {
        host,
        place,
        task,
        file,
        at,
    };
    change.merge_is("did_not");
    change.asks_again("did not happen");
    change.host.stop();
}
