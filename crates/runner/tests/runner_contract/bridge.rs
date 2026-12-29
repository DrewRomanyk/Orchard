//! The contract with a program of its own: the fake runner, and small ones that go wrong.

use std::{
    fs,
    os::unix::fs::{DirBuilderExt, PermissionsExt, symlink},
    path::{Path, PathBuf},
    process::Command,
    thread,
    time::{Duration, Instant},
};

use orchard_runner::contract::{
    Answer, Ask, Bridge, End, Id, LONGEST_LINE, Left, Limit, Look, Looked, NoAnswer, Prepare,
    Prepared, Request, Run, Runner, Settled, Started, State, Strict,
};
use serde_json::{Value, json};
use tempfile::TempDir;

use crate::{folder, request, said, soon};

/// Far less than any program here sleeps, and far more than a call needs.
const SOON: Duration = Duration::from_secs(20);
/// The fake runner, which pauses between two looks until the file `goes-on` is beside its product.
const PAUSES: &str = r#"
import os, runner, time
from pathlib import Path

class Pauses(runner.Runner):
    def pause(self):
        while not (product / "goes-on").exists():
            time.sleep(0.02)

product = Path(os.environ["FAKE_PRODUCT"])
runner.serve(Pauses(runner.Product(product, mortal=True)))
"#;

fn private(folder: &Path) -> PathBuf {
    let made = fs::DirBuilder::new().mode(0o700).create(folder);
    made.unwrap();
    folder.canonicalize().unwrap()
}

fn path() -> String {
    std::env::var("PATH").unwrap()
}

/// The fake runner, started as `fake/runner.json` says, with a product and folders of its own.
struct Fake {
    place: TempDir,
    runner: Strict<Bridge>,
}

impl Fake {
    fn new() -> Self {
        let place = tempfile::tempdir().unwrap();
        for name in ["private/notes", "product", "work", "scratch"] {
            fs::create_dir_all(place.path().join(name)).unwrap();
        }
        fs::write(place.path().join("private/token"), "secret").unwrap();
        let data = private(&place.path().join("data"));
        fs::write(data.join("sign-in"), "secret").unwrap();
        let runner = Self::connect(place.path());
        Self { place, runner }
    }

    fn connect(place: &Path) -> Strict<Bridge> {
        Strict::new(Self::bridge(place))
    }

    fn bridge(place: &Path) -> Bridge {
        let fake = folder().join("fake").canonicalize().unwrap();
        let script = fake.join("runner.py");
        let product = place.join("product").to_str().unwrap().to_owned();
        Bridge {
            command: vec!["python3".into(), "-B".into(), script.into()],
            folder: fake,
            env: vec![("PATH".into(), path()), ("FAKE_PRODUCT".into(), product)],
            data: place.join("data").canonicalize().unwrap(),
            mark: None,
        }
    }

    /// The same runner, as [`PAUSES`] says.
    fn pausing(&self) -> Strict<Bridge> {
        let mut bridge = Self::bridge(self.place.path());
        bridge.command = vec!["python3".into(), "-B".into(), "-c".into(), PAUSES.into()];
        Strict::new(bridge)
    }

    fn ready(&self, agent: &str) -> Prepare {
        let account = self.runner.describe(&soon()).unwrap().accounts[0].clone();
        let root = self.place.path().canonicalize().unwrap();
        let at = |name: &str| root.join(name).to_str().unwrap().to_owned();
        let place = json!({"is": "local", "folder": at("work"), "scratch": at("scratch"),
            "readable": [], "private": at("private"), "tools": {"program": "/usr/bin/true",
            "args": ["mcp", at("private/token")], "names": ["get_brief"]}});
        let (line, _) = said(
            &json!("prepare"),
            &json!({"request": {"files": at("private/notes"), "account": account.id,
                "pays": account.pays, "reach": account.reach, "setup": "clean",
                "effort": null, "place": place, "message": agent}}),
        );
        let Request::Prepare(ask) = request(&line) else {
            panic!("It is another call");
        };
        *ask
    }

    fn product(&self) -> Value {
        let file = self.place.path().join("product/product.json");
        serde_json::from_slice(&fs::read(file).unwrap()).unwrap()
    }
}

fn run_of(ask: &Prepare) -> Run {
    Run {
        run: ask.run.clone(),
        files: ask.files.clone(),
    }
}

fn look(run: &Run, after: Option<Id>, wait: u16) -> Look {
    Look {
        run: run.run.clone(),
        files: run.files.clone(),
        after,
        wait: wait.try_into().unwrap(),
    }
}

