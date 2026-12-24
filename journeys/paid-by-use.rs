//! Work on an account that is paid by use: the gateway, the token and what is never written down.
//! The gateway and Claude Code are stand-ins, and everything between them is real.

mod program;

use std::{
    fs,
    io::{BufRead, BufReader, Read, Write},
    net::TcpListener,
    os::unix::fs::PermissionsExt,
    path::Path,
    sync::{Arc, Mutex},
    thread,
};

use program::{Orchard, Place, phase, start, text};
use serde_json::{Value, json};

/// Takes only the newest token, and each for two requests. Remembers everything.
struct Gateway {
    address: String,
    asked: Arc<Mutex<Vec<Asked>>>,
}

#[derive(Clone, Debug)]
struct Asked {
    path: String,
    headers: String,
    body: Value,
    answered: u16,
}

impl Asked {
    fn header(&self, name: &str) -> &str {
        let mut lines = self
            .headers
            .lines()
            .filter_map(|line| line.split_once(": "));
        lines
            .find(|(known, _)| known.eq_ignore_ascii_case(name))
            .map_or("", |(_, value)| value)
    }
}

impl Gateway {
    fn open() -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = format!("http://{}/anthropic", listener.local_addr().unwrap());
        let asked = Arc::<Mutex<Vec<Asked>>>::default();
        let all = asked.clone();
        thread::spawn(move || {
            for stream in listener.incoming() {
                let mut stream = BufReader::new(stream.unwrap());
                let mut head = String::new();
                while !head.ends_with("\r\n\r\n") && stream.read_line(&mut head).unwrap() > 0 {}
                let (first, headers) = head.split_once("\r\n").unwrap();
                let mut one = Asked {
                    path: first.split(' ').nth(1).unwrap().into(),
                    headers: headers.into(),
                    body: Value::Null,
                    answered: 200,
                };
                let mut body = vec![0; one.header("content-length").parse().unwrap()];
                stream.read_exact(&mut body).unwrap();
                one.body = serde_json::from_slice(&body).unwrap();
                let mut all = all.lock().unwrap();
                let token = one.header("authorization").to_owned();
                let used = all.iter().filter(|a| a.header("authorization") == token);
                one.answered = if used.count() < 2 { 200 } else { 401 };
                let status = one.answered;
                all.push(one);
                let answer = "HTTP/1.1 {status} So\r\nContent-Length: 2\r\n\r\n{}";
                let answer = answer.replace("{status}", &status.to_string());
                stream.get_mut().write_all(answer.as_bytes()).unwrap();
            }
        });
        Self { address, asked }
    }

    fn asked(&self) -> Vec<Asked> {
        self.asked.lock().unwrap().clone()
    }
}

/// What Orchard uses of Claude Code 2.1.357, as it was measured: where it goes, its helper through a
/// shell, both headers with the token, and the helper again after a 401. It asks four times.
const CLAUDE: &str = r#"#!/usr/bin/env python3
import json, os, subprocess, sys, urllib.request, urllib.error
args, env = sys.argv[1:], os.environ
if args == ["--version"]:
    print("2.1.357 (Claude Code)"); sys.exit()
if args[:2] == ["auth", "status"]:
    if "--text" in args:
        place = env.get("ANTHROPIC_BASE_URL")
        print("Anthropic base URL: " + place if place else "Login method: Claude Max account")
    else:
        print('{"loggedIn": true, "authMethod": "claude.ai", "email": "a@b.example", "orgId": "o"}')
    sys.exit()
here = os.path.dirname(os.path.abspath(__file__))
settings = json.load(open(args[args.index("--settings") + 1]))
json.dump({"args": args, "env": dict(env), "left": os.listdir(env["CLAUDE_CONFIG_DIR"])},
          open(here + "/seen", "w"))
def fresh():
    asked = subprocess.run(["/bin/sh", "-c", settings["apiKeyHelper"]], capture_output=True, text=True)
    open(here + "/helper", "a").write(f"{asked.returncode} {asked.stderr}\n")
    if asked.returncode:
        print(json.dumps({"type": "result", "subtype": "success", "is_error": True,
                          "result": "Failed to authenticate"})); sys.exit(1)
    return asked.stdout.strip()
