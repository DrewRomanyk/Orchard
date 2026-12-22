//! What holds one check. Two small processes, both run by the `orchard` program through [`main`]
//! and put in place by [`crate::CheckRoom::leashed`].
//!
//! The one *inside* the sandbox starts the check. The sandbox lets a process signal only others in
//! the same sandbox, whatever group, parent or name they have by then. So when the check ends, it
//! tries every process ID and ends all that it can reach, until there is none.
//!
//! The one *around* the sandbox writes down what it sees below itself, for a restarted Host. It
//! ends the check when it is asked to stop or when the Host is gone.

use std::{
    fs, io,
    os::unix::process::{ExitStatusExt, parent_id},
    path::Path,
    process::{Child, Command, ExitCode, ExitStatus},
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
    thread,
    time::{Duration, Instant},
};

use rustix::{
    io::Errno,
    process::{Pid, Signal, getpgid, getpid, kill_process, test_kill_process},
};
use serde::{Deserialize, Serialize};
use signal_hook::consts::{SIGHUP, SIGINT, SIGTERM};

use crate::{
    group::{Recorded, Seen, Table, Tree, spawning},
    limits::limited,
};

const LOOK: Duration = Duration::from_millis(200);
const TICK: Duration = Duration::from_millis(20);
/// How long the inner one gets to end everything.
const SWEEP: Duration = Duration::from_secs(5);
/// macOS never gives out a higher process ID.
const LAST_ID: i32 = 99_999;

/// The exit code when something may still run. The result of the check counts for nothing then,
/// whatever it printed.
pub const LEFT_RUNNING: u8 = 76;

pub(crate) const INSIDE: &str = "inside";
pub(crate) const AROUND: &str = "around";
/// Like `AROUND`, for a system without a sandbox. There nothing can sweep.
pub(crate) const ALONE: &str = "alone";

/// What a restarted Host needs to find the processes of a check.
#[derive(Serialize, Deserialize)]
pub(crate) struct Record {
    pub leash: Recorded,
    pub seen: Vec<Seen>,
    /// When the computer started. After a restart nothing of the check can be left.
    pub boot: String,
    /// The leash finished its work and knows that nothing is left.
    pub clean: bool,
}

/// `args` come from [`crate::CheckRoom::leashed`], after the subcommand's own name.
pub fn main(args: &[String]) -> ExitCode {
    let held = match args {
        [half, closed, program, args @ ..] if half == INSIDE => {
            inside(Path::new(closed), program, args)
        }
        [half, record, program, args @ ..] if half == AROUND || half == ALONE => {
            around(Path::new(record), program, args, half == AROUND)
        }
        _ => Err(io::Error::other("Orchard starts this itself")),
    };
    match held {
        Ok(code) => ExitCode::from(code),
        Err(error) => {
            eprintln!("orchard leash: {error}");
            ExitCode::from(127)
        }
    }
}

/// Turns true when this process is asked to stop, or when what started it is gone.
struct Stop {
    asked: Arc<AtomicBool>,
    parent: u32,
}

impl Stop {
    fn new() -> io::Result<Self> {
        let asked = Arc::new(AtomicBool::new(false));
        for signal in [SIGTERM, SIGINT, SIGHUP] {
            signal_hook::flag::register(signal, Arc::clone(&asked))?;
        }
        let parent = parent_id();
        Ok(Self { asked, parent })
    }

    fn now(&self) -> bool {
        // An orphan gets another parent.
        self.asked.load(Ordering::SeqCst) || parent_id() != self.parent || self.parent == 1
    }
}

fn inside(closed: &Path, program: &str, args: &[String]) -> io::Result<u8> {
    let stop = Stop::new()?;
    confined(closed)?;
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
        // Anyone may signal a process that has ended and was not collected yet. It is in no group
        // any more. Asked first, because the signal can end it at once.
        getpgid(Some(pid)).is_ok()
            && match signal {
                Some(signal) => kill_process(pid, signal).is_ok(),
                None => test_kill_process(pid).is_ok(),
            }
    };
    (2..=LAST_ID).filter(reach).count()
}

