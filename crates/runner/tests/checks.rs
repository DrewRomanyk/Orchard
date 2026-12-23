//! One check as the Host runs it: in folders of its own, on a leash, in the sandbox, through
//! run-checks. Real processes that try to get away.
#![cfg(target_os = "macos")]

mod common;

use std::{
    env, fs,
    os::unix::{fs::symlink, process::CommandExt},
    path::{Path, PathBuf},
    process::{Child, Command, Output, Stdio},
    thread::sleep,
    time::{Duration, Instant},
};

use common::Desk;
use orchard_runner::{Attempt, CheckRoom, GuardCommand, Launch, Toolbox, Unsandboxed};

const SECOND: Duration = Duration::from_secs(1);

fn leash() -> GuardCommand {
    GuardCommand {
        program: env!("CARGO_BIN_EXE_orchard-leash").into(),
        args: Vec::new(),
    }
}

struct Bench {
    desk: Desk,
    root: PathBuf,
}

impl Bench {
    fn new() -> Self {
        let desk = Desk::new();
        let root = desk.root().join("checks/phase");
        Self { desk, root }
    }

    fn room(&self, attempt: &Attempt) -> CheckRoom {
        let extension = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../extensions/run-checks");
        let home = env::home_dir().unwrap();
        let toolbox = Toolbox::new(&env::var("PATH").unwrap(), &home);
        let mut readable = toolbox.readable;
        readable.push(extension.canonicalize().unwrap());
        CheckRoom {
            copy: attempt.copy(),
            scratch: attempt.scratch(),
            output: attempt.output(),
            private: self.desk.root().join("private"),
            readable,
            loopback: false,
            path: toolbox.path,
            env: toolbox.env,
        }
    }

    /// The whole command for one shell script as a check, ready to start.
    fn check(&self, attempt: &Attempt, script: &str) -> Command {
        let desk = &self.desk;
        desk.project.copy(&desk.base, &attempt.copy()).unwrap();
        let room = self.room(attempt);
        let main = room.readable.last().unwrap().join("main.mjs");
        let request = serde_json::json!({
            "revision": desk.base.as_str(),
            "items": [{ "name": "check", "input": { "command": ["sh", "-c", script] } }],
        });
        let file = attempt.scratch().join("request");
        fs::write(&file, request.to_string()).unwrap();
        let args = [main.to_str().unwrap().to_owned()];
        let launch = room.leashed(
            attempt,
            &leash(),
            Path::new("node"),
            &args,
            Unsandboxed::Refuse,
        );
        let mut command = start(&launch.unwrap());
        command.stdin(fs::File::open(&file).unwrap());
        command
    }
}

fn start(launch: &Launch) -> Command {
    let mut command = Command::new(&launch.program);
    command
        .args(&launch.args)
        .env_clear()
        .envs(launch.env.iter().map(|(k, v)| (k, v)))
        .current_dir(&launch.folder)
        .process_group(0)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    command
}

/// Gets away as in the security review: a session of its own, with all its output closed.
fn escape(seconds: u32, then: &str) -> (String, String) {
    let nap = format!("{seconds}.{}", std::process::id());
    let node = format!(
        "require('node:child_process').spawn('/bin/sleep',['{nap}'],\
         {{detached:true,stdio:'ignore'}}).unref()"
    );
    (
        format!("node -e \"{node}\"; {then}"),
        format!("/bin/sleep {nap}"),
    )
}

fn alive(command: &str) -> bool {
    let output = Command::new("/bin/ps")
        .args(["-A", "-o", "stat=,command="])
        .output();
    String::from_utf8_lossy(&output.unwrap().stdout)
        .lines()
        .filter_map(|l| l.trim().split_once(char::is_whitespace))
        .any(|(stat, running)| !stat.starts_with('Z') && running.trim() == command)
}

fn wait_for(what: &str, done: impl Fn() -> bool) {
    let end = Instant::now() + 15 * SECOND;
    while !done() {
        assert!(Instant::now() < end, "Waited too long: {what}");
        sleep(Duration::from_millis(30));
    }
}

fn said(output: &Output) -> String {
    let out = String::from_utf8_lossy(&output.stdout);
    out.into_owned() + &String::from_utf8_lossy(&output.stderr)
}

