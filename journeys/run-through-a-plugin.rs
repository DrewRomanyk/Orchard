//! A plugin runs the agent: the owner confirms its account, starts a phase on it, and the work
//! comes back through Orchard's tools as from any other agent.
//!
//! The plugin here starts Orchard's stand-in in a session of its own, so Orchard sees none of its
//! processes, as with a real product. `product.json` says how that product behaves.

mod program;

use std::{
    fs,
    time::{Duration, Instant},
};

use program::*;
use serde_json::{Value, json};

const PLUGIN: &str = r#"
import json, os, signal, subprocess, sys, time
from pathlib import Path

PLACE, ORCHARD = Path("PLACE"), "ORCHARD"
product = json.loads((PLACE / "product.json").read_text())
ask = json.loads(sys.stdin.readline())
files = Path(ask.get("files", "/nowhere"))
UNKNOWN = {"left": "unknown", "because": "detached", "why": "A program can have left the thread"}


def notes():
    return json.loads((files / "notes.json").read_text())


def note(all_):
    (files / "notes.new").write_text(json.dumps(all_))
    (files / "notes.new").replace(files / "notes.json")


def lives():
    try:
        os.kill(notes()["agent"], 0)
        return True
    except (ProcessLookupError, TypeError):
        return False


def describe():
    can = dict.fromkeys(("ownTools", "cleanSetup", "ownerSetup", "seesSent", "goesOn"), "yes")
    can |= {"sandbox": "no", "model": "no", "effort": "no", "confirmStop": product["proves"]}
    return {"format": 1, "name": "Workshop", "version": "1", "accounts": [{
        "id": "somebody", "name": "Agent", "version": "1", "pays": "nobody", "reach": "own_logins",
        "about": product.get("about", "It follows a script."), "ready": {"is": "yes"}, "can": can, "calls": [],
    }]}


def prepare():
    if not (files / "notes.json").exists():
        note({"ask": ask, "agent": None, "closed": False})
    return {"is": "prepared"}


def go():
    with (PLACE / "starts").open("a") as starts:
        starts.write(ask["run"] + "\n")
    demands = notes()["ask"]
    place, tools = demands["place"], demands["place"]["tools"]
    script = "lead.txt" if demands["title"].startswith("Lead of") else "implement.txt"
    agent = subprocess.Popen(
        [ORCHARD, "stand-in", "--script", PLACE / "scripts" / script,
         "--run", str(len((PLACE / "starts").read_text().split())),
         "--mcp", tools["program"], *tools["args"]],
        cwd=place["folder"], stdin=subprocess.DEVNULL, stdout=(files / "said").open("w"),
        stderr=(files / "said").open("a"), start_new_session=True,
    )
    note({**notes(), "agent": agent.pid})
    return {"is": "started"}


def picture():
    alive, place = lives(), int(ask["after"] or 0)
    said = (files / "said").read_text() if (files / "said").exists() else ""
    said = [
        json.loads(line) if line.startswith("{") else {"kind": "problem", "text": line}
        for line in said.split("\n")[:-1]
    ]
    ended = bool(said) and said[-1]["kind"] == "finished"
    said = [line for line in said if line["kind"] != "finished"]
    lines = [{"kind": one["kind"], "text": one["text"][:4000], "sent": False} for one in said]
    state = {"is": "working", "turn": "1"}
    if not alive:
        end = "completed" if ended else "interrupted"
        state = {"is": "over", "turn": "1", "end": {"is": end}}
    elif said and said[-1]["text"].startswith("May I "):
        wish = {"id": str(len(said)), "for": "permission", "text": said[-1]["text"]}
        state = {"is": "waiting", "turn": "1", "on": [wish]}
    facts = dict.fromkeys(("model", "effort", "tokens", "context", "agents", "commands"))
    return {
        "is": "seen", "thread": "thread-7", "state": state, "facts": facts, "lines": lines[place:],
        "missing": "nothing", "next": str(len(lines)), "last": not alive,
    }


def look():
    end = time.monotonic() + ask["wait"] / 1000
    while True:
        now = picture()
        if now["lines"] or now["last"] or time.monotonic() > end:
            return now
        time.sleep(0.05)


