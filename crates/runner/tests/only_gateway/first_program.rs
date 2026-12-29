// Guards room, leaves: no held program starts without its way out, and none outlasts its guard
//! The first program of a run that is held to its gateway. It opens the ports, hands them to the Host
//! and starts the tool.

use std::{
    os::fd::{AsRawFd, OwnedFd},
    process::{Child, Stdio},
};

use serde_json::json;
use sha2::{Digest, Sha256};

use super::*;

/// Whether a program with this word among its arguments runs anywhere.
fn runs(word: &str) -> bool {
    fs::read_dir("/proc").unwrap().flatten().any(|one| {
        let line = fs::read(one.path().join("cmdline")).unwrap_or_default();
        line.split(|byte| *byte == 0)
            .any(|part| part == word.as_bytes())
    })
}

fn until_none_runs(word: &str) {
    let end = Instant::now() + Duration::from_secs(10);
    while runs(word) {
        assert!(Instant::now() < end, "it goes on");
        thread::sleep(Duration::from_millis(5));
    }
}

/// It says that it lives, together with a command that it started.
fn works(nap: &str) -> String {
    format!(
        "import subprocess, time\n\
         command = subprocess.Popen(['/usr/bin/python3', '-c', 'import time; time.sleep(60)', '{nap}'])\n\
         open('lives', 'w').close()\ntime.sleep(60)"
    )
}

#[test]
fn a_guard_that_is_killed_takes_the_program_with_it() {
    if !is_alone("first_program::a_guard_that_is_killed_takes_the_program_with_it") {
        return;
    }
    let (stage, nap) = (Stage::new(), format!("nap-guard-{}", std::process::id()));
    let (run, events) = stage.start("127.1:4430", &works(&nap)).unwrap();
    let end = Instant::now() + Duration::from_secs(20);
    while !stage.root.join("work/lives").exists() || !runs(&nap) {
        assert!(Instant::now() < end, "it never started");
        thread::sleep(Duration::from_millis(5));
    }
    kill(&run);
    ended(&events);
    until_none_runs(&nap);
}

/// Bubblewrap asks the kernel to end it with its parent, and that can come too late.
#[test]
fn a_guard_that_is_killed_while_the_program_starts_leaves_none() {
    if !is_alone("first_program::a_guard_that_is_killed_while_the_program_starts_leaves_none") {
        return;
    }
    for moment in 0..30 {
        let (stage, nap) = (Stage::new(), format!("nap-{moment}-{}", std::process::id()));
        let (run, events) = stage.start("127.1:4430", &works(&nap)).unwrap();
        thread::sleep(Duration::from_micros(moment * 500));
        kill(&run);
        ended(&events);
        // Long enough for one that goes on to get as far as its command.
        thread::sleep(Duration::from_millis(150));
        until_none_runs(&nap);
    }
}

/// A first program without a Host around it, and what a test needs to play that.
struct Alone {
    door: TempDir,
    host: UnixListener,
    /// Whoever has this holds the program.
    end: OwnedFd,
}

impl Alone {
    /// The other part ends it as soon as it is dropped.
    fn new() -> (Self, std::io::PipeWriter) {
        let door = tempfile::tempdir().unwrap();
        let host = UnixListener::bind(door.path().join("out")).unwrap();
        let (end, held) = std::io::pipe().unwrap();
        let end = rustix::io::fcntl_dupfd_cloexec(&end, 10).unwrap();
        rustix::io::fcntl_setfd(&end, rustix::io::FdFlags::empty()).unwrap();
        (Self { door, host, end }, held)
    }

    fn start(&self, program: &[&str]) -> Child {
        let inside = json!({ "made_of": [], "door": self.door.path(), "ports": [] }).to_string();
        Command::new(helper().program)
            .arg(&inside)
            .args(program)
            .env("ORCHARD_LEASH_END", self.end.as_raw_fd().to_string())
            .env("ORCHARD_ROOM_SECRET", "of this test")
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .unwrap()
    }

    /// Takes the ports, and says this.
    fn answer(&self, words: &[u8]) {
        let (mut to, _) = self.host.accept().unwrap();
        to.read_exact(&mut [0; 32]).unwrap();
        to.write_all(words).unwrap();
    }

    /// As the Host does it that started this program.
    fn take_over(&self) {
        let network = fs::read_link("/proc/self/ns/net").unwrap();
        let words = format!("host {} of this test", network.display());
        self.answer(&Sha256::digest(words));
    }
}

#[test]
fn it_ends_when_nobody_holds_it() {
    let (alone, held) = Alone::new();
    let mut first = alone.start(&["/usr/bin/sleep", "60"]);
    alone.take_over();
    thread::sleep(Duration::from_millis(200));
    assert!(first.try_wait().unwrap().is_none(), "it is still held");
    drop(held);
    let began = Instant::now();
    assert_eq!(first.wait().unwrap().code(), Some(127));
    let late = alone.start(&["/bin/echo", "it started"]);
    let late = late.wait_with_output().unwrap();
    assert_eq!(late.status.code(), Some(127), "it was too late");
    assert!(late.stdout.is_empty());
    assert!(began.elapsed() < Duration::from_secs(5));
}

/// Nobody but the Host of this run knows the right words.
#[test]
fn it_starts_nothing_until_the_host_took_its_ports() {
    for words in [&b""[..], &[b'x'; 32]] {
        let (alone, _held) = Alone::new();
        let first = alone.start(&["/bin/echo", "it started"]);
        alone.answer(words);
        let output = first.wait_with_output().unwrap();
        let said = String::from_utf8_lossy(&output.stderr);
        assert!(said.contains("nobody took over its ports"), "{said}");
        assert!(output.stdout.is_empty() && output.status.code() == Some(127));
    }
}

#[test]
fn a_program_that_is_not_there_is_named() {
    let (alone, _held) = Alone::new();
    let first = alone.start(&["/nowhere/tool"]);
    alone.take_over();
    let output = first.wait_with_output().unwrap();
    let said = String::from_utf8_lossy(&output.stderr);
    assert!(said.contains("cannot start /nowhere/tool"), "{said}");
    assert_eq!(output.status.code(), Some(127));
}

/// What the first program needs itself must not come along: the end by which it is held, the words
/// that prove who it is, and that it ignores a signal.
#[test]
fn the_tool_gets_nothing_that_belongs_to_the_first_program() {
    let program = r#"
import os, signal
print("files", [one for one in os.listdir("/proc/self/fd") if int(one) > 2 and os.path.exists("/proc/self/fd/" + one)])
print("words", [name for name in os.environ if name.startswith("ORCHARD")])
print("signals", [signal.getsignal(one) == signal.SIG_DFL for one in (1, 15)], signal.getsignal(2) == signal.default_int_handler)
"#;
    let stage = Stage::new();
    let (_run, events) = stage.start("127.1:4430", program).unwrap();
    let (lines, end) = ended(&events);
    assert_eq!(end.ending, Ending::Finished, "{lines:?}");
    for line in ["files []", "words []", "signals [True, True] True"] {
        assert!(lines.iter().any(|one| one == line), "{line:?} in {lines:?}");
    }
}
