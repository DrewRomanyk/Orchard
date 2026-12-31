// Guards room, rights, data: a later run keeps every limit, and what nobody keeps is gone
// Runs with: accounts
// In Orchard: no, A local port, and Codex. Without Codex it leaves out the one test that needs it.
//! How each tool begins a conversation, goes on with it and removes it. What Orchard relies on in the
//! real Codex is tried against a server in the place of its model. Without Codex that test says so.

#[path = "common/app_server.rs"]
mod app_server;
#[path = "common/model.rs"]
mod model;
#[path = "common/written_program.rs"]
mod written_program;

use std::{
    env, fs,
    io::{BufRead, BufReader, Write},
    os::unix::fs::PermissionsExt,
    path::{Path, PathBuf},
    process::{Command, Output, Stdio},
};

use model::{answered_by, in_place_of_a_model};
use orchard_runner::{
    Adapter, Antigravity, Assignment, ByUse, Claude, Codex, Conversation, Ending, Exit, Failure,
    LogLine, McpCommand, Name, Person, Reader, RunFolder, StandIn, Stream, Talks, TokenCommand,
    Toolbox, remove_short_way,
};
use serde_json::{Value, json};
use tempfile::TempDir;
use written_program::write_program;

const ONE: &str = "01a2b649-3cbd-7de3-a7c6-85fb93b15862";
const OTHER: &str = "01a2b649-3cbd-7de3-a7c6-85fb93b15863";
const MODEL: &str = "gpt-6-luna";

/// Two runs of one phase, each with folders and a token of its own.
struct Place {
    root: PathBuf,
    _dir: TempDir,
}

impl Place {
    fn new() -> Self {
        // Codex refuses to live in the system's folder for temporary files.
        let dir = tempfile::tempdir_in(env!("CARGO_TARGET_TMPDIR")).unwrap();
        let root = dir.path().canonicalize().unwrap();
        fs::write(root.join("brief"), "The bells are blue.").unwrap();
        Self { root, _dir: dir }
    }

    fn make(&self, name: &str) -> PathBuf {
        let path = self.root.join(name);
        fs::create_dir_all(&path).unwrap();
        path
    }

    fn home(&self) -> PathBuf {
        self.root.join("private/conversations/p1-1")
    }

    fn kept(&self, id: Option<&str>, goes_on: bool) -> Conversation {
        Conversation {
            id: id.map(Into::into),
            goes_on,
            home: self.home(),
        }
    }

    fn scratch(&self, n: u8) -> PathBuf {
        self.root.join(format!("scratch-{n}"))
    }

    fn assignment(&self, n: u8, task: &str, conversation: Option<Conversation>) -> Assignment {
        let private = self.make("private");
        // Otherwise Codex looks for instructions in the folders above, which are closed to it.
        self.make(&format!("work-{n}/.git"));
        fs::create_dir_all(self.scratch(n)).unwrap();
        let run = RunFolder::open(&private, &Name::new(&format!("run-{n}")).unwrap()).unwrap();
        let token = run.write_token(&format!("token-{n}")).unwrap();
        let path = env::var("PATH").unwrap();
        let tools = Toolbox::new(&path, &env::home_dir().unwrap());
        let server = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/orchard-mcp.mjs");
        let args = [
            &server,
            &token,
            &self.root.join("asked"),
            &self.root.join("brief"),
        ];
        Assignment {
            folder: self.root.join(format!("work-{n}")),
            scratch: self.scratch(n),
            private,
            run,
            generation: n.into(),
            readable: tools.readable,
            files: tools.files,
            task: task.into(),
            mcp: McpCommand {
                program: on_path("node").unwrap(),
                args: args.map(|one| one.to_str().unwrap().into()).into(),
                tools: vec!["get_brief".into()],
            },
            only_orchard: false,
            conversation,
            token: Some(TokenCommand {
                program: "/bin/echo".into(),
                args: vec!["made-up".into()],
            }),
            model: Some(MODEL.into()),
            effort: None,
            path: tools.path,
            env: tools.env,
        }
    }

    /// A program that does what this shell script says, and writes down how it was called.
    fn program(&self, script: &str) -> PathBuf {
        let path = self.root.join("tool");
        let all = format!("#!/bin/sh\necho \"$*\" >> \"{}\"\n{script}\n", self.calls());
        write_program(&path, &all);
        path
    }

    fn calls(&self) -> String {
        self.root.join("calls").display().to_string()
    }
}

impl Drop for Place {
    fn drop(&mut self) {
        for n in 1..=3 {
            let _ = remove_short_way(&self.scratch(n));
        }
    }
}

fn on_path(name: &str) -> Option<PathBuf> {
    let path = env::var("PATH").unwrap();
    let mut found = env::split_paths(&path).map(|dir| dir.join(name));
    found.find_map(|one| one.canonicalize().ok())
}

fn by_use(address: String) -> ByUse {
    ByUse {
        address,
        headers: Vec::new(),
        model: MODEL.into(),
        id: "test".into(),
    }
}

fn codex(address: Option<String>) -> Codex {
    Codex {
        program: "/usr/bin/true".into(),
        by_use: address.map(by_use),
    }
}

