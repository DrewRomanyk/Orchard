//! Codex through its app server, which takes the owner's words while a turn goes on. `codex exec` hears
//! nothing after its task. Its help calls the app server experimental, so whatever is not known here
//! ends in the usual way of running or in a refusal, and never in a run that is more open.

use std::{
    collections::HashMap,
    env, fs, mem,
    path::{Path, PathBuf},
};

use serde_json::{Map, Value, json};

use super::{
    Answered, CodexReader, Ending, Exit, Failure, LogLine, OFF, Reader, Stream, at, is_a_model,
    is_an_id, quoted,
};
use crate::{
    adapter::{Became, OwnerWords, Steered},
    step::Todo,
};

/// What the owner's own setup needs so that nothing of it gets into a run. `codex exec` can leave the
/// setup out, and the app server cannot.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub(super) struct LeavesOut {
    pub settings: Vec<String>,
    pub features: Vec<String>,
}

/// They change only how Codex looks to a person, or belong to a feature that is off in a run, or the
/// run has its own.
const NO_MATTER: &[&str] = &[
    "analytics",
    "check_for_update_on_startup",
    "desktop",
    "file_opener",
    "history",
    "marketplaces",
    "memories",
    "multi_agent",
    "notice",
    "notify",
    "personality",
    "plugins",
    "projects",
    "status_line",
    "tui",
];

/// Said to every run, because these hold also where the owner's setup says nothing.
pub(super) const ALWAYS: &[&str] = &[
    "notify=[]",
    "instructions=\"\"",
    "developer_instructions=\"\"",
];

/// What the run names itself. Without that the owner's setting would count.
#[derive(Debug, Clone, Copy)]
pub(super) struct Names {
    pub model: bool,
    pub effort: bool,
}

impl LeavesOut {
    /// `layers` as the app server names them. `Err` says in plain words what Orchard cannot leave out.
    pub fn of(layers: &Value, names: Names) -> Result<Self, String> {
        let Some(layers) = layers.as_array() else {
            return Err("Codex did not say which settings it follows".into());
        };
        let mut out = Self::default();
        for layer in layers {
            let from = at(layer, "/name/type");
            let Some(all) = layer["config"].as_object() else {
                return Err("Codex did not say which settings it follows".into());
            };
            let is_off = !at(layer, "/disabledReason").is_empty();
            match from {
                "sessionFlags" | "packagedDefaults" => {}
                // Also one that is empty or off now: its folder can hold more than this, and Codex can turn
                // it on by itself when a thread begins there.
                "project" => {
                    return Err("The project has settings of its own for Codex".into());
                }
                _ if all.is_empty() || is_off => {}
                "user" | "system" => out.leave(all, names)?,
                _ => return Err("Your organization sets how Codex works".into()),
            }
        }
        out.settings.sort();
        out.settings.dedup();
        out.features.sort();
        out.features.dedup();
        Ok(out)
    }

    fn leave(&mut self, all: &Map<String, Value>, names: Names) -> Result<(), String> {
        for (name, value) in all {
            match name.as_str() {
                "model" if names.model => {}
                "model_reasoning_effort" if names.effort => {}
                "service_tier" => self.settings.push("service_tier=\"default\"".into()),
                "mcp_servers" => {
                    for server in value.as_object().into_iter().flat_map(Map::keys) {
                        // One of that name would mix with Orchard's own.
                        if !is_plain(server) || server == "orchard" {
                            return Err("A tool server of yours in Codex has a name that Orchard cannot turn off".into());
                        }
                        self.settings
                            .push(format!("mcp_servers.{server}.enabled=false"));
                    }
                }
                "features" => {
                    for (feature, value) in value.as_object().into_iter().flatten() {
                        let is_known = OFF.contains(&feature.as_str()) || feature == "code_mode";
                        if value != false && !is_known {
                            if !is_plain(feature) {
                                return Err("Orchard cannot turn off a feature of Codex".into());
                            }
                            self.features.push(feature.clone());
                        }
                    }
                }
                name if NO_MATTER.contains(&name) => {}
                name => {
                    return Err(format!(
                        "Your settings of Codex have “{name}”, which Orchard cannot leave out of a run"
                    ));
                }
            }
        }
        Ok(())
    }
}

