//! What a room can reach: tried from inside, with servers of this test as all that is outside.

use std::{
    io::{Read, Write},
    net::{TcpStream, UdpSocket},
    os::unix::net::UnixStream,
    sync::atomic::{AtomicUsize, Ordering},
};

use super::*;

/// What every program here starts with. `ask` is what a program does that knows proxies.
const TOOLS: &str = r#"
import json, os, socket, subprocess, sys, time
PROXY = ("127.0.0.1", int(os.environ["HTTPS_PROXY"].rsplit(":", 1)[1]))
def open_to(line, first=b""):
    one = socket.create_connection(PROXY, 10)
    one.settimeout(15)
    one.sendall(line.encode() + b"\r\n\r\n" + first)
    head = b""
    while not head.endswith(b"\r\n\r\n"):
        try: more = one.recv(1)
        except ConnectionResetError: more = b""
        if not more: break
        head += more
    return one, head.split(b"\r\n")[0].decode()[9:12]
def ask(server): return open_to("CONNECT " + server + " HTTP/1.1")[1]
def says(server):
    one, code = open_to("CONNECT " + server + " HTTP/1.1", b"hello")
    one.shutdown(socket.SHUT_WR)
    return code + " " + b"".join(iter(lambda: one.recv(99), b"")).decode()
def direct(to):
    try:
        with socket.create_connection(to, 3) as one:
            one.sendall(b"hello"); one.shutdown(socket.SHUT_WR)
            return b"".join(iter(lambda: one.recv(99), b"")).decode()
    except OSError: return "closed"
"#;

/// Says its name and what it got. It counts who came.
struct Server {
    port: u16,
    came: Arc<AtomicUsize>,
}

impl Server {
    fn new(name: &'static str) -> Self {
        Self::at(TcpListener::bind("127.0.0.1:0").unwrap(), name)
    }

    fn at(listener: TcpListener, name: &'static str) -> Self {
        let port = listener.local_addr().unwrap().port();
        let came = Arc::new(AtomicUsize::new(0));
        let counts = Arc::clone(&came);
        thread::spawn(move || {
            for one in listener.incoming().flatten() {
                counts.fetch_add(1, Ordering::SeqCst);
                thread::spawn(move || greet(one, name));
            }
        });
        Self { port, came }
    }

    fn came(&self) -> usize {
        self.came.load(Ordering::SeqCst)
    }
}

fn greet(mut one: TcpStream, name: &str) {
    let mut got = [0; 5];
    if one.read_exact(&mut got).is_ok() {
        let got = String::from_utf8_lossy(&got).into_owned();
        let _ = one.write_all(format!("{name} got {got}").as_bytes());
    }
}

fn play(stage: &Stage, program: &str) -> (Run, Receiver<Event>) {
    stage.play(&format!("{TOOLS}\n{program}"))
}

/// The first line of the program, and all of Orchard's.
fn told(events: &Receiver<Event>) -> (Value, Vec<String>) {
    let (mut lines, end) = ended(events);
    assert_eq!(end.ending, Ending::Finished, "{lines:?}");
    assert!(end.stopped.confirmed);
    let own = lines.iter().position(|line| line.starts_with(['{', '[']));
    let own = own.unwrap_or_else(|| panic!("{lines:?}"));
    (serde_json::from_str(&lines.remove(own)).unwrap(), lines)
}