fn claude(address: Option<String>) -> Claude {
    Claude {
        program: "/usr/bin/true".into(),
        by_use: address.map(by_use),
    }
}

fn args(tool: &dyn Adapter, assignment: &Assignment) -> Vec<String> {
    tool.prepare(assignment).unwrap().args
}

fn after<'a>(args: &'a [String], flag: &str) -> Option<&'a str> {
    let at = args.iter().position(|one| one == flag)?;
    args.get(at + 1).map(|one| &**one)
}

#[test]
fn a_run_of_which_nothing_is_kept_says_so_and_no_other_one_does() {
    let place = Place::new();
    let not_kept = place.assignment(1, "Go", None);
    let has = |tool: &dyn Adapter, assignment: &Assignment, flag: &str| {
        args(tool, assignment).iter().any(|one| one == flag)
    };
    let nothing: [(&dyn Adapter, &str); 2] = [
        (&codex(None), "--ephemeral"),
        (&claude(None), "--no-session-persistence"),
    ];
    for (tool, flag) in nothing {
        assert!(has(tool, &not_kept, flag));
        for goes_on in [false, true] {
            let kept = place.kept(Some(ONE), goes_on);
            let kept = place.assignment(1, "Go", Some(kept));
            assert!(!has(tool, &kept, flag), "{:?} {goes_on}", tool.kind());
        }
    }
}

#[test]
fn a_later_run_names_the_conversation_and_keeps_every_limit_of_its_own() {
    let place = Place::new();
    let begins = place.assignment(1, "Go", Some(place.kept(None, false)));
    let goes_on = place.assignment(2, "Go on", Some(place.kept(Some(ONE), true)));

    let first = args(&codex(None), &begins);
    let mut later = args(&codex(None), &goes_on);
    assert!(!first.contains(&"resume".to_owned()));
    let end = later.split_off(later.len() - 3);
    assert_eq!(end, ["resume", ONE, "-"]);
    // Everything else is what a first run would have in the same folders.
    let mut fresh = args(&codex(None), &place.assignment(2, "Go on", None));
    fresh.retain(|one| !["--ephemeral", "--no-subagents", "-"].contains(&&**one));
    assert_eq!(later, fresh);

    let begins = place.assignment(1, "Go", Some(place.kept(Some(ONE), false)));
    let first = args(&claude(None), &begins);
    assert_eq!(after(&first, "--session-id"), Some(ONE));
    assert_eq!(after(&first, "--resume"), None);
    let mut later = args(&claude(None), &goes_on);
    let at = later.iter().position(|one| one == "--resume").unwrap();
    let named: Vec<_> = later.drain(at..at + 2).collect();
    assert_eq!(named, ["--resume", ONE]);
    let mut fresh = args(&claude(None), &place.assignment(2, "Go on", None));
    fresh.retain(|one| one != "--no-session-persistence");
    assert_eq!(later, fresh);
}

/// The ID stands among the arguments, and the home is where everything of it is.
#[test]
fn a_strange_id_or_a_home_elsewhere_is_refused() {
    let place = Place::new();
    let tools: [&dyn Adapter; 2] = [&codex(None), &claude(None)];
    for tool in tools {
        for id in [None, Some("--last"), Some("../x"), Some("")] {
            let kept = place.kept(id, true);
            let kept = place.assignment(1, "Go", Some(kept));
            assert!(tool.prepare(&kept).is_err(), "{:?} {id:?}", tool.kind());
        }
    }
    let gateway = || Some("https://gateway.example".to_owned());
    let tools: [&dyn Adapter; 2] = [&codex(gateway()), &claude(gateway())];
    for tool in tools {
        for home in ["elsewhere", "private/../elsewhere", "private"] {
            let kept = Conversation {
                home: place.root.join(home),
                ..place.kept(Some(ONE), false)
            };
            let kept = place.assignment(1, "Go", Some(kept));
            assert!(tool.prepare(&kept).is_err(), "{:?} {home}", tool.kind());
        }
    }
}

/// With an account that is paid by use, all that a tool keeps is in Orchard's folder, closed to others.
#[cfg_attr(on_a_mac_too, doc = "Rights of a folder")]
#[test]
fn a_tool_without_the_owners_sign_in_lives_with_its_conversation() {
    let place = Place::new();
    let gateway = || Some("https://gateway.example".to_owned());
    let tools: [(&dyn Adapter, &str); 2] = [
        (&codex(gateway()), "CODEX_HOME"),
        (&claude(gateway()), "CLAUDE_CONFIG_DIR"),
    ];
    for (tool, name) in tools {
        let home = |n, kept: Option<Conversation>| {
            let env = tool.prepare(&place.assignment(n, "Go", kept)).unwrap().env;
            let set = env.into_iter().find(|(key, _)| key == name).unwrap().1;
            PathBuf::from(set)
        };
        assert!(home(3, None).starts_with(place.root.join("private/run-3")));
        fs::create_dir_all(place.home()).unwrap();
        fs::set_permissions(place.home(), fs::Permissions::from_mode(0o755)).unwrap();
        for goes_on in [false, true] {
            let kept = place.kept(Some(ONE), goes_on);
            assert_eq!(home(1, Some(kept)), place.home());
            let mode = fs::metadata(place.home()).unwrap().permissions().mode();
            assert_eq!(mode & 0o777, 0o700);
        }
    }
}

