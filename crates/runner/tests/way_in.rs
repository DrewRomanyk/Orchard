// Guards room, data: the one way into a room lets nothing else through and ends with it
// Runs with: room
// In Orchard: no, To start a sandbox, and `ps`. On macOS it is empty.
//! The way into a room for a server that the owner opens in a browser, with real rooms. Each promise
//! about it in decision 015 is a test here or beside the code.
#![cfg(target_os = "linux")]

mod common;

use std::{
    fs,
    io::{ErrorKind, Read, Write},
    net::{Shutdown, TcpListener, TcpStream},
    ops::RangeInclusive,
    path::Path,
    process::{Command, Stdio},
    sync::atomic::{AtomicBool, Ordering},
    thread::{scope, sleep},
    time::{Duration, Instant},
};

use common::{own_program::own, room::Room};
use orchard_runner::{Attempt, GuardCommand, Launch, Network, Served, WayIn};

const SECOND: Duration = Duration::from_secs(1);

/// Seven numbers that no other test here gets, not even one that has just become free. This keeps
/// the one before them until its process ends, so another process with these tests goes past them
/// too. Far from the ones of the Host, and below those that the system gives to connections.
fn ports() -> RangeInclusive<u16> {
    let mut keepers = (26000..32000).step_by(8);
    let keeper = keepers.find_map(|number| TcpListener::bind(("127.0.0.1", number)).ok());
    let keeper = keeper.expect("a free number");
    let number = keeper.local_addr().unwrap().port();
    std::mem::forget(keeper);
    number + 1..=number + 7
}

/// Answers everybody at the address that it gets, on the port that `PORT` names.
const SERVE: &str = "import os, socket, sys\n\
    kind = socket.AF_INET6 if ':' in sys.argv[1] else socket.AF_INET\n\
    s = socket.create_server((sys.argv[1], int(os.environ['PORT'])), family=kind)\n\
    print('Ready.', flush=True)\n\
    while True:\n\
    \x20   c, _ = s.accept(); c.recv(99); c.sendall(b'from the room'); c.close()";

struct Try {
    served: Served,
    port: u16,
    attempt: Attempt,
    _room: Room,
}

impl Try {
    fn start(code: &str, more: &[&str]) -> Self {
        let way_in = WayIn::open(ports()).unwrap().unwrap();
        let port = way_in.port();
        let (room, attempt) = room(port);
        let served = Served::start_open(&leashed(&room, &attempt, code, more), way_in);
        Self {
            served: served.unwrap(),
            port,
            attempt,
            _room: room,
        }
    }

    fn until_printed(&self, word: &str) {
        let printed = || self.served.printed();
        until(&printed, || printed().contains(word));
    }

    fn until_answered(&self) {
        let printed = || self.served.printed();
        until(&printed, || self.served.is_answered().unwrap());
    }

    fn leash(&self) -> String {
        let record = fs::read(self.attempt.copy().with_file_name("processes")).unwrap();
        let record: serde_json::Value = serde_json::from_slice(&record).unwrap();
        record["leash"]["group"].to_string()
    }
}

fn room(port: u16) -> (Room, Attempt) {
    let mut room = Room::new();
    let attempt = Attempt::make(&room.desk.root().join("tries")).unwrap();
    let (project, base) = (&room.desk.project, &room.desk.base);
    project.copy(base, &attempt.copy()).unwrap();
    room.room.copy = attempt.copy();
    room.room.scratch = attempt.scratch();
    room.room.output = attempt.output();
    room.room.network = Network::Port(port);
    room.room.env.push(("PORT".into(), port.to_string()));
    (room, attempt)
}

fn leashed(room: &Room, attempt: &Attempt, code: &str, more: &[&str]) -> Launch {
    let leash = GuardCommand {
        program: own(env!("CARGO_BIN_EXE_orchard-leash")),
        args: Vec::new(),
    };
    let args: Vec<String> = ["-I", "-c", code]
        .iter()
        .chain(more)
        .map(|word| (*word).into())
        .collect();
    let python = Path::new("/usr/bin/python3");
    room.room.leashed(attempt, &leash, python, &args).unwrap()
}

fn until(printed: &dyn Fn() -> String, done: impl Fn() -> bool) {
    let end = Instant::now() + 15 * SECOND;
    while !done() {
        assert!(Instant::now() < end, "Waited too long. {}", printed());
        sleep(Duration::from_millis(20));
    }
}

