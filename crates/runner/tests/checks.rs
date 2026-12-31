// Guards room, data: a check gets away from nothing and leaves nothing, also after a crash
// Runs with: room
// In Orchard: no, To start a sandbox, and `ps`
//! One check as the Host runs it: in folders of its own, on a leash, in the sandbox, through
//! run-checks. Real processes that try to get away.
#![cfg_attr(on_a_mac_too, doc = "Its sandbox and its leash are others")]

mod common;

use std::{
    env, fs,
    os::unix::{fs::symlink, process::CommandExt},
    path::{Path, PathBuf},
    process::{Child, Command, Output, Stdio},
    thread::sleep,
    time::{Duration, Instant},
};

use common::{Desk, few_processes, own_program::own};
use orchard_runner::{Attempt, CheckRoom, GuardCommand, Launch, Network, Sandbox, Toolbox};

const MAC: bool = cfg!(target_os = "macos");
const SECOND: Duration = Duration::from_secs(1);

fn leash() -> GuardCommand {
    GuardCommand {
        program: own(env!("CARGO_BIN_EXE_orchard-leash")),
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
            sandbox: Sandbox::try_out(&self.desk.root().join("private")).unwrap(),
            readable,
            files: toolbox.files,
            network: Network::Closed,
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
        let args = [main.to_str().unwrap()];
        let mut command = start(&leashed(&room, attempt, "node", &args));
        command.stdin(fs::File::open(&file).unwrap());
        command
    }
}

