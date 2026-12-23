//! Speaks the contract with a separate program.

use std::{
    ffi::OsString,
    fs,
    io::{self, Read, Write},
    os::{
        fd::{AsFd, BorrowedFd},
        unix::{fs::MetadataExt, process::CommandExt},
    },
    path::{Path, PathBuf},
    process::{Child, Command, ExitStatus, Stdio},
    time::Duration,
};

use rustix::{
    event::{PollFd, PollFlags, Timespec, poll},
    fs::{OFlags, fcntl_getfl, fcntl_setfl},
    io::Errno,
    process::{Pid, Signal, WaitId, WaitIdOptions, geteuid, kill_process_group, waitid},
};

use super::{Answer, Ask, LONGEST_LINE, Limit, NoAnswer, Request};
use crate::{group::spawning, text::plain};

/// How long it takes at most to notice that a call was given up or that its program ended.
const TICK: Duration = Duration::from_millis(20);
/// Names `Bridge::data` to the program.
const DATA: &str = "ORCHARD_PLUGIN_DATA";
/// How much of the end of standard error is kept.
const LOG: usize = 2000;

/// A runner that is a program of its own. It is started anew for each call, so calls never wait
/// behind each other, and when one is over nothing in its process group can still act.
///
/// Whoever holds it trusts the files behind `command`. So no worker may write to a plugin's folder,
/// and the Host makes a new one of these before each call, from what the plugin's folder says then.
#[derive(Debug, Clone)]
pub struct Bridge {
    /// The program with its arguments, never a shell string.
    pub command: Vec<OsString>,
    pub folder: PathBuf,
    /// All of its environment, beside the folder below. Nothing is inherited.
    pub env: Vec<(String, String)>,
    /// The plugin's own folder for good. It can hold a sign-in, so nothing starts if somebody else
    /// can open it, or if it is not really there.
    pub data: PathBuf,
}

impl Ask for Bridge {
    fn ask(&self, request: &Request, limit: &Limit) -> Result<Answer, NoAnswer> {
        let unreadable = |why: &str| NoAnswer::Unreadable(why.into());
        let mut line = serde_json::to_vec(request).map_err(|e| unreadable(&e.to_string()))?;
        line.push(b'\n');
        let mut call = Call::start(self).map_err(|error| died(&error.to_string(), &[]))?;
        let (said, status) = call.run(&line, limit)?;
        let ended = status.map_err(|error| died(&error.to_string(), &call.log))?;
        // Also after an answer, because nobody knows what it still wanted to do.
        if !ended.success() {
            return Err(died(&format!("It ended with {ended}."), &call.log));
        }
        match said.iter().position(|byte| *byte == b'\n') {
            Some(end) if end + 1 == said.len() => Answer::read(&said[..end]),
            Some(_) => Err(unreadable("It wrote more than one line")),
            None if said.is_empty() => Err(died("It ended without an answer.", &call.log)),
            None => Err(unreadable("Its line has no end")),
        }
    }
}

/// What the program wrote comes last, in one line and named as that. So nobody takes a part of it
/// for Orchard's words.
fn died(why: &str, log: &[u8]) -> NoAnswer {
    let log = plain(log, LOG);
    let log: Vec<_> = log.split_whitespace().collect();
    NoAnswer::Died(match &*log.join(" ") {
        "" => why.into(),
        log => format!("{why} It wrote: {log}"),
    })
}

/// The program of one call, with everything it started in its group. Dropping it ends all of that.
struct Call {
    child: Child,
    /// Its status was collected, so its number can belong to somebody else by now.
    collected: bool,
    log: Vec<u8>,
}

impl Drop for Call {
    fn drop(&mut self) {
        if !self.collected {
            let _ = self.end();
        }
    }
}

impl Call {
    fn start(bridge: &Bridge) -> io::Result<Self> {
        let (program, args) = bridge
            .command
            .split_first()
            .ok_or_else(|| io::Error::other("It names no program."))?;
        check_data(&bridge.data)?;
        let child = spawning(
            Command::new(program)
                .args(args)
                .current_dir(&bridge.folder)
                .env_clear()
                .envs(bridge.env.iter().map(|(name, value)| (name, value)))
                .env(DATA, &bridge.data)
                .process_group(0)
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .stderr(Stdio::piped()),
        )?;
        Ok(Self {
            child,
            collected: false,
            log: vec![],
        })
    }

