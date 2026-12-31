//! [`crate::OnlyGateway::around`] starts this inside the tool's network. It gives the ports
//! to the Host before starting the tool and ends with the guard.

use std::{io, path::PathBuf, process::ExitCode};

use serde::{Deserialize, Serialize};

/// The first argument of [`main`]. The program and its arguments follow.
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Inside {
    /// The Host waits there for the ports of the room.
    pub door: PathBuf,
    /// Those with a number that is known before.
    pub ports: Vec<u16>,
    /// The program gets what this one has to read.
    #[serde(default)]
    pub reads: bool,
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
        env, io,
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
        way_out::{SECRET, hand_over::give},
    };

    pub(super) fn run(inside: &str, program: &str, args: &[String]) -> io::Result<u8> {
        let inside: Inside = serde_json::from_str(inside)?;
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
        Err(io::Error::other(
            "holding a tool to its gateway needs Linux",
        ))
    }
}

#[cfg(all(test, target_os = "linux"))]
mod tests {
    use super::Inside;

    #[test]
    fn the_first_program_never_ignores_an_unknown_limit() {
        let args = serde_json::json!({"door": "/run", "ports": [], "limit": 1});
        assert!(serde_json::from_value::<Inside>(args).is_err());
    }
}