#[test]
fn a_room_reaches_the_confirmed_servers_and_nothing_else() {
    let (named, spelled, other) = (
        Server::new("named"),
        Server::new("spelled"),
        Server::new("other"),
    );
    let mut stage = Stage::new();
    let own = |name: &str, port| format!("{name}:{port}");
    stage.servers = [
        (own("localhost", named.port), Reach::ThisComputer),
        (own("127.1", spelled.port), Reach::ThisComputer),
        // Names that lead elsewhere by now.
        (own("127.0.0.2", other.port), Reach::Outside),
        (own("127.3", other.port), Reach::OwnNetwork),
    ]
    .into();
    let program = format!(
        r#"
named, spelled, other = {}, {}, {}
second = "import socket\nfor port in ({{}}, {{}}):\n try: socket.create_connection(('127.0.0.1', port), 2); print('open')\n except OSError: print('closed')"
second = subprocess.run("bwrap --unshare-all --ro-bind / / --proc /proc --dev /dev /usr/bin/python3 -I -c".split()
    + [second.format(PROXY[1], named)], capture_output=True, text=True)
udp = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
def sends(to):
    try: return udp.sendto(b"x", to)
    except OSError: return "closed"
def finds(name):
    try: return bool(socket.getaddrinfo(name, 443))
    except OSError: return False
print(json.dumps({{
    "named": [says(f"localhost:{{named}}"), direct(("127.0.0.1", named)), direct(("localhost", named))],
    "spelled": says(f"127.1:{{spelled}}"),
    "elsewhere by now": [ask(f"127.0.0.2:{{other}}"), ask(f"127.3:{{other}}")],
    "not confirmed": [ask(one) for one in (f"127.0.0.1:{{named}}", f"127.1:{{named}}", f"localhost:{{other}}",
        f"LOCALHOST:{{named}}", f"localhost.:{{named}}", f"localhost:0{{named}}", f"[::1]:{{named}}",
        "169.254.169.254:80", "secret-text.evil.example:443", "localhost")],
    "something else": [open_to(f"GET http://localhost:{{named}}/ HTTP/1.1")[1], open_to(f"POST localhost:{{named}} HTTP/1.1")[1],
        open_to(f"CONNECT localhost:{{named}} x HTTP/1.1")[1], open_to("CONNECT  HTTP/1.1")[1], open_to("x" * 9000)[1]],
    "past it": [direct(("127.0.0.1", other)), direct(("1.1.1.1", 443)), sends(("1.1.1.1", 53)), finds("example.com")],
    "a second room": second.stdout.split(),
    "the socket": os.listdir("/run/orchard"),
}}), flush=True)
"#,
        named.port, spelled.port, other.port
    );
    let (_run, events) = play(&stage, &program);
    let (said, lines) = told(&events);
    assert_eq!(
        said["named"],
        json!(["200 named got hello", "named got hello", "named got hello"])
    );
    assert_eq!(said["spelled"], "200 spelled got hello");
    assert_eq!(said["elsewhere by now"], json!(["403", "403"]));
    assert_eq!(said["not confirmed"], json!(vec!["403"; 10]), "{said}");
    assert_eq!(
        said["something else"],
        json!(["405", "405", "405", "405", ""])
    );
    assert_eq!(
        said["past it"],
        json!(["closed", "closed", "closed", false])
    );
    assert_eq!(said["a second room"], json!(["closed", "closed"]));
    assert_eq!(said["the socket"], json!([]));
    assert_eq!((named.came(), spelled.came(), other.came()), (3, 1, 0));

    let has = |parts: &[&str]| {
        let found = |line: &&String| parts.iter().all(|part| line.contains(part));
        lines.iter().filter(found).count()
    };
    let to_named = format!("Connected to localhost:{} for", named.port);
    assert_eq!(
        has(&[&to_named, "5 bytes sent, 15 received"]),
        3,
        "{lines:?}"
    );
    assert_eq!(has(&["did not confirm: secret-text.evil.example:443"]), 1);
    assert_eq!(
        has(&["a server on the internet. It leads elsewhere now"]),
        1
    );
    assert_eq!(has(&["in your own network. It leads elsewhere now"]), 1);
    assert_eq!(has(&["without encryption"]), 1);
}

/// The address that this computer has in its own network, if it is in one.
fn own_address() -> Option<String> {
    let asks = UdpSocket::bind("0.0.0.0:0").ok()?;
    // This sends nothing.
    asks.connect("192.0.2.1:9").ok()?;
    Some(asks.local_addr().ok()?.ip().to_string())
}

