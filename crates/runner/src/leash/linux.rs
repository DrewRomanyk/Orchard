//! The inner half is the first process of a room with its own process IDs. When it ends, the kernel
//! ends every other one there, before anyone outside can see that it ended. So nothing is searched
//! for, and nothing can hide.

use std::{
    fs, io,
    os::unix::process::ExitStatusExt,
    path::{Path, PathBuf},
    process::{Child, Command, ExitStatus},
    thread,
};

use rustix::process::{
    Pid, Resource, Rlimit, Signal, WaitOptions, getpid, getrlimit, set_parent_process_death_signal,
    setrlimit, wait,
};

use super::{Stop, TICK, code};
use crate::{
    group::{Table, spawning},
    sandbox::id,
};

/// Bubblewrap waits outside for the first process of the room.
pub(super) fn inner(child: &Child) -> Option<Pid> {
    let inner = Table::read().ok()?.child_of(child.id())?;
    Pid::from_raw(inner.cast_signed())
}

/// Set outside, because the filter for system calls keeps a check from changing it.
///
/// Most systems hand the memory of a program that crashes to a program outside of the room, which
/// keeps it. Only a limit of exactly 1 byte stops that. With 0 it still starts, see `core(5)`.
/// Where the owner's system already insists on 0, nobody without its rights can raise it, and that
/// is what stays.
pub(super) fn prepare() -> io::Result<()> {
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
    let child = spawning(Command::new(program).args(args))?;
    let check = Pid::from_child(&child);
    let status = loop {
        // Collects every process that lost its parent, too. Nobody else in here would.
        match wait(WaitOptions::NOHANG)? {
            Some((id, status)) if id == check => break Some(status.as_raw()),
            Some(_) => {}
            None if stop.now() => break None,
            None => thread::sleep(TICK),
        }
    };
    Ok(code(status.map(ExitStatus::from_raw)))
}

/// Outside its room this would start the check with all of the owner's rights. So it does not rely
/// on what it was started with, and looks.
fn confined(closed: &Path, folders: &[(PathBuf, (u64, u64))]) -> io::Result<()> {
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
        if id(folder).ok().as_ref() != Some(before) {
            return refuse("a folder of this check was exchanged while the sandbox was built");
        }
    }
    Ok(())
}