/// The versions of Codex in which a rule that allows a command does not let it out of a sandbox that hides
/// files, which that of a run does. In a sandbox that hides nothing it does. The test
/// `a_rule_of_the_owner_does_not_open_the_room` tries both with the installed one.
pub(super) const RULES_STAY_INSIDE: &[&str] = &["0.179.0"];

/// What Codex can find beside the settings that it names. `codex exec` can ignore it, and the app server
/// cannot.
#[derive(Debug, Default)]
pub(super) struct Rules {
    /// Of the owner and of the system.
    homes: Vec<PathBuf>,
    /// The whole folder, because it can also hold settings and rules of the project.
    project: Vec<PathBuf>,
}

impl Rules {
    /// `home` is the one of Codex in this run.
    pub fn of(home: Option<PathBuf>, folder: &Path) -> Self {
        let homes = [home, Some("/etc/codex".into())].into_iter().flatten();
        // Up to the folder with `.git`, which is where a project begins for Codex.
        let root = folder.ancestors().find(|above| above.join(".git").exists());
        let root = root.unwrap_or(folder);
        let inside = folder.ancestors().take_while(|at| at.starts_with(root));
        Self {
            homes: homes.map(|home| home.join("rules")).collect(),
            project: inside.map(|at| at.join(".codex")).collect(),
        }
    }

    /// The owner's own folder of Codex, as Codex finds it.
    pub fn home() -> Option<PathBuf> {
        let named = env::var_os("CODEX_HOME").filter(|home| !home.is_empty());
        named
            .map(PathBuf::from)
            .or_else(|| Some(env::home_dir()?.join(".codex")))
    }

    /// Whether nothing of the project counts.
    pub fn none(&self) -> Result<(), String> {
        match self.project.iter().all(is_empty) {
            true => Ok(()),
            false => Err("The project has settings of its own for Codex".into()),
        }
    }

    pub fn has_the_owners(&self) -> bool {
        !self.homes.iter().all(is_empty)
    }
}

/// Not if nobody can look.
fn is_empty(folder: &PathBuf) -> bool {
    match fs::read_dir(folder) {
        Ok(mut inside) => inside.next().is_none(),
        Err(error) => error.kind() == std::io::ErrorKind::NotFound,
    }
}

/// It stands in a dotted path, where everything else would need quotes.
fn is_plain(name: &str) -> bool {
    let plain = |b: u8| b.is_ascii_alphanumeric() || b == b'-' || b == b'_';
    !name.is_empty() && name.bytes().all(plain)
}

/// What a run begins with.
#[derive(Debug)]
pub(super) struct Begins {
    pub folder: String,
    pub task: String,
    pub model: Option<String>,
    /// The thread that it goes on with.
    pub earlier: Option<String>,
    /// Codex keeps the thread.
    pub is_kept: bool,
    pub names: Names,
    /// As the command line of this run has it.
    pub leaves_out: LeavesOut,
    pub rules: Rules,
}

const HELLO: i64 = 1;
const SETTINGS: i64 = 2;
const THREAD: i64 = 3;
const TURN: i64 = 4;
/// And then one more for each message.
const FIRST_WORDS: i64 = 100;

pub(super) struct TalkReader {
    begins: Begins,
    reader: CodexReader,
    says: Vec<u8>,
    thread: String,
    /// Words go to this turn only, and never to a later one.
    turn: Option<String>,
    is_over: bool,
    /// They came before the turn began.
    early: Vec<OwnerWords>,
    /// The ID of a message for each request that is not answered yet.
    asked: HashMap<i64, String>,
    next: i64,
    /// Sent, and neither repeated nor refused.
    open: Vec<String>,
    steered: Vec<Steered>,
    asks_for: Option<String>,
    is_shortened: bool,
}

impl TalkReader {
    pub fn new(begins: Begins) -> Self {
        let about =
            json!({ "name": "orchard", "title": null, "version": env!("CARGO_PKG_VERSION") });
        let hello = json!({ "clientInfo": about, "capabilities": null });
        let mut all = Self {
            begins,
            reader: CodexReader::default(),
            says: Vec::new(),
            thread: String::new(),
            turn: None,
            is_over: false,
            early: Vec::new(),
            asked: HashMap::new(),
            next: FIRST_WORDS,
            open: Vec::new(),
            steered: Vec::new(),
            asks_for: None,
            is_shortened: false,
        };
        all.ask(HELLO, "initialize", &hello);
        all
    }

