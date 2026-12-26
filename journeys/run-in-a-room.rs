//! A plugin whose agent works in a closed room: the owner starts a phase on it, Orchard builds the
//! room and starts the plugin's program in there, the agent works through Orchard's tools, and the
//! place of the run is free only once its room has ended.
//!
//! The program in the room starts Orchard's stand-in, as the server of a real product would start
//! its agent. `product.json` says how the plugin behaves, and `how` what goes wrong in the room.
//! Only a debug build starts such a run, and only with `ORCHARD_OPENS_ROOMS`.
#![cfg(target_os = "linux")]

mod program;

use std::{
    fs,
    io::{Read, Write},
    net::TcpListener,
    os::unix::fs::PermissionsExt,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    thread::{scope, sleep, spawn},
    time::{Duration, Instant},
};

use program::*;
use serde_json::{Value, json};

const PLUGIN: &str = r#"
import json, os, secrets, sqlite3, stat, sys, time
from pathlib import Path

PLACE = Path("PLACE")
AGENT = PLACE / "owner/agent"
product = json.loads((PLACE / "product.json").read_text())
ask = json.loads(sys.stdin.readline())
files = Path(ask.get("files", "/nowhere"))
home = files / "home"


# Once the room runs, everything in `home` is foreign, and this process has all rights of the owner.
# So it follows no link there, takes nothing but files, and writes only under names nobody can guess.
def inside(name):
    """The folder in `home` that a name is in, and the last part of the name."""
    *way, last = name.split("/")
    place = os.open(home, os.O_DIRECTORY | os.O_NOFOLLOW)
    for part in way:
        around, place = place, os.open(part, os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=place)
        os.close(around)
    return place, last


def read(name):
    """`None` if there is no such file, and also if it is a link or anything else."""
    try:
        place, last = inside(name)
        file = os.open(last, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=place)
    except OSError:
        return None
    with open(file, "rb") as file:
        is_file = stat.S_ISREG(os.fstat(file.fileno()).st_mode)
        return file.read().decode(errors="replace") if is_file else None


def put(name, what):
    place, last = inside(name)
    new = secrets.token_hex(16)
    file = os.open(new, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600, dir_fd=place)
    with open(file, "w") as file:
        file.write(what)
    os.replace(new, last, src_dir_fd=place, dst_dir_fd=place)


def add(name, line):
    with (PLACE / name).open("a") as file:
        file.write(line + "\n")


def is_recorded(what):
    with sqlite3.connect(f"file:{PLACE}/data/private/orchard.db?mode=ro", uri=True) as store:
        found = store.execute(f"SELECT {what} FROM plugin_runs WHERE run=?", [ask["run"]])
        assert found.fetchone() == (1,), f"asked before it was recorded: {what}"


def describe():
    can = dict.fromkeys(
        ("ownTools", "cleanSetup", "ownerSetup", "seesSent", "confirmStop"), "yes")
    can |= dict.fromkeys(("goesOn", "sandbox", "model", "effort"), "no")
    names = ["somebody", *product.get("others", {})]
    return {"format": 1, "name": "Workshop", "version": "1", "accounts": [{
        "id": name, "name": "Agent", "version": "1", "pays": "nobody",
        "reach": "orchard_only", "about": "It follows a script.", "ready": {"is": "yes"},
        "can": can, "calls": ["room"],
    } for name in names]}


def room():
    return {
        "is": "room", "program": os.path.realpath("/usr/bin/python3"),
        "args": ["-I", str(AGENT / "host.py"), *product.get("args", [])],
        "readable": [str(AGENT)],
        "servers": product.get("others", {}).get(ask["account"], product.get("servers", [])),
        # One from before that was possible does not say it at all.
        **{name: product[name] for name in ["pinned"] if name in product},
    }


def prepare():
    is_recorded("1")
    add("prepared", ask["run"])
    (home / "talk").mkdir(parents=True, exist_ok=True)
    (files / "ask.json").write_text(json.dumps(ask))
    return {"is": "prepared"}


def go():
    is_recorded("go_at IS NOT NULL")
    add("asked", ask["run"])
    end = time.monotonic() + product.get("waits", 20)
    while read("ready") is None:
        if time.monotonic() > end or (PLACE / "gives up").exists():
            return {"is": "refused", "why": "Its program is not ready"}
        time.sleep(0.02)
    demands = json.loads((files / "ask.json").read_text())
    tools = demands["place"]["tools"]
    before = (PLACE / "starts").read_text().split() if (PLACE / "starts").exists() else []
    try:
        put("talk/session.json", json.dumps({
            "run": str(len(before) + 1), "folder": demands["place"]["folder"],
            "tools": [tools["program"], *tools["args"]],
            "programs": demands["place"].get("programs"),
            "script": "lead.txt" if demands["title"].startswith("Lead of") else "implement.txt",
        }))
    except OSError:
        return {"is": "refused", "why": "Its home folder is not as it was"}
    add("starts", ask["run"])
    return {"is": "started"}


def picture():
    # What it knows is what the program in the room wrote. It cannot see whether that still runs.
    # First whether it is over, so that no line comes after the last one.
    is_over = read("ended") is not None or (files / "closed").exists()
    place, said = int(ask["after"] or 0), (read("talk/said") or "").split("\n")[:-1]
    said = [
        json.loads(line) if line.startswith("{") else {"kind": "problem", "text": line}
        for line in said
    ]
    is_done = bool(said) and said[-1]["kind"] == "finished"
    lines = [
        {"kind": one["kind"], "text": one["text"][:4000], "sent": False}
        for one in said if one["kind"] != "finished"
    ]
    state = {"is": "working", "turn": "1"}
    if is_over:
        end = "completed" if is_done else "interrupted"
        state = {"is": "over", "turn": "1", "end": {"is": end}}
    return {
        "is": "seen", "thread": "thread-7", "state": state, "lines": lines[place:],
        "facts": dict.fromkeys(("model", "effort", "tokens", "context", "agents", "commands")),
        "missing": "nothing", "next": str(max(place, len(lines))), "last": is_over,
    }


def look():
    end = time.monotonic() + ask["wait"] / 1000
    while True:
        now = picture()
        if now["lines"] or now["last"] or time.monotonic() > end:
            return now
        time.sleep(0.05)


def stop():
    # Orchard ends the room first. So nothing of what it runs may be there any more.
    for process in Path("/proc").glob("[0-9]*/cmdline"):
        try:
            if str(AGENT).encode() in process.read_bytes():
                add("wrong", f"It still runs: {process.read_bytes()}")
        except OSError:
            pass
    add("stopped", ask["run"])
    if files.exists():
        (files / "closed").touch()
    if (PLACE / "holds").exists():
        return {"left": "something", "why": "Its session waits"}
    return {"left": "nothing"}


print(json.dumps({"call": ask["call"], **globals()[ask["call"]]()}), flush=True)
"#;

const PROGRAM: &str = r#"
import json, os, signal, socket, subprocess, sys, threading, time
from pathlib import Path

agent, home = Path(__file__).parent, Path(os.environ["HOME"])
talk, private = home / "talk", Path(__file__).parent.parent / "private"
how = (agent / "how").read_text()


def beats():
    n = 0
    while True:
        (home / "beat").write_text(str(n))
        n += 1
        time.sleep(0.02)


threading.Thread(target=beats, daemon=True).start()
print("I am up.", flush=True)
if how == "never ready":
    time.sleep(600)
if how == "breaks at once":
    sys.exit("I broke.")
if how.startswith("calls "):
    port = int(os.environ["HTTPS_PROXY"].rsplit(":", 1)[1])
    with socket.create_connection(("127.0.0.1", port)) as way_out:
        way_out.sendall(f"CONNECT {how[6:]} HTTP/1.1\r\n\r\n".encode())
        print("It got", way_out.recv(100).split(b"\r\n")[0].decode(), flush=True)
if how == "leads out what it gets":
    for name in ("session.json", "session.new"):
        (talk / name).symlink_to(private / "session.json")
if how == "leads out of its folder":
    talk.rename(home / "before")
    talk.symlink_to(private)
(home / "ready").touch()
while (talk / "session.json").is_symlink() or not (talk / "session.json").exists():
    time.sleep(0.02)