fn did_nothing(tool: &dyn Adapter, lines: &[Value]) -> bool {
    let mut reader = tool.reader();
    for line in lines {
        reader.line(Stream::Out, line.to_string().as_bytes());
    }
    reader.line(Stream::Err, b"Something went wrong");
    reader.did_nothing()
}

/// Whichever answers first, or beside it, a later run asks for the one that this one asked for.
#[test]
fn claude_says_which_model_it_asks_for() {
    let begins =
        |model: &str| json!({ "type": "system", "subtype": "init", "model": model }).to_string();
    let small = json!({ "type": "assistant", "message": { "model": "claude-haiku-5-5",
        "content": [] } });
    let mut reader = claude(None).reader();
    let mut hears = |line: String| {
        reader.line(Stream::Out, line.as_bytes());
        reader.asks_for()
    };
    let long = "claude-opus-5-6[1m]";
    assert_eq!(hears(begins(long)).as_deref(), Some(long));
    assert_eq!(hears(small.to_string()), None);
    assert_eq!(hears(begins("--last")), None);
}

/// Only then may another agent start in the same run.
#[test]
fn whatever_an_agent_said_or_did_counts() {
    let codex = codex(None);
    let begins = json!({ "type": "thread.started", "thread_id": ONE });
    let turn = json!({ "type": "turn.started" });
    let item = |kind: &str| json!({ "type": "item.started", "item": { "id": "i", "type": kind } });
    let error = json!({ "type": "item.completed", "item": { "type": "error", "message": "x" } });
    let fails = json!({ "type": "turn.failed", "error": { "message": "x" } });
    for nothing in [vec![], vec![begins.clone(), error.clone()]] {
        assert!(did_nothing(&codex, &nothing), "{nothing:?}");
    }
    for does in [
        "agent_message",
        "reasoning",
        "command_execution",
        "mcp_tool_call",
    ] {
        let did = [begins.clone(), turn.clone(), item(does), fails.clone()];
        assert!(!did_nothing(&codex, &did), "{does}");
    }
    assert!(!did_nothing(&codex, &[json!({ "type": "turn.completed" })]));
    // It prints an answer only when a piece of it is complete, so a model may have begun one.
    assert!(!did_nothing(&codex, &[begins.clone(), turn, error, fails]));

    let claude = claude(None);
    let begins = json!({ "type": "system", "subtype": "init", "session_id": ONE });
    let lost = json!({ "type": "result", "subtype": "error_during_execution", "is_error": true,
        "errors": ["No conversation found with session ID: x"] });
    let limit = json!({ "type": "assistant", "error": "rate_limit",
        "message": { "model": "<synthetic>", "content": [] } });
    for nothing in [vec![], vec![lost.clone()]] {
        assert!(did_nothing(&claude, &nothing), "{nothing:?}");
    }
    for did in [
        json!({ "type": "assistant", "message": { "content": [{ "type": "text", "text": "x" }] } }),
        json!({ "type": "stream_event", "event": { "type": "message_start" } }),
        json!({ "type": "user", "message": { "content": [] } }),
        json!({ "type": "result", "subtype": "success", "is_error": false, "result": "x" }),
        limit,
        lost,
    ] {
        assert!(
            !did_nothing(&claude, &[begins.clone(), did.clone()]),
            "{did}"
        );
    }
    // What nobody could read may have been an answer.
    for tool in [&codex as &dyn Adapter, &claude] {
        let mut reader = tool.reader();
        reader.line(Stream::Out, br#"{"type":"item.start"#);
        assert!(!reader.did_nothing());
        for unknown in [json!({ "type": "news" }), json!({}), json!(1)] {
            assert!(
                !did_nothing(tool, std::slice::from_ref(&unknown)),
                "{unknown}"
            );
        }
    }
    // It cannot go on, and nothing was proven about it.
    let antigravity = Antigravity::installed("");
    assert!(!antigravity.goes_on());
    assert!(!did_nothing(&antigravity, &[]));
}

#[test]
fn codex_names_its_conversation_once_and_no_strange_id_counts() {
    let mut reader = codex(None).reader();
    let begins = |id: &str| json!({ "type": "thread.started", "thread_id": id }).to_string();
    reader.line(Stream::Out, begins(ONE).as_bytes());
    assert_eq!(reader.conversation().as_deref(), Some(ONE));
    assert_eq!(reader.conversation(), None);
    reader.line(Stream::Out, begins("--last").as_bytes());
    assert_eq!(reader.conversation(), None);
}

/// As the real one does, it answers a question after the one before.
fn app_server(place: &Place, answer: &Value, delete: &str) -> Codex {
    app_server_with(place, &[("", answer)], delete)
}

/// It gives the first answer whose words are in the question.
fn app_server_with(place: &Place, answers: &[(&str, &Value)], delete: &str) -> Codex {
    let answers: String = answers
        .iter()
        .map(|(words, answer)| {
            let mut answer = (*answer).clone();
            answer["id"] = 2.into();
            format!("*'{words}'*) echo '{answer}' ;; ")
        })
        .collect();
    let script = format!(
        "case \"$1\" in delete) {delete} ;; esac\n\
         read -r hello; echo '{{\"id\":1,\"result\":{{}}}}'; read -r begin; read -r ask\n\
         echo \"$ask\" >> \"{}\"; case \"$ask\" in {answers}esac; cat",
        place.calls()
    );
    Codex {
        program: place.program(&script),
        by_use: None,
    }
}

#[test]
fn codex_says_who_is_signed_in_and_which_model_a_conversation_had() {
    let place = Place::new();
    let about = |user: Value, plan: Value| {
        json!({ "result": { "account": { "type": "chatgpt" }, "userId": user,
            "workspaceRouting": { "chatgptAccountId": plan } } })
    };
    let person = |answer: &Value| app_server(&place, answer, "exit 1").person();
    let mine = person(&about("me".into(), "team".into()));
    assert!(matches!(mine, Person::Is(_)), "{mine:?}");
    assert_ne!(mine, person(&about("me".into(), "own".into())));
    assert_ne!(mine, person(&about("you".into(), "team".into())));
    // Signed out, or a later Codex says it in another form.
    assert_eq!(person(&about(Value::Null, "team".into())), Person::Unknown);
    assert_eq!(person(&about("me".into(), Value::Null)), Person::Unknown);
    assert_eq!(
        person(&json!({ "error": { "message": "no" } })),
        Person::Unknown
    );
    assert_eq!(codex(Some(String::new())).person(), Person::NoMore);

    let had = |model: Value| {
        let answer = json!({ "result": { "thread": { "id": ONE, "model": model } } });
        app_server(&place, &answer, "exit 1").model_of(&place.kept(Some(ONE), true))
    };
    assert_eq!(had(MODEL.into()).as_deref(), Some(MODEL));
    // There the owner's list has the names, and not whatever answers behind it.
    for tool in [
        &codex(Some(String::new())) as &dyn Adapter,
        &claude(Some(String::new())),
    ] {
        let asks = tool.model_of(&place.kept(Some(ONE), true));
        assert_eq!(asks.as_deref(), Some(MODEL));
    }
    assert_eq!(claude(None).model_of(&place.kept(Some(ONE), true)), None);
    assert_eq!(had(Value::Null), None);
    assert_eq!(had("--last".into()), None);
    let asked = fs::read_to_string(place.calls()).unwrap();
    assert!(
        asked.contains(ONE) && asked.contains("thread/read"),
        "{asked}"
    );
}

/// Whatever Codex does not say, or says in another way, keeps the way of running that Orchard knows.
#[test]
fn a_codex_that_does_not_say_all_of_this_hears_nothing() {
    let settings = json!({ "result": { "layers": [] } });
    let feature = |is_on: bool| {
        let one = json!({ "name": "shell_tool", "enabled": is_on, "defaultEnabled": true });
        json!({ "result": { "data": [one], "nextCursor": null } })
    };
    let features = feature(true);
    let status = |word: &str| json!({ "result": { "status": word } });
    let error = json!({ "error": { "message": "unknown method" } });
    let talks_if = |unknown: &str, answers: [&Value; 3]| {
        let place = Place::new();
        let lines: Vec<String> = (2..)
            .zip(answers)
            .map(|(id, answer)| {
                let mut answer = answer.clone();
                answer["id"] = id.into();
                format!("echo '{answer}'")
            })
            .collect();
        let script = format!(
            "case \"$*\" in *no_codex_knows_this*) {unknown} ;; esac\n\
             read -r hello; echo '{{\"id\":1,\"result\":{{}}}}'; read -r begin\n{}\ncat",
            lines.join("\n")
        );
        let codex = Codex {
            program: place.program(&script),
            by_use: Some(by_use("http://127.0.0.1:1".into())),
        };
        let on = place.assignment(1, "Go", Some(place.kept(None, false)));
        match codex.talks(&on).unwrap() {
            Talks::Yes(..) => None,
            Talks::No(why) => Some(why),
        }
    };
    let refuses = "echo 'unknown field permissions.*.no_codex_knows_this' >&2; exit 1";
    let talks = |answers: [&Value; 3]| talks_if(refuses, answers);
    let good = [&settings, &features, &status("disabled")];
    assert_eq!(talks(good), None);
    // Only a refusal of just that shows that it passes over nothing. It could also fail or end for another
    // reason, or say so and go on.
    let warns = "echo 'ignoring no_codex_knows_this' >&2";
    for unknown in ["true", warns, "exit 1", "exit 0", "kill -9 $$"] {
        let why = talks_if(unknown, good).unwrap();
        assert!(why.contains("pass over"), "{unknown}: {why}");
    }
    let why = talks([&settings, &feature(false), &status("disabled")]).unwrap();
    assert!(why.contains("feature"), "{why}");
    for word in ["connecting", "connected", "errored", "something new"] {
        let why = talks([&settings, &features, &status(word)]).unwrap();
        assert!(why.contains("another device"), "{word}: {why}");
    }
    let nothing = json!({ "result": {} });
    for answers in [
        [&error, &features, &status("disabled")],
        [&settings, &error, &status("disabled")],
        [&settings, &features, &error],
        [&nothing, &features, &status("disabled")],
        [&settings, &nothing, &status("disabled")],
        [&settings, &features, &nothing],
    ] {
        assert!(talks(answers).is_some(), "{answers:?}");
    }
}

#[test]
fn codex_removes_one_conversation_and_never_another() {
    let place = Place::new();
    let gone = json!({ "error": { "message": format!("thread not loaded: {ONE}") } });
    let there = json!({ "result": { "thread": { "id": ONE } } });
    let folder = place.root.join("work-1");
    let forget = |answer: &Value, delete: &str, id| {
        let _ = fs::remove_file(place.calls());
        let codex = app_server(&place, answer, delete);
        let done = codex.forget(&place.kept(id, false), &folder).is_ok();
        let calls = fs::read_to_string(place.calls()).unwrap_or_default();
        let deleted = calls.lines().filter(|line| line.starts_with("delete"));
        (done, deleted.map(str::to_owned).collect::<Vec<_>>())
    };
    let its = vec![format!("delete --force {ONE}")];
    assert_eq!(forget(&there, "exit 0", Some(ONE)), (true, its.clone()));
    // It fails for one that is gone as for one that it cannot remove.
    assert_eq!(forget(&gone, "exit 1", Some(ONE)), (true, its.clone()));
    assert_eq!(forget(&there, "exit 1", Some(ONE)), (false, its.clone()));
    assert_eq!(forget(&there, "exit 0", Some("--all")), (false, vec![]));

    // The run ended before anybody heard the ID.
    let list = |folder: &Path, id: &str, source: &str, who: Option<&str>| json!({ "id": id, "cwd": folder, "source": source, "originator": who });
    let listed = |all: Value| json!({ "result": { "data": all } });
    let forget = |now: &Value, archived: &Value, is_copy: &Value| {
        let _ = fs::remove_file(place.calls());
        let answers = [
            ("\"archived\":true", archived),
            ("thread/list", now),
            ("thread/read", is_copy),
        ];
        let codex = app_server_with(&place, &answers, "exit 0");
        let done = codex.forget(&place.kept(None, false), &folder).is_ok();
        let calls = fs::read_to_string(place.calls()).unwrap_or_default();
        let deleted = calls.lines().filter(|line| line.starts_with("delete"));
        (done, deleted.map(str::to_owned).collect::<Vec<_>>())
    };
    let read = |from: Value| json!({ "result": { "thread": { "id": ONE, "forkedFromId": from } } });
    let (none, first) = (listed(json!([])), read(Value::Null));
    for (source, who) in [("exec", Some("codex_exec")), ("vscode", Some("orchard"))] {
        let elsewhere = list(&place.root.join("work-2"), OTHER, source, who);
        // The owner opened the folder with a Codex of their own.
        let owners = list(&folder, OTHER, "vscode", Some("codex_vscode"));
        let found = listed(json!([elsewhere, owners, list(&folder, ONE, source, who)]));
        assert_eq!(forget(&found, &none, &first), (true, its.clone()));
        // Nobody can say who began one of `exec`, and whoever put it into the archive wants to keep it.
        let from_there = if source == "exec" {
            vec![]
        } else {
            its.clone()
        };
        assert_eq!(forget(&none, &found, &first), (true, from_there.clone()));
        // The owner puts it there between the two looks.
        assert_eq!(
            forget(&found, &found, &first).1.is_empty(),
            from_there.is_empty()
        );
        // They went on with it in a copy, which has the name of the first client.
        let copy = read(OTHER.into());
        assert_eq!(forget(&found, &none, &copy), (true, vec![]));
        assert_eq!(forget(&none, &found, &copy), (true, vec![]));
        for unclear in [&there, &gone] {
            assert_eq!(forget(&found, &none, unclear), (false, vec![]));
        }
        // There are more than Codex names at once.
        let mut more = found.clone();
        more["result"]["nextCursor"] = "next".into();
        assert_eq!(forget(&more, &none, &first), (false, vec![]));
        assert_eq!(forget(&found, &more, &first), (false, vec![]));
    }
    let whose = listed(json!([list(&folder, ONE, "vscode", None)]));
    assert_eq!(forget(&whose, &none, &first), (false, vec![]));
    let strange = listed(json!([list(&folder, "--all", "exec", None)]));
    assert_eq!(forget(&strange, &none, &first), (false, vec![]));
    assert_eq!(forget(&none, &none, &first), (true, vec![]));
    let refused = json!({ "error": { "message": "no" } });
    assert_eq!(forget(&refused, &none, &first), (false, vec![]));
    assert_eq!(forget(&none, &refused, &first), (false, vec![]));
}

#[test]
fn only_what_says_its_id_can_name_a_conversation_beforehand() {
    let stand_in = StandIn {
        program: "/tool".into(),
        args: Vec::new(),
        script: "/script".into(),
        model: None,
    };
    for (tool, goes_on, takes_an_id) in [
        (&codex(None) as &dyn Adapter, true, false),
        (&claude(None), true, true),
        (&stand_in, true, false),
        (&Antigravity::installed(""), false, false),
    ] {
        assert_eq!(tool.goes_on(), goes_on, "{:?}", tool.kind());
        assert_eq!(tool.takes_an_id(), takes_an_id, "{:?}", tool.kind());
    }
    let place = Place::new();
    let unnamed = place.assignment(1, "Go", Some(place.kept(None, false)));
    assert!(claude(None).prepare(&unnamed).is_err());
}

#[test]
fn claude_says_when_it_shortened_the_conversation() {
    let mut reader = claude(None).reader();
    let mut hears = |subtype: &str| {
        let line = json!({ "type": "system", "subtype": subtype }).to_string();
        reader.line(Stream::Out, line.as_bytes());
        reader.shortened()
    };
    assert!(!hears("init"));
    assert!(hears("compact_boundary"));
    assert!(!hears("status"));
}

/// Whether an answer of Orchard arrived whole is compared with these words.
#[test]
fn what_orchard_answered_is_told_as_the_tool_printed_it() {
    let answer = "{\n  \"design\": \"Quiet\"\n}\n\nNext: call take_messages.";
    let got = |tool: &dyn Adapter, lines: &[Value]| {
        let mut reader = tool.reader();
        let lines = lines.iter().flat_map(|line| {
            let line = line.to_string();
            reader.line(Stream::Out, line.as_bytes())
        });
        let lines: Vec<_> = lines.collect();
        let all = lines.iter().filter_map(|line| reader.heard(line));
        all.map(|got| (got.tool, got.text)).collect::<Vec<_>>()
    };
    let expected = [("get_brief".to_owned(), answer.to_owned())];
    let content = json!([{ "type": "text", "text": answer }]);
    let codexs = |kind: &str, server: &str, status: &str| {
        json!({ "type": kind, "item": { "id": "i", "type": "mcp_tool_call", "server": server,
            "tool": "get_brief", "arguments": {}, "status": status,
            "result": { "content": content, "structured_content": null } } })
    };
    let done = codexs("item.completed", "orchard", "completed");
    assert_eq!(got(&codex(None), &[done]), expected);
    for other in [
        codexs("item.started", "orchard", "in_progress"),
        codexs("item.completed", "orchard", "failed"),
        codexs("item.completed", "mail", "completed"),
    ] {
        assert_eq!(
            got(&codex(None), std::slice::from_ref(&other)),
            [],
            "{other}"
        );
    }
    let claudes = |name: &str, failed: bool| {
        let call = json!({ "type": "tool_use", "id": "t", "name": name, "input": {} });
        let back = json!({ "type": "tool_result", "tool_use_id": "t", "is_error": failed,
            "content": content });
        [
            json!({ "type": "assistant", "message": { "content": [call] } }),
            json!({ "type": "user", "message": { "content": [back] } }),
        ]
    };
    let name = "mcp__orchard__get_brief";
    assert_eq!(got(&claude(None), &claudes(name, false)), expected);
    assert_eq!(got(&claude(None), &claudes(name, true)), []);
    assert_eq!(
        got(&claude(None), &claudes("mcp__mail__get_brief", false)),
        []
    );
}

/// The two ways in which Orchard runs Codex.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Way {
    Exec,
    Talks,
}
use Way::{Exec, Talks as Talking};

