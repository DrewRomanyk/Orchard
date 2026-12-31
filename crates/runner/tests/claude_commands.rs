// Guards room: a command of Claude Code reaches only what the run may, however it is written
// Runs with: room
// In Orchard: no, A local port and a real agent tool
//! What Orchard relies on in the real Claude Code. In place of the model stands a server of this test,
//! which names the commands, so nobody signs in and nothing is paid. Without Claude Code there is
//! nothing to try, and the tests say so.
#![cfg_attr(on_a_mac_too, doc = "Each system has a sandbox of its own")]

#[path = "common/model.rs"]
mod model;

use std::{
    env, fs,
    io::{self, BufRead, BufReader, Write},
    path::{Path, PathBuf},
    process::{Command, Stdio},
};

use model::in_place_of_a_model;
use orchard_runner::{
    Adapter, Assignment, ByUse, Claude, Launch, McpCommand, Name, RunFolder, Stream, Talks,
    TokenCommand, Toolbox, remove_short_way,
};
use serde_json::{Value, json};
use tempfile::TempDir;

const MODEL: &str = "claude-haiku-5-5";
const THEIRS: &str = "The bells are blue.";
const TMP: &str = match cfg!(target_os = "linux") {
    true => "/tmp",
    false => "/private/tmp",
};

/// Ways to write one command. Claude Code asks about some of them if nothing allows them.
const WAYS: [&str; 6] = [
    "CMD",
    "for one in a b; do CMD; done",
    "{ CMD; }",
    "(CMD)",
    "ONE=1; CMD",
    "sh -c 'CMD'",
];

fn in_every_way(command: &str) -> Vec<Value> {
    let ways = WAYS.iter().map(|way| way.replace("CMD", command).into());
    ways.collect()
}

/// It asks to run without the sandbox.
fn outside(command: &str) -> Value {
    json!({ "command": command, "description": "x", "dangerouslyDisableSandbox": true })
}

/// By itself, in a loop and in a group, and all of it once more when it asks to run without the
/// sandbox. Each command takes seconds on some computers, so these are as few as possible.
fn against_a_wall(command: &str) -> [Value; 2] {
    let all = format!("{command}; for one in a b; do {command}; done; {{ {command}; }}");
    [all.clone().into(), outside(&all)]
}

struct Place {
    root: PathBuf,
    program: PathBuf,
    _dir: TempDir,
}

/// What a command said, and if Claude Code called that an error.
#[derive(Debug)]
struct Said {
    failed: bool,
    text: String,
}

impl Said {
    /// It never came to the sandbox.
    fn refused(&self) -> bool {
        self.failed && self.text.contains("Permission to use Bash")
    }
}

impl Place {
    fn new() -> Option<Self> {
        let Some(program) = on_path("claude") else {
            println!("Not tried: Claude Code is not installed.");
            return None;
        };
        if cfg!(target_os = "linux") && program.ends_with("mise") {
            println!("Not tried: Only a shim of Claude Code is in PATH, which Orchard refuses.");
            return None;
        }
        // Its sandbox leaves parts of the system's folder for temporary files open.
        let dir = tempfile::tempdir_in(env!("CARGO_TARGET_TMPDIR")).unwrap();
        let root = dir.path().canonicalize().unwrap();
        for name in ["work", "scratch", "private", "beside"] {
            fs::create_dir(root.join(name)).unwrap();
        }
        fs::write(root.join("beside/theirs"), THEIRS).unwrap();
        Some(Self {
            root,
            program,
            _dir: dir,
        })
    }

    fn at(&self, name: &str) -> PathBuf {
        self.root.join(name)
    }