    fn say(&mut self, line: &Value) {
        self.says.extend_from_slice(format!("{line}\n").as_bytes());
    }

    fn ask(&mut self, id: i64, method: &str, params: &Value) {
        self.say(&json!({ "id": id, "method": method, "params": params }));
    }

    /// Nothing more is said to it, so it ends by itself.
    fn fails(&mut self, ending: Ending) {
        self.reader.ending.get_or_insert(ending);
        self.ends();
    }

    fn ends(&mut self) {
        self.is_over = true;
        for words in mem::take(&mut self.early) {
            self.refuse(words.id);
        }
    }

    fn refuse(&mut self, id: String) {
        self.open.retain(|one| *one != id);
        let became = Became::Refused("The agent had just finished".into());
        self.steered.push(Steered { id, became });
    }

    fn give(&mut self, words: OwnerWords) {
        let id = self.next;
        self.next += 1;
        let params = json!({ "threadId": self.thread, "expectedTurnId": self.turn,
            "clientUserMessageId": words.id, "input": input(&words.text) });
        self.ask(id, "turn/steer", &params);
        self.asked.insert(id, words.id.clone());
        self.open.push(words.id);
    }

    fn answered(&mut self, id: i64, said: &Value) {
        if let Some(words) = self.asked.remove(&id) {
            // A yes only means that it was taken. The agent has it once the turn repeats it.
            if said["error"].is_object() && self.open.contains(&words) {
                self.refuse(words);
            }
            return;
        }
        if said["error"].is_object() {
            let why = at(said, "/error/message").to_owned();
            return self.fails(Ending::said(&why));
        }
        let result = &said["result"];
        match id {
            HELLO => {
                self.say(&json!({ "method": "initialized" }));
                let about = json!({ "cwd": self.begins.folder, "includeLayers": true });
                self.ask(SETTINGS, "config/read", &about);
            }
            // The owner can have changed them since Orchard looked. No thread began yet.
            SETTINGS => match LeavesOut::of(&result["layers"], self.begins.names) {
                Ok(now) if now == self.begins.leaves_out && self.begins.rules.none().is_ok() => {
                    self.begin();
                }
                _ => {
                    let why = "The settings of Codex changed while it started";
                    self.fails(Ending::unsure(Failure::Unknown, why));
                }
            },
            THREAD => {
                let thread = at(result, "/thread/id");
                if !is_an_id(thread) {
                    let why = "Codex began no conversation";
                    return self.fails(Ending::unsure(Failure::Unknown, why));
                }
                self.thread = thread.into();
                self.reader.conversation = Some(thread.into());
                let model = at(result, "/model");
                self.asks_for = is_a_model(model).then(|| model.into());
                let turn = json!({ "threadId": thread, "input": input(&self.begins.task) });
                self.begins.task.clear();
                self.ask(TURN, "turn/start", &turn);
            }
            TURN => self.turn_began(at(result, "/turn/id")),
            _ => {}
        }
    }

    fn begin(&mut self) {
        let mut thread = json!({ "cwd": self.begins.folder, "model": self.begins.model });
        let method = match &self.begins.earlier {
            Some(id) => {
                thread["threadId"] = json!(id);
                thread["excludeTurns"] = json!(true);
                "thread/resume"
            }
            None => {
                thread["ephemeral"] = json!(!self.begins.is_kept);
                "thread/start"
            }
        };
        self.ask(THREAD, method, &thread);
    }

    /// The answer and the notice can come in either order.
    fn turn_began(&mut self, id: &str) {
        if id.is_empty() || self.turn.is_some() || self.is_over {
            return;
        }
        self.turn = Some(id.into());
        for words in mem::take(&mut self.early) {
            self.give(words);
        }
    }

