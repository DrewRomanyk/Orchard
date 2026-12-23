//! One program and everything it starts, stopped together.

use std::{
    io,
    process::{Child, Command, ExitStatus},
    time::{Duration, Instant},
};

pub(crate) struct Group {
    pub child: Child,
    ended: bool,
    patience: Duration,
}

impl Group {
    /// `patience` is how long it gets to end after it was asked to.
    pub fn start(command: &mut Command, patience: Duration) -> io::Result<Self> {
        own_group(command);
        let child = command.spawn()?;
        Ok(Self {
            child,
            ended: false,
            patience,
        })
    }

    /// Stop whatever is left of the group, then collect the program's exit status. A program that
    /// still runs is asked first, because a wrapper may have to end processes that only it knows.
    /// `wait` is called again and again meanwhile. It has to read the output, or a program that
    /// writes would wait for a reader, and to take a moment if there is none.
    ///
    /// The order matters. Until its status is collected, no other process can get the
    /// program's ID, so this cannot stop a stranger.
    pub fn end(&mut self, wait: &mut dyn FnMut()) -> io::Result<ExitStatus> {
        if !self.ended {
            if !self.has_exited() {
                ask(&mut self.child);
                let end = Instant::now() + self.patience;
                while !self.has_exited() && Instant::now() < end {
                    wait();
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
        // Nobody holds the output any more, so writing to it fails instead of waiting.
        let _ = self.end(&mut || std::thread::sleep(Duration::from_millis(20)));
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
    use rustix::io::Errno;
    use rustix::process::{Pid, WaitId, WaitIdOptions, waitid};
    let look = WaitIdOptions::EXITED | WaitIdOptions::NOHANG | WaitIdOptions::NOWAIT;
    let found = waitid(WaitId::Pid(Pid::from_child(child)), look);
    !matches!(found, Ok(None) | Err(Errno::INTR))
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