/// What somebody on this computer gets there.
fn get(address: &str, port: u16) -> std::io::Result<String> {
    let mut there = TcpStream::connect((address, port))?;
    there.set_read_timeout(Some(5 * SECOND))?;
    there.write_all(b"GET / HTTP/1.0\r\n\r\n")?;
    let mut said = String::new();
    there.read_to_string(&mut said)?;
    Ok(said)
}

fn is_free(port: u16) -> bool {
    ["127.0.0.1", "::1"].map(|address| TcpListener::bind((address, port)).is_ok()) == [true; 2]
}

fn is_running(command: &str) -> bool {
    let all = Command::new("/bin/ps").args(["-A", "-o", "args="]).output();
    let all = String::from_utf8_lossy(&all.unwrap().stdout).into_owned();
    all.lines().any(|line| line.trim() == command)
}

/// What the owner's browser would find, wherever the server listens in its room.
#[test]
fn a_server_in_the_room_is_reached_from_this_computer_until_it_stops() {
    for address in ["127.0.0.1", "::1", "0.0.0.0", "::"] {
        let mut one = Try::start(SERVE, &[address]);
        one.until_answered();
        for from in ["127.0.0.1", "::1"] {
            assert_eq!(get(from, one.port).unwrap(), "from the room", "{address}");
        }
        one.served.stop();
        let gone = TcpStream::connect(("127.0.0.1", one.port)).unwrap_err();
        assert_eq!(gone.kind(), ErrorKind::ConnectionRefused);
        assert!(is_free(one.port));
    }
}

/// More than one part each way, and either side may be done first.
#[test]
fn everything_goes_through_in_both_directions() {
    let echo = "import os, socket\n\
        s = socket.create_server(('127.0.0.1', int(os.environ['PORT'])))\n\
        while True:\n\
        \x20   c, _ = s.accept(); all = b''\n\
        \x20   while part := c.recv(65536): all += part\n\
        \x20   c.sendall(all[::-1]); c.close()";
    let one = Try::start(echo, &[]);
    one.until_answered();
    let sent: Vec<u8> = (0..3_000_000_u32).map(|i| (i % 251) as u8).collect();
    let mut there = TcpStream::connect(("127.0.0.1", one.port)).unwrap();
    there.write_all(&sent).unwrap();
    there.shutdown(Shutdown::Write).unwrap();
    let mut got = Vec::new();
    there.read_to_end(&mut got).unwrap();
    got.reverse();
    assert!(got == sent, "{} bytes came back", got.len());
}

/// As with a stranger at the other address, whom a browser would meet instead.
#[test]
fn the_first_port_that_is_free_at_both_addresses_is_taken_and_kept() {
    let first = *ports().start();
    let _one = TcpListener::bind(("127.0.0.1", first)).unwrap();
    let _other = TcpListener::bind(("::1", first + 1)).unwrap();
    assert!(WayIn::open(first..=first + 1).unwrap().is_none());
    let way_in = WayIn::open(first..=first + 2).unwrap().unwrap();
    assert_eq!(way_in.port(), first + 2);
    for address in ["127.0.0.1", "0.0.0.0", "::1", "::"] {
        let stranger = TcpListener::bind((address, first + 2));
        let why = stranger.unwrap_err().kind();
        assert_eq!(why, ErrorKind::AddrInUse, "{address}");
    }
    drop(way_in);
    assert!(is_free(first + 2));
}

/// The owner's own server answers on that number, and would be taken for the result.
#[test]
fn a_server_on_another_port_leads_to_nobody() {
    let own = TcpListener::bind("127.0.0.1:0").unwrap();
    own.set_nonblocking(true).unwrap();
    let other = own.local_addr().unwrap().port().to_string();
    let code = SERVE.replace("os.environ['PORT']", "sys.argv[2]");
    let one = Try::start(&code, &["127.0.0.1", &other]);
    one.until_printed("Ready.");
    assert!(!one.served.is_answered().unwrap());
    // Closed, with or without a word from the system.
    assert_eq!(get("127.0.0.1", one.port).unwrap_or_default(), "");
    let asked = own.accept().unwrap_err();
    assert_eq!(asked.kind(), ErrorKind::WouldBlock);
}

