//! A program that is held to the gateway of its account, and tries everything else.
#![cfg(target_os = "linux")]

mod common;

use std::{
    env, fs,
    io::{Read, Write},
    net::{TcpListener, TcpStream},
    os::{linux::net::SocketAddrExt, unix::net::UnixListener},
    path::PathBuf,
    sync::{Arc, Mutex, mpsc::Receiver},
    thread,
    time::{Duration, Instant},
};

use common::own_program::own;
use orchard_runner::{
    Ended, Ending, Event, Exit, Goal, GuardCommand, Launch, LineKind, LogLine, Name, OnlyGateway,
    Reach, Reader, Result, Run, RunFolder, Stream, Tools, Waiting,
};
use tempfile::TempDir;

/// Every line that the program prints.
struct Plain;

impl Reader for Plain {
    fn line(&mut self, _: Stream, line: &[u8]) -> Vec<LogLine> {
        vec![LogLine::new(LineKind::Said, String::from_utf8_lossy(line))]
    }

    fn end(&mut self, exit: Exit) -> Ending {
        assert_eq!(exit.code, Some(0));
        Ending::Finished
    }
}

fn command(program: &str) -> GuardCommand {
    GuardCommand {
        program: own(program),
        args: vec![],
    }
}

struct Stage {
    root: PathBuf,
    _dir: TempDir,
    /// What asked for Orchard's tools.
    asked: Arc<Mutex<Vec<String>>>,
}

/// Where the Host would listen. Whoever gets there anyway got around the tools.
const HOST: u16 = 4567;

impl Stage {
    fn new() -> Self {
        // Long, as a real one can be. A socket's own name may have 107 letters.
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap().join("a".repeat(120));
        for name in ["work", "private"] {
            fs::create_dir_all(root.join(name)).unwrap();
        }
        Self {
            root,
            _dir: dir,
            asked: Arc::default(),
        }
    }

    fn start(&self, server: &str, program: &str) -> Result<(Run, Receiver<Event>)> {
        let private = self.root.join("private");
        let helper = command(env!("CARGO_BIN_EXE_orchard-room"));
        let only = OnlyGateway::try_out(&private, &helper)?;
        let run = RunFolder::open(&private, &Name::new("p1-1").unwrap())?;
        let task = self.root.join("task");
        fs::write(&task, "the task").unwrap();
        let launch = Launch {
            program: "/usr/bin/python3".into(),
            args: vec!["-I".into(), "-c".into(), program.into()],
            env: vec![("OWN".into(), "kept".into())],
            folder: self.root.join("work"),
            stdin: Some(task),
        };
        let asked = Arc::clone(&self.asked);
        let tools = Tools {
            port: HOST,
            take: Arc::new(move |mut one| {
                let mut got = [0; 5];
                one.read_exact(&mut got).unwrap();
                asked
                    .lock()
                    .unwrap()
                    .push(String::from_utf8_lossy(&got).into());
                one.write_all(b"tools").unwrap();
            }),
        };
        let goal = Goal {
            server,
            reach: Reach::ThisComputer,
            tools,
            run: &run,
        };
        let (launch, reader) = only.around(launch, Box::new(Plain), &helper, goal)?;
        let guard = OnlyGateway::guard(command(env!("CARGO_BIN_EXE_orchard-guard")));
        Waiting::start(&guard, &run.guard_record())?.go(&launch, reader)
    }
}

fn ended(events: &Receiver<Event>) -> (Vec<String>, Ended) {
    let mut lines = vec![];
    loop {
        match events
            .recv_timeout(Duration::from_secs(20))
            .expect("it did not end")
        {
            Event::Line(line) => lines.push(line.text),
            Event::Sign | Event::Answered(_) => {}
            Event::Ended(ended) => return (lines, ended),
        }
    }
}

/// Greets whoever comes, and says which port it has.
fn server() -> u16 {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    thread::spawn(move || {
        for mut one in listener.incoming().flatten() {
            let _ = one.write_all(b"hello");
        }
    });
    port
}

const TOOLS: &str = r#"
import os, socket, subprocess, sys
def direct(port, host="127.0.0.1"):
    try:
        with socket.create_connection((host, port), 3) as one:
            one.settimeout(5); one.sendall(b"tool?"); return one.recv(5).decode()
    except OSError: return "closed"
def ask(server):
    proxy = os.environ["HTTPS_PROXY"].removeprefix("http://").split(":")
    with socket.create_connection(proxy, 5) as one:
        one.settimeout(15); one.sendall(f"CONNECT {server} HTTP/1.1\r\n\r\n".encode())
        return one.recv(12).decode()[9:12]
"#;