def stop():
    if not (files / "notes.json").exists() or not notes()["agent"]:
        return {"left": "nothing"}
    while lives():
        os.killpg(notes()["agent"], signal.SIGKILL)
        time.sleep(0.02)
    return {"left": "nothing"} if product["proves"] == "yes" else UNKNOWN


print(json.dumps({"call": ask["call"], **globals()[ask["call"]]()}), flush=True)
"#;

const WORKS: &str = r#"
call get_brief {}
say I read the brief.
write quiet.txt From 22 to 7 nothing rings.
call save_progress {"note": "Written"}
call finish_phase {"summary": "Quiet at night", "gaps": []}
finish
"#;

/// Attaches the plugin, and the owner agrees to it and confirms its account.
struct Workshop {
    place: Place,
    host: Orchard,
    account: String,
}

impl Workshop {
    fn new(proves: &str, script: &str) -> Self {
        let place = Place::new();
        place.script("implement", script);
        let folder = place.path("runners/workshop");
        fs::create_dir_all(&folder).unwrap();
        let program = PLUGIN
            .replace("\"PLACE\"", &format!("{:?}", place.path("")))
            .replace(
                "\"ORCHARD\"",
                &format!("{:?}", env!("CARGO_BIN_EXE_orchard")),
            );
        fs::write(folder.join("plugin.py"), program).unwrap();
        let manifest = json!({
            "format": 1, "name": "workshop", "version": "1.0.0", "description": "For tests.",
            "command": ["python3", "-B", "./plugin.py"], "environment": [],
        });
        fs::write(folder.join("runner.json"), manifest.to_string()).unwrap();
        fs::write(
            place.path("product.json"),
            json!({ "proves": proves }).to_string(),
        )
        .unwrap();

        let host = Orchard::start(&place);
        let plugin = plugin_when(&host, "attached", |plugin| !plugin.is_null());
        let needs = json!({ "needs": plugin["needs"] });
        host.tap("/api/plugins/workshop/agree", &needs);
        let is_ready = |plugin: &Value| !plugin["accounts"][0].is_null();
        let offered = plugin_when(&host, "described", is_ready)["accounts"][0].clone();
        let confirm = json!({ "theirs": offered["theirs"], "shown": offered["shown"] });
        let confirmed = host.tap("/api/plugins/workshop/accounts", &confirm);
        let account = text(&confirmed["accounts"][0]["account"]).to_owned();
        Self {
            place,
            host,
            account,
        }
    }

    fn on_it(&self, (path, mut body): (String, Value)) -> Value {
        body["accountId"] = self.account.clone().into();
        self.host.tap(&path, &body)
    }

    fn begin(&self) -> String {
        let project = self.host.add_project(&self.place);
        self.begin_in(&project)
    }

    fn begin_in(&self, project: &str) -> String {
        let task = self.host.add_task(project, "Quiet hours");
        self.on_it(start(&self.host.task(&task), "Implement"));
        task
    }

    fn log(&self, task: &str) -> String {
        self.host
            .log_text(phase(&self.host.task(task), "Implement"))
    }

    fn until_said(&self, task: &str, words: &str) {
        let began = Instant::now();
        while !self.log(task).contains(words) {
            let log = self.log(task);
            assert!(began.elapsed().as_secs() < 40, "never said: {words}\n{log}");
            std::thread::sleep(Duration::from_millis(50));
        }
    }

    fn starts(&self) -> usize {
        let starts = fs::read_to_string(self.place.path("starts"));
        starts.unwrap_or_default().lines().count()
    }

    fn shown(&self) -> Value {
        let accounts = self.host.get("/api/accounts");
        let mut accounts = accounts.as_array().unwrap().iter();
        accounts
            .find(|one| one["id"] == *self.account)
            .unwrap()
            .clone()
    }

    fn accept_risk(&self, accept: bool) -> Value {
        let path = format!("/api/accounts/{}/risk", self.account);
        let mut body = json!({ "accept": accept });
        if let Some(at) = self.shown()["risk"].get("acceptedAt") {
            body["acceptedAt"] = at.clone();
        }
        self.host.tap(&path, &body)
    }

    fn until_clean(&self) {
        let began = Instant::now();
        while !self.is_clean() {
            assert!(began.elapsed().as_secs() < 20, "something of it is left");
            std::thread::sleep(Duration::from_millis(50));
        }
    }

