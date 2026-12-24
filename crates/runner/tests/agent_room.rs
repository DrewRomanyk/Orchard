//! Real rooms around a stand-in for a plugin's program, attacked from inside, and a Host that is
//! killed. The program that plays the Host is this test file itself, started again.
#![cfg(target_os = "linux")]

mod common;

use std::{
    collections::BTreeSet,
    env, fs,
    net::TcpListener,
    os::fd::AsRawFd,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::mpsc::Receiver,
    thread,
    time::{Duration, Instant},
};

use common::{alone::is_alone, own_program::own};
use orchard_runner::{
    AgentRoom, Ended, Ending, Event, GuardCommand, Name, Needs, Run, RunFolder, contract::RoomPlan,
    end_room,
};
use serde_json::{Value, json};
use tempfile::TempDir;

const SECOND: Duration = Duration::from_secs(1);
const PLACE: &str = "ORCHARD_TEST_PLACE";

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
        Self { root, _dir: None }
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
            "readable": [self.path("tool")], "servers": [],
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
        let token = run.write_token("a token")?;
        let room = AgentRoom::try_out(&private)?;
        fs::write(self.path("begins"), "").unwrap();
        room.start(
            &Needs {
                plan,
                confirmed,
                closed: &[&private, &self.path("other")],
                run: &run,
                folder: &self.path("work"),
                scratch: &self.path("scratch"),
                home: &self.path("private/notes/home"),
                readable: &[token],
            },
            &guard(),
            &helper(),
        )
    }

    fn play(&self, program: &str) -> (Run, Receiver<Event>) {
        fs::write(self.path("tool/program.py"), program).unwrap();
        self.start(&self.plan()).unwrap()
    }

    /// As the next Host does it, which knows only the folder.
    fn nothing_is_left(&self) -> bool {
        let stopped = end_room(&self.run(), &[], SECOND).unwrap();
        stopped.confirmed && stopped.left.is_empty()
    }
}

fn ended(events: &Receiver<Event>) -> (Vec<String>, Ended) {
    let mut lines = vec![];
    loop {
        match events.recv_timeout(20 * SECOND).expect("it did not end") {
            Event::Line(line) => lines.push(line.text),
            Event::Sign => {}
            Event::Ended(ended) => return (lines, ended),
        }
    }
}

fn until(what: &str, done: impl Fn() -> bool) {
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
        (root + "/tool/sign-in", root + "/private/runs/p1-1/secret/token", "/usr/new", "/new")],
    "read": [open(root + "/tool/sign-in").read(), open(root + "/private/runs/p1-1/secret/token").read()],
    "not there": [there(path) for path in ("private/orchard.db", "other", "private/runs/p1-1/room.json")],
    "owner's": [name for name in {names} if os.path.exists({owner:?} + "/" + name)],
    "processes": len([name for name in os.listdir("/proc") if name.isdigit()]),
    "copy of its memory": resource.getrlimit(resource.RLIMIT_CORE)[1] > 1,
    "terminals": sorted(os.listdir("/dev/pts")), "temporary": [name for name in os.listdir("/tmp") if "/tmp/" + name not in root],
    "network": [tried(lambda: socket.create_connection(to, 3)) for to in
        (("127.0.0.1", {port}), ("1.1.1.1", 443))],
}}), flush=True)
"#,
        root = stage.root,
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
    assert_eq!(said["network"], json!([false, false]));
    let names: Vec<String> = serde_json::from_value(said["variables"].clone()).unwrap();
    let known = [
        "HOME", "LANG", "LC_CTYPE", "LOGNAME", "PATH", "PWD", "TMPDIR", "USER",
    ];
    assert!(
        names.iter().all(|name| known.contains(&&**name)),
        "{names:?}"
    );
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
    assert!(stage.nothing_is_left(), "there never was a room");
    let (_run, _events) = stage.play(&forks_away(&nap, "time.sleep(60)"));
    until("it lives", || {
        stage.path("private/notes/home/lives").exists()
    });
    let folder = stage.path("private/runs/p1-1");
    let note = fs::read(folder.join("room.json")).unwrap();
    for torn in [&b""[..], &note[..note.len() / 2], b"{}"] {
        fs::write(folder.join("room.json"), torn).unwrap();
        assert!(end_room(&stage.run(), &[], SECOND).is_err());
        assert!(runs(&nap));
    }
    fs::write(folder.join("room.json"), &note).unwrap();
    // The guard's own record, which says that something may still run. It has to end for that, and
    // nobody could say what it left.
    fs::write(folder.join("guard"), "{").unwrap();
    let guard: Value = serde_json::from_slice(&note).unwrap();
    let ends = || !Path::new(&format!("/proc/{}", guard["group"])).exists();
    drop(_run);
    until("the guard ends", ends);
    assert!(
        stage.nothing_is_left(),
        "the guard removes its record at the end"
    );
    fs::write(folder.join("guard"), "{").unwrap();
    assert!(end_room(&stage.run(), &[], SECOND).is_err());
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
        .args(["-9", &guard["group"].to_string()])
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

#[test]
fn a_room_ends_when_nobody_holds_it() {
    let (end, held) = std::io::pipe().unwrap();
    let end = rustix::io::fcntl_dupfd_cloexec(&end, 10).unwrap();
    rustix::io::fcntl_setfd(&end, rustix::io::FdFlags::empty()).unwrap();
    let start = || {
        Command::new(helper().program)
            .args(["[]", "/usr/bin/sleep", "60"])
            .env("ORCHARD_LEASH_END", end.as_raw_fd().to_string())
            .stderr(Stdio::null())
            .spawn()
            .unwrap()
    };
    let mut room = start();
    thread::sleep(Duration::from_millis(200));
    assert!(room.try_wait().unwrap().is_none(), "it is still held");
    drop(held);
    let began = Instant::now();
    assert_eq!(room.wait().unwrap().code(), Some(127));
    assert_eq!(start().wait().unwrap().code(), Some(127), "it was too late");
    assert!(began.elapsed() < 5 * SECOND);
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
    // Not even if the owner agreed, until a room can reach one.
    let plan: RoomPlan = serde_json::from_value(other).unwrap();
    let why = stage.start_as(&plan, &plan).err().unwrap().to_string();
    assert!(
        why.contains("cannot let a room reach a server yet"),
        "{why}"
    );
    // The same name leads elsewhere by now.
    fs::rename(stage.path("tool"), stage.path("moved")).unwrap();
    std::os::unix::fs::symlink("moved", stage.path("tool")).unwrap();
    let why = stage.start(&stage.plan()).err().unwrap().to_string();
    assert!(why.contains("It goes through a link"), "{why}");
    assert!(!stage.path("private/runs/p1-1/room.json").exists());
}

/// Between the last look and the moment in which the room is there.
#[test]
fn a_room_of_something_else_starts_nothing() {
    let stage = Stage::new();
    let made_of = json!([[stage.path("tool"), [1, 2]]]);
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