fn run(way: Way, codex: &Codex, on: &Assignment) -> (Output, Box<dyn Reader>, Vec<String>) {
    if way == Talking {
        return talks(codex, on, "orchard");
    }
    let launch = codex.prepare(on).unwrap();
    let output = Command::new(launch.program)
        .args(launch.args)
        .env_clear()
        .envs(launch.env)
        .current_dir(launch.folder)
        .stdin(fs::File::open(launch.stdin.unwrap()).unwrap())
        .output()
        .unwrap();
    let mut reader = codex.reader();
    let lines = output.stdout.split(|byte| *byte == b'\n');
    let lines: Vec<_> = lines
        .flat_map(|line| reader.line(Stream::Out, line))
        .collect();
    let briefs = briefs(&*reader, &lines);
    (output, reader, briefs)
}

fn talks(codex: &Codex, on: &Assignment, named: &str) -> (Output, Box<dyn Reader>, Vec<String>) {
    let (launch, mut reader) = match codex.talks(on).unwrap() {
        Talks::Yes(launch, reader) => (launch, reader),
        Talks::No(why) => panic!("{why}"),
    };
    let (output, lines) = app_server::talk(launch, &mut *reader, named);
    let briefs = briefs(&*reader, &lines);
    (output, reader, briefs)
}