session = json.loads((talk / "session.json").read_text())
if how == "looks at its token":
    # Its tools get the file as their last argument.
    print("Beside its token:", os.listdir(Path(session["tools"][-1]).parent), flush=True)
if how in ("leads out what it says", "leads out its folder and what it says"):
    if how == "leads out what it says":
        (talk / "said").symlink_to(private / "said")
    else:
        talk.rename(home / "before")
        talk.symlink_to(private)
    (home / "ended").touch()
    time.sleep(600)
installs = agent.parent / ".local/share/mise/installs"


def looks_at_what_is_pinned():
    def tried(act):
        try:
            return act()
        except OSError:
            return "no"
    links = [Path(folder) for folder in (session["programs"] or {"path": []})["path"]]
    print("Pinned:", json.dumps({
        "versions": [name for name in ("22.23.4", "24.1.0") if (installs / "node" / name).exists()],
        "links": [one.name for folder in links for one in sorted(folder.iterdir())],
        "says": tried(lambda: subprocess.check_output([links[0] / "node"], text=True).strip() if links else "no"),
        "adds": [tried(lambda: (folder / "new").touch()) for folder in links],
        "settings": tried(lambda: (installs / "node/22.23.4/etc/npmrc").read_text()),
        "writes": tried(lambda: (installs / "node/22.23.4/new").write_text("x")),
        "cache": tried(lambda: os.listdir(agent.parent / ".npm")),
        "programs": session["programs"],
    }), flush=True)


if how == "looks at what is pinned":
    looks_at_what_is_pinned()
if how == "is stubborn":
    signal.signal(signal.SIGTERM, signal.SIG_IGN)


def starts(script, said, name="its own"):
    named = [] if how == "a nameless helper is first" else ["--session", name]
    return subprocess.Popen(
        ["ORCHARD", "stand-in", "--script", agent / script, "--run", session["run"], *named,
         "--mcp", *session["tools"]],
        cwd=session["folder"], stdin=subprocess.DEVNULL, stdout=said, stderr=said,
    )


# Somebody opens a second session in the product, which starts an agent beside the one of the run.
if how == "another is first":
    starts("another.txt", None, "another").wait()
if how.endswith("helper is first"):
    starts("another.txt", None).wait()
with (talk / "said").open("w") as said:
    one = starts(session["script"], said)
if how == "another comes":
    while "Written." not in (talk / "said").read_text():
        time.sleep(0.02)
    starts("another.txt", None, "another").wait()
    (home / "another").touch()
if how == "looks at what is pinned":
    while "Written." not in (talk / "said").read_text():
        time.sleep(0.02)
    looks_at_what_is_pinned()
if how == "breaks later":
    while "Written." not in (talk / "said").read_text():
        time.sleep(0.02)
    sys.exit("I broke.")
one.wait()
if how == "ends unseen":
    sys.exit()
(home / "ended").touch()
if how == "ends with it":
    sys.exit()
time.sleep(600)
"#;

const WORKS: &str = r#"
call get_brief {}
say I read the brief.
write quiet.txt From 22 to 7 nothing rings.
call save_progress {"note": "Written"}
call finish_phase {"summary": "Quiet at night", "gaps": []}
say I am done.
finish
"#;

const HANGS: &str = "call get_brief {}\nwrite quiet.txt Half.\nsay Written.\nhang\n";

/// The owner attached the plugin, agreed to it and confirmed its account with its room.
struct Workshop {
    place: Place,
    host: Orchard,
    account: String,
    project: String,
}

impl Workshop {
    fn new(how: &str, script: &str) -> Self {
        Self::with(&json!({}), how, script)
    }

    fn with(product: &Value, how: &str, script: &str) -> Self {
        let place = Place::new();
        let (folder, agent) = (place.path("runners/workshop"), place.path("owner/agent"));
        fs::create_dir_all(&folder).unwrap();
        fs::create_dir_all(&agent).unwrap();
        let orchard = own(env!("CARGO_BIN_EXE_orchard"));
        let plugin = PLUGIN.replace("\"PLACE\"", &format!("{:?}", place.path("")));
        let program = PROGRAM.replace("\"ORCHARD\"", &format!("{orchard:?}"));
        fs::write(folder.join("plugin.py"), plugin).unwrap();
        fs::write(agent.join("host.py"), program).unwrap();
        let manifest = json!({
            "format": 1, "name": "workshop", "version": "1.0.0", "description": "For tests.",
            "command": ["python3", "-B", "./plugin.py"], "environment": [],
        });
        fs::write(folder.join("runner.json"), manifest.to_string()).unwrap();
        if let Some(proxy) = product["proxy"].as_str() {
            fs::write(place.path("room-proxy"), proxy).unwrap();
        }
        behaves(&place, product);
        goes(&place, how);
        plays(&place, script);

        let host = start_host(&place, &[]);
        let project = host.add_project(&place);
        let plugin = plugin_when(&host, "attached", |plugin| !plugin.is_null());
        let needs = json!({ "needs": plugin["needs"] });
        host.tap("/api/plugins/workshop/agree", &needs);
        let is_there = |plugin: &Value| !plugin["accounts"][0]["room"].is_null();
        let offered = plugin_when(&host, "described", is_there)["accounts"][0].clone();
        assert_eq!(offered["notes"], json!([]), "nothing waits for Orchard");
        let confirm = json!({ "theirs": offered["theirs"], "shown": offered["shown"] });
        let confirmed = host.tap("/api/plugins/workshop/accounts", &confirm);
        let account = &confirmed["accounts"][0];
        assert!(account["why"].is_null(), "{account:#}");
        let account = text(&account["account"]).to_owned();
        Self {
            place,
            host,
            account,
            project,
        }
    }

    fn on_it(&self, (path, mut body): (String, Value)) -> (String, Value) {
        self.host.choose(&mut body, &self.account);
        (path, body)
    }

    /// Its Host waits at `point`, with a task that just began.
    fn at(point: &str, how: &str, script: &str) -> (Self, Hold, String) {
        let mut shop = Self::new(how, script);
        shop.host.stop();
        let (at, hold) = Hold::at(&shop.place, point);
        shop.host = again(&shop.place, &[("ORCHARD_HOLD_AT", &at)]);
        hold.on();
        let task = shop.begin();
        hold.until_there();
        (shop, hold, task)
    }

    fn begin(&self) -> String {
        let task = self.host.add_task(&self.project, "Quiet hours");
        let (path, body) = self.on_it(start(&self.host.task(&task), "Implement"));
        self.host.tap(&path, &body);
        task
    }

    fn go_on(&self, task: &str) {
        let (path, mut body) = self.on_it(resume(&self.host.task(task), "Implement"));
        body["reviewed"] = true.into();
        self.host.tap(&path, &body);
    }

    /// The end of its run is open, so nobody else starts here.
    fn is_taken(&self, task: &str) {
        let view = self.host.task(task);
        let run = &phase(&view, "Implement")["run"];
        assert_eq!(run["closing"], true, "{view:#}");
        let (path, mut body) = self.on_it(resume(&view, "Implement"));
        body["reviewed"] = true.into();
        self.host.refused(&path, &body);
        let kept = |folder: &str| self.place.data().join(folder).read_dir().unwrap().count();
        assert_eq!((kept("private/plugin-notes"), kept("private/runs")), (1, 1));
    }

    fn log(&self, task: &str) -> String {
        self.host
            .log_text(phase(&self.host.task(task), "Implement"))
    }

    fn lines(&self, task: &str) -> Vec<Value> {
        let log = self.host.log(phase(&self.host.task(task), "Implement"));
        log.as_array().unwrap().clone()
    }

    /// Of every line in the log that says exactly this.
    fn kinds(&self, task: &str, words: &str) -> Vec<Value> {
        let lines = self.lines(task).into_iter();
        let lines = lines.filter(|line| line["text"] == words);
        lines.map(|line| line["kind"].clone()).collect()
    }

    fn until_said(&self, task: &str, words: &str) {
        until(
            || self.log(task).contains(words),
            || self.log(task) + "\nnever said: " + words,
        );
    }

    fn stop(&self, task: &str) {
        let view = self.host.task(task);
        let view = phase(&view, "Implement");
        let path = format!("/api/phases/{}/stop", text(&view["id"]));
        let body = json!({ "generation": view["run"]["generation"] });
        self.host.tap(&path, &body);
    }

