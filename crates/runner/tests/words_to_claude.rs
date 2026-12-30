// Guards rights, room: words reach a Claude Code at work, nobody says they did without its word, and every run ends
//! Words on their way into Claude Code. Most tests play it in the form that its documentation describes.
//! The others run the real one with a server of the test in place of the model, or say that it is not
//! there. So nobody signs in and nothing is paid.

mod common;
#[path = "common/model.rs"]
mod model;

use std::{
    env, fs,
    path::{Path, PathBuf},
    sync::{
        Mutex,
        mpsc::{Receiver, channel},
    },
    time::Duration,
};

use common::{own_program::own, written_program::write_program};
use model::in_place_of_a_model;
use orchard_runner::{
    Adapter, Assignment, Became, ByUse, Claude, Conversation, Ended, Ending, Event, Failure,
    GuardCommand, McpCommand, Name, OwnerWords, Run, RunFolder, Steered, Talks, TokenCommand,
    Toolbox, Waiting, remove_short_way,
};
use serde_json::{Value, json};
use tempfile::TempDir;

const ONE: &str = "0199a1b2-0000-4000-8000-000000000001";
const TWO: &str = "0199a1b2-0000-4000-8000-000000000002";

/// What it always does: it takes the task as its first message, repeats it and begins.
const BEGINS: &str = r#"#!/usr/bin/env python3
import json, os, signal, sys
args = sys.argv[1:]
if args[args.index("--input-format") + 1] != "stream-json" or "--replay-user-messages" not in args:
    sys.exit(9)
def out(line):
    print(json.dumps(line), flush=True)
def hears():
    line = sys.stdin.readline()
    if not line:
        return None
    one = json.loads(line)
    if one["type"] != "user" or one["message"]["role"] != "user" or one["parent_tool_use_id"] is not None:
        sys.exit(8)
    return one
def words(one):
    return one["message"]["content"]
def again(one):
    out({**one, "session_id": "s", "isReplay": True})
def says(text):
    out({"type": "assistant", "parent_tool_use_id": None,
         "message": {"model": "claude-haiku-5-5", "content": [{"type": "text", "text": text}]}})
def begins():
    out({"type": "system", "subtype": "init", "model": "claude-haiku-5-5",
         "mcp_servers": [{"name": "orchard", "status": "connected"}]})
def result(*heard, **more):
    out({"type": "result", "subtype": "success", "is_error": False, "result": "Done",
         "user_message_uuids": [one["uuid"] for one in heard if "uuid" in one], **more})
def ends():
    # Only the end of its input ends it.
    sys.exit(0 if hears() is None else 7)
task = hears()
begins()
again(task)
says("My task: " + words(task))
"#;

/// Without it no Claude Code starts on Linux, where Orchard has to know its program.
const ITSELF: &str = "\n# cmd-shim-target=/usr/bin/true\n";

struct Place {
    root: PathBuf,
    _dir: TempDir,
}

impl Place {
    fn new() -> Self {
        let dir = tempfile::tempdir_in(env!("CARGO_TARGET_TMPDIR")).unwrap();
        Self {
            root: dir.path().canonicalize().unwrap(),
            _dir: dir,
        }
    }
}

impl Drop for Place {
    fn drop(&mut self) {
        let _ = remove_short_way(&self.root.join("scratch"));
    }
}

struct Stage {
    run: Run,
    events: Receiver<Event>,
    place: Place,
}

fn assignment(root: &Path) -> Assignment {
    let make = |name: &str| {
        let path = root.join(name);
        fs::create_dir_all(&path).unwrap();
        path
    };
    let private = make("private");
    Assignment {
        folder: make("work"),
        scratch: make("scratch"),
        run: RunFolder::open(&private, &Name::new("run-1").unwrap()).unwrap(),
        private,
        generation: 1,
        readable: Vec::new(),
        files: Vec::new(),
        task: "Look at the bell".into(),
        mcp: McpCommand {
            program: "/usr/bin/true".into(),
            args: Vec::new(),
            tools: vec!["get_brief".into()],
        },
        conversation: None,
        token: None,
        model: None,
        effort: None,
        path: env::var("PATH").unwrap(),
        env: Vec::new(),
    }
}

