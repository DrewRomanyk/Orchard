// Guards room, leaves: nothing but the proxy learns a name, and no program gets to it
//! With a stand-in for a company's proxy on the way to the gateway.

use super::*;
use crate::common::lookups::noted;

/// Only the stand-in knows it.
const GATEWAY: &str = "gateway.invalid:443";

/// Asks once, and says what came with the answer. The words of its own must stay here.
const ASKS: &str = r#"
def through(server):
    proxy = os.environ["HTTPS_PROXY"].removeprefix("http://").split(":")
    with socket.create_connection(proxy, 5) as one:
        one.settimeout(40)
        one.sendall(f"CONNECT {server} HTTP/1.1\r\nProxy-Authorization: own\r\n\r\n".encode())
        head = b""
        while not head.endswith(b"\r\n\r\n"): head += one.recv(1) or sys.exit("no answer")
        code = head.decode()[9:12]
        if code == "200": one.sendall(b"ping")
        return code + " " + b"".join(iter(lambda: one.recv(99), b"")).decode()
"#;

/// Keeps each question, and answers all of them with the same.
struct Proxy {
    port: u16,
    asked: Arc<Mutex<Vec<String>>>,
}

/// After its first words.
#[derive(Clone, Copy, PartialEq)]
enum Then {
    Leaves,
    Waits,
    /// Sends back what comes, as if it was the server.
    Echoes,
}

impl Proxy {
    fn new(says: &str, then: Then) -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let (asked, says) = (Arc::<Mutex<Vec<_>>>::default(), says.to_owned());
        let keeps = Arc::clone(&asked);
        thread::spawn(move || {
            for mut one in listener.incoming().flatten() {
                let (mut head, mut byte) = (vec![], [0]);
                while !head.ends_with(b"\r\n\r\n") && one.read_exact(&mut byte).is_ok() {
                    head.push(byte[0]);
                }
                let head = String::from_utf8_lossy(&head).into_owned();
                keeps.lock().unwrap().push(head);
                let _ = one.write_all(says.as_bytes());
                if then == Then::Echoes {
                    let mut ping = [0; 4];
                    one.read_exact(&mut ping).unwrap();
                    one.write_all(&ping).unwrap();
                }
                if then == Then::Waits {
                    // Until the other side has enough of it.
                    let _ = one.read(&mut byte);
                }
            }
        });
        Self { port, asked }
    }

    fn route(&self) -> Route {
        route(self.port, Reach::ThisComputer)
    }

    fn asked(&self) -> Vec<String> {
        self.asked.lock().unwrap().clone()
    }
}

fn route(port: u16, reach: Reach) -> Route {
    Route::Proxy {
        server: format!("localhost:{port}"),
        reach,
    }
}

/// What the program printed and what Orchard said.
fn tells(route: Route, program: &str) -> Vec<String> {
    let stage = Stage::new();
    let program = format!("{TOOLS}\n{ASKS}\n{program}");
    let (_run, events) = stage.start_by(GATEWAY, route, &program).unwrap();
    let (lines, ended) = ended(&events);
    assert_eq!(ended.ending, Ending::Finished, "{lines:?}");
    lines
}

fn has(lines: &[String], line: &str) {
    assert!(lines.iter().any(|one| one == line), "{line:?} in {lines:?}");
}