def ask(token, model):
    more = [line.split(": ", 1) for line in env.get("ANTHROPIC_CUSTOM_HEADERS", "").splitlines()]
    request = urllib.request.Request(env["ANTHROPIC_BASE_URL"] + "/v1/messages",
        json.dumps({"model": model}).encode(),
        {"Authorization": "Bearer " + token, "x-api-key": token, **dict(more)})
    try:
        return urllib.request.build_opener(urllib.request.ProxyHandler({})).open(request).status
    except urllib.error.HTTPError as error:
        return error.code
token = fresh()
for model in [args[args.index("--model") + 1], env["ANTHROPIC_DEFAULT_HAIKU_MODEL"]] * 2:
    if ask(token, model) == 401:
        token = fresh()
        ask(token, model)
print(json.dumps({"type": "result", "subtype": "success", "is_error": False, "result": "Done"}))
# cmd-shim-target=/usr/bin/true
"#;

fn install(place: &Place) {
    let tools = place.path("tools");
    fs::create_dir_all(&tools).unwrap();
    let claude = tools.join("claude");
    fs::write(&claude, CLAUDE).unwrap();
    fs::set_permissions(claude, fs::Permissions::from_mode(0o755)).unwrap();
}

/// As `orchard account add` writes it. Its own tests are beside it, because it needs a terminal.
fn keep(place: &Place, address: &str, script: &str) {
    let private = place.data().join("private");
    fs::create_dir_all(&private).unwrap();
    for folder in [place.data(), private.clone()] {
        fs::set_permissions(folder, fs::Permissions::from_mode(0o700)).unwrap();
    }
    let accounts = json!([{
        "name": "Work",
        "program": "claude",
        "address": address,
        "models": ["main.models.opus", "main.models.small"],
        "headers": { "x-mode": "coding", "x-team": "bells" },
        "command": ["sh", "-c", script],
    }]);
    let file = private.join("accounts.json");
    fs::write(&file, accounts.to_string()).unwrap();
    fs::set_permissions(file, fs::Permissions::from_mode(0o600)).unwrap();
}

/// A new token each time. It is never in one piece, so a search for it finds only what leaked.
fn counts(place: &Place) -> String {
    let runs = place.path("token-runs");
    format!(
        "echo >> '{0}'; echo made-up-tok\"\"en-$(wc -l < '{0}')",
        runs.display()
    )
}

fn ready(host: &Orchard) -> Value {
    for _ in 0..200 {
        let known = host.get("/api/accounts");
        let known = known.as_array().unwrap().iter();
        let work = known.clone().find(|one| one["name"] == "Work").unwrap();
        if work.get("asking").is_none() {
            return work.clone();
        }
        thread::sleep(std::time::Duration::from_millis(50));
    }
    panic!("nobody knows whether the account can be used")
}

/// Starts a phase on the account, and gives back its log once the run is over.
fn work(host: &Orchard, place: &Place, account: &str) -> String {
    let project = host.add_project(place);
    let task = host.add_task(&project, "Quiet hours");
    let (path, mut body) = start(&host.task(&task), "Implement");
    host.choose(&mut body, account);
    host.tap(&path, &body);
    let is_over = |phase: &Value| {
        let status = text(&phase["status"]);
        status != "working" && status != "ready"
    };
    let after = host.until(&task, "Implement", is_over);
    host.log_text(phase(&after, "Implement"))
}

/// Every file below this folder that holds the text.
fn holding(folder: &Path, text: &str) -> Vec<String> {
    let mut found = Vec::new();
    for entry in fs::read_dir(folder).unwrap() {
        let path = entry.unwrap().path();
        if path.is_dir() && !path.is_symlink() {
            found.extend(holding(&path, text));
        } else if let Ok(bytes) = fs::read(&path)
            && bytes
                .windows(text.len())
                .any(|part| part == text.as_bytes())
        {
            found.push(path.display().to_string());
        }
    }
    found
}