    /// Whether the folder of any run is still there.
    fn is_clean(&self) -> bool {
        let left = |folder: &str| {
            let folder = fs::read_dir(self.place.data().join(folder));
            folder.map_or(0, Iterator::count)
        };
        left("work") + left("private/plugin-notes") == 0
    }
}

/// No start leaves its token where the plugin's lines or the log could show it.
fn has_no_token(log: &str) {
    assert!(!log.contains("\"token\""), "{log}");
}

#[test]
fn a_phase_is_built_through_a_plugin_and_accepted() {
    let shop = Workshop::new("yes", WORKS);
    assert!(shop.shown()["why"].is_null(), "{:#}", shop.shown());
    assert!(shop.shown()["risk"].is_null(), "it proves its end");
    let task = shop.begin();
    let done = shop.host.until_checked(&task, "Implement");
    assert_eq!(phase(&done, "Implement")["status"], "result");
    // The next phase needs a tap of its own, whatever the account may spend.
    let ask = json!({
        "accountId": shop.account, "phaseIds": [phase(&done, "Verify")["id"]], "publication": 1,
        "newest": 1, "plan": done["plan"]["version"], "before": { "number": 0, "holds": false },
    });
    let path = format!("/api/tasks/{task}/start-by-itself");
    let (status, why) = shop.host.refused(&path, &ask);
    assert_eq!(status, 422);
    assert!(why.contains("each start on it needs your tap"), "{why}");
    let log = shop.log(&task);
    assert!(log.contains("I read the brief."), "{log}");
    has_no_token(&log);
    shop.host.accept(&task, "Implement", false);
    assert_eq!(shop.starts(), 1);
    shop.until_clean();
    shop.host.stop();
}

/// As with T3 Code: its thread is closed, and nobody can prove that nothing got away.
#[test]
fn an_end_that_nobody_can_prove_counts_once_the_owner_accepted_that() {
    let shop = Workshop::new("no", WORKS);
    let risk = shop.shown()["risk"].clone();
    assert!(text(&risk["says"]).contains("can't prove that every program"));
    assert!(risk["acceptedAt"].is_null());
    let project = shop.host.add_project(&shop.place);
    let task = shop.begin_in(&project);
    shop.until_said(&task, "You can accept that once for its account");
    // The work is there, and nobody else may start.
    let held = shop.host.task(&task);
    let held = phase(&held, "Implement");
    assert_eq!(held["status"], "result", "{held:#}");
    assert_eq!(held["run"]["closing"], true, "its log can still grow");
    assert!(!shop.is_clean());

    // The yes counts for the one that waits, and at once.
    let accepted = shop.accept_risk(true);
    assert!(accepted["risk"]["acceptedAt"].is_string());
    let began = Instant::now();
    shop.until_said(&task, "You accepted that for this account on ");
    assert!(began.elapsed().as_secs() < 10, "the yes did not wake it");
    shop.host.until_checked(&task, "Implement");
    let done = shop.host.task(&task);
    assert!(phase(&done, "Implement")["run"]["closing"].is_null());
    shop.host.accept(&task, "Implement", false);
    shop.until_clean();
    let ends = shop.place.rows("SELECT why FROM unproven_ends");
    assert_eq!(ends, ["A program can have left the thread"]);

    // Taken back, it holds for the next worker.
    let taken_back = shop.accept_risk(false);
    assert!(taken_back["risk"]["acceptedAt"].is_null());
    let next = shop.begin_in(&project);
    shop.until_said(&next, "You can accept that once for its account");
    assert!(!shop.is_clean());
    shop.host.stop();
}

#[test]
fn the_owner_stops_it_and_sees_what_it_waits_for() {
    let asks = "write quiet.txt Half.\nsay May I ring at night?\nhang";
    let shop = Workshop::new("yes", asks);
    let task = shop.begin();
    shop.until_said(&task, "It waits for your permission.");
    let log = shop.log(&task);
    let words = "settle it in Workshop, in the conversation \"Quiet hours: Implement\" (thread-7). \
                 It asks: May I ring at night?";
    assert!(log.contains(words), "{log}");
    let view = shop.host.task(&task);
    let view = phase(&view, "Implement");
    let stop = format!("/api/phases/{}/stop", text(&view["id"]));
    let generation = json!({ "generation": view["run"]["generation"] });
    shop.host.tap(&stop, &generation);
    let view = shop.host.until_status(&task, "Implement", "stopped");
    let view = phase(&view, "Implement");
    assert_eq!(view["run"]["setAside"]["files"], 1, "{view:#}");
    shop.until_clean();
    assert_eq!(shop.log(&task).matches("It waits for").count(), 1);
    shop.host.stop();
}