/// The first process of the room has the only way to the Host. Reading its variables or the list of
/// its files needs the same right as taking one of them, on every system. Taking one is tried too.
#[test]
fn the_program_gets_nothing_of_the_way_in() {
    let look = "import ctypes, os, socket\n\
        libc = ctypes.CDLL(None, use_errno=True)\n\
        s = socket.create_server(('127.0.0.1', int(os.environ['PORT'])))\n\
        s.accept()\n\
        print('files', sorted(os.listdir('/proc/self/fd')))\n\
        print('input', os.readlink('/proc/self/fd/0'))\n\
        print('told', [name for name in os.environ if 'ORCHARD' in name])\n\
        def tried(name, attempt):\n\
        \x20   try: print(name, 'WORKED', attempt())\n\
        \x20   except OSError as error: print(name, 'refused', error.errno)\n\
        tried('variables', lambda: open('/proc/1/environ').read())\n\
        tried('list', lambda: os.listdir('/proc/1/fd'))\n\
        tried('input of it', lambda: open('/proc/1/fd/0'))\n\
        first = os.pidfd_open(1)\n\
        def take(one):\n\
        \x20   if libc.syscall(438, first, one, 0) == -1: raise OSError(ctypes.get_errno(), '')\n\
        for one in range(64): tried('take', lambda: take(one))\n\
        print('end', flush=True)\n\
        s.accept()";
    let one = Try::start(look, &[]);
    one.until_answered();
    let _browser = TcpStream::connect(("127.0.0.1", one.port)).unwrap();
    one.until_printed("end\n");
    let said = one.served.printed();
    // The last one is the folder itself, and 3 is its own server.
    assert!(said.contains("files ['0', '1', '2', '3', '4']"), "{said}");
    assert!(said.contains("input /dev/null"), "{said}");
    assert!(said.contains("told []"), "{said}");
    assert!(!said.contains("WORKED"), "{said}");
    assert_eq!(said.matches("take refused 1\n").count(), 64, "{said}");
}

/// Whatever a check may reach, it is started exactly as before, and nobody outside gets to it.
#[test]
fn a_room_without_a_way_in_has_none() {
    let port = *ports().start();
    let (mut room, attempt) = room(port);
    let held = leashed(&room, &attempt, SERVE, &["127.0.0.1"]);
    for network in [Network::Closed, Network::Loopback] {
        room.room.network = network;
        let other = leashed(&room, &attempt, SERVE, &["127.0.0.1"]);
        assert_eq!(
            (&other.args, &other.env, &other.stdin),
            (&held.args, &held.env, &held.stdin)
        );
    }
    assert!(!format!("{:?}{:?}", held.args, held.env).contains("WAY_IN"));
    let served = Served::start(&held).unwrap();
    until(&|| served.printed(), || served.printed().contains("Ready."));
    assert!(!served.is_answered().unwrap());
    assert!(get("127.0.0.1", port).is_err() && is_free(port));
}

/// Longer than anybody gets for their last words, and the look before that.
const PAUSE: Duration = Duration::from_secs(15);

/// As a page that is loaded while the owner's computer has other things to do. The sizes are just
/// below what fits on the way. Then the server is done and gone, and Orchard still holds the rest.
#[test]
fn a_server_that_closes_loses_nothing_to_a_browser_that_pauses() {
    let closes = "import array, fcntl, os, socket, threading, time\n\
        s = socket.create_server(('127.0.0.1', int(os.environ['PORT'])))\n\
        def arrived(c):\n\
        \x20   left = array.array('i', [1]); end = time.monotonic() + 1\n\
        \x20   while left[0] and time.monotonic() < end: fcntl.ioctl(c, 0x5411, left); time.sleep(.0002)\n\
        \x20   return left[0] == 0\n\
        def give(c):\n\
        \x20   most = int(c.makefile().readline()); sent = 0\n\
        \x20   while sent < most:\n\
        \x20       c.sendall(b'7' * 8192); sent += 8192\n\
        \x20       if arrived(c): continue\n\
        \x20       if most < 1 << 30: c.sendall(b'7' * (most - sent))\n\
        \x20       else: print(f'{sent} is too much.', flush=True)\n\
        \x20       break\n\
        \x20   c.close()\n\
        while True: threading.Thread(target=give, args=(s.accept()[0],)).start()";
    let one = Try::start(closes, &[]);
    one.until_answered();
    let ask = |size: usize| {
        let mut browser = TcpStream::connect(("127.0.0.1", one.port)).unwrap();
        browser.write_all(format!("{size}\n").as_bytes()).unwrap();
        browser
    };
    let _first = ask(1 << 30);
    one.until_printed("is too much.");
    let printed = one.served.printed();
    let most: usize = printed.split(' ').next().unwrap().parse().unwrap();
    let sizes = (1..=40).map(|step| most.saturating_sub(step * 8192));
    let all: Vec<_> = sizes.map(|size| (size, ask(size))).collect();
    sleep(PAUSE);
    for (size, mut browser) in all {
        let mut got = Vec::new();
        browser.set_read_timeout(Some(10 * SECOND)).unwrap();
        browser.read_to_end(&mut got).unwrap();
        assert_eq!(got.len(), size, "of {most}");
    }
}

