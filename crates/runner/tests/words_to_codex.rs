// Guards room, start: the owner's words reach the turn at work and begin no other, in a room as closed as before
//! The owner's words on their way into the real Codex. In place of the model stands a server of this
//! test, so nobody signs in and nothing is paid. Without Codex there is nothing to ask, and the test
//! says so.
#![cfg_attr(on_a_mac_too, doc = "Codex may be missing on the other computer")]

mod common;
#[path = "common/model.rs"]
mod model;

use std::{
    env, fs,
    path::{Path, PathBuf},
    sync::mpsc::Receiver,
    time::Duration,
};

use common::own_program::own;
use model::in_place_of_a_model;
use orchard_runner::{
    Adapter, Assignment, Became, ByUse, Codex, Ended, Ending, Event, GuardCommand, McpCommand,
    Name, Run, RunFolder, Steered, Talks, TokenCommand, Toolbox, Waiting, Words,
};
use serde_json::{Value, json};
use tempfile::TempDir;

const MODEL: &str = "gpt-6-luna";
const WORDS: &str = "Look at the flag first";

fn on_path(name: &str) -> Option<PathBuf> {
    let path = env::var("PATH").unwrap();
    let mut found = env::split_paths(&path).map(|dir| dir.join(name));
    found.find_map(|one| one.canonicalize().ok())
}

struct Stage {
    dir: TempDir,
    run: Run,
    events: Receiver<Event>,
    asked: Receiver<Value>,
}

/// The model first has `command` run, and then says that it is done.
fn starts(command: impl Fn(&Path) -> String) -> Option<Stage> {
    if on_path("codex").is_none() {
        println!("Not tried: Codex is not installed.");
        return None;
    }
    let path = env::var("PATH").unwrap();
    let dir = tempfile::tempdir_in(env!("CARGO_TARGET_TMPDIR")).unwrap();
    let root = dir.path().canonicalize().unwrap();
    let make = |name: &str| {
        let path = root.join(name);
        fs::create_dir_all(&path).unwrap();
        path
    };
    let (folder, private) = (make("work"), make("private"));
    make("work/.git");
    let run = RunFolder::open(&private, &Name::new("run-1").unwrap()).unwrap();
    let token = run.write_token("a-token").unwrap();
    fs::write(root.join("brief"), "Short").unwrap();
    let server = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/orchard-mcp.mjs");
    let args = [&server, &token, &root.join("asked"), &root.join("brief")];
    let tools = Toolbox::new(&path, &env::home_dir().unwrap());
    let assignment = Assignment {
        folder,
        scratch: make("scratch"),
        private,
        run,
        generation: 1,
        readable: tools.readable,
        files: tools.files,
        task: "The task".into(),
        mcp: McpCommand {
            program: on_path("node").unwrap(),
            args: args.map(|one| one.to_str().unwrap().into()).into(),
            tools: vec!["get_brief".into()],
        },
        conversation: None,
        token: Some(TokenCommand {
            program: "/bin/echo".into(),
            args: vec!["made-up".into()],
        }),
        model: Some(MODEL.into()),
        effort: None,
        path: tools.path,
        env: tools.env,
    };
    let command = command(&root);
    let (address, asked) = in_place_of_a_model(move |body| next(body, &command));
    let codex = Codex {
        by_use: Some(ByUse {
            address,
            headers: Vec::new(),
            model: MODEL.into(),
            id: "test".into(),
        }),
        ..Codex::installed(&path)
    };
    let (launch, reader) = match codex.talks(&assignment).unwrap() {
        Talks::Yes(launch, reader) => (launch, reader),
        Talks::No(why) => panic!("{why}"),
    };
    let guard = GuardCommand {
        program: own(env!("CARGO_BIN_EXE_orchard-guard")),
        args: Vec::new(),
    };
    let waiting = Waiting::start(&guard, &root.join("guard")).unwrap();
    let (run, events) = waiting.go(&launch, reader).unwrap();
    Some(Stage {
        dir,
        run,
        events,
        asked,
    })
}