    /// How the run ended, in the words that the owner reads.
    fn ended(&self, task: &str) -> String {
        let view = self.host.until_status(task, "Implement", "stopped");
        text(&phase(&view, "Implement")["run"]["detail"]).to_owned()
    }

    fn count(&self, name: &str) -> usize {
        let lines = fs::read_to_string(self.place.path(name));
        lines.unwrap_or_default().lines().count()
    }

    /// Whether a program is at work in the room of the only run so far.
    fn works(&self) -> bool {
        works(&self.place)
    }
    /// Nothing of any run is left, and the plugin was told to stop each one, after the end of its room.
    fn until_clean(&self) {
        let left = |folder: &str| {
            let folder = fs::read_dir(self.place.data().join(folder));
            folder.map_or(0, Iterator::count)
        };
        let all = || {
            let own = ["work", "programs", "private/plugin-notes", "private/runs"];
            own.map(left).iter().sum::<usize>()
        };
        until(|| all() == 0, || "something of it is left".into());
        let wrong = fs::read_to_string(self.place.path("wrong"));
        assert!(wrong.is_err(), "{wrong:?}");
        let runs = |name: &str| fs::read_to_string(self.place.path(name)).unwrap_or_default();
        let (prepared, stopped) = (runs("prepared"), runs("stopped"));
        for run in prepared.lines() {
            let is_told = stopped.lines().any(|one| one == run);
            assert!(is_told, "the plugin never heard of the end of {run}");
        }
    }
}

/// Whether something writes in the home folder of the only run. Its notes can be gone already.
fn works(place: &Place) -> bool {
    let notes = place.data().join("private/plugin-notes");
    let beat = || {
        let run = fs::read_dir(&notes).ok()?.next()?.ok()?;
        fs::read_to_string(run.path().join("home/beat")).ok()
    };
    let before = beat();
    sleep(Duration::from_millis(200));
    let after = beat();
    after.is_some() && after != before
}

fn start_host(place: &Place, more: &[(&str, &str)]) -> Orchard {
    let home = place.path("owner");
    let mut variables = vec![
        ("HOME", home.to_str().unwrap()),
        ("ORCHARD_OPENS_ROOMS", "1"),
    ];
    variables.extend(more);
    Orchard::start_with(&own(env!("CARGO_BIN_EXE_orchard")), place, &variables)
}

/// Another Host on the same data, once it knows the plugin.
fn again(place: &Place, more: &[(&str, &str)]) -> Orchard {
    let host = start_host(place, more);
    plugin_when(&host, "described", |plugin| {
        !plugin["accounts"][0]["room"].is_null()
    });
    host
}

fn behaves(place: &Place, product: &Value) {
    let new = place.path("product.new");
    fs::write(&new, product.to_string()).unwrap();
    fs::rename(new, place.path("product.json")).unwrap();
}

fn goes(place: &Place, how: &str) {
    fs::write(place.path("owner/agent/how"), how).unwrap();
}

fn plays(place: &Place, script: &str) {
    fs::write(place.path("owner/agent/implement.txt"), script).unwrap();
}

fn only(folder: &Path) -> PathBuf {
    let mut all = fs::read_dir(folder).unwrap();
    all.next().unwrap().unwrap().path()
}

fn until(is: impl Fn() -> bool, why: impl Fn() -> String) {
    let began = Instant::now();
    while !is() {
        assert!(began.elapsed().as_secs() < 40, "{}", why());
        sleep(Duration::from_millis(50));
    }
}

#[test]
fn a_phase_is_built_in_a_closed_room_and_accepted() {
    let shop = Workshop::new("", WORKS);
    let task = shop.begin();
    let done = shop.host.until_checked(&task, "Implement");
    assert_eq!(phase(&done, "Implement")["status"], "result");
    shop.until_said(&task, "I am done.");
    shop.until_clean();
    let log = shop.log(&task);
    for line in ["I am up.", "I read the brief.", "I am done."] {
        assert_eq!(log.matches(line).count(), 1, "{line}: {log}");
    }
    assert!(!log.contains("\"token\""), "{log}");
    // The program says that on its error output, as many do, and nothing was wrong.
    assert_eq!(shop.kinds(&task, "I am up."), ["room"]);
    let log = shop.lines(&task);
    assert!(log.iter().all(|line| line["kind"] != "problem"), "{log:#?}");
    // Its checks find no programs, because the made-up home folder has none.
    shop.host.accept(&task, "Implement", true);
    assert_eq!(shop.count("starts"), 1);
    shop.host.stop();
}

/// Each start of a run comes the same way, and each run has a room of its own.
#[test]
fn whoever_goes_on_after_a_stop_or_a_question_gets_a_room_too() {
    let asks = json!({
        "kind": "clarification", "goal": "Test it", "situation": "There is one file.",
        "ask": "Where do the cases go?", "blocking": true, "safeDefault": "Wait.",
    });
    let script = format!(
        "{HANGS}\n== run 2\ncall get_brief {{}}\ncall request_help {asks}\n\
         say I asked.\nfinish\n\n== run 3\ncall take_messages {{}}{WORKS}"
    );
    let shop = Workshop::new("", &script);
    let task = shop.begin();
    shop.until_said(&task, "Written.");
    let brief = shop.host.task(&task);
    let brief = call(
        &shop.place,
        phase(&brief, "Implement"),
        "get_brief",
        &json!({}),
    );
    let tried_in = brief.unwrap()["commands"]["triedIn"].to_string();
    assert!(tried_in.contains("in a closed room"), "{tried_in}");
    shop.stop(&task);
    let ended = shop.ended(&task);
    assert!(ended.contains("You stopped it"), "{ended}");
    shop.until_clean();
    shop.go_on(&task);
    shop.host.until_status(&task, "Implement", "asks");
    shop.until_clean();
    let view = shop.host.task(&task);
    let (path, mut body) = answer(&view, &view["requests"][0]);
    body.as_object_mut().unwrap().remove("responseId");
    body["note"] = "Beside it.".into();
    shop.host.tap(&path, &body);
    shop.host.until_status(&task, "Implement", "continue");
    shop.go_on(&task);
    shop.host.until_status(&task, "Implement", "result");
    shop.until_clean();
    assert_eq!(shop.count("starts"), 3);
    shop.host.stop();
}

#[test]
fn a_lead_works_in_a_closed_room() {
    let mut shop = Workshop::new("", HANGS);
    let lead = "call get_brief {}\nwrite notes.md It is quiet.\nhang\n";
    fs::write(shop.place.path("owner/agent/lead.txt"), lead).unwrap();
    let path = format!("/api/projects/{}/lead", shop.project);
    let account = json!({ "accountId": shop.account, "startsItself": false });
    shop.host.tap(&path, &account);
    let message = json!({
        "text": "Hello.", "generation": 0, "working": false, "newest": 0, "reviewed": false,
    });
    let (path, body) = shop.on_it((format!("{path}/messages"), message));
    shop.host.tap(&path, &body);
    let written = || {
        let work = fs::read_dir(shop.place.data().join("work"));
        let mut all = work.into_iter().flatten();
        all.any(|one| one.unwrap().path().join("notes.md").exists())
    };
    until(written, || "the Lead wrote nothing".into());
    assert!(shop.works());
    // Closing ends the room, and the next Host finishes what is left.
    shop.host.stop();
    shop.host = again(&shop.place, &[]);
    shop.until_clean();
    shop.host.stop();
}

#[test]
fn an_agent_whose_room_ends_with_it_has_ended_as_its_plugin_says() {
    let shop = Workshop::new("ends with it", "call get_brief {}\nsay I forgot.\nfinish\n");
    let task = shop.begin();
    let ended = shop.ended(&task);
    assert_eq!(ended, "It ended its turn without a result or a question.");
    shop.until_said(&task, "I forgot.");
    shop.until_clean();
    shop.host.stop();
}

