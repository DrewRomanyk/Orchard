//! The first program of a room for an agent, run by the `orchard` program through [`main`] and put
//! there by [`crate::AgentRoom::start`]. It looks whether the room is made of what was checked, and
//! starts the plugin's program. When that one ends, this ends too, and the system ends everything
//! else in the room with it.

use std::{
    env, fs, io,
    os::unix::process::ExitStatusExt,
    process::{Command, ExitCode, Stdio},
};

use crate::{
    group::spawning,
    sandbox::{Ids, id},
};

pub fn main(args: &[String]) -> ExitCode {
    let done = match args {
        [made_of, program, args @ ..] => run(made_of, program, args),
        _ => Err(io::Error::other("Orchard starts this itself")),
    };
    done.map_or_else(
        |error| {
            eprintln!("orchard room: {error}");
            ExitCode::from(127)
        },
        ExitCode::from,
    )
}

fn run(made_of: &str, program: &str, args: &[String]) -> io::Result<u8> {
    let made_of: Ids = serde_json::from_str(made_of)?;
    for (path, before) in &made_of {
        let now = fs::symlink_metadata(path).ok();
        if now.map(|facts| id(&facts)).as_ref() != Some(before) {
            let what = format!("{} was exchanged while the room was built", path.display());
            return Err(io::Error::other(what));
        }
    }
    let mut command = Command::new(program);
    close_fds::set_fds_cloexec(3, &[]);
    let status = spawning(command.args(args).stdin(Stdio::null()))
        .map_err(|error| io::Error::new(error.kind(), format!("cannot start {program}: {error}")))?
        .wait()?;
    let code = status
        .code()
        .unwrap_or_else(|| 128 + status.signal().unwrap_or(0));
    Ok(u8::try_from(code).unwrap_or(1))
}

/// Used by [`crate::AgentRoom`] for what the program finds in its variables.
pub(crate) fn environment(home: &str) -> Vec<(String, String)> {
    let mut all: Vec<(String, String)> = ["USER", "LOGNAME"]
        .iter()
        .filter_map(|key| Some(((*key).to_owned(), env::var(key).ok()?)))
        .collect();
    let own = [
        ("HOME", home),
        ("PATH", "/usr/local/bin:/usr/bin:/bin"),
        ("LANG", "C.UTF-8"),
        ("TMPDIR", "/tmp"),
    ];
    all.extend(own.map(|(key, value)| (key.to_owned(), value.to_owned())));
    all
}
