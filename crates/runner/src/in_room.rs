//! The first program of a room for an agent, run by the `orchard` program through [`main`] and put
//! there by [`crate::AgentRoom::start`] or [`crate::OnlyGateway::around`]. It looks whether the room is made of what was checked, gives
//! the ports of the room to the Host, and starts the plugin's program. When that one ends, this ends
//! too, and the system ends everything else in the room with it. It also ends when the guard outside
//! is gone.

use std::{env, io, path::PathBuf, process::ExitCode};

use serde::{Deserialize, Serialize};

use crate::{limits::InRoom, sandbox::Ids};

/// The first argument of [`main`]. The program and its arguments follow.
#[derive(Serialize, Deserialize)]
pub(crate) struct Inside {
    pub made_of: Ids,
    /// The folder with the socket where the Host waits for the ports of the room.
    pub door: PathBuf,
    /// Those with a number that is known before.
    pub ports: Vec<u16>,
    /// The program gets what this one has to read.
    #[serde(default)]
    pub reads: bool,
    /// Only for a room with a process list of its own. Any other keeps the limit from outside.
    #[serde(default)]
    pub processes: Option<InRoom>,
}

pub fn main(args: &[String]) -> ExitCode {
    let done = match args {
        [inside, program, args @ ..] => inside::run(inside, program, args),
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

#[cfg(target_os = "linux")]
mod inside {
    use std::{
        env, fs, io,
        os::unix::process::ExitStatusExt,
        process::{Command, Stdio, exit},
        sync::Arc,
        thread,
    };

    use rustix::process::{Signal, getpgrp, getpid, kill_current_process_group};
    use signal_hook::consts::{SIGHUP, SIGINT, SIGTERM};

    use super::Inside;
    use crate::{
        group::spawning,
        leash::{LEASH_END, Leash},
        sandbox::id,
        way_out::{SECRET, hand_over::give},
    };

    pub(super) fn run(inside: &str, program: &str, args: &[String]) -> io::Result<u8> {
        let inside: Inside = serde_json::from_str(inside)?;
        for (path, before) in &inside.made_of {
            let now = fs::symlink_metadata(path).ok();
            if now.map(|facts| id(&facts)).as_ref() != Some(before) {
                let what = format!("{} was exchanged while the room was built", path.display());
                return Err(io::Error::other(what));
            }
        }
        // Bubblewrap was asked to end with the guard, but the kernel can miss that while a room starts.
        let mut leash = Leash::find()?;
        if leash.is_gone() {
            return Err(io::Error::other("the guard of this room is gone"));
        }
        thread::spawn(move || {
            leash.wait();
            // With what it started, because not every room has a process list that ends with it.
            if getpgrp() == getpid() {
                let _ = kill_current_process_group(Signal::KILL);
            }
            exit(127);
        });
        // The program is told to end too, and has some time for that. If this ended first, the room
        // would be gone. These signals go back to normal in the program.
        for signal in [SIGTERM, SIGINT, SIGHUP] {
            signal_hook::flag::register(signal, Arc::default())?;
        }
        let secret = env::var(SECRET).map_err(io::Error::other)?;
        let proxy = give(&inside.ports, &inside.door, &secret)
            .map_err(|error| io::Error::other(format!("nobody took over its ports: {error}")))?;
        let proxy = format!("http://127.0.0.1:{proxy}");
        let mut command = Command::new(program);
        command.env_remove(LEASH_END).env_remove(SECRET);
        for name in ["HTTPS_PROXY", "HTTP_PROXY", "ALL_PROXY"] {
            command.env(name, &proxy).env(name.to_lowercase(), &proxy);
        }
        // What is on this computer has its own number here.
        for name in ["NO_PROXY", "no_proxy"] {
            command.env(name, "127.0.0.1,localhost");
        }
        close_fds::set_fds_cloexec(3, &[]);
        if !inside.reads {
            command.stdin(Stdio::null());
        }
        // The last thing, because it counts what runs in here.
        if let Some(limits) = &inside.processes {
            limits.set()?;
        }
        let status = spawning(command.args(args))
            .map_err(|error| {
                io::Error::new(error.kind(), format!("cannot start {program}: {error}"))
            })?
            .wait()?;
        let code = status
            .code()
            .unwrap_or_else(|| 128 + status.signal().unwrap_or(0));
        Ok(u8::try_from(code).unwrap_or(1))
    }
}

#[cfg(not(target_os = "linux"))]
mod inside {
    use std::io;

    pub(super) fn run(_: &str, _: &str, _: &[String]) -> io::Result<u8> {
        Err(io::Error::other("a room for an agent needs Linux"))
    }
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
