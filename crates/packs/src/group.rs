//! One program and everything it starts, stopped together.

use std::{
    io,
    process::{Child, Command, ExitStatus},
    thread,
    time::{Duration, Instant},
};

/// Longer than Orchard's leash takes at most to end what a check left running, which is 13 seconds
/// and the time to list processes.
const PATIENCE: Duration = Duration::from_secs(25);

pub(crate) struct Group {
    pub child: Child,
    ended: bool,
}

impl Group {
    pub fn start(command: &mut Command) -> io::Result<Self> {
        own_group(command);
        let child = command.spawn()?;
        Ok(Self {
            child,
            ended: false,
        })
    }

    /// Stop whatever is left of the group, then collect the program's exit status. A program that
    /// still runs is asked first, because a wrapper may have to end processes that only it knows.
    ///
    /// The order matters. Until its status is collected, no other process can get the
    /// program's ID, so this cannot stop a stranger.
    pub fn end(&mut self) -> io::Result<ExitStatus> {
        if !self.ended {
            if !self.has_exited() {
                ask(&mut self.child);
                let end = Instant::now() + PATIENCE;
                while !self.has_exited() && Instant::now() < end {
                    thread::sleep(Duration::from_millis(20));
                }
            }
            stop(&mut self.child);
            self.ended = true;
        }
        self.child.wait()
    }

    /// True once the program itself ended. Does not collect its status.
    pub fn has_exited(&mut self) -> bool {
        has_exited(&mut self.child)
    }
}

impl Drop for Group {
    fn drop(&mut self) {
        let _ = self.end();
    }
}

#[cfg(unix)]
fn own_group(command: &mut Command) {
    std::os::unix::process::CommandExt::process_group(command, 0);
}

#[cfg(unix)]
fn ask(child: &mut Child) {
    use rustix::process::{Pid, Signal, kill_process_group};
    let _ = kill_process_group(Pid::from_child(child), Signal::TERM);
}

#[cfg(unix)]
fn stop(child: &mut Child) {
    use rustix::process::{Pid, Signal, kill_process_group};
    // Fails if only the ended program is left, which is the usual case.
    let _ = kill_process_group(Pid::from_child(child), Signal::KILL);
}

#[cfg(unix)]
fn has_exited(child: &mut Child) -> bool {
    use rustix::process::{Pid, WaitId, WaitIdOptions, waitid};
    let look = WaitIdOptions::EXITED | WaitIdOptions::NOHANG | WaitIdOptions::NOWAIT;
    !matches!(waitid(WaitId::Pid(Pid::from_child(child)), look), Ok(None))
}

// `run` refuses to start anything on other systems. These only have to compile.
#[cfg(not(unix))]
fn own_group(_: &mut Command) {}

#[cfg(not(unix))]
fn ask(_: &mut Child) {}

#[cfg(not(unix))]
fn stop(child: &mut Child) {
    let _ = child.kill();
}

#[cfg(not(unix))]
fn has_exited(child: &mut Child) -> bool {
    !matches!(child.try_wait(), Ok(None))
}