fn around(file: &Path, program: &str, args: &[String], swept: bool) -> io::Result<u8> {
    let stop = Stop::new()?;
    let own = std::process::id();
    let table = Table::read()?;
    if table.group_of(own) != Some(own) {
        return Err(io::Error::other("it must lead a process group of its own"));
    }
    let started = table.started(own).unwrap_or_default().to_owned();
    let mut record = Record {
        leash: Recorded {
            group: own,
            started,
        },
        seen: Vec::new(),
        boot: boot(&table),
        clean: false,
    };
    // Before the check starts, so that a restarted Host always knows where to look.
    write(file, &record)?;
    let mut tree = Tree::new(own);
    let mut child = spawning(&mut limited(Path::new(program), args)?)?;
    let mut looked = Instant::now();
    let mut status = loop {
        if let Some(status) = child.try_wait()? {
            break Some(status);
        }
        if stop.now() {
            break None;
        }
        if looked.elapsed() >= LOOK {
            // A failed look, as when too many processes run, only delays noticing something.
            if let Ok(mut seen) = tree.look() {
                seen.retain(|process| process.id != own);
                seen.sort_unstable_by_key(|process| process.id);
                if seen != record.seen {
                    record.seen = seen;
                    write(file, &record)?;
                }
            }
            looked = Instant::now();
        }
        thread::sleep(TICK);
    };
    let ended = status.is_some();
    if status.is_none() && swept {
        status = ask(&mut child)?;
    }
    let left = tree.stop_others(&mut || {
        let _ = child.try_wait();
    });
    // Only the inner one can say that nothing is left, and only by ending on its own.
    let own_end = |status: ExitStatus| {
        let code = status.code();
        code.is_some() && code != Some(i32::from(LEFT_RUNNING))
    };
    let clean = !swept || status.is_some_and(own_end);
    let what = match left {
        Ok(left) if left.is_empty() && clean => None,
        Ok(left) if left.is_empty() => {
            Some("nobody could look for what the check left running".to_owned())
        }
        Ok(left) => {
            let count = left.len();
            record.seen = left;
            write(file, &record)?;
            Some(format!(
                "{count} processes of the check could not be stopped"
            ))
        }
        Err(error) => Some(format!("nobody knows what the check left running: {error}")),
    };
    if let Some(what) = what {
        eprintln!("orchard leash: {what}");
        return Ok(LEFT_RUNNING);
    }
    record.seen.clear();
    record.clean = true;
    write(file, &record)?;
    Ok(code(status.filter(|_| ended)))
}

/// The first process starts with the computer.
pub(crate) fn boot(table: &Table) -> String {
    table.started(1).unwrap_or_default().to_owned()
}

/// Lets the inner one sweep, which reaches more than any look from outside.
fn ask(inner: &mut Child) -> io::Result<Option<ExitStatus>> {
    let _ = kill_process(Pid::from_child(inner), Signal::TERM);
    let end = Instant::now() + SWEEP + Duration::from_secs(1);
    while Instant::now() < end {
        if let Some(status) = inner.try_wait()? {
            return Ok(Some(status));
        }
        thread::sleep(TICK);
    }
    Ok(None)
}

/// The program's own code. As shells do, 128 and more for one that was ended by a signal.
fn code(status: Option<ExitStatus>) -> u8 {
    let code = status.map_or(128 + SIGTERM, |status| {
        status
            .code()
            .unwrap_or_else(|| 128 + status.signal().unwrap_or(0))
    });
    u8::try_from(code).unwrap_or(1)
}

fn write(file: &Path, record: &Record) -> io::Result<()> {
    let new = file.with_extension("new");
    fs::write(&new, serde_json::to_vec(record)?)?;
    fs::rename(new, file)
}
