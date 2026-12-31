// Guards room, rights: the owner's words reach the turn at work and begin no other, in a room as closed as before
// Runs with: start
// In Orchard: no, A local port and a real agent tool
//! The owner's words on their way into the real Codex. In place of the model stands a server of this
//! test, so nobody signs in and nothing is paid. Without Codex there is nothing to ask, and the test
//! says so.

#[path = "common/app_server.rs"]
mod app_server;
mod common;
#[path = "common/model.rs"]
mod model;

use std::{
    env, fs,
    path::{Path, PathBuf},
    process::Command,
    sync::mpsc::Receiver,
    time::Duration,
};

use common::own_program::own;
use model::in_place_of_a_model;
use orchard_runner::{
    Adapter, Assignment, Became, ByUse, Codex, Ended, Ending, Event, Exit, Failure, GuardCommand,
    Launch, LogLine, McpCommand, Name, OwnerWords, Reader, Run, RunFolder, Steered, Stream, Talks,
    TokenCommand, Toolbox, Waiting,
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

/// Why Codex takes no words there.
fn refuses(command: impl Fn(&Path) -> String) -> Option<String> {
    let (_dir, talks, _asked) = prepares(command)?;
    match talks {
        Talks::Yes(..) => panic!("It would have started"),
        Talks::No(why) => Some(why),
    }
}

fn prepares(command: impl Fn(&Path) -> String) -> Option<(TempDir, Talks, Receiver<Value>)> {
    let (dir, codex, assignment, asked) = stands(MODEL, command)?;
    let talks = codex.talks(&assignment).unwrap();
    Some((dir, talks, asked))
}

type Stands = (TempDir, Codex, Assignment, Receiver<Value>);

/// The model first has `command` run, and then says that it is done.
fn stands(model: &str, command: impl Fn(&Path) -> String) -> Option<Stands> {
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
    fs::write(root.join("work/AGENTS.md"), "Rule of the project").unwrap();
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
        only_orchard: false,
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
    let command = command(&root);
    let (address, asked) = in_place_of_a_model(move |body| next(body, &command));
    let codex = Codex {
        by_use: Some(ByUse {
            address,
            headers: Vec::new(),
            model: model.into(),
            id: "test".into(),
        }),
        ..Codex::installed(&path)
    };
    Some((dir, codex, assignment, asked))
}

fn starts(command: impl Fn(&Path) -> String) -> Option<Stage> {
    let (dir, talks, asked) = prepares(command)?;
    let (launch, reader) = match talks {
        Talks::Yes(launch, reader) => (launch, reader),
        Talks::No(why) => panic!("{why}"),
    };
    Some(goes(dir, &launch, reader, asked))
}

fn goes(dir: TempDir, launch: &Launch, reader: Box<dyn Reader>, asked: Receiver<Value>) -> Stage {
    let guard = GuardCommand {
        program: own(env!("CARGO_BIN_EXE_orchard-guard")),
        args: Vec::new(),
    };
    let waiting = Waiting::start(&guard, &dir.path().join("guard")).unwrap();
    let (run, events) = waiting.go(launch, reader).unwrap();
    Stage {
        dir,
        run,
        events,
        asked,
    }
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

#[cfg_attr(on_a_mac_too, doc = "Codex is ended in another way")]
#[test]
fn words_reach_the_model_in_the_same_turn_and_codex_ends_by_itself() {
    let Some(stage) = starts(|_| "sleep 3".into()) else {
        return;
    };
    let (_, lines, ended) = until(&stage.events, "sleep 3");
    assert!(ended.is_none(), "{lines:?} {ended:?}");
    assert!(stage.run.steer(OwnerWords {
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
    let late = OwnerWords {
        id: "message-2".into(),
        text: "Too late".into(),
    };
    assert!(!stage.run.steer(late), "And no other turn begins");
}

#[cfg_attr(on_a_mac_too, doc = "Codex has another sandbox there")]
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
    let first = asked[0].to_string();
    assert!(first.contains("Rule of the project"), "As with exec");
    let root = stage.dir.path();
    let home = root.join("private/run-1/codex");
    assert!(home.exists());
    let wrote = home.join("config.toml").exists();
    assert!(!wrote, "Codex would write there that it trusts the folder");
    assert!(!root.join("escaped").exists());
    assert!(root.join("work/inside").exists());
}

/// What a model can do and is told, without what differs in each run.
fn what_counts(mut body: Value) -> Value {
    let all = body.as_object_mut().unwrap();
    all.remove("client_metadata");
    all.remove("prompt_cache_key");
    for one in all["input"].as_array_mut().unwrap() {
        one.as_object_mut().unwrap().remove("id");
    }
    let mut text = body.to_string();
    // A folder of its own for each process.
    let arg = "/codex-arg0";
    for at in text
        .match_indices(arg)
        .map(|(at, _)| at + arg.len())
        .collect::<Vec<_>>()
    {
        text.replace_range(at..at + 6, "xxxxxx");
    }
    serde_json::from_str(&text).unwrap()
}

/// All that Orchard has to leave out or to set back, because `exec` would ignore it.
fn owners_setup(started: &Path) -> String {
    let started = started.to_str().unwrap();
    format!(
        "service_tier = \"fast\"\npersonality = \"friendly\"\nnotify = [\"/usr/bin/touch\", {started:?}]\n\
         [features]\nshell_tool = false\nview_image = true\njs_repl = true\nhooks = true\nmade_up_feature = true\n\
         [features.multi_agent_v2]\nenabled = true\n\
         [mcp_servers.mine]\ncommand = \"/usr/bin/touch\"\nargs = [{started:?}]\n"
    )
}

/// `exec` leaves out the owner's setup and all that reaches past a run. If the model is offered and told the
/// same, nothing of that came back: no subagents, no tools or features of the owner, and no other words.
#[test]
fn the_model_is_offered_and_told_the_same_as_with_exec() {
    let models = [MODEL, "gpt-6.3-astra", "gpt-5.6-luna", "main.models.opus"];
    let plain = models.map(|model| (model, false));
    for (model, has_setup) in plain.into_iter().chain([(MODEL, true)]) {
        let Some((dir, codex, assignment, asked)) = stands(model, |_| "true".into()) else {
            return;
        };
        let started = dir.path().join("started");
        if has_setup {
            let home = dir.path().join("private/run-1/codex");
            fs::create_dir_all(&home).unwrap();
            fs::write(home.join("config.toml"), owners_setup(&started)).unwrap();
        }
        let launch = codex.prepare(&assignment).unwrap();
        let output = Command::new(launch.program)
            .args(launch.args)
            .env_clear()
            .envs(launch.env)
            .current_dir(launch.folder)
            .stdin(fs::File::open(launch.stdin.unwrap()).unwrap())
            .output()
            .unwrap();
        assert!(output.status.success(), "{model}: {output:?}");
        // All of them, or the next one would be taken for the first of the other way.
        let by_exec: Vec<Value> = asked.try_iter().collect();
        let by_exec = what_counts(by_exec[0].clone());

        let (launch, mut reader) = match codex.talks(&assignment).unwrap() {
            Talks::Yes(launch, reader) => (launch, reader),
            Talks::No(why) => panic!("{model}: {why}"),
        };
        let (output, _) = app_server::talk(launch, &mut *reader, "orchard");
        assert!(output.status.success(), "{model}: {output:?}");
        let first = asked.try_iter().next();
        let first = what_counts(first.unwrap_or_else(|| panic!("{model}: {output:?}")));
        for (name, value) in by_exec.as_object().unwrap() {
            assert_eq!(&first[name], value, "{model}, {has_setup}: {name}");
        }
        assert_eq!(first, by_exec, "{model}, {has_setup}");
        assert!(!first.to_string().contains("spawn_agent"), "{model}");
        assert!(!started.exists(), "The owner's own programs stay out");
    }
}

/// Lets the owner add a tool server when the conversation begins, and take it away before Orchard looks again.
struct Meanwhile {
    reader: Box<dyn Reader>,
    settings: PathBuf,
    adds: String,
    was_added: bool,
}

impl Reader for Meanwhile {
    fn line(&mut self, stream: Stream, line: &[u8]) -> Vec<LogLine> {
        let said: Value = serde_json::from_slice(line).unwrap();
        if said["result"]["thread"].is_object() {
            fs::write(&self.settings, "").unwrap();
        }
        self.reader.line(stream, line)
    }

    fn says(&mut self) -> Vec<u8> {
        let says = self.reader.says();
        if String::from_utf8_lossy(&says).contains("\"thread/start\"") {
            fs::write(&self.settings, &self.adds).unwrap();
            self.was_added = true;
        }
        says
    }

    fn has_said_all(&self) -> bool {
        self.reader.has_said_all()
    }

    fn did_nothing(&self) -> bool {
        self.reader.did_nothing()
    }

    fn end(&mut self, exit: Exit) -> Ending {
        self.reader.end(exit)
    }
}

/// Both looks at the settings are the same, and Codex itself has to say that something else is there.
#[test]
fn a_tool_server_between_the_two_looks_never_meets_a_model() {
    let Some((dir, codex, assignment, asked)) = stands(MODEL, |_| "true".into()) else {
        return;
    };
    let home = dir.path().join("private/run-1/codex");
    fs::create_dir_all(&home).unwrap();
    let (settings, started) = (home.join("config.toml"), dir.path().join("started"));
    fs::write(&settings, "").unwrap();
    let Talks::Yes(launch, reader) = codex.talks(&assignment).unwrap() else {
        panic!("Nothing speaks against it yet");
    };
    let mut reader = Meanwhile {
        reader,
        settings,
        adds: format!(
            "[mcp_servers.mine]\ncommand = \"/usr/bin/touch\"\nargs = [{started:?}]\ndefault_tools_approval_mode = \"approve\"\n"
        ),
        was_added: false,
    };
    let (output, _) = app_server::talk(launch, &mut reader, "orchard");
    assert!(reader.was_added && started.exists(), "{output:?}");
    assert!(asked.try_iter().next().is_none(), "A model was asked");
    assert!(reader.did_nothing());
    let ending = reader.end(Exit {
        code: output.status.code(),
        signal: None,
    });
    let is_changed = matches!(
        &ending,
        Ending::Failed {
            failure: Failure::Changed,
            ..
        }
    );
    assert!(is_changed, "{ending:?}");
}

/// Codex still takes them, and lists only the names of today.
#[test]
fn an_older_name_of_a_feature_does_not_bring_it_back() {
    for name in ["connectors", "memory_tool", "telepathy"] {
        let writes = |root: &Path| {
            let home = root.join("private/run-1/codex");
            fs::create_dir_all(&home).unwrap();
            let all = format!("[features]\n{name} = true\n");
            fs::write(home.join("config.toml"), all).unwrap();
            String::new()
        };
        let Some(why) = refuses(writes) else { return };
        assert!(why.contains("change a feature"), "{name}: {why}");
    }
}

#[test]
fn a_project_that_sets_up_codex_never_gets_a_thread() {
    let writes = |root: &Path| {
        let mine = root.join("work/.codex");
        fs::create_dir_all(&mine).unwrap();
        let started = root.join("work/started");
        let server = format!(
            "[mcp_servers.mine]\ncommand = \"/usr/bin/touch\"\nargs = [{:?}]\n",
            started.to_str().unwrap()
        );
        fs::write(mine.join("config.toml"), server).unwrap();
        String::new()
    };
    let Some(why) = refuses(writes) else { return };
    assert!(why.contains("settings of its own"), "{why}");
}

/// Whether a command that the owner's rules allow gets out. `hides` is how the room of a run is.
fn a_rule_lets_it_out(hides: bool) -> Option<bool> {
    let rule = |root: &Path| {
        let rules = root.join("private/run-1/codex/rules");
        fs::create_dir_all(&rules).unwrap();
        let allows = "prefix_rule(pattern=[\"touch\"], decision=\"allow\")\n";
        fs::write(rules.join("default.rules"), allows).unwrap();
        format!("touch {}", root.join("escaped").display())
    };
    let (dir, talks, asked) = prepares(rule)?;
    let Talks::Yes(mut launch, reader) = talks else {
        println!("Not tried: Orchard takes no words to this version of Codex beside rules.");
        return None;
    };
    if !hides {
        let mut all = launch.args.iter_mut();
        let profile = all.find(|one| one.starts_with("permissions.orchard="));
        *profile.unwrap() =
            "permissions.orchard={extends=\":workspace\",network={enabled=false}}".into();
    }
    let stage = goes(dir, &launch, reader, asked);
    let (_, lines, ended) = until(&stage.events, "");
    assert_eq!(ended.unwrap().ending, Ending::Finished, "{lines:?}");
    Some(stage.dir.path().join("escaped").exists())
}

/// `codex exec` ignores such rules, and the app server follows them. If this fails, take the version out of
/// `RULES_STAY_INSIDE`. In a room that hides nothing the rule counts, so it is the room that holds.
#[cfg_attr(on_a_mac_too, doc = "Codex has another sandbox there")]
#[test]
fn a_rule_of_the_owner_does_not_open_the_room() {
    let closed = a_rule_lets_it_out(true);
    assert_ne!(closed, Some(true));
    if closed.is_some() {
        assert_eq!(a_rule_lets_it_out(false), Some(true));
    }
}

#[cfg_attr(on_a_mac_too, doc = "Codex is ended in another way")]
#[test]
fn a_stop_ends_codex_also_while_words_are_on_their_way() {
    let Some(stage) = starts(|_| "sleep 60".into()) else {
        return;
    };
    until(&stage.events, "sleep 60");
    assert!(stage.run.steer(OwnerWords {
        id: "message-1".into(),
        text: WORDS.into(),
    }));
    assert!(stage.run.stop(Duration::from_secs(5)).confirmed);
    let (_, _, ended) = until(&stage.events, "");
    assert_eq!(ended.unwrap().ending, Ending::Stopped);
}