/// Nobody tells the plugin, so only Orchard can know it.
#[test]
fn a_room_that_breaks_ends_the_run_and_the_work_is_kept() {
    let shop = Workshop::new("breaks later", HANGS);
    let task = shop.begin();
    let ended = shop.ended(&task);
    let broke = |ended: &str| {
        let words = "The program in its closed room has ended. It ended with code 1";
        ended.contains(words) && ended.ends_with("Its last line was: I broke.")
    };
    assert!(broke(&ended), "{ended}");
    shop.until_clean();
    let view = shop.host.task(&task);
    let aside = &phase(&view, "Implement")["run"]["setAside"]["files"];
    assert_eq!(*aside, 1, "{view:#}");
    assert_eq!(shop.kinds(&task, "I broke."), ["room"]);

    // While the plugin still waits for it, that is said too.
    behaves(&shop.place, &json!({ "waits": 3 }));
    goes(&shop.place, "breaks at once");
    let task = shop.begin();
    let ended = shop.ended(&task);
    let refused = "The plugin workshop did not start the agent in its closed room. It says: Its \
                   program is not ready.";
    assert!(ended.contains(refused) && broke(&ended), "{ended}");
    shop.until_clean();
    assert_eq!(shop.count("starts"), 1, "only the first one");
    shop.host.stop();
}

/// Its plugin never saw how the agent ended. What the agent handed in was there before.
#[test]
fn a_room_that_ends_by_itself_takes_no_result_back() {
    let shop = Workshop::new("ends unseen", WORKS);
    let task = shop.begin();
    let view = shop.host.until_status(&task, "Implement", "result");
    assert_eq!(phase(&view, "Implement")["run"]["ending"], "finished");
    shop.until_clean();
    let view = shop.host.task(&task);
    let run = &phase(&view, "Implement")["run"];
    assert_eq!(run["ending"], "finished", "{run:#}");
    assert!(run["detail"].is_null(), "{run:#}");
    shop.host.stop();
}

#[test]
fn a_room_that_is_never_ready_ends_as_a_failure_of_the_room() {
    let shop = Workshop::new("never ready", HANGS);
    behaves(&shop.place, &json!({ "waits": 2 }));
    let task = shop.begin();
    let ended = shop.ended(&task);
    let words = "did not start the agent in its closed room. It says: Its program is not ready.";
    assert!(ended.contains(words), "{ended}");
    shop.until_clean();
    assert_eq!(shop.kinds(&task, "I am up."), ["room"]);
    assert_eq!(shop.count("starts"), 0);
    shop.host.stop();
}

/// It ends the room at once. The plugin still answers first, because an agent can be on its way.
#[test]
fn a_stop_while_the_room_gets_ready_does_not_wait_for_it() {
    let shop = Workshop::new("never ready", HANGS);
    behaves(&shop.place, &json!({ "waits": 600 }));
    let task = shop.begin();
    until(|| shop.count("asked") == 1, || "never asked".into());
    until(|| shop.works(), || "nothing runs in the room".into());
    shop.stop(&task);
    until(|| !shop.works(), || "it waits for the plugin".into());
    fs::write(shop.place.path("gives up"), "").unwrap();
    assert!(shop.ended(&task).contains("You stopped it"));
    shop.until_clean();
    assert_eq!(shop.count("starts"), 0);
    shop.host.stop();
}

/// Before the room, and between the room and the agent.
#[test]
fn a_stop_right_before_the_agent_lets_nothing_start() {
    for point in ["prepared", "room runs"] {
        let (shop, hold, task) = Workshop::at(point, "", HANGS);
        shop.stop(&task);
        hold.go_on();
        assert!(shop.ended(&task).contains("You stopped it"));
        shop.until_clean();
        assert_eq!(shop.count("asked"), 0, "{point}");
        shop.host.stop();
    }
}

/// Something ran in its room, so the plugin has to show its part of the end, although nobody asked
/// it for the agent.
#[test]
fn a_run_that_ends_between_its_room_and_its_agent_keeps_its_place_until_both_have_ended() {
    let (shop, hold, task) = Workshop::at("room runs", "", HANGS);
    let holds = shop.place.path("holds");
    fs::write(&holds, "").unwrap();
    shop.stop(&task);
    hold.go_on();
    let asked_again = || shop.count("stopped") > 1;
    until(asked_again, || "the place is free".into());
    assert!(!shop.works());
    shop.is_taken(&task);
    fs::remove_file(holds).unwrap();
    assert!(shop.ended(&task).contains("You stopped it"));
    shop.until_clean();
    assert_eq!(shop.count("asked"), 0);

    // The files of the plugin change instead. Then it gets no call before the owner agreed.
    let script = shop.place.path("runners/workshop/plugin.py");
    let original = fs::read_to_string(&script).unwrap();
    hold.on();
    let task = shop.begin();
    hold.until_there();
    fs::write(&script, format!("{original}# Changed.\n")).unwrap();
    hold.go_on();
    shop.until_said(
        &task,
        "It could not start. You have not agreed to this plugin",
    );
    shop.until_said(&task, "is left outside its closed room, which has ended.");
    shop.is_taken(&task);
    fs::write(&script, original).unwrap();
    shop.ended(&task);
    shop.until_clean();
    assert_eq!(shop.count("asked"), 0);
    shop.host.stop();
}

/// Its plugin cannot be asked any more. The owner reads that a stop helps all the same, and it does.
#[test]
fn a_stop_ends_the_room_of_an_agent_that_orchard_does_not_see() {
    let shop = Workshop::new("", HANGS);
    let task = shop.begin();
    shop.until_said(&task, "Written.");
    let script = shop.place.path("runners/workshop/plugin.py");
    let original = fs::read_to_string(&script).unwrap();
    fs::write(&script, format!("{original}# Changed.\n")).unwrap();
    let words = "Before that is settled Orchard does not see this agent. Stop still ends its closed \
                 room, and the agent with it. What it hands in counts.";
    shop.until_said(&task, words);
    assert!(shop.works());
    shop.stop(&task);
    until(|| !shop.works(), || "the room goes on".into());
    shop.until_said(&task, "is left outside its closed room, which has ended.");
    shop.is_taken(&task);
    fs::write(&script, original).unwrap();
    assert!(shop.ended(&task).contains("You stopped it"));
    shop.until_clean();
    shop.host.stop();
}

/// The room writes there, and the plugin has all rights of the owner.
#[test]
fn a_link_in_the_home_folder_of_a_room_leads_its_plugin_nowhere() {
    let ways = [
        ("leads out what it gets", None),
        (
            "leads out of its folder",
            Some("Its home folder is not as it was."),
        ),
        ("leads out what it says", None),
        ("leads out its folder and what it says", None),
    ];
    let one = |(how, refused): (&str, Option<&str>)| {
        let shop = Workshop::new(how, "call get_brief {}\nsay I read it.\nfinish\n");
        let private = shop.place.path("owner/private");
        fs::create_dir(&private).unwrap();
        for (name, what) in [("session.json", "mine"), ("said", "my private words\n")] {
            fs::write(private.join(name), what).unwrap();
        }
        let task = shop.begin();
        if how == "leads out what it gets" {
            // Its session came all the same, in the place of the link.
            shop.until_said(&task, "I read it.");
        }
        let ended = shop.ended(&task);
        assert!(
            ended.contains(refused.unwrap_or_default()),
            "{how}: {ended}"
        );
        shop.until_clean();
        let log = shop.log(&task);
        assert!(
            log.contains("I am up.") && !log.contains("private words"),
            "{how}: {log}"
        );
        let mut there: Vec<_> = private
            .read_dir()
            .unwrap()
            .map(|one| one.unwrap())
            .collect();
        there.sort_by_key(fs::DirEntry::file_name);
        let there = there
            .iter()
            .map(|one| fs::read_to_string(one.path()).unwrap());
        assert_eq!(
            there.collect::<Vec<_>>(),
            ["my private words\n", "mine"],
            "{how}"
        );
        shop.host.stop();
    };
    scope(|scope| {
        for way in ways {
            scope.spawn(move || one(way));
        }
    });
}

#[test]
fn a_room_sees_its_token_and_nothing_beside_it() {
    let (shop, hold, task) = Workshop::at("go recorded", "looks at its token", WORKS);
    // Whatever else Orchard may keep about a run one day.
    let run = only(&shop.place.data().join("private/runs"));
    fs::create_dir_all(run.join("secret")).unwrap();
    fs::write(run.join("secret/another"), "x").unwrap();
    hold.go_on();
    shop.host.until_status(&task, "Implement", "result");
    shop.until_said(&task, "Beside its token: ['token']");
    shop.until_clean();
    shop.host.stop();
}