#[test]
fn a_whole_run_goes_through_a_program() {
    let fake = Fake::new();
    let ask = fake.ready("finishes");
    let run = run_of(&ask);
    let runner = &fake.runner;
    assert_eq!(runner.prepare(&ask, &soon()), Ok(Prepared::Prepared));
    assert_eq!(runner.go(&run, &soon()), Ok(Started::Started));
    // Another Host knows nothing of what was said before, and the run goes on.
    let runner = Fake::connect(fake.place.path());
    let Ok(Looked::Seen(seen)) = runner.look(&look(&run, None, 1000), &soon()) else {
        panic!("Nothing was seen");
    };
    let ended = matches!(&seen.state, State::Over { end, .. } if *end == End::Completed);
    assert!(ended && seen.last, "{seen:?}");
    let last = runner.look(&look(&run, Some(seen.next), 0), &soon());
    assert!(matches!(last, Ok(Looked::Seen(seen)) if seen.lines.is_empty()));
    assert_eq!(runner.stop(&run, &soon()), Ok(Left::Nothing));
    let again = runner.prepare(&ask, &soon());
    assert!(matches!(again, Ok(Prepared::Refused { .. })), "{again:?}");
    assert_eq!(fake.product()["starts"], 1);
    runner.forget(&run.run);
}

#[test]
fn a_stop_does_not_wait_behind_a_look() {
    let fake = Fake::new();
    let ask = fake.ready("works");
    let run = run_of(&ask);
    let runner = &fake.runner;
    runner.prepare(&ask, &soon()).unwrap();
    runner.go(&run, &soon()).unwrap();
    let Ok(Looked::Seen(seen)) = runner.look(&look(&run, None, 0), &soon()) else {
        panic!("Nothing was seen");
    };
    // One look that waits as long as the stop is asked. If it held the run meanwhile, the stop would
    // meet it for sure, and else nobody holds it, however busy this computer is.
    let (product, pausing) = (fake.place.path().join("product"), fake.pausing());
    assert!(!product.join("waits").exists(), "A look waited already");
    let (left, last) = thread::scope(|scope| {
        let waits = scope.spawn(|| {
            let ask = look(&run, Some(seen.next.clone()), 1000);
            loop {
                let told = pausing.look(&ask, &soon());
                // One whose second was over before it could wait says nothing here.
                if product.join("waits").exists() || told.is_err() {
                    return told;
                }
            }
        });
        while !product.join("waits").exists() && !waits.is_finished() {
            thread::sleep(Duration::from_millis(20));
        }
        let left = runner.stop(&run, &soon());
        let is_waiting = !waits.is_finished();
        fs::write(product.join("goes-on"), "").unwrap();
        assert!(is_waiting, "The look was over before the stop");
        (left, waits.join().unwrap())
    });
    assert_eq!(left, Ok(Left::Nothing));
    // And it hears that the run is over.
    assert!(
        matches!(&last, Ok(Looked::Seen(seen)) if matches!(seen.state, State::Over { .. })),
        "{last:?}"
    );
}

/// A runner that is a few lines of shell, in a folder of its own.
struct Shell(TempDir);

impl Shell {
    fn new() -> Self {
        let shell = Self(tempfile::tempdir().unwrap());
        private(&shell.file("data"));
        shell
    }

    fn file(&self, name: &str) -> PathBuf {
        self.0.path().join(name)
    }

    fn bridge(&self, script: &str) -> Bridge {
        Bridge {
            command: vec!["/bin/sh".into(), "-c".into(), script.into()],
            folder: self.0.path().into(),
            env: vec![("PATH".into(), path()), ("OWN".into(), "word".into())],
            data: self.file("data").canonicalize().unwrap(),
            mark: None,
        }
    }

    fn stop(&self, script: &str) -> Result<Answer, NoAnswer> {
        self.stop_within(script, &soon())
    }

    fn stop_within(&self, script: &str, limit: &Limit) -> Result<Answer, NoAnswer> {
        let (stop, _) = said(&json!("stop"), &Value::Null);
        let start = Instant::now();
        let told = self.bridge(script).ask(&request(&stop), limit);
        assert!(start.elapsed() < SOON, "It waited for {script}");
        told
    }

    /// The process whose ID the script wrote down is gone, or will be in a moment.
    fn is_gone(&self) {
        let id = fs::read_to_string(self.file("id")).unwrap();
        let end = Instant::now() + SOON;
        let lives = || {
            let kill = Command::new("/bin/kill").args(["-0", id.trim()]).output();
            kill.unwrap().status.success()
        };
        while lives() {
            assert!(Instant::now() < end, "{id} still runs");
            thread::sleep(Duration::from_millis(20));
        }
    }
}

