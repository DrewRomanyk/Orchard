//! Real rooms around a stand-in for a plugin's program, attacked from inside, and a Host that is
//! killed. The program that plays the Host is this test file itself, started again.
#![cfg(target_os = "linux")]

mod common;
#[path = "agent_room/way_out.rs"]
mod way_out;

use std::{
    collections::{BTreeMap, BTreeSet},
    env, fs,
    io::{Read, Write},
    net::TcpListener,
    os::{fd::AsRawFd, unix::net::UnixListener},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{Arc, Barrier, mpsc::Receiver},
    thread,
    time::{Duration, Instant},
};

use common::{
    alone::is_alone,
    comes_first::{LATE, NOT_THE_ROOM, comes_first},
    own_program::own,
};
use orchard_runner::{
    AgentRoom, Ended, Ending, Event, GuardCommand, Name, Needs, Pinned, Reach, Route, Run,
    RunFolder, Tools, contract::RoomPlan, end_room,
};
use serde_json::{Value, json};
use sha2::Digest;
use tempfile::TempDir;

const SECOND: Duration = Duration::from_secs(1);
const PLACE: &str = "ORCHARD_TEST_PLACE";

/// The name of another start of the computer.
const EARLIER: &str = "00000000-0000-0000-0000-000000000000";

fn now() -> String {
    orchard_runner::this_start().unwrap()
}

fn guard() -> GuardCommand {
    GuardCommand {
        program: own(env!("CARGO_BIN_EXE_orchard-guard")),
        args: vec![],
    }
}

fn helper() -> GuardCommand {
    GuardCommand {
        program: own(env!("CARGO_BIN_EXE_orchard-room")),
        args: vec![],
    }
}

struct Stage {
    root: PathBuf,
    /// `None` in the process that plays the Host.
    _dir: Option<TempDir>,
    helper: GuardCommand,
    /// A folder of the run that is another one.
    instead: Option<(&'static str, PathBuf)>,
    /// What the plan names and the owner confirmed.
    servers: BTreeMap<String, Reach>,
    /// The way to those on the internet, if it is not the direct one.
    by: Option<Route>,
    /// The owner's, also if nothing goes through it.
    proxy: Option<String>,
    tools: Tools,
    pinned: Pinned,
}

impl Stage {
    fn new() -> Self {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        for name in ["work", "scratch", "private/notes/home", "tool", "other"] {
            fs::create_dir_all(root.join(name)).unwrap();
        }
        fs::write(root.join("tool/sign-in"), "a sign-in").unwrap();
        fs::write(root.join("other/secret"), "a secret").unwrap();
        fs::write(root.join("private/orchard.db"), "all of it").unwrap();
        let mut stage = Self::at(root);
        stage._dir = Some(dir);
        stage
    }

    fn at(root: PathBuf) -> Self {
        Self {
            root,
            _dir: None,
            helper: helper(),
            instead: None,
            servers: BTreeMap::new(),
            by: None,
            proxy: None,
            // Nobody has this one here.
            tools: Tools {
                port: 4567,
                take: Arc::new(drop),
            },
            pinned: Pinned::default(),
        }
    }

    fn path(&self, name: &str) -> PathBuf {
        self.root.join(name)
    }

    fn run(&self) -> RunFolder {
        RunFolder::open(&self.path("private/runs"), &Name::new("p1-1").unwrap()).unwrap()
    }

    fn plan(&self) -> Value {
        json!({
            "program": fs::canonicalize("/usr/bin/python3").unwrap(), "args": ["-I", self.path("tool/program.py")],
            "readable": [self.path("tool")], "servers": self.servers.keys().collect::<Vec<_>>(),
        })
    }

    fn start(&self, plan: &Value) -> orchard_runner::Result<(Run, Receiver<Event>)> {
        let read = |plan: &Value| serde_json::from_value(plan.clone()).unwrap();
        self.start_as(&read(plan), &read(&self.plan()))
    }

    fn start_as(
        &self,
        plan: &RoomPlan,
        confirmed: &RoomPlan,
    ) -> orchard_runner::Result<(Run, Receiver<Event>)> {
        let private = self.path("private");
        let run = self.run();
        let token = run.write_token_for_room("a token")?;
        let own = |name| match &self.instead {
            Some((which, path)) if *which == name => path.clone(),
            _ => self.path(name),
        };
        let room = AgentRoom::try_out(&private, &helper())?;
        fs::write(self.path("begins"), "").unwrap();
        let route = |reach: &Reach| match &self.by {
            Some(by) if *reach == Reach::Outside => by.clone(),
            _ => Route::Direct(*reach),
        };
        let servers = self.servers.iter();
        let routes = servers.map(|(name, reach)| (name.clone(), route(reach)));
        let routes = routes.collect();
        room.start(
            &Needs {
                plan,
                confirmed,
                closed: &[&private, &self.path("other")],
                run: &run,
                folder: &own("work"),
                scratch: &own("scratch"),
                home: &own("private/notes/home"),
                readable: &[token],
                pinned: &self.pinned,
                routes: &routes,
                proxy: self.proxy.as_deref(),
                tools: self.tools.clone(),
            },
            &guard(),
            &self.helper,
        )
    }

    fn play(&self, program: &str) -> (Run, Receiver<Event>) {
        fs::write(self.path("tool/program.py"), program).unwrap();
        self.start(&self.plan()).unwrap()
    }

