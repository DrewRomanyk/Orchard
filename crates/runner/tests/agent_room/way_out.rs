// Guards room: a room reaches the servers that were confirmed and nothing else
//! What a room can reach: tried from inside, with servers of this test as all that is outside.

use std::{
    io::{self, Read, Write},
    net::{TcpStream, ToSocketAddrs, UdpSocket},
    os::unix::net::UnixStream,
    sync::{
        atomic::{AtomicUsize, Ordering},
        mpsc::{TryRecvError, channel},
    },
};

use super::*;
use crate::common::alone::{is_alone_in_a_network, may_open};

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
    // This one listens at every address of this computer, and so does the one for letters.
    let wide = Server::at(TcpListener::bind("0.0.0.0:0").unwrap(), "wide");
    let post = UdpSocket::bind("0.0.0.0:0").unwrap();
    let letters = post.local_addr().unwrap().port();
    let own = own_address();
    let past = own.as_ref().map_or_else(
        || {
            eprintln!(
                "Not tried: another address of this computer, because it has only its loopback"
            );
            String::new()
        },
        |own| format!(", direct(({own:?}, wide)), sends(({own:?}, {letters}))"),
    );
    let mut stage = Stage::new();
    let at = |name: &str, port| format!("{name}:{port}");
    stage.servers = [
        (at("localhost", named.port), Reach::ThisComputer),
        (at("127.1", spelled.port), Reach::ThisComputer),
        // Names that lead elsewhere by now.
        (at("127.0.0.2", other.port), Reach::Outside),
        (at("127.3", other.port), Reach::OwnNetwork),
    ]
    .into();
    let program = format!(
        r#"
named, spelled, other, wide = {}, {}, {}, {}
second = "import socket\nfor port in ({{}}, {{}}):\n try: socket.create_connection(('127.0.0.1', port), 2); print('open')\n except OSError: print('closed')"
second = subprocess.run("bwrap --unshare-all --ro-bind / / --proc /proc --dev /dev /usr/bin/python3 -I -c".split()
    + [second.format(PROXY[1], named)], capture_output=True, text=True)
udp = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
def sends(to):
    try: return udp.sendto(b"x", to)
    except OSError: return "closed"
print(json.dumps({{
    "named": [says(f"localhost:{{named}}"), direct(("127.0.0.1", named)), direct(("localhost", named))],
    "spelled": says(f"127.1:{{spelled}}"),
    "elsewhere by now": [ask(f"127.0.0.2:{{other}}"), ask(f"127.3:{{other}}")],
    "not confirmed": [ask(one) for one in (f"127.0.0.1:{{named}}", f"127.1:{{named}}", f"localhost:{{other}}",
        f"LOCALHOST:{{named}}", f"localhost.:{{named}}", f"localhost:0{{named}}", f"[::1]:{{named}}",
        "169.254.169.254:80", "secret-text.evil.example:443", "localhost")],
    "something else": [open_to(f"GET http://localhost:{{named}}/ HTTP/1.1")[1], open_to(f"POST localhost:{{named}} HTTP/1.1")[1],
        open_to(f"CONNECT localhost:{{named}} x HTTP/1.1")[1], open_to("CONNECT  HTTP/1.1")[1], open_to("x" * 9000)[1]],
    "past it": [direct(("127.0.0.1", other)){past}],
    "networks": [line.split(":")[0].strip() for line in list(open("/proc/net/dev"))[2:]],
    "a second room": second.stdout.split(),
    "the socket": os.listdir("/run/orchard"),
}}), flush=True)
"#,
        named.port, spelled.port, other.port, wide.port
    );
    if let Some(own) = &own {
        // From here both answer.
        assert!(TcpStream::connect((&**own, wide.port)).is_ok());
        until("the test itself was there", || wide.came() == 1);
        UdpSocket::bind("0.0.0.0:0")
            .and_then(|one| one.send_to(b"y", (&**own, letters)))
            .unwrap();
        assert_eq!(post.recv(&mut [0; 9]).unwrap(), 1);
    }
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
    let tried = if own.is_some() { 3 } else { 1 };
    assert_eq!(said["past it"], json!(vec!["closed"; tried]));
    assert_eq!(said["networks"], json!(["lo"]));
    assert_eq!(wide.came(), usize::from(own.is_some()));
    post.set_nonblocking(true).unwrap();
    assert!(post.recv(&mut [0; 9]).is_err(), "a letter came out");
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
    assert_eq!(has(&["was longer than 8 KB"]), 1);
    // `localhost` has no port.
    assert_eq!(has(&["and a port: 1. Orchard refused"]), 1);
}