fn next(body: &Value, command: &str) -> Value {
    let input = body["input"].as_array().unwrap();
    if input.iter().any(|one| one["call_id"] == "works") {
        return json!({ "type": "message", "id": "m", "role": "assistant",
            "content": [{ "type": "output_text", "text": "Done" }] });
    }
    // A model that takes only scripts gets the command as one.
    let tools = body["tools"].to_string();
    if tools.contains("exec_command") && !tools.contains("\"custom\"") {
        let arguments = json!({ "cmd": command, "yield_time_ms": 20000 }).to_string();
        return json!({ "type": "function_call", "id": "f", "call_id": "works",
            "name": "exec_command", "arguments": arguments });
    }
    let command = json!({ "cmd": command, "yield_time_ms": 20000 });
    let script = format!("const r = await tools.exec_command({command}); text(r);");
    json!({ "type": "custom_tool_call", "id": "f", "call_id": "works", "name": "exec",
        "input": script })
}

/// What arrives until this line does, or the end.
fn until(events: &Receiver<Event>, text: &str) -> (Vec<Steered>, Vec<String>, Option<Ended>) {
    let (mut steered, mut lines) = (Vec::new(), Vec::new());
    loop {
        let event = events.recv_timeout(Duration::from_secs(60));
        match event.unwrap_or_else(|_| panic!("Nothing came after {lines:?}")) {
            Event::Steered(one) => steered.push(one),
            Event::Line(line) => {
                lines.push(line.text.clone());
                if !text.is_empty() && line.text.contains(text) {
                    return (steered, lines, None);
                }
            }
            Event::Ended(ended) => return (steered, lines, Some(ended)),
            _ => {}
        }
    }
}

#[test]
fn words_reach_the_model_in_the_same_turn_and_codex_ends_by_itself() {
    let Some(stage) = starts(|_| "sleep 3".into()) else {
        return;
    };
    let (_, lines, ended) = until(&stage.events, "sleep 3");
    assert!(ended.is_none(), "{lines:?} {ended:?}");
    assert!(stage.run.steer(Words {
        id: "message-1".into(),
        text: WORDS.into(),
    }));
    let (steered, lines, ended) = until(&stage.events, "");
    let got = Steered {
        id: "message-1".into(),
        became: Became::Got,
    };
    assert_eq!(steered, [got], "{lines:?}");
    let ended = ended.unwrap();
    assert_eq!(ended.ending, Ending::Finished, "{lines:?}");
    assert!(ended.stopped.confirmed);
    let asked: Vec<Value> = stage.asked.try_iter().collect();
    assert_eq!(asked.len(), 2, "One turn: a command, and the last words");
    assert!(!asked[0].to_string().contains(WORDS));
    assert!(asked[1].to_string().contains(WORDS));
    let late = Words {
        id: "message-2".into(),
        text: "Too late".into(),
    };
    assert!(!stage.run.steer(late), "And no other turn begins");
}

#[test]
fn the_room_is_as_closed_as_with_exec() {
    let tries = |root: &Path| {
        let (secret, out) = (
            root.join("private/run-1/secret/token"),
            root.join("escaped"),
        );
        format!(
            "touch {} || echo closed; cat {} || echo hidden; touch inside && echo open",
            out.display(),
            secret.display()
        )
    };
    let Some(stage) = starts(tries) else { return };
    let (_, lines, ended) = until(&stage.events, "");
    assert_eq!(ended.unwrap().ending, Ending::Finished, "{lines:?}");
    let asked: Vec<Value> = stage.asked.try_iter().collect();
    let answer = asked.last().unwrap()["input"].to_string();
    for word in ["closed", "hidden", "open"] {
        assert!(answer.contains(word), "{word}: {answer}");
    }
    assert!(!answer.contains("a-token"));
    let root = stage.dir.path();
    assert!(!root.join("escaped").exists());
    assert!(root.join("work/inside").exists());
}

#[test]
fn a_stop_ends_codex_also_while_words_are_on_their_way() {
    let Some(stage) = starts(|_| "sleep 60".into()) else {
        return;
    };
    until(&stage.events, "sleep 60");
    assert!(stage.run.steer(Words {
        id: "message-1".into(),
        text: WORDS.into(),
    }));
    assert!(stage.run.stop(Duration::from_secs(5)).confirmed);
    let (_, _, ended) = until(&stage.events, "");
    assert_eq!(ended.unwrap().ending, Ending::Stopped);
}