/// The second browser stands in another list of the kernel than its server, and one in a container
/// in none. Nobody can tell whether it is still there, so it is.
#[test]
fn a_program_that_pauses_loses_no_upload_of_a_browser_that_waits() {
    let pauses = "import os, socket, sys, threading, time\n\
        s = socket.create_server(('127.0.0.1', int(os.environ['PORT'])))\n\
        def take(c):\n\
        \x20   left = 40_000_000; time.sleep(int(sys.argv[1]))\n\
        \x20   while left: left -= len(c.recv(min(left, 1 << 20))) or left\n\
        \x20   c.sendall(b'all'); c.close()\n\
        while True: threading.Thread(target=take, args=(s.accept()[0],)).start()";
    let one = Try::start(pauses, &[&PAUSE.as_secs().to_string()]);
    one.until_answered();
    scope(|scope| {
        for address in ["127.0.0.1", "::ffff:127.0.0.1"] {
            let port = one.port;
            scope.spawn(move || {
                let mut browser = TcpStream::connect((address, port)).unwrap();
                let began = Instant::now();
                browser.write_all(&vec![7; 40_000_000]).unwrap();
                assert!(began.elapsed() > PAUSE / 2, "nothing had to wait");
                let mut said = [0; 3];
                browser.set_read_timeout(Some(10 * SECOND)).unwrap();
                browser.read_exact(&mut said).unwrap();
                assert_eq!(&said, b"all", "{address}");
            });
        }
    });
}

fn kill(what: &str) {
    let killed = Command::new("/bin/kill")
        .args(["-KILL", "--", what])
        .status();
    assert!(killed.unwrap().success());
}

/// Serves, and has another process beside it.
fn with_company(seconds: u32) -> (String, String) {
    let nap = format!("/bin/sleep {seconds}.{}", std::process::id());
    let company = format!("import subprocess; subprocess.Popen({nap:?}.split())\n{SERVE}");
    (company, nap)
}

#[test]
fn a_room_that_is_killed_leaves_no_process_and_no_port() {
    let (code, nap) = with_company(8301);
    let mut one = Try::start(&code, &["127.0.0.1"]);
    one.until_answered();
    let mut browser = TcpStream::connect(("127.0.0.1", one.port)).unwrap();
    assert!(is_running(&nap));
    kill(&format!("-{}", one.leash()));
    until(&String::new, || !is_running(&nap));
    let began = Instant::now();
    while one.served.ended().unwrap().is_none() {
        assert!(began.elapsed() < 5 * SECOND);
        sleep(Duration::from_millis(20));
    }
    // A link may still lead there.
    assert!(!is_free(one.port));
    // Its connection has ended too. That nothing comes would not say so.
    browser.set_read_timeout(Some(5 * SECOND)).unwrap();
    match browser.read(&mut [0; 9]) {
        Ok(count) => assert_eq!(count, 0),
        Err(why) => assert_eq!(why.kind(), ErrorKind::ConnectionReset),
    }
    one.served.stop();
    assert!(is_free(one.port));
}

const NAMES_ITS_PORT: &str = "ORCHARD_TEST_HOST";

/// Not a test of its own: it plays the Host that is killed below.
#[test]
fn the_host_to_kill() {
    let Some(file) = std::env::var_os(NAMES_ITS_PORT) else {
        return;
    };
    let (code, nap) = with_company(8302);
    let one = Try::start(&code, &["127.0.0.1"]);
    one.until_answered();
    fs::write(&file, format!("{}\n{nap}", one.port)).unwrap();
    sleep(60 * SECOND);
}

#[test]
fn a_host_that_is_killed_leaves_no_process_and_no_port() {
    let folder = tempfile::tempdir().unwrap();
    let file = folder.path().join("port");
    let mut host = Command::new(std::env::current_exe().unwrap())
        .args(["--exact", "the_host_to_kill"])
        .env(NAMES_ITS_PORT, &file)
        .env("TMPDIR", folder.path())
        .stdout(Stdio::null())
        .spawn()
        .unwrap();
    let told = || fs::read_to_string(&file).unwrap_or_default();
    until(&told, || told().contains('\n'));
    let told = told();
    let (port, nap) = told.split_once('\n').unwrap();
    let port = port.parse().unwrap();
    assert!(!is_free(port) && is_running(nap));
    let _browser = TcpStream::connect(("127.0.0.1", port)).unwrap();
    host.kill().unwrap();
    host.wait().unwrap();
    assert!(is_free(port));
    until(&String::new, || !is_running(nap));
}

