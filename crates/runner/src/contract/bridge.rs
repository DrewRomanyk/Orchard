//! Speaks the contract with a separate program.

use std::{
    ffi::OsString,
    fs::{self, OpenOptions},
    io::{self, Read, Write},
    os::{
        fd::{AsFd, BorrowedFd},
        unix::{
            fs::{MetadataExt, OpenOptionsExt},
            process::CommandExt,
        },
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
/// In that folder: what the last call that failed wrote for people. It can hold a secret, so only
/// this file has it.
const LAST_ERROR: &str = "last-error.txt";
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
        let mut call =
            Call::start(self).map_err(|error| NoAnswer::NotStarted(error.to_string()))?;
        let (said, status) = call.run(&line, limit)?;
        let ended = status.map_err(|error| NoAnswer::Died(error.to_string()))?;
        // Also after an answer, because nobody knows what it still wanted to do.
        if !ended.success() {
            return Err(NoAnswer::Died(
                self.keeps(&call.log, format!("It ended with {ended}.")),
            ));
        }
        match said.iter().position(|byte| *byte == b'\n') {
            Some(end) if end + 1 == said.len() => match Answer::read(&said[..end]) {
                // The reason can quote the line, and that is none of the fields that may be shown.
                Err(NoAnswer::Unreadable(why)) => {
                    let what = "The line does not fit the contract.".into();
                    Err(NoAnswer::Unreadable(self.keeps(why.as_bytes(), what)))
                }
                answer => answer,
            },
            Some(_) => {
                let what = "It wrote more than one line.".into();
                Err(NoAnswer::Unreadable(self.keeps(&call.log, what)))
            }
            None if said.is_empty() => {
                let what = "It ended without an answer.".into();
                Err(NoAnswer::Died(self.keeps(&call.log, what)))
            }
            None => {
                let what = "Its line has no end.".into();
                Err(NoAnswer::Unreadable(self.keeps(&call.log, what)))
            }
        }
    }
}

impl Bridge {
    /// Keeps `why` for people beside the plugin's sign-in, and says after `what` where it is.
    /// Nothing in it steers the terminal that shows it.
    fn keeps(&self, why: &[u8], what: String) -> String {
        let place = self.data.join(LAST_ERROR);
        // Never through a link, and never into a file that others can already read.
        let _ = fs::remove_file(&place);
        let kept = (OpenOptions::new().write(true).create_new(true).mode(0o600))
            .open(&place)
            .and_then(|mut file| file.write_all(plain(why, LOG).as_bytes()));
        match kept {
            Ok(()) if !why.is_empty() => {
                format!("{what} Why can be in {}.", place.display())
            }
            _ => what,
        }
    }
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