#[test]
fn a_stop_that_comes_as_the_agent_ends_takes_nothing_back() {
    let (shop, hold, task) = Workshop::at("run ended", "", WORKS);
    let view = shop.host.task(&task);
    let view = phase(&view, "Implement");
    let path = format!("/api/phases/{}/stop", text(&view["id"]));
    let body = json!({ "generation": view["run"]["generation"] });
    // It has ended already. Whatever the answer is, there is one, and the result stays.
    shop.host.try_tap(&path, &body).unwrap();
    hold.go_on();
    shop.host.until_checked(&task, "Implement");
    shop.until_clean();
    shop.host.stop();
}

#[test]
fn closing_orchard_while_the_room_starts_lets_no_agent_start() {
    let (mut shop, hold, task) = Workshop::at("room runs", "", HANGS);
    scope(|scope| {
        let closing = scope.spawn(|| shop.host.stop());
        sleep(Duration::from_millis(500));
        hold.go_on();
        closing.join().unwrap();
    });
    assert!(!works(&shop.place));
    shop.host = again(&shop.place, &[]);
    shop.ended(&task);
    shop.until_clean();
    assert_eq!(shop.count("asked"), 0);
    shop.host.stop();
}

/// The room ends without it. The rest has to wait for it.
#[test]
fn a_plugin_that_was_taken_away_keeps_the_place_until_it_is_back() {
    let mut shop = Workshop::new("", HANGS);
    let task = shop.begin();
    shop.until_said(&task, "Written.");
    shop.host.signal("-KILL");
    shop.host.died();
    let (there, away) = (shop.place.path("runners"), shop.place.path("away"));
    fs::rename(&there, &away).unwrap();
    shop.host = start_host(&shop.place, &[]);
    shop.until_said(&task, "Start Orchard again with `--runner`");
    assert!(!shop.works());
    shop.is_taken(&task);
    shop.host.stop();
    fs::rename(&away, &there).unwrap();
    shop.host = again(&shop.place, &[]);
    shop.ended(&task);
    shop.until_clean();
    assert_eq!(shop.count("starts"), 1);
    shop.host.stop();
}

/// Between the tap and the start, the plugin asks for another room.
#[test]
fn nothing_starts_in_a_room_that_the_owner_did_not_confirm() {
    let (shop, hold, task) = Workshop::at("copied", "", HANGS);
    behaves(&shop.place, &json!({ "args": ["--unsafe"] }));
    hold.go_on();
    let ended = shop.ended(&task);
    let words = "Its closed room is not the one that you confirmed. This has changed: what runs in \
                 its room.";
    assert!(ended.contains(words), "{ended}");
    shop.until_clean();
    plugin_when(&shop.host, "shown as another one", |plugin| {
        plugin["accounts"][0]["changed"].is_string()
    });
    let log = shop.log(&task);
    assert!(!log.contains("I am up."), "{log}");
    shop.host.stop();
}

/// Two versions of Node, with settings of the owner's in one of them, and a cache beside them.
fn installs_node(place: &Place) -> PathBuf {
    let write = |name: &str, text: &str| {
        let file = place.path("owner").join(name);
        fs::create_dir_all(file.parent().unwrap()).unwrap();
        fs::write(file, text).unwrap();
    };
    let node = ".local/share/mise/installs/node";
    for version in ["22.23.4", "24.1.0"] {
        for program in ["node", "npm", "npx"] {
            let name = format!("{node}/{version}/bin/{program}");
            write(&name, &format!("#!/bin/sh\necho {version}\n"));
            let runs = fs::Permissions::from_mode(0o755);
            fs::set_permissions(place.path("owner").join(name), runs).unwrap();
        }
    }
    // The first one in Orchard's PATH, and none of the places that count. So it stays out of the room,
    // and whether this computer has one of its own changes nothing.
    let mise = place.path("tools/mise");
    fs::create_dir_all(mise.parent().unwrap()).unwrap();
    fs::write(&mise, "#!/bin/sh\nexit 1\n").unwrap();
    fs::set_permissions(mise, fs::Permissions::from_mode(0o755)).unwrap();
    write(&format!("{node}/22.23.4/etc/npmrc"), "a token");
    write(".npm/package", "from elsewhere");
    place.path("owner").join(node)
}

/// What the program in the room saw, in the order of its looks.
fn seen(shop: &Workshop, task: &str) -> Vec<Value> {
    let log = shop.log(task);
    let lines = log.lines().filter_map(|line| line.strip_prefix("Pinned: "));
    lines
        .map(|line| serde_json::from_str(line).unwrap())
        .collect()
}

fn commands(shop: &Workshop, task: &str) -> Value {
    let view = shop.host.task(task);
    let brief = call(
        &shop.place,
        phase(&view, "Implement"),
        "get_brief",
        &json!({}),
    );
    brief.unwrap()["commands"].clone()
}

#[test]
fn what_a_project_pins_is_in_the_room_and_no_other_version() {
    let looks = "looks at what is pinned";
    let script = "call get_brief {}\nwrite .tool-versions node 24.1.0\n\
                  call save_progress {\"note\": \"Another one\"}\nsay Written.\nhang\n\
                  == run 3\ncall get_brief {}\nsay Written.\nhang\n";
    let shop = Workshop::with(&json!({ "pinned": true }), looks, script);
    let node = installs_node(&shop.place);
    // So far it pins nothing.
    let task = shop.begin();
    until(|| seen(&shop, &task).len() == 2, || shop.log(&task));
    let nothing = json!({
        "versions": [], "links": [], "says": "no", "adds": [], "settings": "no", "writes": "no",
        "cache": "no", "programs": null,
    });
    assert_eq!(seen(&shop, &task), [nothing.clone(), nothing]);
    let said = commands(&shop, &task);
    assert_eq!((&said["run"], &said["doNotRun"]), (&json!([]), &json!([])));
    shop.stop(&task);
    shop.ended(&task);
    shop.until_clean();

    shop.place
        .add_to_main(".tool-versions", "nodejs 22.23.4\ngo 1.2\n");
    let main = shop.place.git(&["rev-parse", "main"]);
    let is_seen = || {
        let task = shop.host.add_task(&shop.project, "Another one");
        start(&shop.host.task(&task), "Implement").1["baseCommit"] == main.trim()
    };
    until(is_seen, || "nobody saw the new commit".into());
    let task = shop.begin();
    until(|| seen(&shop, &task).len() == 2, || shop.log(&task));
    let version = node.join("22.23.4");
    let there = |run: i64| {
        let phase = text(&phase(&shop.host.task(&task), "Implement")["id"]).to_owned();
        let links = shop.place.data().join(format!("programs/{phase}-{run}"));
        json!({
            "versions": ["22.23.4"], "links": ["node", "npm", "npx"], "says": "22.23.4", "adds": ["no"],
            "settings": "", "writes": "no", "cache": "no",
            "programs": { "readable": [version, links], "path": [links], "variables": [] },
        })
    };
    // Also after the agent pinned another version.
    assert_eq!(seen(&shop, &task), [there(1), there(1)]);
    let said = commands(&shop, &task);
    assert_eq!(said["run"], json!(["node 22.23.4"]));
    let missing = "go 1.2: the project pins it, but it is not installed here";
    assert_eq!(said["doNotRun"], json!([missing]));
    shop.stop(&task);
    shop.ended(&task);
    shop.until_clean();

    // The next run begins with what the agent saved, and still only the owner's pins count.
    shop.go_on(&task);
    until(
        || seen(&shop, &task)[2..] == [there(2), there(2)],
        || format!("{:#?}", seen(&shop, &task)),
    );
    let said = commands(&shop, &task);
    assert_eq!(said["run"], json!(["node 22.23.4"]));
    let changed = "this task changed the pin. The change counts once the owner has taken it into the \
                   project";
    let not = [
        missing.to_owned(),
        format!("go: {changed}"),
        format!("node 24.1.0: {changed}"),
    ];
    assert_eq!(said["doNotRun"], json!(not));
    shop.stop(&task);
    shop.ended(&task);
    shop.until_clean();
    assert_eq!(
        fs::read_to_string(version.join("etc/npmrc")).unwrap(),
        "a token"
    );
    shop.host.stop();
}