/// While `busy` goes on, the way into another room answers as ever, and stopping takes no longer.
fn holds_up_nobody(mut bad: Try, busy: impl Fn(u16) + Sync) {
    let good = Try::start(SERVE, &["127.0.0.1"]);
    good.until_answered();
    let (goes_on, port) = (AtomicBool::new(true), bad.port);
    scope(|scope| {
        for _ in 0..8 {
            scope.spawn(|| {
                while goes_on.load(Ordering::SeqCst) {
                    busy(port);
                }
            });
        }
        let began = Instant::now();
        let mut slowest = Duration::ZERO;
        while began.elapsed() < 2 * SECOND {
            let asked = Instant::now();
            assert_eq!(get("127.0.0.1", good.port).unwrap(), "from the room");
            slowest = slowest.max(asked.elapsed());
        }
        // Also the look at the bad one comes back in time, whatever it says.
        let asked = Instant::now();
        let _ = bad.served.is_answered();
        let look = asked.elapsed();
        goes_on.store(false, Ordering::SeqCst);
        assert!(slowest < SECOND, "{slowest:?}");
        assert!(look < 5 * SECOND, "{look:?}");
    });
    let asked = Instant::now();
    bad.served.stop();
    assert!(asked.elapsed() < 5 * SECOND, "{:?}", asked.elapsed());
    assert!(is_free(bad.port));
}

#[test]
fn a_program_that_opens_and_closes_all_the_time_holds_up_nobody() {
    let hasty = "import os, socket, threading\n\
        at = ('127.0.0.1', int(os.environ['PORT']))\n\
        s = socket.create_server(at)\n\
        def knock():\n\
        \x20   while True:\n\
        \x20       try: socket.create_connection(at, 1).close()\n\
        \x20       except OSError: pass\n\
        for _ in range(4): threading.Thread(target=knock).start()\n\
        while True: s.accept()[0].close()";
    let bad = Try::start(hasty, &[]);
    bad.until_answered();
    holds_up_nobody(bad, |port| {
        let _ = get("127.0.0.1", port);
    });
}

#[test]
fn a_program_that_never_answers_holds_up_nobody() {
    // The system takes a few for it and lets the next ones wait.
    let silent = "import os, socket, time\n\
        s = socket.socket(); s.bind(('127.0.0.1', int(os.environ['PORT']))); s.listen(0)\n\
        time.sleep(600)";
    let bad = Try::start(silent, &[]);
    bad.until_answered();
    holds_up_nobody(bad, |port| {
        let all: Vec<_> = (0..50)
            .map(|_| TcpStream::connect(("127.0.0.1", port)))
            .collect();
        sleep(Duration::from_millis(100));
        drop(all);
    });
}

/// As a page that is loaded again and again, also in the middle of an upload that the program does
/// not read.
#[test]
fn a_program_that_closes_nothing_does_not_keep_the_places() {
    let keeps = "import os, socket\n\
        s = socket.create_server(('127.0.0.1', int(os.environ['PORT'])), backlog=500)\n\
        kept = []\n\
        while True:\n\
        \x20   c, _ = s.accept(); kept.append(c); c.sendall(b'here')";
    let one = Try::start(keeps, &[]);
    one.until_answered();
    let open = || {
        let mut there = TcpStream::connect(("127.0.0.1", one.port)).unwrap();
        there.set_read_timeout(Some(5 * SECOND)).unwrap();
        let mut said = [0; 4];
        (there.read_exact(&mut said).is_ok() && said == *b"here").then_some(there)
    };
    // More than the most that one room may have.
    let all: Vec<_> = (0..120).filter_map(|_| open()).collect();
    let most = all.len();
    assert!((1..=100).contains(&most), "{most}");
    assert!(open().is_none());
    // Until nothing goes any more, all the way to the program. More of them would need much memory.
    scope(|scope| {
        for mut there in all.iter().take(5) {
            scope.spawn(move || {
                there.set_write_timeout(Some(SECOND)).unwrap();
                while there.write(&[7; 64 * 1024]).is_ok() {}
            });
        }
    });
    assert!(open().is_none());
    drop(all);
    // Every single place comes back.
    let mut again = Vec::new();
    let end = Instant::now() + 30 * SECOND;
    while again.len() < most {
        assert!(Instant::now() < end, "{} of {most}", again.len());
        match open() {
            Some(there) => again.push(there),
            None => sleep(Duration::from_millis(50)),
        }
    }
}
