//! Whether a long brief reaches a model whole, through the real Codex. In place of the model stands
//! a server of this test, so nobody signs in and nothing is paid. Without Codex there is nothing to
//! ask, and the test says so.

use std::{
    env, fs,
    io::{BufRead, BufReader, Read, Write},
    net::TcpListener,
    path::Path,
    process::Command,
    sync::mpsc::{Receiver, channel},
    thread,
};

use orchard_runner::{
    Adapter, Assignment, ByUse, Codex, McpCommand, Name, RunFolder, TokenCommand, Toolbox,
};
use serde_json::{Value, json};

/// Codex treats a model that it knows in another way than one that only a gateway knows.
const MODELS: [&str; 2] = ["gpt-6-luna", "main.models.opus"];

#[test]
fn a_long_brief_reaches_the_model_whole() {
    let path = env::var("PATH").unwrap();
    let on_path = |name| {
        let found = env::split_paths(&path).map(|dir| dir.join(name));
        found.filter_map(|one| one.canonicalize().ok()).next()
    };
    if on_path("codex").is_none() {
        println!("Codex is not installed, so nothing was tried");
        return;
    }
    let node = on_path("node").unwrap();
    // Three bytes for each character, because Codex counts bytes. Ten times what it takes by
    // itself. With much more it makes room in the model's memory, which no limit changes.
    let line = |n: usize| format!("line-{n:05} {}", "長".repeat(88));
    let brief: Vec<String> = (0..1300).map(line).collect();
    let brief = brief.join("\n");

    for model in MODELS {
        let requests = asked_by_codex(&path, &node, model, &brief);
        let offered = orchards(&requests[0]);
        assert_eq!(offered, ["get_brief"], "{model} calls it without a script");
        let last = &requests[requests.len() - 1];
        let answer = answer(last).unwrap_or_else(|| panic!("{model} got no answer: {last}"));
        let lost: Vec<&str> = brief.lines().filter(|one| !answer.contains(one)).collect();
        assert!(
            lost.is_empty(),
            "{model} did not get {} lines, the first is {}",
            lost.len(),
            &lost[0][..10]
        );
    }
}

/// Everything that Codex sent to the model while it read its brief.
fn asked_by_codex(path: &str, node: &Path, model: &str, brief: &str) -> Vec<Value> {
    let dir = tempfile::tempdir_in(env!("CARGO_TARGET_TMPDIR")).unwrap();
    let root = dir.path().canonicalize().unwrap();
    let make = |name: &str| {
        let path = root.join(name);
        fs::create_dir_all(&path).unwrap();
        path
    };
    let (folder, private) = (make("work"), make("private"));
    // Otherwise Codex looks for instructions in the folders above, which are closed to it.
    make("work/.git");
    let run = RunFolder::open(&private, &Name::new("run-1").unwrap()).unwrap();
    let token = run.write_token("a-token").unwrap();
    let text = root.join("brief");
    fs::write(&text, brief).unwrap();
    let server = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/orchard-mcp.mjs");
    let args = [&server, &token, &root.join("asked"), &text];
    let tools = Toolbox::new(path, &env::home_dir().unwrap());
    let assignment = Assignment {
        folder,
        scratch: make("scratch"),
        private,
        run,
        generation: 1,
        readable: tools.readable,
        files: tools.files,
        task: "Read your brief".into(),
        mcp: McpCommand {
            program: node.into(),
            args: args.map(|one| one.to_str().unwrap().into()).into(),
            tools: vec!["get_brief".into()],
        },
        token: Some(TokenCommand {
            program: "/bin/echo".into(),
            args: vec!["made-up".into()],
        }),
        model: Some(model.into()),
        effort: None,
        path: tools.path,
        env: tools.env,
    };
    let (address, asked) = in_place_of_the_model();
    let codex = Codex {
        by_use: Some(ByUse {
            address,
            headers: Vec::new(),
            model: model.into(),
            id: "test".into(),
        }),
        ..Codex::installed(path)
    };
    let launch = codex.prepare(&assignment).unwrap();
    let output = Command::new(launch.program)
        .args(launch.args)
        .env_clear()
        .envs(launch.env)
        .current_dir(launch.folder)
        .stdin(fs::File::open(launch.stdin.unwrap()).unwrap())
        .output()
        .unwrap();
    // A setting that a later Codex does not know ends here.
    assert!(output.status.success(), "{output:?}");
    asked.try_iter().collect()
}

