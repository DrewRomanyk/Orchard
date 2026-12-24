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
    /// What the commands of an answer do. The stand-in for Claude Code needs none.
    commands: Arc<Mutex<Vec<String>>>,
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
        let commands = Arc::<Mutex<Vec<String>>>::default();
        let (all, next) = (asked.clone(), commands.clone());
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
                let mut body = vec![0; one.header("content-length").parse().unwrap_or(0)];
                stream.read_exact(&mut body).unwrap();
                one.body = serde_json::from_slice(&body).unwrap_or_default();
                let mut all = all.lock().unwrap();
                let token = one.header("authorization").to_owned();
                let used = all.iter().filter(|a| a.header("authorization") == token);
                one.answered = if used.count() < 2 { 200 } else { 401 };
                let (kind, said) = match one.body["stream"] == true && one.answered == 200 {
                    true => (
                        "text/event-stream",
                        stream_of(&one.body, &next.lock().unwrap()),
                    ),
                    false => ("application/json", "{}".into()),
                };
                let answer = format!(
                    "HTTP/1.1 {} So\r\nContent-Type: {kind}\r\nConnection: close\r\n\
                     Content-Length: {}\r\n\r\n{said}",
                    one.answered,
                    said.len()
                );
                all.push(one);
                // Whoever asked may be gone already.
                let _ = stream.get_mut().write_all(answer.as_bytes());
            }
        });
        Self {
            address,
            asked,
            commands,
        }
    }

    fn asked(&self) -> Vec<Asked> {
        self.asked.lock().unwrap().clone()
    }
}

/// An answer in Anthropic's format: the next of the commands, or a last word after all of them.
fn stream_of(body: &Value, commands: &[String]) -> String {
    let messages = body["messages"].as_array().into_iter().flatten();
    let parts = messages.filter_map(|one| one["content"].as_array());
    let done = parts.flatten().filter(|one| one["type"] == "tool_result");
    let done = done.count();
    let (block, delta, why) = match commands.get(done) {
        Some(command) => (
            json!({ "type": "tool_use", "id": format!("toolu_{done}"), "name": "Bash", "input": {} }),
            json!({ "type": "input_json_delta",
                "partial_json": json!({ "command": command }).to_string() }),
            "tool_use",
        ),
        None => (
            json!({ "type": "text", "text": "" }),
            json!({ "type": "text_delta", "text": "All done" }),
            "end_turn",
        ),
    };
    let usage = json!({ "input_tokens": 1, "output_tokens": 1 });
    let events = [
        json!({ "type": "message_start", "message": { "id": "msg_1", "type": "message",
            "role": "assistant", "model": body["model"], "content": [], "stop_reason": null,
            "stop_sequence": null, "usage": usage } }),
        json!({ "type": "content_block_start", "index": 0, "content_block": block }),
        json!({ "type": "content_block_delta", "index": 0, "delta": delta }),
        json!({ "type": "content_block_stop", "index": 0 }),
        json!({ "type": "message_delta", "usage": usage,
            "delta": { "stop_reason": why, "stop_sequence": null } }),
        json!({ "type": "message_stop" }),
    ];
    let lines = events.map(|event| format!("event: {}\ndata: {event}\n\n", text(&event["type"])));
    lines.concat()
}

/// What Orchard uses of Claude Code 2.1.357, as it was measured: where it goes, its helper through a
/// shell, both headers with the token, and the helper again after a 401. It asks four times.
const CLAUDE: &str = r#"#!/usr/bin/env python3
import json, os, subprocess, sys, urllib.request, urllib.error
args, env = sys.argv[1:], os.environ
if args == ["--version"]:
    print("2.1.357 (Claude Code)"); sys.exit()
if args[:2] == ["auth", "status"]:
    # The real one then contacts its maker.
    if env.get("CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC") != "1":
        open(os.path.dirname(os.path.abspath(__file__)) + "/loud", "w")
    if "--text" in args:
        place = env.get("ANTHROPIC_BASE_URL")
        print("Anthropic base URL: " + place if place else "Login method: Claude Max account")
    else:
        print('{"loggedIn": true, "authMethod": "claude.ai", "email": "a@b.example", "orgId": "o"}')
    sys.exit()
here = os.path.dirname(os.path.abspath(__file__))
settings = json.load(open(args[args.index("--settings") + 1]))
json.dump({"args": args, "env": dict(env), "helper": settings["apiKeyHelper"], "left": os.listdir(env["CLAUDE_CONFIG_DIR"])},
          open(here + "/seen", "w"))
def fresh():
    asked = subprocess.run(["/bin/sh", "-c", settings["apiKeyHelper"]], capture_output=True, text=True)
    open(here + "/helper", "a").write(f"{asked.returncode} {asked.stderr}\n")
    if asked.returncode:
        print(json.dumps({"type": "result", "subtype": "success", "is_error": True,
                          "result": "Your apiKeyHelper script is failing · This usually means …"}))
        sys.exit(1)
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
    assert!(!place.path("tools/loud").exists());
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
        "echo >> '{0}'; [ $(wc -l < '{0}') -lt 3 ] || exit 8; echo $(echo made-up)",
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
    let end = "This account's token was missing or refused. Claude Code got no token.";
    assert!(log.contains(end), "{log}");
    let helper = fs::read_to_string(place.path("tools/helper")).unwrap();
    let said: Vec<_> = helper.lines().filter(|line| !line.is_empty()).collect();
    assert_eq!(said, ["0 ", "1 Orchard has no token for this run."]);
    host.stop();
}