#[test]
fn only_the_proxy_learns_the_name_and_no_program_gets_to_it() {
    let Some(lookups) = noted("proxy::only_the_proxy_learns_the_name_and_no_program_gets_to_it")
    else {
        return;
    };
    // The first bytes of the server come together with the answer.
    let says = "HTTP/1.1 200 Connection established\r\nx: y\r\n\r\nhello ";
    let proxy = Proxy::new(says, Then::Echoes);
    let port = proxy.port;
    let (limit, by) = (Duration::from_secs(5), proxy.route());
    assert_eq!(OnlyGateway::never(GATEWAY, &by, HOST), None);
    assert!(OnlyGateway::why_not_there(GATEWAY, &by, limit).is_none());
    let program = format!(
        r#"
print("gateway", through("{GATEWAY}"))
print("proxy", ask("localhost:{port}"), ask("127.0.0.1:{port}"), direct({port}))
print("other server", ask("elsewhere.example:443"))
"#
    );
    let lines = tells(by, &program);
    has(&lines, "gateway 200 hello ping");
    has(&lines, "proxy 403 403 closed");
    has(&lines, "other server 403");
    let passed = format!("Connected to {GATEWAY} through your proxy localhost:{port} for ");
    assert!(
        lines.iter().any(|one| one.starts_with(&passed)),
        "{lines:?}"
    );
    // Once, in Orchard's own words.
    let question = format!("CONNECT {GATEWAY} HTTP/1.1\r\nHost: {GATEWAY}\r\n\r\n");
    assert_eq!(proxy.asked(), [question]);

    // If the proxy is gone, nobody tries it without.
    let gone = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = gone.local_addr().unwrap().port();
    drop(gone);
    let program = format!(r#"print("gateway", through("{GATEWAY}"))"#);
    let lines = tells(route(port, Reach::ThisComputer), &program);
    has(&lines, "gateway 502");
    has(
        &lines,
        &format!("Your proxy localhost:{port} did not answer."),
    );

    let all = lookups.all();
    assert!(
        !all.is_empty() && all.iter().all(|name| name == "localhost"),
        "{all:?}"
    );
    // The notes would have it.
    let far = Route::Direct(Reach::Outside);
    assert!(OnlyGateway::why_not_there(GATEWAY, &far, limit).is_some());
    assert!(lookups.all().contains(&"gateway.invalid".into()));
}

#[test]
fn a_proxy_that_does_not_connect_is_named_with_the_reason() {
    let long = format!("HTTP/1.1 200 OK\r\nx: {}", "a".repeat(9000));
    let all = [
        (
            "HTTP/1.1 403 private words\r\n\r\n",
            Then::Leaves,
            "It answered with 403.",
        ),
        (
            "HTTP/1.1 407 private words\r\nProxy-Authenticate: Basic\r\n\r\n",
            Then::Leaves,
            "It asks for a sign-in, and Orchard cannot do that yet.",
        ),
        (
            "private words\r\n\r\n",
            Then::Leaves,
            "What it answered is not what a proxy says.",
        ),
        (
            "HTTP/1.1 200 private words",
            Then::Leaves,
            "It closed the connection.",
        ),
        (&long, Then::Waits, "Its answer was longer than 8 KB."),
        (
            "HTTP/1.1 200 private words",
            Then::Waits,
            "It did not answer in time.",
        ),
    ];
    thread::scope(|scope| {
        for (says, then, why) in all {
            scope.spawn(move || {
                let proxy = Proxy::new(says, then);
                let program = format!(r#"print("gateway", through("{GATEWAY}"))"#);
                let lines = tells(proxy.route(), &program);
                has(&lines, "gateway 502");
                let port = proxy.port;
                let start = format!("Your proxy localhost:{port} did not connect to {GATEWAY}.");
                has(&lines, &format!("{start} {why}"));
                assert!(!lines.concat().contains("private"), "{lines:?}");
                assert_eq!(proxy.asked().len(), 1);
            });
        }
    });
}

#[test]
fn a_proxy_at_another_place_gets_no_question() {
    let proxy = Proxy::new("HTTP/1.1 200 OK\r\n\r\n", Then::Leaves);
    let port = proxy.port;
    let moved = route(port, Reach::OwnNetwork);
    let first =
        format!("You confirmed your proxy localhost:{port} as a server in your own network.");
    let why = OnlyGateway::why_not_there(GATEWAY, &moved, Duration::from_secs(5)).unwrap();
    assert_eq!(
        why.text,
        format!("{first} Now it leads to a server on this computer")
    );
    let lines = tells(moved, &format!(r#"print("gateway", through("{GATEWAY}"))"#));
    has(&lines, "gateway 403");
    has(
        &lines,
        &format!("{first} It leads elsewhere now, so Orchard did not connect."),
    );
    assert_eq!(proxy.asked(), [""; 0]);
}

#[test]
fn what_cannot_go_through_a_proxy_starts_nothing() {
    let stage = Stage::new();
    for (server, port, why) in [
        (
            "127.0.0.1:4000",
            3128,
            "127.0.0.1:4000 is not on the internet",
        ),
        ("0x7f000001:4000", 3128, "in its usual form"),
        (GATEWAY, HOST, "is Orchard itself"),
    ] {
        let by = route(port, Reach::ThisComputer);
        let said = OnlyGateway::never(server, &by, HOST).unwrap();
        assert!(said.contains(why), "{said}");
        let error = stage.start_by(server, by, "print(1)").err().unwrap();
        assert!(error.to_string().contains(why), "{error}");
    }
    // No program in the room needs this number, because Orchard connects from outside.
    let low = route(80, Reach::ThisComputer);
    assert_eq!(OnlyGateway::never(GATEWAY, &low, HOST), None);
}