/// Whoever closes only their own side still waits for the answer, however long the server takes.
///
/// The end of the question has to be there while Orchard still holds a part of it that the server does not take. How
/// much that needs differs with each connection, and on a busy computer Orchard can also stop for a while before the way
/// is full. So each server reads nothing until its sender says so, and that waits until the room's own list of
/// connections has shown the case for the whole pause. If it ends before that, the sender tries once more.
///
/// Those get their answer as soon as all is read. So one more hands over a short question at once, and its server lets
/// the pause go by before it answers.
#[test]
fn a_server_that_pauses_gets_all_of_a_question_that_has_ended() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let name = format!("localhost:{}", listener.local_addr().unwrap().port());
    let mut stage = Stage::new();
    let home = stage.path("private/notes/home");
    thread::spawn(move || {
        for mut one in listener.incoming().flatten() {
            let home = home.clone();
            thread::spawn(move || {
                let mut number = [0; 8];
                one.read_exact(&mut number).unwrap();
                let answers_late = number == *b"00000000";
                let may_read = home.join(str::from_utf8(&number).unwrap());
                while !answers_late && !may_read.exists() && home.exists() {
                    thread::sleep(Duration::from_millis(50));
                }
                let got = std::io::copy(&mut one, &mut std::io::sink()).unwrap_or(0);
                if answers_late {
                    thread::sleep(Duration::from_secs(15));
                }
                let _ = one.write_all(format!("{}", 8 + got).as_bytes());
            });
        }
    });
    stage.servers = [(name.clone(), Reach::ThisComputer)].into();
    let program = format!(
        r#"
import array, fcntl, itertools, threading
PAUSE, gives_up, numbers = 15, time.monotonic() + 150, itertools.count(1)
MOST = 16 << 20 # Far above what fits. Only an Orchard that throws the rest away or keeps all of it takes so much.
fresh, last_look = threading.Condition(), (0, {{}})
def on_the_way(one):
    left = array.array("i", [0]); fcntl.ioctl(one, 0x5411, left); return left[0]
def looks():
    "What Orchard did not read yet of each, and whether its end is there too. The system needs some milliseconds for it."
    global last_look
    here = f":{{PROXY[1]:04X}}"
    while True:
        began, all_held = time.monotonic(), {{}}
        for line in open("/proc/net/tcp"):
            _, to, by, state, queues, *_ = line.split()
            if to.endswith(here): all_held[by[-4:]] = int(queues.split(":")[1], 16), state == "08"
        with fresh: last_look = began, all_held; fresh.notify_all()
        time.sleep(.02)
def held(one):
    "From a look that began after this was asked."
    asked = time.monotonic()
    with fresh:
        if not fresh.wait_for(lambda: last_look[0] >= asked, 30): raise OSError("nobody looks any more")
        return last_look[1].get(f"{{one.getsockname()[1]:04X}}", (0, False))
def rests(one, is_done):
    "False once it is done, and true if nothing changes for a second before that. That is only a guess."
    before = None
    while not is_done():
        now = on_the_way(one), held(one)
        if now != before: before, since, nap = now, time.monotonic(), .002
        elif time.monotonic() > since + 1: return True
        time.sleep(nap); nap = .02
    return False
def fills(one, number, more):
    one.sendall(number.encode()); sent = len(number)
    while sent < MOST and (not rests(one, lambda: held(one)[0] == 0) or sent == len(number)):
        one.sendall(bytes(65536)); sent += 65536
    fits = 0
    while not rests(one, lambda: on_the_way(one) == 0) and fits < more:
        one.sendall(bytes(16384)); sent += 16384; fits += 1
    one.shutdown(socket.SHUT_WR)
    return sent, fits
def stands(one):
    "Whether it is the case for the whole pause. The end counts as one byte."
    if rests(one, lambda: on_the_way(one) == 0 and held(one)[1]): return False
    end = time.monotonic() + PAUSE
    while time.monotonic() < end:
        if held(one)[0] < 2: return False
        time.sleep(.1)
    return held(one)[0] >= 2
back = []
def tries(more):
    is_case = False
    while not is_case and time.monotonic() < gives_up:
        number, sent = f"{{next(numbers):08}}", 0
        try:
            one = open_to("CONNECT {name} HTTP/1.1")[0]
            sent, fits = fills(one, number, more)
            is_case = stands(one)
            open(os.environ["HOME"] + "/" + number, "w").close()
            one.settimeout(40); got = int(one.recv(99) or 0); one.close()
            more = max(fits - 1, 0)
        except (OSError, ValueError) as why: got = str(why)[:80]
        back.append([sent, got, is_case])
        if sent != got: return
late = []
def waits():
    question, began = b"00000000" + bytes(1000), time.monotonic()
    try:
        one = open_to("CONNECT {name} HTTP/1.1")[0]
        one.sendall(question); began = time.monotonic(); one.shutdown(socket.SHUT_WR)
        one.settimeout(40); got = int(one.recv(99) or 0); one.close()
    except (OSError, ValueError) as why: got = str(why)[:80]
    late.extend([len(question), got, time.monotonic() - began >= PAUSE])
threading.Thread(target=looks, daemon=True).start()
all_of_them = [threading.Thread(target=tries, args=(step,)) for step in range(1, 41)] + [threading.Thread(target=waits)]
for one in all_of_them: one.start()
for one in all_of_them:
    while one.is_alive(): print("Not over yet", flush=True); one.join(5)
wrong = [one for one in back if one[0] != one[1]]
# Orchard splits a longer line than 4,000 characters.
print(json.dumps({{"cases": sum(one[2] for one in back), "tries": len(back), "wrong": len(wrong), "late": late, "such as": wrong[:20]}}), flush=True)
"#
    );
    let (_run, events) = play(&stage, &program);
    let said = told(&events).0;
    assert_eq!(said["wrong"], 0, "sent, and what the server got: {said}");
    assert_eq!(said["cases"], 40, "not all of them got there: {said}");
    let late = json!([1008, 1008, true]);
    assert_eq!(said["late"], late, "sent, got, and waited for: {said}");
}

