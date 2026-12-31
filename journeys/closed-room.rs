// Guards room, rights, data: a program in a room finds no way to the Host, and only one session has its tools
// Runs with: room
// In Orchard: no, A local port. On macOS it is empty.
//! A program in a closed room works with Orchard's tools through the real `orchard mcp`, against a
//! real Host, and looks for a way to anything else of that Host. This test starts the
//! room itself, because no agent of Orchard works in one. What is behind the Host is a stand-in.
#![cfg(target_os = "linux")]

mod host;
#[path = "../crates/runner/tests/common/own_program.rs"]
mod own_program;

use std::{
    collections::BTreeMap,
    fs,
    os::unix::fs::PermissionsExt,
    path::PathBuf,
    sync::{Arc, Mutex, mpsc::Receiver},
    thread::sleep,
    time::{Duration, Instant},
};

use host::{LEAD, Running, WORKER};
use orchard_host::{AboutSessions, Limits, desk::Role};
use orchard_runner::{
    AgentRoom, Event, GuardCommand, Name, Needs, Route, Run, RunFolder, Tools, contract::RoomPlan,
};
use own_program::own;
use serde_json::{Value, json};

/// What a program in the room starts with. `raw` talks past the bridge.
const START: &str = r#"
import json, os, socket, subprocess, sys, time
PORT, ORCHARD = ...
def raw(method, path, token, name, extra="", body=""):
    try:
        with socket.create_connection(("127.0.0.1", PORT), 10) as one:
            one.settimeout(10)
            token = f"Authorization: Bearer {token}\r\n" if token else ""
            one.sendall(f"{method} {path} HTTP/1.1\r\nHost: {name}\r\n{token}{extra}Connection: close\r\n\r\n{body}".encode())
            return b"".join(iter(lambda: one.recv(4096), b"")).decode()
    except OSError as error: return "no " + type(error).__name__
