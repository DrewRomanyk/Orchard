use std::{
    env,
    io::{self, Read, Write},
    path::Path,
    process::{Child, Command, ExitStatus, Stdio},
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
        mpsc,
    },
    thread,
    time::{Duration, Instant},
};

use rustix::process::{Pid, Signal, kill_process_group};
use signal_hook::consts::{SIGHUP, SIGINT, SIGTERM};

use crate::group::{has_ended, spawning};

pub struct Answer {
    pub success: bool,
    /// `None` if a signal ended it.
    pub code: Option<i32>,
    pub out: String,
    pub err: String,
}

/// Gives up in time. The answer may hold personal details, so callers look for known words and pass
/// nothing on.
pub fn ask(program: &Path, args: &[&str], own: &[&str], limit: Duration) -> Option<Answer> {
    ask_with(program, args, own, &[], limit)
}

pub fn ask_with(
    program: &Path,
    args: &[&str],
    own: &[&str],
    set: &[(&str, &str)],
    limit: Duration,
) -> Option<Answer> {
    answer(question(program, args, own, set), limit)
}

/// It has nothing to read and starts outside of every project.
pub fn question(program: &Path, args: &[&str], own: &[&str], set: &[(&str, &str)]) -> Command {
    let mut command = crate::guard::own::command(program);
    command
        .args(args)
        .env_clear()
        .current_dir("/")
        .stdin(Stdio::null());
    for key in ["HOME", "USER", "LOGNAME", "PATH", "TMPDIR"]
        .iter()
        .chain(own)
    {
        if let Some(value) = env::var_os(key) {
            command.env(key, value);
        }
    }
    command.envs(set.iter().copied());
    command
}

/// For a tool that is asked in lines it reads, and that may answer with this many bytes.
pub fn answer_to(mut command: Command, says: &str, most: u64, limit: Duration) -> Option<Answer> {
    if !says.is_empty() {
        let (from, mut to) = io::pipe().ok()?;
        // Far less than a pipe holds, so this waits for nobody. Then the tool reads its end.
        to.write_all(says.as_bytes()).ok()?;
        command.stdin(from);
    }
    run_up_to(command, limit, &AtomicBool::new(false), most, None)
        .ok()
        .flatten()
}

/// `None` if it did not end in time.
pub fn answer(command: Command, limit: Duration) -> Option<Answer> {
    run_up_to(command, limit, &AtomicBool::new(false), 256 * 1024, None)
        .ok()
        .flatten()
}

/// An error if it did not start. It also ends once `stop` is set. What the command leaves behind
/// goes on if the command itself ended, because that can be the browser that the owner signs in
/// with.
pub fn run_to_end(
    mut command: Command,
    limit: Duration,
    stop: &AtomicBool,
) -> io::Result<Option<Answer>> {
    crate::guard::own::leave_background(&mut command);
    run_up_to(command, limit, stop, 256 * 1024, None)
}

/// What the command leaves behind ends with it. On a Mac what moved to a group of its own goes on all
/// the same, so also pass the switches that keep a tool from starting a server. A command that is too slow is
/// told to end first, and has a second to end such a part of it by itself.
pub fn answer_alone(
    command: Command,
    limit: Duration,
    stop: &AtomicBool,
) -> io::Result<Option<Answer>> {
    run_up_to(command, limit, stop, 256 * 1024, Some(&has_ended))
}

/// What to do after a line of a tool that talks.
pub enum Next<T> {
    Wait,
    Say(String),
    Done(T),
    Stop,
}

pub enum Talked<T> {
    Said(T),
    /// It ended, or said what nobody waits for.
    Stopped,
    TooSlow,
}

/// Talks with a tool that answers in lines and works until its input ends. Its group ends as with
/// [`answer_alone`], at most a second after the limit. An error if it did not start.
pub fn talk<T>(
    mut command: Command,
    first: String,
    limit: Duration,
    stop: &AtomicBool,
    mut hears: impl FnMut(&str) -> Next<T>,
) -> io::Result<Talked<T>> {
    let command = command.stdin(Stdio::piped()).stdout(Stdio::piped());
    let mut child = spawning(crate::guard::own::separate(command.stderr(Stdio::null())))?;
    let mut to = child.stdin.take().expect("it was asked for");
    let out = collect(child.stdout.take().expect("it was asked for"), 1 << 20);
    let end = Instant::now() + limit;
    // A tool that does not read would hold up whoever writes, so that is another thread. Once
    // nobody has anything more to say, the input of the tool ends.
    let (say, says) = mpsc::channel::<String>();
    thread::spawn(move || {
        for text in says {
            if to.write_all(text.as_bytes()).is_err() {
                break;
            }
        }
    });
    let _ = say.send(first);
    let mut heard = Vec::new();
    let talked = 'talk: loop {
        let left = end.saturating_duration_since(Instant::now());
        match out.0.recv_timeout(left.min(Duration::from_millis(50))) {
            Ok(piece) => heard.extend(piece),
            Err(mpsc::RecvTimeoutError::Timeout) => {
                if Instant::now() < end && !stop.load(Ordering::Relaxed) {
                    continue;
                }
                break Talked::TooSlow;
            }
            Err(mpsc::RecvTimeoutError::Disconnected) => break Talked::Stopped,
        }
        while let Some(line) = heard.iter().position(|byte| *byte == b'\n') {
            let line: Vec<_> = heard.drain(..=line).collect();
            match hears(&String::from_utf8_lossy(&line)) {
                Next::Wait => {}
                Next::Say(text) => drop(say.send(text)),
                Next::Done(said) => break 'talk Talked::Said(said),
                Next::Stop => break 'talk Talked::Stopped,
            }
        }
    };
    drop(say);
    // It may close its own files first.
    ends_soon(&child);
    let _ = end_all(&mut child);
    Ok(talked)
}