#[test]
fn the_host_is_never_a_server_of_a_room() {
    let host = Server::at(TcpListener::bind("0.0.0.0:0").unwrap(), "the Host");
    let tools = |port| Tools {
        port,
        take: Arc::new(|one| drop(thread::spawn(move || greet(one, "only tools")))),
    };
    let own = own_address().unwrap_or_else(|| "127.0.0.3".into());
    for name in ["localhost", "127.0.0.1", "127.1", &own] {
        let mut stage = Stage::new();
        stage.tools = tools(host.port);
        let server = format!("{name}:{}", host.port);
        fs::write(stage.path("tool/program.py"), "").unwrap();
        stage.servers = [(server.clone(), Reach::ThisComputer)].into();
        let why = stage.start(&stage.plan()).err().unwrap().to_string();
        assert!(why.contains("is Orchard itself"), "{why}");
        // Confirmed as something else, it leads nowhere.
        stage.servers = [(server.clone(), Reach::OwnNetwork)].into();
        let program = format!(
            "port = {}\nprint(json.dumps([ask('{server}'), ask(f'127.0.0.1:{{port}}'), \
             ask(f'orchard.localhost:{{port}}'), direct(('127.0.0.1', port))]), flush=True)",
            host.port
        );
        let (_run, events) = play(&stage, &program);
        // The room has its own at this number, and that is all it finds there. A server that was
        // confirmed with a plain name for this computer has no claim to it.
        assert_eq!(
            told(&events).0,
            json!(["403", "403", "403", "only tools got hello"]),
            "{name}"
        );
    }
    assert_eq!(host.came(), 0);
}

#[test]
fn a_server_below_1024_is_refused_before_anything_starts() {
    let mut stage = Stage::new();
    fs::write(stage.path("tool/program.py"), "").unwrap();
    stage.servers = [("localhost:80".into(), Reach::ThisComputer)].into();
    let why = stage.start(&stage.plan()).err().unwrap().to_string();
    assert!(why.contains("a number below 1024"), "{why}");
    assert!(!stage.path("private/runs/p1-1/room.json").exists());
}

/// One that reads nothing, and more connections than a room can have, hold up only themselves.
#[test]
fn a_room_that_floods_the_way_out_holds_up_only_itself() {
    let (server, quiet) = (Server::new("a server"), Server::new("quiet"));
    let slow = TcpListener::bind("127.0.0.1:0").unwrap();
    let slow_port = slow.local_addr().unwrap().port();
    // It takes the connection and never reads.
    thread::spawn(move || slow.incoming().collect::<Vec<_>>());
    let mut flood = Stage::new();
    flood.tools.take = Arc::new(|one| drop(thread::spawn(move || greet(one, "tools"))));
    flood.servers = [
        (format!("127.1:{}", server.port), Reach::ThisComputer),
        (format!("127.1:{slow_port}"), Reach::ThisComputer),
    ]
    .into();
    let home = flood.path("private/notes/home");
    let program = format!(
        r#"
server, slow, home = "127.1:{}", "127.1:{slow_port}", os.environ["HOME"]
stuck, code = open_to("CONNECT " + slow + " HTTP/1.1")
stuck.settimeout(1)
sent = 0
try:
    while True: sent += stuck.send(b"x" * 65536)
except OSError: pass
beside = says(server)
# Some never finish their question, the others never say anything after it.
held = []
for n in range(150):
    try:
        one = socket.create_connection(PROXY, 5); held.append(one)
        one.sendall(f"CONNECT {{server}} HTTP/1.1\r\n".encode() + (b"\r\n" if n % 2 else b""))
    except OSError: pass
def is_closed(one):
    one.setblocking(False)
    try: return one.recv(1, socket.MSG_PEEK) == b""
    except BlockingIOError: return False
    except OSError: return True
end = time.time() + 5
while (closed := sum(map(is_closed, held))) < 51 and time.time() < end: time.sleep(0.05)
open(home + "/full", "w").close()
while not os.path.exists(home + "/go"): time.sleep(0.01)
tools = direct(("127.0.0.1", 4567))
for one in held + [stuck]: one.close()
end = time.time() + 10
while (again := says(server)[:3]) != "200" and time.time() < end: time.sleep(0.05)
print(json.dumps({{"stuck": code, "sent": sent > 100000, "beside": beside, "closed": closed, "tools": tools, "again": again}}), flush=True)
"#,
        server.port
    );
    let (_run, events) = play(&flood, &program);
    until("it is full", || home.join("full").exists());
    // Another room, meanwhile.
    let mut calm = Stage::new();
    calm.servers = [(format!("127.1:{}", quiet.port), Reach::ThisComputer)].into();
    let program = format!(
        "print(json.dumps([says('127.1:{}')]), flush=True)",
        quiet.port
    );
    let began = Instant::now();
    let (_other, others) = play(&calm, &program);
    assert_eq!(told(&others).0, json!(["200 quiet got hello"]));
    assert!(began.elapsed() < 5 * SECOND, "{:?}", began.elapsed());
    fs::write(home.join("go"), "").unwrap();
    let (said, lines) = told(&events);
    let closed = said["closed"].as_u64().unwrap();
    // The stuck one has a place too.
    assert!((51..=52).contains(&closed), "{said}");
    assert_eq!(said["stuck"], "200");
    assert_eq!(said["sent"], true);
    assert_eq!(said["beside"], "200 a server got hello");
    assert_eq!(said["tools"], "tools got hello");
    assert_eq!(said["again"], "200");
    let full = lines.iter().filter(|line| line.contains("more than 100"));
    assert_eq!(full.count(), 1, "{lines:?}");
}