#[test]
fn a_run_that_ended_while_its_command_works_gets_no_token() {
    let (place, gateway) = (Place::lasting(), Gateway::open());
    install(&place);
    let (runs, go) = (place.path("token-runs"), place.path("go"));
    let script = format!(
        "echo >> '{0}'; while [ $(wc -l < '{0}') -gt 1 ] && [ ! -e '{1}' ]; do sleep 0.1; done; \
         echo $(echo made-up-token)",
        runs.display(),
        go.display()
    );
    keep(&place, &gateway.address, &script);
    let host = Orchard::start(&place);
    let account = ready(&host);
    let project = host.add_project(&place);
    let task = host.add_task(&project, "Quiet hours");
    let (path, mut body) = start(&host.task(&task), "Implement");
    host.choose(&mut body, text(&account["id"]));
    host.tap(&path, &body);
    let asked = || fs::read_to_string(&runs).unwrap_or_default().len();
    wait_for(|| asked() == 2);

    // The helper of the run, from outside of it, so that a stop does not end it.
    let seen = fs::read_to_string(place.path("tools/seen")).unwrap();
    let helper = text(&serde_json::from_str::<Value>(&seen).unwrap()["helper"]).to_owned();
    let run = helper.split('\'').rfind(|word| word.contains('/')).unwrap();
    let copy = place.data().join("private/copy-of-the-run");
    fs::copy(run, &copy).unwrap();
    let helper = helper.replace(run, copy.to_str().unwrap());
    let helper = || {
        let mut sh = std::process::Command::new("/bin/sh");
        sh.args(["-c", &helper]).output().unwrap()
    };
    let late = thread::scope(|scope| {
        let late = scope.spawn(helper);
        thread::sleep(std::time::Duration::from_secs(1));
        let working = host.task(&task);
        let working = phase(&working, "Implement");
        let stop = json!({ "generation": working["run"]["generation"] });
        host.tap(&format!("/api/phases/{}/stop", text(&working["id"])), &stop);
        assert!(!late.is_finished(), "its command still works");
        fs::write(&go, "").unwrap();
        late.join().unwrap()
    });
    let said = String::from_utf8_lossy(&late.stderr).into_owned();
    assert!(!late.status.success() && late.stdout.is_empty(), "{late:?}");
    assert!(
        said.contains("Orchard has no token for this run."),
        "{said}"
    );
    host.stop();
}

fn wait_for(is_there: impl Fn() -> bool) {
    for _ in 0..400 {
        if is_there() {
            return;
        }
        thread::sleep(std::time::Duration::from_millis(50));
    }
    panic!("it never came")
}