/// For a second at most.
fn ends_soon(child: &Child) {
    let end = Instant::now() + Duration::from_secs(1);
    while Instant::now() < end && !has_ended(child.id()).unwrap_or(true) {
        thread::sleep(Duration::from_millis(20));
    }
}

/// What a program started belongs to its group. Only before anybody collected the program, because
/// the number of its group can be another one's afterwards.
fn end_all(child: &mut Child) -> io::Result<ExitStatus> {
    crate::guard::own::force(child);
    child.wait()
}

/// Whether a child has ended, without collecting it. Always [`has_ended`], except in a test.
type Look<'a> = &'a dyn Fn(u32) -> io::Result<bool>;

/// `most` is how many bytes of each output count. With `alone`, what the command leaves behind in
/// its group ends too.
fn run_up_to(
    mut command: Command,
    limit: Duration,
    stop: &AtomicBool,
    most: u64,
    alone: Option<Look>,
) -> io::Result<Option<Answer>> {
    let command = command.stdout(Stdio::piped()).stderr(Stdio::piped());
    let mut child = spawning(crate::guard::own::separate(command))?;
    let out = collect(child.stdout.take().expect("it was asked for"), most);
    let err = collect(child.stderr.take().expect("it was asked for"), most);
    let end = Instant::now() + limit;
    let status = loop {
        let ended = match alone {
            None => child.try_wait(),
            // Not collected before its group has ended, as `end_all` says.
            Some(look) => match look(child.id()) {
                Ok(true) => end_all(&mut child).map(Some),
                Ok(false) => Ok(None),
                Err(why) => Err(why),
            },
        };
        match ended {
            Ok(Some(status)) => break status,
            Ok(None) if Instant::now() < end && !stop.load(Ordering::Relaxed) => {
                thread::sleep(Duration::from_millis(20))
            }
            _ => {
                if alone.is_some() {
                    let _ = kill_process_group(Pid::from_child(&child), Signal::TERM);
                    ends_soon(&child);
                }
                let _ = end_all(&mut child);
                return Ok(None);
            }
        }
    };
    let end = Instant::now() + Duration::from_secs(1);
    Ok(Some(Answer {
        success: status.success(),
        code: status.code(),
        out: out.until(end),
        err: err.until(end),
    }))
}

struct Collected(mpsc::Receiver<Vec<u8>>);

impl Collected {
    /// All of it. If something that the program left behind holds the output open, then what came
    /// until this moment.
    fn until(self, end: Instant) -> String {
        let mut all = Vec::new();
        while let Ok(piece) = self
            .0
            .recv_timeout(end.saturating_duration_since(Instant::now()))
        {
            all.extend(piece);
        }
        String::from_utf8_lossy(&all).into_owned()
    }
}

fn collect(from: impl Read + Send + 'static, most: u64) -> Collected {
    let (send, receive) = mpsc::channel();
    thread::spawn(move || {
        let mut from = from.take(most);
        let mut piece = vec![0; 8 * 1024];
        while let Ok(size @ 1..) = from.read(&mut piece) {
            if send.send(piece[..size].to_vec()).is_err() {
                break;
            }
        }
    });
    Collected(receive)
}

/// Is set when somebody presses Ctrl-C or closes the terminal, or the system asks this program to
/// end. From then on that alone does not end it any more.
pub fn told_to_stop() -> io::Result<Arc<AtomicBool>> {
    let told = Arc::new(AtomicBool::new(false));
    for signal in [SIGINT, SIGTERM, SIGHUP] {
        signal_hook::flag::register(signal, Arc::clone(&told))?;
    }
    Ok(told)
}