const NOTHING: &str = r#"echo '{"call":"stop","left":"nothing"}'"#;

#[test]
fn the_rules_hold_nobody_up_while_a_call_is_under_way() {
    let shell = Shell::new();
    let runner = Strict::new(shell.bridge(&format!(
        r#"read line; case $line in *'"call":"stop"'*) {NOTHING};; *) echo > looks; sleep 300;; esac"#
    )));
    let (stop, _) = said(&json!("stop"), &Value::Null);
    let Request::Stop(run) = request(&stop) else {
        panic!("It is another call");
    };
    let limit = soon();
    thread::scope(|scope| {
        let waits = scope.spawn(|| runner.look(&look(&run, None, 1000), &limit));
        while !shell.file("looks").exists() {
            assert!(!waits.is_finished(), "It never looked");
            thread::sleep(Duration::from_millis(5));
        }
        assert_eq!(runner.stop(&run, &soon()), Ok(Left::Nothing));
        assert!(!waits.is_finished(), "The stop waited for the look");
        limit.give_up();
        assert_eq!(waits.join().unwrap(), Err(NoAnswer::TimeUp));
    });
}

#[test]
fn a_call_that_is_over_leaves_no_program_behind() {
    let shell = Shell::new();
    let hangs = "sleep 300 & echo $! > id; wait";
    let limit = Limit::new(Duration::from_secs(2));
    assert_eq!(shell.stop_within(hangs, &limit), Err(NoAnswer::TimeUp));
    shell.is_gone();

    fs::remove_file(shell.file("id")).unwrap();
    let limit = soon();
    thread::scope(|scope| {
        scope.spawn(|| {
            while !fs::read_to_string(shell.file("id")).is_ok_and(|id| id.ends_with('\n')) {
                thread::sleep(Duration::from_millis(5));
            }
            limit.give_up();
        });
        assert_eq!(shell.stop_within(hangs, &limit), Err(NoAnswer::TimeUp));
    });
    shell.is_gone();

    // It left the group that is ended with it.
    fs::remove_file(shell.file("id")).unwrap();
    let hides = r#"exec python3 -c 'import os, time
os.setpgid(0, os.getpgid(os.getppid()))
print(os.getpid(), file=open("id", "w"), flush=True)
time.sleep(30)'"#;
    let limit = Limit::new(Duration::from_secs(3));
    assert_eq!(shell.stop_within(hides, &limit), Err(NoAnswer::TimeUp));
    shell.is_gone();

    // It answered, and what it left still holds its output open.
    let leaves = format!("sleep 300 & echo $! > id; {NOTHING}");
    assert_eq!(shell.stop(&leaves), Ok(Answer::Stop(Left::Nothing)));
    shell.is_gone();

    // Nor does it hold up the answer by talking on and on.
    let talks = format!("yes >&2 & {NOTHING}");
    assert_eq!(shell.stop(&talks), Ok(Answer::Stop(Left::Nothing)));
}

#[test]
fn a_program_that_fails_gave_no_answer() {
    let shell = Shell::new();
    let died = |script: &str, says: &str| match shell.stop(script) {
        Err(NoAnswer::Died(why)) => assert!(why.contains(says), "{script}: {why}"),
        other => panic!("{script}: {other:?}"),
    };
    died("echo 'No sign-in.' >&2; exit 3", "3. Why can be in ");
    died(&format!("{NOTHING}; exit 1"), "1");
    died("kill -9 $$", "9");
    died("true", "without an answer");
    // Only the end of what it said, and nothing that steers a terminal.
    died("printf 'a%5000s\\033[2J' end >&2; exit 1", "last-error.txt");
    let kept = std::fs::read_to_string(shell.file("data/last-error.txt")).unwrap();
    assert!(
        kept.starts_with(' ') && kept.ends_with("end[2J"),
        "{kept:?}"
    );
    let mut nowhere = shell.bridge("");
    nowhere.command = vec![shell.file("missing").into()];
    let told = nowhere.describe(&soon());
    assert!(matches!(told, Err(NoAnswer::NotStarted(_))), "{told:?}");
}

#[test]
fn only_one_whole_line_is_an_answer() {
    let shell = Shell::new();
    let endless = format!("head -c {} /dev/zero; sleep 300", LONGEST_LINE + 2);
    for script in [
        &format!("{NOTHING}; {NOTHING}"),
        &format!("{NOTHING}; printf x"),
        r#"printf '{"call":"stop","left":"nothing"}'"#,
        "echo 'Update available!'",
        "echo",
        &endless,
    ] {
        let told = shell.stop(script);
        assert!(
            matches!(told, Err(NoAnswer::Unreadable(_))),
            "{script}: {told:?}"
        );
    }
}

