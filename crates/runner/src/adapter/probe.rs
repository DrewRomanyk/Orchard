use std::{
    env,
    io::Read,
    path::Path,
    process::{Command, Stdio},
    sync::mpsc,
    thread,
    time::{Duration, Instant},
};

use crate::group::spawning;

pub struct Answer {
    pub success: bool,
    pub out: String,
    pub err: String,
}

/// Asks a tool about itself, such as its version or whether it is signed in. Gives up in time.
/// The answer may hold personal details, so callers look for known words and pass nothing on.
pub fn ask(program: &Path, args: &[&str], own: &[&str], limit: Duration) -> Option<Answer> {
    let mut command = Command::new(program);
    command
        .args(args)
        .env_clear()
        .current_dir("/")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    for key in ["HOME", "USER", "LOGNAME", "PATH", "TMPDIR"]
        .iter()
        .chain(own)
    {
        if let Some(value) = env::var_os(key) {
            command.env(key, value);
        }
    }
    let mut child = spawning(&mut command).ok()?;
    let out = collect(child.stdout.take()?);
    let err = collect(child.stderr.take()?);
    let end = Instant::now() + limit;
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) if Instant::now() < end => thread::sleep(Duration::from_millis(20)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
        }
    };
    let rest = Duration::from_secs(1);
    Some(Answer {
        success: status.success(),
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