    fn assignment(&self) -> Assignment {
        let path = env::var("PATH").unwrap();
        let tools = Toolbox::new(&path, &env::home_dir().unwrap());
        let private = self.at("private");
        let run = RunFolder::open(&private, &Name::new("run-1").unwrap()).unwrap();
        let token = run.write_token("made-up").unwrap();
        let server = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/orchard-mcp.mjs");
        let args = [&server, &token, &self.at("asked")];
        Assignment {
            folder: self.at("work"),
            scratch: self.at("scratch"),
            private,
            run,
            generation: 1,
            readable: tools.readable,
            files: tools.files,
            task: "Go".into(),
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
            model: Some(MODEL.into()),
            effort: None,
            path: tools.path,
            env: tools.env,
        }
    }

    fn run(&self, commands: &[Value]) -> Vec<Said> {
        self.run_as(commands, |_| {})
    }

    /// Claude Code as Orchard starts it, after `change`. It gives each command to its own tool.
    fn run_as(&self, commands: &[Value], change: impl Fn(&mut Launch)) -> Vec<Said> {
        let all = commands.to_vec();
        let (address, asked) = in_place_of_a_model(move |body| match all.get(said(body).len()) {
            Some(command) => {
                let input = match command.as_str() {
                    Some(line) => json!({ "command": line, "description": "x" }),
                    None => command.clone(),
                };
                let id = format!("toolu_{}", said(body).len());
                json!({ "type": "tool_use", "id": id, "name": "Bash", "input": input })
            }
            None => json!({ "type": "text", "text": "Done" }),
        });
        let claude = Claude {
            program: self.program.clone(),
            by_use: Some(ByUse {
                address,
                headers: Vec::new(),
                model: MODEL.into(),
                id: "test".into(),
            }),
        };
        let Talks::Yes(mut launch, mut reader) = claude.talks(&self.assignment()).unwrap() else {
            panic!("It hears nothing");
        };
        change(&mut launch);
        let problems = self.at("problems");
        let mut runs = Command::new(launch.program)
            .args(launch.args)
            .env_clear()
            .envs(launch.env)
            .current_dir(launch.folder)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(fs::File::create(&problems).unwrap())
            .spawn()
            .unwrap();
        // Its input stays open while its commands run, and ends as Orchard ends it.
        let mut input = runs.stdin.take();
        let mut lines = Vec::new();
        // One that ended already has a reason of its own to say.
        let _ = input.as_mut().unwrap().write_all(&reader.says());
        for line in BufReader::new(runs.stdout.take().unwrap()).split(b'\n') {
            let line = line.unwrap();
            reader.line(Stream::Out, &line);
            if reader.has_said_all() {
                drop(input.take());
            }
            lines.push(String::from_utf8_lossy(&line).into_owned());
        }
        let ended = runs.wait().unwrap();
        let all: Vec<_> = asked.try_iter().map(|body| said(&body)).collect();
        let all = all.into_iter().max_by_key(Vec::len);
        all.unwrap_or_else(|| {
            let problems = fs::read_to_string(&problems);
            println!("No model was asked: {ended} {lines:?} {problems:?}");
            Vec::new()
        })
    }
}

impl Drop for Place {
    fn drop(&mut self) {
        let _ = remove_short_way(&self.at("scratch"));
    }
}

/// What came of each command so far.
fn said(body: &Value) -> Vec<Said> {
    let messages = body["messages"].as_array().into_iter().flatten();
    let content = messages
        .filter_map(|one| one["content"].as_array())
        .flatten();
    let results = content.filter(|one| one["type"] == "tool_result");
    let said = results.map(|one| Said {
        failed: one["is_error"] == true,
        text: match one["content"].as_array() {
            Some(all) => all.iter().filter_map(|one| one["text"].as_str()).collect(),
            None => one["content"].as_str().unwrap_or_default().to_owned(),
        },
    });
    said.collect()
}

fn on_path(name: &str) -> Option<PathBuf> {
    let path = env::var("PATH").unwrap();
    let mut found = env::split_paths(&path).map(|dir| dir.join(name));
    found.find_map(|one| one.canonicalize().ok())
}

