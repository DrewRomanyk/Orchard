//! `orchard leash`: runs a check for as long as the Host lives. The Host starts checks as its own
//! children, and if it is killed, nobody else would end them.

use std::{
    io,
    os::unix::process::{ExitStatusExt, parent_id},
    process::{Command, ExitCode},
    thread,
    time::Duration,
};

const LOOK: Duration = Duration::from_millis(100);

/// `command` is a program and its arguments. Input and output are handed on.
pub fn main(command: &[String]) -> io::Result<ExitCode> {
    let host = parent_id();
    let Some((program, args)) = command.split_first() else {
        return Err(io::Error::other("there is nothing to run"));
    };
    let mut child = Command::new(program).args(args).spawn()?;
    loop {
        if let Some(status) = child.try_wait()? {
            let code = status
                .code()
                .unwrap_or_else(|| 128 + status.signal().unwrap_or(0));
            return Ok(ExitCode::from(u8::try_from(code).unwrap_or(1)));
        }
        // An orphan gets another parent.
        if parent_id() != host || host == 1 {
            child.kill()?;
            child.wait()?;
            return Ok(ExitCode::from(1));
        }
        thread::sleep(LOOK);
    }
}