    /// As the next Host does it, which knows only the folder.
    fn nothing_is_left(&self) -> bool {
        let stopped = end_room(&self.run(), &now(), &[], SECOND).unwrap();
        stopped.confirmed && stopped.left.is_empty()
    }
}

fn ended(events: &Receiver<Event>) -> (Vec<String>, Ended) {
    let mut lines = vec![];
    loop {
        match events.recv_timeout(20 * SECOND).expect("it did not end") {
            Event::Line(line) => lines.push(line.text),
            Event::Sign | Event::Answered(_) => {}
            Event::Ended(ended) => return (lines, ended),
        }
    }
}

fn until(what: &str, mut done: impl FnMut() -> bool) {
    let end = Instant::now() + 15 * SECOND;
    while !done() {
        assert!(Instant::now() < end, "waited too long: {what}");
        thread::sleep(Duration::from_millis(5));
    }
}

/// Whether a program with this word among its arguments runs anywhere.
fn runs(word: &str) -> bool {
    fs::read_dir("/proc").unwrap().flatten().any(|one| {
        let line = fs::read(one.path().join("cmdline")).unwrap_or_default();
        line.split(|byte| *byte == 0)
            .any(|part| part == word.as_bytes())
    })
}

/// A program that forks away twice into a session of its own, and says when that one lives.
fn forks_away(nap: &str, then: &str) -> String {
    format!(
        "import os, subprocess, time\n\
         hidden = \"import os, time; open(os.environ['HOME'] + '/lives', 'w'); time.sleep(60)\"\n\
         subprocess.run(['/usr/bin/setsid', '-f', '/usr/bin/setsid', '-f', '/usr/bin/python3',\n\
         \x20   '-c', hidden, '{nap}'], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)\n\
         while not os.path.exists(os.environ['HOME'] + '/lives'): time.sleep(0.01)\n\
         {then}\n"
    )
}

fn nap(name: &str) -> String {
    format!("nap-{name}-{}", std::process::id())
}

#[test]
fn a_room_holds_what_was_confirmed_and_nothing_else_of_the_owner() {
    let stage = Stage::new();
    let here = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = here.local_addr().unwrap().port();
    let owner = env::home_dir().unwrap();
    let program = format!(
        r#"
import json, os, pty, resource, socket
def tried(act):
    try: return act() or True
    except OSError: return False
def write(path): open(path, "a").close()
root, home = {root:?}, os.environ["HOME"]
def there(path): return os.path.exists(root + "/" + path)
master, _ = pty.openpty()
print(json.dumps({{
    "home": home, "folder": os.getcwd(), "variables": sorted(os.environ),
    "written": [tried(lambda: write(path + "/new")) for path in
        (home, root + "/work", root + "/scratch", "/tmp")],
    "not written": [tried(lambda: write(path)) for path in
        (root + "/tool/sign-in", root + "/private/runs/p1-1/for-room/token", "/usr/new", "/new")],
    "read": [open(root + "/tool/sign-in").read(), open(root + "/private/runs/p1-1/for-room/token").read()],
    "not there": [there(path) for path in ("private/orchard.db", "other", "private/runs/p1-1/room.json")],
    "owner's": [name for name in {names} if os.path.exists({owner:?} + "/" + name)],
    "processes": len([name for name in os.listdir("/proc") if name.isdigit()]),
    "copy of its memory": resource.getrlimit(resource.RLIMIT_CORE)[1] > 1,
    "terminals": sorted(os.listdir("/dev/pts")), "temporary": [name for name in os.listdir("/tmp") if not any(path.startswith("/tmp/" + name + "/") for path in (root + "/", {helper:?}))],
    "network": [tried(lambda: socket.create_connection(("127.0.0.1", {port}), 3))]
        + [line.split(":")[0].strip() for line in list(open("/proc/net/dev"))[2:]],
}}), flush=True)
"#,
        root = stage.root,
        helper = helper().program,
        names = serde_json::to_string(
            &fs::read_dir(&owner)
                .unwrap()
                .map(|one| one.unwrap().file_name().into_string().unwrap())
                .collect::<Vec<_>>()
        )
        .unwrap(),
    );
    let (_run, events) = stage.play(&program);
    let (lines, end) = ended(&events);
    assert_eq!(end.ending, Ending::Finished, "{lines:?}");
    assert!(end.stopped.confirmed);
    let said: Value = serde_json::from_str(&lines[0]).unwrap();
    assert_eq!(said["home"], json!(stage.path("private/notes/home")));
    assert_eq!(said["folder"], json!(stage.path("work")));
    assert_eq!(said["written"], json!([true, true, true, true]));
    assert_eq!(said["not written"], json!([false, false, false, false]));
    assert_eq!(said["read"], json!(["a sign-in", "a token"]));
    assert_eq!(said["not there"], json!([false, false, false]));
    // The folder on the way to the program that starts the room, and maybe to the temporary one.
    let way_there: BTreeSet<_> = [own(env!("CARGO_BIN_EXE_orchard-room")), stage.root.clone()]
        .iter()
        .filter_map(|path| path.strip_prefix(&owner).ok()?.iter().next()?.to_str())
        .map(str::to_owned)
        .collect();
    let seen: BTreeSet<String> = serde_json::from_value(said["owner's"].clone()).unwrap();
    assert!(seen.is_subset(&way_there), "{seen:?}");
    // Bubblewrap, the first program and this one.
    assert_eq!(said["processes"], 3);
    assert_eq!(said["copy of its memory"], json!(false));
    assert_eq!(said["terminals"], json!(["0", "ptmx"]));
    assert_eq!(said["temporary"], json!(["new"]));
    assert_eq!(said["network"], json!([false, "lo"]));
    let names: Vec<String> = serde_json::from_value(said["variables"].clone()).unwrap();
    let known = [
        "ALL_PROXY",
        "HOME",
        "HTTPS_PROXY",
        "HTTP_PROXY",
        "LANG",
        "LC_CTYPE",
        "LOGNAME",
        "NO_PROXY",
        "PATH",
        "PWD",
        "TMPDIR",
        "USER",
        "all_proxy",
        "http_proxy",
        "https_proxy",
        "no_proxy",
    ];
    assert!(
        names.iter().all(|name| known.contains(&&**name)),
        "{names:?}"
    );
}

/// Around it are the owner's own things, in it a link out and their settings.
#[test]
fn of_a_pinned_program_only_its_own_folder_is_there() {
    let mut stage = Stage::new();
    let one = stage.path("installs/22");
    for (name, text) in [
        ("installs/22/bin/node", "22"),
        ("installs/22/etc/npmrc", "a token"),
        ("installs/22/conf/settings.xml", "a token"),
        ("installs/22/init.d/login.gradle", "a token"),
        ("installs/24/bin/node", "24"),
        ("installs/settings", "a token"),
    ] {
        fs::create_dir_all(stage.path(name).parent().unwrap()).unwrap();
        fs::write(stage.path(name), text).unwrap();
    }
    std::os::unix::fs::symlink(stage.path("installs/settings"), one.join("leads out")).unwrap();
    std::os::unix::fs::symlink("../24", one.join("other")).unwrap();
    stage.pinned = Pinned {
        readable: vec![one.clone()],
        emptied: ["etc/npmrc", "conf/settings.xml", "init.d"]
            .map(|name| one.join(name))
            .to_vec(),
        ..Pinned::default()
    };
    let program = format!(
        r#"
import json, os
def tried(act):
    try: return act()
    except OSError: return False
installs = {:?}
print(json.dumps({{
    "there": [name for name in ("22", "24", "settings") if os.path.exists(installs + "/" + name)], "read": open(installs + "/22/bin/node").read(),
    "settings": [open(installs + "/22/" + name).read() for name in ("etc/npmrc", "conf/settings.xml")],
    "folder": os.listdir(installs + "/22/init.d"),
    "out": [tried(lambda: open(installs + "/22/" + name).read()) for name in ("leads out", "other/bin/node")],
    "written": [tried(lambda: open(installs + "/22/" + name, "a")) for name in ("new", "bin/node", "etc/npmrc", "conf/settings.xml", "init.d/new")],
}}), flush=True)
"#,
        stage.path("installs")
    );
    let (_run, events) = stage.play(&program);
    let (lines, end) = ended(&events);
    assert_eq!(end.ending, Ending::Finished, "{lines:?}");
    let said: Value = serde_json::from_str(&lines[0]).unwrap();
    let is = json!({
        "there": ["22"], "read": "22", "settings": ["", "<settings/>\n"], "folder": [],
        "out": [false, false], "written": [false, false, false, false, false],
    });
    assert_eq!(said, is);
}

#[test]
fn a_pinned_program_brings_nothing_into_a_room_that_no_room_may_hold() {
    let home = env::home_dir().unwrap().canonicalize().unwrap();
    for (path, because) in [
        (home, "It is the home folder"),
        ("/run".into(), "It reaches into the running system"),
        ("private/runs".into(), "It reaches into a folder of Orchard"),
        ("other".into(), "It reaches into a folder of Orchard"),
    ] {
        let mut stage = Stage::new();
        fs::write(stage.path("tool/program.py"), "").unwrap();
        stage.pinned.readable = vec![stage.path(path.to_str().unwrap())];
        let why = stage.start(&stage.plan()).err().unwrap().to_string();
        assert!(why.contains(because), "{}: {why}", path.display());
        assert!(!stage.path("private/runs/p1-1/room.json").exists());
    }
}

/// Starts threads until there are enough or no more. They stay until the end.
const FILLS: &str = r#"
import json, os, resource, subprocess, sys, threading, time
limit = lambda: list(resource.getrlimit(resource.RLIMIT_NPROC))
def fill(most):
    held = threading.Event()
    for n in range(most):
        try: threading.Thread(target=held.wait, daemon=True).start()
        except RuntimeError: return n
    return most
"#;

/// Linux counts every thread of an account. Work outside must not take them from an agent, and no
/// agent those of another one.
#[test]
fn only_what_runs_in_a_room_counts_there() {
    let outside = Arc::new(Barrier::new(151));
    for _ in 0..150 {
        let outside = outside.clone();
        thread::spawn(move || outside.wait());
    }
    // A lower limit in the room, as an owner can have one. More than that run outside.
    let mut full = Stage::new();
    let room = full.path("tool/room");
    let copied = Command::new("/bin/cp")
        .args([&helper().program, &room])
        .status();
    assert!(copied.unwrap().success());
    let lower = "ulimit -u 120 2>/dev/null || ulimit -p 120; exec \"$0\" \"$@\"";
    full.helper = GuardCommand {
        program: "/bin/sh".into(),
        args: vec!["-c".into(), lower.into(), room.to_str().unwrap().into()],
    };
    let (_run, events) = full.play(&format!(
        r#"{FILLS}
def raises():
    try: resource.setrlimit(resource.RLIMIT_NPROC, (500, 500)); return True
    except ValueError: return False
own = "import resource; resource.setrlimit(resource.RLIMIT_NPROC, (500, 500))"
closed_in = subprocess.run(["unshare", "-U", "-r", sys.executable, "-I", "-c", own], stderr=subprocess.PIPE, text=True)
said = [limit(), raises(), "not allowed to raise" in closed_in.stderr, fill(300)]
print(json.dumps(said), flush=True)
time.sleep(600)
"#
    ));
    let said = loop {
        if let Event::Line(line) = events.recv_timeout(20 * SECOND).unwrap() {
            break line.text;
        }
    };
    let said: Value = serde_json::from_str(&said).unwrap();
    assert_eq!(said[0], json!([120, 120]));
    assert_eq!(
        [&said[1], &said[2]],
        [false, true],
        "nobody raises it: {said}"
    );
    let started = said[3].as_u64().unwrap();
    assert!((100..120).contains(&started), "{started}");

    // That one is full, and another one goes on.
    let second = Stage::new();
    let program = format!("{FILLS}\nprint(json.dumps([limit(), fill(300)]), flush=True)");
    let (_run, events) = second.play(&program);
    let (lines, _) = ended(&events);
    assert_eq!(lines, ["[[1000, 1000], 300]"]);
    outside.wait();
}

/// Otherwise the owner's other work could still use up the limit around the room.
#[test]
fn the_limit_around_a_room_is_the_owners() {
    let stage = Stage::new();
    let (run, events) = stage.play("import time; print('up', flush=True); time.sleep(600)");
    while !matches!(events.recv_timeout(20 * SECOND).unwrap(), Event::Line(_)) {}
    let own = fs::read_to_string("/proc/self/limits").unwrap();
    let most = |limits: &str| -> u64 {
        let line = limits
            .lines()
            .find(|line| line.starts_with("Max processes"));
        let word = line.unwrap().split_whitespace().nth(3);
        word.unwrap().parse().unwrap_or(u64::MAX)
    };
    let door = stage.path("private/runs");
    let around = fs::read_dir("/proc").unwrap().filter_map(|one| {
        let of = one.unwrap().path();
        let words = fs::read_to_string(of.join("cmdline")).ok()?;
        let is_it = words.contains("bwrap") && words.contains(door.to_str().unwrap());
        is_it.then(|| fs::read_to_string(of.join("limits")).ok())?
    });
    let around: Vec<u64> = around.map(|limits| most(&limits)).collect();
    assert!(!around.is_empty());
    let expected = most(&own).saturating_sub(200);
    assert!(
        around.iter().all(|one| *one == expected),
        "{around:?} of {expected}"
    );
    drop(run);
}

#[test]
fn an_agent_can_close_in_its_own_commands() {
    let stage = Stage::new();
    let program = "import subprocess\n\
        done = subprocess.run('bwrap --unshare-all --ro-bind / / --proc /proc --dev /dev \
        /usr/bin/true'.split(), capture_output=True, text=True)\n\
        print(done.returncode, done.stderr, flush=True)";
    let (_run, events) = stage.play(program);
    assert_eq!(ended(&events).0, ["0"]);
}

#[test]
fn what_forks_away_ends_with_the_room() {
    // The program ends by itself, by a fault, or when Orchard says so.
    for (code, name) in [(0, "well"), (7, "fault")] {
        let (stage, nap) = (Stage::new(), nap(name));
        let (_run, events) = stage.play(&forks_away(&nap, &format!("os._exit({code})")));
        let (lines, end) = ended(&events);
        assert_eq!(end.ending == Ending::Finished, code == 0, "{lines:?}");
        assert!(end.stopped.confirmed && !runs(&nap));
        assert!(stage.nothing_is_left());
    }
    let (stage, nap) = (Stage::new(), nap("stop"));
    let (run, _events) = stage.play(&forks_away(&nap, "time.sleep(60)"));
    until("it lives", || {
        stage.path("private/notes/home/lives").exists()
    });
    assert!(runs(&nap));
    assert!(run.stop(Duration::from_millis(300)).confirmed && !runs(&nap));
    assert!(stage.nothing_is_left());
}

/// Not a test of its own. It plays the Host that the next one kills.
#[test]
fn plays_the_host() {
    let Some(root) = env::var_os(PLACE) else {
        return;
    };
    let stage = Stage::at(root.into());
    let (run, _events) = stage.start(&stage.plan()).unwrap();
    until("it lives", || {
        stage.path("private/notes/home/lives").exists()
    });
    fs::write(stage.path("stops"), "").unwrap();
    run.stop(Duration::from_millis(50));
    fs::write(stage.path("stopped"), "").unwrap();
    thread::sleep(60 * SECOND);
}

/// At every moment from before the guard to after the end. The next Host has to find it.
#[test]
fn a_host_that_is_killed_leaves_nothing_that_the_next_one_does_not_end() {
    let try_at = |moment: Option<u64>| {
        let when = moment.map_or("the end".into(), |at| format!("{at} ms"));
        let (stage, nap) = (Stage::new(), nap(&format!("killed-{when}")));
        let program = forks_away(&nap, "time.sleep(60)");
        fs::write(stage.path("tool/program.py"), program).unwrap();
        let mut host = Command::new(env::current_exe().unwrap())
            .args(["--exact", "plays_the_host", "--nocapture"])
            .env(PLACE, &stage.root)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .unwrap();
        let folder = stage.path("private/runs/p1-1");
        // Or the trial before it would take most of the moments.
        until("the run begins", || stage.path("begins").exists());
        match moment {
            Some(at) => thread::sleep(Duration::from_millis(at)),
            None => until("the run was stopped", || stage.path("stopped").exists()),
        }
        host.kill().unwrap();
        host.wait().unwrap();
        let had = [
            folder.join("room.json"),
            folder.join("guard"),
            stage.path("private/notes/home/lives"),
            stage.path("stops"),
            stage.path("stopped"),
        ]
        .iter()
        .filter(|path| path.exists())
        .count();
        assert!(stage.nothing_is_left(), "{when}");
        assert!(!runs(&nap), "{when}");
        // Nothing can still begin.
        thread::sleep(Duration::from_millis(100));
        assert!(!runs(&nap), "{when}");
        eprintln!("killed after {when}, with {had} of 5 traces");
        had
    };
    let moments: Vec<Option<u64>> = (0..12)
        .map(|n| n * 2)
        .chain((3..25).map(|n| n * 10))
        .chain([400, 800])
        .map(Some)
        .chain([None])
        .collect();
    let met: BTreeSet<usize> = thread::scope(|scope| {
        let parts = moments.chunks(moments.len().div_ceil(4));
        let all: Vec<_> = parts
            .map(|part| scope.spawn(|| part.iter().map(|at| try_at(*at)).collect::<Vec<_>>()))
            .collect();
        all.into_iter()
            .flat_map(|one| one.join().unwrap())
            .collect()
    });
    assert!(
        met.len() >= 3,
        "it was always killed at the same point: {met:?}"
    );
}

#[test]
fn a_torn_note_is_no_proof() {
    let (stage, nap) = (Stage::new(), nap("torn"));
    let (_run, _events) = stage.play(&forks_away(&nap, "time.sleep(60)"));
    until("it lives", || {
        stage.path("private/notes/home/lives").exists()
    });
    let folder = stage.path("private/runs/p1-1");
    let note = fs::read(folder.join("room.json")).unwrap();
    for torn in [&b""[..], &note[..note.len() / 2], b"{}"] {
        fs::write(folder.join("room.json"), torn).unwrap();
        assert!(end_room(&stage.run(), &now(), &[], SECOND).is_err());
        assert!(runs(&nap));
    }
    fs::write(folder.join("room.json"), &note).unwrap();
    // The guard's own record, which says that something may still run. It has to end for that, and
    // nobody could say what it left.
    fs::write(folder.join("guard"), "{").unwrap();
    let guard: Value = serde_json::from_slice(&note).unwrap();
    let ends = || !Path::new(&format!("/proc/{}", guard["guard"]["group"])).exists();
    drop(_run);
    until("the guard ends", ends);
    assert!(
        stage.nothing_is_left(),
        "the guard removes its record at the end"
    );
    fs::write(folder.join("guard"), "{").unwrap();
    assert!(end_room(&stage.run(), &now(), &[], SECOND).is_err());
}

#[test]
fn a_guard_that_is_killed_takes_the_room_with_it() {
    if !is_alone("a_guard_that_is_killed_takes_the_room_with_it") {
        return;
    }
    let (stage, nap) = (Stage::new(), nap("guard"));
    let (_run, events) = stage.play(&forks_away(&nap, "time.sleep(60)"));
    until("it lives", || {
        stage.path("private/notes/home/lives").exists()
    });
    let note = fs::read(stage.path("private/runs/p1-1/room.json")).unwrap();
    let guard: Value = serde_json::from_slice(&note).unwrap();
    let killed = Command::new("/bin/kill")
        .args(["-9", &guard["guard"]["group"].to_string()])
        .status();
    assert!(killed.unwrap().success());
    ended(&events);
    until("all of it is gone", || !runs(&nap));
    assert!(stage.nothing_is_left());
}

/// Bubblewrap asks the kernel to end it with its parent, and that can come too late.
#[test]
fn a_guard_that_is_killed_while_the_room_starts_leaves_no_agent() {
    if !is_alone("a_guard_that_is_killed_while_the_room_starts_leaves_no_agent") {
        return;
    }
    for moment in 0..30 {
        let (stage, nap) = (Stage::new(), nap(&format!("early-{moment}")));
        let (run, events) = stage.play(&forks_away(&nap, "time.sleep(60)"));
        thread::sleep(Duration::from_micros(moment * 500));
        let guard = run.recorded().group.to_string();
        let killed = Command::new("/bin/kill").args(["-9", &guard]).status();
        assert!(killed.unwrap().success());
        ended(&events);
        // Long enough for a room that goes on to get as far as its agent.
        thread::sleep(Duration::from_millis(150));
        until("the agent is gone", || !runs(&nap));
    }
}

/// For a room with the secret "of this test" that has the network of this test.
fn proof_of_the_host() -> [u8; 32] {
    let network = fs::read_link("/proc/self/ns/net").unwrap();
    let words = format!("host {} of this test", network.display());
    sha2::Sha256::digest(words).into()
}

#[test]
fn a_room_ends_when_nobody_holds_it() {
    let (end, held) = std::io::pipe().unwrap();
    let end = rustix::io::fcntl_dupfd_cloexec(&end, 10).unwrap();
    rustix::io::fcntl_setfd(&end, rustix::io::FdFlags::empty()).unwrap();
    let dir = tempfile::tempdir().unwrap();
    let door = dir.path().join("out");
    let host = UnixListener::bind(&door).unwrap();
    let inside = json!({"made_of": [], "door": dir.path(), "ports": []}).to_string();
    let start = || {
        Command::new(helper().program)
            .args([&inside, "/usr/bin/sleep", "60"])
            .env("ORCHARD_LEASH_END", end.as_raw_fd().to_string())
            .env("ORCHARD_ROOM_SECRET", "of this test")
            .stderr(Stdio::null())
            .spawn()
            .unwrap()
    };
    let mut room = start();
    let (mut to, _) = host.accept().unwrap();
    to.read_exact(&mut [0; 32]).unwrap();
    to.write_all(&proof_of_the_host()).unwrap();
    thread::sleep(Duration::from_millis(200));
    assert!(room.try_wait().unwrap().is_none(), "it is still held");
    drop(held);
    let began = Instant::now();
    assert_eq!(room.wait().unwrap().code(), Some(127));
    assert_eq!(start().wait().unwrap().code(), Some(127), "it was too late");
    assert!(began.elapsed() < 5 * SECOND);
}

/// What the names of the kernel do not close, and what could come along from outside.
#[test]
fn what_is_left_open_in_a_room_leads_nowhere() {
    let stage = Stage::new();
    let program = r#"
import ctypes, json, os, platform, socket
libc = ctypes.CDLL(None, use_errno=True)
libc.syscall.restype = ctypes.c_long
intel = platform.machine() == "x86_64"
def call(number, *all):
    ctypes.set_errno(0)
    return 0 if libc.syscall(number, *all) != -1 else ctypes.get_errno()
def opens(kind, protocol=0):
    try: socket.socket(kind, socket.SOCK_RAW if kind == 16 else socket.SOCK_STREAM, protocol).close()
    except OSError as error: return error.errno
    return 0
def sets(kind, level, option):
    with socket.socket(kind) as one:
        try: one.setsockopt(level, option, 1)
        except OSError as error: return error.errno
    return 0
status = dict(line.split(":\t") for line in open("/proc/self/status").read().splitlines() if ":\t" in line)
print(json.dumps({
    "keyrings": [call(250 if intel else 219, 0, -3, 0),
        call(248 if intel else 217, b"user", b"orchard-test", b"x", 1, -3),
        call(249 if intel else 218, b"user", b"orchard-test", None, -3)],
    "parts of the kernel": [call(321 if intel else 280, 0, None, 0), call(298 if intel else 241, None, 0, -1, -1, 0),
        call(323 if intel else 282, 0), call(425, 1, None)],
    "machines around, ciphers, the firewall": [opens(40), opens(38), opens(16, 12)],
    "sockets": [opens(kind) for kind in (1, 2, 10, 16)],
    "the old firewalls": [sets(*one) for one in [*[(2, 0, one) for one in (64, 65, 96, 97, 128, 129)], (10, 41, 64), (10, 41, 65)]],
    "an ordinary option": sets(10, 41, 67),
    "rights": [int(status[name], 16) for name in ("CapInh", "CapPrm", "CapEff", "CapBnd", "CapAmb")],
    "no new ones": status["NoNewPrivs"], "session": os.getsid(0) > 0,
    "files": [one for one in os.listdir("/proc/self/fd") if int(one) > 2 and os.path.exists("/proc/self/fd/" + one)],
}), flush=True)
"#;
    let (_run, events) = stage.play(program);
    let (lines, end) = ended(&events);
    assert_eq!(end.ending, Ending::Finished, "{lines:?}");
    let said: Value = serde_json::from_str(&lines[0]).unwrap();
    let expected = json!({
        "keyrings": [1, 1, 1], "parts of the kernel": [1, 1, 1, 1],
        "machines around, ciphers, the firewall": [97, 97, 97], "sockets": [0, 0, 0, 0],
        "the old firewalls": [1, 1, 1, 1, 1, 1, 1, 1], "an ordinary option": 0,
        "rights": [0, 0, 0, 0, 0], "no new ones": "1", "session": true, "files": [],
    });
    assert_eq!(said, expected);
}

/// Bubblewrap asks for that itself. The guard is made to stand still, so that it cannot help.
#[test]
fn a_room_dies_with_bubblewrap() {
    let (stage, nap) = (Stage::new(), nap("outer"));
    let (run, events) = stage.play(&forks_away(&nap, "time.sleep(60)"));
    until("it lives", || {
        stage.path("private/notes/home/lives").exists()
    });
    let guard = run.recorded().group.to_string();
    let signal = |what: &str, id: &str| {
        let sent = Command::new("/bin/kill").args([what, id]).status();
        assert!(sent.unwrap().success());
    };
    let children = fs::read_to_string(format!("/proc/{guard}/task/{guard}/children")).unwrap();
    signal("-STOP", &guard);
    signal("-KILL", children.trim());
    // The Host lets a guard go on that somebody stopped, after about two seconds.
    let end = Instant::now() + SECOND;
    while runs(&nap) {
        assert!(Instant::now() < end, "it goes on");
        thread::sleep(Duration::from_millis(5));
    }
    // Without this test nobody would let the guard go on, and it would stand there for ever.
    ended(&events);
}

/// The program has the time that it was given, although everything in the room is told at once.
#[test]
fn a_program_can_save_something_before_the_end() {
    let stage = Stage::new();
    let program = "import os, signal, sys, time\n\
        home = os.environ['HOME']\n\
        def save(*_):\n    \
            time.sleep(0.5); open(home + '/saved', 'w').close(); sys.exit(0)\n\
        signal.signal(signal.SIGTERM, save)\n\
        open(home + '/lives', 'w').close()\n\
        while True: time.sleep(1)";
    let (run, _events) = stage.play(program);
    until("it lives", || {
        stage.path("private/notes/home/lives").exists()
    });
    assert!(run.stop(5 * SECOND).confirmed);
    assert!(stage.path("private/notes/home/saved").exists());
}

/// What has only the usual answer to a signal ends at once.
#[test]
fn a_signal_is_normal_again_for_the_program() {
    let stage = Stage::new();
    let program = "import signal\n\
        print([signal.getsignal(one) == signal.SIG_DFL for one in (1, 15)], \
        signal.getsignal(2) == signal.default_int_handler, flush=True)";
    let (_run, events) = stage.play(program);
    assert_eq!(ended(&events).0, ["[True, True] True"]);
}

#[test]
fn a_run_gets_one_room_at_most() {
    let refused = |stage: &Stage| {
        let why = stage.start(&stage.plan()).err().unwrap().to_string();
        assert!(why.contains("had a room already, or was ended"), "{why}");
    };
    let (stage, nap) = (Stage::new(), nap("first"));
    let (run, _events) = stage.play(&forks_away(&nap, "time.sleep(60)"));
    until("it lives", || {
        stage.path("private/notes/home/lives").exists()
    });
    let note = stage.path("private/runs/p1-1/room.json");
    let before = fs::read(&note).unwrap();
    refused(&stage);
    assert_eq!(fs::read(&note).unwrap(), before);
    assert!(runs(&nap), "the first one goes on");
    assert!(run.stop(Duration::from_millis(50)).confirmed);
    refused(&stage);
    // An end that comes first is one, too.
    let stage = Stage::new();
    fs::write(stage.path("tool/program.py"), "").unwrap();
    stage.run().write_token_for_room("a token").unwrap();
    assert!(stage.nothing_is_left());
    refused(&stage);
    assert!(stage.nothing_is_left());
}

/// Whoever is first, an end that is confirmed has nothing after it.
#[test]
fn a_start_and_an_end_at_once_take_turns() {
    for round in 0..12 {
        let (stage, nap) = (Stage::new(), nap(&format!("turns-{round}")));
        let program = forks_away(&nap, "time.sleep(60)");
        fs::write(stage.path("tool/program.py"), program).unwrap();
        thread::scope(|scope| {
            let start = scope.spawn(|| stage.start(&stage.plan()));
            until("the run begins", || stage.path("begins").exists());
            thread::sleep(Duration::from_micros(round * 300));
            let end = end_room(&stage.run(), &now(), &[], Duration::ZERO).unwrap();
            let started = start.join().unwrap();
            assert!(end.confirmed, "{round}");
            thread::sleep(Duration::from_millis(100));
            assert!(!runs(&nap), "{round}, started: {}", started.is_ok());
        });
    }
}

#[test]
fn what_nobody_can_tell_is_not_ended() {
    let (stage, nap) = (Stage::new(), nap("note"));
    let (_run, _events) = stage.play(&forks_away(&nap, "time.sleep(60)"));
    until("it lives", || {
        stage.path("private/notes/home/lives").exists()
    });
    let note = stage.path("private/runs/p1-1/room.json");
    // The note of another run.
    let other = RunFolder::open(&stage.path("private/runs"), &Name::new("p1-2").unwrap()).unwrap();
    fs::copy(&note, other.path().join("room.json")).unwrap();
    let why = end_room(&other, &now(), &[], SECOND)
        .unwrap_err()
        .to_string();
    assert!(why.contains("about another run"), "{why}");
    assert!(runs(&nap));
    // No note, but a guard that says that something may run.
    fs::remove_file(&note).unwrap();
    for _ in 0..2 {
        let stopped = end_room(&stage.run(), &now(), &[], SECOND).unwrap();
        assert!(!stopped.confirmed && runs(&nap));
    }
}

/// A power failure can leave the guard's record empty.
#[test]
fn a_room_from_before_the_computer_started_has_ended() {
    let stage = Stage::new();
    let (_run, events) = stage.play("");
    ended(&events);
    let folder = stage.path("private/runs/p1-1");
    fs::write(folder.join("guard"), "").unwrap();
    assert!(
        end_room(&stage.run(), &now(), &[], SECOND).is_err(),
        "nobody knows"
    );
    let mut note: Value =
        serde_json::from_slice(&fs::read(folder.join("room.json")).unwrap()).unwrap();
    let started = note["guard"]["started"].as_str().unwrap();
    let ticks = started.split_once(' ').unwrap().0;
    note["guard"]["started"] = json!(format!("{ticks} 00000000-0000-0000-0000-000000000000"));
    fs::write(folder.join("room.json"), note.to_string()).unwrap();
    assert!(stage.nothing_is_left());
}

/// Whatever a power failure or a full disk left of the notes, a restart settles it.
#[test]
fn a_restart_settles_what_no_note_can_tell() {
    let stage = Stage::new();
    let (_run, events) = stage.play("");
    ended(&events);
    let folder = stage.path("private/runs/p1-1");
    let note = fs::read(folder.join("room.json")).unwrap();
    // `None` stands for a file that is not there.
    let notes = [
        None,
        Some(&b""[..]),
        Some(&note[..note.len() / 2]),
        Some(&note),
    ];
    let guards = [
        None,
        Some(&b""[..]),
        Some(b"{"),
        // Nobody is above this guard who takes in others. In a container that would be the first process,
        // and it also has what the other tests here leave without a parent.
        Some(br#"{"above":[],"agent":null}"#),
    ];
    for (note, guard) in notes
        .iter()
        .flat_map(|note| guards.map(|guard| (note, guard)))
    {
        for (name, what) in [("room.json", *note), ("guard", guard)] {
            let _ = fs::remove_file(folder.join(name));
            if let Some(what) = what {
                fs::write(folder.join(name), what).unwrap();
            }
        }
        let is_over = |since: &str| {
            let stopped = end_room(&stage.run(), since, &[], Duration::from_millis(50));
            stopped.is_ok_and(|stopped| stopped.confirmed)
        };
        assert!(is_over(EARLIER), "{note:?} {guard:?}");
        // Without a guard's record there never was an agent, and a whole record says so as well.
        let is_whole = |text: Option<&[u8]>| text.is_some_and(|text| text.ends_with(b"}"));
        let known = match (note, guard) {
            (None, guard) => guard.is_none(),
            (note, None) => is_whole(*note),
            (note, guard) => is_whole(*note) && is_whole(guard),
        };
        assert_eq!(
            is_over(&now()),
            known,
            "without a restart: {note:?} {guard:?}"
        );
    }
}

/// Somebody sets the clock, or it was wrong when the room began.
#[test]
fn the_clock_does_not_tell_whether_the_computer_was_restarted() {
    let name = fs::read_to_string("/proc/sys/kernel/random/boot_id").unwrap();
    assert_eq!(now(), name.trim());
    let stage = Stage::new();
    let (_run, events) = stage.play("");
    ended(&events);
    let folder = stage.path("private/runs/p1-1");
    // Now only a restart can settle it.
    fs::write(folder.join("guard"), "{").unwrap();
    let (today, long) = (std::time::SystemTime::now(), 20 * 365 * 24 * 3600 * SECOND);
    for time in [today - long, today, today + long] {
        for file in fs::read_dir(&folder).unwrap() {
            let file = fs::File::open(file.unwrap().path()).unwrap();
            file.set_modified(time).unwrap();
        }
        assert!(
            end_room(&stage.run(), &now(), &[], SECOND).is_err(),
            "{time:?}"
        );
        let earlier = end_room(&stage.run(), EARLIER, &[], SECOND).unwrap();
        assert!(earlier.confirmed, "{time:?}");
    }
}

/// Something that tidies up does not know which files matter. No missing file is a proof.
#[test]
fn a_file_that_somebody_removed_does_not_end_a_room() {
    let (stage, nap) = (Stage::new(), nap("tidy"));
    let (_run, _events) = stage.play(&forks_away(&nap, "time.sleep(60)"));
    until("it lives", || {
        stage.path("private/notes/home/lives").exists()
    });
    let folder = stage.path("private/runs/p1-1");
    for file in fs::read_dir(&folder).unwrap().map(Result::unwrap) {
        let is_known = ["room.json", "guard"]
            .iter()
            .any(|own| file.file_name() == *own);
        if !is_known && file.file_type().unwrap().is_file() {
            fs::remove_file(file.path()).unwrap();
        }
    }
    assert!(runs(&nap));
    assert!(stage.nothing_is_left());
    assert!(!runs(&nap), "it counted as ended, and still runs");
}

/// Then it looks as if there never was a room. But the token was there before.
#[test]
fn a_run_whose_folder_was_emptied_is_not_free() {
    let (stage, nap) = (Stage::new(), nap("emptied"));
    let (_run, _events) = stage.play(&forks_away(&nap, "time.sleep(60)"));
    until("it lives", || {
        stage.path("private/notes/home/lives").exists()
    });
    fs::remove_dir_all(stage.path("private/runs/p1-1")).unwrap();
    // Also not at the second try.
    for _ in 0..2 {
        let why = end_room(&stage.run(), &now(), &[], SECOND).unwrap_err();
        assert!(why.to_string().contains("Somebody removed"), "{why}");
        assert!(runs(&nap));
    }
    assert!(
        end_room(&stage.run(), EARLIER, &[], SECOND)
            .unwrap()
            .confirmed
    );
}

/// The first program in the room compares them, so they have to be those of what was looked at.
#[test]
fn a_room_is_told_what_it_has_to_be_made_of() {
    use std::os::unix::fs::MetadataExt;
    let mut stage = Stage::new();
    fs::write(stage.path("tool/program.py"), "").unwrap();
    let tells = stage.path("tells");
    fs::write(&tells, "#!/bin/sh\necho \"$1\"\n").unwrap();
    fs::set_permissions(&tells, std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();
    stage.helper.program.clone_from(&tells);
    let (_run, events) = stage.start(&stage.plan()).unwrap();
    let told: Value = serde_json::from_str(&ended(&events).0[0]).unwrap();
    let told: Vec<(PathBuf, (u64, u64))> = serde_json::from_value(told["made_of"].clone()).unwrap();
    for path in ["tool", "tells", "work", "scratch", "private/notes/home"] {
        let path = stage.path(path);
        let facts = fs::metadata(&path).unwrap();
        assert!(told.contains(&(path, (facts.dev(), facts.ino()))));
    }
    assert_eq!(told.len(), 7, "and Python and the token");
}

#[test]
fn nothing_starts_that_is_not_what_was_confirmed() {
    let stage = Stage::new();
    fs::write(stage.path("tool/program.py"), "").unwrap();
    let mut other = stage.plan();
    other["servers"] = json!(["elsewhere.example.com:443"]);
    let mut gone = stage.plan();
    gone["readable"] = json!([stage.path("tool/gone")]);
    for plan in [&other, &gone] {
        let why = stage.start(plan).err().unwrap().to_string();
        assert!(why.contains("The owner confirmed another room"), "{why}");
    }
    // Not even if the owner agreed to the name, but not to where it is.
    let plan: RoomPlan = serde_json::from_value(other).unwrap();
    let why = stage.start_as(&plan, &plan).err().unwrap().to_string();
    assert!(why.contains("did not confirm where elsewhere"), "{why}");
    // The same name leads elsewhere by now.
    fs::rename(stage.path("tool"), stage.path("moved")).unwrap();
    std::os::unix::fs::symlink("moved", stage.path("tool")).unwrap();
    let why = stage.start(&stage.plan()).err().unwrap().to_string();
    assert!(why.contains("It goes through a link"), "{why}");
    assert!(!stage.path("private/runs/p1-1/room.json").exists());
}

/// What a room may write to is held to the same rules as what it may read.
#[test]
fn no_folder_of_the_run_is_the_owners() {
    let home = env::home_dir().unwrap().canonicalize().unwrap();
    let above = home.parent().unwrap().to_owned();
    for name in ["work", "scratch", "private/notes/home"] {
        for (path, because) in [
            (home.clone(), "It is the home folder"),
            (above.clone(), "It is the home folder"),
            ("/tmp".into(), "Every room has its own there"),
            ("/etc".into(), "Every room has its own there"),
            ("/run".into(), "It reaches into the running system"),
        ] {
            let mut stage = Stage::new();
            fs::write(stage.path("tool/program.py"), "").unwrap();
            stage.instead = Some((name, path.clone()));
            let why = stage.start(&stage.plan()).err().unwrap().to_string();
            assert!(why.contains(because), "{name} {}: {why}", path.display());
            assert!(!stage.path("private/runs/p1-1/room.json").exists());
        }
    }
}

const MOUNTED: &str = "ORCHARD_TEST_MOUNTED";

/// Runs once more where the folders are mounted a second time.
#[test]
fn a_second_mount_is_no_other_folder() {
    if let Some(root) = env::var_os(MOUNTED) {
        let root = PathBuf::from(root);
        let at = |name: &str| root.join(name);
        let told = |name: &str| {
            let line = json!({
                "program": "/usr/bin/env", "args": [], "readable": [at(name)], "servers": [],
            });
            let plan: RoomPlan = serde_json::from_value(line).unwrap();
            let told = plan.check_disk(&at("users/ann"), &[&at("data/private")]);
            told.err().map(|why| format!("{why:?}"))
        };
        for (name, because) in [
            ("again/home", "the home folder"),
            ("again/users", "the home folder"),
            ("again/private", "a folder of Orchard"),
            ("again/private/run", "a folder of Orchard"),
            ("again/data", "a folder of Orchard"),
        ] {
            let why = told(name).unwrap_or_default();
            assert!(why.contains(because), "{name}: {why}");
        }
        assert_eq!(told("again/tool"), None);
        assert_eq!(told("again/home/tool"), None);
        return;
    }
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().canonicalize().unwrap();
    let mut inside = Command::new("/usr/bin/bwrap");
    inside.args(["--unshare-user", "--dev-bind", "/", "/"]);
    fs::create_dir_all(root.join("users/ann/tool")).unwrap();
    for (name, again) in [
        ("users/ann", "home"),
        ("users", "users"),
        ("data/private", "private"),
        ("data", "data"),
        ("tool", "tool"),
    ] {
        let again = root.join("again").join(again);
        fs::create_dir_all(&again).unwrap();
        fs::create_dir_all(root.join(name)).unwrap();
        inside.arg("--bind").arg(root.join(name)).arg(again);
    }
    fs::create_dir(root.join("data/private/run")).unwrap();
    let output = inside
        .arg(env::current_exe().unwrap())
        .args(["--exact", "a_second_mount_is_no_other_folder"])
        .env(MOUNTED, &root)
        .output()
        .unwrap();
    let said = String::from_utf8_lossy(&output.stdout);
    assert!(said.contains("1 passed"), "{said}");
}

/// Between the last look and the moment in which the room is there.
#[test]
fn a_room_of_something_else_starts_nothing() {
    let stage = Stage::new();
    let made_of = json!({"made_of": [[stage.path("tool"), [1, 2]]], "door": "/", "ports": []});
    let output = Command::new(helper().program)
        .args([&made_of.to_string(), "/bin/echo", "it started"])
        .output()
        .unwrap();
    let said = String::from_utf8_lossy(&output.stderr);
    assert!(
        said.contains("tool was exchanged while the room was built"),
        "{said}"
    );
    assert!(output.stdout.is_empty() && output.status.code() == Some(127));
}

/// A program that ends early is told with its last words.
#[test]
fn a_program_that_cannot_go_on_says_why() {
    let stage = Stage::new();
    let (_run, events) = stage.play("raise SystemExit('tmux is missing')");
    let (_, end) = ended(&events);
    let Ending::Failed { detail, .. } = end.ending else {
        panic!("{end:?}");
    };
    assert!(detail.contains("tmux is missing"), "{detail}");
    assert!(stage.nothing_is_left());
}