/// Asks for the brief in its first answer, and only there.
fn in_place_of_the_model() -> (String, Receiver<Value>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let address = format!("http://{}", listener.local_addr().unwrap());
    let (send, asked) = channel();
    thread::spawn(move || {
        let mut is_first = true;
        for stream in listener.incoming() {
            let mut stream = BufReader::new(stream.unwrap());
            let (mut head, mut length) = (String::new(), 0);
            while !head.ends_with("\r\n\r\n") {
                let mut line = String::new();
                if stream.read_line(&mut line).unwrap() == 0 {
                    break;
                }
                if let Some((name, value)) = line.split_once(": ")
                    && name.eq_ignore_ascii_case("content-length")
                {
                    length = value.trim().parse().unwrap();
                }
                head.push_str(&line);
            }
            let mut body = vec![0; length];
            stream.read_exact(&mut body).unwrap();
            // It also asks for a list of models, which many gateways do not have.
            let (status, said) = match serde_json::from_slice::<Value>(&body) {
                Ok(body) => {
                    let said = events(is_first);
                    is_first = false;
                    // The test may have failed already.
                    let _ = send.send(body);
                    (200, said)
                }
                Err(_) => (404, String::new()),
            };
            let _ = write!(
                stream.get_mut(),
                "HTTP/1.1 {status} So\r\nContent-Type: text/event-stream\r\n\
                 Connection: close\r\nContent-Length: {}\r\n\r\n{said}",
                said.len()
            );
        }
    });
    (address, asked)
}

fn events(asks: bool) -> String {
    let item = match asks {
        true => json!({ "type": "function_call", "id": "f", "call_id": "c", "name": "get_brief",
            "namespace": "mcp__orchard", "arguments": "{}" }),
        false => json!({ "type": "message", "id": "m", "role": "assistant",
            "content": [{ "type": "output_text", "text": "Done" }] }),
    };
    let usage = json!({ "input_tokens": 1, "output_tokens": 1, "total_tokens": 2 });
    let all = [
        json!({ "type": "response.created", "response": { "id": "r" } }),
        json!({ "type": "response.output_item.done", "output_index": 0, "item": item }),
        json!({ "type": "response.completed", "response": { "id": "r", "usage": usage } }),
    ];
    let line = |event: &Value| {
        format!(
            "event: {}\ndata: {event}\n\n",
            event["type"].as_str().unwrap()
        )
    };
    all.iter().map(line).collect()
}

/// What the call brought, as the model gets it.
fn answer(body: &Value) -> Option<String> {
    let mut input = body["input"].as_array()?.iter();
    let output = &input.find(|one| one["type"] == "function_call_output")?["output"];
    let parts = output.as_array().into_iter().flatten();
    let parts: String = parts.filter_map(|part| part["text"].as_str()).collect();
    Some(output.as_str().map_or(parts, Into::into))
}

/// The tools of Orchard that the model can call by themselves. Some models get the list of tools
/// as the first part of the input.
fn orchards(body: &Value) -> Vec<String> {
    let lists = [&body["tools"], &body["input"][0]["tools"]].map(Value::as_array);
    let spaces = lists.into_iter().flatten().flatten();
    let own = spaces.filter(|one| one["name"] == "mcp__orchard");
    let tools = own.filter_map(|one| one["tools"].as_array()).flatten();
    tools
        .map(|tool| tool["name"].as_str().unwrap().to_owned())
        .collect()
}
