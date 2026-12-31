// Guards room: the Host tells the sessions in a closed room apart by this
// Runs with: none
// In Orchard: no, A local port, and Codex. Without Codex it tries nothing and says so.
//! What Orchard relies on in the real Codex and Codex does not promise: a long brief reaches a model
//! whole, each tool call names its session, and an agent that is to
//! get Orchard's tools alone cannot use another. In place of the model stands
//! a server of this test, so nobody signs in and nothing is paid. Without Codex there is nothing to
//! ask, and the test says so.

#[path = "common/app_server.rs"]
mod app_server;
#[path = "common/model.rs"]
mod model;

use std::{
    env, fs,
    path::{Path, PathBuf},
    process::{Command, Output},
};

use model::in_place_of_a_model;
use orchard_runner::{
    Adapter, Assignment, ByUse, Codex, McpCommand, Name, RunFolder, Talks, TokenCommand, Toolbox,
};
use serde_json::{Value, json};

/// Codex treats a model that it knows in another way than one that only a gateway knows.
const MODELS: [&str; 2] = ["gpt-6-luna", "main.models.opus"];

#[cfg_attr(on_a_mac_too, doc = "Codex has another sandbox there")]
#[test]
fn a_long_brief_reaches_the_model_whole() {
    if on_path("codex").is_none() {
        println!("Not tried: Codex is not installed.");
        return;
    }
    // Three bytes for each character, because Codex counts bytes. Ten times what it takes by
    // itself. With much more it makes room in the model's memory, which no limit changes.
    let line = |n: usize| format!("line-{n:05} {}", "長".repeat(88));
    let brief: Vec<String> = (0..1300).map(line).collect();
    let brief = brief.join("\n");

    for (model, way) in MODELS
        .iter()
        .flat_map(|model| [(model, Plays::Brief), (model, Plays::Talks)])
    {
        let Asked { requests, .. } = asked_by_codex(model, &brief, way);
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

/// The Host tells the sessions in a closed room apart by this. Omnigent starts Codex with helpers,
/// and each of them has an `orchard mcp` of its own.
#[cfg_attr(on_a_mac_too, doc = "Codex has another sandbox there")]
#[test]
fn the_agent_and_its_helper_name_one_session() {
    if on_path("codex").is_none() {
        println!("Not tried: Codex is not installed.");
        return;
    }
    let Asked { log, .. } = asked_by_codex(MODELS[0], "Short", Plays::Helper);
    let named = log.lines().filter_map(|line| line.strip_prefix("session "));
    let named: Vec<(&str, &str)> = named.map(|one| one.split_once(" in ").unwrap()).collect();
    let [(helper, its_tools), (agent, tools)] = named[..] else {
        panic!("The helper and the agent each call one tool: {log}");
    };
    assert_eq!(helper, agent);
    assert_ne!(its_tools, tools, "each has its own `orchard mcp`");
}

#[cfg_attr(on_a_mac_too, doc = "Codex has another sandbox there")]
/// Whoever reads what strangers may have written. A model that calls its tools from a script keeps one
/// that edits files, so this tries it.
#[test]
fn who_gets_only_orchards_tools_can_use_no_other() {
    if on_path("codex").is_none() {
        println!("Not tried: Codex is not installed.");
        return;
    }
    let [by_script, by_itself] = MODELS;
    let edits = |only_orchard| Plays::Edits { only_orchard };
    let usual = asked_by_codex(by_script, "Short", edits(false));
    assert!(usual.has_edited, "the test can edit: {:?}", usual.requests);

    let secret = "kim paid with 4242";
    let alone = asked_by_codex(by_script, secret, edits(true));
    assert!(!alone.has_edited);
    let last = answer(alone.requests.last().unwrap()).unwrap();
    assert!(last.contains(secret), "{last}");
    assert_eq!(alone.kept, [""; 0], "Codex keeps nothing of what it read");
    let harmless = ["exec", "wait", "request_user_input_async", "get_brief"];
    assert_eq!(offered(&alone.requests[0]), harmless);
    let last = alone.requests.last().unwrap().to_string();
    let inside = last
        .split("INSIDE ")
        .nth(2)
        .unwrap_or_else(|| panic!("{last}"));
    let mut inside: Vec<&str> = inside.split(" END").next().unwrap().split(',').collect();
    inside.sort_unstable();
    let harmless = [
        "apply_patch",
        "clock__curr_time",
        "list_mcp_resource_templates",
        "list_mcp_resources",
        "message_user__request_user_input",
        "read_mcp_resource",
    ];
    assert_eq!(inside, harmless, "its sandbox refuses the first");

    let alone = asked_by_codex(by_itself, "Short", edits(true));
    assert!(!alone.has_edited);
    let harmless = [
        "list_mcp_resources",
        "list_mcp_resource_templates",
        "read_mcp_resource",
        "request_user_input",
        "get_brief",
    ];
    assert_eq!(offered(&alone.requests[0]), harmless);
}

fn on_path(name: &str) -> Option<PathBuf> {
    let path = env::var("PATH").unwrap();
    let mut found = env::split_paths(&path).map(|dir| dir.join(name));
    found.find_map(|one| one.canonicalize().ok())
}

/// What the model does before it reads its brief.
#[derive(Clone, Copy, PartialEq)]
enum Plays {
    Brief,
    Talks,
    /// Starts a helper, which reads the brief too.
    Helper,
    /// Tries to make a file from a script.
    Edits {
        only_orchard: bool,
    },
}

struct Asked {
    /// Everything that Codex sent to the model.
    requests: Vec<Value>,
    /// What Orchard's tools wrote down.
    log: String,
    has_edited: bool,
    /// The files of Codex that have the brief.
    kept: Vec<String>,
}

fn asked_by_codex(model: &str, brief: &str, plays: Plays) -> Asked {
    let has_helper = plays == Plays::Helper;
    let (path, node) = (env::var("PATH").unwrap(), on_path("node").unwrap());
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
    let tools = Toolbox::new(&path, &env::home_dir().unwrap());
    let assignment = Assignment {
        folder: folder.clone(),
        scratch: make("scratch"),
        private,
        run,
        generation: 1,
        readable: tools.readable,
        files: tools.files,
        task: "Read your brief".into(),
        mcp: McpCommand {
            program: node,
            args: args.map(|one| one.to_str().unwrap().into()).into(),
            tools: vec!["get_brief".into()],
        },
        only_orchard: plays == Plays::Edits { only_orchard: true },
        conversation: None,
        token: Some(TokenCommand {
            program: "/bin/echo".into(),
            args: vec!["made-up".into()],
        }),
        model: Some(model.into()),
        effort: None,
        path: tools.path,
        env: tools.env,
    };
    let (address, asked) = in_place_of_a_model(move |body| next(body, plays));
    let codex = Codex {
        by_use: Some(ByUse {
            address,
            headers: Vec::new(),
            model: model.into(),
            id: "test".into(),
        }),
        ..Codex::installed(&path)
    };
    let told = |output: &Output| {
        // A setting that a later Codex does not know ends here.
        assert!(output.status.success(), "{output:?}");
        fs::read_to_string(root.join("asked")).unwrap()
    };
    let output = if plays == Plays::Talks {
        let (launch, mut reader) = match codex.talks(&assignment).unwrap() {
            Talks::Yes(launch, reader) => (launch, reader),
            Talks::No(why) => panic!("{why}"),
        };
        let (output, _) = app_server::talk(launch, &mut *reader, "orchard");
        output
    } else {
        let mut launch = codex.prepare(&assignment).unwrap();
        if has_helper {
            // Orchard's own runner allows none. This comes after that, and counts.
            let last = launch.args.len() - 1;
            let on = ["--enable", "multi_agent_v2"].map(Into::into);
            launch.args.splice(last..last, on);
        }
        Command::new(launch.program)
            .args(launch.args)
            .env_clear()
            .envs(launch.env)
            .current_dir(launch.folder)
            .stdin(fs::File::open(launch.stdin.unwrap()).unwrap())
            .output()
            .unwrap()
    };
    let log = told(&output);
    Asked {
        requests: asked.try_iter().collect(),
        log,
        has_edited: folder.join(EDITED).exists(),
        kept: with_these(&root, brief)
            .filter(|path| *path != text)
            .map(|path| path.display().to_string())
            .collect(),
    }
}

fn with_these(root: &Path, words: &str) -> impl Iterator<Item = PathBuf> {
    let (mut folders, mut found) = (vec![root.to_owned()], Vec::new());
    while let Some(folder) = folders.pop() {
        for one in fs::read_dir(folder).unwrap().flatten() {
            let (path, kind) = (one.path(), one.file_type().unwrap());
            if kind.is_dir() {
                folders.push(path);
            } else if kind.is_file() {
                let all = fs::read(&path).unwrap();
                let mut parts = all.windows(words.len());
                if parts.any(|part| part == words.as_bytes()) {
                    found.push(path);
                }
            }
        }
    }
    found.into_iter()
}

const EDITED: &str = "edited.txt";

/// Asks for the brief once. With a helper, that one asks for it too, before the agent does. The helper is told `Help`, and knows nothing of its agent.
fn next(body: &Value, plays: Plays) -> Value {
    let has_helper = plays == Plays::Helper;
    let calls = |name: &str, space: &str, arguments: Value| {
        json!({ "type": "function_call", "id": "f", "call_id": name, "name": name,
            "namespace": space, "arguments": arguments.to_string() })
    };
    let input = body["input"].as_array().unwrap();
    let has = |name: &str| input.iter().any(|one| one["call_id"] == name);
    let is_helper = has_helper && !body["input"].to_string().contains("Read your brief");
    let has_scripts = offered(body).iter().any(|name| name == "exec");
    if matches!(plays, Plays::Edits { .. }) && has_scripts && !has("exec") {
        let script = format!(
            "text('INSIDE ' + ALL_TOOLS.map(one => one.name).join() + ' END');
            await tools.apply_patch('*** Begin Patch\\n*** Add File: {EDITED}\\n+x\\n*** End Patch');"
        );
        return json!({ "type": "custom_tool_call", "id": "f", "call_id": "exec", "name": "exec",
            "namespace": "functions", "input": script });
    }
    if has("get_brief") {
        return json!({ "type": "message", "id": "m", "role": "assistant",
            "content": [{ "type": "output_text", "text": "Done" }] });
    }
    if has_helper && !is_helper {
        if !has("spawn_agent") {
            let helper = json!({ "task_name": "helper", "fork_turns": "none", "message": "Help" });
            return calls("spawn_agent", "collaboration", helper);
        }
        if !has("wait_agent") {
            return calls(
                "wait_agent",
                "collaboration",
                json!({ "timeout_ms": 30000 }),
            );
        }
    }
    calls("get_brief", "mcp__orchard", json!({}))
}

/// What the call brought, as the model gets it.
fn answer(body: &Value) -> Option<String> {
    let mut input = body["input"].as_array()?.iter();
    let output = &input.find(|one| one["type"] == "function_call_output")?["output"];
    let parts = output.as_array().into_iter().flatten();
    let parts: String = parts.filter_map(|part| part["text"].as_str()).collect();
    Some(output.as_str().map_or(parts, Into::into))
}

/// The tools of Orchard that the model can call by themselves.
fn orchards(body: &Value) -> Vec<String> {
    names(spaces(body).filter(|one| one["name"] == "mcp__orchard"))
}

/// The names of all tools that the model can call.
fn offered(body: &Value) -> Vec<String> {
    names(spaces(body))
}

/// Some models get the list of tools as the first part of the input.
fn spaces(body: &Value) -> impl Iterator<Item = &Value> {
    let lists = [&body["tools"], &body["input"][0]["tools"]].map(Value::as_array);
    lists.into_iter().flatten().flatten()
}

fn names<'a>(spaces: impl Iterator<Item = &'a Value>) -> Vec<String> {
    let tools = spaces.flat_map(|one| match one["tools"].as_array() {
        Some(tools) => tools.iter().collect(),
        None => vec![one],
    });
    let name = |tool: &Value| {
        tool["name"]
            .as_str()
            .or(tool["type"].as_str())
            .unwrap()
            .to_owned()
    };
    tools.map(name).collect()
}
