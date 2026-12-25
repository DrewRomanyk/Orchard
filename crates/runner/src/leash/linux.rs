//! The inner half is the first process of a room with its own process IDs. When it ends, the kernel
//! ends every other one there, before anyone outside can see that it ended. So nothing is searched
//! for, and nothing can hide.

use std::{
    env, fs,
    io::{self, PipeWriter, Read},
    os::{
        fd::{AsFd, AsRawFd, OwnedFd},
        unix::{fs::OpenOptionsExt, process::ExitStatusExt},
    },
    path::{Path, PathBuf},
    process::{Child, Command, ExitStatus},
    thread,
};

use rustix::{
    event::{PollFd, PollFlags, poll},
    io::{FdFlags, fcntl_dupfd_cloexec, fcntl_setfd},
    process::{
        Pid, Resource, Rlimit, Signal, WaitOptions, getpid, getrlimit,
        set_parent_process_death_signal, setrlimit, wait,
    },
};

use super::{Stop, TICK, code};
use crate::{
    group::{Table, spawning},
    sandbox::{Id, id},
    way_in::Inside as WayIn,
};

/// Bubblewrap waits outside for the first process of the room.
pub(super) fn inner(child: &Child) -> Option<Pid> {
    let inner = Table::read().ok()?.child_of(child.id())?;
    Pid::from_raw(inner.cast_signed())
}

/// Names the open file that tells the inner half whether this one is still there.
pub(crate) const LEASH_END: &str = "ORCHARD_LEASH_END";

/// The end of a pipe that only the outer half has. The kernel closes it with that one, however it
/// ends.
pub(crate) struct Held {
    _alive: PipeWriter,
    _end: OwnedFd,
}

/// Lets the inner half see when this one is gone, and sets what it cannot set itself.
pub(crate) fn hold(command: &mut Command) -> io::Result<Held> {
    without_copies_of_memory()?;
    lifeline(command)
}

/// Only the first of these.
pub(crate) fn lifeline(command: &mut Command) -> io::Result<Held> {
    let (end, alive) = io::pipe()?;
    // Above the numbers that a shell uses for itself, and the 9 of the filter.
    let end = fcntl_dupfd_cloexec(&end, 10)?;
    fcntl_setfd(&end, FdFlags::empty())?;
    command.env(LEASH_END, end.as_raw_fd().to_string());
    Ok(Held {
        _alive: alive,
        _end: end,
    })
}

/// Set outside, because the filter for system calls keeps a check from changing it.
///
/// Most systems hand the memory of a program that crashes to a program outside of the room, which
/// keeps it. Only a limit of exactly 1 byte stops that. With 0 it still starts, see `core(5)`.
/// Where the owner's system already insists on 0, nobody without its rights can raise it, and that
/// is what stays.
fn without_copies_of_memory() -> io::Result<()> {
    let most = getrlimit(Resource::Core).maximum;
    let least = Some(most.map_or(1, |most| most.min(1)));
    let limit = Rlimit {
        current: least,
        maximum: least,
    };
    Ok(setrlimit(Resource::Core, limit)?)
}

/// The folder that has to be closed, those the room was made of, the program and its arguments.
pub(super) fn inside(args: &[String]) -> io::Result<u8> {
    let [closed, folders, program, args @ ..] = args else {
        return Err(io::Error::other("Orchard starts this itself"));
    };
    // Bubblewrap asked for this too, but the kernel forgets it when AppArmor gives a program other
    // rules at its start, as on Ubuntu. Then a check outlived a leash that was ended by force.
    set_parent_process_death_signal(Some(Signal::KILL))?;
    let stop = Stop::new(false)?;
    confined(Path::new(closed), &serde_json::from_str::<Vec<_>>(folders)?)?;
    // The signal says nothing about a leash that had already ended before, and the first process
    // of a room never sees a parent.
    let mut leash = Leash::find()?;
    let mut over = || stop.now() || leash.is_gone();
    if over() {
        return Ok(code(None));
    }
    // Its own open files are not for the check.
    close_fds::set_fds_cloexec(3, &[]);
    let mut command = Command::new(program);
    command.args(args).env_remove(LEASH_END);
    if let Some(way_in) = WayIn::find()? {
        way_in.give(&mut command)?;
    }
    let child = spawning(&mut command)?;
    let check = Pid::from_child(&child);
    let status = loop {
        // First, because there can always be one more to collect.
        if over() {
            break None;
        }
        // Collects every process that lost its parent, too. Nobody else in here would.
        match wait(WaitOptions::NOHANG)? {
            Some((id, status)) if id == check => break Some(status.as_raw()),
            Some(_) => {}
            None => thread::sleep(TICK),
        }
    };
    Ok(code(status.map(ExitStatus::from_raw)))
}

/// The other end of what [`hold`] made.
pub(crate) struct Leash(fs::File);

impl Leash {
    pub(crate) fn find() -> io::Result<Self> {
        let missing = || io::Error::other("Orchard starts this itself");
        let end: u32 = env::var(LEASH_END)
            .ok()
            .and_then(|end| end.parse().ok())
            .ok_or_else(missing)?;
        let end = fs::OpenOptions::new()
            .read(true)
            .custom_flags(libc::O_NONBLOCK)
            .open(format!("/proc/self/fd/{end}"))?;
        Ok(Self(end))
    }

    /// Nobody ever writes into it. So there is nothing yet, or it has ended.
    pub(crate) fn is_gone(&mut self) -> bool {
        let read = self.0.read(&mut [0]);
        !read.is_err_and(|error| error.kind() == io::ErrorKind::WouldBlock)
    }

    /// Comes back once it is gone.
    pub(crate) fn wait(mut self) {
        while !self.is_gone() {
            let mut end = [PollFd::from_borrowed_fd(self.0.as_fd(), PollFlags::IN)];
            if poll(&mut end, None).is_err() {
                thread::sleep(TICK);
            }
        }
    }
}

/// Outside its room this would start the check with all of the owner's rights. So it does not rely
/// on what it was started with, and looks.
fn confined(closed: &Path, folders: &[(PathBuf, Id)]) -> io::Result<()> {
    let refuse = |why: &str| Err(io::Error::other(why));
    if getpid() != Pid::INIT {
        return refuse("this is not in a sandbox of its own");
    }
    if fs::read_dir(closed).is_ok() {
        return refuse(
            "this could read Orchard's private folder, so it is not in the sandbox for checks",
        );
    }
    for (folder, before) in folders {
        let now = fs::symlink_metadata(folder).ok();
        if now.map(|facts| id(&facts)).as_ref() != Some(before) {
            return refuse("a folder of this check was exchanged while the sandbox was built");
        }
    }
    Ok(())
}
