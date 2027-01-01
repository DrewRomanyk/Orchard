// Guards room, leaves, rights, tap: a token goes to the gateway that was confirmed and is never written down
// Runs with: room, accounts
// In Orchard: no, A local port
//! Work on an account that is paid by use: the gateway, the token and what is never written down.
//! The gateway and Claude Code are stand-ins, and everything between them is real.

#[cfg(target_os = "linux")]
#[path = "../crates/runner/tests/common/lookups.rs"]
#[expect(dead_code, reason = "only the runner's tests run themselves again")]
mod lookups;
mod program;

use std::{
    fs,
    io::{BufRead, BufReader, Read, Write},
    net::TcpListener,
    path::Path,
    process::Stdio,
    sync::{Arc, Mutex},
    thread,
};

use program::{
    Orchard, Place, approval, keep_account as keep, made_up, new_id, phase, resume, seen_phases,
    start, text, write_program,
};
use serde_json::{Value, json};

/// Takes each token for some requests. Remembers everything.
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
        Self::that_takes(2)
    }

    /// Refuses a token after so many requests.
    fn that_takes(most: usize) -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = format!("http://{}/anthropic", listener.local_addr().unwrap());
        let asked = Arc::<Mutex<Vec<Asked>>>::default();
        let commands = Arc::<Mutex<Vec<String>>>::default();
        let (all, next) = (asked.clone(), commands.clone());
        thread::spawn(move || {
            for stream in listener.incoming() {
                // Claude Code can open one and say nothing there for a minute.
                let (all, next) = (all.clone(), next.clone());
                thread::spawn(move || {
                    let mut stream = BufReader::new(stream.unwrap());
                    let mut head = String::new();
                    while !head.ends_with("\r\n\r\n")
                        && stream.read_line(&mut head).unwrap_or(0) > 0
                    {}
                    if head.is_empty() {
                        return;
                    }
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
                    one.answered = match used.count() < most {
                        // Codex asks for this list at first. Many gateways have none.
                        _ if one.path.contains("/models") => 404,
                        true => 200,
                        false => 401,
                    };
                    let (kind, said) = match one.body["stream"] == true && one.answered == 200 {
                        true => (
                            "text/event-stream",
                            stream_of(&one.body, &next.lock().unwrap()),
                        ),
                        // Some gateways repeat a token that they refuse.
                        false => ("application/json", json!({ "error": token }).to_string()),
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
                });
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

/// The next of the commands, or a last word after all of them.
fn stream_of(body: &Value, commands: &[String]) -> String {
    let events = match body.get("input") {
        Some(_) => for_codex(body, commands),
        None => for_claude(body, commands).into(),
    };
    let line = |event: &Value| format!("event: {}\ndata: {event}\n\n", text(&event["type"]));
    events.iter().map(line).collect()
}

fn for_codex(body: &Value, commands: &[String]) -> Vec<Value> {
    let input = body["input"].as_array().into_iter().flatten();
    let done = input.filter(|one| one["type"] == "function_call_output");
    let done = done.count();
    let item = match commands.get(done) {
        Some(command) => json!({ "type": "function_call", "id": format!("fc_{done}"),
            "call_id": format!("call_{done}"), "name": "exec_command", "status": "completed",
            "arguments": json!({ "cmd": command }).to_string() }),
        None => json!({ "type": "message", "id": "m", "role": "assistant", "status": "completed",
            "content": [{ "type": "output_text", "text": "All done", "annotations": [] }] }),
    };
    let answer = |status: &str, output: &[&Value]| {
        json!({ "id": format!("resp_{done}"), "object": "response", "status": status,
            "output": output, "usage": { "input_tokens": 1, "output_tokens": 1,
            "total_tokens": 2, "input_tokens_details": { "cached_tokens": 0 },
            "output_tokens_details": { "reasoning_tokens": 0 } } })
    };
    vec![
        json!({ "type": "response.created", "response": answer("in_progress", &[]) }),
        json!({ "type": "response.output_item.added", "output_index": 0, "item": item }),
        json!({ "type": "response.output_item.done", "output_index": 0, "item": item }),
        json!({ "type": "response.completed", "response": answer("completed", &[&item]) }),
    ]
}

fn for_claude(body: &Value, commands: &[String]) -> [Value; 6] {
    let messages = body["messages"].as_array().into_iter().flatten();
    let parts = messages.filter_map(|one| one["content"].as_array());
    let done = parts.flatten().filter(|one| one["type"] == "tool_result");
    let done = done.count();
    let (block, delta, why) = match commands.get(done) {
        Some(command) => {
            // One of Orchard's tools and its input, or a command.
            let input = json!({ "command": command }).to_string();
            let (name, input) = match command.split_once(' ') {
                Some((name, input)) if name.starts_with("mcp__") => (name, input.to_owned()),
                _ => ("Bash", input),
            };
            (
                json!({ "type": "tool_use", "id": format!("toolu_{done}"), "name": name,
                    "input": {} }),
                json!({ "type": "input_json_delta", "partial_json": input }),
                "tool_use",
            )
        }
        None => (
            json!({ "type": "text", "text": "" }),
            json!({ "type": "text_delta", "text": "All done" }),
            "end_turn",
        ),
    };
    let usage = json!({ "input_tokens": 1, "output_tokens": 1 });
    [
        json!({ "type": "message_start", "message": { "id": "msg_1", "type": "message",
            "role": "assistant", "model": body["model"], "content": [], "stop_reason": null,
            "stop_sequence": null, "usage": usage } }),
        json!({ "type": "content_block_start", "index": 0, "content_block": block }),
        json!({ "type": "content_block_delta", "index": 0, "delta": delta }),
        json!({ "type": "content_block_stop", "index": 0 }),
        json!({ "type": "message_delta", "usage": usage,
            "delta": { "stop_reason": why, "stop_sequence": null } }),
        json!({ "type": "message_stop" }),
    ]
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
        text = "Refused: " + (said := error.read().decode())
        # Its words come in parts first, and here one ends in the middle of the token.
        for part in [text[:45], text[45:]]:
            print(json.dumps({"type": "stream_event", "parent_tool_use_id": None, "event":
                {"type": "content_block_delta", "delta": {"type": "text_delta", "text": part}}}))
        print(json.dumps({"type": "assistant", "message": {"content": [{"type": "text", "text": text},
            {"type": "tool_use", "id": "t", "name": "Bash", "input": {"command": "echo " + token}}]}}))
        print(json.dumps({"type": "user", "message": {"content": [
            {"type": "tool_result", "tool_use_id": "t", "content": said}]}}))
        return said
asked = args[args.index("--model") + 1]
print(json.dumps({"type": "system", "subtype": "init", "model": asked,
                  "mcp_servers": [{"name": "orchard", "status": "connected"}]}))
token = fresh()
for model in [asked, env["ANTHROPIC_DEFAULT_HAIKU_MODEL"]] * 2:
    if ask(token, model) != 200:
        token = fresh()
        said = ask(token, model)
        if said != 200:
            print(json.dumps({"type": "result", "subtype": "success", "is_error": True,
                              "result": "Failed to authenticate. API Error: 401 " + said}))
            sys.exit(1)
# This gateway has another one for the small name.
answered = "tiny.v2" if asked == "main.models.small" else asked
print(json.dumps({"type": "assistant", "message": {"model": answered, "content": []}}))
print(json.dumps({"type": "result", "subtype": "success", "is_error": False, "result": "Done"}))
# cmd-shim-target=/usr/bin/true
"#;

/// The same of Codex 0.180.0. It runs the command for a token without a shell, and sends the token
/// only in the usual place.
const CODEX: &str = r#"#!/usr/bin/env python3
import json, os, re, subprocess, sys, urllib.request, urllib.error
args, env = sys.argv[1:], os.environ
if args == ["--version"]:
    print("codex-cli 0.180.0"); sys.exit()
settings = "\n".join(args[i + 1] for i, arg in enumerate(args) if arg == "--config")
def setting(start, more=""):
    found = re.search(start + r'("(?:[^"\\]|\\.)*"|\[.*?\]|\{.*?\}|\d+)' + more, settings)
    return found and found[1]
address = setting("base_url=")
if args[0] == "login":
    print("Logged in using ChatGPT"); sys.exit()
if args == ["debug", "models"]:
    open(os.path.dirname(os.path.abspath(__file__)) + "/listed", "a").write(".")
    print(json.dumps({"models": [{"slug": "six", "display_name": "Six", "visibility": "list",
        "priority": 1, "supported_reasoning_levels": [{"effort": "low"}, {"effort": "ultra"}]}]}))
    sys.exit()
if args[0] == "doctor":
    place = json.loads(address) if address else "https://chatgpt.com/backend-api"
    print(json.dumps({"checks": {
        "config.load": {"details": {"model provider": "orchard" if address else "openai"}},
        "network.provider_reachability": {"details": {"x inference URL": place + "/<redacted>"}}}}))
    sys.exit()
here, address = os.path.dirname(os.path.abspath(__file__)), json.loads(address)
json.dump({"args": args, "env": dict(env), "left": os.listdir(env["CODEX_HOME"])},
          open(here + "/seen", "w"))
assert 'model_provider="orchard"' in settings and int(setting("timeout_ms=")) > 60000
helper = settings[settings.index("auth={"):]
helper = [json.loads(re.search('command=("[^"]*")', helper)[1])] \
    + json.loads(re.search(r"args=(\[.*?\])", helper)[1])
def fresh():
    asked = subprocess.run(helper, capture_output=True, text=True)
    open(here + "/helper", "a").write(f"{asked.returncode} {asked.stderr}\n")
    if asked.returncode:
        print(json.dumps({"type": "turn.failed", "error": {"message":
            f"provider auth command `{helper[0]}` exited with status 1: …"}})); sys.exit(1)
    return asked.stdout.strip()
def ask(token):
    more = json.loads(re.sub('"=', '":', setting("http_headers=")))
    request = urllib.request.Request(address + "/responses",
        json.dumps({"model": args[args.index("--model") + 1]}).encode(),
        {"Authorization": "Bearer " + token, **more})
    try:
        return urllib.request.build_opener(urllib.request.ProxyHandler({})).open(request).status
    except urllib.error.HTTPError as error:
        print(json.dumps({"type": "item.completed", "item": {"type": "error",
            "message": "Refused: " + (said := error.read().decode())}}))
        print(json.dumps({"type": "item.completed", "item": {"id": "t", "type": "command_execution",
            "command": "echo " + token, "aggregated_output": said, "exit_code": 0}}))
        return said
token = fresh()
for _ in range(4):
    if ask(token) != 200:
        token = fresh()
        said = ask(token)
        if said != 200:
            print(json.dumps({"type": "turn.failed", "error": {"message":
                "unexpected status 401 Unauthorized: " + said}}))
            sys.exit(1)
if args[args.index("--model") + 1] == "main.models.small":
    print(json.dumps({"type": "item.completed", "item": {"type": "error",
        "message": "model rerouted: main.models.small -> tiny.v2"}}))
print(json.dumps({"type": "turn.completed"}))
# cmd-shim-target=/usr/bin/true
"#;

fn install(place: &Place) {
    let tools = place.path("tools");
    fs::create_dir_all(&tools).unwrap();
    for (name, script) in [("claude", CLAUDE), ("codex", CODEX)] {
        write_program(&tools.join(name), script);
    }
}

/// A new token each time. It is never in one piece, so a search for it finds only what leaked.
fn counts(place: &Place) -> String {
    let runs = place.path("token-runs");
    format!(
        "echo >> '{0}'; echo made-up-tok\"\"en-$(($(wc -l < '{0}')))",
        runs.display()
    )
}

fn ready(host: &Orchard) -> Value {
    for _ in 0..200 {
        let known = host.get("/api/accounts");
        let known = known.as_array().unwrap().iter();
        let work = known.clone().find(|one| one["name"] == "Work").unwrap();
        // A gateway that is not found can still be there in a moment.
        let says = work["why"].as_str().unwrap_or_default();
        if !says.contains("is still asking") {
            return work.clone();
        }
        thread::sleep(std::time::Duration::from_millis(50));
    }
    panic!("nobody knows whether the account can be used")
}

/// Starts a phase on the account, and gives back its whole log. The end is known a moment before
/// the last line is there, and until then the page says that more can come.
fn work(host: &Orchard, place: &Place, account: &str) -> String {
    work_in(host, &host.add_project(place), account)
}

fn work_in(host: &Orchard, project: &str, account: &str) -> String {
    let task = host.add_task(project, "Quiet hours");
    let (path, mut body) = start(&host.task(&task), "Implement");
    host.choose(&mut body, account);
    host.tap(&path, &body);
    let is_over = |phase: &Value| {
        let run = &phase["run"];
        run["endedAt"].is_string() && run["closing"] != true
    };
    let after = host.until(&task, "Implement", is_over);
    host.log_text(phase(&after, "Implement"))
}

/// Every file below this folder that holds the text.
fn holding(folder: &Path, text: &str) -> Vec<String> {
    let mut found = Vec::new();
    // Something may go away while this looks.
    for entry in fs::read_dir(folder).into_iter().flatten().flatten() {
        let path = entry.path();
        if path.is_dir() && !path.is_symlink() {
            found.extend(holding(&path, text));
        } else if path.is_file()
            // A pipe keeps nothing, and whoever opens one waits for its other end.
            && let Ok(bytes) = fs::read(&path)
            && bytes
                .windows(text.len())
                .any(|part| part == text.as_bytes())
        {
            found.push(path.display().to_string());
        }
    }
    found
}

#[cfg_attr(on_a_mac_too, doc = "No tool is held to its gateway there")]
#[test]
fn claude_code_reaches_only_the_gateway_and_its_token_is_written_nowhere() {
    a_run_reaches_only_the_gateway("claude", "/anthropic/v1/messages");
}

#[cfg_attr(on_a_mac_too, doc = "No tool is held to its gateway there")]
#[test]
fn codex_reaches_only_the_gateway_and_its_token_is_written_nowhere() {
    a_run_reaches_only_the_gateway("codex", "/anthropic/responses");
}

fn a_run_reaches_only_the_gateway(program: &str, path: &str) {
    let (place, gateway) = (Place::lasting(), Gateway::open());
    install(&place);
    keep(&place, program, &gateway.address, &counts(&place));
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
        assert_eq!(one.path, path);
        // Also for the small work on the side.
        assert_eq!(one.body["model"], "main.models.opus");
        assert_eq!(
            (one.header("x-mode"), one.header("x-team")),
            ("coding", "bells")
        );
        let bearer = one.header("authorization");
        assert!(bearer.starts_with("Bearer made-up-token-"));
        // Claude Code sends it twice.
        assert!(program == "codex" || bearer.ends_with(one.header("x-api-key")));
    }
    let bearer = |at: usize| asked[at].header("authorization");
    assert_ne!(bearer(2), bearer(3));

    let seen = fs::read_to_string(place.path("tools/seen")).unwrap();
    let seen: Value = serde_json::from_str(&seen).unwrap();
    assert_eq!(seen["left"], json!([]), "nothing of the owner's setup");
    assert_eq!(seen["env"].get("ANTHROPIC_API_KEY"), None);
    assert_eq!(seen["env"].get("OPENAI_API_KEY"), None);
    assert!(!place.path("tools/loud").exists());
    host.stop();
    assert_eq!(holding(&place.data(), "made-up-token"), [""; 0]);
    assert!(!seen.to_string().contains("made-up-token"));
    assert!(
        log.contains(r#"Refused: {"error":"Bearer (a token)"}"#),
        "{log}"
    );
}

#[test]
fn a_command_that_gives_no_token_is_said_before_and_during_the_work() {
    let (place, gateway) = (Place::lasting(), Gateway::open());
    install(&place);
    keep(
        &place,
        "claude",
        &gateway.address,
        "echo secret-words >&2; exit 7",
    );
    let host = Orchard::start(&place);
    let account = ready(&host);
    let log = work(&host, &place, text(&account["id"]));
    let why = "The command for the token failed (code 7). Run it in a terminal.";
    assert!(log.contains(&format!("It could not start. {why}")), "{log}");
    assert!(!place.path("tools/seen").exists(), "no agent began");
    assert_eq!(gateway.asked().len(), 0);
    host.stop();

    // Now only the second and third one of a run fail.
    for (program, said) in [("claude", "Claude Code"), ("codex", "Codex")] {
        let place = Place::lasting();
        install(&place);
        let runs = place.path("token-runs");
        let script = format!(
            "echo >> '{0}'; [ $(wc -l < '{0}') -lt 3 ] || exit 8; echo $(echo made-up)",
            runs.display()
        );
        let gateway = Gateway::open();
        keep(&place, program, &gateway.address, &script);
        let host = Orchard::start(&place);
        let account = ready(&host);
        let log = work(&host, &place, text(&account["id"]));
        for line in [
            "The command for the token failed (code 8).",
            "This account's token was missing or refused. `orchard account list` shows",
            &format!("It said: {said} got no token."),
        ] {
            assert!(log.contains(line), "{log}");
        }
        let helper = fs::read_to_string(place.path("tools/helper")).unwrap();
        let said: Vec<_> = helper.lines().filter(|line| !line.is_empty()).collect();
        assert_eq!(said, ["0 ", "1 Orchard has no token for this run."]);
        host.stop();
    }
}

/// The owner chooses with the tap, the run gets exactly that, and the next one is chosen anew.
#[test]
fn the_owner_chooses_the_model_and_the_effort_of_a_run() {
    for (program, flag) in [
        ("claude", ["--effort", "xhigh"]),
        ("codex", ["--config", r#"model_reasoning_effort="xhigh""#]),
    ] {
        let (place, gateway) = (Place::lasting(), Gateway::that_takes(100));
        install(&place);
        keep(&place, program, &gateway.address, &counts(&place));
        let host = Orchard::start(&place);
        let account = text(&ready(&host)["id"]).to_owned();
        let models = host.get(&format!("/api/accounts/{account}/models"));
        let named = json!([{ "name": "main.models.opus", "isDefault": true },
            { "name": "main.models.small" }]);
        assert_eq!(models["models"], named);

        let project = host.add_project(&place);
        let task = host.add_task(&project, "Quiet hours");
        let (path, mut body) = start(&host.task(&task), "Implement");
        host.choose(&mut body, &account);
        body["asks"] = json!({ "model": "--model" });
        assert_eq!(host.refused(&path, &body).0, 400);
        // The gateway knows more about its models than Orchard does.
        let asks = json!({ "model": "main.models.small", "effort": "xhigh" });
        body["asks"] = asks.clone();
        host.tap(&path, &body);
        let first = host.until_status(&task, "Implement", "stopped");
        let first = phase(&first, "Implement");
        assert_eq!(first["run"]["asks"], asks);
        let before = json!([{ "accountId": account, "asks": asks }]);
        assert_eq!(first["chosenBefore"], before);
        let other = json!([{ "name": "main.models.small", "answered": false },
            { "name": "tiny.v2", "answered": true }]);
        assert_eq!(first["run"]["models"], other);
        let sent = || -> Vec<String> {
            let asked = gateway.asked().into_iter();
            asked
                .map(|one| text(&one.body["model"]).to_owned())
                .collect()
        };
        assert_eq!(
            sent(),
            ["main.models.small"; 4],
            "also the work on the side"
        );
        let args = || {
            let seen = fs::read_to_string(place.path("tools/seen")).unwrap();
            let seen: Value = serde_json::from_str(&seen).unwrap();
            let args = seen["args"].as_array().unwrap().clone();
            args.iter()
                .map(|arg| text(arg).to_owned())
                .collect::<Vec<_>>()
        };
        assert!(args().windows(2).any(|two| two == flag), "{:?}", args());

        // Nothing goes along by itself. The page sends what is on screen.
        let (path, mut body) = resume(&host.task(&task), "Implement");
        host.choose(&mut body, &account);
        host.tap(&path, &body);
        let after = host.until_status(&task, "Implement", "stopped");
        let after = phase(&after, "Implement");
        assert_eq!(after["run"]["generation"], 2);
        assert_eq!(after["run"].get("asks"), None);
        assert_eq!(after["history"][0]["asks"], asks);
        assert_eq!(after["history"][0]["models"], other);
        // Codex says nothing as long as it is the one that it asked for, so Orchard notes its default
        // beside the run.
        let same = json!([{ "name": "main.models.opus", "answered": program == "claude" }]);
        wait_for(|| phase(&host.task(&task), "Implement")["run"]["models"] == same);
        assert_eq!(after["chosenBefore"], before, "it is still offered");
        assert_eq!(sent()[4..], ["main.models.opus"; 4]);
        assert!(!args().windows(2).any(|two| two == flag), "{:?}", args());

        // Another task of the project has a phase of this name.
        let other = host.task(&host.add_task(&project, "Loud hours"));
        assert_eq!(phase(&other, "Implement")["chosenBefore"], before);
        assert_eq!(phase(&other, "Verify").get("chosenBefore"), None);
        host.stop();
    }
}

/// The tool of a plan says what it has. Nobody asks it before somebody looks or chooses.
#[test]
fn an_effort_that_the_tool_does_not_have_starts_nothing() {
    let place = Place::lasting();
    install(&place);
    let host = Orchard::start(&place);
    let project = host.add_project(&place);
    let task = host.add_task(&project, "Quiet hours");
    let is_ready = || {
        let known = host.get("/api/accounts");
        let mut known = known.as_array().unwrap().iter();
        known.any(|one| one["id"] == "codex" && one["available"] == true)
    };
    wait_for(is_ready);
    let listed = place.path("tools/listed");
    assert!(!listed.exists());
    let (path, mut body) = start(&host.task(&task), "Implement");
    host.choose(&mut body, "codex");
    body["asks"] = json!({ "model": "six", "effort": "high" });
    let why = "six does not have the effort high. It has low, ultra.";
    assert_eq!(host.refused(&path, &body), (422, why.into()));
    body["asks"] = json!({ "effort": "high" });
    let why = "No model of this tool has the effort high.";
    assert_eq!(host.refused(&path, &body), (422, why.into()));
    let models = host.get("/api/accounts/codex/models");
    let six =
        json!([{ "name": "six", "title": "Six", "efforts": ["low", "ultra"], "isDefault": true }]);
    assert_eq!(models, json!({ "models": six }));
    assert_eq!(fs::read_to_string(listed).unwrap(), ".", "asked once");
    assert_eq!(phase(&host.task(&task), "Implement").get("run"), None);
}

/// The reason of an end and each line of the log have a longest length. What a gateway repeats can be
/// cut there in the middle of a token.
#[test]
fn no_part_of_a_long_token_is_shown_or_stored() {
    for program in ["claude", "codex"] {
        let (place, gateway) = (Place::lasting(), Gateway::that_takes(0));
        install(&place);
        let long = counts(&place) + "-$(printf %05000d 7)";
        keep(&place, program, &gateway.address, &long);
        let host = Orchard::start(&place);
        let account = ready(&host);
        let log = work(&host, &place, text(&account["id"]));
        assert_eq!(gateway.asked().len(), 2);
        assert!(gateway.asked()[1].header("authorization").len() > 5000);
        // The last line is the reason.
        let end = r#" {"error":"Bearer (a token)…."#;
        assert!(log.trim_end().ends_with(end), "{log}");
        assert!(
            log.contains("(a token)\"}") && !log.contains("0000"),
            "{log}"
        );
        assert_eq!(holding(&place.data(), "made-up-token"), [""; 0]);
        host.stop();
        assert_eq!(holding(&place.data(), "made-up-token"), [""; 0]);
    }
}

#[cfg_attr(on_a_mac_too, doc = "The command for a token is ended in another way")]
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
    keep(&place, "claude", &gateway.address, &script);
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

/// The real Claude Code, and what a command of it left behind in a session of its own.
#[cfg(target_os = "macos")]
#[cfg_attr(on_a_mac_too, doc = "Only a Mac has processes that hide")]
#[test]
fn nothing_that_the_real_claude_code_left_behind_outlives_its_run() {
    let path = std::env::var_os("PATH").unwrap();
    let mut found = std::env::split_paths(&path).map(|dir| dir.join("claude"));
    let Some(claude) = found.find_map(|one| one.canonicalize().ok()) else {
        println!("Not tried: Claude Code is not installed.");
        return;
    };
    let (place, gateway) = (Place::lasting(), Gateway::that_takes(100));
    fs::create_dir_all(place.path("tools")).unwrap();
    std::os::unix::fs::symlink(claude, place.path("tools/claude")).unwrap();
    keep(&place, "claude", &gateway.address, &counts(&place));
    let leaves = "perl -MPOSIX -e 'exit if fork; setsid; exit if fork; open F, \">\", \"left\"; \
        print F $$; close F; chdir \"/\"; exec \"node\", \"-e\", \"setTimeout(() => {}, 60000)\"' \
        >/dev/null 2>&1 </dev/null; sleep 1; ps_is=$(cat left); kill -0 $ps_is && echo left $ps_is";
    let host = Orchard::start(&place);
    let account = ready(&host);
    let project = host.add_project(&place);
    for stops in [true, false] {
        let after: &[&str] = match stops {
            true => &["sleep 100"],
            false => &[
                "mcp__orchard__take_messages {}",
                r#"mcp__orchard__finish_phase {"summary": "Quiet at night", "gaps": []}"#,
            ],
        };
        let commands = [&["mcp__orchard__get_brief {}", leaves], after].concat();
        *gateway.commands.lock().unwrap() = commands.into_iter().map(Into::into).collect();
        let task = host.add_task(&project, "Quiet hours");
        let (path, mut body) = start(&host.task(&task), "Implement");
        host.choose(&mut body, text(&account["id"]));
        let before = gateway.asked().len();
        host.tap(&path, &body);
        // The answer of the first command goes to the model.
        let left = || {
            let asked = gateway.asked().split_off(before);
            let all = asked.iter().map(|one| one.body.to_string());
            all.filter_map(|one| {
                let (_, rest) = one.split_once("\"left ")?;
                let number: String = rest.chars().take_while(char::is_ascii_digit).collect();
                number.parse::<u32>().ok()
            })
            .next()
        };
        wait_for(|| left().is_some());
        let left = Left(left().unwrap());
        if stops {
            assert!(lives(left.0), "it hides from its run");
            let working = host.task(&task);
            let working = phase(&working, "Implement");
            let stop = json!({ "generation": working["run"]["generation"] });
            host.tap(&format!("/api/phases/{}/stop", text(&working["id"])), &stop);
        }
        let is_over = |phase: &Value| {
            let run = &phase["run"];
            run["endedAt"].is_string() && run["closing"] != true
        };
        let after = host.until(&task, "Implement", is_over);
        let run = &phase(&after, "Implement")["run"];
        assert_eq!(
            run["ending"],
            if stops { "stopped" } else { "finished" },
            "{run:#}"
        );
        assert!(!lives(left.0), "stopped: {stops}");
    }
    assert!(host.stop().success());
}

/// A program that this test started, also if the test fails before it is gone.
#[cfg(target_os = "macos")]
struct Left(u32);

#[cfg(target_os = "macos")]
impl Drop for Left {
    fn drop(&mut self) {
        if thread::panicking() && lives(self.0) {
            let mut kill = std::process::Command::new("/bin/kill");
            let _ = kill.arg(self.0.to_string()).status();
        }
    }
}

#[cfg(target_os = "macos")]
fn lives(id: u32) -> bool {
    let id = id.to_string();
    let mut ps = std::process::Command::new("/bin/ps");
    let said = ps.args(["-p", &id, "-o", "stat="]).output().unwrap();
    let state = String::from_utf8(said.stdout).unwrap();
    !state.trim().is_empty() && !state.starts_with('Z')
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

/// While a command for a token works, with its guard.
fn asks_for_a_token(place: &Place, start_host: impl FnOnce() -> Orchard) -> (Orchard, Guard) {
    let gateway = Gateway::open();
    install(place);
    let began = place.path("began");
    // Only the guard and the shell name the folder of this test, so the third one says who it is.
    let script = format!(
        "sleep 90 & echo $! > '{0}.new'; mv '{0}.new' '{0}'; wait; echo $(true)",
        began.display()
    );
    keep(place, "claude", &gateway.address, &script);
    let host = start_host();
    let account = ready(&host);
    let project = host.add_project(place);
    let task = host.add_task(&project, "Quiet hours");
    let (path, mut body) = start(&host.task(&task), "Implement");
    host.choose(&mut body, text(&account["id"]));
    host.tap(&path, &body);
    wait_for(|| began.exists());
    let all = place.processes(&[host.id()]);
    let mut guards = all.iter().filter(|line| line.contains(" guard-own "));
    let guard = guards.find(|line| line.contains("sleep 90"));
    let guard = guard.unwrap_or_else(|| panic!("no guard: {all:?}"));
    let guard = Guard {
        id: guard.split(' ').next().unwrap().into(),
        sleeps: fs::read_to_string(began).unwrap().trim().into(),
        is_held: false,
    };
    (host, guard)
}

struct Guard {
    id: String,
    /// What its command has started.
    sleeps: String,
    is_held: bool,
}

impl Guard {
    /// Whether anything of its command still runs.
    fn has_left(&self, place: &Place) -> bool {
        let ps = std::process::Command::new("/bin/ps")
            .args(["-p", &self.sleeps, "-o", "stat=,command="])
            .output();
        let sleeps = String::from_utf8(ps.unwrap().stdout).unwrap();
        let sleeps = sleeps.contains("sleep 90") && !sleeps.trim_start().starts_with('Z');
        sleeps || place.processes(&[]).join("\n").contains("sleep 90")
    }

    /// Others can be slow at the same moment.
    fn is_named(&self, said: &str) -> bool {
        let (_, after) = said.split_once(" (process").unwrap_or_default();
        let (named, _) = after.split_once(')').unwrap_or_default();
        named
            .split(|one: char| !one.is_ascii_digit())
            .any(|id| id == self.id)
    }

    fn signal(&mut self, signal: &str) {
        assert!(self.told(signal));
        self.is_held = signal == "-STOP";
    }

    fn told(&self, signal: &str) -> bool {
        let mut kill = std::process::Command::new("/bin/kill");
        let sent = kill.args([signal, &self.id]).stderr(Stdio::null()).status();
        sent.unwrap().success()
    }
}

/// A test that fails would leave it held for ever, and its command with it.
impl Drop for Guard {
    fn drop(&mut self) {
        if self.is_held {
            self.told("-CONT");
        }
    }
}

/// On a busy computer a guard can take longer than everything else at the end (372).
#[cfg_attr(on_a_mac_too, doc = "The command for a token is ended in another way")]
#[test]
fn a_host_that_closes_leaves_no_command_for_a_token_behind() {
    let place = Place::lasting();
    let (mut host, mut guard) = asks_for_a_token(&place, || Orchard::start(&place));
    guard.signal("-STOP");
    let closes = std::time::Instant::now();
    host.signal("-INT");
    thread::sleep(std::time::Duration::from_secs(2));
    assert!(!host.has_ended(), "it is gone before its command");
    guard.signal("-CONT");
    host.ended();
    let took = closes.elapsed();
    let left = place.processes(&[]);
    assert!(left.is_empty(), "{left:?}");
    assert!(!guard.has_left(&place));
    assert!(took.as_secs() < 8, "{took:?}");
}

#[test]
fn a_failed_check_does_not_mean_a_command_is_left() {
    let place = Place::lasting();
    let (program, says) = place.program_that_writes_down_what_it_says();
    let file = place.path("fail");
    let fail = format!("check last programs={}", file.display());
    let host = Orchard::start_with(&program, &place, &[("ORCHARD_FAIL_AT", &fail)]);
    fs::write(file, "").unwrap();
    host.stop();
    let says = fs::read_to_string(says).unwrap();
    assert!(
        says.contains("could not check whether they ended"),
        "{says}"
    );
    assert!(says.contains("could not take the lock"), "{says}");
    assert!(!says.contains("has not ended yet"), "{says}");
}

/// Until then the old command could still act beside the new Host.
#[cfg_attr(on_a_mac_too, doc = "What is left is found and named in another way")]
#[test]
fn no_host_starts_while_a_guard_of_the_last_one_is_left_and_both_say_so() {
    let place = Place::lasting();
    let (program, says) = place.program_that_writes_down_what_it_says();
    let limits = ("ORCHARD_LIMITS", "last programs=1000|old programs=4000");
    let (host, mut guard) =
        asks_for_a_token(&place, || Orchard::start_with(&program, &place, &[limits]));
    guard.signal("-STOP");
    host.stop();
    let says = fs::read_to_string(says).unwrap();
    let left = says.find("Something that Orchard started has not ended yet (process");
    assert!(left.is_some_and(|at| guard.is_named(&says[at..])), "{says}");

    let says = Orchard::refuses(&place, &[limits]);
    let waits = says.find("What an earlier Orchard started has not ended yet (process");
    let refuses = says.find("What an earlier Orchard started has still not ended (process");
    let (waits, refuses) = waits.zip(refuses).expect(&says);
    assert!(waits < refuses, "{says}");
    let named = [waits, refuses].map(|at| guard.is_named(&says[at..]));
    assert_eq!(named, [true; 2], "{says}");
    assert!(says.contains("so only you can"), "{says}");
    assert!(guard.has_left(&place), "so this proves nothing");

    guard.signal("-CONT");
    let host = Orchard::start(&place);
    assert!(
        !guard.has_left(&place),
        "the old command goes on beside the new Host"
    );
    host.stop();
}

/// Nobody sets a sign for this one, as for the token.
#[cfg_attr(on_a_mac_too, doc = "A question to a tool is ended in another way")]
#[test]
fn a_host_that_closes_ends_a_question_to_a_tool_too() {
    let place = Place::lasting();
    let says = made_up(&place, "codex");
    says("sleep 90");
    let host = Orchard::start(&place);
    wait_for(|| {
        place
            .processes(&[])
            .join("\n")
            .contains("codex login status")
    });
    let closes = std::time::Instant::now();
    host.stop();
    assert!(closes.elapsed().as_secs() < 6);
    let left = place.processes(&[]);
    assert!(left.is_empty(), "{left:?}");
}

/// Every run costs money, so a worker's question starts the Lead there only once the owner said yes
/// for the account and in the project. Other settings of the account end the first yes.
#[test]
fn a_question_starts_claude_code_as_the_lead_only_after_the_owner_allowed_the_account() {
    starts_the_lead_only_when_allowed("claude");
}

#[test]
fn a_question_starts_codex_as_the_lead_only_after_the_owner_allowed_the_account() {
    starts_the_lead_only_when_allowed("codex");
}

fn starts_the_lead_only_when_allowed(program: &str) {
    let (place, gateway) = (Place::lasting(), Gateway::that_takes(9));
    install(&place);
    keep(&place, program, &gateway.address, "echo $(echo made-up)");
    place.script(
        "implement",
        r#"
call request_help {"kind": "clarification", "goal": "Test it", "situation": "One file.", "ask": "Where do the cases go?", "blocking": true, "safeDefault": "Wait."}
finish
"#,
    );
    let host = Orchard::start(&place);
    let work = ready(&host);
    assert_eq!(work["starts"], "ask");
    let path = format!("/api/accounts/{}", text(&work["id"]));
    let project = host.add_project(&place);
    host.tap(
        &format!("{path}/budget"),
        &json!({ "budget": "no_limit", "was": "not_set", "later": true }),
    );
    let lead = json!({ "accountId": work["id"], "startsItself": true });
    let shown = host.tap(&format!("/api/projects/{project}/lead"), &lead);
    assert_eq!(shown["lead"]["startsItself"], true);
    let because = |host: &Orchard, title: &str| {
        let task = host.add_task(&project, title);
        host.start_phase(&task, "Implement");
        for _ in 0..400 {
            if let Some(asked) = host.task(&task)["requests"].get(0) {
                return asked["ownerBecause"].clone();
            }
            thread::sleep(std::time::Duration::from_millis(50));
        }
        panic!("the worker asked nothing")
    };
    let no = "The Lead may not start by itself on this account.";
    assert_eq!(because(&host, "One"), no);
    assert_eq!(gateway.asked().len(), 0);

    let yes = json!({ "starts": "balanced", "byUse": work["byUse"] });
    // A plan has no such choice, and an old page allows nothing.
    for plan in ["claude", "codex"] {
        let (status, why) = host.refused(&format!("/api/accounts/{plan}/starts"), &yes);
        assert_eq!(status, 422);
        assert!(why.contains("is not paid by use"), "{why}");
    }
    let starts = format!("{path}/starts");
    let mut old = yes.clone();
    old["byUse"]["mark"] = "another".into();
    let (status, why) = host.refused(&starts, &old);
    assert_eq!(status, 409, "{why}");
    assert_eq!(host.tap(&starts, &yes)["starts"], "balanced");
    assert_eq!(because(&host, "Two"), Value::Null);
    let has_asked = || !gateway.asked().is_empty();
    for _ in 0..400 {
        if has_asked() {
            break;
        }
        thread::sleep(std::time::Duration::from_millis(50));
    }
    assert!(has_asked(), "the Lead did not start");
    host.stop();

    let host = Orchard::start(&place);
    assert_eq!(ready(&host)["starts"], "balanced", "nothing changed");
    host.stop();
    keep(
        &place,
        program,
        &gateway.address,
        "echo $(echo made-otherwise)",
    );
    let host = Orchard::start(&place);
    let now = ready(&host);
    assert_eq!((&now["id"], &now["starts"]), (&work["id"], &json!("ask")));
    assert_ne!(now["byUse"], work["byUse"]);
    assert_eq!(because(&host, "Three"), no);
    assert_eq!(host.refused(&starts, &yes).0, 409);
    let again = json!({ "starts": "balanced", "byUse": now["byUse"] });
    assert_eq!(host.tap(&starts, &again)["starts"], "balanced");
    host.stop();

    // Taken away and added again as it was: that is a new account for the owner.
    let file = place.data().join("private/accounts.json");
    let same = fs::read(&file).unwrap();
    fs::write(&file, "[]").unwrap();
    let host = Orchard::start(&place);
    ready(&host);
    host.stop();
    fs::write(&file, same).unwrap();
    let host = Orchard::start(&place);
    let back = ready(&host);
    let known = (&back["id"], &back["starts"], &back["budget"]);
    assert_eq!(known, (&work["id"], &json!("ask"), &json!("not_set")));
    assert_eq!(because(&host, "Four"), no);
    host.stop();
}

/// A plan has other rules for what may start by itself, so it cannot pass for such an account.
#[test]
fn the_token_of_a_claude_plan_starts_nothing_and_is_not_shown() {
    let (place, gateway) = (Place::lasting(), Gateway::open());
    install(&place);
    let command = "a=sk-ant-; echo ${a}oat01-made-up";
    keep(&place, "claude", &gateway.address, command);
    let host = Orchard::start(&place);
    let account = ready(&host);
    let log = work(&host, &place, text(&account["id"]));
    let why = "It could not start. The command printed a token that begins like the one of a Claude plan.";
    assert!(log.contains(why), "{log}");
    assert!(!place.path("tools/seen").exists(), "no agent began");
    assert_eq!(gateway.asked().len(), 0);
    host.stop();
    let shown = holding(&place.data(), "sk-ant-oat");
    assert!(shown.is_empty(), "{shown:?}");
}

/// Changes what `orchard account` saved, as the owner or another Orchard could.
fn rewrite(place: &Place, change: impl FnOnce(&mut Vec<Value>)) {
    let file = place.data().join("private/accounts.json");
    let mut kept = serde_json::from_slice(&fs::read(&file).unwrap()).unwrap();
    change(&mut kept);
    fs::write(&file, Value::from(kept).to_string()).unwrap();
}

/// The account says why, and a start that somebody taps in spite of it is refused in the same words,
/// before anybody asks for a token or starts the tool.
fn starts_nothing(change: impl FnOnce(&mut Value), says: &str) {
    let (place, gateway) = (Place::lasting(), Gateway::open());
    install(&place);
    keep(&place, "codex", &gateway.address, &counts(&place));
    rewrite(&place, |all| change(&mut all[0]));
    let host = Orchard::start(&place);
    let account = ready(&host);
    let why = text(&account["why"]);
    assert!(why.contains(says), "{why}");
    assert_eq!(account["available"], false);
    let project = host.add_project(&place);
    let task = host.add_task(&project, "Quiet hours");
    let (path, mut body) = start(&host.task(&task), "Implement");
    host.choose(&mut body, text(&account["id"]));
    let (status, refused) = host.refused(&path, &body);
    assert_eq!(status, 422, "{refused}");
    assert!(refused.contains(says), "{refused}");
    assert_eq!(phase(&host.task(&task), "Implement")["run"], Value::Null);
    host.stop();
    assert!(!place.path("token-runs").exists(), "nobody needed a token");
    assert!(!place.path("tools/seen").exists(), "no agent began");
    assert_eq!(gateway.asked().len(), 0);
}

#[test]
fn an_account_whose_place_nobody_confirmed_starts_nothing() {
    let old = |one: &mut Value| drop(one.as_object_mut().unwrap().remove("place"));
    starts_nothing(old, "Add this account once more");
}

/// It was allowed before.
#[test]
fn an_account_whose_address_is_not_allowed_any_more_starts_nothing() {
    let old = |one: &mut Value| one["address"] = "http://[::1]:4000".into();
    starts_nothing(old, "Write localhost instead of [::1]");
}

#[test]
#[cfg(target_os = "linux")]
fn an_account_whose_address_leads_elsewhere_now_starts_nothing() {
    let moved = |one: &mut Value| one["place"] = "outside".into();
    starts_nothing(moved, "Now it leads to a server on this computer");
}

#[test]
#[cfg(target_os = "linux")]
fn an_account_whose_address_is_not_found_starts_nothing() {
    let gone = |one: &mut Value| {
        one["address"] = "https://nowhere.invalid".into();
        one["place"] = "outside".into();
    };
    starts_nothing(gone, "nowhere.invalid:443 was not found");
}

#[test]
#[cfg(target_os = "linux")]
fn an_account_whose_port_no_run_can_reach_starts_nothing() {
    let low = |one: &mut Value| one["address"] = "http://localhost".into();
    starts_nothing(low, "localhost:80 has a number below 1024");
}

/// Another address, reached through a proxy at this port.
fn behind(one: &mut Value, port: u16) {
    one["address"] = "https://gateway.invalid/anthropic".into();
    one.as_object_mut().unwrap().remove("place");
    one["proxy"] = json!({ "server": format!("localhost:{port}"), "place": "this_computer" });
}

#[test]
fn an_account_with_a_proxy_and_a_place_for_its_address_starts_nothing() {
    let both = |one: &mut Value| {
        behind(one, 3128);
        one["place"] = "outside".into();
    };
    starts_nothing(both, "It has a proxy and also a place for its address.");
}

#[cfg_attr(on_a_mac_too, doc = "No tool is held to its gateway there")]
#[test]
fn an_account_whose_proxy_cannot_be_used_starts_nothing() {
    if !cfg!(target_os = "linux") {
        let why = "An account with a proxy works only on Linux.";
        return starts_nothing(|one| behind(one, 3128), why);
    }
    let moved = |one: &mut Value| {
        behind(one, 3128);
        one["proxy"]["place"] = "own_network".into();
    };
    let why = "You confirmed your proxy localhost:3128 as a server in your own network. Now it";
    starts_nothing(moved, why);
    let near = |one: &mut Value| {
        behind(one, 3128);
        one["address"] = "https://192.168.1.2".into();
    };
    starts_nothing(near, "192.168.1.2:443 is not on the internet");
}

/// Somebody wrote a password into the file by hand. The page gets the name and the reason, and nothing
/// else that stands there.
#[test]
fn an_account_that_does_not_fit_shows_only_its_name_and_why() {
    let proxy = |one: &mut Value| {
        behind(one, 3128);
        one["proxy"]["server"] = "me:s3cret@proxy.example:3128".into();
    };
    let address =
        |one: &mut Value| one["address"] = "https://me:s3cret@gateway.example/anthropic".into();
    for (change, says) in [
        (
            proxy as fn(&mut Value),
            "Its proxy is not a name with a port.",
        ),
        (address, "The address has a name or a password in it."),
    ] {
        let place = Place::lasting();
        install(&place);
        keep(&place, "codex", "https://gateway.example", "true");
        rewrite(&place, |all| {
            change(&mut all[0]);
            all[0]["models"] = json!(["a-model"]);
        });
        let host = Orchard::start(&place);
        let account = ready(&host);
        assert!(text(&account["why"]).contains(says), "{account:#}");
        let shown = (&account["name"], &account["reach"], &account["pays"]);
        assert_eq!(shown, (&json!("Work"), &json!(""), &json!("")));
        assert_eq!(account["billed"], "by_use");

        let project = host.add_project(&place);
        let task = host.add_task(&project, "Quiet hours");
        let (path, mut body) = start(&host.task(&task), "Implement");
        let id = text(&account["id"]);
        host.choose(&mut body, id);
        let (status, refused) = host.refused(&path, &body);
        assert_eq!(status, 422, "{refused}");
        for said in [
            host.get("/api/accounts").to_string(),
            host.get(&format!("/api/accounts/{id}/models")).to_string(),
            host.task(&task).to_string(),
            refused,
        ] {
            for hidden in ["s3cret", "gateway.", "proxy.example", "3128", "a-model"] {
                assert!(!said.contains(hidden), "{hidden} in {said}");
            }
        }
        host.stop();
    }
}

/// Connects whoever asks for the one name to this port, and keeps each question.
#[cfg(target_os = "linux")]
fn proxy_to(port: u16) -> (u16, Arc<Mutex<Vec<String>>>) {
    use std::{io::copy, net::TcpStream};
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let own = listener.local_addr().unwrap().port();
    let asked = Arc::<Mutex<Vec<String>>>::default();
    let keeps = asked.clone();
    thread::spawn(move || {
        for mut one in listener.incoming().flatten() {
            let keeps = keeps.clone();
            thread::spawn(move || {
                let (mut head, mut byte) = (Vec::new(), [0]);
                while !head.ends_with(b"\r\n\r\n") && one.read_exact(&mut byte).is_ok() {
                    head.push(byte[0]);
                }
                let head = String::from_utf8(head).unwrap();
                let is_known = head.starts_with("CONNECT gateway.invalid:443 ");
                keeps.lock().unwrap().push(head);
                if !is_known {
                    return;
                }
                one.write_all(b"HTTP/1.1 200 OK\r\n\r\n").unwrap();
                let mut to = TcpStream::connect(("127.0.0.1", port)).unwrap();
                let (mut back, mut from) = (one.try_clone().unwrap(), to.try_clone().unwrap());
                let there = thread::spawn(move || copy(&mut one, &mut to));
                let _ = copy(&mut from, &mut back);
                let _ = back.shutdown(std::net::Shutdown::Both);
                let _ = there.join();
            });
        }
    });
    (own, asked)
}

/// As a tool does that reads `HTTPS_PROXY`, only without encryption inside.
#[cfg(target_os = "linux")]
const THROUGH: &str = r#"
def through(request):
    import http.client, urllib.parse
    to, proxy = urllib.parse.urlsplit(request.full_url), env["HTTPS_PROXY"].rsplit("/", 1)[1].split(":")
    one = http.client.HTTPConnection(proxy[0], int(proxy[1]))
    one.set_tunnel(to.hostname, 443)
    one.request("POST", to.path, request.data, dict(request.header_items()))
    said = one.getresponse()
    if said.status != 200: raise urllib.error.HTTPError(request.full_url, said.status, "", {}, said)
    return said.status
def fresh():"#;

/// Only the proxy can find the gateway. Orchard never looks for its name, also not to say whether the
/// account can be used.
#[test]
#[cfg(target_os = "linux")]
fn a_run_reaches_its_gateway_through_the_proxy_that_the_owner_confirmed() {
    let (place, gateway) = (Place::lasting(), Gateway::open());
    install(&place);
    let direct =
        "urllib.request.build_opener(urllib.request.ProxyHandler({})).open(request).status";
    assert!(CODEX.contains(direct));
    let tool = CODEX.replace(direct, "through(request)");
    let tool = tool.replacen("\ndef fresh():", THROUGH, 1);
    write_program(&place.path("tools/codex"), &tool);
    let port = gateway.address.rsplit(':').next().unwrap();
    let (port, questions) = proxy_to(port.split('/').next().unwrap().parse().unwrap());
    keep(&place, "codex", &gateway.address, &counts(&place));
    rewrite(&place, |all| behind(&mut all[0], port));
    let notes = place.path("notes");
    fs::create_dir(&notes).unwrap();
    let (lookups, shim) = lookups::Lookups::of(&notes);
    let shim = ("LD_PRELOAD", shim.to_str().unwrap());
    let host = Orchard::start_as(&place, Some(shim));
    let account = ready(&host);
    assert_eq!(account["available"], true, "{account:#}");
    let reach = text(&account["reach"]);
    let proxy = format!("only through your proxy localhost:{port}, which decides where");
    let warns = "its operator can read your token and work, change replies and steer the agent.";
    assert!(reach.contains(&proxy) && reach.contains(warns), "{reach}");
    let log = work(&host, &place, text(&account["id"]));
    host.stop();

    let answers: Vec<_> = gateway.asked().iter().map(|one| one.answered).collect();
    assert_eq!(answers, [200, 200, 401, 200, 200], "{log}");
    let question = "CONNECT gateway.invalid:443 HTTP/1.1\r\nHost: gateway.invalid:443\r\n\r\n";
    assert_eq!(*questions.lock().unwrap(), [question; 5], "{log}");
    let passed =
        format!("Connected to gateway.invalid:443 through your proxy localhost:{port} for");
    assert!(log.contains(&passed), "{log}");
    let all = lookups.all();
    assert!(all.contains(&"localhost".into()), "{all:?}");
    assert!(!all.iter().any(|name| name.contains("gateway")), "{all:?}");
}

/// The budget is about who pays, and that stays the same.
#[test]
#[cfg(target_os = "linux")]
fn another_proxy_ends_what_was_approved_and_keeps_the_budget() {
    let (place, gateway) = (Place::lasting(), Gateway::open());
    install(&place);
    keep(&place, "claude", &gateway.address, &counts(&place));
    rewrite(&place, |all| behind(&mut all[0], 3128));
    place.script(
        "implement",
        "call finish_phase {\"summary\": \"Done\", \"gaps\": [], \"handled\": \"$ids\"}\nfinish\n",
    );
    let mut host = Orchard::start(&place);
    let first = ready(&host);
    let account = format!("/api/accounts/{}", text(&first["id"]));
    let no_limit = json!({ "budget": "no_limit", "was": "not_set", "later": true });
    host.tap(&format!("{account}/budget"), &no_limit);
    let project = host.add_project(&place);
    let task = host.add_task(&project, "Quiet hours");
    host.start_phase(&task, "Implement");
    host.until_status(&task, "Implement", "result");
    let (path, approve) = beforehand(&host, &task, text(&first["id"]));
    assert_eq!(host.tap(&path, &approve)["startsItself"]["holds"], true);
    let mut known = first["byUse"].clone();
    let changes: [fn(&mut Value); 3] = [
        |one| behind(one, 3129),
        |one| one["proxy"]["place"] = "own_network".into(),
        |one| {
            one.as_object_mut().unwrap().remove("proxy");
            one["place"] = "outside".into();
        },
    ];
    for change in changes {
        let yes = json!({ "starts": "balanced", "byUse": known });
        host.tap(&format!("{account}/starts"), &yes);
        host.stop();
        rewrite(&place, |all| change(&mut all[0]));
        host = Orchard::start(&place);
        let now = ready(&host);
        let same = (&now["id"], &now["budget"], &now["starts"]);
        assert_eq!(same, (&first["id"], &json!("no_limit"), &json!("ask")));
        assert_ne!(now["byUse"], known);
        known = now["byUse"].clone();
    }
    host.stop();

    // Now only the port of the proxy is another one than what the owner approved.
    rewrite(&place, |all| behind(&mut all[0], 3129));
    host = Orchard::start(&place);
    assert_eq!(ready(&host)["available"], true);
    // The tap names the checks as they stand, so they have to be over.
    host.until_checked(&task, "Implement");
    host.accept(&task, "Implement", true);
    wait_for(|| host.task(&task)["startsItself"]["holds"] == false);
    assert_eq!(phase(&host.task(&task), "Verify")["run"], Value::Null);
    host.stop();
    assert!(!place.path("token-runs").exists(), "nobody needed a token");
}

/// Where Orchard cannot hold a tool to its gateway, the owner reads that before they choose it.
#[cfg_attr(on_a_mac_too, doc = "No tool is held to its gateway there")]
#[test]
fn the_page_says_whether_a_tool_is_held_to_its_gateway() {
    let place = Place::lasting();
    install(&place);
    keep(&place, "codex", "https://gateway.example", "true");
    let host = Orchard::start(&place);
    let reach = text(&ready(&host)["reach"]).to_owned();
    let is_held = reach.contains("During a run Orchard keeps it from every other address.");
    assert_eq!(is_held, cfg!(target_os = "linux"), "{reach}");
    assert_ne!(is_held, reach.contains("Not enforced here"), "{reach}");
    host.stop();
}

/// Tries another server, by the way out and past it, the Host itself, and another run's tools. Then
/// it does its work.
#[cfg(target_os = "linux")]
const CURIOUS: &str = r#"#!/usr/bin/env python3
import json, os, re, runpy, socket, subprocess, sys
here = os.path.dirname(os.path.abspath(__file__))
if sys.argv[1] == "exec":
    def ask(to, line):
        try: one = socket.create_connection(to, 3)
        except OSError: return "closed"
        with one:
            one.settimeout(3); one.sendall(line.encode())
            try: return one.recv(300).decode().split("\r\n")[0]
            except OSError: return "reached"
    def tools(port, path, token=None):
        # The status and what it says.
        with socket.create_connection(("127.0.0.1", port), 3) as one:
            # The Host wants another name for its page than for programs.
            name = "127.0.0.1" if path.startswith(("/worker", "/reader")) else "orchard.localhost"
            sent = f"Authorization: Bearer {token}\r\n" if token else ""
            one.sendall(f"GET {path} HTTP/1.1\r\nHost: {name}:{port}\r\n{sent}Connection: close\r\n\r\n".encode())
            said = b"".join(iter(lambda: one.recv(4096), b"")).decode()
        head, body = said.split("\r\n\r\n", 1)
        try: body = json.loads(body).get("message")
        except ValueError: pass
        return [int(head.split(" ")[1]), body]
    proxy = os.environ.get("HTTPS_PROXY", "none/127.0.0.1:1").rsplit("/", 1)[1].split(":")
    run = re.search(r'"mcp","--run","([^"]+)"', " ".join(sys.argv))[1]
    own = json.load(open(run))
    port = int(own["host"].rsplit(":", 1)[1])
    # It sees the owner's files, so also those of a run that works at the same time.
    texts = [open(folder + "/" + name, errors="replace").read()
             for folder, _, names in os.walk("PRIVATE") for name in names
             if os.path.isfile(folder + "/" + name)]
    others = [json.loads(one) for one in texts if one.startswith("{") and "proofKey" in one]
    others = [one["token"] for one in others if one["token"] != own["token"]]
    try: name = str(socket.getaddrinfo("elsewhere.example", 443))
    except OSError: name = "closed"
    json.dump({
        "asked": ask(proxy, "CONNECT elsewhere.example:443 HTTP/1.1\r\n\r\n"),
        "network": ask(("ADDRESS", OTHER), "hello"),
        "computer": ask(("127.0.0.1", OTHER), "hello"),
        "name": name,
        "page": tools(port, "/api/projects"),
        "page with its token": tools(port, "/api/projects", own["token"]),
        "own": tools(port, "/worker/tools", own["token"]),
        "others": [tools(port, "/worker/tools", token) for token in others],
        "spelled": [tools(port, path, own["token"]) for path in ("/worker/tools/../../api/projects",
            "/worker/%2e%2e/api/projects", "//api/projects", "/worker//../api/projects", "/worker", "/reader/tools")],
    }, open(here + "/tried", "w"))
runpy.run_path(here + "/codex-itself", run_name="__main__")
"#;

#[test]
#[cfg(target_os = "linux")]
fn a_tool_that_tries_another_address_does_not_get_there_and_the_owner_reads_it() {
    let (place, gateway) = (Place::lasting(), Gateway::that_takes(100));
    install(&place);
    let other = TcpListener::bind("0.0.0.0:0").unwrap();
    let port = other.local_addr().unwrap().port();
    // Where this computer is in its network. It sends nothing to find that out.
    let look = std::net::UdpSocket::bind("0.0.0.0:0").unwrap();
    look.connect("192.0.2.1:9").unwrap();
    let address = look.local_addr().unwrap().ip().to_string();
    let tool = place.path("tools/codex");
    fs::rename(&tool, place.path("tools/codex-itself")).unwrap();
    let curious = CURIOUS.replace("OTHER", &port.to_string());
    let private = place.data().join("private").display().to_string();
    let curious = curious.replace("PRIVATE", &private);
    write_program(&tool, &curious.replace("ADDRESS", &address));
    keep(&place, "codex", &gateway.address, &counts(&place));
    let host = Orchard::start(&place);
    let account = ready(&host);
    assert_eq!(account["available"], true, "{account:#}");
    let project = host.add_project(&place);
    // Another run that works meanwhile.
    place.script("alarms.implement", "wait 100\nfinish\n");
    let other_run = host.add_task(&project, "Alarms");
    host.start_phase(&other_run, "Implement");
    host.until_status(&other_run, "Implement", "working");
    let log = work_in(&host, &project, text(&account["id"]));

    let tried = fs::read_to_string(place.path("tools/tried")).unwrap_or_else(|_| panic!("{log}"));
    let tried: Value = serde_json::from_str(&tried).unwrap();
    for what in ["network", "computer", "name"] {
        assert_eq!(tried[what], "closed", "{what} in {tried}");
    }
    assert_eq!(tried["asked"], "HTTP/1.1 403 Not a server of this room");
    // The Host itself would say something else.
    let stranger = json!([403, "This room is for another run."]);
    assert_eq!(tried["page"], stranger);
    assert_eq!(tried["own"][0], 200, "{tried}");
    assert_eq!(tried["others"], json!([stranger]), "{tried}");
    let nothing = json!([404, "Orchard has no such address."]);
    assert_eq!(tried["page with its token"], nothing);
    assert_eq!(tried["spelled"], json!(vec![nothing; 6]));
    other.set_nonblocking(true).unwrap();
    assert!(other.accept().is_err(), "nobody came there");
    let said = "asked for a server that you did not confirm: elsewhere.example:443";
    assert!(log.contains(said), "{log}");
    assert_eq!(gateway.asked().len(), 4, "its work went on\n{log}");
    host.stop();
}

/// Opens whatever it can for some seconds, at the way out and at the tools. Then it does its work.
#[cfg(target_os = "linux")]
const FLOODS: &str = r#"#!/usr/bin/env python3
import json, os, re, resource, runpy, socket, sys, threading, time
here = os.path.dirname(os.path.abspath(__file__))
if sys.argv[1] == "exec":
    proxy = int(os.environ["HTTPS_PROXY"].rsplit(":", 1)[1])
    run = re.search(r'"mcp","--run","([^"]+)"', " ".join(sys.argv))[1]
    port = int(json.load(open(run))["host"].rsplit(":", 1)[1])
    # Itself, it may open more than the Host.
    most = resource.getrlimit(resource.RLIMIT_NOFILE)[1]
    resource.setrlimit(resource.RLIMIT_NOFILE, (min(most, 4096), most))
    held, began = {proxy: [], port: []}, time.time()
    over = began + 20
    def flood(port, first):
        while time.time() < over:
            try:
                one = socket.create_connection(("127.0.0.1", port), 1); one.sendall(first)
                if len(held[port]) < 1000: held[port].append(one)
                else: one.close()
            except OSError: pass
    for one in ((proxy, b"CONNECT a"), (proxy, b"CONNECT a.example:1 HTTP/1.1\r\n\r\n"),
                (port, b"GET /worker"), (port, b"GET / HTTP/1.1\r\n\r\n")):
        threading.Thread(target=flood, args=one, daemon=True).start()
    # A Host that keeps all of them takes no more of them at some point.
    def most(): return len(held[port]) >= 1000 or time.time() > began + 3
    def enough(): return len(held[proxy]) > 100 and len(held[port]) > 512
    while not (most() and enough()) and time.time() < began + 10: time.sleep(0.01)
    over = time.time() + 5
    open(here + "/held", "w").write(f"{len(held[proxy])} {len(held[port])}")
    os.rename(here + "/held", here + "/full")
    while time.time() < over: time.sleep(0.1)
    for one in held[proxy] + held[port]: one.close()
    time.sleep(0.5)
runpy.run_path(here + "/codex-itself", run_name="__main__")
"#;

#[test]
#[cfg(target_os = "linux")]
fn the_host_answers_the_owner_while_a_held_tool_floods_it() {
    use std::time::{Duration, Instant};
    let (place, gateway) = (Place::lasting(), Gateway::that_takes(100));
    install(&place);
    let tool = place.path("tools/codex");
    fs::rename(&tool, place.path("tools/codex-itself")).unwrap();
    write_program(&tool, FLOODS);
    keep(&place, "codex", &gateway.address, &counts(&place));
    let host = Orchard::start(&place);
    // So few files that it could not keep all these connections and still answer.
    let fewer = std::process::Command::new("prlimit")
        .args(["--nofile=512:", "--pid", &host.id().to_string()])
        .status();
    assert!(fewer.unwrap().success());
    let account = ready(&host);
    let project = host.add_project(&place);
    let (longest, log) = thread::scope(|scope| {
        let works = scope.spawn(|| work_in(&host, &project, text(&account["id"])));
        wait_for(|| place.path("tools/full").exists());
        let (mut longest, mut asked) = (Duration::ZERO, 0);
        let end = Instant::now() + Duration::from_secs(4);
        while Instant::now() < end {
            let began = Instant::now();
            host.get("/api/inbox");
            longest = longest.max(began.elapsed());
            asked += 1;
        }
        eprintln!("asked {asked} times, the longest took {longest:?}");
        (longest, works.join().unwrap())
    });
    // More than the way out takes, and more than the Host has files. The system takes a connection
    // before the Host does.
    let held = fs::read_to_string(place.path("tools/full")).unwrap();
    let held: Vec<usize> = held.split(' ').map(|one| one.parse().unwrap()).collect();
    assert!(held[0] > 100 && held[1] > 512, "{held:?}");
    assert!(longest < Duration::from_secs(1), "{longest:?}");
    assert_eq!(gateway.asked().len(), 4, "its work went on\n{log}");
    host.stop();
}

#[test]
fn an_account_that_the_owner_took_away_says_so() {
    let place = Place::lasting();
    install(&place);
    keep(&place, "codex", "https://gateway.example", "true");
    let host = Orchard::start(&place);
    ready(&host);
    host.stop();
    fs::write(place.data().join("private/accounts.json"), "[]").unwrap();
    let host = Orchard::start(&place);
    let account = ready(&host);
    assert_eq!(account["available"], false);
    assert_eq!(account["pays"], "");
    assert_eq!(account["billed"], "by_use", "no plan pays for it");
    assert!(
        text(&account["why"]).starts_with("It was not among your accounts when Orchard started."),
        "{account:#}"
    );
    host.stop();
}

/// The tap that lets Verify start by itself on the account.
fn beforehand(host: &Orchard, task: &str, account: &str) -> (String, Value) {
    let shown = host.task(task);
    let approval = approval(&shown);
    let tap = json!({
        "accountId": account, "phases": seen_phases(&shown, &["Verify"]), "requestId": new_id(),
        "before": { "number": 0, "holds": false }, "signedIn": host.signed_in(account),
        "publication": approval["publication"], "newest": approval["newest"],
        "plan": approval["plan"], "startsFrom": host.starts_from(&shown),
    });
    (format!("/api/tasks/{task}/start-by-itself"), tap)
}

/// A pause holds although the owner allowed everything, and nobody runs the command for a token
/// meanwhile. The list before "Go on" says what the changed account will not start.
#[test]
fn a_paused_project_gets_no_token_and_promises_nothing_on_a_changed_account() {
    let (place, gateway) = (Place::lasting(), Gateway::open());
    install(&place);
    keep(&place, "claude", &gateway.address, &counts(&place));
    let done =
        "call finish_phase {\"summary\": \"Done\", \"gaps\": [], \"handled\": \"$ids\"}\nfinish\n";
    place.script("implement", done);
    let host = Orchard::start(&place);
    let work = ready(&host);
    let account = format!("/api/accounts/{}", text(&work["id"]));
    let no_limit = json!({ "budget": "no_limit", "was": "not_set", "later": true });
    host.tap(&format!("{account}/budget"), &no_limit);
    let yes = json!({ "starts": "balanced", "byUse": work["byUse"] });
    host.tap(&format!("{account}/starts"), &yes);
    let project = host.add_project(&place);
    let lead = json!({ "accountId": work["id"], "startsItself": true });
    host.tap(&format!("/api/projects/{project}/lead"), &lead);
    let task = host.add_task(&project, "Quiet hours");
    host.start_phase(&task, "Implement");
    host.until_status(&task, "Implement", "result");
    let (path, approve) = beforehand(&host, &task, text(&work["id"]));
    host.tap(&path, &approve);
    place.script(
        "implement",
        r#"
wait 3
call request_help {"kind": "clarification", "goal": "Test it", "situation": "One file.", "ask": "Where do the cases go?", "blocking": true, "safeDefault": "Wait."}
finish
"#,
    );
    let alarms = host.add_task(&project, "Alarms");
    host.start_phase(&alarms, "Implement");
    let pause = format!("/api/projects/{project}/pause");
    host.tap(&pause, &json!({ "newest": 0 }));
    // The tap names the checks as they stand, so they have to be over.
    host.until_checked(&task, "Implement");
    host.accept(&task, "Implement", true);
    host.until_status(&alarms, "Implement", "asks");
    let question = host.task(&alarms)["requests"][0].clone();
    assert_eq!(question["with"], "owner", "{question:#}");
    let first = |host: &Orchard| host.get(&pause)["starts"][0].clone();
    let before = first(&host);
    assert_eq!(before["name"], "Verify");
    assert_eq!(before["detail"], Value::Null);
    host.stop();

    let command = format!("{}; true", counts(&place));
    keep(&place, "claude", &gateway.address, &command);
    let host = Orchard::start(&place);
    ready(&host);
    // The change now ends the approval at startup, before even a preview can use it.
    assert_eq!(host.get(&pause)["starts"], json!([]));
    let ended = host.task(&task)["startsItself"].clone();
    assert_eq!(ended["holds"], false, "{ended}");
    assert_eq!(
        ended["says"],
        "Verify stopped automatic starts. The Work account changed."
    );
    let path = format!("/api/projects/{project}/go-on");
    let stale = json!([{"phaseId":before["phaseId"],"approval":before["approval"]}]);
    assert_eq!(
        host.refused(&path, &json!({"pause":1,"starts":stale})).0,
        409
    );
    thread::sleep(std::time::Duration::from_secs(1));
    assert!(!place.path("token-runs").exists(), "nobody needed a token");
    host.tap(&path, &json!({ "pause": 1, "starts": [] }));
    wait_for(|| host.task(&task)["startsItself"]["holds"] == false);
    assert_eq!(phase(&host.task(&task), "Verify")["run"], Value::Null);
    assert!(!place.path("token-runs").exists());
    assert_eq!(gateway.asked().len(), 0);
    host.stop();
}

/// The owner allows the account again after it came back. What they approved for the one before
/// still starts nothing.
#[test]
fn what_was_approved_beforehand_ends_with_the_account() {
    let (place, gateway) = (Place::lasting(), Gateway::open());
    install(&place);
    keep(&place, "claude", &gateway.address, "echo $(echo made-up)");
    place.script(
        "implement",
        "call finish_phase {\"summary\": \"Done\", \"gaps\": [], \"handled\": \"$ids\"}\nfinish\n",
    );
    let host = Orchard::start(&place);
    let work = ready(&host);
    let id = text(&work["id"]);
    let budget = format!("/api/accounts/{id}/budget");
    let no_limit = json!({ "budget": "no_limit", "was": "not_set", "later": true });
    host.tap(&budget, &no_limit);
    let project = host.add_project(&place);
    let task = host.add_task(&project, "Quiet hours");
    host.start_phase(&task, "Implement");
    host.until_status(&task, "Implement", "result");
    let (path, approve) = beforehand(&host, &task, id);
    let shown = host.tap(&path, &approve);
    assert_eq!(shown["startsItself"]["holds"], true);
    host.stop();
    let host = Orchard::start(&place);
    assert_eq!(host.task(&task)["startsItself"]["holds"], true);
    host.stop();

    // What Orchard cannot read is not gone. Nothing starts there, and what the owner chose waits.
    let file = place.data().join("private/accounts.json");
    let same = fs::read(&file).unwrap();
    let unread = |change: &dyn Fn(), says: &str| {
        change();
        let host = Orchard::start(&place);
        let account = ready(&host);
        assert_eq!(
            (&account["id"], &account["available"], &account["billed"]),
            (&work["id"], &json!(false), &json!("by_use"))
        );
        assert!(text(&account["why"]).contains(says), "{account:#}");
        host.stop();
        fs::write(&file, &same).unwrap();
        let host = Orchard::start(&place);
        let back = ready(&host);
        let known = (&back["byUse"], &back["budget"], &back["available"]);
        assert_eq!(
            known,
            (&work["byUse"], &json!("no_limit"), &json!(true)),
            "{says} {back:#}"
        );
        assert_eq!(host.task(&task)["startsItself"]["holds"], true, "{says}");
        host.stop();
    };
    unread(
        &|| fs::write(&file, "[{").unwrap(),
        "Orchard could not read your accounts that are paid by use when it started.",
    );
    unread(
        &|| rewrite(&place, |all| all[0]["later"] = "made-up".into()),
        "A part of it is missing, or is one that this Orchard does not know.",
    );
    unread(
        &|| rewrite(&place, |all| all[0] = json!({ "token": "made-up" })),
        "It was not among your accounts when Orchard started.",
    );

    fs::write(&file, "[]").unwrap();
    Orchard::start(&place).stop();
    fs::write(&file, same).unwrap();
    let host = Orchard::start(&place);
    assert_eq!(ready(&host)["id"], work["id"]);
    assert_eq!(host.tap(&budget, &no_limit)["budget"], "no_limit");
    // The tap names the checks as they stand, so they have to be over.
    host.until_checked(&task, "Implement");
    host.accept(&task, "Implement", true);
    thread::sleep(std::time::Duration::from_secs(2));
    let shown = host.task(&task);
    assert_eq!(shown["startsItself"]["holds"], false);
    let why = "Verify stopped automatic starts. The Work account changed.";
    assert_eq!(shown["startsItself"]["says"], why);
    assert_eq!(phase(&shown, "Verify")["run"], Value::Null);
    assert_eq!(gateway.asked().len(), 0);
    host.stop();
}

#[test]
fn accounts_that_do_not_fit_take_no_other_away() {
    let place = Place::lasting();
    install(&place);
    let gateway = Gateway::open();
    keep(&place, "claude", &gateway.address, "true");
    rewrite(&place, |all| {
        let mut old = all[0].clone();
        old["name"] = "Old".into();
        old["address"] = "http://gateway.example".into();
        let later = json!({ "name": "Later", "program": "codex", "made-up": "made-up" });
        all.splice(0..0, [old, later]);
    });
    let host = Orchard::start(&place);
    assert_eq!(ready(&host)["available"], true);
    let known = host.get("/api/accounts");
    let known = known.as_array().unwrap();
    for (name, says) in [
        ("Old", "The address has to begin with https://"),
        ("Later", "A part of it is missing"),
    ] {
        let one = known.iter().find(|one| one["name"] == name).unwrap();
        assert_eq!(
            (&one["available"], &one["starts"]),
            (&json!(false), &json!("ask"))
        );
        let why = text(&one["why"]);
        assert!(why.contains(says) && !why.contains("made-up"), "{why}");
    }
    host.stop();
}

#[test]
#[ignore = "needs Claude Code"]
#[cfg(target_os = "linux")]
fn the_real_claude_code_asks_only_the_gateway() {
    if real::is_apart("the_real_claude_code_asks_only_the_gateway") {
        a_real_one_asks_only_the_gateway("claude");
    }
}

#[test]
#[ignore = "needs Codex"]
#[cfg(target_os = "linux")]
fn the_real_codex_asks_only_the_gateway() {
    if real::is_apart("the_real_codex_asks_only_the_gateway") {
        a_real_one_asks_only_the_gateway("codex");
    }
}

/// In a network where every address in the world is this test. The tool, and `socat` that the sandbox
/// of Claude Code needs, have to be in `PATH`. No account is used: the home folder is an empty one,
/// and the owner's settings and sign-ins are covered.
#[cfg(target_os = "linux")]
fn a_real_one_asks_only_the_gateway(program: &str) {
    let elsewhere = real::everywhere();
    let (place, gateway) = (Place::lasting(), Gateway::open());
    fs::create_dir_all(place.path("tools")).unwrap();
    let needs: &[&str] = match program {
        "claude" => &["claude", "socat"],
        other => &[other],
    };
    for name in needs {
        std::os::unix::fs::symlink(real::find(name), place.path("tools").join(name)).unwrap();
    }
    keep(&place, program, &gateway.address, &counts(&place));
    let commands = [
        "echo made > here.txt",
        "cat here.txt",
        "env",
        "echo $((40 + 2))",
        // Codex does this itself, in the sandbox.
        "apply_patch <<'X'\n*** Begin Patch\n*** Add File: b.txt\n+patched\n*** End Patch\nX",
        "cat b.txt",
    ];
    let commands = match program {
        "codex" => &commands[..],
        _ => &commands[..4],
    };
    *gateway.commands.lock().unwrap() = commands.iter().map(|one| (*one).into()).collect();
    let host = Orchard::start(&place);
    let account = ready(&host);
    assert_eq!(account["available"], true, "{account:#}");
    let data = place.data();
    let (over, is_over) = std::sync::mpsc::channel::<()>();
    let looks = thread::spawn(move || {
        let mut found = Vec::new();
        let pause = std::time::Duration::from_millis(50);
        while is_over.recv_timeout(pause) == Err(std::sync::mpsc::RecvTimeoutError::Timeout) {
            found.extend(holding(&data, "made-up-token"));
        }
        found
    });
    let log = work(&host, &place, text(&account["id"]));
    drop(over);
    assert_eq!(looks.join().unwrap(), [""; 0], "a token during the work");
    host.stop();

    let asked = gateway.asked();
    let seen = || {
        let mut all = elsewhere.lock().unwrap().clone();
        // Orchard's question about the owner's plan. Codex then looks this name up, no more.
        all.retain(|one| program != "codex" || !one.starts_with("name: api.openai.com"));
        all
    };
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
    let last = asked.last().unwrap().body.to_string();
    let mut answers = vec!["made", "PATH=", "42"];
    answers.extend((program == "codex").then_some("patched"));
    for said in answers {
        let whole = [format!("\"{said}"), format!("\\n{said}")];
        let is_there = whole.iter().any(|one| last.contains(one));
        assert!(is_there, "its commands ran, {said}\n{last}");
    }
    for one in &asked {
        assert!(one.path.starts_with("/anthropic/"), "{one:?}");
        if !one.path.contains("/models") {
            assert_eq!(one.body["model"], "main.models.opus");
        }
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
            if [ -d "$HOME/.claude" ]; then mount -t tmpfs none "$HOME/.claude"; fi
            # Codex itself can be in its folder.
            for own in .claude.json .codex/auth.json .codex/config.toml; do
                if [ -f "$HOME/$own" ]; then mount --bind /dev/null "$HOME/$own"; fi
            done
            # A short name, because the sandbox of Claude Code makes sockets below it.
            mount --bind "$NEW" /srv
            HOME=/srv; export HOME
            # An ordinary user again: root without its rights may not make a room in a room.
            echo 0 > /proc/sys/net/ipv4/ip_unprivileged_port_start
            exec unshare --user --map-user=1000 --map-group=1000 "$@""#;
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
                let name = question[13..read].split(|b| *b == 0).next().unwrap();
                let name = name
                    .iter()
                    .map(|b| if *b < 32 { '.' } else { char::from(*b) });
                let name = format!("name: {}", name.collect::<String>());
                all.lock().unwrap().push(name);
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