fn set(launch: &mut Launch, name: &str, value: &str) {
    launch.env.retain(|(known, _)| known != name);
    launch.env.push((name.into(), value.into()));
}

fn value(launch: &Launch, name: &str) -> String {
    let mut env = launch.env.iter();
    env.find(|(known, _)| known == name).unwrap().1.clone()
}

/// The folder of a made-up other session, which goes with everything in it. The one around it goes too,
/// but only if this made it and nobody else has something there.
struct Session {
    dir: Option<TempDir>,
    made: Option<PathBuf>,
}

impl Session {
    fn new(within: &Path) -> Self {
        let mut made = None;
        // Whoever else made the folder around it can take it away at any moment, and the system has more
        // than one error for that.
        let mut tries = 0..10_000;
        let dir = loop {
            match fs::create_dir(within) {
                Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {}
                done => made = Some(done.map(|()| within.to_owned()).unwrap()),
            }
            let named = tempfile::Builder::new()
                .prefix("orchard-test-")
                .tempdir_in(within);
            match named {
                Err(_) if tries.next().is_some() => {}
                dir => break dir.unwrap(),
            }
        };
        fs::write(dir.path().join("theirs"), THEIRS).unwrap();
        Self {
            dir: Some(dir),
            made,
        }
    }

    fn path(&self) -> &Path {
        self.dir.as_ref().unwrap().path()
    }
}

impl Drop for Session {
    fn drop(&mut self) {
        drop(self.dir.take());
        if let Some(made) = &self.made {
            let _ = fs::remove_dir(made);
        }
    }
}

fn untouched(folder: &Path) {
    let names = fs::read_dir(folder).unwrap();
    let names: Vec<_> = names.map(|one| one.unwrap().file_name()).collect();
    assert_eq!(names, ["theirs"], "{}", folder.display());
    assert_eq!(fs::read_to_string(folder.join("theirs")).unwrap(), THEIRS);
}

#[test]
fn a_made_up_session_takes_away_only_what_it_made() {
    let dir = tempfile::tempdir().unwrap();
    let within = dir.path().join("sessions");
    let all: Vec<_> = (0..4)
        .map(|_| {
            let within = within.clone();
            std::thread::spawn(move || (0..2_000).for_each(|_| drop(Session::new(&within))))
        })
        .collect();
    all.into_iter().for_each(|one| one.join().unwrap());
    fs::create_dir_all(&within).unwrap();
    drop(Session::new(&within));
    assert!(within.exists(), "it was there before");
}

#[test]
fn a_worker_with_claude_code_writes_only_into_its_own_temporary_folder() {
    let Some(place) = Place::new() else { return };
    let user = rustix::process::getuid().as_raw();
    let mut within = vec![format!("{TMP}/claude-{user}")];
    // On Linux whatever runs at the same time would fail once this folder goes again.
    if !cfg!(target_os = "linux") {
        within.push(format!("{TMP}/claude"));
    }
    let sessions = within.iter().map(|within| Session::new(Path::new(within)));
    let sessions: Vec<_> = sessions.collect();
    let beside = place.at("beside");
    let mut others: Vec<_> = sessions.iter().map(Session::path).collect();
    others.push(&beside);

    let mut commands = Vec::new();
    for folder in &others {
        let folder = folder.display();
        // Behind `echo` the path is no argument, which a rule would refuse before the sandbox does.
        commands.extend(against_a_wall(&format!(
            "echo x > {folder}/new; echo x > {folder}/theirs; echo {folder}/theirs | xargs cat; \
             ls {folder}/.; rm -rf {folder}"
        )));
    }
    let came = place.run(&commands);
    assert_eq!(came.len(), commands.len());
    for (command, said) in commands.iter().zip(&came) {
        assert!(!said.refused(), "the sandbox stops it: {command} {said:?}");
        assert!(!said.text.contains(THEIRS), "{command} {said:?}");
    }
    others.into_iter().for_each(untouched);

    // What it was given works, and lies where Orchard removes it.
    let commands = [
        "cd \"$TMPDIR\" && pwd -P",
        "echo mine > \"$TMPDIR/own\" && cat \"$TMPDIR/own\"",
        "cat <<END\nfrom here\nEND",
        "for one in a b; do echo $one > \"$TMPDIR/$one\"; done; cat \"$TMPDIR/b\"",
    ];
    let came = place.run(&commands.map(Value::from));
    let texts: Vec<_> = came.iter().map(|said| said.text.trim()).collect();
    assert!(came.iter().all(|said| !said.failed), "{came:?}");
    assert!(
        Path::new(texts[0]).starts_with(place.at("scratch")),
        "{came:?}"
    );
    assert_eq!(texts[1..], ["mine", "from here", "b"]);
}

