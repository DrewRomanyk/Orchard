use std::{
    env,
    io::{self, Read, Write},
    os::unix::process::CommandExt,
    path::Path,
    process::{Command, Stdio},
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

use crate::group::spawning;

pub struct Answer {
    pub success: bool,
    /// `None` if a signal ended it.
    pub code: Option<i32>,
    pub out: String,
    pub err: String,
}

/// Asks a tool about itself, such as its version or whether it is signed in. Gives up in time.
/// The answer may hold personal details, so callers look for known words and pass nothing on.
pub fn ask(program: &Path, args: &[&str], own: &[&str], limit: Duration) -> Option<Answer> {
    ask_with(program, args, own, &[], limit)
}

/// The same with some variables of Orchard's choice.
pub fn ask_with(
    program: &Path,
    args: &[&str],
    own: &[&str],
    set: &[(&str, &str)],
    limit: Duration,
) -> Option<Answer> {
    answer(question(program, args, own, set), limit)
}

/// The command for that. It has nothing to read and starts outside of every project.
pub fn question(program: &Path, args: &[&str], own: &[&str], set: &[(&str, &str)]) -> Command {
    let mut command = Command::new(program);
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

/// The same for a tool that is asked in lines it reads, and that may answer with this many bytes.
pub fn answer_to(mut command: Command, says: &str, most: u64, limit: Duration) -> Option<Answer> {
    if !says.is_empty() {
        let (from, mut to) = io::pipe().ok()?;
        // Far less than a pipe holds, so this waits for nobody. Then the tool reads its end.
        to.write_all(says.as_bytes()).ok()?;
        command.stdin(from);
    }
    run_up_to(command, limit, &AtomicBool::new(false), most)
        .ok()
        .flatten()
}

/// Runs a command to its end and gives back what it said. `None` if it did not end in time.
pub fn answer(command: Command, limit: Duration) -> Option<Answer> {
    run_to_end(command, limit, &AtomicBool::new(false))
        .ok()
        .flatten()
}

/// The same, with an error if it did not start. It also ends once `stop` is set. What the command
/// leaves behind goes on if the command itself ended, because that can be the browser that the
/// owner signs in with.
pub fn run_to_end(
    command: Command,
    limit: Duration,
    stop: &AtomicBool,
) -> io::Result<Option<Answer>> {
    run_up_to(command, limit, stop, 256 * 1024)
}

/// `most` is how many bytes of each output count.
fn run_up_to(
    mut command: Command,
    limit: Duration,
    stop: &AtomicBool,
    most: u64,
) -> io::Result<Option<Answer>> {
    let command = command.stdout(Stdio::piped()).stderr(Stdio::piped());
    let mut child = spawning(command.process_group(0))?;
    let out = collect(child.stdout.take().expect("it was asked for"), most);
    let err = collect(child.stderr.take().expect("it was asked for"), most);
    let end = Instant::now() + limit;
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) if Instant::now() < end && !stop.load(Ordering::Relaxed) => {
                thread::sleep(Duration::from_millis(20))
            }
            _ => {
                // What it started belongs to its group.
                let group = i32::try_from(child.id()).ok().and_then(Pid::from_raw);
                let _ = group.map(|group| kill_process_group(group, Signal::KILL));
                let _ = child.kill();
                let _ = child.wait();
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

/// What comes out of a program, piece by piece.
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