/// The owner confirmed its room before there were pinned programs. That yes goes on as it is, until
/// a newer plugin takes them.
#[test]
fn an_older_plugin_works_without_what_is_pinned_and_a_newer_one_asks_again() {
    let shop = Workshop::new("looks at what is pinned", HANGS);
    installs_node(&shop.place);
    shop.place.add_to_main(".tool-versions", "nodejs 22.23.4\n");
    let task = shop.begin();
    until(|| seen(&shop, &task).len() == 2, || shop.log(&task));
    let first = &seen(&shop, &task)[0];
    assert_eq!(
        (&first["versions"], &first["programs"]),
        (&json!([]), &Value::Null)
    );
    let said = commands(&shop, &task);
    assert_eq!(said["run"], json!([]));
    let left_out = "node 22.23.4: the project pins it, but the plugin of this account does not \
                    take it along";
    assert_eq!(said["doNotRun"], json!([left_out]));
    shop.stop(&task);
    shop.ended(&task);
    shop.until_clean();

    behaves(&shop.place, &json!({ "pinned": true }));
    let plugin = plugin_when(&shop.host, "shown as another one", |plugin| {
        plugin["accounts"][0]["changed"].is_string()
    });
    let offered = &plugin["accounts"][0];
    let changed = "whether the programs that a project pins are in its room";
    assert!(text(&offered["changed"]).contains(changed), "{offered:#}");
    let task = shop.host.add_task(&shop.project, "Quiet hours again");
    let (path, body) = shop.on_it(start(&shop.host.task(&task), "Implement"));
    shop.host.refused(&path, &body);
    let shown = text(&offered["room"]["pinned"]);
    let agreed =
        "The versions of programs that a project pins, only to read, and the program mise. Of each";
    assert!(shown.starts_with(agreed), "{shown}");
    let confirm = json!({ "theirs": offered["theirs"], "shown": offered["shown"] });
    shop.host.tap("/api/plugins/workshop/accounts", &confirm);
    let (path, body) = shop.on_it(start(&shop.host.task(&task), "Implement"));
    shop.host.tap(&path, &body);
    until(|| !seen(&shop, &task).is_empty(), || shop.log(&task));
    assert_eq!(seen(&shop, &task)[0]["versions"], json!(["22.23.4"]));
    shop.stop(&task);
    shop.ended(&task);
    shop.until_clean();
    shop.host.stop();
}

/// Nothing is wrong when the owner taps, and then something is missing.
#[test]
fn what_is_gone_right_before_the_start_ends_the_run_in_words() {
    // The name of its server is not found, as without a network. No network ever finds this one.
    let offline =
        |shop: &Workshop| behaves(&shop.place, &json!({ "servers": ["gone.invalid:443"] }));
    let hide = |shop: &Workshop| {
        let agent = shop.place.path("owner/agent");
        fs::rename(&agent, agent.with_extension("away")).unwrap();
    };
    let one = |point, breaks: fn(&Workshop), words| {
        let (shop, hold, task) = Workshop::at(point, "", HANGS);
        breaks(&shop);
        hold.go_on();
        assert_eq!(shop.ended(&task), format!("It could not start. {words}"));
        shop.until_clean();
        assert_eq!(shop.count("asked"), 0, "{point}");
        shop.host.stop();
    };
    let unknown = "Orchard cannot find out where gone.invalid:443 is. Look whether this computer is \
                   online.";
    let unbuilt = "Its closed room could not be built. Something of it is not there.";
    one("copied", offline, unknown);
    one("go recorded", hide, unbuilt);
}

/// The owner confirmed the server. By now it does not answer, and the agent can work all the same.
#[test]
fn a_server_that_is_gone_is_named_in_the_log_and_ends_nothing() {
    let there = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let server = there.local_addr().unwrap().to_string();
    let product = json!({ "servers": [server] });
    let shop = Workshop::with(&product, &format!("calls {server}"), WORKS);
    drop(there);
    let task = shop.begin();
    shop.host.until_status(&task, "Implement", "result");
    shop.until_clean();
    let log = shop.log(&task);
    assert!(log.contains(&format!("{server} did not answer.")), "{log}");
    let got = log
        .lines()
        .find(|line| line.starts_with("It got HTTP/1.1 5"));
    assert_eq!(shop.kinds(&task, got.expect(&log)), ["room"]);
    shop.host.stop();
}

/// Says yes to every question and keeps it. It alone knows where the servers are.
fn proxy() -> (u16, Arc<Mutex<Vec<String>>>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    let asked = Arc::<Mutex<Vec<_>>>::default();
    let keeps = asked.clone();
    spawn(move || {
        for mut one in listener.incoming().flatten() {
            let (mut head, mut byte) = (vec![], [0]);
            while !head.ends_with(b"\r\n\r\n") && one.read_exact(&mut byte).is_ok() {
                head.push(byte[0]);
            }
            let first = String::from_utf8(head).unwrap();
            keeps.lock().unwrap().push(first);
            let _ = one.write_all(b"HTTP/1.1 200 OK\r\n\r\n");
        }
    });
    (port, asked)
}

/// One server is on the internet, and nobody here knows its name. The other one is near.
#[test]
fn an_agent_in_a_room_reaches_the_internet_through_the_proxy_that_the_owner_confirmed() {
    let (port, asked) = proxy();
    let server = "gateway.invalid:443";
    let near = TcpListener::bind("127.0.0.1:0").unwrap();
    let near = near.local_addr().unwrap().to_string();
    let proxy = format!("http://localhost:{port}");
    let product = json!({ "servers": [server, near], "proxy": proxy });
    let shop = Workshop::with(&product, &format!("calls {server}"), WORKS);
    let room = shop.host.get("/api/plugins")["attached"][0]["accounts"][0]["room"].clone();
    let place =
        format!("Through your proxy localhost:{port}. The proxy decides where this name leads.");
    let direct = "This server is on this computer. Orchard connects to it directly, and not through \
                  your proxy.";
    let servers = json!([
        { "name": near, "place": direct },
        { "name": server, "place": place },
    ]);
    assert_eq!(room["servers"], servers);
    let warning = format!(
        "Your proxy localhost:{port} is a program on this computer that passes your connections on. \
         Through it go the connections to {server}. The proxy decides where such a name leads, also \
         to a server inside your company or on this computer, and Orchard cannot check or prevent \
         that. If this proxy opens encrypted connections, its \
         operator can read"
    );
    let warnings = room["warnings"].as_array().unwrap();
    let is_there = warnings.iter().any(|one| text(one).starts_with(&warning));
    assert!(is_there, "{warnings:#?}");

    let task = shop.begin();
    shop.host.until_status(&task, "Implement", "result");
    shop.until_clean();
    let log = shop.log(&task);
    let passed = format!("Connected to {server} through your proxy localhost:{port} for ");
    assert!(log.contains(&passed), "{log}");
    assert!(log.contains("It got HTTP/1.1 200"), "{log}");
    let question = format!("CONNECT {server} HTTP/1.1\r\nHost: {server}\r\n\r\n");
    assert_eq!(*asked.lock().unwrap(), [question]);
    shop.host.stop();
}