fn plays(root: &Path, then: &str, hears: bool) -> Claude {
    let program = root.join("claude");
    write_program(&program, &format!("{BEGINS}{then}{ITSELF}"));
    Claude {
        program,
        by_use: None,
        hears,
    }
}

/// Up to the moment in which it works.
fn starts(then: &str) -> Stage {
    let place = Place::new();
    let assignment = assignment(&place.root);
    let stage = goes(&plays(&place.root, then, true), &assignment, place);
    stage.until("My task: Look at the bell");
    stage
}

fn goes(claude: &Claude, assignment: &Assignment, place: Place) -> Stage {
    let (mut launch, reader) = match claude.talks(assignment).unwrap() {
        Talks::Yes(launch, reader) => (launch, reader),
        Talks::No(why) => panic!("{why}"),
    };
    // Where the owner's settings and sign-ins would be.
    let home = place.root.join("home");
    fs::create_dir_all(&home).unwrap();
    launch.env.retain(|(name, _)| name != "HOME");
    launch
        .env
        .push(("HOME".into(), home.to_str().unwrap().into()));
    let guard = GuardCommand {
        program: own(env!("CARGO_BIN_EXE_orchard-guard")),
        args: Vec::new(),
    };
    let waiting = Waiting::start(&guard, &place.root.join("guard")).unwrap();
    let (run, events) = waiting.go(&launch, reader).unwrap();
    Stage { run, events, place }
}

impl Stage {
    fn steer(&self, id: &str, text: &str) -> bool {
        self.run.steer(OwnerWords {
            id: id.into(),
            text: text.into(),
        })
    }

    fn until(&self, text: &str) {
        let (_, lines, ended) = self.hear(text);
        assert!(ended.is_none(), "{lines:?} {ended:?}");
    }

    /// Who got what, what it said, and how it ended.
    fn all(&self) -> (Vec<String>, Vec<String>, Ended) {
        let (steered, lines, ended) = self.hear("");
        let got = steered.into_iter().map(|one| {
            assert_eq!(one.became, Became::Got);
            one.id
        });
        (got.collect(), lines, ended.unwrap())
    }

