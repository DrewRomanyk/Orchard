use std::{
    env,
    io::Read,
    os::unix::process::CommandExt,
    path::Path,
    process::{Command, Stdio},
    sync::mpsc,
    thread,
    time::{Duration, Instant},
};

use rustix::process::{Pid, Signal, kill_process_group};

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
    answer(command, limit)
}

/// Runs a command to its end and gives back what it said. `None` if it did not end in time.
pub fn answer(mut command: Command, limit: Duration) -> Option<Answer> {
    let command = command.stdout(Stdio::piped()).stderr(Stdio::piped());
    let mut child = spawning(command.process_group(0)).ok()?;
    let out = collect(child.stdout.take()?);
    let err = collect(child.stderr.take()?);
    let end = Instant::now() + limit;
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) if Instant::now() < end => thread::sleep(Duration::from_millis(20)),
            _ => {
                // What it started belongs to its group.
                let group = i32::try_from(child.id()).ok().and_then(Pid::from_raw);
                let _ = group.map(|group| kill_process_group(group, Signal::KILL));
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
        }
    };
    let rest = Duration::from_secs(1);
    Some(Answer {
        success: status.success(),
        code: status.code(),
        out: out.recv_timeout(rest).unwrap_or_default(),
        err: err.recv_timeout(rest).unwrap_or_default(),
    })
}

fn collect(from: impl Read + Send + 'static) -> mpsc::Receiver<String> {
    let (send, receive) = mpsc::channel();
    thread::spawn(move || {
        let mut bytes = Vec::new();
        let _ = from.take(256 * 1024).read_to_end(&mut bytes);
        let _ = send.send(String::from_utf8_lossy(&bytes).into_owned());
    });
    receive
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