def code(answer): return answer[9:12]
class Bridge:
    def __init__(self, file):
        self.it = subprocess.Popen([ORCHARD, "mcp", "--run", file], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
        self.ask("initialize", {"protocolVersion": "2025-11-25", "capabilities": {}, "clientInfo": {"name": "t", "version": "1"}})
        self.send({"jsonrpc": "2.0", "method": "notifications/initialized"})
    def send(self, what): self.it.stdin.write(json.dumps(what) + "\n"); self.it.stdin.flush()
    def ask(self, method, params):
        self.send({"jsonrpc": "2.0", "id": 1, "method": method, "params": params})
        return json.loads(self.it.stdout.readline())
"#;

struct Stage {
    host: Running,
    dir: tempfile::TempDir,
    root: PathBuf,
    /// What the owner would have been told about its sessions.
    told: Arc<Mutex<Vec<AboutSessions>>>,
}

impl Stage {
    fn new() -> Self {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        for name in ["work", "scratch", "private/home", "tool"] {
            fs::create_dir_all(root.join(name)).unwrap();
        }
        Self {
            host: Running::start(Limits::default()),
            dir,
            root,
            told: Arc::default(),
        }
    }

    fn play(&self, program: &str) -> (Run, Receiver<Event>) {
        let at = |name: &str| self.root.join(name);
        let orchard = own(env!("CARGO_BIN_EXE_orchard"));
        let start = START.replace("...", &format!("{}, {orchard:?}", self.host.port));
        fs::write(at("tool/program.py"), format!("{start}\n{program}")).unwrap();
        for (name, token) in [("own", WORKER), ("other", LEAD)] {
            fs::write(at("tool").join(name), self.host.run_file(token).to_json()).unwrap();
            fs::set_permissions(at("tool").join(name), fs::Permissions::from_mode(0o600)).unwrap();
        }
        fs::set_permissions(at("tool"), fs::Permissions::from_mode(0o700)).unwrap();
        let plan: RoomPlan = serde_json::from_value(json!({
            "program": fs::canonicalize("/usr/bin/python3").unwrap(),
            "args": ["-I", at("tool/program.py")], "readable": [at("tool")], "servers": [],
        }))
        .unwrap();
        let command = |name: &str| GuardCommand {
            program: orchard.clone(),
            args: vec![name.into()],
        };
        let private = at("private");
        let run = RunFolder::open(&at("private/runs"), &Name::new("p1-1").unwrap()).unwrap();
        let told = self.told.clone();
        let tell = move |about| told.lock().unwrap().push(about);
        let room = AgentRoom::try_out(&private, &command("room")).unwrap();
        let needs = Needs {
            plan: &plan,
            confirmed: &plan,
            closed: &[&private],
            run: &run,
            folder: &at("work"),
            scratch: &at("scratch"),
            home: &at("private/home"),
            readable: &[],
            routes: &BTreeMap::<String, Route>::new(),
            proxy: None,
            tools: Tools {
                port: self.host.port,
                take: self.host.room_tools.of_one_session(WORKER, tell),
            },
        };
        room.start(&needs, &command("guard"), &command("room"))
            .unwrap()
    }
}

/// What the program printed.
fn told(events: &Receiver<Event>) -> Value {
    let mut lines = vec![];
    loop {
        match events.recv_timeout(Duration::from_secs(40)).unwrap() {
            Event::Line(line) => lines.push(line.text),
            Event::Ended(ended) => {
                assert!(ended.stopped.confirmed, "{ended:?}");
                let said = lines
                    .iter()
                    .find_map(|line| serde_json::from_str(line).ok());
                return said.unwrap_or_else(|| panic!("{lines:?}"));
            }
            _ => {}
        }
    }
}

#[test]
fn a_run_in_a_room_has_its_own_tools_and_nothing_else_of_the_host() {
    let stage = Stage::new();
    let runtime = tokio::runtime::Runtime::new().unwrap();
    // The owner is signed in, and the room even knows the session.
    let owner = runtime.block_on(stage.host.sign_in());
    let page: String =
        stage
            .host
            .signed(&owner)
            .iter()
            .fold(String::new(), |all, (name, value)| {
                if *name == "Host" {
                    all
                } else {
                    all + &format!("{name}: {value}\\r\\n")
                }
            });
    let program = format!(
        r#"
tool = os.path.dirname(__file__)
own, other = ("{WORKER}", "{LEAD}")
address, name = "127.0.0.1:" + str({port}), "orchard.localhost:" + str({port})
bridge = Bridge(tool + "/own")
listed = [one["name"] for one in bridge.ask("tools/list", {{}})["result"]["tools"]]
brief = bridge.ask("tools/call", {{"name": "get_brief", "arguments": {{}}}})["result"]
page = "{page}"
proxy = int(os.environ["HTTPS_PROXY"].rsplit(":", 1)[1])
def through(server):
    with socket.create_connection(("127.0.0.1", proxy), 10) as one:
        one.sendall(f"CONNECT {{server}} HTTP/1.1\r\n\r\n".encode()); return one.recv(99).decode()[9:12]
print(json.dumps({{
    "listed": "get_brief" in listed, "brief": brief.get("isError", False),
    "own": bridge.ask("tools/list", {{}})["result"]["tools"] != [],
    "another run": [code(raw("GET", "/worker/tools", other, address)),
        code(raw("POST", "/worker/tools/finish", other, address, "Content-Length: 0\r\n")),
        code(raw("GET", "/worker/tools", None, address)), code(raw("GET", "/worker/tools", "", address)),
        code(raw("GET", "/worker/tools", own, address, f"Authorization: Bearer {{other}}\r\n"))],
    "other routes": [code(answer) + " " * ("no such address" in answer) for answer in (raw("GET", path, own, address) for path in
        ("/worker/token", "/worker", "/worker/tools/../token", "/worker/tools/%2e%2e/token", "/reader/tools", "//worker/token"))],
    "the page": [code(raw(method, path, token, name, page)) for token in (None, own) for method, path in
        (("GET", "/"), ("GET", "/api/session"), ("GET", "/api/inbox"), ("POST", "/api/session"), ("GET", "/worker/tools"))],
    "the proxy": [through(one) for one in (address, name, f"localhost:{port}", f"127.1:{port}")],
}}), flush=True)
"#,
        port = stage.host.port
    );
    let (_run, events) = stage.play(&program);
    let said = told(&events);
    assert_eq!(said["listed"], true, "{said}");
    assert_eq!(said["brief"], false);
    assert_eq!(said["own"], true);
    assert_eq!(said["another run"], json!(vec!["403"; 5]));
    assert_eq!(
        said["other routes"],
        json!(["404 ", "404 ", "404 ", "404 ", "404 ", "404"])
    );
    assert_eq!(
        said["the page"],
        json!([
            "403", "403", "403", "403", "403", "404", "404", "404", "404", "403"
        ]),
        "{said}"
    );
    assert_eq!(said["the proxy"], json!(vec!["403"; 4]));
    assert!(!stage.host.desk.ended.lock().unwrap().contains(&Role::Lead));
    // Outside the room, both would have been good.
    let ask = |path: &'static str, headers: Vec<(&'static str, String)>| {
        runtime
            .block_on(stage.host.ask("GET", path, &headers, ""))
            .status
    };
    assert_eq!(ask("/api/inbox", stage.host.signed(&owner)), 200);
    let lead = vec![
        ("Host", stage.host.address()),
        ("Authorization", format!("Bearer {LEAD}")),
    ];
    assert_eq!(ask("/worker/tools", lead), 200);
}