    fn hear(&self, text: &str) -> (Vec<Steered>, Vec<String>, Option<Ended>) {
        let (mut steered, mut lines) = (Vec::new(), Vec::new());
        loop {
            let event = self.events.recv_timeout(Duration::from_secs(30));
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
}

#[test]
fn two_messages_reach_the_turn_at_work_and_then_it_ends_by_itself() {
    let stage = starts(
        "one, two = hears(), hears()\nagain(one); again(two)\n\
         says(words(one) + \" and \" + words(two))\nresult(task, one, two)\nends()",
    );
    assert!(stage.steer(ONE, "the flag"));
    assert!(stage.steer(TWO, "the door"));
    let (got, lines, ended) = stage.all();
    assert_eq!(got, [ONE, TWO], "Each of them once");
    assert_eq!(lines, ["the flag and the door"]);
    assert_eq!(ended.ending, Ending::Finished);
    assert!(ended.stopped.confirmed);
    assert!(!stage.steer(ONE, "Too late"), "Nobody passes it on");
}

/// An older one, or a flag that means something else by then.
#[test]
fn its_result_alone_says_too_whom_it_heard() {
    let stage = starts("one, two = hears(), hears()\nresult(task, two)\nends()");
    assert!(stage.steer(ONE, "the flag"));
    assert!(stage.steer(TWO, "the door"));
    let (got, _, ended) = stage.all();
    assert_eq!(got, [TWO], "Nobody knows about the first one");
    assert_eq!(ended.ending, Ending::Finished);
}

#[test]
fn nobody_says_that_it_got_words_if_it_died_before_it_said_so() {
    let stage = starts("hears()\nos.kill(os.getpid(), signal.SIGKILL)");
    assert!(stage.steer(ONE, "the flag"));
    let (got, _, ended) = stage.all();
    assert_eq!(got, [] as [String; 0]);
    assert!(matches!(ended.ending, Ending::Failed { .. }), "{ended:?}");
    assert!(ended.stopped.confirmed);
}

/// It read them after its last word, and drops them.
#[test]
fn a_run_ends_also_if_nobody_ever_answers_the_last_words() {
    let stage = starts("hears()\nresult(task)\nends()");
    assert!(stage.steer(ONE, "the flag"));
    let (got, _, ended) = stage.all();
    assert_eq!(got, [] as [String; 0]);
    assert_eq!(ended.ending, Ending::Finished);
}

/// Its documentation says so: what comes after the last tool begins the next turn.
#[test]
fn words_at_the_very_end_begin_another_turn_and_the_run_ends_as_that_one_does() {
    type IsAsTold = fn(&Ending) -> bool;
    let turn =
        "one = hears()\nresult(task)\nbegins()\nagain(one)\nsays(\"I look at \" + words(one))\n";
    let cases: [(&str, IsAsTold); 3] = [
        ("result(one)\nends()", |end| *end == Ending::Finished),
        (
            "result(one, stop_reason=\"refusal\", result=\"No\")\nends()",
            |end| {
                matches!(
                    end,
                    Ending::Failed {
                        failure: Failure::Refusal,
                        ..
                    }
                )
            },
        ),
        // Without its result, the one before is no success.
        ("ends()", |end| matches!(end, Ending::Failed { .. })),
    ];
    for (then, is_as_told) in cases {
        let stage = starts(&format!("{turn}{then}"));
        assert!(stage.steer(ONE, "the flag"));
        let (got, lines, ended) = stage.all();
        assert_eq!(got, [ONE]);
        assert!(
            lines.contains(&"I look at the flag".to_owned()),
            "{lines:?}"
        );
        assert!(is_as_told(&ended.ending), "{then}: {ended:?}");
    }
}

/// It says no word of its own in that turn, and then it is gone.
#[test]
fn a_turn_that_only_began_is_no_success() {
    let stage = starts("one = hears()\nresult(task)\nbegins()\nagain(one)\nends()");
    assert!(stage.steer(ONE, "the flag"));
    let (got, _, ended) = stage.all();
    assert_eq!(got, [ONE]);
    let is_failed = matches!(ended.ending, Ending::Failed { .. });
    assert!(is_failed && !ended.did_nothing, "{ended:?}");
}

/// Else Orchard would wait for its result, and it for the end of its input.
#[test]
fn a_run_ends_also_if_its_result_is_too_long_for_orchard() {
    let stage = starts("result(task, result=\"x\" * (17 << 20))\nends()");
    let (_, lines, ended) = stage.all();
    assert!(
        lines.iter().any(|line| line.contains("was skipped")),
        "{lines:?}"
    );
    let is_failed = matches!(ended.ending, Ending::Failed { .. });
    assert!(is_failed && !ended.did_nothing, "{ended:?}");
}

#[test]
fn a_run_that_works_on_after_its_result_says_that_it_takes_no_more_words() {
    let stage = starts(
        "one = hears()\nresult(task)\nif hears() is not None: sys.exit(7)\nbegins()\nagain(one)\n\
         says(\"I go on\")\nsignal.pause()",
    );
    assert!(stage.run.takes_words());
    assert!(stage.steer(ONE, "the flag"));
    stage.until("I go on");
    assert!(!stage.run.takes_words());
    assert!(!stage.steer(TWO, "the door"));
    assert!(stage.run.stop(Duration::from_secs(5)).confirmed);
}

#[cfg_attr(on_a_mac_too, doc = "Its guard ends it in another way")]
#[test]
fn a_stop_ends_it_also_while_words_are_on_their_way() {
    let stage = starts("signal.pause()");
    assert!(stage.steer(ONE, "the flag"));
    assert!(stage.run.stop(Duration::from_secs(5)).confirmed);
    // They were on their way, or the stop was quicker.
    let (steered, _, ended) = stage.hear("");
    assert!(
        steered.iter().all(|one| one.became != Became::Got),
        "{steered:?}"
    );
    assert_eq!(ended.unwrap().ending, Ending::Stopped);
}

/// Every wall of a run stands in its arguments, its settings and its environment.
#[test]
fn it_hears_with_the_same_walls_and_only_once_somebody_tried_it() {
    let place = Place::new();
    let root = &place.root;
    let mut assignment = assignment(root);
    let settings = || fs::read(root.join("private/run-1/claude-settings.json")).unwrap();
    let gateway = ByUse {
        address: "https://gateway.example".into(),
        headers: vec![("x-team".into(), "bells".into())],
        model: "some-model".into(),
        id: "some".into(),
    };
    let known = |goes_on| Conversation {
        id: Some("0199a1b2-0000-4000-8000-00000000000a".into()),
        goes_on,
        home: root.join("private/known"),
    };
    let kept = [None, Some(known(false)), Some(known(true))];
    for (by_use, conversation) in [None, Some(gateway)]
        .into_iter()
        .flat_map(|by_use| kept.clone().map(|one| (by_use.clone(), one)))
    {
        assignment.conversation = conversation;
        assignment.token = by_use.as_ref().map(|_| TokenCommand {
            program: "/bin/echo".into(),
            args: vec!["made-up".into()],
        });
        let claude = Claude {
            by_use,
            ..plays(root, "", true)
        };
        let usual = claude.prepare(&assignment).unwrap();
        let walls = settings();
        let Talks::Yes(launch, _) = claude.talks(&assignment).unwrap() else {
            panic!("It hears nothing");
        };
        assert_eq!(settings(), walls);
        let (same, more) = launch.args.split_at(usual.args.len());
        assert_eq!(same, usual.args);
        assert_eq!(
            more,
            ["--input-format", "stream-json", "--replay-user-messages"]
        );
        assert_eq!((&launch.env, &launch.folder), (&usual.env, &usual.folder));
        assert!(launch.talks && !usual.talks);
    }

    let real = Claude::installed("");
    let why = real.why_deaf().unwrap();
    assert!(why.contains("not tried"), "{why}");
    let deaf = plays(root, "", real.hears);
    assert!(matches!(deaf.talks(&assignment).unwrap(), Talks::No(said) if said == why));
}

const HAIKU: &str = "claude-haiku-5-5";
const WORDS: &str = "Look at the flag first";
const KEPT: &str = "0199a1b2-0000-4000-8000-00000000000a";

fn on_path(name: &str) -> Option<PathBuf> {
    let path = env::var("PATH").unwrap();
    let mut found = env::split_paths(&path).map(|dir| dir.join(name));
    found.find_map(|one| one.canonicalize().ok())
}

/// The real one, which finds no home of the owner. `next` is what the model says to a request.
fn real(
    place: Place,
    conversation: Option<Conversation>,
    next: impl Fn(&Value) -> Value + Send + Sync + 'static,
) -> Option<(Stage, Receiver<Value>)> {
    let Some(program) = on_path("claude") else {
        println!("Not tried: Claude Code is not installed.");
        return None;
    };
    if cfg!(target_os = "linux") && program.ends_with("mise") {
        println!("Not tried: Only a shim of Claude Code is in PATH, which Orchard refuses.");
        return None;
    }
    let (address, asked) = in_place_of_a_model(next);
    assert!(address.starts_with("http://127.0.0.1:"));
    let mut assignment = assignment(&place.root);
    let tools = Toolbox::new(&assignment.path, &env::home_dir().unwrap());
    let token = assignment.run.write_token("made-up").unwrap();
    let server = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/orchard-mcp.mjs");
    let args = [&server, &token, &place.root.join("asked")];
    assignment.mcp.program = on_path("node").unwrap();
    assignment.mcp.args = args.map(|one| one.to_str().unwrap().into()).into();
    assignment.token = Some(TokenCommand {
        program: "/bin/echo".into(),
        args: vec!["made-up".into()],
    });
    assignment.readable = tools.readable;
    assignment.files = tools.files;
    assignment.path = tools.path;
    assignment.env = tools.env;
    assignment.model = Some(HAIKU.into());
    assignment.conversation = conversation;
    let claude = Claude {
        program,
        by_use: Some(ByUse {
            address,
            headers: Vec::new(),
            model: HAIKU.into(),
            id: "test".into(),
        }),
        hears: true,
    };
    Some((goes(&claude, &assignment, place), asked))
}

fn text(said: &str) -> Value {
    json!({ "type": "text", "text": said })
}

/// It has one command run, and then says that it is done.
fn works(body: &Value) -> Value {
    match body["messages"].to_string().contains("tool_result") {
        true => text("Done"),
        false => json!({ "type": "tool_use", "id": "toolu_1", "name": "Bash",
            "input": { "command": "sleep 3", "description": "Wait" } }),
    }
}

#[cfg_attr(
    on_a_mac_too,
    doc = "It never notices the end of a pipe with a name there"
)]
#[test]
fn words_reach_the_real_one_during_a_command_and_in_the_same_turn() {
    let Some((stage, asked)) = real(Place::new(), None, works) else {
        return;
    };
    stage.until("sleep 3");
    assert!(stage.steer(ONE, WORDS));
    let (got, lines, ended) = stage.all();
    let asked: Vec<Value> = asked.try_iter().collect();
    assert_eq!(got, [ONE], "{lines:?}");
    assert_eq!(ended.ending, Ending::Finished, "{lines:?}");
    assert!(ended.stopped.confirmed);
    assert_eq!(asked.len(), 2, "One turn: a command, and the last words");
    assert!(!asked[0].to_string().contains(WORDS));
    assert!(asked[1].to_string().contains(WORDS));
}