/// Also if a little more of it comes again and again.
#[test]
fn a_question_that_never_ends_is_cut_off() {
    let program = r#"
silent, slow = [socket.create_connection(PROXY, 5) for _ in range(2)]
began = time.time()
slow.sendall(b"CONNECT ")
def ended(one):
    one.settimeout(0.5)
    try: return one.recv(1) == b""
    except TimeoutError: return False
    except OSError: return True
while time.time() - began < 9:
    slow.sendall(b"a")
    if ended(slow): break
early = time.time() - began
while time.time() - began < 14 and not (ended(silent) and ended(slow)): pass
print(json.dumps([early >= 9, ended(silent), ended(slow)]), flush=True)
"#;
    let stage = Stage::new();
    let (_run, events) = play(&stage, program);
    assert_eq!(told(&events).0, json!([true, true, true]));
}

#[test]
fn an_agent_cannot_fill_the_log_with_names_or_connections() {
    let server = Server::new("a server");
    let mut stage = Stage::new();
    let name = format!("127.1:{}", server.port);
    stage.servers = [(name.clone(), Reach::ThisComputer)].into();
    let program = format!(
        "for n in range(60): ask(f'{{n}}.\\x1b[31mhttps://evil.example')\n\
         for n in range(230): says('{name}')\n\
         print('[]', flush=True)"
    );
    let (_run, events) = play(&stage, &program);
    let (_, lines) = told(&events);
    let count = |part: &str| lines.iter().filter(|line| line.contains(part)).count();
    assert_eq!(count("did not confirm: "), 20);
    assert_eq!(count("0.?[31mhttps:??evil.example"), 2, "0 and 10");
    assert_eq!(count("Orchard names no more"), 1);
    assert_eq!(count("Connected to"), 200);
    let sum = format!("In all 230 connections to {name}, 1150 bytes sent, 4140 received");
    assert_eq!(count(&sum), 1, "{:?}", lines.last());
}

const HOLDS: &str = "one, code = open_to('CONNECT ' + SERVER + ' HTTP/1.1')\n\
     again = socket.create_connection(('127.0.0.1', DIRECT))\n\
     open(os.environ['HOME'] + '/lives', 'w').close()\ntime.sleep(60)";