fn briefs(reader: &dyn Reader, lines: &[LogLine]) -> Vec<String> {
    let got = lines.iter().filter_map(|line| reader.heard(line));
    let briefs = got.filter(|got| got.tool == "get_brief");
    briefs.map(|got| got.text).collect()
}

fn ending(output: &Output, reader: &mut dyn Reader) -> Ending {
    reader.end(Exit {
        code: output.status.code(),
        signal: None,
    })
}

/// Codex promises none of this: that a run without a terminal keeps its conversation, that a later one
/// goes on with it in another folder with another token, and what happens to one that is missing. Which
/// way a run takes can change from one to the next.
#[cfg_attr(on_a_mac_too, doc = "Codex has another sandbox there")]
#[test]
fn the_real_codex_goes_on_with_a_conversation_in_another_folder() {
    if on_path("codex").is_none() {
        println!("Not tried: Codex is not installed.");
        return;
    }
    for (first, then) in [
        (Exec, Exec),
        (Talking, Talking),
        (Exec, Talking),
        (Talking, Exec),
    ] {
        goes_on(first, then);
    }
}

fn goes_on(first: Way, then: Way) {
    let ways = format!("{first:?}, then {then:?}");
    let place = Place::new();
    let (address, asked) = in_place_of_a_model(|body| {
        let input = body["input"].as_array().unwrap();
        // The first run reads its brief. Whoever knows that does not ask again.
        match input.iter().any(|one| one["call_id"] == "get_brief") {
            true => json!({ "type": "message", "id": "m", "role": "assistant",
                "content": [{ "type": "output_text", "text": "Done" }] }),
            false => json!({ "type": "function_call", "id": "f", "call_id": "get_brief",
                "name": "get_brief", "namespace": "mcp__orchard", "arguments": "{}" }),
        }
    });
    let codex = Codex {
        by_use: Some(by_use(address)),
        ..Codex::installed(&env::var("PATH").unwrap())
    };
    let begins = place.assignment(1, "THE FIRST TASK", Some(place.kept(None, false)));
    let (output, mut reader, briefs) = run(first, &codex, &begins);
    assert!(output.status.success(), "{ways}: {output:?}");
    let id = reader.conversation().expect("it named its conversation");
    assert!(!reader.did_nothing());
    assert_eq!(ending(&output, &mut *reader), Ending::Finished, "{ways}");
    assert_eq!(briefs, ["The bells are blue."]);
    let kept = place.kept(Some(&id), true);
    let before = asked.try_iter().count();
    assert_eq!(before, 2);

    let goes_on = place.assignment(2, "ONLY WHAT IS NEW", Some(kept));
    let (output, mut reader, _) = run(then, &codex, &goes_on);
    assert!(output.status.success(), "{ways}: {output:?}");
    assert_eq!(reader.conversation().as_ref(), Some(&id), "it is the same");
    let requests: Vec<Value> = asked.try_iter().collect();
    let [request] = &requests[..] else {
        panic!("{ways}: it went on with one request: {requests:#?}");
    };
    let input = request["input"].to_string();
    for known in ["THE FIRST TASK", "The bells are blue.", "ONLY WHAT IS NEW"] {
        assert!(input.contains(known), "{ways}, {known}: {input}");
    }
    assert!(input.contains(goes_on.folder.to_str().unwrap()), "{input}");
    assert!(!request.to_string().contains("spawn_agent"), "{ways}");
    // Orchard's tools got the new token.
    let log = fs::read_to_string(place.root.join("asked")).unwrap();
    assert!(log.contains("token token-2"), "{log}");

    // One that is not there fails before any model hears of it.
    let gone = place.assignment(3, "Go on", Some(place.kept(Some(OTHER), true)));
    let (output, mut reader, _) = run(then, &codex, &gone);
    assert!(reader.did_nothing(), "{ways}: {output:?}");
    let ended = ending(&output, &mut *reader);
    let could_not = matches!(
        &ended,
        Ending::Failed {
            failure: Failure::Unknown,
            ..
        }
    );
    assert!(could_not, "{ways}: {ended:?}");
    assert_eq!(asked.try_iter().count(), 0);

    // This is how one goes that Codex keeps beside the owner's.
    let delete = || {
        let mut delete = Command::new(&codex.program);
        delete.args(["delete", "--force", &id]);
        delete.env("CODEX_HOME", place.home()).output().unwrap()
    };
    assert!(delete().status.success());
    assert!(!delete().status.success(), "it fails also if it is gone");
}