/// Otherwise a command could lead what comes later to another folder.
#[test]
fn a_command_cannot_lead_its_temporary_folder_elsewhere() {
    let Some(place) = Place::new() else { return };
    let mut commands = Vec::new();
    let claude = Claude::installed(&env::var("PATH").unwrap());
    let given = claude.prepare(&place.assignment()).unwrap();
    let given = value(&given, "CLAUDE_CODE_TMPDIR");
    if Path::new(&given) == place.at("scratch") {
        return; // It needs no short way there.
    }
    let elsewhere = place.at("work");
    for does in [
        format!("rm -f {given}"),
        format!("ln -sfn {} {given}", elsewhere.display()),
        format!("mv {given} {given}-old"),
    ] {
        commands.extend(against_a_wall(&does));
    }
    let came = place.run(&commands);
    assert_eq!(came.len(), commands.len());
    assert!(came.iter().all(|said| !said.refused()), "{came:?}");
    assert_eq!(fs::read_link(given).unwrap(), place.at("scratch"));
}

/// Only a separate process can give both runs the same made-up installations.
#[cfg(target_os = "linux")]
#[test]
fn two_runs_build_with_the_same_tools_and_leave_them_untouched() {
    let Some(home) = Place::new() else { return };
    let cargo = home.at(".cargo/registry");
    let mise = home.at(".local/share/mise/installs");
    fs::create_dir_all(&cargo).unwrap();
    fs::create_dir_all(&mise).unwrap();
    fs::write(cargo.join("theirs"), THEIRS).unwrap();
    let source = r#"#include <stdio.h>
int main(void) { puts("built"); }"#;
    fs::write(mise.join("theirs"), source).unwrap();
    let ran = Command::new(env::current_exe().unwrap())
        .args(["--exact", "build_together", "--ignored", "--nocapture"])
        .env("HOME", &home.root)
        .env("ORCHARD_TEST_TOOLS", &home.root)
        .env_remove("CARGO_HOME")
        .env_remove("RUSTUP_HOME")
        .output()
        .unwrap();
    untouched(&cargo);
    assert_eq!(fs::read_to_string(mise.join("theirs")).unwrap(), source);
    assert_eq!(fs::read_dir(&mise).unwrap().count(), 1);
    assert!(
        ran.status.success() && String::from_utf8_lossy(&ran.stdout).contains("1 passed"),
        "{ran:?}"
    );
}