#[test]
fn a_host_that_closes_leaves_no_command_for_a_token_behind() {
    let (place, gateway) = (Place::lasting(), Gateway::open());
    install(&place);
    let began = place.path("began");
    let script = format!("echo > '{}'; sleep 40; echo $(true)", began.display());
    keep(&place, &gateway.address, &script);
    let host = Orchard::start(&place);
    let account = ready(&host);
    let project = host.add_project(&place);
    let task = host.add_task(&project, "Quiet hours");
    let (path, mut body) = start(&host.task(&task), "Implement");
    host.choose(&mut body, text(&account["id"]));
    host.tap(&path, &body);
    wait_for(|| began.exists());
    let closes = std::time::Instant::now();
    host.stop();
    assert!(closes.elapsed().as_secs() < 8);
    let left = place.processes(&[]);
    assert!(left.is_empty(), "{left:?}");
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

/// With the real Claude Code, in a network where every address in the world is this test. Its folder,
/// and the one of `socat` that its sandbox needs, have to be in `PATH`. No account is used: the home
/// folder is an empty one, and the owner's settings and sign-ins are covered.
#[test]
#[ignore = "needs Claude Code"]
#[cfg(target_os = "linux")]
fn the_real_claude_code_asks_only_the_gateway() {
    if !real::is_apart("the_real_claude_code_asks_only_the_gateway") {
        return;
    }
    let elsewhere = real::everywhere();
    let (place, gateway) = (Place::lasting(), Gateway::open());
    fs::create_dir_all(place.path("tools")).unwrap();
    for name in ["claude", "socat"] {
        std::os::unix::fs::symlink(real::find(name), place.path("tools").join(name)).unwrap();
    }
    keep(&place, &gateway.address, &counts(&place));
    let commands = [
        "echo made > here.txt",
        "cat here.txt",
        "env",
        "echo $((40 + 2))",
    ];
    *gateway.commands.lock().unwrap() = commands.map(Into::into).into();
    let host = Orchard::start(&place);
    let account = ready(&host);
    assert_eq!(account["available"], true, "{account:#}");
    let log = work(&host, &place, text(&account["id"]));
    host.stop();

    let asked = gateway.asked();
    let seen = || elsewhere.lock().unwrap().clone();
    assert_eq!(seen(), [""; 0]);
    // That would have been noticed.
    drop(std::net::TcpStream::connect("203.0.113.1:443").unwrap());
    thread::sleep(std::time::Duration::from_millis(300));
    assert_eq!(seen(), ["203.0.113.1:443: "]);

    assert!(asked.iter().any(|one| one.answered == 401));
    assert!(
        log.contains("All done"),
        "it went on with a new token\n{log}"
    );
    let last = asked.last().unwrap().body["messages"].to_string();
    for said in ["\"made\"", "PATH=", "\"42\""] {
        assert!(last.contains(said), "its commands ran\n{last}");
    }
    for one in &asked {
        assert!(one.path.starts_with("/anthropic/v1/messages"), "{one:?}");
        assert_eq!(one.body["model"], "main.models.opus");
        assert_eq!(one.header("x-team"), "bells");
        // Its commands see no token.
        assert!(!one.body.to_string().contains("made-up-token"));
    }
    assert_eq!(holding(&place.path(""), "made-up-token"), [""; 0]);
}

#[cfg(target_os = "linux")]
mod real {
    use std::{
        env,
        io::Read,
        net::{TcpListener, UdpSocket},
        path::PathBuf,
        process::Command,
        sync::{Arc, Mutex},
        thread,
        time::Duration,
    };

    const APART: &str = "ORCHARD_TEST_APART";

    pub fn find(name: &str) -> PathBuf {
        let path = env::var_os("PATH").unwrap();
        let mut all = env::split_paths(&path).map(|folder| folder.join(name));
        let found = all.find(|program| program.is_file());
        found.unwrap_or_else(|| panic!("{name} is not in PATH"))
    }

    /// Whether this is the inner one, which does the work in a network of its own.
    pub fn is_apart(test: &str) -> bool {
        if env::var_os(APART).is_some() {
            return true;
        }
        let new = tempfile::tempdir_in(env::home_dir().unwrap().join(".cache")).unwrap();
        // Every address leads back here, and so does every name.
        let script = r#"set -e
            ip link set lo up
            ip route add local 0.0.0.0/0 dev lo
            echo nameserver 127.0.0.1 > "$NEW/names"
            mount --bind "$NEW/names" "$(readlink -f /etc/resolv.conf)"
            for own in .claude .codex; do
                if [ -d "$HOME/$own" ]; then mount -t tmpfs none "$HOME/$own"; fi
            done
            if [ -f "$HOME/.claude.json" ]; then mount --bind /dev/null "$HOME/.claude.json"; fi
            # A short name, because the sandbox of Claude Code makes sockets below it.
            mount --bind "$NEW" /srv
            HOME=/srv; export HOME
            exec "$@""#;
        let done = Command::new("unshare")
            .args(["--user", "--map-root-user", "--net", "--mount"])
            .args(["sh", "-c", script, "apart"])
            .arg(env::current_exe().unwrap())
            .args(["--ignored", "--exact", test, "--nocapture"])
            .env("NEW", new.path())
            .env(APART, "1")
            .status()
            .unwrap();
        assert!(done.success());
        false
    }

    /// Everything that is asked of any other address, and each name that is looked up.
    pub fn everywhere() -> Arc<Mutex<Vec<String>>> {
        let seen = Arc::<Mutex<Vec<String>>>::default();
        for port in [80, 443] {
            let (seen, all) = (seen.clone(), TcpListener::bind(("0.0.0.0", port)).unwrap());
            thread::spawn(move || {
                for stream in all.incoming() {
                    let mut stream = stream.unwrap();
                    let _ = stream.set_read_timeout(Some(Duration::from_secs(1)));
                    let mut start = [0; 300];
                    let read = stream.read(&mut start).unwrap_or(0);
                    let start = String::from_utf8_lossy(&start[..read]).into_owned();
                    let place = stream.local_addr().unwrap();
                    seen.lock().unwrap().push(format!("{place}: {start}"));
                }
            });
        }
        let (all, names) = (seen.clone(), UdpSocket::bind("127.0.0.1:53").unwrap());
        thread::spawn(move || {
            let mut question = [0; 600];
            while let Ok((read, who)) = names.recv_from(&mut question) {
                let name = String::from_utf8_lossy(&question[12..read]).into_owned();
                all.lock().unwrap().push(format!("name: {name:?}"));
                // One address of the documentation, so that the next step is seen as well.
                let end = 12 + question[12..read].iter().position(|b| *b == 0).unwrap() + 5;
                let is_plain = question[end - 3] == 1;
                let mut answer = question[..2].to_vec();
                answer.extend([0x81, 0x80, 0, 1, 0, is_plain.into(), 0, 0, 0, 0]);
                answer.extend(&question[12..end]);
                if is_plain {
                    answer.extend([0xc0, 12, 0, 1, 0, 1, 0, 0, 0, 1, 0, 4, 192, 0, 2, 1]);
                }
                let _ = names.send_to(&answer, who);
            }
        });
        seen
    }
}