    fn told(&mut self, event: &Value) -> Vec<LogLine> {
        let params = &event["params"];
        // A helper has a thread of its own. There is none, and it would not speak for the agent.
        let other = params["threadId"].as_str();
        if other.is_some_and(|id| !self.thread.is_empty() && id != self.thread) {
            return Vec::new();
        }
        let kind = match at(event, "/method") {
            "item/started" => "item.started",
            "item/completed" => "item.completed",
            "turn/started" => {
                self.turn_began(at(params, "/turn/id"));
                return self.pass(&json!({ "type": "turn.started" }));
            }
            "turn/completed" => {
                let lines = self.turn_over(&params["turn"]);
                self.ends();
                return lines;
            }
            "turn/plan/updated" => return self.plan(params),
            "error" => {
                let message = at(params, "/error/message");
                return self.pass(&json!({ "type": "error", "message": message }));
            }
            "model/rerouted" => {
                let (from, to) = (at(params, "/fromModel"), at(params, "/toModel"));
                self.reader.model = Answered::new(from, to);
                return Vec::new();
            }
            _ => return Vec::new(),
        };
        let item = &params["item"];
        match at(item, "/type") {
            "userMessage" => {
                let id = at(item, "/clientId");
                if self.open.iter().any(|one| one == id) {
                    self.open.retain(|one| one != id);
                    let (id, became) = (id.into(), Became::Got);
                    self.steered.push(Steered { id, became });
                }
                Vec::new()
            }
            "contextCompaction" => {
                self.is_shortened |= kind == "item.completed";
                Vec::new()
            }
            _ => self.pass(&json!({ "type": kind, "item": as_exec(item) })),
        }
    }

    fn pass(&mut self, event: &Value) -> Vec<LogLine> {
        self.reader.event(event)
    }

    fn turn_over(&mut self, turn: &Value) -> Vec<LogLine> {
        match at(turn, "/status") {
            "completed" => self.pass(&json!({ "type": "turn.completed" })),
            "interrupted" => {
                self.reader.ending = Some(Ending::Stopped);
                Vec::new()
            }
            _ => self.pass(&json!({ "type": "turn.failed", "error": turn["error"] })),
        }
    }

    fn plan(&mut self, params: &Value) -> Vec<LogLine> {
        use crate::step::{Does, Step, StepState};
        let all = params["plan"].as_array().into_iter().flatten();
        let plan: Vec<Todo> = all
            .map(|one| Todo {
                text: at(one, "/step").into(),
                state: match at(one, "/status") {
                    "completed" => Some(StepState::Done),
                    "inProgress" => Some(StepState::Running),
                    _ => None,
                },
            })
            .collect();
        let id = format!("plan {}", at(params, "/turnId"));
        let step = Step {
            plan,
            ..Step::new(Does::Plan, &id, StepState::Running)
        };
        vec![step.line("Plan")]
    }
}

fn input(text: &str) -> Value {
    json!([{ "type": "text", "text": text, "text_elements": [] }])
}

/// The same item, as `codex exec` writes it.
fn as_exec(item: &Value) -> Value {
    let mut all = Map::new();
    for (name, value) in item.as_object().into_iter().flatten() {
        all.insert(snake(name), value.clone());
    }
    for name in ["type", "status"] {
        if let Some(word) = item[name].as_str() {
            all.insert(name.into(), snake(word).into());
        }
    }
    match at(item, "/type") {
        "reasoning" => {
            let parts = |name: &str| {
                let all = item[name].as_array().into_iter().flatten();
                let all: Vec<&str> = all.filter_map(Value::as_str).collect();
                all.join("\n\n")
            };
            let summary = parts("summary");
            let text = match summary.is_empty() {
                true => parts("content"),
                false => summary,
            };
            all.insert("text".into(), text.into());
        }
        "mcpToolCall" => {
            let answer = &item["result"];
            let answer = json!({ "content": answer["content"],
                "structured_content": answer["structuredContent"] });
            all.insert("result".into(), answer);
        }
        "collabAgentToolCall" => {
            all.insert("type".into(), "collab_tool_call".into());
            let states = item["agentsStates"].as_object().into_iter().flatten();
            let states = states.map(|(id, how)| {
                let status = snake(at(how, "/status"));
                let how = json!({ "status": status, "message": how["message"] });
                (id.clone(), how)
            });
            all.insert("agents_states".into(), Value::Object(states.collect()));
        }
        _ => {}
    }
    Value::Object(all)
}