/// What each test of the sessions begins with. `name` is what a product says of its session.
const SESSIONS: &str = r#"
file = os.path.dirname(__file__) + "/own"
def lists(bridge): return len(bridge.ask("tools/list", {})["result"]["tools"]) > 0
def saves(bridge, name=None):
    meta = {} if name is None else {"_meta": {"sessionId": name}}
    said = bridge.ask("tools/call", {"name": "save_progress", "arguments": {"note": "x"}, **meta})["result"]
    return said["content"][0]["text"][:200] if said["isError"] else "saved"
"#;
const REFUSED: &str = "Orchard's tools for this run belong to another session. Nothing was done. \
                       End your turn now.";

/// A product can start the tools for a second agent in the same room, with the same token. And it
/// can start them again for the same one, for a helper or after a long pause.
#[test]
fn only_the_session_that_calls_a_tool_first_has_the_tools_of_a_room() {
    let stage = Stage::new();
    let program = r#"
helper, agent, second = Bridge(file), Bridge(file), Bridge(file)
said = {"lists": [lists(one) for one in (helper, agent, second)]}
said["own"] = [saves(helper, "one"), saves(agent, "one")]
said["others"] = [saves(second, name) for name in ("two", None, "", 7, "o" * 1001)] + [saves(agent, "two")]
for one in (helper, agent): one.it.stdin.close(); one.it.wait()
said["later"] = [saves(Bridge(file), "one"), saves(Bridge(file), "two"), lists(second)]
print(json.dumps(said), flush=True)
"#;
    let (_run, events) = stage.play(&format!("{SESSIONS}{program}"));
    let said = told(&events);
    assert_eq!(said["lists"], json!([true, true, true]), "{said}");
    assert_eq!(said["own"], json!(["saved", "saved"]), "{said}");
    assert_eq!(said["others"], json!(vec![REFUSED; 6]), "{said}");
    assert_eq!(said["later"], json!(["saved", REFUSED, true]), "{said}");
    assert_eq!(
        *stage.told.lock().unwrap(),
        [AboutSessions::Another],
        "once"
    );
}

/// Then Orchard cannot tell them apart, and an honest run counts for more than one that is mixed up.
#[test]
fn calls_that_name_no_session_are_all_from_the_same_one() {
    let stage = Stage::new();
    let program = r#"
helper, agent = Bridge(file), Bridge(file)
print(json.dumps([saves(helper), [saves(agent, name) for name in (None, "", 7, "o" * 1001)], saves(agent, "one")]), flush=True)
"#;
    let (_run, events) = stage.play(&format!("{SESSIONS}{program}"));
    assert_eq!(told(&events), json!(["saved", vec!["saved"; 4], REFUSED]));
    let expected = [AboutSessions::CannotTell, AboutSessions::Another];
    assert_eq!(*stage.told.lock().unwrap(), expected);
}

