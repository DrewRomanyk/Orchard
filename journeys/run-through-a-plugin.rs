// Guards rights, tap, data: a plugin starts only on a confirmed account
//! A plugin runs the agent: the owner confirms its account, starts a phase on it, and the work
//! comes back through Orchard's tools as from any other agent.
//!
//! The plugin here starts Orchard's stand-in in a session of its own, so Orchard sees none of its
//! processes, as with a real product. `product.json` says how that product behaves.
#![cfg_attr(on_a_mac_too, doc = "Finds and ends an agent in another way")]

mod program;

use std::{
    fs,
    path::Path,
    process::Command,
    time::{Duration, Instant},
};

use program::*;
use serde_json::{Value, json};

const PLUGIN: &str = r#"
import json, os, signal, sqlite3, subprocess, sys, time
from pathlib import Path

PLACE, ORCHARD = Path("PLACE"), "ORCHARD"
product = json.loads((PLACE / "product.json").read_text())
ask = json.loads(sys.stdin.readline())
with (PLACE / "calls").open("a") as calls:
    calls.write(ask["call"] + "\n")
with (PLACE / "when").open("a") as when:
    when.write(f"{ask['call']} {int(time.time() * 1000)}\n")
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


def is_recorded(what):
    # Whoever comes after a Host that dies now has to find this.
    with sqlite3.connect(f"file:{PLACE}/data/private/orchard.db?mode=ro", uri=True) as store:
        found = store.execute(f"SELECT {what} FROM plugin_runs WHERE run=?", [ask["run"]])
        assert found.fetchone() == (1,), f"asked before it was recorded: {what}"


def describe():
    time.sleep(product.get("silent", 0))
    if product.get("gone"):
        return {"format": 1, "name": "Workshop", "version": "1", "accounts": []}
    can = dict.fromkeys(("ownTools", "cleanSetup", "ownerSetup", "seesSent", "goesOn"), "yes")
    lists = "models" in product
    chooses = "yes" if lists else "no"
    can |= {"sandbox": "no", "model": chooses, "effort": chooses, "confirmStop": product["proves"]}
    return {"format": 1, "name": "Workshop", "version": "1", "accounts": [{
        "id": "somebody", "name": "Agent", "version": "1", "pays": product.get("pays", "nobody"), "reach": "own_logins",
        "about": product.get("about", "It follows a script."), "ready": {"is": "yes"}, "can": can,
        "calls": ["models"] if lists else [],
    }]}


def models():
    with (PLACE / "listed").open("a") as listed:
        listed.write(f"{os.getpid()}\n")
    if product["models"] == "dies":
        sys.exit(3)
    time.sleep(product.get("takes", 0))
    if not product["models"]:
        return {"is": "unknown", "why": "The Workshop is dark"}
    return {"is": "models", "models": product["models"], "all": product.get("all", False)}


def prepare():
    is_recorded("1")
    if not (files / "notes.json").exists():
        note({"ask": ask, "agent": None, "closed": False})
    return {"is": "prepared"}


def go():
    is_recorded("go_at IS NOT NULL")
    with (PLACE / "starts").open("a") as starts:
        starts.write(ask["run"] + "\n")
    demands = notes()["ask"]
    place, tools = demands["place"], demands["place"]["tools"]
    script = "lead.txt" if demands["title"].startswith("Lead of") else "implement.txt"
    command = [ORCHARD, "stand-in", "--script", PLACE / "scripts" / script,
               "--run", str(len((PLACE / "starts").read_text().split())),
               "--mcp", tools["program"], *tools["args"]]
    bare = ["/usr/bin/env", "-i"] if product.get("shows") else []
    if product.get("agent") == "hides":
        command = [*bare, "/bin/sleep", "600"]  # macOS shows nobody what its own programs have.
    if product.get("agent") == "is kept":
        # What started it hides as well, goes on and works elsewhere.
        keeps = f'cd /; (cd "$0" && exec {" ".join(bare)} /bin/sleep 600) & echo $! > "$1"; wait'
        command = [*bare, "/bin/sh", "-c", keeps, place["folder"], PLACE / "kept"]
    if product.get("agent") == "hops":
        # It becomes another process all the time, and each one before has ended.
        command = [sys.executable, "-c", """
import os, sys, time
end = time.time() + 2
while time.time() < end:
    if os.fork():
        os._exit(0)
    os.setsid()
    time.sleep(0.03)
with open(sys.argv[1], "w") as hopped:
    hopped.write(str(os.getpid()))
time.sleep(600)
""", PLACE / "hopped"]
    how = {"cwd": place["folder"], "stdin": subprocess.DEVNULL, "stdout": (files / "said").open("w"),
           "stderr": (files / "said").open("a"), "start_new_session": True}
    if product.get("between"):
        # As daemons start: a process between them starts the agent in one more session and ends.
        starter = "import subprocess, sys; print(subprocess.Popen(sys.argv[2:], start_new_session=True).pid, " \
                  "file=open(sys.argv[1], 'w'))"
        subprocess.run([sys.executable, "-c", starter, files / "pid", *command], check=True, **how)
        agent = int((files / "pid").read_text())
    else:
        agent = subprocess.Popen(command, **how).pid
    if product.get("stuck"):
        # The worst moment: the agent works, and no note says so yet.
        (PLACE / "begun.new").write_text(str(agent))
        (PLACE / "begun.new").rename(PLACE / "begun")
        while not (PLACE / "looked").exists():
            time.sleep(0.02)
        if product["stuck"] == "fails":
            sys.exit(3)
        if product["stuck"] == "is silent":
            sys.exit(0)
        if product["stuck"] == "fails late":
            note({**notes(), "agent": agent})
            sys.exit(3)
        if product["stuck"] == "refuses":
            return {"is": "refused", "why": "It has no room"}
        if product["stuck"] == "talks":
            try:
                sys.stdout.write("x" * (17 << 20))
            except BrokenPipeError:
                (PLACE / "ended by itself").touch()
                sys.exit(1)
        time.sleep(600)
    note({**notes(), "agent": agent})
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
    if "parting" in product and not alive:
        # So Orchard gets this line with the news of the end, and no earlier.
        said.append({"kind": "said", "text": product["parting"]})
    lines = [{"kind": one["kind"], "text": one["text"][:4000], "sent": False} for one in said]
    # One look brings at most 200 of them.
    to = min(place + 200, len(lines))
    state = {"is": "working", "turn": "1"}
    if not alive:
        end = "completed" if ended else "interrupted"
        state = {"is": "over", "turn": "1", "end": {"is": end}}
    elif said and said[-1]["text"].startswith("May I "):
        wish = {"id": str(len(said)), "for": "permission", "text": said[-1]["text"]}
        state = {"is": "waiting", "turn": "1", "on": [wish]}
    facts = dict.fromkeys(("model", "effort", "tokens", "context", "agents", "commands"))
    facts |= {name: product[name] for name in ("model", "asked", "steered") if name in product}
    return {
        "is": "seen", "thread": "thread-7", "state": state, "facts": facts, "lines": lines[place:to],
        "missing": "nothing", "next": str(to), "last": not alive and to == len(lines),
    }


def look():
    if product.get("blind"):
        return {"is": "unseen", "why": "It is dark"}
    end = time.monotonic() + ask["wait"] / 1000
    while True:
        now = picture()
        if now["lines"] or now["last"] or time.monotonic() > end:
            return now
        time.sleep(0.05)


def stop():
    if product.get("mute"):
        sys.exit(3)
    if not (files / "notes.json").exists() or not notes()["agent"]:
        return {"left": "nothing"}
    while lives():
        os.killpg(notes()["agent"], signal.SIGKILL)
        time.sleep(0.02)
    is_sure = product["proves"] == "yes" and not product.get("unsure")
    return {"left": "nothing"} if is_sure else UNKNOWN


print(json.dumps({"call": ask["call"], **globals()[ask["call"]]()}), flush=True)
"#;

/// The phase Implement as the lists have it.
fn phase_line(task: &Value) -> &Value {
    let mut phases = task["phases"].as_array().unwrap().iter();
    phases.find(|one| one["name"] == "Implement").unwrap()
}

const NOBODY_KNOWS: &str = "Nobody can confirm whether the agent of this run has ended";

const WORKS: &str = r#"
call get_brief {}
say I read the brief.
write quiet.txt From 22 to 7 nothing rings.
call save_progress {"note": "Written"}
call finish_phase {"summary": "Quiet at night", "gaps": []}
say I am done.
finish
"#;

fn behaves(place: &Place, product: &Value) {
    fs::write(place.path("product.json"), product.to_string()).unwrap();
}

/// Attaches the plugin, and the owner agrees to it and confirms its account.
struct Workshop {
    place: Place,
    host: Orchard,
    account: String,
}

impl Workshop {
    fn new(proves: &str, script: &str) -> Self {
        Self::like(&json!({ "proves": proves }), script)
    }

