//! The sandbox of macOS lets a process signal only others in the same sandbox, whatever group,
//! parent or name they have by then. So when the check ends, the inner half tries every process ID
//! and ends all that it can reach, until there is none.

use std::{
    fs, io,
    os::unix::process::parent_id,
    path::Path,
    process::{Child, Command},
    thread,
    time::Instant,
};

use rustix::{
    io::Errno,
    process::{Pid, Signal, getpgid, getpid, kill_process, test_kill_process},
};

use super::{LEFT_RUNNING, SWEEP, Stop, TICK, code};
use crate::group::spawning;

/// macOS never gives out a higher process ID.
const LAST_ID: i32 = 99_999;

pub(super) struct Held;

/// The inner half sees by its parent whether this one is gone. Copies of the memory of a crash are
/// off on macOS, unless the owner wants them.
#[allow(clippy::unnecessary_wraps)]
pub(super) fn hold(_: &mut Command) -> io::Result<Held> {
    Ok(Held)
}

/// `sandbox-exec` becomes the inner half.
#[allow(clippy::unnecessary_wraps)]
pub(super) fn inner(child: &Child) -> Option<Pid> {
    Some(Pid::from_child(child))
}

/// The folder that has to be closed, the program and its arguments.
pub(super) fn inside(args: &[String]) -> io::Result<u8> {
    let [closed, program, args @ ..] = args else {
        return Err(io::Error::other("Orchard starts this itself"));
    };
    let stop = Stop::new(false)?;
    confined(Path::new(closed))?;
    // Looking around takes a moment.
    if stop.now() {
        return Ok(code(None));
    }
    let mut child = spawning(Command::new(program).args(args))?;
    let status = loop {
        match child.try_wait()? {
            Some(status) => break Some(status),
            None if stop.now() => break None,
            None => thread::sleep(TICK),
        }
    };
    let end = Instant::now() + SWEEP;
    // Twice nobody, once up and once down: a process that starts another one just behind the
    // place where we look would be missed by one pass.
    let mut empty = 0;
    while empty < 2 {
        let found = signal_all(Some(Signal::KILL), empty == 1);
        empty = if found == 0 { empty + 1 } else { 0 };
        let _ = child.try_wait();
        if Instant::now() >= end {
            eprintln!("orchard leash: the check keeps starting processes");
            return Ok(LEFT_RUNNING);
        }
        if found > 0 {
            thread::sleep(TICK);
        }
    }
    Ok(code(status))
}

/// Without a sandbox, sweeping would end every program of the owner. So nothing starts without two
/// proofs that do not depend on each other. The system refuses to open `closed`, a folder of the
/// owner's that only the sandbox closes. And it refuses to signal the process around this one,
/// while this one is alone in here. The second alone could also be true for a user with a single
/// process.
fn confined(closed: &Path) -> io::Result<()> {
    // Missing rights and a missing folder give other errors.
    let refusal = fs::read_dir(closed).err().and_then(|e| e.raw_os_error());
    if refusal != Some(Errno::PERM.raw_os_error()) {
        return Err(io::Error::other(
            "this could read Orchard's private folder, so it is not in the sandbox for checks",
        ));
    }
    let outside = i32::try_from(parent_id()).ok().and_then(Pid::from_raw);
    let refused = |pid| test_kill_process(pid) == Err(Errno::PERM);
    if !outside.is_some_and(refused) {
        return Err(io::Error::other("this is not in a sandbox of its own"));
    }
    match signal_all(None, false) {
        0 => Ok(()),
        _ => Err(io::Error::other("something else is in this sandbox")),
    }
}

/// How many other processes this one is allowed to signal. Sends the signal to each, if any. One
/// by one, never to "all" at once: `confined` proved for one process that the system refuses.
fn signal_all(signal: Option<Signal>, down: bool) -> usize {
    let own = getpid();
    let reach = |id: &i32| {
        let id = if down { LAST_ID + 2 - id } else { *id };
        let Some(pid) = Pid::from_raw(id).filter(|pid| *pid != own) else {
            return false;
        };
        match signal {
            Some(signal) => is_there(pid) && kill_process(pid, signal).is_ok(),
            None => stays_in_reach(pid, || test_kill_process(pid).is_ok()),
        }
    };
    (2..=LAST_ID).filter(reach).count()
}

/// Anyone may signal a process that has ended and was not collected yet. It is in no group any
/// more. Asked before a signal, because the signal can end it at once.
fn is_there(pid: Pid) -> bool {
    getpgid(Some(pid)).is_ok()
}

/// Asked again after the test, because a process of somebody else can end between the two. Then
/// the system allows the signal, and it would look like one in this sandbox.
fn stays_in_reach(pid: Pid, allowed: impl FnOnce() -> bool) -> bool {
    is_there(pid) && allowed() && is_there(pid)
}

#[cfg(test)]
mod tests {
    use rustix::process::{WaitId, WaitIdOptions, waitid};

    use super::*;

    #[test]
    fn a_process_that_ends_while_it_is_asked_about_is_not_in_reach() {
        let start = || spawning(Command::new("/bin/sleep").arg("60")).unwrap();
        let (mut stays, mut ends) = (start(), start());
        let pid = Pid::from_child(&stays);
        assert!(stays_in_reach(pid, || test_kill_process(pid).is_ok()));
        let pid = Pid::from_child(&ends);
        let mut allowed = false;
        let reached = stays_in_reach(pid, || {
            kill_process(pid, Signal::KILL).unwrap();
            // Over, but not collected.
            let over = WaitIdOptions::EXITED | WaitIdOptions::NOWAIT;
            waitid(WaitId::Pid(pid), over).unwrap();
            allowed = test_kill_process(pid).is_ok();
            allowed
        });
        ends.wait().unwrap();
        stays.kill().unwrap();
        stays.wait().unwrap();
        assert!(allowed, "The system allows it by then");
        assert!(!reached);
    }
}