/// `aggregatedOutput` as `aggregated_output`.
fn snake(name: &str) -> String {
    let mut out = String::new();
    for c in name.chars() {
        if c.is_ascii_uppercase() {
            out.push('_');
        }
        out.push(c.to_ascii_lowercase());
    }
    out
}

impl Reader for TalkReader {
    fn line(&mut self, stream: Stream, line: &[u8]) -> Vec<LogLine> {
        let said = match (stream, serde_json::from_slice::<Value>(line)) {
            (Stream::Out, Ok(said)) if said.is_object() => said,
            _ => return self.reader.line(stream, line),
        };
        match (said["id"].as_i64(), said["method"].is_string()) {
            (Some(id), false) => {
                self.answered(id, &said);
                Vec::new()
            }
            (_, true) if !said["id"].is_null() => {
                // It asks for something, such as a permission. In a run nobody gives one.
                let no = json!({ "code": -32601, "message": "Orchard gives no answer to this" });
                self.say(&json!({ "id": said["id"], "error": no }));
                Vec::new()
            }
            _ => self.told(&said),
        }
    }

    fn answered(&mut self) -> Option<Answered> {
        self.reader.answered()
    }

    fn conversation(&mut self) -> Option<String> {
        self.reader.conversation()
    }

    fn asks_for(&mut self) -> Option<String> {
        self.asks_for.take()
    }

    fn shortened(&mut self) -> bool {
        mem::take(&mut self.is_shortened)
    }

    fn did_nothing(&self) -> bool {
        self.reader.did_nothing()
    }

    fn steer(&mut self, words: OwnerWords) {
        if self.is_over {
            self.refuse(words.id);
        } else if self.turn.is_none() {
            self.early.push(words);
        } else {
            self.give(words);
        }
    }

    fn says(&mut self) -> Vec<u8> {
        mem::take(&mut self.says)
    }

    fn has_said_all(&self) -> bool {
        self.is_over && self.says.is_empty()
    }

    fn steered(&mut self) -> Vec<Steered> {
        mem::take(&mut self.steered)
    }

    fn limit(&self) -> Option<Ending> {
        self.reader.limit()
    }

    fn end(&mut self, exit: Exit) -> Ending {
        self.reader.end(exit)
    }
}

/// What the run names, in the words of `--config`.
pub(super) fn named(model: Option<&String>) -> Option<String> {
    model.map(|model| format!("model={}", quoted(model)))
}

#[cfg(test)]
mod tests {
    use super::*;

    const NAMES: Names = Names {
        model: true,
        effort: true,
    };
    const THREAD_ID: &str = "0199a1b2-0000-7000-8000-000000000001";

    fn user(config: &Value) -> Value {
        json!([
            { "name": { "type": "sessionFlags" }, "config": { "hooks": {} }, "version": "1" },
            { "name": { "type": "user", "file": "/c.toml" }, "config": config, "version": "1" },
            { "name": { "type": "system", "file": "/s.toml" }, "config": {}, "version": "1" },
        ])
    }

    #[test]
    fn whatever_orchard_cannot_leave_out_of_a_run_keeps_the_usual_way() {
        let of = |config: Value| LeavesOut::of(&user(&config), NAMES);
        assert_eq!(of(json!({})), Ok(LeavesOut::default()));
        let settings = json!({ "model": "m", "model_reasoning_effort": "high", "tui": { "a": 1 },
            "service_tier": "fast", "mcp_servers": { "b-1": {}, "a": {} },
            "features": { "js_repl": true, "memories": true, "other": false } });
        let left = of(settings).unwrap();
        assert_eq!(
            left.settings,
            [
                "mcp_servers.a.enabled=false",
                "mcp_servers.b-1.enabled=false",
                "service_tier=\"default\""
            ]
        );
        assert_eq!(left.features, ["js_repl"]);
        for name in [
            "model_provider",
            "model_providers",
            "permissions",
            "shell_environment_policy",
            "sandbox_mode",
            "something_new",
        ] {
            let why = of(json!({ name: {} })).unwrap_err();
            assert!(why.contains(name), "{why}");
        }
        assert!(of(json!({ "mcp_servers": { "orchard": {} } })).is_err());
        assert!(of(json!({ "mcp_servers": { "a.b": {} } })).is_err());

        // A run without a model of its own would take the owner's.
        let nothing = Names {
            model: false,
            effort: false,
        };
        for name in ["model", "model_reasoning_effort"] {
            assert!(LeavesOut::of(&user(&json!({ name: "x" })), nothing).is_err());
        }
        for from in ["project", "mdm", "enterpriseManaged", "something new"] {
            let layers = json!([{ "name": { "type": from }, "config": { "model": "m" } }]);
            assert!(LeavesOut::of(&layers, NAMES).is_err(), "{from}");
        }
        // Codex turns one on by itself once a thread begins there.
        for config in [json!({}), json!({ "mcp_servers": { "a": {} } })] {
            let layer = json!([{ "name": { "type": "project" }, "config": config,
                "disabledReason": "not trusted" }]);
            assert!(LeavesOut::of(&layer, NAMES).is_err(), "{layer}");
        }
        assert!(LeavesOut::of(&Value::Null, NAMES).is_err());
    }