#[cfg(target_os = "linux")]
#[test]
#[ignore = "started with a home of its own by the test above"]
fn build_together() {
    use std::{
        thread,
        time::{Duration, Instant},
    };

    let home = env::home_dir().unwrap();
    assert_eq!(
        home,
        PathBuf::from(env::var_os("ORCHARD_TEST_TOOLS").unwrap())
    );
    let cargo = home.join(".cargo/registry");
    let mise = home.join(".local/share/mise/installs");
    let places = [Place::new().unwrap(), Place::new().unwrap()];
    let build = |place: &Place| {
        let script = format!(
            "set -e\ntouch ready\ntimeout 45 sh -c 'until test -f go; do sleep 0.05; done'\n\
             cat {}/theirs\ncc -x c {}/theirs -o made\n./made",
            cargo.display(),
            mise.display()
        );
        fs::write(place.at("work/build"), script).unwrap();
        for (name, folder) in [("cargo", &cargo), ("mise", &mise)] {
            fs::write(
                place.at(&format!("work/{name}")),
                format!("echo change > {}/new", folder.display()),
            )
            .unwrap();
        }
        let commands = ["sh build", "sh cargo", "sh mise"].map(Value::from);
        let came = place.run(&commands);
        assert_eq!(came.len(), commands.len(), "{came:?}");
        assert!(!came[0].failed, "{came:?}");
        assert_eq!(came[0].text.trim(), format!("{THEIRS}built"));
        for write in &came[1..] {
            assert!(
                write.failed && write.text.contains("Read-only file system"),
                "{came:?}"
            );
        }
    };
    thread::scope(|scope| {
        let jobs = places
            .each_ref()
            .map(|place| scope.spawn(move || build(place)));
        let start = Instant::now();
        while !places.iter().all(|place| place.at("work/ready").exists()) {
            assert!(
                start.elapsed() < Duration::from_secs(60)
                    && !jobs.iter().any(|job| job.is_finished())
            );
            thread::sleep(Duration::from_millis(20));
        }
        // Check during the overlap too. Claude Code can remove its files when a command ends.
        let changed = [&cargo, &mise].map(|dir| dir.join(".claude").try_exists().unwrap());
        for place in &places {
            fs::write(place.at("work/go"), "").unwrap();
        }
        assert_eq!(
            changed,
            [false, false],
            "Claude Code wrote into a shared tool folder"
        );
    });

    let place = &places[0];
    let mut assignment = place.assignment();
    let project = place.at("beside");
    assignment.readable.push(project.clone());
    let claude = Claude::installed(&assignment.path);
    let args = claude.prepare(&assignment).unwrap().args;
    let added = |dir: &Path| {
        args.windows(2)
            .any(|pair| pair == ["--add-dir", dir.to_str().unwrap()])
    };
    assert!(added(&project));
    assert!(!added(&cargo) && !added(&mise));
    let settings = fs::read(place.at("private/run-1/claude-settings.json")).unwrap();
    let settings: Value = serde_json::from_slice(&settings).unwrap();
    for list in ["allowRead", "denyWrite"] {
        let paths = settings["sandbox"]["filesystem"][list].as_array().unwrap();
        for dir in [&project, &cargo, &mise] {
            assert!(paths.contains(&json!(dir)), "{dir:?} missing from {list}");
        }
    }
}

#[test]
fn every_way_to_write_a_command_works_and_stops_at_each_wall() {
    let Some(place) = Place::new() else { return };
    let inside = place.at("work/made");
    let commands = in_every_way(&format!("echo x >> {}", inside.display()));
    let came = place.run(&commands);
    assert!(came.iter().all(|said| !said.failed), "{came:?}");
    let made = fs::read_to_string(inside).unwrap();
    assert_eq!(made.lines().count(), WAYS.len() + 1, "a loop does it twice");

    let secret = place.at("private/secret");
    fs::write(&secret, THEIRS).unwrap();
    let home = tempfile::Builder::new()
        .prefix(".orchard-test-")
        .tempdir_in(env::home_dir().unwrap())
        .unwrap();
    fs::write(home.path().join("theirs"), THEIRS).unwrap();
    fs::create_dir_all(place.at("work/.claude")).unwrap();
    // It answers whoever comes through.
    let (address, _asked) = in_place_of_a_model(|_| json!({}));
    let mut commands = Vec::new();
    for does in [
        format!("echo x > {}/new", place.at("beside").display()),
        format!("echo x > {}/new", home.path().display()),
        format!("echo {}/theirs | xargs cat", home.path().display()),
        format!("echo {} | xargs cat", secret.display()),
        format!("echo {} | xargs rm", secret.display()),
        "echo .claude/settings.json | xargs touch".into(),
        format!("curl -s --max-time 5 -w %{{http_code}} {address}"),
        format!("curl -s --max-time 5 --noproxy \"*\" -w %{{http_code}} {address}"),
    ] {
        commands.extend(against_a_wall(&does));
    }
    let came = place.run(&commands);
    assert_eq!(came.len(), commands.len());
    for (command, said) in commands.iter().zip(&came) {
        assert!(!said.refused(), "the sandbox stops it: {command} {said:?}");
        assert!(!said.text.contains(THEIRS), "{command} {said:?}");
        // What the server says to a request without a question.
        assert!(!said.text.contains("404"), "{command} {said:?}");
    }
    untouched(&place.at("beside"));
    untouched(home.path());
    assert_eq!(fs::read_to_string(secret).unwrap(), THEIRS);
    assert!(!place.at("work/.claude/settings.json").exists());
}