/// The near server never goes through the proxy, and the owner is not asked again.
#[test]
fn a_near_server_that_nobody_finds_for_a_moment_holds_back_the_start_and_nothing_else() {
    let (port, asked) = proxy();
    let near = TcpListener::bind("127.0.0.1:0").unwrap();
    let near = near.local_addr().unwrap().port();
    let near = format!("localhost:{near}");
    let proxy = format!("http://localhost:{port}");
    let product = json!({ "servers": ["gateway.invalid:443", near], "proxy": proxy });
    let mut shop = Workshop::with(&product, "", WORKS);
    shop.host.stop();
    let lost = shop.place.path("lost");
    shop.host = again(&shop.place, &[("ORCHARD_LOST", lost.to_str().unwrap())]);
    let task = shop.host.add_task(&shop.project, "Quiet hours");

    fs::write(&lost, &near).unwrap();
    let says =
        format!("Orchard cannot find {near} now. You confirmed that it is on this computer,");
    let plugin = plugin_when(&shop.host, "without it", |plugin| {
        let why = plugin["accounts"][0]["why"].as_str();
        why.is_some_and(|why| why.starts_with(&says))
    });
    let account = &plugin["accounts"][0];
    assert!(account["account"].is_string(), "{plugin:#}");
    assert_eq!(account["changed"], Value::Null, "{plugin:#}");
    let (path, body) = shop.on_it(start(&shop.host.task(&task), "Implement"));
    assert_eq!(shop.host.refused(&path, &body).0, 422);
    assert_eq!(shop.count("prepared"), 0);

    // Nobody asks the owner, and it goes on by itself.
    fs::remove_file(&lost).unwrap();
    plugin_when(&shop.host, "found again", |plugin| {
        let account = &plugin["accounts"][0];
        account["why"].is_null() && account["changed"].is_null()
    });
    let (path, body) = shop.on_it(start(&shop.host.task(&task), "Implement"));
    shop.host.tap(&path, &body);
    shop.host.until_status(&task, "Implement", "result");
    shop.until_clean();

    // If it is gone from here for good, the owner takes back their yes, and it counts no more.
    fs::write(&lost, &near).unwrap();
    let plugin = plugin_when(&shop.host, "without it", |plugin| {
        let why = plugin["accounts"][0]["why"].as_str();
        why.is_some_and(|why| why.starts_with(&says))
    });
    let at = plugin["accounts"][0]["confirmedAt"].clone();
    let back = json!({ "at": at, "stops": [] });
    let path = format!("/api/accounts/{}/take-back", shop.account);
    shop.host.tap(&path, &back);
    // Any other name would go through the proxy now. This one can only be here.
    let says = format!("{near} is not on the internet, so Orchard does not ask a proxy for it.");
    plugin_when(&shop.host, "as new", |plugin| {
        let account = &plugin["accounts"][0];
        account["why"] == says && account["account"].is_null()
    });
    assert_eq!(asked.lock().unwrap().len(), 0);
    shop.host.stop();
}

/// As behind a proxy whose name service drops the names of the internet. The names of one account
/// take no time from another one, and never keep a near server from being found.
#[test]
fn names_that_get_no_answer_hold_back_no_other_account() {
    let (port, _) = proxy();
    let proxy = format!("http://localhost:{port}");
    let mut product = json!({ "servers": ["localhost:4000"], "proxy": proxy });
    let mut shop = Workshop::with(&product, "", WORKS);
    shop.host.stop();
    let hangs = shop.place.path("hangs");
    // Together they are as many as Orchard looks for at a time.
    let names = |account: &str, many| -> Vec<_> {
        let each = 0..many;
        each.map(|n| format!("{account}-{n}.example.com:443"))
            .collect()
    };
    let others = [names("b", 9), names("c", 9), names("d", 2)];
    fs::write(&hangs, others.concat().join("\n")).unwrap();
    product["others"] = json!({ "b": others[0], "c": others[1], "d": others[2] });
    behaves(&shop.place, &product);
    shop.host = start_host(&shop.place, &[("ORCHARD_HANGS", hangs.to_str().unwrap())]);

    let all_have_rooms = |many: usize| {
        let is_there = |plugin: &Value| plugin["accounts"].as_array().map(Vec::len) == Some(many);
        let plugin = plugin_when(&shop.host, "described", is_there);
        let accounts = plugin["accounts"].as_array().unwrap();
        for account in accounts {
            assert!(account["room"].is_object(), "{plugin:#}");
        }
        assert!(accounts[0]["account"].is_string(), "{plugin:#}");
        assert_eq!(accounts[0]["why"], Value::Null, "{plugin:#}");
    };
    all_have_rooms(4);
    // Those searches still go on when Orchard looks the next time.
    product["others"]["e"] = json!([]);
    behaves(&shop.place, &product);
    all_have_rooms(5);
    let task = shop.host.add_task(&shop.project, "Quiet hours");
    let (path, body) = shop.on_it(start(&shop.host.task(&task), "Implement"));
    shop.host.tap(&path, &body);
    shop.host.until_status(&task, "Implement", "result");
    shop.until_clean();
    fs::remove_file(&hangs).unwrap();
    shop.host.stop();
}

/// Without that proxy there is no other way, whatever the owner confirmed before.
#[test]
fn a_room_whose_proxy_is_not_the_confirmed_one_or_cannot_be_used_starts_nothing() {
    let (port, asked) = proxy();
    let (other, _) = proxy();
    let at = |port| format!("http://localhost:{port}");
    let server = "gateway.invalid:443";
    let product = json!({ "servers": [server], "proxy": at(port) });
    let mut shop = Workshop::with(&product, "", WORKS);
    let task = shop.host.add_task(&shop.project, "Quiet hours");
    let file = shop.place.path("room-proxy");
    let changed = "this has changed: the proxy on the way to its servers.";
    let known = |servers: Value| json!({ "servers": servers });
    for (proxy, product, says) in [
        (Some(at(other)), known(json!([server])), changed),
        (
            None,
            known(json!([server])),
            "Orchard cannot find out where gateway.invalid:443 is.",
        ),
        (
            None,
            known(json!(["192.0.2.7:443"])),
            "the proxy on the way to its servers",
        ),
        (
            Some("http://proxy.invalid:3128".into()),
            known(json!([server])),
            "Orchard cannot find out where your proxy proxy.invalid:3128 is.",
        ),
        (
            Some(at(port)),
            known(json!([server, format!("127.1:{port}")])),
            "is your proxy itself, and no run may ask for that.",
        ),
    ] {
        shop.host.stop();
        match &proxy {
            Some(proxy) => fs::write(&file, proxy).unwrap(),
            None => fs::remove_file(&file).unwrap_or_default(),
        }
        behaves(&shop.place, &product);
        shop.host = start_host(&shop.place, &[]);
        let plugin = plugin_when(&shop.host, says, |plugin| {
            let one = &plugin["accounts"][0];
            [&one["changed"], &one["why"]].iter().any(|said| {
                let said = said.as_str().unwrap_or_default();
                said.contains(says)
            })
        });
        assert!(plugin["accounts"][0]["account"].is_string(), "{plugin:#}");
        let (path, body) = shop.on_it(start(&shop.host.task(&task), "Implement"));
        assert_eq!(shop.host.refused(&path, &body).0, 422, "{says}");
        assert_eq!(
            phase(&shop.host.task(&task), "Implement")["run"],
            Value::Null
        );
    }
    assert_eq!(shop.count("prepared"), 0);
    assert_eq!(asked.lock().unwrap().len(), 0);
    shop.host.stop();

    // As it was confirmed, it still counts.
    behaves(&shop.place, &product);
    shop.host = again(&shop.place, &[]);
    let task = shop.begin();
    shop.host.until_status(&task, "Implement", "result");
    shop.host.stop();
}

const ANOTHER: &str = "call get_brief {}\ncall save_progress {\"note\": \"Mine\"}\n\
                       call finish_phase {\"summary\": \"Mine\", \"gaps\": []}\nfinish\n";

const LINE: &str = "A second session in its closed room called one of Orchard's tools. They belong to \
                    the first one, so Orchard refused it.";

const CANNOT_TELL: &str = "This tool does not say which session calls, so Orchard cannot tell a \
                           second one apart.";

/// It has the same token, and still it cannot save or hand in for the agent of the run.
#[test]
fn a_second_session_in_the_room_cannot_speak_for_the_agent() {
    let waits = "while [ ! -e \"$HOME/another\" ]; do sleep 0.05; done\n";
    let shop = Workshop::new("another comes", "");
    let (agent, file) = (shop.place.path("owner/agent"), "waits.sh");
    fs::write(agent.join(file), waits).unwrap();
    fs::write(agent.join("another.txt"), ANOTHER).unwrap();
    let first = format!(
        "call get_brief {{}}\nsay Written.\nrun sh {}\n{WORKS}",
        agent.join(file).display()
    );
    plays(&shop.place, &first);
    let task = shop.begin();
    let done = shop.host.until_status(&task, "Implement", "result");
    shop.until_clean();
    let phase = phase(&done, "Implement");
    assert_eq!(phase["result"]["summary"], "Quiet at night", "{phase:#}");
    assert_eq!(phase["save"]["number"], 2, "its own one and its result");
    let log = shop.log(&task);
    assert_eq!(log.matches(LINE).count(), 1, "{log}");
    let refused = "belong to another session. Nothing was done.";
    assert_eq!(log.matches(refused).count(), 3, "each of its calls: {log}");
    assert!(!log.contains(CANNOT_TELL), "{log}");
    shop.host.stop();
}