#[test]
fn a_run_reaches_only_the_gateway_and_its_token_is_written_nowhere() {
    let (place, gateway) = (Place::lasting(), Gateway::open());
    install(&place);
    keep(&place, &gateway.address, &counts(&place));
    let host = Orchard::start(&place);
    let account = ready(&host);
    assert_eq!(account["available"], true, "{account:#}");
    assert_eq!(account["starts"], "ask");
    let (pays, reach) = (text(&account["pays"]), text(&account["reach"]));
    assert!(pays.contains("main.models.opus") && pays.contains(&gateway.address));
    assert!(reach.contains(&gateway.address));
    let log = work(&host, &place, text(&account["id"]));

    let asked = gateway.asked();
    let answers: Vec<_> = asked.iter().map(|one| one.answered).collect();
    assert_eq!(
        answers,
        [200, 200, 401, 200, 200],
        "a new token went on\n{log}"
    );
    for one in &asked {
        assert_eq!(one.path, "/anthropic/v1/messages");
        // Also for the small work on the side.
        assert_eq!(one.body["model"], "main.models.opus");
        assert_eq!(
            (one.header("x-mode"), one.header("x-team")),
            ("coding", "bells")
        );
        let bearer = format!("Bearer {}", one.header("x-api-key"));
        assert_eq!(one.header("authorization"), bearer);
    }
    assert_ne!(asked[2].header("x-api-key"), asked[3].header("x-api-key"));

    let seen = fs::read_to_string(place.path("tools/seen")).unwrap();
    let seen: Value = serde_json::from_str(&seen).unwrap();
    assert_eq!(seen["left"], json!([]), "nothing of the owner's setup");
    assert_eq!(seen["env"].get("ANTHROPIC_API_KEY"), None);
    host.stop();
    for (name, secret) in [("a token", "made-up-token"), ("one in the log", "Bearer ")] {
        let found = holding(&place.data(), secret);
        assert_eq!(found, [""; 0], "{name}");
    }
    assert!(!seen.to_string().contains("made-up-token"));
    assert!(!log.contains("made-up-token"));
}

#[test]
fn a_command_that_gives_no_token_is_said_before_and_during_the_work() {
    let (place, gateway) = (Place::lasting(), Gateway::open());
    install(&place);
    keep(&place, &gateway.address, "echo secret-words >&2; exit 7");
    let host = Orchard::start(&place);
    let account = ready(&host);
    let log = work(&host, &place, text(&account["id"]));
    let why = "The command for the token failed (code 7). Run it in a terminal.";
    assert!(log.contains(&format!("It could not start. {why}")), "{log}");
    assert!(!place.path("tools/seen").exists(), "no agent began");
    assert_eq!(gateway.asked().len(), 0);
    host.stop();

    // Now only the second and third one of a run fail.
    let place = Place::lasting();
    install(&place);
    let runs = place.path("token-runs");
    let script = format!(
        "echo >> '{0}'; [ $(wc -l < '{0}') -lt 3 ] || exit 8; echo made-up",
        runs.display()
    );
    keep(&place, &gateway.address, &script);
    let host = Orchard::start(&place);
    let account = ready(&host);
    let log = work(&host, &place, text(&account["id"]));
    assert!(
        log.contains("The command for the token failed (code 8)."),
        "{log}"
    );
    let helper = fs::read_to_string(place.path("tools/helper")).unwrap();
    let said: Vec<_> = helper.lines().filter(|line| !line.is_empty()).collect();
    assert_eq!(said, ["0 ", "1 Orchard has no token for this run."]);
    host.stop();
}

#[test]
fn accounts_that_do_not_fit_take_no_other_away() {
    let place = Place::lasting();
    install(&place);
    keep(&place, "http://gateway.example", "true");
    let host = Orchard::start(&place);
    let known = host.get("/api/accounts");
    let names: Vec<_> = known
        .as_array()
        .unwrap()
        .iter()
        .map(|a| text(&a["name"]))
        .collect();
    assert!(
        names.contains(&"Claude Code") && !names.contains(&"Work"),
        "{names:?}"
    );
    host.stop();
}