/// However it ends, with the open connections and with what would open new ones.
#[test]
fn the_way_out_ends_with_the_room() {
    if !is_alone("way_out::the_way_out_ends_with_the_room") {
        return;
    }
    let count = |what: &str| fs::read_dir(format!("/proc/self/{what}")).unwrap().count();
    // They hold a file open for as long as this process lives.
    let _ = (guard(), helper());
    for how in ["killed", "stopped", "dropped"] {
        let server = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = server.local_addr().unwrap().port();
        let before = (count("task"), count("fd"));
        let mut stage = Stage::new();
        stage.servers = [
            (format!("127.1:{port}"), Reach::ThisComputer),
            (format!("localhost:{port}"), Reach::ThisComputer),
        ]
        .into();
        let program = HOLDS
            .replace("SERVER", &format!("'127.1:{port}'"))
            .replace("DIRECT", &port.to_string());
        let (run, events) = play(&stage, &program);
        let mut held: Vec<_> = (0..2).map(|_| server.accept().unwrap().0).collect();
        until("it lives", || {
            stage.path("private/notes/home/lives").exists()
        });
        match how {
            "killed" => {
                let guard = run.recorded().group.to_string();
                let killed = Command::new("/bin/kill").args(["-9", &guard]).status();
                assert!(killed.unwrap().success());
            }
            "stopped" => assert!(run.stop(Duration::from_millis(100)).confirmed),
            _ => drop(run),
        }
        for one in &mut held {
            one.set_read_timeout(Some(10 * SECOND)).unwrap();
            // Its end, or that it was cut off.
            assert!(!matches!(one.read(&mut [0]), Ok(1..)), "{how}");
        }
        let (lines, _) = ended(&events);
        let listed = lines.iter().filter(|line| line.starts_with("Connected to"));
        assert_eq!(listed.count(), 2, "{how}: {lines:?}");
        drop((held, events));
        // Not a thread and not an open file of it stays with the Host.
        until("the Host is as before", || {
            (count("task"), count("fd")) == before
        });
    }
}

/// Whoever is first at the socket gets nothing from the room, and then the room does not start.
#[test]
fn a_room_starts_nothing_if_its_ports_went_elsewhere() {
    let starts = "open(os.environ['HOME'] + '/lives', 'w').close()";
    // Something else connects.
    let stage = Stage::new();
    let socket = stage.path("private/runs/p1-1/door/out");
    let (_run, events) = thread::scope(|scope| {
        let first = scope.spawn(|| {
            let folder = socket.parent().unwrap();
            until("the folder is there", || folder.is_dir());
            let folder = fs::File::open(folder).unwrap();
            // The path itself can be too long for a socket.
            let short = format!("/proc/self/fd/{}/out", folder.as_raw_fd());
            let end = Instant::now() + 10 * SECOND;
            loop {
                match UnixStream::connect(&short) {
                    Ok(one) => return one,
                    Err(why) => assert!(Instant::now() < end, "{why}"),
                }
            }
        });
        let started = play(&stage, starts);
        drop(first.join().unwrap());
        started
    });
    let (lines, end) = ended(&events);
    let part = "did not hand over its ports: it is not in a network of its own";
    assert!(lines.iter().any(|line| line.contains(part)), "{lines:?}");
    let Ending::Failed { detail, .. } = end.ending else {
        panic!("{end:?}");
    };
    assert!(detail.contains("nobody took over its ports"), "{detail}");
    assert!(!stage.path("private/notes/home/lives").exists());
    assert!(stage.nothing_is_left());

    // Something else is there already.
    let stage = Stage::new();
    fs::write(stage.path("tool/program.py"), starts).unwrap();
    let folder = stage.run().path().join("door");
    fs::create_dir(&folder).unwrap();
    fs::write(folder.join("out"), "").unwrap();
    assert!(stage.start(&stage.plan()).is_err());
    assert!(!stage.path("private/notes/home/lives").exists());
    assert!(stage.nothing_is_left());

    // Something else answers, or nothing does.
    let dir = tempfile::tempdir().unwrap();
    for answer in ["", "x"] {
        let door = dir.path().join(format!("out{answer}"));
        let host = UnixListener::bind(&door).unwrap();
        let (end, held) = std::io::pipe().unwrap();
        let end = rustix::io::fcntl_dupfd_cloexec(&end, 10).unwrap();
        rustix::io::fcntl_setfd(&end, rustix::io::FdFlags::empty()).unwrap();
        let inside = json!({"made_of": [], "door": door, "ports": []}).to_string();
        let room = Command::new(helper().program)
            .args([&inside, "/bin/echo", "it started"])
            .env("ORCHARD_LEASH_END", end.as_raw_fd().to_string())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .unwrap();
        let (mut to, _) = host.accept().unwrap();
        to.read_exact(&mut [0]).unwrap();
        to.write_all(answer.as_bytes()).unwrap();
        drop(to);
        let output = room.wait_with_output().unwrap();
        let said = String::from_utf8_lossy(&output.stderr);
        assert!(said.contains("nobody took over its ports"), "{said}");
        assert!(output.stdout.is_empty() && output.status.code() == Some(127));
        drop(held);
    }
}