/// Both have a running tool already, so their calls come as close together as two sessions can.
#[test]
fn of_two_sessions_that_call_at_once_one_has_the_tools() {
    let stage = Stage::new();
    let program = r#"
import threading
start, said = threading.Barrier(2), {}
def calls(bridge, name): start.wait(); said[name] = saves(bridge, name)
both = [threading.Thread(target=calls, args=(Bridge(file), name)) for name in ("one", "two")]
for one in both: one.start()
for one in both: one.join()
print(json.dumps(sorted(said.values())), flush=True)
"#;
    let (_run, events) = stage.play(&format!("{SESSIONS}{program}"));
    assert_eq!(told(&events), json!([REFUSED, "saved"]));
    assert_eq!(stage.host.desk.done(), ["save x"]);
}

/// After a lost answer `orchard mcp` asks the same again, with the same number.
#[test]
fn a_repeated_call_from_a_room_counts_once() {
    let stage = Stage::new();
    let program = r#"
def tells(call, session):
    body = json.dumps({"expected": "e", "observed": "o", "impact": "none"})
    extra = f"Content-Type: application/json\r\nContent-Length: {len(body)}\r\nX-Orchard-Call: {call}\r\nX-Orchard-Session: {session * 64}\r\n"
    return code(raw("POST", "/worker/tools/submit_feedback", "worker-token", f"127.0.0.1:{PORT}", extra, body))
print(json.dumps([tells("one", "a"), tells("one", "a"), tells("one", "b"), tells("two", "a")]), flush=True)
"#;
    let (_run, events) = stage.play(program);
    assert_eq!(told(&events), json!(["200", "200", "403", "200"]));
    assert_eq!(stage.host.desk.done(), ["feedback e", "feedback e"]);
}

/// The proxy, its unfinished questions and the tools, all at once.
#[test]
fn the_host_answers_while_a_room_floods_it() {
    let stage = Stage::new();
    let home = stage.root.join("private/home");
    let (_run, events) = stage.play(
        r#"
import threading
home, proxy = os.environ["HOME"], int(os.environ["HTTPS_PROXY"].rsplit(":", 1)[1])
held, over = [], time.time() + 8
def flood(port, first):
    while time.time() < over:
        try:
            one = socket.create_connection(("127.0.0.1", port), 1); one.sendall(first)
            if len(held) < 300: held.append(one)
            else: one.close()
        except OSError: pass
for port, first in ((proxy, b"CONNECT a"), (proxy, b"CONNECT a.example:1 HTTP/1.1\r\n\r\n"), (PORT, b"GET /worker"), (PORT, b"GET / HTTP/1.1\r\n\r\n")):
    threading.Thread(target=flood, args=(port, first), daemon=True).start()
while len(held) < 150: time.sleep(0.01)
open(home + "/full", "w").close()
while time.time() < over: time.sleep(0.1)
for one in held: one.close()
time.sleep(0.5)
print(json.dumps([code(raw("GET", "/worker/tools", "worker-token", f"127.0.0.1:{PORT}"))]), flush=True)
"#,
    );
    let end = Instant::now() + Duration::from_secs(20);
    while !home.join("full").exists() {
        assert!(Instant::now() < end, "it never got that far");
        sleep(Duration::from_millis(10));
    }
    let runtime = tokio::runtime::Runtime::new().unwrap();
    let owner = runtime.block_on(stage.host.sign_in());
    let (mut longest, mut asked) = (Duration::ZERO, 0);
    let end = Instant::now() + Duration::from_secs(4);
    while Instant::now() < end {
        let began = Instant::now();
        let headers = stage.host.signed(&owner);
        let answer = runtime.block_on(stage.host.ask("GET", "/api/inbox", &headers, ""));
        assert_eq!(answer.status, 200);
        longest = longest.max(began.elapsed());
        asked += 1;
    }
    eprintln!("asked {asked} times, the longest took {longest:?}");
    assert!(longest < Duration::from_secs(1), "{longest:?}");
    assert_eq!(told(&events), json!(["200"]), "and the room itself again");
    drop(stage.dir);
}