/// As the owner's own program does it, and without a way out to the network.
fn asks_real(codex: &Path, method: &str, params: &Value) -> Value {
    let mut codex = Command::new(codex)
        .args(["app-server", "--listen", "stdio://"])
        .envs(["HTTPS_PROXY", "HTTP_PROXY", "ALL_PROXY"].map(|one| (one, "http://127.0.0.1:9")))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let mut to = codex.stdin.take().unwrap();
    let client = json!({ "name": "codex_vscode", "title": null, "version": "1" });
    for line in [
        json!({ "id": 1, "method": "initialize", "params": { "clientInfo": client } }),
        json!({ "method": "initialized" }),
        json!({ "id": 2, "method": method, "params": params }),
    ] {
        writeln!(to, "{line}").unwrap();
    }
    let lines = BufReader::new(codex.stdout.take().unwrap()).lines();
    let said = lines.map(|line| serde_json::from_str::<Value>(&line.unwrap()).unwrap());
    let said = said.into_iter().find(|said| said["id"] == 2).unwrap();
    drop(to);
    codex.wait().unwrap();
    assert!(said["error"].is_null(), "{said}");
    said["result"].clone()
}

/// Codex keeps them beside the owner's, and a run can end before anybody heard the ID.
#[cfg_attr(on_a_mac_too, doc = "Codex has another sandbox there")]
#[test]
fn the_real_codex_finds_what_orchard_began_in_a_folder_and_nothing_of_others() {
    let Some(program) = on_path("codex") else {
        println!("Not tried: Codex is not installed.");
        return;
    };
    let place = Place::new();
    let (address, _asked) = in_place_of_a_model(|_| {
        json!({ "type": "message", "id": "m", "role": "assistant",
            "content": [{ "type": "output_text", "text": "Done" }] })
    });
    let codex = Codex {
        by_use: Some(by_use(address)),
        ..Codex::installed(&env::var("PATH").unwrap())
    };
    let on = place.assignment(1, "Go", Some(place.kept(None, false)));
    let began = |named: &str| talks(&codex, &on, named).1.conversation().unwrap();
    let (owners, ours) = (began("codex_vscode"), began("orchard"));
    let by_exec = run(Exec, &codex, &on).1.conversation().unwrap();
    // Asked as for an account whose conversations Codex keeps beside the owner's.
    let there = Codex {
        program: place.program(&format!(
            "CODEX_HOME=\"{}\" exec \"{}\" \"$@\"",
            place.home().display(),
            program.display()
        )),
        by_use: None,
    };
    let is_there = |id: &str| there.model_of(&place.kept(Some(id), true)).is_some();
    assert!(is_there(&owners) && is_there(&ours) && is_there(&by_exec));
    let forget = || there.forget(&place.kept(None, false), &on.folder);
    // The owner goes on with it in a copy, and puts it away.
    let asks = |method: &str, params: Value| asks_real(&there.program, method, &params);
    // Their Codex does not know the rules of Orchard's sandbox, so it needs others.
    let about = json!({ "threadId": ours, "modelProvider": "openai", "sandbox": "read-only" });
    let copy = asks("thread/fork", about)["thread"]["id"].clone();
    let copy = copy.as_str().unwrap();
    asks("thread/archive", json!({ "threadId": ours }));
    // Codex removes none of which there is a copy. So that waits, and the copy stays.
    assert!(forget().is_err());
    assert!(is_there(copy) && is_there(&ours) && is_there(&owners));
    let mut remove = Command::new(&there.program);
    let removed = remove.args(["delete", "--force", copy]).output().unwrap();
    assert!(removed.status.success(), "{removed:?}");
    forget().unwrap();
    assert!(!is_there(&ours) && !is_there(&by_exec));
    assert!(is_there(&owners), "Orchard did not begin that one");
}

