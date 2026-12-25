//! What holds one check. Two small processes, both run by the `orchard` program through [`main`]
//! and put in place by [`crate::CheckRoom::leashed`].
//!
//! The one *inside* the sandbox starts the check, and sees to it that nothing the check started
//! outlives it. How it does that depends on the system.
//!
//! The one *around* the sandbox writes down what it sees below itself, for a restarted Host. It
//! ends the check when it is asked to stop or when the Host is gone.

use std::{
    fs, io,
    os::unix::process::{ExitStatusExt, parent_id},
    path::Path,
    process::{Child, ExitCode, ExitStatus},
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
    thread,
    time::{Duration, Instant},
};

use rustix::process::{Signal, kill_process};
use serde::{Deserialize, Serialize};
use signal_hook::consts::{SIGHUP, SIGINT, SIGTERM};

use crate::{
    group::{Recorded, Seen, Table, Tree, spawning},
    limits::limited,
};

#[cfg(target_os = "linux")]
mod linux;
#[cfg(not(target_os = "linux"))]
mod mac;
#[cfg(target_os = "linux")]
use linux as system;
#[cfg(target_os = "linux")]
pub(crate) use linux::{LEASH_END, Leash, hold, lifeline};
#[cfg(not(target_os = "linux"))]
use mac as system;

const LOOK: Duration = Duration::from_millis(200);
const TICK: Duration = Duration::from_millis(20);
/// How long the inner one gets to end everything.
const SWEEP: Duration = Duration::from_secs(5);

/// The exit code when something may still run. The result of the check counts for nothing then,
/// whatever it printed.
pub const LEFT_RUNNING: u8 = 76;

pub(crate) const INSIDE: &str = "inside";
pub(crate) const AROUND: &str = "around";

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
        [half, args @ ..] if half == INSIDE => system::inside(args),
        [half, record, host, program, args @ ..] if half == AROUND => {
            around(Path::new(record), host == "1", program, args)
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
    /// An orphan gets another parent, often the first process there is.
    orphan: bool,
}

impl Stop {
    /// `first` if the first process is the one that may start this, as when Orchard is all that a
    /// container runs.
    fn new(first: bool) -> io::Result<Self> {
        let asked = Arc::new(AtomicBool::new(false));
        for signal in [SIGTERM, SIGINT, SIGHUP] {
            signal_hook::flag::register(signal, Arc::clone(&asked))?;
        }
        let parent = parent_id();
        Ok(Self {
            asked,
            parent,
            orphan: parent == 1 && !first,
        })
    }

    fn now(&self) -> bool {
        self.asked.load(Ordering::SeqCst) || self.orphan || parent_id() != self.parent
    }
}

fn around(file: &Path, first: bool, program: &str, args: &[String]) -> io::Result<u8> {
    let stop = Stop::new(first)?;
    // Whatever Orchard was started with, such as an open file of the owner, stays out.
    close_fds::set_fds_cloexec(3, &[]);
    // First of all, because it can refuse, and then there is nothing to write down.
    let mut command = limited(Path::new(program), args, false)?;
    let _held = system::hold(&mut command)?;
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
    let started = spawning(&mut command);
    // Without a record nobody has to look for anything.
    let mut child = started.or_else(|error| fs::remove_file(file).and(Err(error)))?;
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
    if status.is_none() {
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
    let clean = status.is_some_and(own_end);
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

pub(crate) fn boot(table: &Table) -> String {
    table.boot().to_owned()
}

/// Lets the inner one end the check, which reaches more than any look from outside. More than
/// once, because it does not listen before it has started.
fn ask(child: &mut Child) -> io::Result<Option<ExitStatus>> {
    let end = Instant::now() + SWEEP + Duration::from_secs(1);
    while Instant::now() < end {
        if let Some(status) = child.try_wait()? {
            return Ok(Some(status));
        }
        if let Some(inner) = system::inner(child) {
            let _ = kill_process(inner, Signal::TERM);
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