    fn like(product: &Value, script: &str) -> Self {
        let place = Place::new();
        place.script("implement", script);
        let folder = place.path("runners/workshop");
        fs::create_dir_all(&folder).unwrap();
        let program = PLUGIN
            .replace("\"PLACE\"", &format!("{:?}", place.path("")))
            .replace(
                "\"ORCHARD\"",
                &format!("{:?}", own(env!("CARGO_BIN_EXE_orchard"))),
            );
        fs::write(folder.join("plugin.py"), program).unwrap();
        let manifest = json!({
            "format": 1, "name": "workshop", "version": "1.0.0", "description": "For tests.",
            "command": ["python3", "-B", "./plugin.py"], "environment": [],
        });
        fs::write(folder.join("runner.json"), manifest.to_string()).unwrap();
        behaves(&place, product);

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
        self.host.choose(&mut body, &self.account);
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

    /// How long after the news that the agent ended the Host made its next such call, by the times that
    /// the Host and the plugin wrote down. It changes nothing how late this test comes to ask.
    fn called_after(&self, parting: &str, call: &str) -> Duration {
        let at = format!(
            "SELECT '' || CAST(unixepoch(at, 'subsec') * 1000 AS INTEGER) FROM log_lines
            WHERE text='{parting}' ORDER BY at"
        );
        let at: u64 = self.place.rows(&at)[0].parse().unwrap();
        let when = fs::read_to_string(self.place.path("when")).unwrap();
        let mut times = (when.lines().filter_map(|line| line.split_once(' ')))
            .filter(|(its, _)| *its == call)
            .map(|(_, time)| time.parse::<u64>().unwrap());
        let next = times.find(|time| *time > at);
        Duration::from_millis(next.expect("it calls once more") - at)
    }

    /// What the task says about Orchard not seeing the agent.
    fn unseen(&self, task: &str) -> Value {
        phase_line(&self.host.task(task))["unseen"].clone()
    }

    fn until_unseen(&self, task: &str, is: impl Fn(&Value) -> bool) -> Value {
        let began = Instant::now();
        loop {
            let unseen = self.unseen(task);
            if is(&unseen) {
                return unseen;
            }
            assert!(
                began.elapsed().as_secs() < 40,
                "{unseen}\n{}",
                self.log(task)
            );
            std::thread::sleep(Duration::from_millis(50));
        }
    }

    /// The same from the list of all tasks and from the one of the project.
    fn lists_unseen(&self, task: &str) -> Value {
        let project = self.host.task(task)["projectId"].clone();
        let of = |path: &str| {
            let tasks = self.host.get(path);
            let mut tasks = tasks.as_array().unwrap().iter();
            phase_line(tasks.find(|one| one["id"] == *task).unwrap())["unseen"].clone()
        };
        let all = of("/api/tasks");
        assert_eq!(all, of(&format!("/api/projects/{}/tasks", text(&project))));
        all
    }

    /// What of the task needs the owner.
    fn asks_about(&self, task: &str) -> Value {
        let inbox = self.host.get("/api/inbox");
        let items = inbox["items"].as_array().unwrap().iter();
        let asks = items.filter(|one| one["taskId"] == *task && one["section"] == "needs_you");
        asks.cloned().collect()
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
        let number = &self.shown()["risk"]["number"];
        let body = json!({ "accept": accept, "number": number });
        self.host.tap(&path, &body)
    }

    /// The owner looked for the agent that `shown` is about, and says so.
    fn looked(&self, shown: &Value) -> (String, Value) {
        let run = json!({ "phaseId": shown["phaseId"], "generation": shown["generation"] });
        (
            format!("/api/accounts/{}/lost", self.account),
            json!({ "run": run }),
        )
    }

    /// Nobody knows how the only agent so far ended, or whether. Orchard says that everywhere, starts no
    /// other one beside it, and names what the owner can do. Returns what stands beside the account.
    fn until_lost(&self, task: &str) -> Value {
        let says = |part: &Value| {
            let why = part["run"]["detail"].as_str();
            why.is_some_and(|why| why.contains(NOBODY_KNOWS))
        };
        let view = self.host.until(task, "Implement", says);
        let implement = phase(&view, "Implement");
        let run = &implement["run"];
        assert_eq!(
            (&run["closing"], &run["generation"]),
            (&json!(true), &json!(1))
        );
        let why = text(&run["detail"]);
        assert_eq!(why.matches(NOBODY_KNOWS).count(), 1, "{why}");
        assert!(
            why.contains("until you looked and said so on the Agents and plans page"),
            "{why}"
        );
        let news = self.asks_about(task).to_string();
        assert!(news.contains(NOBODY_KNOWS), "{news}");
        // The Host writes this line right after the detail.
        self.until_said(task, "First look in Workshop and in the list of programs");
        let log = self.log(task);
        assert!(log.contains(NOBODY_KNOWS), "{log}");

        let (path, mut body) = resume(&view, "Implement");
        self.host.choose(&mut body, &self.account);
        let (status, why) = self.host.refused(&path, &body);
        assert_eq!(status, 422, "{why}");
        assert!(why.contains("has not confirmed yet"), "{why}");
        assert_eq!(self.starts(), 1);
        let lost = self.shown()["lost"].clone();
        let says = text(&lost["says"]);
        let named = "The start of Implement of \"Quiet hours\" broke off";
        assert!(
            says.starts_with(named) && says.contains("First look in Workshop"),
            "{says}"
        );
        lost
    }

    fn stop_tap(&self, task: &str) -> (String, Value) {
        let view = self.host.task(task);
        let view = phase(&view, "Implement");
        let path = format!("/api/phases/{}/stop", text(&view["id"]));
        (path, json!({ "generation": view["run"]["generation"] }))
    }

    fn plugin(&self) -> Value {
        self.host.get("/api/plugins")["attached"][0].clone()
    }

    fn agree(&self, plugin: &Value) {
        let needs = json!({ "needs": plugin["needs"] });
        self.host.tap("/api/plugins/workshop/agree", &needs);
    }

    /// Where the owner takes back their yes to the plugin or to its account, and what the page sends
    /// for that now.
    fn take_back_tap(&self, plugin: bool) -> (String, Value) {
        let (path, at) = match plugin {
            true => (
                "/api/plugins/workshop".into(),
                self.plugin()["yesAt"].clone(),
            ),
            false => {
                let path = format!("/api/accounts/{}", self.account);
                (path, self.shown()["confirmedAt"].clone())
            }
        };
        let there = self.host.get(&format!("{path}/at-work"));
        let stops = there
            .as_array()
            .unwrap()
            .iter()
            .map(|one| json!({ "phaseId": one["phaseId"], "generation": one["generation"] }));
        let body = json!({ "at": at, "stops": stops.collect::<Vec<_>>() });
        (format!("{path}/take-back"), body)
    }

    /// What the plugin was asked since the last time.
    fn calls(&self) -> Vec<String> {
        let calls = self.place.path("calls");
        let all = fs::read_to_string(&calls).unwrap_or_default();
        fs::write(calls, "").unwrap();
        all.lines().map(String::from).collect()
    }

    /// The program of the only agent so far.
    fn agent(&self) -> String {
        self.notes()["agent"].to_string()
    }

    /// What the plugin noted about the only run so far.
    fn notes(&self) -> Value {
        let notes = self.place.data().join("private/plugin-notes");
        let run = fs::read_dir(notes).unwrap().next().unwrap().unwrap();
        let notes = fs::read(run.path().join("notes.json")).unwrap();
        serde_json::from_slice(&notes).unwrap()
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
    let parting = "It left the workshop.";
    let product = json!({ "proves": "yes", "parting": parting });
    let mut shop = Workshop::like(&product, WORKS);
    shop.host.stop();
    shop.host = Orchard::start_as(&shop.place, REAL_LIMITS);
    let is_ready = |plugin: &Value| !plugin["accounts"][0].is_null();
    plugin_when(&shop.host, "described", is_ready);
    assert!(shop.shown()["why"].is_null(), "{:#}", shop.shown());
    assert!(shop.shown()["risk"].is_null(), "it proves its end");
    let task = shop.begin();
    let done = shop.host.until_checked(&task, "Implement");
    assert_eq!(phase(&done, "Implement")["status"], "result");
    // The owner approves that the next phase starts there too, for what they confirmed about it.
    let mut ask = json!({
        "accountId": shop.account, "phases": seen_phases(&done, &["Verify"]), "publication": 1,
        "newest": 1, "plan": done["plan"]["version"], "before": { "number": 0, "holds": false },
        "signedIn": "somebody else", "startsFrom": shop.host.starts_from(&done),
    });
    let path = format!("/api/tasks/{task}/start-by-itself");
    assert_eq!(shop.host.refused(&path, &ask).0, 409);
    shop.host.choose(&mut ask, &shop.account);
    shop.host.tap(&path, &ask);
    let budget = json!({ "budget": "no_limit", "was": "not_set", "later": true });
    let account = &shop.account;
    shop.host
        .tap(&format!("/api/accounts/{account}/budget"), &budget);
    // Its lines come about once a second, so they can be later than its result.
    shop.until_said(&task, parting);
    shop.host.accept(&task, "Implement", false);
    shop.until_clean();
    let stopped = shop.called_after(parting, "stop");
    assert!(
        stopped.as_secs() >= 4,
        "no time for a last call: {stopped:?}"
    );
    // Nothing follows now, and each line is there once.
    let log = shop.log(&task);
    assert_eq!(log.matches("I read the brief.").count(), 1, "{log}");
    assert_eq!(log.matches("I am done.").count(), 1, "{log}");
    assert!(!log.contains("may be missing"), "{log}");
    has_no_token(&log);
    // Nobody tapped again.
    shop.host.until_status(&task, "Verify", "result");
    let began = shop.called_after(parting, "go");
    assert!(began > stopped, "it began beside the last calls: {began:?}");
    assert_eq!(shop.starts(), 2);
    shop.host.stop();
}

/// The approval of a design is the owner's yes to each run that it names, on a Claude plan too. So what
/// stands beside the account must not promise a tap before each.
#[test]
fn what_the_page_says_about_a_claude_plan_is_what_happens() {
    let shop = Workshop::like(&json!({ "proves": "yes", "pays": "claude_plan" }), WORKS);
    let pays = shop.shown()["pays"].clone();
    assert_eq!(
        pays,
        "The plugin says: your Claude plan, within its limits. It runs only what you start, \
         approve or answer."
    );
    let budget = json!({ "budget": "no_limit", "was": "not_set", "later": true });
    let path = format!("/api/accounts/{}/budget", shop.account);
    shop.host.tap(&path, &budget);
    let project = shop.host.add_project(&shop.place);
    let task = shop.host.add_task(&project, "Quiet hours");
    let shown = shop.host.task(&task);
    let mut starts = json!({
        "accountId": shop.account, "publication": 1, "newest": 1,
        "phases": seen_phases(&shown, &["Implement", "Verify"]),
        "plan": shown["plan"]["version"], "before": { "number": 0, "holds": false },
        "startsFrom": shop.host.starts_from(&shown),
    });
    shop.host.choose(&mut starts, &shop.account);
    let path = format!("/api/tasks/{task}/start-by-itself");
    shop.host.tap(&path, &starts);
    for (name, ran) in [("Implement", 1), ("Verify", 2)] {
        shop.host.until_status(&task, name, "result");
        assert_eq!(shop.starts(), ran, "{name}");
        shop.host.accept(&task, name, true);
    }
    // It names no other phase, so there the owner starts the next one.
    std::thread::sleep(Duration::from_secs(1));
    let shown = shop.host.task(&task);
    assert_eq!(phase(&shown, "Review")["status"], "ready");
    assert_eq!(shop.starts(), 2);
    shop.host.stop();
}

#[test]
fn a_run_through_a_plugin_does_not_end_without_its_brief() {
    let shop = Workshop::new("yes", "hang\n");
    let task = shop.begin();
    let view = shop.host.until_status(&task, "Implement", "working");
    let done = json!({ "summary": "Done", "gaps": [] });
    ends_only_with_its_brief(
        &shop.place,
        phase(&view, "Implement"),
        "finish_phase",
        &done,
    );
    shop.host.until_status(&task, "Implement", "result");
    shop.host.stop();
}

/// An update is a new build beside the old one, or a folder with another name.
#[test]
fn a_build_and_a_plugin_that_moved_keep_what_is_theirs_and_say_what_is_not() {
    let mut shop = Workshop::new("yes", WORKS);
    let before = shop.place.path("runners/workshop");
    let before = before.canonicalize().unwrap();
    shop.host.stop();
    fs::rename(&before, shop.place.path("runners/newer")).unwrap();

    let moved = shop.place.path("moved");
    let program = moved.join("target/debug/orchard");
    fs::create_dir_all(program.parent().unwrap()).unwrap();
    written_program::copy_program(&own(env!("CARGO_BIN_EXE_orchard")), &program);
    for part in ["packs", "extensions"] {
        let from = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../..")
            .join(part);
        let copied = Command::new("cp").arg("-R").args([&from, &moved]).status();
        assert!(copied.unwrap().success());
    }
    let pack = moved.join("packs/engineering/pack.json");
    let mut words: Value = serde_json::from_slice(&fs::read(&pack).unwrap()).unwrap();
    words["description"] = "The pack of the build that moved.".into();
    fs::write(&pack, words.to_string()).unwrap();

    shop.host = Orchard::start_build(&program, &shop.place, None);
    let packs = shop.host.get("/api/packs").to_string();
    assert!(
        packs.contains("The pack of the build that moved."),
        "{packs}"
    );
    // Its checks run with the extension beside it.
    let project = shop.host.add_project(&shop.place);
    let task = shop.host.add_task(&project, "Quiet hours");
    shop.host.start_phase(&task, "Implement");
    let done = shop.host.until_checked(&task, "Implement");
    assert_eq!(phase(&done, "Implement")["status"], "result");

    // The plugin is another one now. It has no sign-in and no yes, and the page says why.
    let plugin = plugin_when(&shop.host, "attached", |plugin| !plugin.is_null());
    assert_eq!(plugin["id"], "workshop-2");
    assert!(plugin["agreedAt"].is_null());
    let why = format!(
        "This is not the workshop from {}, and it does not get the sign-in of that one. Connect it \
         again, or start Orchard with that folder after --runner.",
        before.display()
    );
    assert_eq!(plugin["changed"], json!([why]));
    let why = shop.shown()["why"].to_string();
    let now = shop.place.path("runners/newer").canonicalize().unwrap();
    for part in [
        format!("belongs to the workshop from {}.", before.display()),
        format!("the workshop from {} now", now.display()),
        "Agree to it on the Agents and plans page, sign it in".into(),
    ] {
        assert!(why.contains(&part), "{why}");
    }
    shop.host.tap(
        "/api/plugins/workshop-2/agree",
        &json!({ "needs": plugin["needs"] }),
    );
    let plugin = plugin_when(&shop.host, "agreed", |one| one["agreedAt"].is_string());
    assert_eq!(plugin["changed"], json!([]));
    shop.host.stop();
}

/// The one that it was asked for is not said to have worked, and a change on the way is kept.
#[test]
fn the_models_that_a_plugin_names_are_kept_and_told_to_the_next_agent() {
    let mut shop = Workshop::new("yes", "hang\n");
    let models = |task: &Value| phase(task, "Implement")["run"]["models"].clone();
    let task = shop.begin();
    let named_until = |shop: &Workshop, product: Value, expected: Value| {
        behaves(&shop.place, &product);
        shop.host.until(&task, "Implement", |phase| {
            phase["run"]["models"] == expected
        });
    };
    named_until(&shop, json!({ "proves": "yes" }), json!([]));
    let asked = json!({ "name": "gpt-one", "answered": false });
    let one = json!({ "name": "gpt-one", "answered": true });
    let two = json!({ "name": "gpt-two", "answered": true });
    named_until(
        &shop,
        json!({ "proves": "yes", "asked": "gpt-one" }),
        json!([asked]),
    );
    named_until(
        &shop,
        json!({ "proves": "yes", "asked": "gpt-one", "model": "gpt-one" }),
        json!([asked, one]),
    );
    let last = json!({ "proves": "yes", "model": "gpt-two" });
    named_until(&shop, last, json!([asked, one, two]));

    // They are kept, and named to whoever works on this result.
    let (path, stop) = shop.stop_tap(&task);
    shop.host.tap(&path, &stop);
    shop.until_clean();
    shop.host.stop();
    shop.host = Orchard::start(&shop.place);
    let kept = shop.host.task(&task);
    assert_eq!(models(&kept), json!([asked, one, two]));
    shop.host.stop();
}

#[test]
fn a_brief_says_which_model_a_plugin_named_for_the_work_before() {
    let shop = Workshop::new("yes", WORKS);
    behaves(&shop.place, &json!({ "proves": "yes", "asked": "gpt-one" }));
    let task = shop.begin();
    let done = shop.host.until_checked(&task, "Implement");
    assert_eq!(phase(&done, "Implement")["status"], "result");
    shop.host.accept(&task, "Implement", false);
    shop.until_clean();
    shop.place.script("implement", "hang\n");
    let next = shop.on_it(start(&shop.host.task(&task), "Verify"));
    let brief = call(&shop.place, phase(&next, "Verify"), "get_brief", &json!({})).unwrap();
    let by = &brief["earlier"][0]["by"];
    assert_eq!(
        by["model"],
        "It was asked for gpt-one, and did not say which one answered."
    );
    // Who pays says nothing about the tool.
    assert_eq!(by["tool"], "Unknown. A plugin ran it.");
    shop.host.stop();
}

#[test]
fn a_review_through_a_plugin_needs_its_word_too() {
    let shop = Workshop::new("yes", WORKS);
    let task = shop.begin();
    let read = "call finish_phase {\"summary\": \"Read it\", \"gaps\": []}\n";
    let word = read.replace("[]", "[], \"review\": \"clear\"");
    for (name, next) in [("Implement", read), ("Verify", &format!("{read}{word}"))] {
        shop.host.until_status(&task, name, "result");
        // Or a check moves on between the look and the tap, and Orchard refuses the tap.
        shop.host.until_checked(&task, name);
        let accepted = shop.host.accept(&task, name, true);
        shop.until_clean();
        // This plugin plays the same script in each phase.
        shop.place.script("implement", &format!("{next}finish\n"));
        let after = if name == "Implement" {
            "Verify"
        } else {
            "Review"
        };
        shop.on_it(start(&accepted, after));
    }
    let done = shop.host.until_status(&task, "Review", "result");
    let review = phase(&done, "Review");
    let expected = json!({ "word": "clear", "generation": 1 });
    assert_eq!(review["result"]["review"], expected);
    shop.until_clean();
    let log = shop.host.log_text(review);
    assert!(log.contains("`review` is missing"), "{log}");
    shop.host.stop();
}

/// What the owner writes when they send a result back is the next worker's order. It gets all of it
/// before it can finish, and before the results of checks.
#[test]
fn a_note_on_a_returned_result_reaches_the_next_worker_whole() {
    let script = r#"
write quiet.txt TODO say when.
call finish_phase {"summary": "Quiet at night", "gaps": []}
finish

== run 2
call get_brief {}
call finish_phase {"summary": "Quiet at night", "gaps": []}
call take_messages {}
hang
"#;
    let shop = Workshop::new("yes", script);
    let task = shop.begin();
    let done = shop.host.until_checked(&task, "Implement");
    let (path, mut back) = decide(&done, "Implement", "send_back");
    let points = (1..=400).map(|n| format!("{n}. Ring at {n} \u{2026} \"loud\".\n"));
    let note = format!("Two things.\n\n{}The end.", points.collect::<String>());
    back["note"] = note.as_str().into();
    shop.host.tap(&path, &back);
    shop.until_clean();
    let view = shop.host.until_status(&task, "Implement", "continue");
    shop.on_it(resume(&view, "Implement"));

    shop.until_said(&task, "orchard take_messages: ");
    let log = shop.log(&task);
    let refused = log.find("A message came for you that you have not read");
    assert!(refused < log.find("orchard take_messages: "), "{log}");
    assert!(refused.is_some(), "{log}");
    let view = shop.host.task(&task);
    let told = call(
        &shop.place,
        phase(&view, "Implement"),
        "take_messages",
        &json!({}),
    )
    .unwrap();
    let told = told["messages"].as_array().unwrap();
    let kinds: Vec<_> = told.iter().map(|m| text(&m["kind"])).collect();
    assert_eq!(kinds, ["note", "check", "check"], "checks are older");
    assert_eq!(told[0]["text"], *note);
    shop.host.stop();
}

/// Orchard cannot set how much of an answer the tool behind a plugin passes on. One that cuts the
/// middle out keeps the end, so only parts that nobody cuts show the agent that there is more.
#[test]
fn an_agent_behind_a_plugin_gets_a_long_brief_in_parts_and_cannot_finish_before_the_last() {
    let shop = Workshop::new("yes", "hang\n");
    let line = "Between 22 and 7 nothing rings.\n";
    let design = format!(
        "# Quiet hours\n\n{}\nlast-code",
        line.repeat(20_000 / line.len())
    );
    let project = shop.host.add_project(&shop.place);
    let task = (shop.host).add_task_of(&project, "Quiet hours", BUILD_A_CHANGE, &design);
    shop.on_it(start(&shop.host.task(&task), "Implement"));
    let view = shop.host.until_status(&task, "Implement", "working");
    let build = phase(&view, "Implement");
    let say = |tool: &str, given: Value| told(&shop.place, build, tool, &given);
    let finish = || say("finish_phase", json!({ "summary": "Done", "gaps": [] }));

    let first = say("get_brief", json!({})).unwrap();
    for needed in [
        "At night nothing rings.",
        "\"purpose\"",
        "\"proof\"",
        "\"readOnly\"",
    ] {
        assert!(first.contains(needed), "{needed}");
    }
    assert!(!first.contains("last-code"));
    let (mut brief, mut part, mut said) = (String::new(), 1, first);
    let of = loop {
        assert!(said.len() < 20_000, "{}", said.len());
        let (text, end) = said.rsplit_once("\n\n").unwrap();
        brief += text;
        let Some(of) = end.strip_prefix(&format!("This was only part {part} of ")) else {
            break part;
        };
        assert!(of.contains(&format!("`part`: {}", part + 1)), "{of}");
        let why = finish().unwrap_err();
        let missing = format!(
            "You have not read all of get_brief, so nothing was saved. Call \
             get_brief with `part`: {}",
            part + 1
        );
        assert!(why.starts_with(&missing), "{why}");
        part += 1;
        said = say("get_brief", json!({ "part": part })).unwrap();
    };
    assert!(of > 1);
    let brief: Value = serde_json::from_str(&brief).unwrap();
    assert_eq!(brief["design"]["text"], design);
    finish().unwrap();
    shop.host.until_status(&task, "Implement", "result");
    shop.host.stop();
}

/// Without a list the owner has to know the name of a model by heart.
#[test]
fn a_plugin_is_asked_for_its_models_when_the_owner_looks_and_its_list_forbids_nothing() {
    let model = |name: &str, title: Value, efforts: Value| json!({ "name": name, "title": title, "efforts": efforts });
    let long = "x".repeat(200);
    let offers =
        |models: Value, all: bool| json!({ "proves": "yes", "models": models, "all": all });
    let some = [
        model("large", json!("Large"), json!(["low", "high"])),
        model("small", json!("small"), json!([])),
        model("odd", json!(long), Value::Null),
    ];
    let shop = Workshop::like(&offers(json!(some), false), "call get_brief {}\nhang\n");
    let path = format!("/api/accounts/{}/models", shop.account);
    let listed = || {
        let asked = fs::read_to_string(shop.place.path("listed"));
        asked.unwrap_or_default().lines().count()
    };
    let project = shop.host.add_project(&shop.place);
    let task = shop.host.add_task(&project, "Quiet hours");
    shop.host.get("/api/accounts");
    assert_eq!(listed(), 0, "nobody looked at the choice yet");

    let told = json!({ "cutBy": "Workshop", "models": [
        { "name": "large", "title": "Large", "efforts": ["low", "high"] },
        { "name": "small", "efforts": [] },
        { "name": "odd", "title": "x".repeat(80) },
    ] });
    // The page reads it again after each change. That asks the plugin nothing.
    for _ in 0..3 {
        assert_eq!(shop.host.get(&path), told);
    }
    assert_eq!(listed(), 1);

    let (start, mut body) = start(&shop.host.task(&task), "Implement");
    body["asks"] = json!({ "model": "not-in-the-list", "effort": "medium" });
    shop.on_it((start, body));
    shop.until_said(&task, "get_brief");
    let asked = &shop.notes()["ask"];
    assert_eq!(
        (&asked["model"], &asked["effort"]),
        (&json!("not-in-the-list"), &json!("medium"))
    );
    assert_eq!(listed(), 1, "a start does not look at the list");

    // The owner asks the plugin about itself, so the list is asked for anew when they look at it.
    let look_again = |product: &Value| {
        behaves(&shop.place, product);
        let ask = format!("/api/accounts/{}/ask", shop.account);
        shop.host.tap(&ask, &json!({}));
        shop.host.get(&path)
    };
    let whole = look_again(&offers(json!([some[1]]), true));
    assert_eq!(
        whole,
        json!({ "models": [{ "name": "small", "efforts": [] }] })
    );
    for (wrong, why) in [
        (json!([some[0], some[0]]), "Two models share a name"),
        (
            json!([model("two words", Value::Null, Value::Null)]),
            "Orchard cannot read its answer",
        ),
        (json!(vec![&some[1]; 101]), "Orchard cannot read its answer"),
        (json!([]), "It says: The Workshop is dark."),
    ] {
        let told = look_again(&offers(wrong, true));
        assert_eq!(told["models"], json!([]));
        let said = text(&told["why"]);
        assert!(
            said.starts_with("The plugin workshop did not say which models it has."),
            "{said}"
        );
        assert!(said.contains(why), "{said}");
    }
    shop.host.stop();

    let older = Workshop::new("yes", WORKS);
    let told = older
        .host
        .get(&format!("/api/accounts/{}/models", older.account));
    let why = "Its plugin does not tell Orchard which models it has.";
    assert_eq!(told, json!({ "models": [], "why": why }));
    older.host.stop();
}

/// Only the owner who looks at the choice waits for it. Work starts and stops as ever.
#[test]
fn a_plugin_that_hangs_or_dies_over_its_models_holds_up_no_run() {
    let some = |name: &str| json!([{ "name": name, "title": null, "efforts": null }]);
    let product =
        |models: Value, takes: u32| json!({ "proves": "yes", "models": models, "takes": takes });
    let shop = Workshop::like(&product(json!("dies"), 0), "call get_brief {}\nhang\n");
    let path = format!("/api/accounts/{}/models", shop.account);
    let ask = format!("/api/accounts/{}/ask", shop.account);
    let listed = || fs::read_to_string(shop.place.path("listed")).unwrap_or_default();
    let until_asked = |times: usize| {
        let began = Instant::now();
        while listed().lines().count() < times {
            assert!(began.elapsed().as_secs() < 20, "nobody asked it");
            std::thread::sleep(Duration::from_millis(20));
        }
    };
    let why = |told: &Value| {
        assert_eq!(told["models"], json!([]));
        text(&told["why"]).to_owned()
    };
    let died = why(&shop.host.get(&path));
    assert!(
        died.contains("did not say which models it has. It ended with exit status: 3"),
        "{died}"
    );

    // The owner asks the plugin about itself while it still thinks. What it says then is old.
    behaves(&shop.place, &product(some("old"), 3));
    shop.host.tap(&ask, &json!({}));
    std::thread::scope(|scope| {
        let old = scope.spawn(|| shop.host.get(&path));
        until_asked(2);
        behaves(&shop.place, &product(some("new"), 0));
        shop.host.tap(&ask, &json!({}));
        assert!(!old.is_finished(), "it came too soon to show anything");
        assert_eq!(old.join().unwrap()["models"][0]["name"], "old");
    });
    assert_eq!(shop.host.get(&path)["models"][0]["name"], "new");

    behaves(&shop.place, &product(some("never"), 600));
    shop.host.tap(&ask, &json!({}));
    std::thread::scope(|scope| {
        let hangs = scope.spawn(|| shop.host.get(&path));
        until_asked(4);
        let task = shop.begin();
        shop.until_said(&task, "get_brief");
        let (stop, body) = shop.stop_tap(&task);
        shop.host.tap(&stop, &body);
        shop.host.until_status(&task, "Implement", "stopped");
        shop.until_clean();
        assert!(!hangs.is_finished(), "the run waited for the list");
        let hung = why(&hangs.join().unwrap());
        assert!(hung.contains("It took too long."), "{hung}");
    });
    assert!(!lives(listed().lines().last().unwrap()), "it still runs");
    shop.host.stop();
}

/// The shell of a product knows nothing of what the project pins.
#[test]
fn the_brief_of_a_run_through_a_plugin_says_where_the_programs_are() {
    let shop = Workshop::new("yes", "call get_brief {}\nhang\n");
    let project = shop.host.add_project(&shop.place);
    shop.place
        .add_to_main("mise.toml", "[tools]\nnode = \"0.0.1\"\n");
    let task = shop.begin_in(&project);
    let view = shop.host.task(&task);
    let brief = call(
        &shop.place,
        phase(&view, "Implement"),
        "get_brief",
        &json!({}),
    )
    .unwrap();
    let commands = &brief["commands"];
    assert!(
        text(&commands["triedIn"]).contains("run in Workshop"),
        "{commands:#}"
    );
    let missing = "node 0.0.1: the project pins it, but it is not installed here";
    assert_eq!(commands["doNotRun"], json!([missing]));
    shop.host.stop();
}

/// The worker asked and its thread is closed, but nobody can prove its end. The answer waits for that,
/// and only the owner can end the wait.
#[test]
fn an_answer_says_that_it_waits_for_an_end_that_nobody_confirmed() {
    let mut shop = Workshop::new("no", ASKS);
    shop.host.stop();
    shop.host = Orchard::start_as(&shop.place, REAL_LIMITS);
    let is_ready = |plugin: &Value| !plugin["accounts"][0].is_null();
    plugin_when(&shop.host, "described", is_ready);
    let project = shop.host.add_project(&shop.place);
    let task = shop.begin_in(&project);
    let asks = shop.host.until_status(&task, "Implement", "asks");
    shop.until_said(&task, "You can accept that once for its account");
    let works = WORKS.replace(
        "call finish_phase",
        "call take_messages {}\ncall finish_phase",
    );
    shop.place.script("implement", &works);
    let (path, mut body) = answer_and_go_on(&shop.host, &asks);
    body["continues"]["signedIn"] = shop.host.signed_in(&shop.account);
    let shown = shop.host.tap(&path, &body);
    let stuck = |task: &Value| phase(task, "Implement")["goesOn"]["stuck"].clone();
    assert_eq!(stuck(&shown), Value::Null, "Orchard may only need a moment");

    let began = Instant::now();
    while stuck(&shop.host.task(&task)).is_null() {
        assert!(began.elapsed().as_secs() < 40, "it waits without a word");
        std::thread::sleep(Duration::from_millis(100));
    }
    let shown = shop.host.task(&task);
    let why = stuck(&shown);
    assert!(text(&why).contains("not confirmed yet"), "{why}");
    let inbox = shop.host.get("/api/inbox")["items"].clone();
    let mut inbox = inbox.as_array().unwrap().iter();
    let row = inbox.find(|item| item["taskId"] == task).unwrap();
    assert_eq!(
        (&row["section"], &row["detail"]),
        (&json!("needs_you"), &why)
    );
    // Every change lets Orchard try again. The tool can do nothing about it, so it hears of none.
    shop.calls();
    for _ in 0..4 {
        shop.host.add_task(&project, "Something else");
        std::thread::sleep(Duration::from_millis(300));
    }
    let calls = shop.calls();
    let asked = calls.iter().filter(|call| *call == "describe").count();
    assert!(asked < 2, "{calls:?}");
    assert_eq!(shop.starts(), 1);

    shop.accept_risk(true);
    let shown = shop.host.until_status(&task, "Implement", "result");
    assert_eq!(phase(&shown, "Implement")["run"]["generation"], 2);
    shop.host.stop();
}

/// One tap answers, and the same agent goes on. The page says so while a pause holds that back. It is for
/// whoever the owner confirmed, and nobody else.
#[test]
fn an_answer_through_a_plugin_goes_on_only_for_whom_the_owner_confirmed() {
    let mut shop = Workshop::new("yes", ASKS);
    shop.host.stop();
    shop.host = Orchard::start_as(&shop.place, REAL_LIMITS);
    let is_ready = |plugin: &Value| !plugin["accounts"][0].is_null();
    plugin_when(&shop.host, "described", is_ready);
    let project = shop.host.add_project(&shop.place);
    let tasks = ["The same one", "Another one"].map(|_| {
        let task = shop.begin_in(&project);
        shop.host.until_status(&task, "Implement", "asks");
        shop.until_clean();
        task
    });
    let works = WORKS.replace(
        "call finish_phase",
        "call take_messages {}\ncall finish_phase",
    );
    shop.place.script("implement", &works);
    let pause = format!("/api/projects/{project}/pause");
    let go_on = format!("/api/projects/{project}/go-on");
    // The number of the pause, and what the page says will start after it.
    let answer = |task: &str| {
        let newest = shop.host.get(&pause)["newest"].clone();
        let paused = shop.host.tap(&pause, &json!({ "newest": newest }));
        let number = paused["paused"]["number"].clone();
        let asks = shop.host.task(task);
        let (path, mut body) = answer_and_go_on(&shop.host, &asks);
        body["continues"]["signedIn"] = shop.host.signed_in(&shop.account);
        body["continues"]["pause"] = number.clone();
        body["continues"]["pace"] = asks["pace"].clone();
        shop.host.tap(&path, &body);
        number
    };
    let held = || {
        let starts = shop.host.get(&pause)["starts"].clone();
        assert_eq!(starts.as_array().unwrap().len(), 1, "{starts:#}");
        starts[0].clone()
    };
    let ends = |number: &Value, one: &Value| {
        let one = json!({ "phaseId": one["phaseId"], "approval": one["approval"] });
        let body = json!({ "pause": number, "starts": [one] });
        shop.host.tap(&go_on, &body);
    };

    let [same, other] = &tasks;
    let number = answer(same);
    let one = held();
    assert_eq!(one["detail"], Value::Null, "nothing is in its way");
    ends(&number, &one);
    let shown = shop.host.until_status(same, "Implement", "result");
    assert_eq!(phase(&shown, "Implement")["run"]["generation"], 2);
    assert_eq!(shop.starts(), 3);
    shop.until_clean();

    let number = answer(other);
    behaves(
        &shop.place,
        &json!({ "proves": "yes", "about": "Mallory pays." }),
    );
    let ask = format!("/api/accounts/{}/ask", shop.account);
    shop.host.tap(&ask, &json!({}));
    let is_other = |plugin: &Value| !plugin["accounts"][0]["changed"].is_null();
    let now = plugin_when(&shop.host, "another one", is_other)["accounts"][0].clone();
    let confirm = json!({ "theirs": now["theirs"], "shown": now["shown"] });
    shop.host.tap("/api/plugins/workshop/accounts", &confirm);
    let one = held();
    let why = text(&one["detail"]);
    assert!(why.starts_with("Another person is signed in to"), "{why}");
    ends(&number, &one);
    let began = Instant::now();
    while phase(&shop.host.task(other), "Implement")["goesOn"]["holds"] != false {
        assert!(began.elapsed().as_secs() < 40, "it still waits to go on");
        std::thread::sleep(Duration::from_millis(100));
    }
    let shown = shop.host.task(other);
    assert_eq!(phase(&shown, "Implement")["status"], "continue");
    assert_eq!(shop.starts(), 3, "the owner taps again first");
    shop.host.stop();
}

/// As with T3 Code: its thread is closed, and nobody can prove that nothing got away.
#[test]
fn an_end_that_nobody_can_prove_counts_once_the_owner_accepted_that() {
    let mut shop = Workshop::new("no", WORKS);
    shop.host.stop();
    shop.host = Orchard::start_as(&shop.place, REAL_LIMITS);
    let is_ready = |plugin: &Value| !plugin["accounts"][0].is_null();
    plugin_when(&shop.host, "described", is_ready);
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
    // The result can be accepted, but no other agent of this task joins one that may still work.
    shop.host.until_checked(&task, "Implement");
    shop.host.accept(&task, "Implement", false);
    let next = shop.host.task(&task);
    let why = text(&phase(&next, "Verify")["handoffBlocked"]);
    assert!(why.contains("may still be working"), "{why}");
    let (path, mut verify) = start(&next, "Verify");
    shop.host.choose(&mut verify, &shop.account);
    let (status, why) = shop.host.refused(&path, &verify);
    assert_eq!(status, 422);
    assert!(why.contains("accept that once for its account"), "{why}");

    // The way out stays, also if the plugin promises a proof by now or has another account.
    behaves(
        &shop.place,
        &json!({ "proves": "yes", "unsure": true, "gone": true }),
    );
    plugin_when(&shop.host, "gone", |plugin| plugin["accounts"] == json!([]));
    let risk = shop.shown()["risk"].clone();
    assert!(text(&risk["says"]).contains("can't prove"), "{risk:#}");
    behaves(&shop.place, &json!({ "proves": "no" }));

    // The yes counts for the one that waits, and at once. Right after a try, the next one is far away.
    shop.calls();
    let tries = Instant::now();
    while !shop.calls().contains(&"stop".into()) {
        assert!(tries.elapsed().as_secs() < 40, "it never tried again");
        std::thread::sleep(Duration::from_millis(50));
    }
    let accepted = shop.accept_risk(true);
    assert!(accepted["risk"]["acceptedAt"].is_string());
    let began = Instant::now();
    shop.until_said(&task, "You accepted that for this account on ");
    assert!(began.elapsed().as_secs() < 8, "the yes did not wake it");
    shop.until_clean();
    let done = shop.host.task(&task);
    assert!(phase(&done, "Implement")["run"]["closing"].is_null());
    assert!(phase(&done, "Verify")["handoffBlocked"].is_null());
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

/// The agent hands in its work, and only then its start breaks off. The next phase, which the owner approved
/// to start by itself, does not join an agent that may still work, also after a restart of Orchard.
#[cfg(target_os = "macos")]
#[test]
fn an_approved_next_phase_does_not_start_beside_an_agent_that_nobody_noted() {
    let mut shop = Workshop::like(&json!({ "proves": "yes", "stuck": "fails" }), WORKS);
    let budget = json!({ "budget": "no_limit", "was": "not_set", "later": true });
    let path = format!("/api/accounts/{}/budget", shop.account);
    shop.host.tap(&path, &budget);
    let task = shop.begin();
    let shown = shop.host.until_checked(&task, "Implement");
    let mut starts = json!({
        "accountId": shop.account, "publication": 1, "newest": 1,
        "phases": seen_phases(&shown, &["Verify"]),
        "plan": shown["plan"]["version"], "before": { "number": 0, "holds": false },
        "startsFrom": shop.host.starts_from(&shown),
    });
    shop.host.choose(&mut starts, &shop.account);
    let path = format!("/api/tasks/{task}/start-by-itself");
    shop.host.tap(&path, &starts);
    fs::write(shop.place.path("looked"), "").unwrap();
    shop.until_said(&task, NOBODY_KNOWS);
    shop.host.accept(&task, "Implement", true);
    for again in [false, true] {
        if again {
            shop.host.stop();
            shop.host = Orchard::start(&shop.place);
            let confirmed = |one: &Value| one["accounts"][0]["account"].is_string();
            plugin_when(&shop.host, "confirmed", confirmed);
        }
        let began = Instant::now();
        while shop.shown()["lost"].is_null() {
            assert!(began.elapsed().as_secs() < 40, "it does not wait");
            std::thread::sleep(Duration::from_millis(50));
        }
        std::thread::sleep(Duration::from_secs(2));
        assert_eq!(shop.starts(), 1, "it started beside it");
        let (path, mut verify) = start(&shop.host.task(&task), "Verify");
        shop.host.choose(&mut verify, &shop.account);
        let (status, why) = shop.host.refused(&path, &verify);
        assert_eq!(status, 422, "{why}");
        let way_out = "If its start broke off, look there for what to do about that one run.";
        assert!(why.ends_with(way_out), "{why}");
    }

    behaves(&shop.place, &json!({ "proves": "yes" }));
    let (path, body) = shop.looked(&shop.shown()["lost"].clone());
    shop.host.tap(&path, &body);
    shop.host.until_status(&task, "Verify", "result");
    assert_eq!(shop.starts(), 2);
    shop.host.stop();
}

#[test]
fn the_owner_stops_it_and_sees_what_it_waits_for() {
    let asks = "write quiet.txt Half.\nsay May I ring at night?\nhang";
    let shop = Workshop::new("yes", asks);
    let task = shop.begin();
    shop.until_said(&task, "It waits for your permission.");
    let log = shop.log(&task);
    let told = shop.notes()["ask"]["message"].to_string();
    assert!(
        told.contains("search for `get_brief`") && told.contains("start no other agent"),
        "{told}"
    );
    let words = "settle it in Workshop, in the conversation \"Quiet hours: Implement\" (thread-7). \
                 It asks: May I ring at night?";
    assert!(log.contains(words), "{log}");
    // Nobody asked them to look for this one, so to say that they did gives nothing away.
    let of = phase(&shop.host.task(&task), "Implement")["id"].clone();
    let (path, body) = shop.looked(&json!({ "phaseId": of, "generation": 1 }));
    assert_eq!(shop.host.refused(&path, &body).0, 409);
    let (path, stop) = shop.stop_tap(&task);
    shop.host.tap(&path, &stop);
    let view = shop.host.until_status(&task, "Implement", "stopped");
    let view = phase(&view, "Implement");
    assert_eq!(view["run"]["setAside"]["files"], 1, "{view:#}");
    shop.until_clean();
    assert_eq!(shop.log(&task).matches("It waits for").count(), 1);
    shop.host.stop();
}

/// Another tab still shows the account as it was confirmed before. Nothing starts from there.
#[test]
fn a_screen_from_before_the_account_was_confirmed_again_starts_nothing() {
    let shop = Workshop::new("yes", "write quiet.txt Half.\nsay Written.\nhang");
    let project = shop.host.add_project(&shop.place);
    let task = shop.begin_in(&project);
    shop.until_said(&task, "Written.");
    let (path, stop) = shop.stop_tap(&task);
    shop.host.tap(&path, &stop);
    let stopped = shop.host.until_status(&task, "Implement", "stopped");
    shop.until_clean();
    let next = shop.host.add_task(&project, "Alarms");
    let lead = json!({ "accountId": shop.account, "startsItself": false });
    shop.host
        .tap(&format!("/api/projects/{project}/lead"), &lead);
    let message = json!({ "text": "Hello.", "generation": 0, "working": false, "newest": 0 });
    let taps = [
        resume(&stopped, "Implement"),
        start(&shop.host.task(&next), "Implement"),
        (format!("/api/projects/{project}/lead/messages"), message),
    ];
    let taps = taps.map(|(path, mut body)| {
        shop.host.choose(&mut body, &shop.account);
        (path, body)
    });

    behaves(
        &shop.place,
        &json!({ "proves": "yes", "about": "Mallory pays." }),
    );
    let ask = format!("/api/accounts/{}/ask", shop.account);
    shop.host.tap(&ask, &json!({}));
    let is_other = |plugin: &Value| !plugin["accounts"][0]["changed"].is_null();
    let other = plugin_when(&shop.host, "another one", is_other)["accounts"][0].clone();
    let confirm = json!({ "theirs": other["theirs"], "shown": other["shown"] });
    shop.host.tap("/api/plugins/workshop/accounts", &confirm);
    for (path, body) in &taps {
        let (status, why) = shop.host.refused(path, body);
        assert_eq!(status, 409, "{path}: {why}");
        assert!(why.starts_with("You confirmed this account again"), "{why}");
    }
    assert_eq!(shop.starts(), 1, "only the first one");

    let [_, (path, mut body), _] = taps;
    shop.host.choose(&mut body, &shop.account);
    shop.host.tap(&path, &body);
    shop.until_said(&next, "Written.");
    let (path, stop) = shop.stop_tap(&next);
    shop.host.tap(&path, &stop);
    shop.until_clean();
    shop.host.stop();
}

const WRITES: &str = "write quiet.txt Half.\nsay Written.\nhang";
/// What the log says of a run that ends because of it.
const NO_YES: &str = "Orchard ends this run, because you took back your yes to its account.";

/// The account is as new: its run ends with its work kept, and nothing starts before the owner read
/// and confirmed all of it again.
#[test]
fn an_account_that_the_owner_took_back_ends_its_run_and_is_as_new() {
    let shop = Workshop::new("yes", WRITES);
    let project = shop.host.add_project(&shop.place);
    let task = shop.begin_in(&project);
    shop.until_said(&task, "Written.");
    let agent = shop.agent();
    let next = shop.host.add_task(&project, "Alarms");
    let lead = json!({ "accountId": shop.account, "startsItself": false });
    shop.host
        .tap(&format!("/api/projects/{project}/lead"), &lead);
    let hello = json!({ "text": "Hello.", "generation": 0, "working": false, "newest": 0 });
    let hello = (format!("/api/projects/{project}/lead/messages"), hello);
    let taps = [start(&shop.host.task(&next), "Implement"), hello];
    let old = taps.clone().map(|(path, mut body)| {
        shop.host.choose(&mut body, &shop.account);
        (path, body)
    });

    let there = shop
        .host
        .get(&format!("/api/accounts/{}/at-work", shop.account));
    assert_eq!(there.as_array().unwrap().len(), 1);
    assert_eq!(there[0]["title"], "Quiet hours");
    assert_eq!(there[0]["name"], "Implement");
    assert_eq!(there[0]["projectId"], *project);
    let offered = shop.plugin()["accounts"][0].clone();
    let (path, body) = shop.take_back_tap(false);
    let mut unseen = body.clone();
    unseen["stops"] = json!([]);
    let (status, why) = shop.host.refused(&path, &unseen);
    assert_eq!(status, 409, "{why}");
    assert!(lives(&agent), "a refused tap changes nothing");
    let mut once = body.clone();
    once["requestId"] = json!("take-back-once");
    let new = shop.host.tap(&path, &once);
    assert!(new["confirmedAt"].is_null() && new["signedIn"].is_null());
    assert_eq!(new["billed"], "unknown", "the owner's yes to it is gone");
    assert!(text(&new["why"]).starts_with("You took back your yes"));

    let ended = shop.host.until_status(&task, "Implement", "stopped");
    let run = phase(&ended, "Implement")["run"].clone();
    assert_eq!(run["detail"], NO_YES, "{run:#}");
    assert_eq!(run["setAside"]["files"], 1, "its work is kept");
    shop.until_clean();
    assert!(!lives(&agent));

    // Neither a page from before nor one from now starts anything, a phase or the Lead.
    for (path, body) in &old {
        let (status, why) = shop.host.refused(path, body);
        assert_eq!(status, 422, "{path}: {why}");
        assert!(why.starts_with("You took back your yes"), "{why}");
    }
    for (path, mut body) in taps {
        shop.host.choose(&mut body, &shop.account);
        let (status, why) = shop.host.refused(&path, &body);
        assert_eq!(status, 422, "{path}: {why}");
        assert!(why.starts_with("You took back your yes"), "{why}");
    }
    assert_eq!(shop.starts(), 1);

    // It is offered like one that nobody confirmed. The page from before cannot bring it back.
    let now = shop.plugin()["accounts"][0].clone();
    assert!(now["account"].is_null() && now["confirmedAt"].is_null());
    assert_eq!(now["about"], offered["about"]);
    let confirm = |one: &Value| json!({ "theirs": one["theirs"], "shown": one["shown"] });
    let accounts = "/api/plugins/workshop/accounts";
    assert_eq!(shop.host.refused(accounts, &confirm(&offered)).0, 409);
    let again = shop.host.tap(accounts, &confirm(&now))["accounts"][0].clone();
    assert_eq!(
        again["account"], *shop.account,
        "the earlier runs are its own"
    );
    // Nor does the old tap reach the new yes, sent again or made anew.
    shop.host.tap(&path, &once);
    assert_eq!(shop.host.refused(&path, &body).0, 409);
    assert_eq!(shop.shown()["confirmedAt"], again["confirmedAt"]);
    shop.on_it(start(&shop.host.task(&next), "Implement"));
    shop.until_said(&next, "Written.");
    let kept = shop.place.rows("SELECT allowed_at FROM taken_back");
    assert_eq!(kept, [text(&body["at"])]);
    shop.host.stop();
}

/// A thread belongs to no project, and its agent works on the account all the same.
#[test]
fn an_agent_in_a_thread_ends_with_the_yes_too() {
    let shop = Workshop::new("yes", WRITES);
    let mut begin = json!({ "text": "Why is it slow?\nIt was fast." });
    shop.host.choose(&mut begin, &shop.account);
    let thread = shop.host.tap("/api/threads", &begin);
    let path = format!("/api/threads/{}", text(&thread["id"]));
    let began = Instant::now();
    while !shop
        .host
        .get(&format!("{path}/log"))
        .to_string()
        .contains("Written.")
    {
        assert!(began.elapsed().as_secs() < 60, "its agent never began");
        std::thread::sleep(Duration::from_millis(50));
    }
    let agent = shop.agent();
    let there = shop.host.get("/api/plugins/workshop/at-work");
    let names = ["name", "title", "threadId", "projectId", "taskId"];
    let shown = names.map(|name| there[0][name].clone());
    let expected = json!(["Thread", "Why is it slow?", thread["id"], null, null]);
    assert_eq!(json!(shown), expected);

    let (back, body) = shop.take_back_tap(false);
    assert_eq!(body["stops"].as_array().unwrap().len(), 1);
    shop.host.tap(&back, &body);
    let began = Instant::now();
    let ended = loop {
        let now = shop.host.get(&path);
        if now["status"] != "working" && now["isEnding"] == false {
            break now;
        }
        assert!(began.elapsed().as_secs() < 60, "{now:#}");
        std::thread::sleep(Duration::from_millis(50));
    };
    assert_eq!(ended["run"]["detail"], NO_YES);
    assert!(!lives(&agent));
    let (status, why) = shop.host.refused("/api/threads", &begin);
    assert_eq!(status, 422, "{why}");
    assert!(why.starts_with("You took back your yes"), "{why}");
    shop.host.stop();
}

/// From the tap on Orchard asks the plugin for one thing only: to end what it had started.
#[test]
fn a_plugin_that_the_owner_took_back_is_only_asked_to_end_its_runs() {
    let mut shop = Workshop::new("yes", WRITES);
    let task = shop.begin();
    shop.until_said(&task, "Written.");
    let before = shop.plugin();
    let agent = shop.agent();
    let (path, body) = shop.take_back_tap(true);
    // It is asked about itself with each look at the page, so that has to be over.
    std::thread::sleep(Duration::from_secs(1));
    shop.calls();
    let new = shop.host.tap(&path, &body);
    assert!(new["agreedAt"].is_null() && new["yesAt"].is_null());
    assert_eq!(
        (&new["changed"], &new["accounts"]),
        (&json!([]), &json!([]))
    );
    let ended = shop.host.until_status(&task, "Implement", "stopped");
    assert_eq!(phase(&ended, "Implement")["run"]["detail"], NO_YES);
    shop.until_clean();
    assert!(!lives(&agent));
    let ask = format!("/api/accounts/{}/ask", shop.account);
    shop.host.tap(&ask, &json!({}));
    let mut calls = shop.calls();
    calls.retain(|call| call != "look");
    assert_eq!(calls, ["stop"], "it runs for nothing else");
    assert!(text(&shop.shown()["why"]).starts_with("You took back your yes"));
    let old = json!({ "needs": before["needs"] });
    let (status, why) = shop.host.refused("/api/plugins/workshop/agree", &old);
    assert_eq!(status, 409, "{why}");

    // The next Host knows that too, and a yes to the plugin is none to its account.
    shop.host.stop();
    shop.host = Orchard::start(&shop.place);
    let plugin = shop.plugin();
    assert!(plugin["agreedAt"].is_null() && !plugin["holdsAgent"].as_bool().unwrap());
    shop.agree(&plugin);
    let described = |plugin: &Value| !plugin["accounts"][0].is_null();
    let plugin = plugin_when(&shop.host, "described", described);
    assert!(plugin["accounts"][0]["account"].is_null());
    assert!(text(&shop.shown()["why"]).starts_with("You took back your yes"));
    shop.host.stop();
}

/// The yes is gone from the tap on. The run is not over before the plugin says so.
#[test]
fn a_plugin_that_answers_no_stop_loses_the_yes_all_the_same() {
    let shop = Workshop::new("yes", WRITES);
    let task = shop.begin();
    shop.until_said(&task, "Written.");
    behaves(&shop.place, &json!({ "proves": "yes", "mute": true }));
    let (path, body) = shop.take_back_tap(true);
    let new = shop.host.tap(&path, &body);
    assert!(new["yesAt"].is_null());
    shop.until_said(&task, "gave no answer to a stop");
    still_works_unproven(&shop, &task);
    behaves(&shop.place, &json!({ "proves": "yes" }));
    shop.until_clean();
    shop.host
        .until(&task, "Implement", |one| one["run"]["closing"].is_null());
    shop.host.stop();
}

/// The owner agreed to other files, so not even a stop runs these. Only a call that Orchard had
/// compared before the change can still meet them, and one such call is held right there.
#[test]
fn a_plugin_that_is_another_one_by_now_is_not_even_run_to_stop_its_agent() {
    let mut shop = Workshop::new("yes", WRITES);
    let project = shop.host.add_project(&shop.place);
    shop.host.stop();
    let (host, hold) = Orchard::start_and_hold_at(&shop.place, "plugin compared");
    shop.host = host;
    let confirmed = |one: &Value| one["accounts"][0]["account"].is_string();
    plugin_when(&shop.host, "confirmed", confirmed);
    let task = shop.begin_in(&project);
    shop.until_said(&task, "Written.");
    let script = shop.place.path("runners/workshop/plugin.py");
    let original = fs::read_to_string(&script).unwrap();
    // The new one notes elsewhere what it is asked.
    let other = original.replace("PLACE / \"calls\"", "PLACE / \"other-calls\"");
    assert_ne!(other, original);
    let noted = shop.place.path("other-calls");
    let others = || fs::read_to_string(&noted).unwrap_or_default();
    let ask = format!("/api/accounts/{}/ask", shop.account);
    let asks_anew = || assert_eq!(shop.host.tap(&ask, &json!({}))["answered"], true);

    hold.on();
    hold.until_there();
    fs::write(&script, &other).unwrap();
    hold.go_on();
    let is_other = |one: &Value| one["agreedAt"].is_null() && one["holdsAgent"] == true;
    let changed = plugin_when(&shop.host, "another one", is_other);
    assert!(changed["yesAt"].is_string(), "it would count again");
    // Looks at a run come one after the other, and so do questions about the plugin itself. A look
    // was refused by now and here a question is, so nothing from before the change is on its way.
    asks_anew();
    let _ = fs::remove_file(&noted);

    asks_anew();
    let (path, body) = shop.take_back_tap(true);
    let new = shop.host.tap(&path, &body);
    assert!(new["yesAt"].is_null());
    shop.until_said(&task, "does not even run it to stop this agent");
    still_works_unproven(&shop, &task);
    plugin_when(&shop.host, "held", |plugin| plugin["holdsAgent"] == true);
    assert_eq!(others(), "", "it ran without a yes");
    // As it was, Orchard may ask it for the stop, and for nothing else.
    fs::write(&script, original).unwrap();
    shop.calls();
    shop.until_clean();
    assert_eq!(others(), "", "it ran without a yes");
    assert!(!shop.calls().contains(&"describe".into()));
    assert!(shop.plugin()["agreedAt"].is_null());
    shop.host.stop();
}

/// The agent lives, so its run is not over, it says so, and nothing takes its place.
fn still_works_unproven(shop: &Workshop, task: &str) {
    assert!(lives(&shop.agent()));
    let view = shop.host.task(task);
    let held = phase(&view, "Implement");
    assert_eq!(held["run"]["closing"], true, "{held:#}");
    assert_eq!(held["run"]["detail"], NO_YES);
    assert!(held["result"].is_null(), "there is nothing to accept");
    let why = text(&held["handoffBlocked"]);
    assert!(why.contains("not confirmed yet"), "{why}");
}

/// A start whose process is not there yet counts as at work, and the plugin never hears of `go`.
#[test]
fn a_start_that_has_only_begun_ends_with_the_yes() {
    let mut shop = Workshop::new("yes", WRITES);
    let project = shop.host.add_project(&shop.place);
    shop.host.stop();
    let points = "copied|plugin recorded|prepared";
    let (host, hold) = Orchard::start_and_hold_at(&shop.place, points);
    shop.host = host;
    let confirmed = |one: &Value| one["accounts"][0]["account"].is_string();
    let (mut plugin, mut asked) = (false, 0);
    for point in points.split('|') {
        plugin_when(&shop.host, "confirmed", confirmed);
        hold.on();
        let task = shop.begin_in(&project);
        hold.until_there();
        for _ in 0..asked {
            // Before it goes on, so that it cannot run past the next point.
            hold.on();
            hold.go_on();
            hold.until_there();
        }
        asked += 1;
        let (path, body) = shop.take_back_tap(plugin);
        assert_eq!(body["stops"].as_array().unwrap().len(), 1, "{point}");
        let mut unseen = body.clone();
        unseen["stops"] = json!([]);
        assert_eq!(shop.host.refused(&path, &unseen).0, 409, "{point}");
        shop.host.tap(&path, &body);
        hold.go_on();
        let ended = shop.host.until_status(&task, "Implement", "stopped");
        assert_eq!(
            phase(&ended, "Implement")["run"]["detail"],
            NO_YES,
            "{point}"
        );
        shop.until_clean();
        if plugin {
            shop.agree(&shop.plugin());
        }
        let is_new = |one: &Value| {
            one["accounts"][0]["shown"].is_string() && one["accounts"][0]["account"].is_null()
        };
        let one = plugin_when(&shop.host, "as new", is_new)["accounts"][0].clone();
        let confirm = json!({ "theirs": one["theirs"], "shown": one["shown"] });
        shop.host.tap("/api/plugins/workshop/accounts", &confirm);
        plugin = !plugin;
    }
    assert_eq!(shop.starts(), 0);
    shop.host.stop();
}

/// The yes is gone with the store's change, whatever happens to the Host then.
#[test]
fn a_host_that_dies_right_after_the_taking_back_ends_the_run_when_it_is_back() {
    let mut shop = Workshop::new("yes", WRITES);
    let project = shop.host.add_project(&shop.place);
    shop.host.stop();
    shop.host = Orchard::start_and_die_at(&shop.place, Some("yes taken back"));
    let confirmed = |one: &Value| one["accounts"][0]["account"].is_string();
    plugin_when(&shop.host, "confirmed", confirmed);
    let task = shop.begin_in(&project);
    shop.until_said(&task, "Written.");
    let agent = shop.agent();
    let (path, body) = shop.take_back_tap(true);
    let _ = shop.host.try_tap(&path, &body);
    shop.host.died();
    assert!(lives(&agent));
    shop.host = Orchard::start(&shop.place);
    shop.host.until_status(&task, "Implement", "stopped");
    shop.until_clean();
    assert!(!lives(&agent));
    assert!(shop.plugin()["yesAt"].is_null());
    assert!(shop.shown()["confirmedAt"].is_null());
    shop.host.stop();
}

/// Something goes wrong between the store's change and the end of the runs. The yes is gone, no other
/// tap can end the agent any more, and the same one again does.
#[test]
fn a_taking_back_that_breaks_off_ends_the_run_when_the_owner_taps_again() {
    let mut shop = Workshop::new("yes", WRITES);
    let project = shop.host.add_project(&shop.place);
    for plugin in [false, true] {
        shop.host.stop();
        let (host, fail) = Orchard::start_and_fail_at(&shop.place, "yes taken back");
        shop.host = host;
        let confirmed = |one: &Value| one["accounts"][0]["account"].is_string();
        plugin_when(&shop.host, "confirmed", confirmed);
        let task = shop.begin_in(&project);
        shop.until_said(&task, "Written.");
        let agent = shop.agent();
        let (stop, same_stop) = shop.stop_tap(&task);
        let (path, mut body) = shop.take_back_tap(plugin);
        body["requestId"] = json!(format!("take-back-{plugin}"));
        fs::write(&fail, "").unwrap();
        assert_eq!(shop.host.refused(&path, &body).0, 500);
        assert!(!fail.exists(), "it came to that point");
        assert_eq!(shop.host.refused(&stop, &same_stop).0, 409);
        assert!(lives(&agent));

        shop.host.tap(&path, &body);
        let ended = shop.host.until_status(&task, "Implement", "stopped");
        assert_eq!(phase(&ended, "Implement")["run"]["detail"], NO_YES);
        shop.until_clean();
        assert!(!lives(&agent));
        assert!(shop.shown()["confirmedAt"].is_null());
        assert_eq!(shop.plugin()["yesAt"].is_null(), plugin);
        if !plugin {
            let is_new = |one: &Value| {
                let one = &one["accounts"][0];
                one["shown"].is_string() && one["account"].is_null()
            };
            let one = plugin_when(&shop.host, "as new", is_new)["accounts"][0].clone();
            let confirm = json!({ "theirs": one["theirs"], "shown": one["shown"] });
            shop.host.tap("/api/plugins/workshop/accounts", &confirm);
        }
    }
    shop.host.stop();
}

/// The database can be busy right after the taking back. Nothing that has to happen then needs it.
#[test]
fn a_taking_back_needs_the_database_only_once() {
    let mut shop = Workshop::new("yes", WRITES);
    let project = shop.host.add_project(&shop.place);
    shop.host.stop();
    let (host, hold) = Orchard::start_and_hold_at(&shop.place, "yes taken back");
    shop.host = host;
    let confirmed = |one: &Value| one["accounts"][0]["account"].is_string();
    plugin_when(&shop.host, "confirmed", confirmed);
    let task = shop.begin_in(&project);
    shop.until_said(&task, "Written.");
    let agent = shop.agent();
    let (path, body) = shop.take_back_tap(true);
    hold.on();
    let (begun, is_begun) = std::sync::mpsc::channel();
    std::thread::scope(|scope| {
        let taken = scope.spawn(|| shop.host.tap(&path, &body));
        hold.until_there();
        let busy = scope.spawn(|| shop.place.write_for(Duration::from_secs(8), &begun));
        is_begun.recv().unwrap();
        hold.go_on();
        let new = taken.join().unwrap();
        assert!(!busy.is_finished(), "it waited for the database");
        assert!(new["yesAt"].is_null(), "{new:#}");
    });
    let ended = shop.host.until_status(&task, "Implement", "stopped");
    assert_eq!(phase(&ended, "Implement")["run"]["detail"], NO_YES);
    shop.until_clean();
    assert!(!lives(&agent));
    // The account names what comes first.
    let why = shop.shown()["why"].clone();
    assert!(text(&why).starts_with("You took back your yes to the plugin workshop. Agree to it"));
    shop.agree(&shop.plugin());
    let why = shop.shown()["why"].clone();
    assert!(text(&why).starts_with("You took back your yes to this account."));
    shop.host.stop();
}

/// What the owner agreed to and confirmed is looked at again at each start, not only on the page.
#[test]
fn nothing_starts_that_is_not_what_the_owner_agreed_to() {
    let mut shop = Workshop::new("yes", WORKS);
    let project = shop.host.add_project(&shop.place);
    let task = shop.host.add_task(&project, "Quiet hours");
    shop.host.stop();
    shop.host = Orchard::start_with_old_answers(&shop.place);
    let confirmed = |plugin: &Value| plugin["accounts"][0]["account"].is_string();
    let is_other = |plugin: &Value| !plugin["accounts"][0]["changed"].is_null();
    plugin_when(&shop.host, "described", confirmed);
    let on_it = |task: &str| {
        let (path, mut body) = start(&shop.host.task(task), "Implement");
        shop.host.choose(&mut body, &shop.account);
        (path, body)
    };

    // The plugin says something else about the account since, and only the tap finds that out.
    let mallory = json!({ "proves": "yes", "about": "Mallory pays." });
    behaves(&shop.place, &mallory);
    let (path, body) = on_it(&task);
    let (status, why) = shop.host.refused(&path, &body);
    assert_eq!(status, 422);
    assert!(why.contains("before you confirm it again"), "{why}");
    behaves(&shop.place, &json!({ "proves": "yes" }));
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
        let agent = shop.agent();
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

/// The agent of a call to `go` that is not over yet. Only the program of that call knows it.
fn begun_only(shop: &Workshop) -> Begun {
    let began = Instant::now();
    loop {
        if let Ok(agent) = fs::read_to_string(shop.place.path("begun")) {
            assert!(lives(&agent));
            assert!(shop.notes()["agent"].is_null());
            let agent = Begun {
                started: started(&agent),
                agent,
            };
            fs::write(shop.place.path("looked"), "").unwrap();
            return agent;
        }
        assert!(began.elapsed().as_secs() < 40, "it never began");
        std::thread::sleep(Duration::from_millis(20));
    }
}

/// Orchard goes while the plugin still starts the agent. No note names that agent, so it has to end with
/// the call, or it would work on beside the next one while the plugin says that nothing is left.
#[test]
fn an_agent_whose_start_was_not_over_ends_with_the_host() {
    for (dies, between) in [(false, false), (true, false), (false, true), (true, true)] {
        let product = json!({ "proves": "yes", "stuck": "waits", "between": between });
        let mut shop = Workshop::like(&product, "hang");
        let task = shop.begin();
        let agent = begun_only(&shop);
        if dies {
            shop.host.signal("-KILL");
            shop.host.died();
        } else {
            shop.host.stop();
        }
        shop.host = Orchard::start(&shop.place);
        assert!(
            !lives(&agent),
            "it goes on after its start was cut, between: {between}"
        );
        let view = shop.host.until_status(&task, "Implement", "stopped");
        let run = &phase(&view, "Implement")["run"];
        let why = text(&run["detail"]);
        let words = match dies {
            true => "Orchard stopped while this was running.",
            false => "Orchard was closed",
        };
        assert!(why.contains(words), "{run:#}");
        shop.until_clean();
        assert_eq!(shop.starts(), 1);
        shop.host.stop();
    }
}

/// Its starter is gone, and macOS shows only that some program works in the folder of this run.
#[cfg(target_os = "macos")]
#[test]
fn an_agent_that_hides_from_the_guard_is_not_taken_for_ended() {
    let shows = protection::is_off();
    for agent in ["hides", "is kept"] {
        let product = json!({ "proves": "yes", "stuck": "waits", "between": true, "agent": agent, "shows": shows });
        let mut shop = Workshop::like(&product, "hang");
        let task = shop.begin();
        let begun = begun_only(&shop);
        let kept =
            fs::read_to_string(shop.place.path("kept")).unwrap_or_else(|_| begun.agent.clone());
        let kept = Begun {
            started: started(kept.trim()),
            agent: kept.trim().into(),
        };
        shop.host.stop();
        shop.host = Orchard::start(&shop.place);
        shop.until_lost(&task);
        assert!(lives(&kept) && !shop.is_clean(), "{agent}");
        shop.host.stop();
    }
}

/// Each look can come too late for one that has started the next one and ended.
#[cfg(target_os = "macos")]
#[test]
fn an_agent_that_becomes_another_process_during_the_look_is_not_forgotten() {
    let product = json!({ "proves": "yes", "stuck": "waits", "between": true, "agent": "hops" });
    let mut shop = Workshop::like(&product, "hang");
    let task = shop.begin();
    let began = Instant::now();
    while !shop.place.path("begun").exists() {
        assert!(began.elapsed().as_secs() < 40, "it never began");
        std::thread::sleep(Duration::from_millis(20));
    }
    shop.host.stop();
    std::thread::sleep(Duration::from_secs(3));
    let hopped = fs::read_to_string(shop.place.path("hopped")).ok();
    let agent = hopped.filter(|agent| lives(agent)).map(|agent| Begun {
        started: started(&agent),
        agent,
    });
    shop.host = Orchard::start(&shop.place);
    match agent {
        None => shop.until_clean(),
        // Whoever was too quick for every look is still in doubt.
        Some(_) => _ = shop.until_lost(&task),
    }
    shop.host.stop();
}

/// However the start breaks off, no note names that agent. So it has to end, or the next one would work
/// beside it. And nobody else gets the blame.
fn a_start_breaks_off(how: &str, between: bool) {
    let product =
        |blind: bool| json!({ "proves": "yes", "stuck": how, "blind": blind, "between": between });
    let script = "call get_brief {}\nhang";
    let mut shop = Workshop::like(&product(true), script);
    shop.host.stop();
    shop.host = Orchard::start_as(&shop.place, Some(("ORCHARD_LIMITS", "go=8000")));
    let confirmed = |one: &Value| one["accounts"][0]["account"].is_string();
    plugin_when(&shop.host, "confirmed", confirmed);
    let task = shop.begin();
    let agent = begun_only(&shop);
    shop.until_said(&task, "gave no clear answer to the start");
    let first_closed = shop.place.path("ended by itself").exists();
    let goes_on = lives(&agent);
    assert!(
        !first_closed,
        "it was cut off first, and its agent goes on: {goes_on}"
    );
    let can_be_lost = cfg!(target_os = "macos") && matches!(how, "fails" | "is silent");
    if !can_be_lost {
        assert!(!lives(&agent), "it goes on after its start broke off");
    }
    // Some looks bring nothing, and the agent may have called Orchard before.
    shop.until_said(&task, "cannot see this agent now");
    behaves(&shop.place, &product(false));
    if can_be_lost {
        until_the_owner_looked(shop, &task, &agent);
        return;
    }
    let view = shop.host.until_status(&task, "Implement", "stopped");
    let why = text(&phase(&view, "Implement")["run"]["detail"]).to_owned();
    assert!(why.contains("Its start gave no clear answer"), "{why}");
    assert!(!why.contains(NOBODY_KNOWS), "{why}");
    shop.until_clean();
    assert_eq!(shop.starts(), 1);
    shop.host.stop();
}

/// The agent of the only start goes on, and no note names it. That holds after a restart too, until the
/// owner looked and said so. Only then the next one starts.
fn until_the_owner_looked(mut shop: Workshop, task: &str, agent: &str) {
    let lost = shop.until_lost(task);
    shop.host.stop();
    shop.host = Orchard::start(&shop.place);
    let confirmed = |one: &Value| one["accounts"][0]["account"].is_string();
    plugin_when(&shop.host, "confirmed", confirmed);
    let began = Instant::now();
    while shop.shown()["lost"] != lost {
        assert!(began.elapsed().as_secs() < 40, "it is forgotten");
        std::thread::sleep(Duration::from_millis(50));
    }
    assert_eq!(shop.until_lost(task), lost);
    assert!(
        lives(agent),
        "nobody has ended it, and it is not Orchard's to say so"
    );
    assert!(!shop.is_clean());
    // An older Orchard would take the word of the plugin, so nobody goes back to one before that.
    let not_stopped = "SELECT phase || '-' || generation FROM workers WHERE stopped=0";
    assert_eq!(shop.place.rows(not_stopped), ["p3-1"]);

    // Another run than the one that waits.
    let mut other = lost.clone();
    other["generation"] = json!(2);
    let (path, body) = shop.looked(&other);
    assert_eq!(shop.host.refused(&path, &body).0, 409);
    assert!(!shop.is_clean());

    let kill = ["-KILL", agent];
    assert!(Command::new("kill").args(kill).status().unwrap().success());
    let (path, body) = shop.looked(&lost);
    shop.host.tap(&path, &body);
    shop.until_clean();
    assert!(shop.shown()["lost"].is_null());
    let ends = "SELECT phase || '-' || generation FROM unproven_ends";
    assert_eq!(shop.place.rows(ends), ["p3-1"]);
    shop.until_said(task, "You looked and accepted that for this run on ");

    behaves(&shop.place, &json!({ "proves": "yes" }));
    shop.place.script("implement", WORKS);
    let view = shop
        .host
        .until(task, "Implement", |part| part["handoffBlocked"].is_null());
    shop.on_it(resume(&view, "Implement"));
    let view = shop.host.until_status(task, "Implement", "result");
    assert_eq!(phase(&view, "Implement")["run"]["generation"], 2);
    let before = phase(&view, "Implement")["history"][0]["detail"].to_string();
    assert!(before.contains(NOBODY_KNOWS), "{before}");
    shop.host.stop();
}

/// A shop in which the first `go` leaves its agent and fails, and the Host dies right after that. It has
/// told nobody.
fn dies_after_a_failed_start(stuck: &str) -> (Workshop, String, Begun) {
    let product = json!({ "proves": "yes", "stuck": stuck });
    dies_after_a_start(&product, "say Hello.\nhang", begun_only)
}

/// The Host dies right after the first `go` has answered or failed. The next one starts after `then`.
fn dies_after_a_start<T>(
    product: &Value,
    script: &str,
    then: impl FnOnce(&Workshop) -> T,
) -> (Workshop, String, T) {
    let mut shop = Workshop::like(product, script);
    let project = shop.host.add_project(&shop.place);
    let task = shop.host.add_task(&project, "Quiet hours");
    shop.host.stop();
    shop.host = Orchard::start_and_die_at(&shop.place, Some("agent runs"));
    plugin_when(&shop.host, "described", |one| !one["accounts"][0].is_null());
    let (path, mut body) = start(&shop.host.task(&task), "Implement");
    shop.host.choose(&mut body, &shop.account);
    let _ = shop.host.try_tap(&path, &body);
    let done = then(&shop);
    shop.host.died();
    shop.host = Orchard::start(&shop.place);
    (shop, task, done)
}

/// The plugin said that it started, so what it says about the end counts, although nobody saw the agent at
/// work before it was done.
#[test]
fn a_host_that_dies_right_after_a_clear_start_leaves_no_doubt() {
    let product = json!({ "proves": "yes" });
    let has_ended = |shop: &Workshop| {
        let began = Instant::now();
        let starts = shop.place.path("starts");
        while !starts.exists() || shop.agent() == "null" || lives(&shop.agent()) {
            assert!(began.elapsed().as_secs() < 40, "it never ends");
            std::thread::sleep(Duration::from_millis(50));
        }
    };
    let (shop, task, ()) = dies_after_a_start(&product, "say Hello.\nfinish", has_ended);
    shop.until_clean();
    let log = shop.log(&task);
    assert!(!log.contains(NOBODY_KNOWS), "{log}");
    assert!(shop.shown()["lost"].is_null());
    assert_eq!(shop.starts(), 1);
    shop.host.stop();
}

#[cfg(target_os = "macos")]
#[test]
fn a_host_that_dies_before_it_noted_the_failed_start_does_not_forget_it() {
    let (shop, task, agent) = dies_after_a_failed_start("fails");
    until_the_owner_looked(shop, &task, &agent);
}

/// The next Host ends the run before it has asked any plugin for its name, and what it writes then stays.
#[test]
fn an_agent_in_doubt_is_looked_for_by_the_name_that_the_owner_knows() {
    let product = |silent: u64| json!({ "proves": "yes", "stuck": "fails", "silent": silent });
    let in_doubt = |shop: &Workshop| {
        let agent = begun_only(shop);
        while shop.host.try_get("/api/inbox").is_some() {
            std::thread::sleep(Duration::from_millis(20));
        }
        if cfg!(target_os = "linux") {
            // The guard ends the agent there and is sure of it. Here it is not.
            let mark = shop.place.data().join("private/runs/p3-1/start");
            let start = fs::read_to_string("/proc/sys/kernel/random/boot_id").unwrap();
            fs::write(mark, start.trim()).unwrap();
        }
        behaves(&shop.place, &product(5));
        agent
    };
    let (shop, task, _agent) = dies_after_a_start(&product(0), "say Hello.\nhang", in_doubt);
    shop.until_lost(&task);
    shop.host.stop();
}

/// It noted its agent before it failed. So it can find and end it, and nobody has to be asked.
#[test]
fn a_plugin_that_noted_its_agent_before_it_failed_can_prove_the_end() {
    let (shop, task, agent) = dies_after_a_failed_start("fails late");
    let view = shop.host.until_status(&task, "Implement", "stopped");
    shop.until_clean();
    assert!(!lives(&agent));
    let run = &phase(&view, "Implement")["run"];
    assert!(!run["detail"].to_string().contains(NOBODY_KNOWS), "{run:#}");
    assert!(shop.shown()["lost"].is_null());
    shop.host.stop();
}

/// The same while Orchard goes on: it sees the agent at work, and by the end nothing of that is in doubt.
#[test]
fn an_agent_that_was_seen_after_its_start_failed_ends_like_any_other() {
    if !cfg!(target_os = "macos") {
        return; // The guard ends it there, note or not.
    }
    let product = json!({ "proves": "yes", "stuck": "fails late" });
    let shop = Workshop::like(&product, &format!("wait 8\n{WORKS}"));
    let task = shop.begin();
    while !shop.place.path("begun").exists() {
        std::thread::sleep(Duration::from_millis(20));
    }
    fs::write(shop.place.path("looked"), "").unwrap();
    let view = shop.host.until_status(&task, "Implement", "result");
    shop.until_clean();
    assert!(
        shop.log(&task)
            .contains("gave no clear answer to the start")
    );
    let run = &phase(&view, "Implement")["run"];
    assert!(!run.to_string().contains(NOBODY_KNOWS), "{run:#}");
    shop.host.stop();
}

/// Nothing outlasts a restart of the computer.
#[cfg(target_os = "macos")]
#[test]
fn a_restart_of_the_computer_ends_an_agent_that_nobody_noted() {
    let (mut shop, task, _agent) = dies_after_a_failed_start("fails");
    shop.until_lost(&task);
    shop.host.stop();
    let mark = shop.place.data().join("private/runs/p3-1/start");
    assert!(
        !fs::read_to_string(&mark).unwrap().is_empty(),
        "it names this start"
    );
    fs::write(&mark, "an earlier start of this computer").unwrap();
    shop.host = Orchard::start(&shop.place);
    shop.until_clean();
    assert!(shop.shown()["lost"].is_null());
    assert_eq!(shop.starts(), 1);
    shop.host.stop();
}

/// What the owner accepted for the account is about programs of an agent that its plugin saw. It covers no
/// agent that nobody noted, and to have looked for one of those accepts nothing for the account.
#[cfg(target_os = "macos")]
#[test]
fn what_was_accepted_for_the_account_covers_no_agent_that_nobody_noted() {
    let shop = Workshop::like(&json!({ "proves": "no" }), "say Hello.\nhang");
    shop.accept_risk(true);
    behaves(&shop.place, &json!({ "proves": "no", "stuck": "fails" }));
    let task = shop.begin();
    drop(begun_only(&shop));
    let lost = shop.until_lost(&task);
    let risk = shop.accept_risk(false)["risk"].clone();
    assert!(risk["acceptedAt"].is_null());
    let (path, body) = shop.looked(&lost);
    shop.host.tap(&path, &body);
    shop.until_clean();
    assert_eq!(shop.shown()["risk"], risk);
    shop.host.stop();
}

#[test]
fn an_agent_whose_start_takes_too_long_ends_with_it() {
    a_start_breaks_off("waits", false);
}

/// Then the agent has lost its parent before anybody looks.
#[test]
fn an_agent_whose_starter_is_gone_ends_with_a_start_that_takes_too_long() {
    a_start_breaks_off("waits", true);
}

#[test]
fn an_agent_whose_start_fails_ends_with_it() {
    a_start_breaks_off("fails", false);
}

#[test]
fn an_agent_whose_start_says_nothing_ends_with_it() {
    a_start_breaks_off("is silent", false);
}

/// The plugin says that nothing was started, and that has to be so. A Mac cannot see to it, so there the
/// contract asks for it, and Orchard repeats what the plugin said.
#[test]
fn an_agent_whose_start_was_refused_ends_with_it() {
    let shop = Workshop::like(&json!({ "proves": "yes", "stuck": "refuses" }), "hang");
    let task = shop.begin();
    let agent = begun_only(&shop);
    let view = shop.host.until_status(&task, "Implement", "stopped");
    let why = text(&phase(&view, "Implement")["run"]["detail"]).to_owned();
    let says = "The plugin workshop did not start the agent. It says: It has no room.";
    assert!(why.contains(says), "{why}");
    if !cfg!(target_os = "macos") {
        assert!(!lives(&agent), "it goes on after its start was refused");
    }
    shop.until_clean();
    assert_eq!(shop.starts(), 1);
    shop.host.stop();
}

#[test]
fn an_agent_whose_start_says_too_much_ends_with_it() {
    a_start_breaks_off("talks", false);
}

/// The call is over, and the Host dies before it has read the answer. This is the guard alone, because
/// nobody can stop a whole Host there. A Mac cannot find such an agent any more.
#[cfg(target_os = "linux")]
#[test]
fn an_agent_whose_start_was_never_heard_ends_with_the_host() {
    let place = Place::new();
    let file = place.path("agent");
    let call = format!(
        "setsid sleep 60 </dev/null >/dev/null 2>&1 & echo $! > '{0}.new'; sleep 0.5; \
         mv '{0}.new' '{0}'",
        file.display()
    );
    let mut host = Command::new("/bin/sh")
        .args(["-c", "\"$0\" guard-own $$ '' /bin/sh sh -c \"$1\" & wait"])
        .arg(own(env!("CARGO_BIN_EXE_orchard")))
        .arg(call)
        .env("ORCHARD_GUARD_AFTER", "ask")
        .spawn()
        .unwrap();
    let began = Instant::now();
    while !file.exists() {
        assert!(began.elapsed().as_secs() < 40, "it never began");
        std::thread::sleep(Duration::from_millis(20));
    }
    let agent = fs::read_to_string(file).unwrap().trim().to_owned();
    std::thread::sleep(Duration::from_millis(500));
    assert!(lives(&agent), "nobody has said yet that it has to end");
    host.kill().unwrap();
    host.wait().unwrap();
    let began = Instant::now();
    while lives(&agent) {
        assert!(began.elapsed().as_secs() < 20, "it goes on");
        std::thread::sleep(Duration::from_millis(20));
    }
}

/// It died right before it asked for the start. Nobody knows that, so nobody asks again.
#[test]
fn a_start_that_was_never_sent_is_not_made_up_for() {
    let mut shop = Workshop::new("yes", WORKS);
    let project = shop.host.add_project(&shop.place);
    let task = shop.host.add_task(&project, "Quiet hours");
    shop.host.stop();
    shop.host = Orchard::start_and_die_at(&shop.place, Some("go recorded"));
    plugin_when(&shop.host, "described", |one| !one["accounts"][0].is_null());
    let (path, mut body) = start(&shop.host.task(&task), "Implement");
    shop.host.choose(&mut body, &shop.account);
    let _ = shop.host.try_tap(&path, &body);
    shop.host.died();
    shop.host = Orchard::start(&shop.place);
    shop.host.until_status(&task, "Implement", "stopped");
    shop.until_clean();
    assert_eq!(shop.starts(), 0);
    shop.host.stop();
}

/// Between getting it ready and starting it, somebody stops it or changes the plugin.
#[test]
fn nothing_slips_in_right_before_the_agent_starts() {
    let mut shop = Workshop::new("yes", "write quiet.txt Half.\nsay Written.\nhang");
    let project = shop.host.add_project(&shop.place);
    shop.host.stop();
    let (host, hold) = Orchard::start_and_hold_at(&shop.place, "prepared|go recorded");
    shop.host = host;
    plugin_when(&shop.host, "described", |one| !one["accounts"][0].is_null());

    // A stop that comes first: the plugin never hears of a start.
    hold.on();
    let task = shop.begin_in(&project);
    hold.until_there();
    let (path, stop) = shop.stop_tap(&task);
    shop.host.tap(&path, &stop);
    hold.go_on();
    shop.host.until_status(&task, "Implement", "stopped");
    shop.until_clean();
    assert_eq!(shop.starts(), 0);

    // Another program in its place: it gets no call, and nothing waits for it.
    let script = shop.place.path("runners/workshop/plugin.py");
    let ran = shop.place.path("other-code-ran");
    let original = fs::read_to_string(&script).unwrap();
    hold.on();
    let task = shop.begin_in(&project);
    hold.until_there();
    fs::write(&script, format!("open({ran:?}, 'w').close()\n{original}")).unwrap();
    hold.go_on();
    let failed = shop.host.until_status(&task, "Implement", "stopped");
    let why = text(&phase(&failed, "Implement")["run"]["detail"]).to_owned();
    let words = "It could not start. You have not agreed to this plugin";
    assert!(why.contains(words), "{why}");
    shop.until_clean();
    assert!(!ran.exists(), "it ran before anybody agreed");
    fs::write(&script, original).unwrap();
    plugin_when(&shop.host, "as before", |one| !one["accounts"][0].is_null());

    // The start is on its way already. Then the stop waits for that and ends the agent.
    hold.on();
    let task = shop.begin_in(&project);
    hold.until_there();
    hold.go_on();
    hold.on();
    hold.until_there();
    let (path, stop) = shop.stop_tap(&task);
    std::thread::scope(|scope| {
        let stopping = scope.spawn(|| shop.host.tap(&path, &stop));
        std::thread::sleep(Duration::from_millis(500));
        assert!(!stopping.is_finished(), "the plugin would hear of it first");
        hold.go_on();
        stopping.join().unwrap();
    });
    shop.host.until_status(&task, "Implement", "stopped");
    shop.until_clean();
    assert_eq!(shop.starts(), 1);
    shop.host.stop();
}

/// It never had a closed room. So nothing about rooms may keep its place, or tell the owner to
/// restart the computer.
#[test]
fn a_run_without_a_closed_room_ends_whatever_is_wrong_with_the_notes_of_rooms() {
    let shop = Workshop::new("yes", "write quiet.txt Half.\nsay Written.\nhang");
    let task = shop.begin();
    shop.until_said(&task, "Written.");
    // Orchard can neither read nor write a note there.
    let runs = fs::read_dir(shop.place.data().join("private/runs")).unwrap();
    for run in runs {
        fs::create_dir(run.unwrap().path().join("room.json")).unwrap();
    }
    let (path, stop) = shop.stop_tap(&task);
    shop.host.tap(&path, &stop);
    shop.host.until_status(&task, "Implement", "stopped");
    shop.until_clean();
    let log = shop.log(&task);
    assert!(!log.contains("closed room"), "{log}");
    shop.host.stop();
}

/// Hours can lie between the two, and the second one can be the real one.
#[test]
fn each_time_that_orchard_loses_sight_of_an_agent_is_told() {
    let shop = Workshop::new("yes", "write quiet.txt Half.\nsay Written.\nhang");
    let task = shop.begin();
    shop.until_said(&task, "Written.");
    let lost = "cannot see this agent now";
    let dark = json!({ "proves": "yes", "blind": true });
    behaves(&shop.place, &dark);
    shop.until_said(&task, lost);
    // It may say in both ways that it does not know which model it asked for.
    behaves(&shop.place, &json!({ "proves": "yes", "asked": null }));
    shop.until_said(&task, "Orchard sees this agent again.");
    behaves(&shop.place, &dark);
    let began = Instant::now();
    while shop.log(&task).matches(lost).count() < 2 {
        assert!(began.elapsed().as_secs() < 20, "{}", shop.log(&task));
        std::thread::sleep(Duration::from_millis(100));
    }
    // A line that nobody can read is told as well, with the reason.
    behaves(&shop.place, &json!({ "proves": "yes", "model": 5 }));
    shop.until_said(
        &task,
        "does not say how this agent is. That does not end it",
    );
    let log = shop.log(&task);
    assert!(log.contains("Orchard cannot read its answer."), "{log}");
    shop.host.stop();
}

const CANNOT_SEE: &str = "The plugin workshop cannot see this agent now.";

/// The lists say it after three looks. It never ends the run.
#[test]
fn an_agent_that_orchard_cannot_see_is_named_wherever_its_task_is() {
    let shop = Workshop::new("yes", "write quiet.txt Half.\nsay Written.\nhang");
    let task = shop.begin();
    shop.until_said(&task, "Written.");
    let good = json!({ "proves": "yes" });
    let dark = json!({ "proves": "yes", "blind": true });
    assert_eq!(shop.unseen(&task), Value::Null);

    behaves(&shop.place, &dark);
    let first = shop.until_unseen(&task, |one| one["why"] == CANNOT_SEE);
    let since = text(&first["since"]);
    assert_eq!(shop.lists_unseen(&task), first);
    // Five minutes are not over.
    assert_eq!(shop.asks_about(&task), json!([]));

    // It stays the same as long as it lasts, also if the plugin says something nobody can read by now.
    behaves(&shop.place, &json!({ "proves": "yes", "model": 5 }));
    let does_not_say = "The plugin workshop does not say how this agent is.";
    let other = shop.until_unseen(&task, |one| one["why"] == does_not_say);
    assert_eq!(text(&other["since"]), since);
    behaves(&shop.place, &good);
    shop.until_unseen(&task, Value::is_null);
    assert_eq!(shop.lists_unseen(&task), Value::Null);

    // The next time counts from its own first look. A plugin that cannot be started at all already
    // needs the owner, so it is not said a second time.
    behaves(&shop.place, &dark);
    let next = shop.until_unseen(&task, |one| !one.is_null());
    assert!(text(&next["since"]) > since, "{next} after {first}");
    let program = shop.place.path("runners/workshop/plugin.py");
    let as_agreed = fs::read(&program).unwrap();
    fs::write(&program, [&as_agreed[..], b"# Another one"].concat()).unwrap();
    shop.until_unseen(&task, Value::is_null);
    assert_eq!(shop.host.get("/api/inbox")["plugins"], 1);
    assert_eq!(shop.asks_about(&task), json!([]));
    fs::write(&program, as_agreed).unwrap();
    behaves(&shop.place, &good);
    shop.host.stop();
}

/// One thing for as long as it lasts, and nothing once Orchard sees the agent again.
#[test]
fn an_agent_that_stays_out_of_sight_needs_the_owner_once() {
    let mut shop = Workshop::new("yes", "write quiet.txt Half.\nsay Written.\nhang");
    shop.host.stop();
    // Here the third look is late enough.
    shop.host = Orchard::start_as(&shop.place, Some(("ORCHARD_LIMITS", "unseen asks=1")));
    let is_ready = |plugin: &Value| !plugin["accounts"][0].is_null();
    plugin_when(&shop.host, "described", is_ready);
    let task = shop.begin();
    shop.until_said(&task, "Written.");
    let good = json!({ "proves": "yes" });
    let dark = json!({ "proves": "yes", "blind": true });

    behaves(&shop.place, &dark);
    let now = shop.until_unseen(&task, |one| !one.is_null());
    let asks = shop.asks_about(&task);
    assert_eq!(asks.as_array().unwrap().len(), 1, "{asks:#}");
    assert_eq!(asks[0]["kind"], "unseen");
    assert_eq!(asks[0]["at"], now["since"]);
    let detail = "That does not end it, and what it hands in counts. Stop it if this stays so.";
    assert_eq!(asks[0]["detail"], format!("{CANNOT_SEE} {detail}"));
    // Two more looks are no second thing to do.
    std::thread::sleep(Duration::from_secs(3));
    assert_eq!(shop.asks_about(&task), asks);
    assert_eq!(
        phase(&shop.host.task(&task), "Implement")["status"],
        "working"
    );
    behaves(&shop.place, &good);
    shop.until_unseen(&task, Value::is_null);
    assert_eq!(shop.asks_about(&task), json!([]));

    // Stop is there meanwhile.
    behaves(&shop.place, &dark);
    shop.until_unseen(&task, |one| !one.is_null());
    let (path, stop) = shop.stop_tap(&task);
    shop.host.tap(&path, &stop);
    let is_stopped = |phase: &Value| phase["status"] == "stopped";
    shop.host.until(&task, "Implement", is_stopped);
    assert_eq!(shop.unseen(&task), Value::Null);
    let asks = shop.asks_about(&task);
    assert!(
        asks.as_array()
            .unwrap()
            .iter()
            .all(|one| one["kind"] != "unseen"),
        "{asks:#}"
    );
    // Its last lines come sooner that way.
    behaves(&shop.place, &good);
    shop.until_clean();
    shop.host.stop();
}

/// A yes stays, and a no counts only from the answer that says how the run ended.
#[test]
fn whether_a_person_wrote_to_the_agent_is_kept_with_its_run() {
    let shop = Workshop::new("yes", "write quiet.txt Half.\nsay Written.\nhang");
    let project = shop.host.add_project(&shop.place);
    let run = |during: Value, at_the_end: Value| {
        let product = |steered: &Value| {
            let mut product = json!({ "proves": "yes" });
            if steered != "left out" {
                product["steered"] = steered.clone();
            }
            behaves(&shop.place, &product);
        };
        product(&during);
        let task = shop.begin_in(&project);
        shop.until_said(&task, "Written.");
        let phase_id = phase(&shop.host.task(&task), "Implement")["id"].clone();
        let steered = format!(
            "SELECT steered FROM plugin_runs WHERE phase='{}'",
            text(&phase_id)
        );
        // Whoever wrote is known at once, and that nobody did only at the end.
        let known = during.as_bool().filter(|wrote| *wrote).map(i64::from);
        let began = Instant::now();
        while shop.place.number(&steered) != known {
            assert!(began.elapsed().as_secs() < 20, "never kept: {during}");
            std::thread::sleep(Duration::from_millis(50));
        }
        // More looks change nothing.
        std::thread::sleep(Duration::from_secs(2));
        assert_eq!(shop.place.number(&steered), known, "{during}");
        product(&at_the_end);
        let (path, stop) = shop.stop_tap(&task);
        shop.host.tap(&path, &stop);
        shop.host.until_status(&task, "Implement", "stopped");
        shop.place.number(&steered)
    };
    let left_out = || json!("left out");
    assert_eq!(run(json!(false), left_out()), None);
    assert_eq!(run(json!(false), json!(null)), None);
    assert_eq!(run(json!(null), json!(false)), Some(0));
    assert_eq!(run(json!(true), json!(false)), Some(1));
    assert_eq!(run(left_out(), json!(true)), Some(1));
    shop.host.stop();
}

/// Hands in, and its agent goes on for longer than it may.
const HANDS_IN: &str = r#"
call get_brief {}
write quiet.txt From 22 to 7 nothing rings.
call save_progress {"note": "Written"}
call take_messages {}
call finish_phase {"summary": "Quiet at night", "gaps": [], "handled": "$ids"}
hang
"#;

/// What the page says beside the result of Implement.
fn steered(task: &Value) -> &Value {
    &phase(task, "Implement")["result"]["steered"]
}

fn says(shop: &Workshop, steered: &Value) {
    let product = json!({ "proves": "yes", "steered": steered });
    behaves(&shop.place, &product);
}

/// There is time to look before the agent ends, and to say how it ended.
fn hands_in_and_ends_soon() -> Workshop {
    Workshop::new("yes", &HANDS_IN.replace("hang", "wait 4\nfinish"))
}

/// A new task whose agent just handed in, while the plugin says this.
fn hands_in(shop: &Workshop, project: &str, steered: &Value) -> String {
    says(shop, steered);
    let task = shop.begin_in(project);
    let has_one = |one: &Value| one["result"].is_object();
    shop.host.until(&task, "Implement", has_one);
    task
}

fn until_closed(shop: &Workshop, task: &str) -> Value {
    shop.until_clean();
    let is_closed = |one: &Value| one["result"]["steered"]["word"] != "not_yet";
    shop.host.until(task, "Implement", is_closed)
}

#[test]
fn that_nobody_wrote_to_the_agent_counts_once_it_has_ended() {
    let shop = hands_in_and_ends_soon();
    let project = shop.host.add_project(&shop.place);
    let task = hands_in(&shop, &project, &json!(false));
    let expected = json!({ "word": "not_yet", "products": ["Workshop"], "plugins": ["workshop"] });
    assert_eq!(*steered(&shop.host.task(&task)), expected);
    assert_eq!(*steered(&until_closed(&shop, &task)), Value::Null);

    // One that says so while the agent works and nothing at the end has not said it.
    let task = hands_in(&shop, &project, &json!(false));
    behaves(&shop.place, &json!({ "proves": "yes" }));
    let expected = json!({ "word": "unknown", "products": ["Workshop"], "plugins": ["workshop"] });
    assert_eq!(*steered(&until_closed(&shop, &task)), expected);

    // An agent that Orchard runs itself has no other place where somebody could write.
    let task = shop.host.add_task(&project, "Quiet at noon");
    shop.host.start_phase(&task, "Implement");
    let has_one = |one: &Value| one["result"].is_object();
    let view = shop.host.until(&task, "Implement", has_one);
    assert_eq!(*steered(&view), Value::Null);
    shop.host.stop();
}

/// The next worker goes on with the files of the one before. So whoever wrote to an earlier one also
/// had a hand in the result.
#[test]
fn that_somebody_wrote_to_the_agent_stays_with_the_work() {
    let shop = hands_in_and_ends_soon();
    let project = shop.host.add_project(&shop.place);
    let task = hands_in(&shop, &project, &json!(true));
    let is_yes = |one: &Value| one["result"]["steered"]["word"] == "yes";
    shop.host.until(&task, "Implement", is_yes);
    says(&shop, &Value::Null);
    let expected = json!({ "word": "yes", "products": ["Workshop"], "plugins": ["workshop"] });
    assert_eq!(*steered(&until_closed(&shop, &task)), expected);

    let view = shop.host.until_status(&task, "Implement", "result");
    let (path, mut back) = decide(&view, "Implement", "send_back");
    back["note"] = "Say when.".into();
    let view = shop.host.tap(&path, &back);
    says(&shop, &json!(false));
    let (path, goes_on) = resume(&view, "Implement");
    shop.on_it((path, goes_on));
    let is_second =
        |one: &Value| one["run"]["generation"] == 2 && one["result"]["decision"].is_null();
    shop.host.until(&task, "Implement", is_second);
    assert_eq!(*steered(&until_closed(&shop, &task)), expected);
    shop.host.stop();
}

/// Its first yes to something that it has not heard counts for nothing. The next one does.
#[test]
fn a_lead_hears_that_somebody_wrote_to_the_agent_before_its_yes_counts() {
    let mut shop = Workshop::new("yes", HANDS_IN);
    // Once the agent ended, it is known that nobody wrote. So Orchard may not end it on its own here,
    // however long a busy computer takes for the rest.
    shop.host.stop();
    let stays = ("ORCHARD_LIMITS", "look around=1000|last words=600000");
    shop.host = Orchard::start_as(&shop.place, Some(stays));
    let is_ready = |plugin: &Value| !plugin["accounts"][0].is_null();
    plugin_when(&shop.host, "described", is_ready);
    shop.place.script("lead", "hang\n");
    let project = shop.host.add_project(&shop.place);
    shop.host.add_lead(&project);
    let task = shop.host.add_task(&project, "Quiet hours");
    let packs = shop.host.get("/api/packs");
    let packs = packs.as_array().unwrap().iter();
    let mut flows = packs.flat_map(|pack| pack["workflows"].as_array().unwrap());
    let shown = flows.find(|one| one["id"] == BUILD_A_CHANGE).unwrap();
    let phases = shown["phases"].as_array().unwrap().iter().map(|phase| {
        let who = match phase["name"] == "Implement" {
            true => "lead_when_sure",
            false => "owner",
        };
        json!({ "phase": phase["name"], "who": who, "needs": [] })
    });
    let set = json!({
        "workflow": BUILD_A_CHANGE, "fingerprint": shown["fingerprint"],
        "phases": phases.collect::<Vec<_>>(), "leadAccountId": STAND_IN,
    });
    let accepts = format!("/api/projects/{project}/accepts");
    shop.host.tap(&accepts, &set);
    says(&shop, &json!(false));
    shop.on_it(start(&shop.host.task(&task), "Implement"));

    let with_lead = |one: &Value| one["result"]["offer"]["with"] == "lead";
    let view = shop.host.until(&task, "Implement", with_lead);
    let result = &phase(&view, "Implement")["result"]["id"];
    let lead = "SELECT phase FROM runs JOIN phases ON id=phase WHERE task IS NULL";
    let began = Instant::now();
    let lead = loop {
        if let Some(lead) = shop.place.rows(lead).first() {
            break json!({ "id": lead, "run": { "generation": 1 } });
        }
        assert!(began.elapsed().as_secs() < 20, "no Lead");
        std::thread::sleep(Duration::from_millis(50));
    };
    let call = |tool: &str, given: Value| call(&shop.place, &lead, tool, &given);
    let told = call("take_messages", json!({})).unwrap();
    assert_eq!(told["results"][0]["parts"], 1, "{told:#}");
    let read = |part: i64| {
        let read = call("read_result", json!({ "resultId": result, "part": part }));
        read.unwrap()["pieces"].clone()
    };
    let pieces = read(1);
    let pieces: Vec<_> = pieces.as_array().unwrap().iter().collect();
    let at = pieces.iter().position(|one| one["about"] == "steered");
    let at = at.expect("it says so before the words of the worker");
    assert_eq!(pieces[at + 1]["about"], "workerSays");
    let not_yet = "Orchard cannot tell yet whether somebody also wrote to this agent in Workshop.";
    assert_eq!(pieces[at]["text"], not_yet);

    says(&shop, &json!(true));
    let is_yes = |one: &Value| one["result"]["steered"]["word"] == "yes";
    shop.host.until(&task, "Implement", is_yes);
    let yes = json!({ "resultId": result, "answer": "accept", "reason": "It fits." });
    let refused = call("answer_result", yes.clone()).unwrap_err();
    let news = "Somebody also wrote to this agent in Workshop.";
    assert!(refused.contains(news), "{refused}");
    assert!(refused.contains("nothing was accepted"), "{refused}");
    assert_eq!(read(2), json!([{ "about": "steered", "text": news }]));
    let done = call("answer_result", yes).unwrap();
    assert_eq!(done["accepted"], true, "{done:#}");
    shop.host.stop();
}

/// The same limit as for a run of Orchard's own, see `what-is-told`.
#[test]
fn an_agent_that_writes_without_end_goes_on_and_its_end_is_told() {
    let shop = Workshop::new("yes", WRITES_TOO_MUCH);
    let task = shop.begin();
    let view = shop.host.until_status(&task, "Implement", "stopped");
    assert!(!phase(&view, "Implement")["save"]["commit"].is_null());
    log_is_full_and_has_the_end(&shop.place);
    shop.host.stop();
}

/// Its product still ends agents, but shows no line of them any more. That holds nobody up for good.
#[test]
fn lines_that_never_come_are_told_and_the_work_is_kept() {
    let shop = Workshop::new("yes", "write quiet.txt Half.\nsay Written.\nhang");
    let task = shop.begin();
    shop.until_said(&task, "Written.");
    behaves(&shop.place, &json!({ "proves": "yes", "blind": true }));
    let (path, stop) = shop.stop_tap(&task);
    shop.host.tap(&path, &stop);
    shop.until_said(
        &task,
        "The last lines of this run may be missing here, and Orchard does not ask for them again.",
    );
    shop.until_clean();
    let view = shop.host.until_status(&task, "Implement", "stopped");
    let view = phase(&view, "Implement");
    assert_eq!(view["run"]["setAside"]["files"], 1, "{view:#}");
    shop.host.stop();
}

/// Only its plugin can end the agent that a Host left, so the owner has to bring it back.
#[test]
fn an_agent_whose_plugin_is_missing_needs_the_owner() {
    let mut shop = Workshop::new("yes", "write quiet.txt Half.\nsay Written.\nhang");
    let task = shop.begin();
    shop.until_said(&task, "Written.");
    let agent = shop.agent();
    shop.host.signal("-KILL");
    shop.host.died();
    let (there, away) = (shop.place.path("runners"), shop.place.path("away"));
    let folder = there.join("workshop").canonicalize().unwrap();
    fs::rename(&there, &away).unwrap();

    shop.host = Orchard::start(&shop.place);
    shop.until_said(&task, "Start Orchard again with `--runner`");
    assert_eq!(shop.host.get("/api/inbox")["plugins"], 1);
    let missing = json!([{ "id": "workshop", "name": "workshop", "folder": folder }]);
    assert_eq!(shop.host.get("/api/plugins")["missing"], missing);
    assert!(lives(&agent));
    shop.host.stop();

    // Brought back as Git does it: the same words in files that are new.
    let copied = Command::new("cp").arg("-R").args([&away, &there]).status();
    assert!(copied.unwrap().success());
    shop.host = Orchard::start(&shop.place);
    shop.host.until_status(&task, "Implement", "stopped");
    shop.until_clean();
    assert!(!lives(&agent));
    assert_eq!(shop.host.get("/api/inbox")["plugins"], 0);
    assert_eq!(shop.host.get("/api/plugins")["missing"], json!([]));
    shop.host.stop();
}

/// An older Orchard would not know the agent, and would start another one beside it.
#[test]
fn nobody_goes_back_while_an_agent_of_the_newer_orchard_works() {
    let mut shop = Workshop::new("yes", "say Hello.\nhang");
    shop.host.stop();
    let number = "SELECT CAST(user_version AS TEXT) FROM pragma_user_version";
    let newer = shop.place.rows(number);
    let older = newer[0].parse::<i64>().unwrap() - 1;
    shop.place.rows(&format!("PRAGMA user_version = {older}"));
    shop.host = Orchard::start(&shop.place);
    let task = shop.begin();
    shop.until_said(&task, "Hello.");
    let agent = shop.agent();
    shop.host.signal("-KILL");
    shop.host.died();

    let go_back = |place: &Place| {
        let mut asked = Command::new(own(env!("CARGO_BIN_EXE_orchard")));
        asked.args(["go-back", &older.to_string(), "--data"]);
        asked.arg(place.data()).output().unwrap()
    };
    let refused = go_back(&shop.place);
    let why = String::from_utf8(refused.stderr).unwrap();
    assert!(!refused.status.success(), "{why}");
    assert!(
        why.contains("Implement of \"Quiet hours\", run p3-1, through workshop"),
        "{why}"
    );
    assert!(
        why.contains("Start the newer Orchard once, so that it ends them, and stop it again."),
        "{why}"
    );
    let not_so = "start no older program with this data";
    assert!(why.contains(not_so), "{why}");
    assert_eq!(shop.place.rows(number), newer);
    let notes = shop.place.data().join("private/plugin-notes/p3-1");
    assert!(lives(&agent) && notes.exists());

    // An update of the plugin waits for a yes. Until then a start ends nothing.
    let script = shop.place.path("runners/workshop/plugin.py");
    let program = fs::read_to_string(&script).unwrap();
    fs::write(&script, format!("{program}\n# Newer.\n")).unwrap();
    shop.host = Orchard::start(&shop.place);
    let plugin = plugin_when(&shop.host, "another one", |one| !one.is_null());
    assert!(plugin["agreedAt"].is_null());
    shop.host.stop();
    let refused = go_back(&shop.place);
    let why = String::from_utf8(refused.stderr).unwrap();
    assert!(!refused.status.success(), "{why}");
    assert!(
        why.contains("first agree to that plugin on the Agents and plans page"),
        "{why}"
    );
    assert!(lives(&agent));

    shop.host = Orchard::start(&shop.place);
    shop.agree(&shop.plugin());
    shop.host.until_status(&task, "Implement", "stopped");
    shop.until_clean();
    shop.host.stop();
    assert!(!lives(&agent));
    let done = go_back(&shop.place);
    let why = String::from_utf8(done.stderr).unwrap();
    assert!(done.status.success(), "{why}");
    assert_eq!(shop.place.rows(number), [older.to_string()]);
}

/// The agent of a start that broke off. It ends with the test, also with one that fails.
struct Begun {
    agent: String,
    /// Another process can have its number later.
    started: String,
}

impl std::ops::Deref for Begun {
    type Target = str;

    fn deref(&self) -> &str {
        &self.agent
    }
}

impl Drop for Begun {
    fn drop(&mut self) {
        if !self.started.is_empty() && started(&self.agent) == self.started {
            let kill = ["-KILL", &self.agent];
            let _ = std::process::Command::new("kill").args(kill).status();
        }
    }
}

/// Nothing if it has ended, or if nobody can tell.
fn started(process: &str) -> String {
    let asked = std::process::Command::new("ps")
        .args(["-o", "lstart=", "-p", process])
        .output();
    asked.map_or(String::new(), |said| {
        String::from_utf8_lossy(&said.stdout).trim().into()
    })
}

fn lives(process: &str) -> bool {
    let asked = std::process::Command::new("ps")
        .args(["-p", process])
        .output();
    asked.unwrap().status.success()
}