/// Starts a check with one process that got away and waits until the outer half has seen it. Its
/// parent stays for a second, because the outer half only looks five times a second.
fn with_one_away(bench: &Bench, attempt: &Attempt, seconds: u32) -> (Child, String) {
    let (script, away) = escape(seconds, "sleep 60");
    let script = script.replace(".unref()", ".unref();setTimeout(()=>{},1000)");
    let child = bench.check(attempt, &script).spawn().unwrap();
    wait_for("it gets away", || alive(&away));
    let id = Command::new("/usr/bin/pgrep")
        .args(["-f", &format!("^{away}$")])
        .output();
    let id = String::from_utf8(id.unwrap().stdout)
        .unwrap()
        .trim()
        .to_owned();
    let record = attempt.copy().with_file_name("processes");
    wait_for("the leash writes it down", || {
        fs::read_to_string(&record).is_ok_and(|text| text.contains(&format!("\"id\":{id},")))
    });
    (child, away)
}

#[test]
fn a_detached_process_ends_with_its_check() {
    let bench = Bench::new();
    let attempt = Attempt::make(&bench.root).unwrap();
    let (script, away) = escape(8101, "sleep 1; echo fine");
    let output = bench.check(&attempt, &script).output().unwrap();
    assert!(output.status.success(), "{}", said(&output));
    assert!(
        said(&output).contains(r#""value":"pass""#),
        "{}",
        said(&output)
    );
    assert!(!alive(&away), "It outlived its check");
    attempt.remove().unwrap();
    assert_eq!(fs::read_dir(&bench.root).unwrap().count(), 0);
}

/// A process that nobody can see from outside: twice removed, in a session of its own, without
/// output, environment or our folder.
fn hide(seconds: u32) -> (String, String) {
    let nap = format!("{seconds}.{}", std::process::id());
    let node = format!(
        "require('node:child_process').spawn('/bin/sh',['-c','/usr/bin/env -i /bin/sleep {nap} &'],\
         {{detached:true,stdio:'ignore',cwd:'/',env:{{}}}}).unref()"
    );
    (format!("node -e \"{node}\""), format!("/bin/sleep {nap}"))
}

#[test]
fn stopping_a_check_early_ends_what_got_away_too() {
    let bench = Bench::new();
    let attempt = Attempt::make(&bench.root).unwrap();
    let (hide, away) = hide(8102);
    let mut check = bench.check(&attempt, &format!("{hide}; sleep 60"));
    let mut child = check.spawn().unwrap();
    wait_for("it hides", || alive(&away));
    let group = format!("-{}", child.id());
    Command::new("/bin/kill")
        .args(["-TERM", "--", &group])
        .status()
        .unwrap();
    // Not 76: somebody inside did look, and found nothing more.
    assert_eq!(child.wait().unwrap().code(), Some(143));
    assert!(!alive(&away));
    assert!(attempt.stop(SECOND).unwrap().confirmed);
}

#[test]
fn a_command_that_ignores_being_asked_is_ended_from_inside() {
    let bench = Bench::new();
    let attempt = Attempt::make(&bench.root).unwrap();
    bench
        .desk
        .project
        .copy(&bench.desk.base, &attempt.copy())
        .unwrap();
    let script = "trap '' TERM; echo ready > \"$TMPDIR/ready\"; while :; do sleep 1; done";
    let args = ["-c".to_owned(), script.to_owned()];
    let room = bench.room(&attempt);
    let shell = Path::new("/bin/sh");
    let launch = room
        .leashed(&attempt, &leash(), shell, &args, Unsandboxed::Refuse)
        .unwrap();
    let mut child = start(&launch).spawn().unwrap();
    wait_for("it starts", || attempt.scratch().join("ready").exists());
    let group = format!("-{}", child.id());
    Command::new("/bin/kill")
        .args(["-TERM", "--", &group])
        .status()
        .unwrap();
    assert_eq!(child.wait().unwrap().code(), Some(143));
}

#[test]
fn a_restarted_host_finds_and_ends_what_a_check_left() {
    let bench = Bench::new();
    let attempt = Attempt::make(&bench.root).unwrap();
    // The leash is ended by force, both halves at once, so nobody has cleaned up.
    let (mut child, away) = with_one_away(&bench, &attempt, 8103);
    let group = format!("-{}", child.id());
    Command::new("/bin/kill")
        .args(["-KILL", "--", &group])
        .status()
        .unwrap();
    child.wait().unwrap();
    assert!(alive(&away));
    drop(attempt);
    let left = Attempt::left(&bench.root).unwrap();
    assert_eq!(left.len(), 1);
    for attempt in left {
        // What was seen is ended. That nothing else is left, nobody can say.
        let stopped = attempt.stop(SECOND).unwrap();
        assert!(stopped.left.is_empty() && !stopped.confirmed);
        assert!(!alive(&away));
        // Unless the computer started again since.
        let record = attempt.copy().with_file_name("processes");
        let text = fs::read_to_string(&record).unwrap();
        let (before, after) = text.split_once("\"boot\":\"").unwrap();
        fs::write(&record, format!("{before}\"boot\":\"earlier {after}")).unwrap();
        assert!(attempt.stop(SECOND).unwrap().confirmed);
        attempt.remove().unwrap();
    }
    assert!(!alive(&away));
    assert!(Attempt::left(&bench.root).unwrap().is_empty());
    assert!(
        Attempt::left(&bench.root.join("missing"))
            .unwrap()
            .is_empty()
    );
}

#[test]
fn a_check_ends_when_the_host_dies() {
    let bench = Bench::new();
    let attempt = Attempt::make(&bench.root).unwrap();
    let (script, away) = escape(8104, "sleep 60");
    let check = bench.check(&attempt, &script);
    // Job control gives the leash a group of its own, and the shell plays the Host.
    let words: Vec<String> = [check.get_program()]
        .into_iter()
        .chain(check.get_args())
        .map(|w| format!("'{}'", w.to_str().unwrap().replace('\'', r"'\''")))
        .collect();
    let request = attempt.scratch().join("request");
    let script = format!(
        "set -m; {} < '{}' & wait",
        words.join(" "),
        request.display()
    );
    let mut host = Command::new("/bin/bash")
        .args(["-c", &script])
        .env_clear()
        .envs(check.get_envs().filter_map(|(k, v)| Some((k, v?))))
        .current_dir(attempt.copy())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .unwrap();
    wait_for("it gets away", || alive(&away));
    sleep(SECOND);
    host.kill().unwrap();
    host.wait().unwrap();
    wait_for("the check ends", || !alive(&away));
    assert!(attempt.stop(5 * SECOND).unwrap().confirmed);
}

#[test]
fn no_check_finds_the_folders_of_another() {
    let bench = Bench::new();
    let first = Attempt::make(&bench.root).unwrap();
    // What the first check does to its folders, and to the caches of a later one.
    let spoil = "chmod 700 . && echo x > \"$TMPDIR/x\" && mkdir -p \"$CARGO_TARGET_DIR\" \
        && echo poison > \"$CARGO_TARGET_DIR/built\" && rm -rf \"$XDG_CACHE_HOME\" \
        && echo squat > \"$XDG_CACHE_HOME\" && echo squat > \"$CARGO_TARGET_DIR/../cache.new\"";
    let output = bench.check(&first, spoil).output().unwrap();
    assert!(
        said(&output).contains(r#""value":"pass""#),
        "{}",
        said(&output)
    );
    let second = Attempt::make(&bench.root).unwrap();
    assert_ne!(first, second);
    assert_eq!(fs::read_dir(second.output()).unwrap().count(), 0);
    assert_eq!(fs::read_dir(second.scratch()).unwrap().count(), 0);
    assert!(fs::symlink_metadata(second.copy()).is_err());

    // Prepared downloads arrive whole, whatever is in their place.
    let prepared = bench.desk.root().join("prepared");
    fs::create_dir_all(prepared.join("uv")).unwrap();
    fs::write(prepared.join("uv/wheel"), "original").unwrap();
    let place = first.output().join("cache");
    let outside = bench.desk.root().join("outside");
    fs::create_dir(&outside).unwrap();
    for spoil in 0..4 {
        orchard_runner::remove(&place).unwrap();
        match spoil {
            0 => fs::write(&place, "a file").unwrap(),
            1 => symlink(&outside, &place).unwrap(),
            2 => {
                fs::create_dir_all(place.join("uv")).unwrap();
                fs::write(place.join("uv/wheel"), "poison").unwrap();
            }
            _ => {}
        }
        bench.room(&first).use_prepared(&prepared).unwrap();
        assert_eq!(
            fs::read_to_string(place.join("uv/wheel")).unwrap(),
            "original"
        );
    }
    assert_eq!(fs::read_dir(&outside).unwrap().count(), 0);
    let caches = fs::read_dir(first.output()).unwrap();
    let caches = caches.filter(|e| e.as_ref().unwrap().file_name() != "cargo");
    assert_eq!(caches.count(), 2, "Something of the copying is left");
}

#[test]
fn a_check_and_everything_below_it_has_limits() {
    let bench = Bench::new();
    let attempt = Attempt::make(&bench.root).unwrap();
    let script =
        "echo files $(ulimit -f) processes $(ulimit -u); ulimit -u unlimited && echo raised";
    let output = bench.check(&attempt, script).output().unwrap();
    let said = said(&output);
    // The bash of macOS counts in blocks of 1,024 bytes.
    // 8 GB, in blocks that are larger in the shell of macOS.
    let files = if cfg!(target_os = "macos") {
        8 << 20
    } else {
        16 << 20
    };
    let files = format!("files {files} processes ");
    assert!(said.contains(&files), "{said}");
    let processes = said.split("processes ").nth(1).unwrap();
    let processes: String = processes.chars().take_while(char::is_ascii_digit).collect();
    let processes: usize = processes.parse().unwrap();
    let all = Command::new("/bin/ps")
        .args(["-A", "-o", "pid="])
        .output()
        .unwrap();
    let all = all.stdout.split(|b| *b == b'\n').count();
    assert!(processes <= all + 1500, "{processes} with {all} running");
    assert!(!said.contains("raised"));
}

/// A check may signal the inner half, because it is in the same sandbox. Its result then counts
/// for nothing. This ends exactly that one process from here: a test that tried every process ID
/// would end every program on this computer if the sandbox ever failed.
#[test]
fn a_check_that_ends_its_inner_leash_has_no_result() {
    let bench = Bench::new();
    let attempt = Attempt::make(&bench.root).unwrap();
    let (child, away) = with_one_away(&bench, &attempt, 8105);
    let listed = Command::new("/bin/ps")
        .args(["-A", "-ww", "-o", "pid=,ppid=,command="])
        .output();
    let listed = String::from_utf8(listed.unwrap().stdout).unwrap();
    let parent = child.id().to_string();
    let inner = listed.lines().find_map(|line| {
        let mut words = line.split_whitespace();
        let (id, above) = (words.next()?, words.next()?);
        (above == parent && line.contains(" inside ")).then(|| id.to_owned())
    });
    let inner = inner.unwrap_or_else(|| panic!("{listed}"));
    Command::new("/bin/kill")
        .args(["-KILL", &inner])
        .status()
        .unwrap();
    let output = child.wait_with_output().unwrap();
    assert_eq!(output.status.code(), Some(76), "{}", said(&output));
    assert!(
        said(&output).contains("nobody could look"),
        "{}",
        said(&output)
    );
    // The outer half had seen this one.
    assert!(!alive(&away));
}

#[test]
fn a_process_that_hides_everything_about_itself_is_still_found() {
    let bench = Bench::new();
    let attempt = Attempt::make(&bench.root).unwrap();
    let (hide, away) = hide(8106);
    // The check ends at once, so no look from outside has a chance.
    let output = bench.check(&attempt, &hide).output().unwrap();
    assert!(
        said(&output).contains(r#""value":"pass""#),
        "{}",
        said(&output)
    );
    assert!(output.status.success(), "{}", said(&output));
    assert!(!alive(&away));
}

/// Each one starts the next and ends, so there is always one that nobody has seen yet.
#[test]
fn a_chain_of_processes_is_caught() {
    let bench = Bench::new();
    let attempt = Attempt::make(&bench.root).unwrap();
    let name = format!("chain-{}", std::process::id());
    let link = format!("exec 2>/dev/null; while :; do (sh link {name} &); exit; done");
    fs::create_dir_all(attempt.scratch()).unwrap();
    fs::write(attempt.scratch().join("link"), link).unwrap();
    let script = format!("cd \"$TMPDIR\" && sh link {name} >/dev/null; sleep 1");
    let output = bench.check(&attempt, &script).output().unwrap();
    let running = || alive(&format!("sh link {name}"));
    let clean = output.status.code() == Some(0);
    assert!(
        clean || output.status.code() == Some(76),
        "{}",
        said(&output)
    );
    // Either it was caught, or the leash says that it was not. It never claims a false end.
    let still = (0..20).any(|_| running());
    assert!(!(clean && still), "It said that nothing is left");
    fs::remove_file(attempt.scratch().join("link")).unwrap();
    wait_for("the chain breaks", || !running());
}

#[test]
fn checks_at_the_same_time_leave_each_other_alone() {
    let bench = Bench::new();
    let long = Attempt::make(&bench.root).unwrap();
    let short = Attempt::make(&bench.root).unwrap();
    let mut outsider = Command::new("/bin/sleep").arg("60").spawn().unwrap();
    let first = bench
        .check(&long, "sleep 4; echo survived")
        .spawn()
        .unwrap();
    sleep(SECOND);
    let output = bench.check(&short, "echo quick").output().unwrap();
    assert!(
        said(&output).contains(r#""value":"pass""#),
        "{}",
        said(&output)
    );
    let output = first.wait_with_output().unwrap();
    assert!(said(&output).contains("survived"), "{}", said(&output));
    assert!(output.status.success());
    assert!(
        outsider.try_wait().unwrap().is_none(),
        "A program of the owner was ended"
    );
    outsider.kill().unwrap();
    outsider.wait().unwrap();
}

/// Starts the inner half under these rules, inside `around` if there is one. Outside its own
/// sandbox it could reach every program of the owner, so it must refuse before it does anything.
/// Every rule here keeps signals inside this test's sandbox, in case it does not.
fn unconfined(rules: &str, around: Option<&str>) -> String {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().canonicalize().unwrap();
    let (marker, closed) = (root.join("started"), root.join("closed"));
    std::fs::create_dir(&closed).unwrap();
    let signals = "(version 1)(allow default)(deny signal)(allow signal (target same-sandbox))";
    let mut command = Command::new("/usr/bin/sandbox-exec");
    command
        .args(["-p", &format!("{signals}{rules}")])
        .arg("-D")
        .arg(format!("CLOSED={}", closed.display()));
    if let Some(script) = around {
        command.args(["/bin/sh", "-c", script]);
    }
    let output = command
        .arg(leash().program)
        .arg("inside")
        .arg(&closed)
        .arg("/usr/bin/touch")
        .arg(&marker)
        .output()
        .unwrap();
    assert!(!marker.exists(), "It started the program");
    said(&output)
}

#[test]
fn the_inner_half_does_nothing_unless_it_is_confined() {
    let closed = "(deny file-read* (subpath (param \"CLOSED\")))";
    // Its parent is in the same sandbox, so it can reach it.
    let said = unconfined(closed, Some("\"$0\" \"$@\"; echo code $?"));
    assert!(said.contains("not in a sandbox of its own"), "{said}");
    assert!(said.contains("code 127"), "{said}");
}

/// As when a check is stopped, or the Host ends, while the inner half still looks around.
#[test]
fn a_check_that_nobody_waits_for_any_more_never_starts() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().canonicalize().unwrap();
    let (marker, closed) = (root.join("started"), root.join("closed"));
    std::fs::create_dir(&closed).unwrap();
    let rules = "(version 1)(allow default)(deny signal)(allow signal (target same-sandbox))\
        (deny file-read* (subpath (param \"CLOSED\")))";
    // By then the shell that started it is gone, and what stopped it counts like a signal.
    let later = "{ sleep 0.5; exec /usr/bin/sandbox-exec -p \"$1\" -D \"CLOSED=$2\" \"$3\" inside \
        \"$2\" /usr/bin/touch \"$4\"; } > \"$5\" 2>&1 &";
    let log = root.join("log");
    let status = Command::new("/bin/sh")
        .args(["-c", later, "sh", rules])
        .args([&closed, &leash().program, &marker, &log])
        .status();
    assert!(status.unwrap().success());
    std::thread::sleep(Duration::from_secs(3));
    let left = std::fs::read_to_string(&log).unwrap();
    assert_eq!((left.as_str(), marker.exists()), ("", false));
}

/// A user with one process and a parent of somebody else can signal nobody, without any sandbox.
#[test]
fn that_nobody_can_be_signalled_proves_no_sandbox() {
    let said = unconfined("", None);
    assert!(said.contains("could read"), "{said}");
}

#[test]
fn a_leash_says_when_it_cannot_do_its_work() {
    let bench = Bench::new();
    let attempt = Attempt::make(&bench.root).unwrap();
    let copied = bench.desk.project.copy(&bench.desk.base, &attempt.copy());
    copied.unwrap();
    let missing = Path::new("/does/not/exist");
    let room = bench.room(&attempt);
    let launch = room
        .leashed(&attempt, &leash(), missing, &[], Unsandboxed::Refuse)
        .unwrap();
    let output = start(&launch).output().unwrap();
    assert_eq!(output.status.code(), Some(127), "{}", said(&output));
    // In someone else's group it would end programs it does not own.
    let output = Command::new(&launch.program)
        .args(&launch.args)
        .output()
        .unwrap();
    assert_eq!(output.status.code(), Some(127));
    assert!(
        said(&output).contains("group of its own"),
        "{}",
        said(&output)
    );
}