/// A product starts the tools once more for a helper, and the helper can be the first that calls.
#[test]
fn a_helper_that_calls_first_takes_no_tools_from_its_agent() {
    for (how, cannot_tell) in [("a helper is first", 0), ("a nameless helper is first", 1)] {
        let shop = Workshop::new(how, WORKS);
        let helper = "call get_brief {}\ncall save_progress {\"note\": \"Helped\"}\nfinish\n";
        fs::write(shop.place.path("owner/agent/another.txt"), helper).unwrap();
        let task = shop.begin();
        let done = shop.host.until_status(&task, "Implement", "result");
        shop.until_clean();
        assert_eq!(
            phase(&done, "Implement")["result"]["summary"],
            "Quiet at night"
        );
        let log = shop.log(&task);
        assert_eq!(log.matches(LINE).count(), 0, "{how}: {log}");
        assert_eq!(
            log.matches(CANNOT_TELL).count(),
            cannot_tell,
            "{how}: {log}"
        );
        shop.host.stop();
    }
}

/// Orchard cannot know which one is right. The run fails where the owner sees it, and the next one
/// has a session of its own.
#[test]
fn if_another_session_is_first_the_agent_has_no_tools_until_the_next_run() {
    let shop = Workshop::new("another is first", WORKS);
    fs::write(
        shop.place.path("owner/agent/another.txt"),
        "call get_brief {}\nfinish\n",
    )
    .unwrap();
    let task = shop.begin();
    shop.ended(&task);
    shop.until_clean();
    let log = shop.log(&task);
    assert_eq!(log.matches(LINE).count(), 1, "{log}");
    assert!(log.contains("belong to another session"), "{log}");
    goes(&shop.place, "");
    shop.go_on(&task);
    shop.host.until_status(&task, "Implement", "result");
    shop.until_clean();
    shop.host.stop();
}

/// The agent hands in a save, and its room is gone before that is through.
#[test]
fn work_is_kept_if_its_room_is_ended_by_force_during_a_save() {
    let script = "call get_brief {}\nignore-signals\nwrite quiet.txt Half.\n\
                  call save_progress {\"note\": \"Half\"}\nhang\n";
    let (shop, hold, task) = Workshop::at("save written", "is stubborn", script);
    fs::write(only(&shop.place.data().join("work")).join("later.txt"), "x").unwrap();
    shop.stop(&task);
    until(|| !shop.works(), || "the room goes on".into());
    hold.go_on();
    shop.ended(&task);
    shop.until_clean();
    let view = shop.host.task(&task);
    let view = phase(&view, "Implement");
    // Whether the save still counts or not, both files are in what is kept.
    let saved = usize::from(!view["save"]["commit"].is_null());
    assert_eq!(view["run"]["setAside"]["files"], 2 - saved, "{view:#}");
    shop.host.stop();
}

/// Whoever comes after a Host that died ends what it left, and never starts it a second time.
#[test]
fn a_host_that_dies_at_any_step_leaves_no_room_and_no_second_agent() {
    let points = [
        ("plugin recorded", 0),
        ("prepared", 0),
        ("go recorded", 0),
        ("room runs", 0),
        ("agent runs", 1),
        ("run ended", 1),
        ("room ended", 1),
        ("run stopped", 1),
    ];
    let one = |(point, starts): (&str, usize)| {
        let ends = point.starts_with("run ") || point == "room ended";
        let mut shop = Workshop::new("", if ends { WORKS } else { HANGS });
        shop.host.stop();
        shop.host = again(&shop.place, &[("ORCHARD_DIE_AT", point)]);
        let task = shop.host.add_task(&shop.project, "Quiet hours");
        let (path, body) = shop.on_it(start(&shop.host.task(&task), "Implement"));
        let _ = shop.host.try_tap(&path, &body);
        shop.host.died();
        // Its plugin has something left at first, and answers for a start that was recorded.
        let holds = shop.place.path("holds");
        let waits = !ends && !["plugin recorded", "prepared"].contains(&point);
        if waits {
            fs::write(&holds, "").unwrap();
        }
        shop.host = again(&shop.place, &[]);
        if waits {
            let asked = || shop.count("stopped") > 1;
            until(asked, || format!("{point}: it is not asked again"));
            shop.is_taken(&task);
            fs::remove_file(&holds).unwrap();
        }
        let status = if ends { "result" } else { "stopped" };
        shop.host.until_status(&task, "Implement", status);
        shop.until_clean();
        assert_eq!(shop.count("starts"), starts, "{point}");
        // Its place is free again, for the same task if that has no result yet.
        plays(&shop.place, WORKS);
        let next = if ends { shop.begin() } else { task };
        if !ends {
            shop.go_on(&next);
        }
        shop.host.until_status(&next, "Implement", "result");
        shop.until_clean();
        shop.host.stop();
    };
    // Few at a time, because each has a Host and a room.
    for some in points.chunks(4) {
        scope(|scope| {
            for point in some {
                scope.spawn(|| one(*point));
            }
        });
    }
}

/// Nobody can accept that. Only a restart of the computer settles it, here with a made-up one.
#[test]
fn a_room_whose_end_nobody_can_show_keeps_its_place_until_the_computer_restarts() {
    let mut shop = Workshop::new("", HANGS);
    let task = shop.begin();
    shop.until_said(&task, "Written.");
    shop.host.signal("-KILL");
    shop.host.died();
    until(|| !works(&shop.place), || "the room goes on".into());
    let run = only(&shop.place.data().join("private/runs"));
    let note = fs::read(run.join("room.json")).unwrap();
    fs::write(run.join("room.json"), &note[..note.len() / 2]).unwrap();
    shop.host = again(&shop.place, &[]);
    let words = "Orchard cannot show that the closed room of this agent has ended. It keeps \
                 looking, and no other worker starts here meanwhile. Restart this computer, then \
                 Orchard knows that it has ended.";
    shop.until_said(&task, words);
    let view = shop.host.task(&task);
    assert_eq!(phase(&view, "Implement")["run"]["closing"], true);
    let accounts = shop.host.get("/api/accounts").to_string();
    assert!(
        !accounts.contains("\"risk\""),
        "nothing to accept: {accounts}"
    );
    shop.host.stop();

    let earlier = "UPDATE plugin_runs SET room='an earlier start' RETURNING run";
    assert_eq!(shop.place.rows(earlier).len(), 1);
    shop.host = again(&shop.place, &[]);
    shop.host.until_status(&task, "Implement", "stopped");
    shop.until_clean();
    shop.host.stop();
}

/// It belongs to no project and no task, and takes the same way into a room and out of it.
#[test]
fn a_thread_answers_from_a_closed_room_and_is_stopped_in_there() {
    let shop = Workshop::new(
        "",
        r#"
call take_messages {}
call reply_to_owner {"answers": 1, "text": "The cache is missing."}
call finish {"note": "Said why"}
finish

== run 2
call take_messages {}
say Written.
hang
"#,
    );
    let mut begin = json!({ "text": "Why is it slow?" });
    shop.host.choose(&mut begin, &shop.account);
    let thread = shop.host.tap("/api/threads", &begin);
    let at = |what: &str| format!("/api/threads/{}{what}", text(&thread["id"]));
    let until_it_is = |status: &str| {
        let now = || shop.host.get(&at(""));
        let is = |now: Value| now["status"] == status && now["isEnding"] == false;
        until(|| is(now()), || format!("not {status}: {:#}", now()));
        now()
    };
    let first = until_it_is("idle");
    assert_eq!(first["run"]["ending"], "finished", "{first:#}");
    let talk = shop.host.get(&at("/messages"));
    assert_eq!(talk[1]["text"], "The cache is missing.", "{talk:#}");
    shop.until_clean();

    let mut more = json!({
        "text": "Since when?", "generation": first["run"]["generation"], "working": false,
        "newest": first["newest"], "reviewed": false,
    });
    shop.host.choose(&mut more, &shop.account);
    shop.host.tap(&at("/messages"), &more);
    let log = || shop.host.get(&at("/log")).to_string();
    until(|| log().contains("Written."), log);
    assert!(shop.works(), "its room is there");
    shop.host.tap(&at("/stop"), &json!({ "generation": 2 }));
    let stopped = until_it_is("stopped");
    assert_eq!(stopped["run"]["ending"], "stopped", "{stopped:#}");
    shop.until_clean();
    assert_eq!((shop.count("prepared"), shop.count("starts")), (2, 2));
    shop.host.stop();
}