#[test]
fn it_reaches_its_gateway_and_its_tools_and_nothing_else() {
    let (stage, gateway, other) = (Stage::new(), server(), server());
    let hidden = format!("orchard-test-{}", std::process::id());
    let name = std::os::unix::net::SocketAddr::from_abstract_name(&hidden).unwrap();
    let _hidden = UnixListener::bind_addr(&name).unwrap();
    // Where everything can be reached, so that a closed one below means something.
    assert!(TcpStream::connect(("127.0.0.1", other)).is_ok());
    let program = format!(
        r#"{TOOLS}
print("gateway", direct({gateway}), ask("127.0.0.1:{gateway}"))
print("tools", direct({HOST}), ask("127.0.0.1:{HOST}"))
print("other port", direct({other}), ask("127.0.0.1:{other}"))
print("other server", direct(443, "192.0.2.1"), ask("elsewhere.example:443"))
try: print("name", socket.getaddrinfo("elsewhere.example", 443))
except OSError: print("name closed")
try: socket.socket(socket.AF_UNIX).connect("\0{hidden}"); print("hidden socket open")
except OSError: print("hidden socket closed")
try: socket.socket(40, socket.SOCK_STREAM); print("virtual machine open")
except OSError: print("virtual machine closed")
"#
    );
    let (_run, events) = stage
        .start(&format!("127.0.0.1:{gateway}"), &program)
        .unwrap();
    let (lines, ended) = ended(&events);
    assert_eq!(ended.ending, Ending::Finished, "{lines:?}");
    for line in [
        "gateway hello 200",
        "tools tools 403",
        "other port closed 403",
        "other server closed 403",
        "name closed",
        "hidden socket closed",
        "virtual machine closed",
        "Something in the room asked for a server that you did not confirm: elsewhere.example:443",
    ] {
        assert!(lines.iter().any(|one| one == line), "{line:?} in {lines:?}");
    }
    assert_eq!(*stage.asked.lock().unwrap(), ["tool?"]);
}

/// What a tool needs of this computer is as without it. The network is all that is another one.
#[test]
fn it_keeps_its_files_its_input_its_variables_and_a_sandbox_of_its_own() {
    let (stage, gateway) = (Stage::new(), server());
    let home = env::home_dir().unwrap();
    let program = format!(
        r#"{TOOLS}
print("input", sys.stdin.read())
print("own", os.environ["OWN"], "leash" if "ORCHARD_LEASH_END" in os.environ else "clean")
print("home", os.path.isdir({home:?}), os.getuid(), os.getcwd())
open("made", "w").write("here")
bwrap = "bwrap --unshare-user --unshare-pid --unshare-net --ro-bind / / --dev /dev".split()
inner = "import socket\ntry: socket.create_connection(('127.0.0.1', {gateway}), 2); print('open')\nexcept OSError: print('closed')"
said = subprocess.run(bwrap + ["/usr/bin/python3", "-c", inner], capture_output=True, text=True)
print("its command", said.stdout.strip(), said.stderr.strip())
"#
    );
    let (_run, events) = stage
        .start(&format!("127.0.0.1:{gateway}"), &program)
        .unwrap();
    let (lines, _) = ended(&events);
    let folder = stage.root.join("work");
    for line in [
        "input the task".into(),
        "own kept clean".into(),
        format!(
            "home True {} {}",
            rustix::process::getuid().as_raw(),
            folder.display()
        ),
        "its command closed".into(),
    ] {
        assert!(
            lines.iter().any(|one| *one == line),
            "{line:?} in {lines:?}"
        );
    }
    assert_eq!(fs::read_to_string(folder.join("made")).unwrap(), "here");
}

#[test]
fn a_stop_gives_the_program_its_time_and_leaves_nothing() {
    let (stage, gateway) = (Stage::new(), server());
    let program = r#"
import signal, subprocess, sys, time
def end(*_): time.sleep(0.5); print("said goodbye", flush=True); sys.exit(0)
signal.signal(signal.SIGTERM, end)
subprocess.Popen(["/usr/bin/setsid", "-f", "/usr/bin/sleep", "60"])
print("works", flush=True)
time.sleep(60)
"#;
    let (run, events) = stage
        .start(&format!("127.0.0.1:{gateway}"), program)
        .unwrap();
    let began = Instant::now();
    while !matches!(events.recv_timeout(Duration::from_secs(20)).unwrap(), Event::Line(line) if line.text == "works")
    {
        assert!(began.elapsed() < Duration::from_secs(20));
    }
    let stopped = run.stop(Duration::from_secs(5));
    assert!(stopped.confirmed && stopped.left.is_empty(), "{stopped:?}");
    let (lines, ended) = ended(&events);
    assert_eq!(ended.ending, Ending::Stopped);
    assert!(
        lines.contains(&"said goodbye".into()),
        "{lines:?} {ended:?}"
    );
}

#[test]
fn an_address_that_is_orchard_itself_or_needs_more_rights_starts_nothing() {
    let stage = Stage::new();
    for (server, why) in [
        (format!("localhost:{HOST}"), "is Orchard itself"),
        ("localhost:80".into(), "below 1024"),
    ] {
        let error = stage.start(&server, "print(1)").err().unwrap().to_string();
        assert!(error.contains(why), "{error}");
    }
}