#[test]
fn a_program_gets_its_request_whole_and_nothing_else() {
    let shell = Shell::new();
    // More than a pipe holds at once.
    let message = "🌳".repeat(20_000);
    let (line, _) = said(&json!("prepare"), &json!({"request": {"message": message}}));
    let ask = request(&line);
    let prepared = r#"echo '{"call":"prepare","is":"prepared"}'"#;
    let told = shell
        .bridge(&format!("env > env; cat > line; {prepared}"))
        .ask(&ask, &soon());
    assert_eq!(told, Ok(Answer::Prepare(Prepared::Prepared)));
    let sent = fs::read(shell.file("line")).unwrap();
    assert_eq!(sent.iter().filter(|byte| **byte == b'\n').count(), 1);
    assert_eq!(Request::read(&sent[..sent.len() - 1]), Ok(ask.clone()));
    let env = fs::read_to_string(shell.file("env")).unwrap();
    let names = env.lines().filter_map(|line| line.split_once('='));
    let names = names
        .map(|(name, _)| name)
        .filter(|name| !["PWD", "SHLVL", "_"].contains(name));
    let mut names: Vec<_> = names.collect();
    names.sort_unstable();
    assert_eq!(names, ["ORCHARD_PLUGIN_DATA", "OWN", "PATH"]);

    // One that does not read it at all holds nobody up.
    let told = shell.bridge(prepared).ask(&ask, &soon());
    assert_eq!(told, Ok(Answer::Prepare(Prepared::Prepared)));
}

#[test]
fn a_program_starts_only_with_a_folder_that_is_its_own() {
    let shell = Shell::new();
    let mut bridge = shell.bridge(&format!("echo > \"$ORCHARD_PLUGIN_DATA/was\"; {NOTHING}"));
    // Nobody can lead it elsewhere.
    bridge
        .env
        .push(("ORCHARD_PLUGIN_DATA".into(), "/nowhere".into()));
    let (stop, _) = said(&json!("stop"), &Value::Null);
    let stop = request(&stop);
    let data = bridge.data.clone();
    assert_eq!(
        bridge.ask(&stop, &soon()),
        Ok(Answer::Stop(Left::Nothing)),
        "{data:?}"
    );
    fs::remove_file(data.join("was")).unwrap();

    let refuses = |bridge: &Bridge| {
        let told = bridge.ask(&stop, &soon());
        assert!(matches!(told, Err(NoAnswer::NotStarted(_))), "{told:?}");
        assert!(!data.join("was").exists());
    };
    let at = |folder: PathBuf| Bridge {
        data: folder,
        ..bridge.clone()
    };
    let root = data.parent().unwrap();
    symlink(&data, root.join("link")).unwrap();
    symlink(root, root.join("up")).unwrap();
    fs::write(root.join("file"), "").unwrap();
    fs::set_permissions(root.join("file"), fs::Permissions::from_mode(0o600)).unwrap();
    for name in ["missing", "link", "up/data", "file"] {
        refuses(&at(root.join(name)));
    }
    refuses(&at("data".into()));
    for mode in [0o750, 0o701] {
        fs::set_permissions(&data, fs::Permissions::from_mode(mode)).unwrap();
        refuses(&bridge);
    }
}

#[test]
fn an_answer_that_contradicts_an_earlier_one_does_not_get_through() {
    let shell = Shell::new();
    let answers = r#"read line; case $line in
        *'"call":"stop"'*) echo '{"call":"stop","left":"nothing"}';;
        *) echo '{"call":"go","is":"started"}';; esac"#;
    let runner = Strict::new(shell.bridge(answers));
    let (stop, _) = said(&json!("stop"), &Value::Null);
    let Request::Stop(run) = request(&stop) else {
        panic!("It is another call");
    };
    assert_eq!(runner.stop(&run, &soon()), Ok(Left::Nothing));
    let contradicts = |told| matches!(told, Err(NoAnswer::Contradiction(_)));
    assert!(contradicts(runner.go(&run, &soon()).map(drop)));
    // Without the rules it still has to answer what it was asked.
    let bridge = shell.bridge(answers);
    assert_eq!(bridge.go(&run, &soon()), Ok(Started::Started));
    let (hint, _) = said(&json!("hint"), &Value::Null);
    let Request::Hint(hint) = request(&hint) else {
        panic!("It is another call");
    };
    let told: Result<Settled, _> = bridge.hint(&hint, &soon());
    assert!(contradicts(told.map(drop)));
}