    /// Everything it wrote until it ended, and how that was.
    fn run(
        &mut self,
        mut request: &[u8],
        limit: &Limit,
    ) -> Result<(Vec<u8>, io::Result<ExitStatus>), NoAnswer> {
        let mut input = open(self.child.stdin.take());
        let mut output = open(self.child.stdout.take());
        let mut log = open(self.child.stderr.take());
        let mut said = vec![];
        loop {
            if limit.is_over() {
                return Err(NoAnswer::TimeUp);
            }
            // Asked before the last look at its output, so nothing that it wrote is missed.
            let ended = self.has_ended();
            if ended {
                // Else what it left could go on writing, and there would never be a last look.
                self.end_group();
            }
            let news = take(&mut output, &mut said) | take(&mut log, &mut self.log);
            if said.len() > LONGEST_LINE + 1 {
                return Err(NoAnswer::Unreadable("The line is too long".into()));
            }
            let extra = self.log.len().saturating_sub(LOG);
            self.log.drain(..extra);
            // A program that does not read its request still has to answer something that fits.
            if let Some(pipe) = &mut input {
                match pipe.write(request) {
                    Ok(written) => request = &request[written..],
                    Err(error) if waits(&error) => {}
                    Err(_) => request = &[],
                }
                if request.is_empty() {
                    input = None;
                }
            }
            if ended && !news {
                return Ok((said, self.end()));
            }
            if !news {
                let writes = input.as_ref().map(|pipe| (pipe.as_fd(), PollFlags::OUT));
                let reads = output.as_ref().map(|pipe| (pipe.as_fd(), PollFlags::IN));
                let logs = log.as_ref().map(|pipe| (pipe.as_fd(), PollFlags::IN));
                rest([writes, reads, logs].into_iter().flatten(), limit);
            }
        }
    }

    /// Does not collect its status, so nobody else can get its number meanwhile.
    fn has_ended(&self) -> bool {
        let look = WaitIdOptions::EXITED | WaitIdOptions::NOHANG | WaitIdOptions::NOWAIT;
        let found = waitid(WaitId::Pid(Pid::from_child(&self.child)), look);
        !matches!(found, Ok(None) | Err(Errno::INTR))
    }

    /// Ends all of it for good. Its number is only safe to signal until its status is collected.
    fn end(&mut self) -> io::Result<ExitStatus> {
        self.end_group();
        // It can have left its group, and then the wait would have no end.
        let _ = self.child.kill();
        self.collected = true;
        self.child.wait()
    }

    /// Fails if nothing but the ended program is left.
    fn end_group(&self) {
        let _ = kill_process_group(Pid::from_child(&self.child), Signal::KILL);
    }
}

/// A folder at its full path without links, that only the owner's account can open.
fn check_data(folder: &Path) -> io::Result<()> {
    let about = fs::symlink_metadata(folder)?;
    let plain = about.is_dir() && folder.is_absolute() && folder.canonicalize()? == folder;
    let own = about.uid() == geteuid().as_raw() && about.mode() & 0o077 == 0;
    match plain && own {
        true => Ok(()),
        false => Err(io::Error::other(
            "The plugin's folder is a link, or others can open it.",
        )),
    }
}

/// Its reads and writes never wait. If that cannot be set, it counts as closed.
fn open<T: AsFd>(pipe: Option<T>) -> Option<T> {
    pipe.filter(|pipe| {
        let flags = fcntl_getfl(pipe).unwrap_or(OFlags::empty());
        fcntl_setfl(pipe, flags | OFlags::NONBLOCK).is_ok()
    })
}

fn waits(error: &io::Error) -> bool {
    matches!(
        error.kind(),
        io::ErrorKind::WouldBlock | io::ErrorKind::Interrupted
    )
}

/// Whether something came. A pipe that ended is dropped.
fn take(pipe: &mut Option<impl Read>, into: &mut Vec<u8>) -> bool {
    let mut buffer = [0; 64 * 1024];
    match pipe.as_mut().map(|pipe| pipe.read(&mut buffer)) {
        Some(Ok(count @ 1..)) => {
            into.extend_from_slice(&buffer[..count]);
            true
        }
        Some(Err(error)) if waits(&error) => false,
        _ => {
            *pipe = None;
            false
        }
    }
}

/// Until a pipe is ready, and never long.
fn rest<'a>(pipes: impl Iterator<Item = (BorrowedFd<'a>, PollFlags)>, limit: &Limit) {
    let mut pipes: Vec<_> = pipes
        .map(|(pipe, ready)| PollFd::from_borrowed_fd(pipe, ready))
        .collect();
    if pipes.is_empty() {
        limit.pause(TICK);
        return;
    }
    let time = Timespec {
        tv_sec: 0,
        tv_nsec: TICK.min(limit.left()).subsec_nanos().into(),
    };
    let _ = poll(&mut pipes, Some(&time));
}