/// The first word of `--version` output that looks like a version.
pub fn version(program: &Path) -> Option<String> {
    let answer = ask(program, &["--version"], &[], Duration::from_secs(10))?;
    answer
        .out
        .split_whitespace()
        .find(|w| w.starts_with(|c: char| c.is_ascii_digit()))
        .map(str::to_owned)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::Cell;

    use crate::group::{ends, runs};

    static GO_ON: AtomicBool = AtomicBool::new(false);

    fn sh(script: &str) -> Command {
        question(Path::new("/bin/sh"), &["-c", script], &[], &[])
    }

    fn is_over(pid: &str) {
        let pid = pid.trim().parse().unwrap();
        let end = Instant::now() + Duration::from_secs(5);
        while runs(pid) {
            assert!(Instant::now() < end, "{pid} goes on");
            thread::sleep(Duration::from_millis(20));
        }
    }

    #[cfg_attr(on_a_mac_too, doc = "What a command leaves is found in another way")]
    #[test]
    fn nothing_goes_on_after_a_question_that_is_asked_alone() {
        let limit = Duration::from_secs(10);
        let answer = answer_alone(sh("sleep 60 & echo $!"), limit, &GO_ON);
        let answer = answer.unwrap().unwrap();
        assert!(answer.success);
        is_over(&answer.out);
        let slow = answer_alone(sh("sleep 60"), Duration::from_millis(100), &GO_ON);
        assert!(slow.unwrap().is_none());
        assert!(answer_alone(Command::new("/nowhere"), limit, &GO_ON).is_err());
    }

    /// It ends between a look and what comes after it. Its group has to end all the same.
    #[cfg_attr(on_a_mac_too, doc = "What a command leaves is found in another way")]
    #[test]
    fn nothing_goes_on_after_a_command_that_ends_right_after_the_look() {
        let first = Cell::new(true);
        let look = |child: u32| {
            if first.replace(false) {
                ends(child);
                return Ok(false);
            }
            has_ended(child)
        };
        let limit = Duration::from_secs(10);
        let answer = run_up_to(sh("sleep 60 & echo $!"), limit, &GO_ON, 1024, Some(&look));
        is_over(&answer.unwrap().unwrap().out);
    }

    /// The second one is in a group of its own, so only the first one can end it.
    #[cfg_attr(on_a_mac_too, doc = "What a command leaves is found in another way")]
    #[test]
    fn a_command_that_is_too_slow_can_end_what_left_its_group() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("second");
        let script = format!(
            "trap 'kill $second; exit' TERM\n\
             perl -e 'setpgrp(0, 0); exec \"sleep\", \"60\"' & second=$!\n\
             echo $second > '{}'\nwait",
            file.display()
        );
        let slow = answer_alone(sh(&script), Duration::from_secs(2), &GO_ON);
        assert!(slow.unwrap().is_none());
        is_over(&std::fs::read_to_string(file).unwrap());
    }

    #[cfg_attr(on_a_mac_too, doc = "What a command leaves is found in another way")]
    #[test]
    fn a_tool_that_talks_is_ended_with_all_that_it_started() {
        let talks = "sleep 60 & echo $!; read -r said; echo \"$said\"; cat; echo late; sleep 60";
        let talk = |limit: u64, last: fn() -> Next<()>| {
            let mut lines = Vec::new();
            let limit = Duration::from_millis(limit);
            let talked = talk(sh(talks), "one\n".into(), limit, &GO_ON, |line| {
                lines.push(line.trim().to_owned());
                match lines.len() {
                    1 => Next::Wait,
                    2 => Next::Say("two\nthree\n".into()),
                    3 => Next::Wait,
                    _ => last(),
                }
            });
            assert_eq!(lines[1..4], ["one", "two", "three"]);
            is_over(&lines[0]);
            talked.unwrap()
        };
        assert!(matches!(talk(10_000, || Next::Done(())), Talked::Said(())));
        assert!(matches!(talk(10_000, || Next::Stop), Talked::Stopped));
        assert!(matches!(talk(1_000, || Next::Wait), Talked::TooSlow));
        let ends = talk_once("exit 0");
        assert!(matches!(ends, Talked::Stopped));
    }

    #[cfg_attr(on_a_mac_too, doc = "It ends programs by their group")]
    #[test]
    fn a_tool_that_does_not_read_holds_up_nobody() {
        let limit = Duration::from_millis(300);
        let began = Instant::now();
        let long = "x".repeat(1 << 20);
        let talked = talk(sh("echo go; sleep 60"), long.clone(), limit, &GO_ON, |_| {
            Next::<()>::Say(long.clone())
        });
        assert!(matches!(talked.unwrap(), Talked::TooSlow));
        assert!(began.elapsed() < Duration::from_secs(5));
    }

    #[cfg_attr(on_a_mac_too, doc = "It ends programs by their group")]
    #[test]
    fn a_question_ends_once_nobody_wants_the_answer() {
        let (stop, limit) = (AtomicBool::new(false), Duration::from_secs(60));
        let began = Instant::now();
        thread::scope(|all| {
            let asked = all.spawn(|| answer_alone(sh("sleep 60"), limit, &stop));
            let talked = all.spawn(|| {
                let wait = |_: &str| Next::<()>::Wait;
                talk(sh("sleep 60"), String::new(), limit, &stop, wait)
            });
            stop.store(true, Ordering::Relaxed);
            assert!(asked.join().unwrap().unwrap().is_none());
            assert!(matches!(talked.join().unwrap(), Ok(Talked::TooSlow)));
        });
        assert!(began.elapsed() < Duration::from_secs(10));
    }

    fn talk_once(script: &str) -> Talked<()> {
        let limit = Duration::from_secs(10);
        talk(sh(script), String::new(), limit, &GO_ON, |_| Next::Wait).unwrap()
    }
}