/// What the owner agreed to and confirmed is looked at again at each start, not only on the page.
#[test]
fn nothing_starts_that_is_not_what_the_owner_agreed_to() {
    let shop = Workshop::new("yes", WORKS);
    let project = shop.host.add_project(&shop.place);
    let task = shop.host.add_task(&project, "Quiet hours");
    let confirmed = |plugin: &Value| plugin["accounts"][0]["account"].is_string();
    let is_other = |plugin: &Value| !plugin["accounts"][0]["changed"].is_null();
    let on_it = |task: &str| {
        let (path, mut body) = start(&shop.host.task(task), "Implement");
        body["accountId"] = shop.account.clone().into();
        (path, body)
    };

    // The plugin says something else about the account since.
    let product = shop.place.path("product.json");
    fs::write(&product, r#"{"proves": "yes", "about": "Mallory pays."}"#).unwrap();
    plugin_when(&shop.host, "another account", is_other);
    let (path, body) = on_it(&task);
    let (status, why) = shop.host.refused(&path, &body);
    assert_eq!(status, 422);
    assert!(why.contains("before you confirm it again"), "{why}");
    fs::write(&product, r#"{"proves": "yes"}"#).unwrap();
    plugin_when(&shop.host, "as before", |plugin| {
        confirmed(plugin) && !is_other(plugin)
    });

    // Its program is another one since, and the tap comes before Orchard could notice.
    let (path, body) = on_it(&task);
    let script = shop.place.path("runners/workshop/plugin.py");
    let ran = shop.place.path("other-code-ran");
    let original = fs::read_to_string(&script).unwrap();
    fs::write(&script, format!("open({ran:?}, 'w').close()\n{original}")).unwrap();
    let (status, answer) = shop.host.try_tap(&path, &body).unwrap();
    if status == 200 {
        let failed = shop.host.until_status(&task, "Implement", "stopped");
        let why = text(&phase(&failed, "Implement")["run"]["detail"]).to_owned();
        assert!(why.contains("You have not agreed to this plugin"), "{why}");
    } else {
        assert!(text(&answer["message"]).contains("You have not agreed"));
    }
    std::thread::sleep(Duration::from_millis(500));
    assert!(!ran.exists(), "it ran before anybody agreed");
    assert_eq!(shop.starts(), 0);
    shop.until_clean();
    shop.host.stop();
}

/// Whoever comes after a Host that died ends what it left, and never starts it a second time.
#[test]
fn a_host_that_goes_leaves_no_agent_behind() {
    let writes = "write quiet.txt Half.\nsay Written.\nhang";
    for dies in [false, true] {
        let mut shop = Workshop::new("yes", writes);
        let task = shop.begin();
        shop.until_said(&task, "Written.");
        let notes = shop.place.data().join("private/plugin-notes");
        let run = fs::read_dir(notes).unwrap().next().unwrap().unwrap();
        let notes = fs::read(run.path().join("notes.json")).unwrap();
        let notes: Value = serde_json::from_slice(&notes).unwrap();
        let agent = notes["agent"].to_string();
        assert!(lives(&agent));
        if dies {
            shop.host.signal("-KILL");
            shop.host.died();
            assert!(lives(&agent), "it is not Orchard's own process");
        } else {
            shop.host.stop();
            assert!(!lives(&agent), "closing left it at work");
        }
        shop.host = Orchard::start(&shop.place);
        let view = shop.host.until_status(&task, "Implement", "stopped");
        assert_eq!(phase(&view, "Implement")["run"]["setAside"]["files"], 1);
        assert!(!lives(&agent));
        let starts = fs::read_to_string(shop.place.path("starts")).unwrap();
        assert_eq!(starts.lines().count(), 1);
        shop.host.stop();
    }
}

fn lives(process: &str) -> bool {
    let asked = std::process::Command::new("ps")
        .args(["-p", process])
        .output();
    asked.unwrap().status.success()
}