fn leashed(room: &CheckRoom, attempt: &Attempt, program: &str, args: &[&str]) -> Launch {
    let args: Vec<String> = args.iter().map(|arg| (*arg).into()).collect();
    let launch = room.leashed(attempt, &leash(), Path::new(program), &args);
    launch.unwrap()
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

/// Starts a check with one process that got away, whose parent has gone since. The outer half finds
/// it by that parent and has to remember it from then on. So the parent stays until that is written
/// down, however late the look comes.
fn with_one_away(bench: &Bench, attempt: &Attempt, seconds: u32) -> (Child, String) {
    let (script, away) = escape(seconds, "sleep 60");
    let script = script.replace(".unref()", ".unref();setTimeout(()=>{},60000)");
    let child = bench.check(attempt, &script).spawn().unwrap();
    wait_for("it gets away", || alive(&away));
    let number = |program: &str, args: &[&str]| {
        let output = Command::new(program).args(args).output().unwrap();
        let number = String::from_utf8(output.stdout).unwrap();
        number.trim().parse::<u32>().unwrap()
    };
    let id = number("/usr/bin/pgrep", &["-f", &format!("^{away}$")]);
    let parent = number("/bin/ps", &["-o", "ppid=", "-p", &id.to_string()]);
    let record = attempt.copy().with_file_name("processes");
    let noted = || {
        let text = fs::read_to_string(&record).unwrap_or_default();
        [parent, id].map(|id| text.contains(&format!("\"id\":{id},")))
    };
    wait_for("the leash writes both down", || noted() == [true, true]);
    let ended = Command::new("/bin/kill")
        .args(["-KILL", &parent.to_string()])
        .status();
    assert!(ended.unwrap().success());
    wait_for("the leash remembers it", || noted() == [false, true]);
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
    let launch = leashed(&bench.room(&attempt), &attempt, "/bin/sh", &["-c", script]);
    let mut child = start(&launch).spawn().unwrap();
    wait_for("it starts", || attempt.scratch().join("ready").exists());
    let group = format!("-{}", child.id());
    Command::new("/bin/kill")
        .args(["-TERM", "--", &group])
        .status()
        .unwrap();
    assert_eq!(child.wait().unwrap().code(), Some(143));
}

/// Whoever finds one removes it, so what only looks like one is no try.
#[test]
fn only_what_was_made_for_a_check_is_left_of_one() {
    let bench = Bench::new();
    let attempt = Attempt::make(&bench.root).unwrap();
    let is = attempt.copy().parent().unwrap().to_owned();
    let name = is.file_name().unwrap().to_str().unwrap();
    let (time, rest) = name.split_once('-').unwrap();
    for other in [
        "by-hand",
        "2024-05-01",
        &format!("{time}-notes"),
        &format!("{time}-1"),
        &format!("{time}-1-"),
        &format!("{time}-1-2-3"),
        &format!("0{time}-1-2"),
        &format!("{}-{rest}", time.replace(|c: char| c.is_ascii_digit(), "x")),
        &format!(".{name}.12-0.new"),
    ] {
        fs::create_dir(bench.root.join(other)).unwrap();
    }
    fs::write(bench.root.join(format!("{time}-1-2")), "A file").unwrap();
    symlink(&is, bench.root.join(format!("{time}-1-3"))).unwrap();
    assert_eq!(Attempt::left(&bench.root).unwrap(), [attempt]);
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
    // On Linux nothing outlives its leash, whoever ends it and however.
    match MAC {
        true => assert!(alive(&away)),
        false => wait_for("the kernel ends it", || !alive(&away)),
    }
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

/// As when a pnpm ends after the Host listed its store.
#[test]
fn a_check_runs_when_a_file_of_a_tool_is_gone() {
    let bench = Bench::new();
    let attempt = Attempt::make(&bench.root).unwrap();
    let copied = bench.desk.project.copy(&bench.desk.base, &attempt.copy());
    copied.unwrap();
    let gone = bench.desk.root().join("index.db-shm");
    fs::write(&gone, "").unwrap();
    let mut room = bench.room(&attempt);
    room.files.push(gone.clone());
    fs::remove_file(&gone).unwrap();
    let launch = leashed(&room, &attempt, "/bin/cat", &["a.txt"]);
    let output = start(&launch).output().unwrap();
    assert!(output.status.success(), "{}", said(&output));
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
    // `dash` has another letter for it.
    let script = "p=u; (ulimit -u) >/dev/null 2>&1 || p=p; \
        echo files $(ulimit -f) processes $(ulimit -$p); ulimit -$p unlimited && echo raised";
    let output = bench.check(&attempt, script).output().unwrap();
    let said = said(&output);
    // The shell of macOS counts in blocks of 1,024 bytes, and those of Linux in 512.
    let files = if MAC { 8_388_608 } else { 16_777_216 };
    let files = format!("files {files} processes ");
    assert!(said.contains(&files), "{said}");
    let processes = said.split("processes ").nth(1).unwrap();
    let processes: String = processes.chars().take_while(char::is_ascii_digit).collect();
    let processes: usize = processes.parse().unwrap();
    let all = Command::new("/bin/ps")
        .args([if MAC { "-A" } else { "-eL" }, "-o", "pid="])
        .output()
        .unwrap();
    let all = all.stdout.split(|b| *b == b'\n').count();
    let more = if MAC { 1000 } else { 4000 };
    assert!(
        processes <= all + more + 500,
        "{processes} with {all} running"
    );
    assert!(!said.contains("raised"));
}

/// Otherwise Linux can end Orchard for the memory that a check took.
#[cfg(target_os = "linux")]
#[test]
fn a_check_and_everything_below_it_end_before_orchard() {
    let bench = Bench::new();
    let attempt = Attempt::make(&bench.root).unwrap();
    // On one line, because the report has it as JSON.
    let script = "echo scores $(cat /proc/self/oom_score_adj) \
        $(sh -c 'cat /proc/self/oom_score_adj') end";
    let output = bench.check(&attempt, script).output().unwrap();
    let own = fs::read_to_string("/proc/self/oom_score_adj").unwrap();
    let sooner = (own.trim().parse::<i32>().unwrap() + 500).min(1000);
    let said = said(&output);
    let scores = format!("scores {sooner} {sooner} end");
    assert!(said.contains(&scores), "not {scores}: {said}");
}

/// A check may signal the inner half, because it is in the same sandbox. Its result then counts
/// for nothing. This ends exactly that one process from here: a test that tried every process ID
/// would end every program on this computer if the sandbox ever failed.
#[cfg(target_os = "macos")]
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
        .check(
            &long,
            r#"touch "$TMPDIR/ready" || exit 1
               left=80
               while [ -f "$TMPDIR/ready" ]; do
                   [ "$left" -gt 0 ] || exit 1
                   sleep 0.05
                   left=$((left - 1))
               done
               echo survived"#,
        )
        .spawn()
        .unwrap();
    let ready = long.scratch().join("ready");
    wait_for("the long check starts", || ready.exists());
    let output = bench.check(&short, "echo quick").output().unwrap();
    fs::remove_file(ready).unwrap();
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
#[cfg(target_os = "macos")]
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

#[cfg(target_os = "macos")]
#[test]
fn the_inner_half_does_nothing_unless_it_is_confined() {
    let closed = "(deny file-read* (subpath (param \"CLOSED\")))";
    // Its parent is in the same sandbox, so it can reach it.
    let said = unconfined(closed, Some("\"$0\" \"$@\"; echo code $?"));
    assert!(said.contains("not in a sandbox of its own"), "{said}");
    assert!(said.contains("code 127"), "{said}");
}

/// Its parent is out of reach, but another process is in the same sandbox and stays.
#[cfg(target_os = "macos")]
#[test]
fn the_inner_half_does_nothing_unless_it_is_alone() {
    let closed = "(deny file-read* (subpath (param \"CLOSED\")))";
    let beside = "/bin/sleep 60 > /dev/null 2>&1 & echo $!; exec \"$0\" \"$@\"";
    let said = unconfined(closed, Some(beside));
    let sleeper = said.lines().next().unwrap();
    let ended = Command::new("/bin/kill").arg(sleeper).status().unwrap();
    assert!(said.contains("something else is in this sandbox"), "{said}");
    assert!(ended.success(), "It was no longer there");
}

/// As when a check is stopped, or the Host ends, while the inner half still looks around.
#[cfg(target_os = "macos")]
#[test]
fn a_check_that_nobody_waits_for_any_more_never_starts() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().canonicalize().unwrap();
    let (marker, closed) = (root.join("started"), root.join("closed"));
    std::fs::create_dir(&closed).unwrap();
    let rules = "(version 1)(allow default)(deny signal)(allow signal (target same-sandbox))\
        (deny file-read* (subpath (param \"CLOSED\")))";
    // Only the orphan can tell us how the inner half ended. Its parent is gone.
    let later = r#"/usr/bin/sandbox-exec -p "$1" -D "CLOSED=$2" "$3" orphan "$6" inside "$2" /usr/bin/touch "$4" > "$5" 2>&1 &"#;
    let log = root.join("log");
    let done = root.join("done");
    let status = Command::new("/bin/sh")
        .args(["-c", later, "sh", rules])
        .args([&closed, &leash().program, &marker, &log, &done])
        .status();
    assert!(status.unwrap().success());
    wait_for("the orphan returns from the check", || done.exists());
    let left = std::fs::read_to_string(&log).unwrap();
    assert_eq!((left.as_str(), marker.exists()), ("", false));
}

/// A user with one process and a parent of somebody else can signal nobody, without any sandbox.
#[cfg(target_os = "macos")]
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
    let missing = "/does/not/exist";
    let room = bench.room(&attempt);
    let launch = leashed(&room, &attempt, missing, &[]);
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

/// Otherwise the owner would read that something may still be running.
#[test]
fn a_leash_that_refuses_before_it_starts_anything_leaves_no_doubt() {
    let bench = Bench::new();
    let attempt = Attempt::make(&bench.root).unwrap();
    let copied = bench.desk.project.copy(&bench.desk.base, &attempt.copy());
    copied.unwrap();
    let mut launch = leashed(&bench.room(&attempt), &attempt, "/bin/echo", &["started"]);
    // On Linux the leash starts nothing before it looks, so there it needs none at all.
    let few = if MAC {
        few_processes()
    } else {
        "{ ulimit -S -u 9 2>/dev/null || ulimit -S -p 9; }".into()
    };
    let script = format!("{few} && exec \"$@\"");
    let shell = ["-c".into(), script, "sh".into()];
    let program = launch.program.to_str().unwrap().to_owned();
    launch.args.splice(0..0, shell.into_iter().chain([program]));
    launch.program = "/bin/sh".into();
    let output = start(&launch).output().unwrap();
    assert_eq!(output.status.code(), Some(127), "{}", said(&output));
    assert!(said(&output).contains("too few processes are left"));
    assert!(attempt.stop(SECOND).unwrap().confirmed);
}

/// As when somebody starts Orchard from a program that keeps a file open. Without the extension,
/// because Node closes such files itself.
#[test]
fn files_that_orchard_was_started_with_stay_out() {
    let bench = Bench::new();
    let attempt = Attempt::make(&bench.root).unwrap();
    let desk = &bench.desk;
    let secret = desk.root().join("secret");
    fs::write(&secret, "in-an-open-file").unwrap();
    desk.project.copy(&desk.base, &attempt.copy()).unwrap();
    // The last word names what else is open. A look needs one more, for the folder itself.
    let look =
        "cat <&7; cat <&12; echo looked; [ ! -d /proc/self/fd ] || echo open $(ls /proc/self/fd)";
    let look = ["-c", look];
    let check = start(&leashed(
        &bench.room(&attempt),
        &attempt,
        "/bin/bash",
        &look,
    ));
    let mut host = Command::new("/bin/bash");
    host.args(["-c", "exec 7<\"$0\" 12<\"$0\"; exec \"$@\""])
        .arg(&secret)
        .arg(check.get_program())
        .args(check.get_args())
        .env_clear()
        .envs(check.get_envs().filter_map(|(k, v)| Some((k, v?))))
        .current_dir(attempt.copy())
        .process_group(0)
        .stdin(Stdio::null());
    let said = said(&host.output().unwrap());
    assert!(said.contains("looked"), "{said}");
    assert!(!said.contains("in-an-open-file"), "{said}");
    assert!(MAC || said.contains("open 0 1 2 3\n"), "{said}");
}

/// Whenever the stop comes, also before the check has begun.
#[test]
fn a_check_that_is_stopped_while_it_starts_leaves_nothing() {
    let bench = Bench::new();
    for wait in [
        Some(0),
        Some(5),
        Some(10),
        Some(20),
        Some(40),
        Some(80),
        None,
    ] {
        let attempt = Attempt::make(&bench.root).unwrap();
        let (hide, away) = hide(8200 + wait.unwrap_or(200));
        let started = attempt.scratch().join("started");
        let script = format!("echo > \"$TMPDIR/started\"; {hide}; sleep 60");
        let mut child = bench.check(&attempt, &script).spawn().unwrap();
        match wait {
            Some(wait) => sleep(Duration::from_millis(wait.into())),
            // The one that shows that these checks can start at all.
            None => wait_for("it starts", || started.exists()),
        }
        let group = format!("-{}", child.id());
        let told = Command::new("/bin/kill")
            .args(["-TERM", "--", &group])
            .status();
        assert!(told.unwrap().success());
        assert!(!child.wait().unwrap().success());
        assert!(!alive(&away), "after {wait:?} ms");
        attempt.remove().unwrap();
    }
}

#[cfg(target_os = "linux")]
mod linux {
    use super::*;

    /// The process number of the first process of the room, seen from outside.
    fn first_in_the_room(child: &Child) -> String {
        let below = |id: &str| {
            let list = Command::new("/usr/bin/pgrep").args(["-P", id]).output();
            let list = String::from_utf8(list.unwrap().stdout).unwrap();
            list.trim().to_owned()
        };
        below(&below(&child.id().to_string()))
    }

    fn kill(what: &str) {
        let status = Command::new("/bin/kill")
            .args(["-KILL", "--", what])
            .status();
        assert!(status.unwrap().success());
    }

    /// It is the first process there, which nobody inside can end.
    #[test]
    fn a_check_cannot_end_its_leash() {
        let bench = Bench::new();
        let attempt = Attempt::make(&bench.root).unwrap();
        let script = "kill -9 1; kill -TERM 1; sleep 1; echo still here";
        let output = bench.check(&attempt, script).output().unwrap();
        assert!(!output.status.success(), "It asked to be stopped");
        let attempt = Attempt::make(&bench.root).unwrap();
        let output = bench
            .check(&attempt, "kill -9 1; echo still here")
            .output()
            .unwrap();
        assert!(output.status.success(), "{}", said(&output));
        assert!(said(&output).contains("still here"), "{}", said(&output));
    }

    #[test]
    fn whichever_part_of_the_leash_is_ended_by_force_the_check_goes_with_it() {
        let bench = Bench::new();
        for part in ["inner", "around"] {
            let attempt = Attempt::make(&bench.root).unwrap();
            let (hide, away) = hide(if part == "inner" { 8301 } else { 8302 });
            let script = format!("{hide}; sleep 60");
            let mut child = bench.check(&attempt, &script).spawn().unwrap();
            wait_for("it hides", || alive(&away));
            match part {
                "inner" => kill(&first_in_the_room(&child)),
                _ => kill(&child.id().to_string()),
            }
            assert!(!child.wait().unwrap().success(), "{part}");
            wait_for("the kernel ends it", || !alive(&away));
        }
    }

    /// Also in the moment before the kernel is told to end the check with it.
    #[test]
    fn whenever_the_leash_is_ended_by_force_the_check_goes_with_it() {
        use rustix::event::{PollFd, PollFlags, Timespec, poll};

        let bench = Bench::new();
        let mut errors = Vec::new();
        let mut all = Vec::new();
        for wait in 0..16 {
            let attempt = Attempt::make(&bench.root).unwrap();
            let (hide, away) = hide(8400 + wait);
            let script = format!("{hide}; sleep 60");
            let mut child = bench.check(&attempt, &script).spawn().unwrap();
            sleep(Duration::from_millis(u64::from(wait) * 5));
            kill(&child.id().to_string());
            child.wait().unwrap();
            errors.push(child.stderr.take().unwrap());
            all.push(away);
        }
        // The inner leash inherits standard error. Until it closes, it could still start the check.
        let end = Instant::now() + 3 * SECOND;
        for (error, away) in errors.iter().zip(&all) {
            let mut pipe = [PollFd::new(error, PollFlags::empty())];
            loop {
                let left =
                    Timespec::try_from(end.saturating_duration_since(Instant::now())).unwrap();
                match poll(&mut pipe, Some(&left)) {
                    Err(rustix::io::Errno::INTR) => continue,
                    Ok(1) if pipe[0].revents().contains(PollFlags::HUP) => break,
                    other => panic!("The check could still start {away}: {other:?}"),
                }
            }
        }
        let left: Vec<_> = all.iter().filter(|away| alive(away)).collect();
        assert!(left.is_empty(), "{left:?}");
    }

    /// Nobody can tell the inner half later that its leash ended before it began: the first
    /// process of a room never sees a parent. So it looks whether a pipe still has its other end.
    #[test]
    fn a_check_whose_leash_has_already_ended_never_starts() {
        let bench = Bench::new();
        // A program that does not exist would give 127 as soon as anyone tried to start it.
        for (holds, program, code) in [
            ("sleep 2", "/usr/bin/touch", 0),
            (":", "/usr/bin/touch", 143),
            (":", "/does/not/exist", 143),
        ] {
            let attempt = Attempt::make(&bench.root).unwrap();
            let copied = bench.desk.project.copy(&bench.desk.base, &attempt.copy());
            copied.unwrap();
            let marker = attempt.scratch().join("started");
            let args = [marker.to_str().unwrap()];
            let launch = leashed(&bench.room(&attempt), &attempt, program, &args);
            // Without the half around it: `around`, the record and the number of the Host.
            let inner = &launch.args[3..];
            let script = format!("{holds} | {{ sleep 0.5; ORCHARD_LEASH_END=0 \"$@\"; }}");
            let output = Command::new("/bin/sh")
                .args(["-c", &script, "sh"])
                .args(inner)
                .env_clear()
                .envs(launch.env.iter().map(|(k, v)| (k, v)))
                .current_dir(attempt.copy())
                .output()
                .unwrap();
            assert_eq!(output.status.code(), Some(code), "{}", said(&output));
            assert_eq!(marker.exists(), code == 0, "{holds}: {}", said(&output));
        }
    }

    /// Outside of a room it would start the check with all rights of the owner.
    #[test]
    fn the_inner_half_does_nothing_unless_it_is_confined() {
        let dir = tempfile::tempdir().unwrap();
        let (marker, closed) = (dir.path().join("started"), dir.path().join("closed"));
        fs::create_dir(&closed).unwrap();
        let inside = |around: &[&str], closed: &Path| {
            let mut words: Vec<&str> = around.to_vec();
            let leash = leash().program;
            words.extend([leash.to_str().unwrap(), "inside"]);
            let output = Command::new(words[0])
                .args(&words[1..])
                .arg(closed)
                .args(["[]", "/usr/bin/touch"])
                .arg(&marker)
                .output()
                .unwrap();
            assert!(!marker.exists(), "It started the program");
            said(&output)
        };
        let missing = dir.path().join("missing");
        assert!(inside(&["env"], &missing).contains("not in a sandbox of its own"));
        // The first process of something else, such as a container.
        let first = ["unshare", "--user", "--pid", "--fork"];
        let said = inside(&first, &closed);
        // Ubuntu lets nobody do this without a profile, and then it proves nothing.
        assert!(
            said.contains("could read Orchard's private folder") || said.contains("unshare: "),
            "{said}"
        );
    }

    /// Between the look at the folders and the moment when they become part of the room.
    #[test]
    fn a_folder_that_is_exchanged_meanwhile_is_noticed() {
        let bench = Bench::new();
        let owners = bench.desk.root().join("owners");
        fs::create_dir(&owners).unwrap();
        let attempt = Attempt::make(&bench.root).unwrap();
        let mut check = bench.check(&attempt, "echo x > \"$CARGO_TARGET_DIR/../planted\"");
        fs::remove_dir(attempt.output()).unwrap();
        symlink(&owners, attempt.output()).unwrap();
        let output = check.output().unwrap();
        assert_eq!(output.status.code(), Some(127), "{}", said(&output));
        assert!(said(&output).contains("was exchanged"), "{}", said(&output));
        assert_eq!(fs::read_dir(&owners).unwrap().count(), 0);
    }

    /// The same for a folder that a check may only read.
    #[test]
    fn a_readable_folder_that_becomes_a_link_shows_nothing_else() {
        let bench = Bench::new();
        let private = bench.desk.root().join("private");
        fs::write(private.join("orchard.db"), "a-secret").unwrap();
        let tools = bench.desk.root().join("tools");
        for exchanged in [false, true] {
            fs::create_dir(&tools).unwrap();
            fs::write(tools.join("orchard.db"), "a-tool").unwrap();
            let attempt = Attempt::make(&bench.root).unwrap();
            let copied = bench.desk.project.copy(&bench.desk.base, &attempt.copy());
            copied.unwrap();
            let mut room = bench.room(&attempt);
            room.readable.push(tools.clone());
            let file = tools.join("orchard.db");
            let launch = leashed(&room, &attempt, "/bin/cat", &[file.to_str().unwrap()]);
            if exchanged {
                fs::remove_dir_all(&tools).unwrap();
                symlink(&private, &tools).unwrap();
            }
            let output = start(&launch).output().unwrap();
            let said = said(&output);
            assert!(!said.contains("a-secret"), "{said}");
            assert_eq!(said.contains("a-tool"), !exchanged, "{said}");
            assert_eq!(said.contains("was exchanged"), exchanged, "{said}");
            if !exchanged {
                fs::remove_dir_all(&tools).unwrap();
            }
        }
    }

    /// The system would hand the memory of a program that crashes to one outside. Exactly 1 stops
    /// that, and 0 does not.
    #[test]
    fn a_crash_leaves_no_copy_of_its_memory() {
        let bench = Bench::new();
        let attempt = Attempt::make(&bench.root).unwrap();
        let code = "import ctypes, os, resource as r
def tried(name, attempt):
    try: print(name, attempt())
    except (OSError, ValueError): print(name, 'refused')
tried('limit', lambda: r.getrlimit(r.RLIMIT_CORE))
tried('lower', lambda: r.setrlimit(r.RLIMIT_CORE, (0, 0)))
tried('by number', lambda: r.prlimit(0, r.RLIMIT_CORE, (0, 1)))
number = 160 if os.uname().machine == 'x86_64' else 164
tried('old call', lambda: ctypes.CDLL(None).syscall(number, 4, bytes(16)))
tried('others', lambda: r.setrlimit(r.RLIMIT_NOFILE, (64, 64)))";
        let script = format!("python3 -I -c \"{code}\"");
        let said = said(&bench.check(&attempt, &script).output().unwrap());
        for line in [
            "limit (1, 1)",
            "lower refused",
            "by number refused",
            "old call -1",
            "others None",
        ] {
            assert!(said.contains(line), "{line}: {said}");
        }
    }
}