    #[test]
    fn whatever_a_project_could_set_and_every_rule_is_found() {
        let dir = tempfile::tempdir().unwrap();
        let (home, work) = (dir.path().join(".codex"), dir.path().join("above/work"));
        fs::create_dir_all(home.join("rules")).unwrap();
        fs::create_dir_all(&work).unwrap();
        fs::create_dir(work.with_file_name(".git")).unwrap();
        let rules = Rules::of(Some(home.clone()), &work);
        // The folder above the project is the owner's, and Codex does not look there for a project.
        assert_eq!(rules.none(), Ok(()));
        assert!(!rules.has_the_owners());
        fs::write(home.join("rules/default.rules"), "").unwrap();
        assert!(rules.has_the_owners());
        for at in [&work, work.parent().unwrap()] {
            fs::create_dir_all(at.join(".codex/rules")).unwrap();
            assert!(rules.none().is_err(), "{}", at.display());
            fs::remove_dir_all(at.join(".codex")).unwrap();
        }
        fs::write(work.join(".codex"), "").unwrap();
        assert!(rules.none().is_err(), "Nobody can look into it");
    }

    fn reader() -> TalkReader {
        let mut reader = TalkReader::new(Begins {
            folder: "/work".into(),
            task: "The task".into(),
            model: Some("m".into()),
            earlier: None,
            is_kept: false,
            names: NAMES,
            leaves_out: LeavesOut::default(),
            rules: Rules::default(),
        });
        assert_eq!(methods(&mut reader), ["initialize"]);
        reader
    }

    fn hears(reader: &mut TalkReader, said: &Value) -> Vec<LogLine> {
        reader.line(Stream::Out, said.to_string().as_bytes())
    }

    fn requests(reader: &mut TalkReader) -> Vec<Value> {
        let says = String::from_utf8(reader.says()).unwrap();
        let all = says.lines().map(|line| serde_json::from_str(line).unwrap());
        all.collect()
    }

    fn methods(reader: &mut TalkReader) -> Vec<String> {
        let all = requests(reader);
        all.iter().map(|one| at(one, "/method").into()).collect()
    }

    /// Up to the moment in which the agent works.
    fn at_work() -> TalkReader {
        let mut reader = reader();
        hears(&mut reader, &json!({ "id": HELLO, "result": {} }));
        assert_eq!(methods(&mut reader), ["initialized", "config/read"]);
        let layers = user(&json!({}));
        hears(
            &mut reader,
            &json!({ "id": SETTINGS, "result": { "layers": layers } }),
        );
        assert_eq!(methods(&mut reader), ["thread/start"]);
        let thread = json!({ "thread": { "id": THREAD_ID }, "model": "m" });
        hears(&mut reader, &json!({ "id": THREAD, "result": thread }));
        assert_eq!(methods(&mut reader), ["turn/start"]);
        assert_eq!(reader.conversation().as_deref(), Some(THREAD_ID));
        reader
    }

    fn begins(reader: &mut TalkReader) {
        let turn = json!({ "turn": { "id": "turn-1" } });
        hears(reader, &json!({ "id": TURN, "result": turn }));
    }

    fn words(id: &str) -> OwnerWords {
        OwnerWords {
            id: id.into(),
            text: format!("Words {id}"),
        }
    }

