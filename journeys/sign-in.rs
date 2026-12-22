//! Only the owner gets in, and only from Orchard's own page. Every case is a real request to a
//! real Host. What is behind the Host is a stand-in.
#![cfg(unix)]

mod host;

use std::{
    fs, os::unix::fs::PermissionsExt, path::Path, process::Stdio, sync::Arc, time::Duration,
};

use host::{Desk, LEAD, Running, WORKER, read_answer, with};
use orchard_host::{
    Access, Files, Host, HostKey, Limits, Settings, own_name, routes, types::Changed,
};
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader, Lines},
    net::{TcpListener, TcpStream},
    process::{Child, ChildStdout, Command},
    time::{Instant, sleep, timeout},
};

fn host() -> Running {
    Running::start(Limits::default())
}

const BUDGET: &str = "/api/accounts/a/budget";
const SET_BUDGET: &str = r#"{"requestId":"tap-1","budget":"no_limit"}"#;

#[tokio::test]
async fn the_owner_signs_in_acts_and_signs_out() {
    let host = host();
    let nobody = host.ask("GET", "/api/session", &host.page(), "").await;
    assert_eq!(
        (nobody.status, nobody.body.as_str()),
        (200, r#"{"signedIn":false}"#)
    );
    assert_eq!(
        host.ask("GET", "/api/inbox", &host.page(), "")
            .await
            .refusal(),
        "signed_out"
    );

    let owner = host.sign_in().await;
    let signed = host.signed(&owner);
    let session = host.ask("GET", "/api/session", &signed, "").await.json();
    assert_eq!(session["owner"], "Drew");
    assert_eq!(session["csrf"], owner.csrf);
    let inbox = host.ask("GET", "/api/inbox", &signed, "").await;
    assert_eq!(
        (inbox.status, inbox.body.as_str()),
        (200, r#"{"items":[]}"#)
    );
    let log = "/api/phases/p/log?after=7";
    assert_eq!(host.ask("GET", log, &signed, "").await.status, 200);
    let changed = host.ask("POST", BUDGET, &signed, SET_BUDGET).await;
    assert_eq!(
        (changed.status, changed.refusal().as_str()),
        (409, "outdated")
    );
    assert_eq!(host.desk.done(), ["log p 7", "Drew budget a tap-1"]);

    let bye = host.ask("DELETE", "/api/session", &signed, "").await;
    assert_eq!((bye.status, bye.body.as_str()), (204, ""));
    assert!(bye.header("set-cookie").unwrap().contains("Max-Age=0"));
    for (method, path) in [
        ("GET", "/api/inbox"),
        ("POST", BUDGET),
        ("GET", "/api/events"),
    ] {
        assert_eq!(
            host.ask(method, path, &signed, SET_BUDGET).await.refusal(),
            "signed_out"
        );
    }
    assert_eq!(host.desk.done().len(), 2);
}

#[tokio::test]
async fn the_cookie_and_every_answer_carry_their_protections() {
    let host = host();
    let answer = host.try_code(&host.door.new_code()).await;
    let cookie = answer.header("set-cookie").unwrap();
    let (pair, rest) = cookie.split_once("; ").unwrap();
    assert_eq!(rest, "HttpOnly; SameSite=Strict; Path=/");
    assert_eq!(pair.split_once('=').unwrap().1.len(), 64);
    let foreign = with(&host.page(), "Host", "evil.example");
    for answer in [
        answer,
        host.ask("GET", "/", &host.page(), "").await,
        host.ask("GET", "/api/inbox", &host.page(), "").await,
        host.ask("GET", "/", &foreign, "").await,
        host.ask("PUT", "/api/inbox", &host.page(), "").await,
        host.ask("GET", "/worker/tools", &[("Host", host.address())], "")
            .await,
    ] {
        let is = |name, value| assert_eq!(answer.header(name), Some(value), "{}", answer.head);
        is("cache-control", "no-store");
        is("cross-origin-resource-policy", "same-origin");
        is("x-content-type-options", "nosniff");
        is("referrer-policy", "no-referrer");
        let policy = answer.header("content-security-policy").unwrap();
        assert!(policy.starts_with("default-src 'none'; script-src 'self'; style-src 'self';"));
        assert!(policy.ends_with("frame-ancestors 'none'"));
        assert!(!policy.contains("unsafe") && !policy.contains("http"));
        assert_eq!(answer.header("access-control-allow-origin"), None);
    }
}

#[tokio::test]
async fn a_code_works_once_and_only_the_newest_one() {
    let host = host();
    let (old, new) = (host.door.new_code(), host.door.new_code());
    assert_eq!(new.len(), 32);
    assert_eq!(host.try_code(&old).await.refusal(), "signed_out");
    // Two browsers race for one code.
    let (one, two) = tokio::join!(host.try_code(&new), host.try_code(&new));
    let mut statuses = [one.status, two.status];
    statuses.sort_unstable();
    assert_eq!(statuses, [200, 401]);
    assert_eq!(host.try_code(&new).await.status, 401);
}

#[tokio::test]
async fn guessing_locks_the_code() {
    let host = host();
    let code = host.door.new_code();
    for _ in 0..4 {
        assert_eq!(host.try_code("0").await.refusal(), "signed_out");
    }
    assert_eq!(host.try_code(&code).await.status, 200);

    let code = host.door.new_code();
    let wrong = host.try_code("0").await.body;
    for _ in 0..4 {
        host.try_code("0").await;
    }
    let locked = host.try_code(&code).await;
    assert_eq!((locked.status, &locked.body), (401, &wrong));
    host.sign_in().await;
}

#[tokio::test]
async fn codes_and_sessions_run_out() {
    let host = Running::start(Limits {
        code_life: Duration::from_millis(1000),
        session_life: Duration::from_millis(1500),
        heartbeat: Duration::from_millis(100),
        ..Limits::default()
    });
    let code = host.door.new_code();
    let owner = host.sign_in().await;
    let signed = host.signed(&owner);
    let mut events = Events::open(&host, &signed, None).await;
    assert_eq!(host.ask("GET", "/api/inbox", &signed, "").await.status, 200);
    // First, because the next request with this session would clear it away.
    events.closes().await;
    assert_eq!(host.try_code(&code).await.status, 401);
    assert_eq!(
        host.ask("GET", "/api/inbox", &signed, "").await.refusal(),
        "signed_out"
    );

    let code = host.door.new_code();
    sleep(Duration::from_millis(1100)).await;
    assert_eq!(host.try_code(&code).await.status, 401);
}

/// A browser sends the cookie to every port of a name, so the owner's side has a name of its own.
#[tokio::test]
async fn each_side_answers_only_at_its_own_name() {
    let host = host();
    let signed = host.signed(&host.sign_in().await);
    let port = host.port;
    let own = format!("orchard.localhost:{port}");
    let bearer = |name: &str| {
        let token = format!("Bearer {WORKER}");
        vec![("Host", name.to_string()), ("Authorization", token)]
    };
    let ours = [
        format!("localhost:{port}"),
        format!("127.0.0.1:{port}"),
        format!("[::1]:{port}"),
    ];
    let foreign = [
        "evil.example".into(),
        format!("evil.example:{port}"),
        format!("127.0.0.1.evil.example:{port}"),
        format!("orchard.localhost.evil.example:{port}"),
        format!("other.orchard.localhost:{port}"),
        format!("other.localhost:{port}"),
        "orchard.localhost".into(),
        "127.0.0.1".into(),
        format!("orchard.localhost:{}", port ^ 1),
        format!("127.0.0.1:{}", port ^ 1),
        format!("127.1:{port}"),
        String::new(),
    ];
    for name in ours.iter().chain(&foreign) {
        let mut headers = with(&signed, "Host", name);
        for origin in [format!("http://{name}"), format!("http://{own}")] {
            headers = with(&headers, "Origin", &origin);
            for path in ["/api/session", "/api/inbox", "/api/events", "/api/nothing"] {
                let status = host.ask("GET", path, &headers, "").await.status;
                assert!([400, 403].contains(&status), "{name} {path} {status}");
            }
            for path in [BUDGET, "/api/session"] {
                let status = host.ask("POST", path, &headers, SET_BUDGET).await.status;
                assert!([400, 403].contains(&status), "{name} {path} {status}");
            }
        }
        if *name != host.address() {
            let answer = host.ask("GET", "/worker/tools", &bearer(name), "").await;
            assert!([400, 403].contains(&answer.status), "{name}");
        }
    }
    let at_own = host.ask("GET", "/worker/tools", &bearer(&own), "").await;
    assert_eq!(at_own.status, 403);
    let mut twice = signed.clone();
    twice.push(("Host", "evil.example".into()));
    assert!([400, 403].contains(&host.ask("GET", "/api/inbox", &twice, "").await.status));
    let elsewhere = "http://evil.example/api/inbox";
    assert_eq!(host.ask("GET", elsewhere, &signed, "").await.status, 403);
    assert!(host.desk.done().is_empty());

    let worker = bearer(&host.address());
    let tools = host.ask("GET", "/worker/tools", &worker, "").await;
    assert_eq!(tools.status, 200);
    assert_eq!(host.ask("GET", "/api/inbox", &signed, "").await.status, 200);
}

#[tokio::test]
async fn someone_at_another_local_name_is_shown_the_right_one() {
    let dir = tempfile::tempdir().unwrap();
    fs::write(dir.path().join("index.html"), "the page").unwrap();
    let host = Running::start_at(0, Limits::default(), dir.path(), Arc::default());
    let port = host.port;
    let link = format!("http://orchard.localhost:{port}");
    for name in ["localhost", "127.0.0.1", "[::1]"] {
        for path in ["/", "/tasks/42"] {
            let headers = [("Host", format!("{name}:{port}"))];
            let answer = host.ask("GET", path, &headers, "").await;
            assert_eq!(answer.status, 404);
            assert!(
                answer
                    .header("content-type")
                    .unwrap()
                    .starts_with("text/html")
            );
            assert!(answer.body.contains(&link), "{}", answer.body);
            assert!(!answer.body.contains("the page"));
            assert_eq!(answer.header("set-cookie"), None);
        }
    }
    let headers = [("Host", format!("evil.example:{port}"))];
    let answer = host.ask("GET", "/", &headers, "").await;
    assert_eq!(
        (answer.status, answer.refusal().as_str()),
        (403, "forbidden")
    );
}

/// The browser adds the owner's cookie by itself, so each of these has to fail on its own.
#[tokio::test]
async fn another_page_cannot_change_or_read_anything() {
    let host = host();
    let owner = host.sign_in().await;
    let signed = host.signed(&owner);
    let changes = [
        ("Origin", ""),
        ("Origin", "null"),
        ("Origin", "http://evil.example"),
        ("Origin", "http://127.0.0.1:1"),
        ("Origin", &format!("https://{}", own_name(host.port))),
        // Pages of other local servers.
        ("Origin", &format!("http://{}", host.address())),
        ("Origin", &format!("http://localhost:{}", host.port)),
        ("Sec-Fetch-Site", ""),
        ("Sec-Fetch-Site", "cross-site"),
        ("Sec-Fetch-Site", "same-site"),
        ("Sec-Fetch-Site", "none"),
        ("X-Orchard-CSRF", ""),
        ("X-Orchard-CSRF", "0"),
        ("Content-Type", ""),
        ("Content-Type", "text/plain"),
        ("Content-Type", "application/x-www-form-urlencoded"),
        ("Content-Type", "multipart/form-data; boundary=x"),
    ];
    for (name, value) in changes {
        let headers = with(&signed, name, value);
        for path in [BUDGET, "/api/projects"] {
            let refused = host.ask("POST", path, &headers, SET_BUDGET).await;
            let wanted = if name == "Content-Type" { 400 } else { 403 };
            assert_eq!(refused.status, wanted, "{name}: {value}");
            refused.refusal();
        }
        if name != "Content-Type" {
            let refused = host.ask("DELETE", "/api/session", &headers, "").await;
            assert_eq!(refused.status, 403, "{name}: {value}");
        }
        if name != "X-Orchard-CSRF" {
            let code = host.door.new_code();
            let body = format!("{{\"code\":\"{code}\"}}");
            let refused = host.ask("POST", "/api/session", &headers, &body).await;
            assert!([400, 403].contains(&refused.status), "{name}: {value}");
            assert_eq!(refused.header("set-cookie"), None);
        }
    }
    let reads = [
        ("Origin", "http://evil.example"),
        ("Origin", "null"),
        ("Sec-Fetch-Site", "cross-site"),
        ("Sec-Fetch-Site", "same-site"),
    ];
    for (name, value) in reads {
        for path in ["/api/session", "/api/inbox", "/api/events"] {
            let refused = host.ask("GET", path, &with(&signed, name, value), "").await;
            assert_eq!(
                (refused.status, refused.refusal().as_str()),
                (403, "forbidden")
            );
        }
    }
    // A page asks first before it sends such headers. No answer allows it.
    let foreign = with(&signed, "Origin", "http://evil.example");
    let ask = host.ask("OPTIONS", BUDGET, &foreign, "").await;
    assert!(ask.status >= 400 && ask.header("access-control-allow-origin").is_none());
    assert!(host.desk.done().is_empty());
    assert_eq!(host.ask("GET", "/api/inbox", &signed, "").await.status, 200);
}

#[test]
fn the_routes_are_the_ones_in_the_contract() {
    let contract = include_str!("../web/src/api/types.ts");
    let mut promised: Vec<String> = contract
        .lines()
        .filter_map(|line| {
            let mut words = line.strip_prefix(" * ")?.split_whitespace();
            let (method, path) = (words.next()?, words.next()?);
            let path = path
                .split('?')
                .next()
                .filter(|path| path.starts_with("/api/"))?;
            Some(format!("{method} {path}"))
        })
        .collect();
    let owned = routes::<Desk>()
        .into_iter()
        .filter(|r| r.2 != Access::Worker);
    let mut real: Vec<_> = owned
        .map(|(method, path, _)| format!("{method} {}", path.replace('{', ":").replace('}', "")))
        .collect();
    promised.sort_unstable();
    real.sort_unstable();
    assert!(promised.len() > 30, "{promised:?}");
    assert_eq!(real, promised);
}

/// Reads its cases from the router's own list, so a new route is covered from its first day.
#[tokio::test]
async fn no_credential_works_on_the_other_side() {
    let host = host();
    let owner = host.sign_in().await;
    let signed = host.signed(&owner);
    let all = routes::<Desk>();
    assert!(all.iter().any(|route| route.2 == Access::Worker));
    let open = all.iter().filter(|route| route.2 == Access::Anyone);
    let open: Vec<_> = open
        .map(|(method, path, _)| format!("{method} {path}"))
        .collect();
    assert_eq!(open, ["GET /api/session", "POST /api/session"]);
    for (method, path, access) in all {
        let place = format!("{method} {path}");
        let path = path
            .replace("{revision}", "1")
            .replace("{tool}", "get_brief");
        let path = path.replace("{id}", "x") + "?of=c1";
        let ask = async |headers: &[(&'static str, String)]| {
            host.ask(method.as_str(), &path, headers, "{}").await
        };
        let refused = |answer: host::Answer, status, word| {
            assert_eq!(
                (answer.status, answer.refusal().as_str()),
                (status, word),
                "{place}"
            );
        };
        for token in [WORKER, LEAD] {
            let bearer = ("Authorization", format!("Bearer {token}"));
            let alone = vec![("Host", host.address()), bearer.clone()];
            let with_page: Vec<_> = host.page().into_iter().chain([bearer.clone()]).collect();
            let with_owner: Vec<_> = signed.iter().cloned().chain([bearer]).collect();
            if access == Access::Worker {
                refused(ask(&with_page).await, 403, "forbidden");
                refused(ask(&with_owner).await, 403, "forbidden");
            } else {
                refused(ask(&alone).await, 403, "forbidden");
                refused(ask(&with_page).await, 403, "forbidden");
                refused(ask(&with_owner).await, 403, "forbidden");
            }
        }
        let alone_with_cookie = vec![("Host", host.address()), ("Cookie", owner.cookie.clone())];
        // A worker's token in the place of the owner's.
        let name = owner.cookie.split_once('=').unwrap().0;
        let posing = with(&signed, "Cookie", &format!("{name}={WORKER}"));
        match access {
            Access::Worker => {
                refused(ask(&signed).await, 403, "forbidden");
                refused(ask(&alone_with_cookie).await, 403, "forbidden");
                let nobody = vec![("Host", host.address())];
                refused(ask(&nobody).await, 401, "signed_out");
                let as_token = owner.cookie.split_once('=').unwrap().1;
                let bearer = ("Authorization", format!("Bearer {as_token}"));
                refused(ask(&[nobody[0].clone(), bearer]).await, 401, "signed_out");
            }
            Access::Owner => {
                refused(ask(&host.page()).await, 401, "signed_out");
                refused(ask(&posing).await, 401, "signed_out");
            }
            Access::Anyone => {}
        }
    }
    assert!(host.desk.done().is_empty(), "{:?}", host.desk.done());

    // The same requests get through with the right credential, so the refusals meant something.
    for (method, path, access) in routes::<Desk>() {
        if path == "/api/session" || path == "/api/events" {
            continue;
        }
        let path = path
            .replace("{revision}", "1")
            .replace("{tool}", "get_brief");
        let path = path.replace("{id}", "x") + "?of=c1";
        let headers = match access {
            Access::Worker => vec![
                ("Host", host.address()),
                ("Authorization", format!("Bearer {WORKER}")),
                ("Content-Type", "application/json".into()),
            ],
            _ => signed.clone(),
        };
        let answer = host.ask(method.as_str(), &path, &headers, "{}").await;
        assert!(
            ![401, 403, 404].contains(&answer.status),
            "{path} {}",
            answer.body
        );
    }
}

#[tokio::test]
async fn unknown_addresses_and_methods_are_refused_plainly() {
    let host = host();
    let owner = host.sign_in().await;
    let signed = host.signed(&owner);
    for (method, path) in [
        ("GET", "/api"),
        ("GET", "/api/nothing"),
        ("GET", "/api/../api/nothing"),
        ("PUT", "/api/inbox"),
        ("POST", "/api/inbox"),
        ("DELETE", "/worker/tools"),
        ("GET", "/worker/nothing"),
        ("POST", "/"),
    ] {
        let worker = [("Host", host.address())];
        let headers = if path.starts_with("/worker") {
            &worker[..]
        } else {
            &signed
        };
        let answer = host.ask(method, path, headers, "{}").await;
        assert_eq!(answer.refusal(), "not_found", "{method} {path}");
    }
    for path in [
        "/api/tasks/x/design/none",
        "/api/phases/x/log?after=x",
        "/api/phases/x/changes",
        "/api/tasks/%ff",
    ] {
        let answer = host.ask("GET", path, &signed, "").await;
        assert_eq!(
            (answer.status, answer.refusal().as_str()),
            (400, "invalid"),
            "{path}"
        );
    }
    for body in [
        "",
        "{",
        "[]",
        "{}",
        r#"{"requestId":"","budget":"no_limit"}"#,
        r#"{"requestId":"a b","budget":"no_limit"}"#,
        r#"{"requestId":"1","budget":"left"}"#,
        r#"{"requestId":"1","budget":"no_limit","owner":"Someone"}"#,
    ] {
        let answer = host.ask("POST", BUDGET, &signed, body).await;
        assert_eq!(
            (answer.status, answer.refusal().as_str()),
            (400, "invalid"),
            "{body}"
        );
    }
    assert!(host.desk.done().is_empty());
}

#[tokio::test]
async fn no_address_reaches_a_file_outside_the_client() {
    let dir = tempfile::tempdir().unwrap();
    let web = dir.path().join("dist");
    fs::create_dir_all(web.join("assets")).unwrap();
    fs::write(web.join("index.html"), "the page").unwrap();
    fs::write(web.join("assets/app.js"), "the script").unwrap();
    fs::write(dir.path().join("secret.txt"), "private").unwrap();
    std::os::unix::fs::symlink(dir.path().join("secret.txt"), web.join("link.txt")).unwrap();
    std::os::unix::fs::symlink(dir.path(), web.join("up")).unwrap();
    let host = Running::start_at(0, Limits::default(), &web, Arc::default());
    let own = [("Host", own_name(host.port))];
    let get = async |path| host.ask("GET", path, &own, "").await;

    let script = get("/assets/app.js").await;
    assert_eq!((script.status, script.body.as_str()), (200, "the script"));
    assert_eq!(
        script.header("content-type"),
        Some("text/javascript; charset=utf-8")
    );
    for path in ["/", "/tasks/42", "/?x=1", "/index.html"] {
        let page = get(path).await;
        assert_eq!(
            (page.status, page.body.as_str()),
            (200, "the page"),
            "{path}"
        );
    }
    for path in [
        "/../secret.txt",
        "/assets/../../secret.txt",
        "/%2e%2e/secret.txt",
        "/..%2fsecret.txt",
        "/%2e%2e%2fsecret%2etxt",
        "/..\\secret.txt",
        "/%2e%2e",
        "//etc/passwd.txt",
        "/link.txt",
        "/up/secret.txt",
        "/assets/missing.js",
        "/index.html%00.js",
    ] {
        let answer = get(path).await;
        assert!(!answer.body.contains("private"), "{path}");
        assert_eq!(
            (answer.status, answer.refusal().as_str()),
            (404, "not_found"),
            "{path}"
        );
    }
}

#[tokio::test]
async fn large_and_slow_requests_are_cut_off() {
    let limits = Limits {
        body_bytes: 1000,
        receive_time: Duration::from_millis(1000),
        ..Limits::default()
    };
    let host = Running::start(limits);
    let owner = host.sign_in().await;
    let signed = host.signed(&owner);
    let large = format!("{{\"requestId\":\"{}\"}}", "x".repeat(1000));
    let answer = host.ask("POST", BUDGET, &signed, &large).await;
    assert_eq!((answer.status, answer.refusal().as_str()), (413, "invalid"));

    let head = |rest: &str| {
        let mut head = format!("POST {BUDGET} HTTP/1.1\r\nConnection: close\r\n");
        for (name, value) in &signed {
            head += &format!("{name}: {value}\r\n");
        }
        head + rest
    };
    // No length is given, so only counting can notice it.
    let mut chunks = host.connect().await;
    let endless = head("Transfer-Encoding: chunked\r\n\r\n") + "64\r\n";
    let _ = chunks.write_all(endless.as_bytes()).await;
    for _ in 0..30 {
        let chunk = "x".repeat(100) + "\r\n64\r\n";
        if chunks.write_all(chunk.as_bytes()).await.is_err() {
            break;
        }
    }
    assert_eq!(read_answer(&mut chunks).await.status, 413);

    for (sent, status) in [
        (head("Content-Length: 50\r\n\r\n{"), 408),
        (head("X-Slow: "), 0),
    ] {
        let mut slow = host.connect().await;
        slow.write_all(sent.as_bytes()).await.unwrap();
        let since = Instant::now();
        let answer = read_answer(&mut slow).await;
        assert!([status, 408].contains(&answer.status), "{answer:?}");
        assert!(since.elapsed() < Duration::from_secs(8));
    }
    assert!(host.desk.done().is_empty());
    assert_eq!(host.ask("GET", "/api/inbox", &signed, "").await.status, 200);
}

/// An open event stream.
struct Events {
    stream: TcpStream,
    text: String,
}

impl Events {
    async fn open(
        host: &Running,
        headers: &[(&'static str, String)],
        cursor: Option<&str>,
    ) -> Self {
        let mut request = "GET /api/events HTTP/1.1\r\nConnection: close\r\n".to_string();
        for (name, value) in headers {
            request += &format!("{name}: {value}\r\n");
        }
        if let Some(cursor) = cursor {
            request += &format!("Last-Event-ID: {cursor}\r\n");
        }
        let mut stream = host.connect().await;
        stream
            .write_all((request + "\r\n").as_bytes())
            .await
            .unwrap();
        let mut events = Self {
            stream,
            text: String::new(),
        };
        let head = events.until("\r\n\r\n").await;
        assert!(
            head.contains("200 OK") && head.contains("text/event-stream"),
            "{head}"
        );
        events
    }

    async fn until(&mut self, end: &str) -> String {
        loop {
            if let Some(at) = self.text.find(end) {
                let rest = self.text.split_off(at + end.len());
                return std::mem::replace(&mut self.text, rest);
            }
            let mut bytes = [0; 4096];
            let read = timeout(Duration::from_secs(10), self.stream.read(&mut bytes)).await;
            let read = read.expect("nothing arrived").unwrap();
            assert_ne!(read, 0, "the stream ended after {:?}", self.text);
            self.text += std::str::from_utf8(&bytes[..read]).unwrap();
        }
    }

    /// The next event as its cursor and its data. Heartbeats are skipped.
    async fn next(&mut self) -> (String, String) {
        loop {
            let piece = self.until("\n\n").await;
            if let Some(id) = piece.lines().find_map(|line| line.strip_prefix("id: ")) {
                let data = piece.lines().find_map(|line| line.strip_prefix("data: "));
                return (id.into(), data.unwrap().into());
            }
        }
    }

    async fn closes(&mut self) {
        let mut rest = vec![];
        let end = timeout(Duration::from_secs(5), self.stream.read_to_end(&mut rest)).await;
        end.expect("the stream stayed open").unwrap();
    }
}

fn task(id: &str) -> Changed {
    Changed {
        tasks: vec![id.into()],
        projects: vec![],
    }
}

const EVERYTHING: &str = r#"{"tasks":[],"projects":[]}"#;

#[tokio::test]
async fn a_page_follows_changes_and_resumes_where_it_was() {
    let host = host();
    let signed = host.signed(&host.sign_in().await);
    let mut events = Events::open(&host, &signed, None).await;
    let (start, first) = events.next().await;
    assert_eq!(first, EVERYTHING);
    host.feed.changed(task("a"));
    let (cursor, data) = events.next().await;
    assert_eq!(data, r#"{"tasks":["a"],"projects":[]}"#);
    drop(events);

    host.feed.changed(task("b"));
    host.feed.changed(task("c"));
    let mut events = Events::open(&host, &signed, Some(&cursor)).await;
    assert_eq!(
        events.next().await.1,
        r#"{"tasks":["b","c"],"projects":[]}"#
    );
    let mut events = Events::open(&host, &signed, Some(&start)).await;
    assert_eq!(
        events.next().await.1,
        r#"{"tasks":["a","b","c"],"projects":[]}"#
    );
    // From before a restart, or made up.
    let other = Running::start(Limits::default());
    let signed = other.signed(&other.sign_in().await);
    let mut events = Events::open(&other, &signed, Some(&cursor)).await;
    assert_eq!(events.next().await.1, EVERYTHING);
}

#[tokio::test]
async fn event_streams_are_limited_beat_and_end_with_the_session() {
    let host = Running::start(Limits {
        event_streams: 2,
        heartbeat: Duration::from_millis(100),
        ..Limits::default()
    });
    let owner = host.sign_in().await;
    let signed = host.signed(&owner);
    let mut one = Events::open(&host, &signed, None).await;
    let two = Events::open(&host, &signed, None).await;
    let third = host.ask("GET", "/api/events", &signed, "").await;
    assert_eq!((third.status, third.refusal().as_str()), (429, "blocked"));

    // A page that is gone gives its place back.
    drop(two);
    let deadline = Instant::now() + Duration::from_secs(5);
    while host.ask("HEAD", "/api/events", &signed, "").await.status == 429 {
        assert!(Instant::now() < deadline);
        sleep(Duration::from_millis(50)).await;
    }
    one.next().await;
    one.until("event: ping\ndata: {}\n\n").await;
    one.until("event: ping\ndata: {}\n\n").await;

    let other = host.signed(&host.sign_in().await);
    host.ask("DELETE", "/api/session", &signed, "").await;
    one.closes().await;
    assert_eq!(host.ask("GET", "/api/inbox", &other, "").await.status, 200);
}

/// `orchard serve` as a real process.
struct Serve {
    child: Child,
    lines: Lines<BufReader<ChildStdout>>,
}

impl Serve {
    fn start(data: &Path, more: &[&str]) -> Self {
        let mut child = Command::new(env!("CARGO_BIN_EXE_orchard"))
            .args(["serve", "--port", "0", "--data"])
            .arg(data)
            .args(more)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true)
            .spawn()
            .unwrap();
        Self {
            lines: BufReader::new(child.stdout.take().unwrap()).lines(),
            child,
        }
    }

    async fn line_with(&mut self, part: &str) -> String {
        loop {
            let line = timeout(Duration::from_secs(20), self.lines.next_line()).await;
            let line = line.expect("no output").unwrap().expect("it ended");
            if line.contains(part) {
                return line;
            }
        }
    }

    /// Where it runs and the code in the link.
    async fn link(&mut self) -> (u16, String) {
        let line = self.line_with("Sign in: http://orchard.localhost:").await;
        let (address, code) = line.split_once("/#code=").unwrap();
        (
            address.rsplit_once(':').unwrap().1.parse().unwrap(),
            code.into(),
        )
    }

    async fn refused(mut self) -> String {
        let status = timeout(Duration::from_secs(20), self.child.wait()).await;
        assert_eq!(status.expect("it runs").unwrap().code(), Some(1));
        let mut errors = String::new();
        let mut stderr = self.child.stderr.take().unwrap();
        stderr.read_to_string(&mut errors).await.unwrap();
        errors
    }
}

async fn sign_in_at(port: u16, code: &str) -> u16 {
    let body = format!("{{\"code\":\"{code}\"}}");
    let mut stream = TcpStream::connect(("127.0.0.1", port)).await.unwrap();
    let request = format!(
        "POST /api/session HTTP/1.1\r\nHost: orchard.localhost:{port}\r\n\
         Origin: http://orchard.localhost:{port}\r\nSec-Fetch-Site: same-origin\r\nContent-Type: application/json\r\nConnection: close\
         \r\nContent-Length: {}\r\n\r\n{body}",
        body.len()
    );
    stream.write_all(request.as_bytes()).await.unwrap();
    read_answer(&mut stream).await.status
}

#[tokio::test]
async fn the_program_shows_links_only_where_it_may_and_keeps_no_code() {
    let dir = tempfile::tempdir().unwrap();
    let data = dir.path().join("orchard");
    let mut serve = Serve::start(&data, &["--print-link"]);
    let (port, first) = serve.link().await;
    assert_eq!(first.len(), 32);
    serve
        .child
        .stdin
        .as_mut()
        .unwrap()
        .write_all(b"\n")
        .await
        .unwrap();
    let (_, second) = serve.link().await;
    assert_ne!(first, second);
    assert_eq!(sign_in_at(port, &first).await, 401);
    assert_eq!(sign_in_at(port, &second).await, 200);
    for entry in fs::read_dir(&data).unwrap() {
        let text = fs::read_to_string(entry.unwrap().path()).unwrap();
        assert!(!text.contains(&first) && !text.contains(&second));
    }

    let another = Serve::start(&data, &["--print-link"]).refused().await;
    assert!(
        another.contains("Another Orchard already runs"),
        "{another}"
    );
    serve.child.kill().await.unwrap();

    let mut quiet = Serve::start(&data, &[]);
    quiet.line_with("It keeps its data in").await;
    let mut stderr = BufReader::new(quiet.child.stderr.take().unwrap()).lines();
    let why = timeout(Duration::from_secs(5), stderr.next_line()).await;
    let why = why.expect("it does not explain itself").unwrap().unwrap();
    assert!(why.contains("--print-link"), "{why}");
    quiet
        .child
        .stdin
        .as_mut()
        .unwrap()
        .write_all(b"\n\n")
        .await
        .unwrap();
    let more = timeout(Duration::from_millis(500), quiet.lines.next_line()).await;
    assert!(more.is_err(), "{more:?}");
}

#[tokio::test]
async fn the_program_refuses_a_data_folder_that_is_not_private() {
    let dir = tempfile::tempdir().unwrap();
    fs::set_permissions(dir.path(), fs::Permissions::from_mode(0o755)).unwrap();
    let open = Serve::start(dir.path(), &["--print-link"]).refused().await;
    assert!(open.contains("Other people on this computer"), "{open}");
    let here = Path::new(env!("CARGO_MANIFEST_DIR")).join("no-data-here");
    let inside = Serve::start(&here, &["--print-link"]).refused().await;
    assert!(inside.contains("inside the repository"), "{inside}");
    assert!(!here.exists());
}

fn settings(port: u16) -> Settings {
    Settings {
        port,
        owner: "Drew".into(),
        files: Files::read(Path::new("/nowhere")).unwrap(),
        limits: Limits::default(),
        key: HostKey::new(),
    }
}

/// A browser may use either address for Orchard's name, so neither may belong to someone else.
#[tokio::test]
async fn the_host_has_both_local_addresses_or_does_not_start() {
    let host = host();
    for address in ["127.0.0.1", "::1"] {
        let mut stream = TcpStream::connect((address, host.port)).await.unwrap();
        let request = format!(
            "GET /api/session HTTP/1.1\r\nHost: {}\r\nConnection: close\r\n\r\n",
            own_name(host.port)
        );
        stream.write_all(request.as_bytes()).await.unwrap();
        assert_eq!(read_answer(&mut stream).await.status, 200, "{address}");
    }
    for address in ["127.0.0.1", "::1"] {
        let other = TcpListener::bind((address, 0)).await.unwrap();
        let port = other.local_addr().unwrap().port();
        let bound = Host::bind(settings(port), Arc::<Desk>::default()).await;
        let error = bound.err().expect("it started").to_string();
        assert!(
            error.contains(address) && error.contains("--port"),
            "{error}"
        );
    }
}

async fn until_a_change_arrives(desk: &Desk) {
    let deadline = Instant::now() + Duration::from_secs(20);
    while desk.calls.lock().unwrap().is_empty() {
        assert!(Instant::now() < deadline, "no change arrived");
        sleep(Duration::from_millis(10)).await;
    }
}

fn budget_request(signed: &[(&str, String)]) -> String {
    let mut request = format!("POST {BUDGET} HTTP/1.1\r\n");
    for (name, value) in signed {
        request += &format!("{name}: {value}\r\n");
    }
    request += &format!("Content-Length: {}\r\n\r\n{SET_BUDGET}", SET_BUDGET.len());
    request
}

#[tokio::test(flavor = "multi_thread")]
async fn stopping_ends_streams_and_finishes_changes() {
    let mut host = host();
    *host.desk.slow.lock().unwrap() = Duration::from_millis(700);
    let signed = host.signed(&host.sign_in().await);
    let mut events = Events::open(&host, &signed, None).await;
    let mut idle = host.connect().await;
    let request = budget_request(&signed);
    let mut change = host.connect().await;
    change.write_all(request.as_bytes()).await.unwrap();
    until_a_change_arrives(&host.desk).await;
    // The client of this one leaves, and its change still counts.
    let mut left = host.connect().await;
    left.write_all(request.replace("tap-1", "tap-2").as_bytes())
        .await
        .unwrap();
    while host.desk.calls.lock().unwrap().len() < 2 {
        sleep(Duration::from_millis(5)).await;
    }
    drop(left);

    host.tell_to_stop();
    events.closes().await;
    let answer = read_answer(&mut change).await;
    assert_eq!(
        (answer.status, answer.refusal().as_str()),
        (409, "outdated")
    );
    assert_eq!(read_answer(&mut idle).await.status, 0);
    assert!(host.stopped());
    let mut done = host.desk.done();
    done.sort_unstable();
    assert_eq!(done, ["Drew budget a tap-1", "Drew budget a tap-2"]);
    for address in ["127.0.0.1", "::1"] {
        let late = TcpStream::connect((address, host.port)).await;
        assert!(late.is_err(), "{address} still listens");
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn stopping_does_not_wait_forever() {
    let mut host = Running::start(Limits {
        last_changes: Duration::from_millis(300),
        ..Limits::default()
    });
    *host.desk.slow.lock().unwrap() = Duration::from_secs(60);
    let signed = host.signed(&host.sign_in().await);
    let mut change = host.connect().await;
    let request = budget_request(&signed);
    change.write_all(request.as_bytes()).await.unwrap();
    until_a_change_arrives(&host.desk).await;
    let since = Instant::now();
    host.tell_to_stop();
    assert!(!host.stopped());
    assert!(since.elapsed() < Duration::from_secs(10));
}

#[tokio::test]
async fn the_program_stops_when_it_is_told_to() {
    let dir = tempfile::tempdir().unwrap();
    for signal in ["INT", "TERM"] {
        // The folder is free again each time.
        let mut serve = Serve::start(&dir.path().join("orchard"), &["--print-link"]);
        serve.link().await;
        let id = serve.child.id().unwrap().to_string();
        let sent = Command::new("kill").args(["-s", signal, &id]).status();
        assert!(sent.await.unwrap().success());
        let status = timeout(Duration::from_secs(10), serve.child.wait()).await;
        assert_eq!(
            status.expect("it runs on").unwrap().code(),
            Some(0),
            "{signal}"
        );
    }
}