/// The model has begun its last answer by then, and does not know them.
#[test]
fn words_right_before_its_result_get_a_turn_of_their_own_from_the_real_one() {
    let ((asks, begun), (go, waits)) = (channel(), channel::<()>());
    let (asks, waits) = (Mutex::new(asks), Mutex::new(waits));
    let next = move |body: &Value| {
        if body.to_string().contains(WORDS) {
            return text("I look at it");
        }
        let _ = asks.lock().unwrap().send(());
        let _ = waits.lock().unwrap().recv_timeout(Duration::from_secs(30));
        text("Done")
    };
    let Some((stage, asked)) = real(Place::new(), None, next) else {
        return;
    };
    begun.recv_timeout(Duration::from_secs(60)).unwrap();
    assert!(stage.steer(ONE, WORDS));
    std::thread::sleep(Duration::from_millis(500));
    go.send(()).unwrap();
    let (got, lines, ended) = stage.all();
    assert_eq!(got, [ONE], "{lines:?}");
    assert_eq!(ended.ending, Ending::Finished, "{lines:?}");
    assert!(lines.contains(&"I look at it".to_owned()), "{lines:?}");
    assert_eq!(asked.try_iter().count(), 2);
}

#[test]
fn words_reach_the_real_one_also_in_a_conversation_that_goes_on() {
    let place = Place::new();
    let kept = |goes_on| Conversation {
        id: Some(KEPT.into()),
        goes_on,
        home: place.root.join("private/known"),
    };
    let (begins, goes_on) = (kept(false), kept(true));
    let Some((stage, _)) = real(place, Some(begins), |_| text("I remember the bells")) else {
        return;
    };
    let (_, lines, ended) = stage.all();
    assert_eq!(ended.ending, Ending::Finished, "{lines:?}");
    let (stage, asked) = real(stage.place, Some(goes_on), works).unwrap();
    stage.until("sleep 3");
    assert!(stage.steer(ONE, WORDS));
    let (got, lines, ended) = stage.all();
    let asked: Vec<Value> = asked.try_iter().collect();
    assert_eq!(got, [ONE], "{lines:?}");
    assert_eq!(ended.ending, Ending::Finished, "{lines:?}");
    assert!(
        !lines.iter().any(|line| line.contains("bells")),
        "{lines:?}"
    );
    assert!(asked[0].to_string().contains("I remember the bells"));
    assert_eq!(asked.len(), 2);
    assert!(asked[1].to_string().contains(WORDS));
}

/// Then Orchard begins a new one, so it must not wait for its input.
#[test]
fn the_real_one_ends_by_itself_if_its_conversation_is_gone() {
    let place = Place::new();
    let gone = Conversation {
        id: Some(KEPT.into()),
        goes_on: true,
        home: place.root.join("private/known"),
    };
    let Some((stage, asked)) = real(place, Some(gone), |_| text("Done")) else {
        return;
    };
    let (_, lines, ended) = stage.all();
    let is_failed = matches!(ended.ending, Ending::Failed { .. });
    assert!(is_failed && ended.did_nothing, "{lines:?} {ended:?}");
    assert_eq!(asked.try_iter().count(), 0);
}
