//! Plays a run of Codex that Orchard talks to, without its guard.

use std::{
    io::{BufRead, BufReader, Read, Write},
    process::{Command, Output, Stdio},
};

use orchard_runner::{Launch, LogLine, Reader, Stream};

/// To its end. `named` is who Codex thinks talks to it.
pub fn talk(launch: Launch, reader: &mut dyn Reader, named: &str) -> (Output, Vec<LogLine>) {
    let mut codex = Command::new(launch.program)
        .args(launch.args)
        .env_clear()
        .envs(launch.env)
        .current_dir(launch.folder)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    let mut to = codex.stdin.take();
    let mut from = BufReader::new(codex.stdout.take().unwrap());
    let (mut out, mut lines) = (Vec::new(), Vec::new());
    loop {
        if let Some(pipe) = &mut to {
            let says = String::from_utf8(reader.says()).unwrap();
            let says = says.replace("\"name\":\"orchard\"", &format!("\"name\":\"{named}\""));
            pipe.write_all(says.as_bytes()).unwrap();
        }
        to = to.filter(|_| !reader.has_said_all());
        let mut line = Vec::new();
        if from.read_until(b'\n', &mut line).unwrap() == 0 {
            break;
        }
        lines.extend(reader.line(Stream::Out, line.trim_ascii_end()));
        out.extend(line);
    }
    let mut err = Vec::new();
    let mut errors = codex.stderr.take().unwrap();
    errors.read_to_end(&mut err).unwrap();
    let output = Output {
        status: codex.wait().unwrap(),
        stdout: out,
        stderr: err,
    };
    (output, lines)
}