/// The stand-in for a company's proxy alone knows where the one server is. The others are near.
#[test]
fn behind_a_proxy_each_server_has_one_way_and_nobody_gets_to_the_proxy_itself() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    let (send, asked) = channel();
    thread::spawn(move || {
        for mut one in listener.incoming().flatten() {
            let (mut head, mut byte) = (vec![], [0]);
            while !head.ends_with(b"\r\n\r\n") && one.read_exact(&mut byte).is_ok() {
                head.push(byte[0]);
            }
            send.send(String::from_utf8_lossy(&head).into_owned())
                .unwrap();
            let _ = one.write_all(b"HTTP/1.1 200 OK\r\n\r\n");
            greet(one, "behind it");
        }
    });
    let mut stage = Stage::new();
    let by = |port| Route::Proxy {
        server: format!("localhost:{port}"),
        reach: Reach::ThisComputer,
    };
    let server = "gateway.invalid:443";
    let near = Server::new("near");
    // Nobody listens there any more.
    let gone = TcpListener::bind("127.0.0.1:0").unwrap().local_addr();
    let gone = gone.unwrap().port();
    let at = |port| format!("localhost:{port}");
    stage.servers = [
        (server.into(), Reach::Outside),
        (at(near.port), Reach::ThisComputer),
        (at(gone), Reach::ThisComputer),
    ]
    .into();
    stage.by = Some(by(port));
    let program = format!(
        r#"
print(json.dumps([says("{server}"), says("{}"), ask("{}"), ask("localhost:{port}"), ask("127.0.0.1:{port}"),
    ask("elsewhere.example:443"), direct(("127.0.0.1", {port}))]))"#,
        at(near.port),
        at(gone),
    );
    let (_run, events) = play(&stage, &program);
    let (said, log) = told(&events);
    let expected = json!([
        "200 behind it got hello",
        "200 near got hello",
        "502",
        "403",
        "403",
        "403",
        "closed"
    ]);
    assert_eq!(said, expected, "{log:?}");
    let passed = format!("Connected to {server} through your proxy localhost:{port} for ");
    assert!(log.iter().any(|line| line.starts_with(&passed)), "{log:?}");
    // Only for its own, also after the direct way to another one failed.
    let question = format!("CONNECT {server} HTTP/1.1\r\nHost: {server}\r\n\r\n");
    assert_eq!(asked.try_iter().collect::<Vec<_>>(), [question]);

    // Without the proxy there is no direct way.
    let mut stage = Stage::new();
    stage.servers = [(server.into(), Reach::Outside)].into();
    stage.by = Some(by(gone));
    let (_run, events) = play(&stage, &format!(r#"print(json.dumps([ask("{server}")]))"#));
    let (said, log) = told(&events);
    assert_eq!(said, json!(["502"]));
    let line = format!("Your proxy localhost:{gone} did not answer.");
    assert!(log.contains(&line), "{log:?}");

    // What is near never counts as on the internet, and the proxy is no server at all.
    let far = Reach::Outside;
    for (other, reach, why) in [
        (at(near.port), far, "is not on the internet"),
        ("10.1.2.3:443".into(), far, "is not on the internet"),
        (
            format!("0x7f000001:{}", near.port),
            far,
            "in its usual form",
        ),
        (
            format!("2130706433:{}", near.port),
            far,
            "in its usual form",
        ),
        (at(port), far, "is your proxy itself"),
        // The number of the Host, see `Stage::new`.
        (
            "elsewhere.example:4567".into(),
            far,
            "the number of Orchard itself",
        ),
        (at(port), Reach::ThisComputer, "is your proxy itself"),
    ] {
        let mut stage = Stage::new();
        stage.servers = [(server.into(), far), (other, reach)].into();
        stage.by = Some(by(port));
        fs::write(stage.path("tool/program.py"), "").unwrap();
        let error = stage.start(&stage.plan()).err().unwrap().to_string();
        assert!(error.contains(why), "{error}");
        assert!(stage.nothing_is_left());
    }
    assert_eq!((near.came(), asked.try_iter().count()), (1, 0));
}

/// Two names that the check before the start cannot tell from others, as if they had moved since.
#[test]
fn a_name_that_leads_to_the_proxy_during_the_run_is_not_connected() {
    let proxy = Server::new("proxy");
    let near = Server::new("near");
    let mut stage = Stage::new();
    // Nothing goes through it here.
    stage.proxy = Some(format!("localhost:{}", proxy.port));
    let moved = format!("127.1:{}", proxy.port);
    let good = format!("127.1:{}", near.port);
    stage.servers = [&moved, &good]
        .map(|one| (one.clone(), Reach::ThisComputer))
        .into();
    let program = format!(r#"print(json.dumps([ask("{moved}"), says("{good}")]))"#);
    let (_run, events) = play(&stage, &program);
    let (said, log) = told(&events);
    assert_eq!(said, json!(["403", "200 near got hello"]), "{log:?}");
    let line = format!(
        "{moved} leads to your proxy localhost:{} now, so Orchard did not connect.",
        proxy.port
    );
    assert!(log.contains(&line), "{log:?}");
    assert_eq!(proxy.came(), 0);

    // If nobody finds the proxy, nobody can tell. Another number is another program all the same.
    let mut stage = Stage::new();
    stage.proxy = Some(format!("proxy.invalid:{}", proxy.port));
    stage.servers = [&moved, &good]
        .map(|one| (one.clone(), Reach::ThisComputer))
        .into();
    let (_run, events) = play(&stage, &program);
    let (said, log) = told(&events);
    assert_eq!(said, json!(["502", "200 near got hello"]), "{log:?}");
    assert!(
        log.iter()
            .any(|line| line.starts_with("Orchard could not find your proxy proxy.invalid:")),
        "{log:?}"
    );
    assert_eq!(proxy.came(), 0);

    // By its own name it is refused before the start.
    let mut stage = Stage::new();
    let own = format!("localhost:{}", proxy.port);
    stage.proxy = Some(own.clone());
    stage.servers = [(own, Reach::ThisComputer)].into();
    fs::write(stage.path("tool/program.py"), "").unwrap();
    let error = stage.start(&stage.plan()).err().unwrap().to_string();
    assert!(error.contains("is your proxy itself"), "{error}");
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
    if !is_alone("way_out::a_room_that_floods_the_way_out_holds_up_only_itself") {
        return;
    }
    // Enough for the most that a room may ever have.
    may_open(4096);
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
    let full = lines
        .iter()
        .filter(|line| line.contains("already had 100 connections"));
    assert_eq!(full.count(), 1, "{lines:?}");
}

/// The system of a program that left in order forgets the connection after a while, and tells nobody.
/// Then its place is free, and a slow server still gets all of the upload.
#[test]
fn the_place_of_a_program_that_left_is_free_again_and_its_upload_goes_on() {
    // Linux remembers how earlier connections to an address went, and by that gave this one a buffer
    // that takes all of the upload at once. A new network remembers nothing.
    let dir = tempfile::tempdir().unwrap();
    let hosts = dir.path().join("hosts");
    fs::write(&hosts, "127.0.0.1 localhost\n").unwrap();
    let test = "way_out::the_place_of_a_program_that_left_is_free_again_and_its_upload_goes_on";
    if !is_alone_in_a_network(test, "", &hosts) {
        return;
    }
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let mut stage = Stage::new();
    let name = format!("127.1:{}", listener.local_addr().unwrap().port());
    stage.servers = [(name.clone(), Reach::ThisComputer)].into();
    let sizes = [3_200_000, 5, 2_000_000];
    // It forgets after one second here, instead of 60.
    let program = format!(
        "for size in {sizes:?}:\n    one, _ = open_to('CONNECT {name} HTTP/1.1')\n    \
         one.setsockopt(socket.IPPROTO_TCP, socket.TCP_LINGER2, 1)\n    \
         one.sendall(b'7' * size)\n    one.close()\ntime.sleep(90)"
    );
    let (both_free, waits) = channel();
    let servers = thread::spawn(move || {
        let mut one = listener.accept().unwrap().0;
        // These neither read nor answer, and stay open until the end.
        let _silent = [listener.accept().unwrap(), listener.accept().unwrap()];
        let mut all = 0;
        while waits.try_recv() == Err(TryRecvError::Empty) {
            all += one.read(&mut [0; 1_000]).unwrap() as u64;
            thread::sleep(Duration::from_millis(100));
        }
        all + io::copy(&mut one, &mut io::sink()).unwrap()
    });
    let (_run, events) = play(&stage, &program);
    let mut free = vec![];
    while free.len() < sizes.len() {
        match events
            .recv_timeout(40 * SECOND)
            .expect("a place stays taken")
        {
            Event::Line(line) if line.text.starts_with("Connected to") => free.push(line.text),
            Event::Ended(_) => panic!("{free:?}"),
            _ => {}
        }
        if free.len() == 2 {
            let _ = both_free.send(());
        }
    }
    let sent =
        |place: usize, size| free[place].ends_with(&format!(" {size} bytes sent, 0 received"));
    assert!(sent(0, 5) || sent(1, 5), "{free:?}");
    assert!(sent(0, sizes[2]) || sent(1, sizes[2]), "{free:?}");
    assert!(sent(2, sizes[0]), "{free:?}");
    assert_eq!(servers.join().unwrap(), sizes[0]);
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
    let (said, lines) = told(&events);
    assert_eq!(said, json!([true, true, true]));
    let cut = |line: &&String| line.contains("was not complete after 10 seconds");
    // Two were cut off, and that is said once.
    assert_eq!(lines.iter().filter(cut).count(), 1, "{lines:?}");
}

#[test]
fn an_agent_cannot_fill_the_log_with_names_or_connections() {
    let server = Server::new("a server");
    let mut stage = Stage::new();
    let name = format!("127.1:{}", server.port);
    stage.servers = [(name.clone(), Reach::ThisComputer)].into();
    let program = format!(
        "for n in range(60): ask(f'{{n}}.evil.example:443')\n\
         for bad in ('name:secret@a.example:443', 'a.\\x1b[31mb:443', 'https://a.example'): ask(bad)\n\
         for n in range(230): says('{name}')\n\
         print('[]', flush=True)"
    );
    let (_run, events) = play(&stage, &program);
    let (_, lines) = told(&events);
    let count = |part: &str| lines.iter().filter(|line| line.contains(part)).count();
    assert_eq!(count("did not confirm: "), 20);
    assert_eq!(count(" 0.evil.example:443"), 1);
    assert_eq!(count("secret") + count("a.example") + count("[31"), 0);
    assert_eq!(count("and a port: 3. Orchard refused"), 1, "{lines:?}");
    assert_eq!(count("Orchard names no more"), 1);
    assert_eq!(count("Connected to"), 200);
    let sum = format!("In all 230 connections to {name}, 1150 bytes sent, 4140 received");
    assert_eq!(count(&sum), 1, "{:?}", lines.last());
}

/// A device at home or at work can have an address of the internet too.
#[test]
fn what_is_on_the_same_cable_is_no_server_on_the_internet() {
    let dir = tempfile::tempdir().unwrap();
    let hosts = dir.path().join("hosts");
    let names = "127.0.0.1 localhost\n8.9.9.2 four.example\n8.9.9.1 own.example\n\
                 2a00:1:2:3::2 six.example\n2a00:1:2:3::1 own-six.example\n";
    fs::write(&hosts, names).unwrap();
    let test = "way_out::what_is_on_the_same_cable_is_no_server_on_the_internet";
    if !is_alone_in_a_network(test, "8.9.9.1/24 2a00:1:2:3::1/64", &hosts) {
        return;
    }
    // The loopback has the whole network, so this test can also be the other device.
    let near = Server::at(TcpListener::bind("8.9.9.2:0").unwrap(), "near");
    let names = ["four", "six", "own", "own-six"];
    let all = names.map(|name| format!("{name}.example:{}", near.port));
    let asked = |reach| {
        let mut stage = Stage::new();
        stage.servers = all.iter().map(|name| (name.clone(), reach)).collect();
        let program = format!("print(json.dumps([ask(one) for one in {all:?}]), flush=True)");
        let (_run, events) = play(&stage, &program);
        told(&events).0
    };
    assert_eq!(asked(Reach::Outside), json!(vec!["403"; 4]));
    assert_eq!(near.came(), 0);
    // 502 says that it may go there, and that nobody listens.
    assert_eq!(
        asked(Reach::OwnNetwork),
        json!(["200", "502", "403", "403"])
    );
    assert_eq!(
        asked(Reach::ThisComputer),
        json!(["403", "403", "502", "502"])
    );
    assert_eq!(near.came(), 1);
}

/// It listens, but its line is full, so the system answers nobody who comes now.
fn silent(address: &str) -> (std::os::fd::OwnedFd, Vec<TcpStream>) {
    use rustix::net::{AddressFamily, SocketType, bind, listen, socket, sockopt};
    let to: std::net::SocketAddr = address.parse().unwrap();
    let one = socket(AddressFamily::INET, SocketType::STREAM, None).unwrap();
    sockopt::set_socket_reuseaddr(&one, true).unwrap();
    bind(&one, &to).unwrap();
    listen(&one, 0).unwrap();
    let wait = Duration::from_millis(300);
    let came: Vec<_> = (0..5)
        .map_while(|_| TcpStream::connect_timeout(&to, wait).ok())
        .collect();
    assert!(came.len() < 5, "it is not silent");
    (one, came)
}

#[test]
fn a_silent_address_leaves_time_for_the_next_one_and_the_end_gives_it_up() {
    let dir = tempfile::tempdir().unwrap();
    let hosts = dir.path().join("hosts");
    let names = "8.9.9.4 many.example\n8.9.9.3 many.example\n8.9.9.2 many.example\n\
                 8.9.9.3 silent.example\n";
    fs::write(&hosts, names).unwrap();
    let test = "way_out::a_silent_address_leaves_time_for_the_next_one_and_the_end_gives_it_up";
    if !is_alone_in_a_network(test, "8.9.9.1/24", &hosts) {
        return;
    }
    let addresses = ("many.example", 0).to_socket_addrs().unwrap();
    let addresses: Vec<_> = addresses.map(|one| one.ip().to_string()).collect();
    assert_eq!(addresses.len(), 3);
    let speaks = Server::at(TcpListener::bind((&*addresses[2], 0)).unwrap(), "the third");
    let port = speaks.port;
    let _silent = [0, 1].map(|n| silent(&format!("{}:{port}", addresses[n])));
    let count = |what: &str| fs::read_dir(format!("/proc/self/{what}")).unwrap().count();
    let _ = (guard(), helper());
    let before = (count("task"), count("fd"));
    let mut stage = Stage::new();
    let (many, never) = (
        format!("many.example:{port}"),
        format!("silent.example:{port}"),
    );
    stage.servers = [
        (many.clone(), Reach::OwnNetwork),
        (never.clone(), Reach::OwnNetwork),
    ]
    .into();
    let program = format!(
        "print(json.dumps([says({many:?})]), flush=True)\n\
         one = socket.create_connection(PROXY)\n\
         one.sendall(b'CONNECT {never} HTTP/1.1\\r\\n\\r\\n')\n\
         open(os.environ['HOME'] + '/lives', 'w').close()\ntime.sleep(60)"
    );
    let began = Instant::now();
    let (run, events) = play(&stage, &program);
    // Two thirds of the 20 seconds are for the silent ones.
    while !stage.path("private/notes/home/lives").exists() {
        assert!(began.elapsed() < 25 * SECOND, "it never asked");
        thread::sleep(Duration::from_millis(20));
    }
    // Now it waits for one that never answers.
    thread::sleep(Duration::from_millis(300));
    let began = Instant::now();
    assert!(run.stop(Duration::from_millis(100)).confirmed);
    let (lines, _) = ended(&events);
    assert!(
        lines
            .iter()
            .any(|line| line.contains("the third got hello")),
        "{lines:?}"
    );
    drop((run, events));
    until("the Host is as before", || {
        (count("task"), count("fd")) == before
    });
    assert!(began.elapsed() < 3 * SECOND, "{:?}", began.elapsed());
}

/// A list of names that is a pipe. Whoever opens it waits until somebody writes into it.
fn never_answers() -> (TempDir, PathBuf) {
    let dir = tempfile::tempdir().unwrap();
    let hosts = dir.path().join("hosts");
    let made = Command::new("mkfifo").arg(&hosts).status().unwrap();
    assert!(made.success());
    (dir, hosts)
}

/// Nothing can interrupt the system while it looks for a name.
#[test]
fn names_that_nobody_finds_hold_up_neither_the_end_nor_another_room() {
    let (_dir, hosts) = never_answers();
    let test = "way_out::names_that_nobody_finds_hold_up_neither_the_end_nor_another_room";
    if !is_alone_in_a_network(test, "8.9.9.1/24", &hosts) {
        return;
    }
    let quiet = Server::new("quiet");
    let count = || fs::read_dir("/proc/self/task").unwrap().count();
    let _ = (guard(), helper());
    let before = count();
    let mut stage = Stage::new();
    stage.servers = [("never.example:443".into(), Reach::Outside)].into();
    let program = "held = [socket.create_connection(PROXY) for _ in range(20)]\n\
                   for one in held: one.sendall(b'CONNECT never.example:443 HTTP/1.1\\r\\n\\r\\n')\n\
                   open(os.environ['HOME'] + '/lives', 'w').close()\ntime.sleep(60)";
    let (run, events) = play(&stage, program);
    until("it asked", || {
        stage.path("private/notes/home/lives").exists()
    });
    until("the system looks for them", || count() >= before + 28);
    let began = Instant::now();
    assert!(run.stop(Duration::from_millis(100)).confirmed);
    ended(&events);
    drop((run, events));
    // Only what the system itself still does is left.
    until("the rest has ended", || count() <= before + 8);
    assert!(began.elapsed() < 3 * SECOND, "{:?}", began.elapsed());
    let mut other = Stage::new();
    let name = format!("127.1:{}", quiet.port);
    other.servers = [(name.clone(), Reach::ThisComputer)].into();
    let (_run, events) = play(
        &other,
        &format!("print(json.dumps([says('{name}')]), flush=True)"),
    );
    assert_eq!(told(&events).0, json!(["200 quiet got hello"]));
}

/// The Host needs open files too, whatever all rooms together want.
#[test]
fn all_rooms_together_leave_half_of_the_files_to_the_host() {
    if !is_alone("way_out::all_rooms_together_leave_half_of_the_files_to_the_host") {
        return;
    }
    let server = Server::new("a server");
    let name = format!("127.1:{}", server.port);
    let room = |program: &str| {
        let mut stage = Stage::new();
        stage.servers = [(name.clone(), Reach::ThisComputer)].into();
        fs::write(stage.path("tool/program.py"), format!("{TOOLS}\n{program}")).unwrap();
        stage
    };
    may_open(240);
    // Half of it is 120. Each room has 2 for its door, 2 ports and 8 connections to the tools, and
    // 7 connections of its own, which take 2 each. So the fifth has 4 left, and the sixth nothing.
    let holds = "home = os.environ['HOME']\nheld = []\n\
        for _ in range(20):\n    one = socket.create_connection(PROXY); held.append(one)\n\
        def is_open(one):\n    one.setblocking(False)\n    \
        try: return one.recv(1) != b''\n    except BlockingIOError: return True\n    \
        except OSError: return False\n\
        while sum(map(is_open, held)) > OWN: time.sleep(0.01)\n\
        time.sleep(0.1)\nprint(json.dumps(sum(map(is_open, held))), flush=True)\n\
        open(home + '/full', 'w').close()\n\
        while not os.path.exists(home + '/go'): time.sleep(0.01)";
    let home = |stage: &Stage, name: &str| stage.path("private/notes/home").join(name);
    let mut full = vec![];
    // Quickly, because one that asks for nothing gives its place back after 10 seconds.
    for own in [7, 7, 7, 7, 2] {
        let stage = room(&holds.replace("OWN", &own.to_string()));
        // The files of its try are given back a moment after that, and until then there can be too few.
        let mut started = None;
        until("its try gave the files back", || {
            started = stage.start(&stage.plan()).ok();
            started.is_some()
        });
        let (run, events) = started.unwrap();
        until("it has its own", || home(&stage, "full").exists());
        full.push((stage, run, events));
    }
    let sixth = room("print('[]')");
    let why = sixth.start(&sixth.plan()).err().unwrap().to_string();
    assert!(why.contains("as many open files as they may"), "{why}");
    assert!(!sixth.path("private/notes/home/lives").exists());
    // The Host still can.
    let more: Vec<_> = (0..60)
        .map(|_| fs::File::open("/dev/null").unwrap())
        .collect();
    drop(more);
    let had: Vec<_> = (full.iter())
        .map(|(stage, _, events)| {
            fs::write(home(stage, "go"), "").unwrap();
            let (lines, _) = ended(events);
            let says = |what: &str| lines.iter().any(|line| line.contains(what));
            let number = lines.iter().find_map(|line| line.parse::<usize>().ok());
            let (own, all) = (
                says("already had 7"),
                says("All runs together had too many"),
            );
            (number.unwrap(), own, all)
        })
        .collect();
    let its_own = (7, true, false);
    let the_rest = (2, false, true);
    assert_eq!(had, [its_own, its_own, its_own, its_own, the_rest]);
    // And then there is room again.
    drop(full);
    let seventh = room(&format!("print(json.dumps([says('{name}')]), flush=True)"));
    until("there is room again", || {
        let started = seventh.start(&seventh.plan());
        started.is_ok_and(|(_run, events)| told(&events).0 == json!(["200 a server got hello"]))
    });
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
    for answer in [vec![], vec![b'x'; 32]] {
        let door = tempfile::tempdir().unwrap();
        let host = UnixListener::bind(door.path().join("out")).unwrap();
        let (end, held) = std::io::pipe().unwrap();
        let end = rustix::io::fcntl_dupfd_cloexec(&end, 10).unwrap();
        rustix::io::fcntl_setfd(&end, rustix::io::FdFlags::empty()).unwrap();
        let inside = json!({"made_of": [], "door": door.path(), "ports": []}).to_string();
        let room = Command::new(helper().program)
            .args([&inside, "/bin/echo", "it started"])
            .env("ORCHARD_LEASH_END", end.as_raw_fd().to_string())
            .env("ORCHARD_ROOM_SECRET", "of this test")
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .unwrap();
        let (mut to, _) = host.accept().unwrap();
        to.read_exact(&mut [0; 32]).unwrap();
        to.write_all(&answer).unwrap();
        drop(to);
        let output = room.wait_with_output().unwrap();
        let said = String::from_utf8_lossy(&output.stderr);
        assert!(said.contains("nobody took over its ports"), "{said}");
        assert!(output.stdout.is_empty() && output.status.code() == Some(127));
        drop(held);
    }
}

#[test]
fn names_that_nobody_finds_do_not_pile_up_from_room_to_room() {
    let (_dir, hosts) = never_answers();
    let test = "way_out::names_that_nobody_finds_do_not_pile_up_from_room_to_room";
    if !is_alone_in_a_network(test, "8.9.9.1/24", &hosts) {
        return;
    }
    may_open(64);
    let count = || fs::read_dir("/proc/self/task").unwrap().count();
    let _ = (guard(), helper());
    let before = count();
    let program = format!(
        "{TOOLS}\nheld = [socket.create_connection(PROXY) for _ in range(8)]\n\
         for one in held:\n    try: one.sendall(b'CONNECT never.example:443 HTTP/1.1\\r\\n\\r\\n')\n    \
         except OSError: pass\n\
         time.sleep(0.5)"
    );
    let mut said = vec![];
    for _ in 0..12 {
        let mut stage = Stage::new();
        stage.servers = [("never.example:443".into(), Reach::Outside)].into();
        fs::write(stage.path("tool/program.py"), &program).unwrap();
        let mut started = None;
        // The one before gives back its files a moment after its end.
        until("there is always place for a room", || {
            started = stage.start(&stage.plan()).ok();
            started.is_some()
        });
        let (_run, events) = started.unwrap();
        said.extend(ended(&events).0);
    }
    // Of the 32 for all rooms, 12 are for a room itself and 2 for a connection. Each has 2 of these.
    // Without a limit, 24 threads would wait now.
    until("only the searches are left", || count() <= before + 18);
    assert!(count() > before + 8, "nothing outlasted its room");
    let refused = |line: &String| line.contains("did not look for never.example:443");
    assert!(said.iter().any(refused), "{said:?}");
}

#[test]
fn a_start_without_files_does_not_use_the_run_up() {
    if !is_alone("way_out::a_start_without_files_does_not_use_the_run_up") {
        return;
    }
    // The trial needs 11 of 30, and this room 32, because each of its servers has a port.
    may_open(60);
    let mut stage = Stage::new();
    let name = |n| (format!("localhost:{}", 20000 + n), Reach::ThisComputer);
    stage.servers = (0..20).map(name).collect();
    fs::write(stage.path("tool/program.py"), "print('[]')").unwrap();
    let why = stage.start(&stage.plan()).err().unwrap().to_string();
    assert!(why.contains("as many open files as they may"), "{why}");
    assert!(stage.path("begins").exists(), "already the trial failed");
    may_open(240);
    let (_run, events) = stage.start(&stage.plan()).unwrap();
    assert_eq!(told(&events).0, json!([]));
}

/// Every program of the owner can find the door of a room.
#[test]
fn nobody_who_comes_first_gets_the_way_out_of_a_room() {
    let named = Server::new("named");
    let mut stage = Stage::new();
    let server = format!("localhost:{}", named.port);
    stage.servers = [(server, Reach::ThisComputer)].into();
    let room = stage.path("tool/room");
    fs::copy(helper().program, &room).unwrap();
    stage.helper = GuardCommand {
        program: "/bin/sh".into(),
        args: ["-c", LATE, room.to_str().unwrap()].map(Into::into).into(),
    };
    let (_run, events) = play(&stage, "print('it started')");
    let door = stage.path("private/runs/p1-1/door");
    let got = comes_first(&door, named.port, &[named.port, stage.tools.port]);
    assert_eq!((&*got, named.came()), ("got nothing", 0));
    let (lines, end) = ended(&events);
    assert!(lines.contains(&NOT_THE_ROOM.into()), "{lines:?}");
    assert!(!lines.contains(&"it started".into()));
    assert!(matches!(end.ending, Ending::Failed { .. }));
}