    fn repeats(reader: &mut TalkReader, id: &str) {
        let item = json!({ "type": "userMessage", "id": "i", "clientId": id, "content": [] });
        let params = json!({ "threadId": THREAD_ID, "turnId": "turn-1", "item": item });
        hears(
            reader,
            &json!({ "method": "item/started", "params": params }),
        );
        hears(
            reader,
            &json!({ "method": "item/completed", "params": params }),
        );
    }

    fn over(reader: &mut TalkReader) {
        let turn = json!({ "id": "turn-1", "status": "completed", "items": [] });
        let params = json!({ "threadId": THREAD_ID, "turn": turn });
        hears(
            reader,
            &json!({ "method": "turn/completed", "params": params }),
        );
    }

    fn became(reader: &mut TalkReader) -> Vec<(String, bool)> {
        let all = reader.steered().into_iter();
        all.map(|one| (one.id, one.became == Became::Got)).collect()
    }

    #[test]
    fn an_agent_got_words_only_once_its_turn_repeats_them() {
        let mut reader = at_work();
        // Before the turn is known nothing can go to it.
        reader.steer(words("1"));
        assert_eq!(requests(&mut reader), [] as [Value; 0]);
        begins(&mut reader);
        reader.steer(words("2"));
        let sent = requests(&mut reader);
        let of = |one: &Value, name: &str| at(&one["params"], name).to_owned();
        assert_eq!(
            sent.iter()
                .map(|one| of(one, "/clientUserMessageId"))
                .collect::<Vec<_>>(),
            ["1", "2"]
        );
        assert!(
            sent.iter()
                .all(|one| of(one, "/expectedTurnId") == "turn-1")
        );

        hears(
            &mut reader,
            &json!({ "id": FIRST_WORDS, "result": { "turnId": "turn-1" } }),
        );
        assert_eq!(became(&mut reader), [], "Taken is not got");
        repeats(&mut reader, "a message of nobody");
        repeats(&mut reader, "2");
        assert_eq!(became(&mut reader), [("2".into(), true)]);
        assert!(!reader.has_said_all());
        over(&mut reader);
        assert_eq!(became(&mut reader), [], "Nobody knows about the first one");
        assert!(reader.has_said_all(), "So Codex can end");
        let exit = Exit {
            code: Some(0),
            signal: None,
        };
        assert_eq!(reader.end(exit), Ending::Finished);
    }

    #[test]
    fn words_that_come_too_late_or_are_refused_never_begin_another_turn() {
        let mut reader = at_work();
        begins(&mut reader);
        reader.steer(words("1"));
        requests(&mut reader);
        let error = json!({ "code": -32600, "message": "no active turn to steer" });
        hears(&mut reader, &json!({ "id": FIRST_WORDS, "error": error }));
        assert_eq!(became(&mut reader), [("1".into(), false)]);
        over(&mut reader);
        reader.steer(words("2"));
        assert_eq!(became(&mut reader), [("2".into(), false)]);
        assert_eq!(requests(&mut reader), [] as [Value; 0]);
    }

    #[test]
    fn no_thread_begins_with_other_settings_than_those_that_orchard_looked_at() {
        let mut reader = reader();
        hears(&mut reader, &json!({ "id": HELLO, "result": {} }));
        requests(&mut reader);
        let layers = user(&json!({ "mcp_servers": { "new": {} } }));
        hears(
            &mut reader,
            &json!({ "id": SETTINGS, "result": { "layers": layers } }),
        );
        assert_eq!(requests(&mut reader), [] as [Value; 0]);
        assert!(reader.has_said_all());
        assert!(reader.did_nothing());
    }

    #[test]
    fn nobody_gives_a_permission_that_codex_asks_for() {
        let mut reader = at_work();
        begins(&mut reader);
        requests(&mut reader);
        let asks =
            json!({ "id": 7, "method": "item/commandExecution/requestApproval", "params": {} });
        hears(&mut reader, &asks);
        let said = requests(&mut reader);
        assert_eq!(said.len(), 1);
        assert_eq!(said[0]["id"], 7);
        assert!(said[0]["error"].is_object() && said[0]["result"].is_null());
    }
}