/// Whichever answers is up to the service, each time anew. If its name stayed with the conversation, a
/// later run would ask for it by name, and nobody chose it.
#[cfg_attr(on_a_mac_too, doc = "Codex has another sandbox there")]
#[test]
fn the_real_codex_keeps_the_model_that_was_asked_for() {
    let Some(program) = on_path("codex") else {
        println!("Not tried: Codex is not installed.");
        return;
    };
    for way in [Exec, Talking] {
        keeps_the_model(way, &program);
    }
}

fn keeps_the_model(way: Way, program: &Path) {
    let place = Place::new();
    let (address, asked) = answered_by("gpt-6-other", |_| {
        json!({ "type": "message", "id": "m", "role": "assistant",
            "content": [{ "type": "output_text", "text": "Done" }] })
    });
    let codex = Codex {
        by_use: Some(by_use(address)),
        ..Codex::installed(&env::var("PATH").unwrap())
    };
    let begins = place.assignment(1, "Go", Some(place.kept(None, false)));
    let (output, mut reader, _) = run(way, &codex, &begins);
    assert!(output.status.success(), "{output:?}");
    let said = String::from_utf8_lossy(&output.stdout);
    assert!(said.contains("rerouted"), "{said}");
    let answered = reader.answered().unwrap();
    assert!(format!("{answered:?}").contains("gpt-6-other"));
    let id = reader.conversation().unwrap();

    // Asked as for an account whose conversations Codex keeps beside the owner's.
    let there = place.program(&format!(
        "CODEX_HOME=\"{}\" exec \"{}\" \"$@\"",
        place.home().display(),
        program.display()
    ));
    let had = Codex {
        program: there,
        by_use: None,
    }
    .model_of(&place.kept(Some(&id), true));
    assert_eq!(had.as_deref(), Some(MODEL));
    let goes_on = place.assignment(2, "Go on", Some(place.kept(Some(&id), true)));
    assert!(run(way, &codex, &goes_on).0.status.success());
    let models: Vec<_> = asked.try_iter().map(|body| body["model"].clone()).collect();
    assert_eq!(models, [MODEL, MODEL]);
}