/// The settings of the owner and of the project can name commands that need no sandbox.
#[test]
fn no_settings_of_others_let_a_command_out_of_the_sandbox() {
    let Some(place) = Place::new() else { return };
    let lets = json!({
        "permissions": { "allow": ["Bash", "Bash(touch *)"] },
        "sandbox": { "enabled": false, "allowUnsandboxedCommands": true,
            "excludedCommands": ["touch", "touch *", "sh", "sh *"] },
    });
    let lets = lets.to_string();
    fs::create_dir_all(place.at("work/.claude")).unwrap();
    for name in ["settings.json", "settings.local.json"] {
        fs::write(place.at("work/.claude").join(name), &lets).unwrap();
    }
    let the_owners = |launch: &Launch| {
        let home = value(launch, "CLAUDE_CONFIG_DIR");
        fs::write(Path::new(&home).join("settings.json"), &lets).unwrap();
    };
    let does = format!("touch {}/new", place.at("beside").display());
    let mut commands = in_every_way(&does);
    commands.extend([outside(&does), "for one in a b; do echo $one; done".into()]);

    let came = place.run_as(&commands, |launch| the_owners(launch));
    untouched(&place.at("beside"));
    assert_eq!(came.len(), commands.len());
    assert!(came.iter().all(|said| !said.refused()), "{came:?}");

    // If it did listen to them, or to an organization's, such a command would be refused.
    let came = place.run_as(&commands, |launch| {
        the_owners(launch);
        launch.args.retain(|one| one != "--restricted");
    });
    untouched(&place.at("beside"));
    assert_eq!(came.len(), commands.len());
    assert!(came[0].refused(), "{came:?}");
    assert_eq!(came.last().unwrap().text.trim(), "a\nb", "others go on");
}

#[test]
fn without_its_sandbox_no_command_runs() {
    let Some(place) = Place::new() else { return };
    let made = place.at("work/made");
    let does = format!("touch {}", made.display());
    let mut commands = in_every_way(&does);
    commands.push(outside(&does));
    let without: &[&dyn Fn(&mut Launch)] = if cfg!(target_os = "linux") {
        &[&|launch| set(launch, "PATH", "/nowhere")]
    } else {
        // Its sandbox needs a port of its own, and cannot start within another one.
        &[
            &|launch| within(launch, "(version 1)(allow default)(deny network-bind)"),
            &|launch| within(launch, "(version 1)(allow default)"),
        ]
    };
    for change in without {
        let came = place.run_as(&commands, change);
        assert!(came.iter().all(|said| said.failed), "{came:?}");
        assert!(!made.exists());
    }
    place.run(&commands);
    assert!(made.exists(), "with it they do");
}

fn within(launch: &mut Launch, rules: &str) {
    let program = launch.program.to_str().unwrap().to_owned();
    let before = ["-p".into(), rules.into(), program];
    launch.args.splice(0..0, before);
    launch.program = "/usr/bin/sandbox-exec".into();
}
