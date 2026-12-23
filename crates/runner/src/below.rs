//! Everything below a guard, on Linux. The guard takes in whatever detaches from an agent, so that
//! nothing gets away from it by losing its parent. It ends only when the system says that it has no
//! child left. A file says so for as long as that is not the case, also to a Host that started
//! again.
//!
//! If somebody ends the guard itself by force, what it had taken in goes to the next process above
//! that takes in others, usually the first one. Then nobody can tell for sure any more, and
//! [`after_guard`] names what may belong to the run without touching it.

use std::{
    fs,
    io::{self, BufRead},
    path::Path,
    process::ExitCode,
    sync::{
        Arc, Mutex, PoisonError,
        atomic::{AtomicBool, Ordering},
    },
    thread,
    time::{Duration, Instant},
};

use rustix::{
    io::Errno,
    process::{
        Pid, Signal, WaitOptions, WaitStatus, child_subreaper, getpid, kill_process,
        set_child_subreaper,
    },
};
use serde::{Deserialize, Serialize};

use crate::{
    group::{Recorded, Seen, State, Stopped, Table, stop_recorded},
    guard::{GRACE, start},
    run::Launch,
};

/// How long what an agent left running gets to end by itself.
const LEFTOVER_GRACE: Duration = Duration::from_secs(2);
/// How much longer than the agent's own time the Host waits for a guard. The guard goes on after
/// that, so the Host can ask again.
pub(crate) const PATIENCE: Duration = Duration::from_secs(10);
const TICK: Duration = Duration::from_millis(50);
/// How often the Host has to see nothing after a guard was killed.
const LOOKS: usize = 3;
/// Between two tries to end something by force.
const QUICK: Duration = Duration::from_millis(10);

/// Written before the agent starts, and removed when nothing is left below the guard. Removing
/// needs no space on a full disk.
#[derive(Serialize, Deserialize)]
pub(crate) struct Record {
    /// What stood above the guard. One of these takes over if the guard is ended by force.
    above: Vec<u32>,
    /// The agent's exit code, if it has ended but something that it left has not.
    pub agent: Option<u8>,
}

impl Record {
    fn write(&self, path: &Path) -> io::Result<()> {
        let new = path.with_extension("new");
        fs::write(&new, serde_json::to_vec(self)?)?;
        fs::rename(new, path)
    }

    /// `None` if nothing was started, or nothing is left.
    pub fn read(path: &Path) -> io::Result<Option<Self>> {
        match fs::read(path) {
            Ok(bytes) => Ok(Some(serde_json::from_slice(&bytes)?)),
            Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
            Err(error) => Err(error),
        }
    }
}

/// The guard's whole work once the Host said go.
pub(crate) fn run(
    launch: &Launch,
    stdin: impl BufRead + Send + 'static,
    path: &Path,
) -> io::Result<ExitCode> {
    // Before the agent exists, so there is no moment in which something could get away.
    set_child_subreaper(Some(getpid()))?;
    let mut record = Record {
        above: Table::read()?.above(std::process::id()),
        agent: None,
    };
    record.write(path)?;
    let code = start(launch).map(|agent| {
        let agent = Pid::from_child(&agent);
        let stop = Arc::new(Mutex::new(None));
        let gone = Arc::new(AtomicBool::new(false));
        let (told, ended) = (Arc::clone(&stop), Arc::clone(&gone));
        thread::spawn(move || obey(stdin, &told, agent, &ended));
        let code = wait_for(agent);
        gone.store(true, Ordering::SeqCst);
        if !nothing_is_left() {
            record.agent = Some(code);
            // Without it the Host only learns later that the agent has ended.
            let _ = record.write(path);
            clear(&stop);
        }
        ExitCode::from(code)
    });
    // If it stays, the Host looks around once more and may name a stranger, but misses nothing.
    let _ = fs::remove_file(path);
    code
}

/// Waits for the Host's word to stop, which says how many milliseconds the agent has. An end
/// without a word means that the Host is gone.
fn obey(mut stdin: impl BufRead, stop: &Mutex<Option<Instant>>, agent: Pid, gone: &AtomicBool) {
    let mut line = String::new();
    let _ = stdin.read_line(&mut line);
    let grace = line.trim().parse().map_or(GRACE, Duration::from_millis);
    let end = Instant::now() + grace;
    *stop.lock().unwrap_or_else(PoisonError::into_inner) = Some(end);
    for process in below() {
        signal(process.id, Signal::TERM);
    }
    while !gone.load(Ordering::SeqCst) {
        if Instant::now() >= end {
            // The rest is up to `clear`, which begins when the agent is gone.
            let _ = kill_process(agent, Signal::KILL);
        }
        thread::sleep(TICK);
    }
}

/// Collects whatever ends, until it is the agent. Returns its code, as shells do.
fn wait_for(agent: Pid) -> u8 {
    loop {
        match rustix::process::wait(WaitOptions::empty()) {
            Ok(Some((id, status))) if id == agent => return code(status),
            Err(Errno::CHILD) => return 1,
            _ => {}
        }
    }
}

fn code(status: WaitStatus) -> u8 {
    let signal = || 128 + status.terminating_signal().unwrap_or(0);
    u8::try_from(status.exit_status().unwrap_or_else(signal)).unwrap_or(1)
}

/// Ends everything below, however long it takes. A program that starts the next one and ends can be
/// faster than a look, so this goes on until the system says that there is none.
fn clear(stop: &Mutex<Option<Instant>>) {
    let gentle = Instant::now() + LEFTOVER_GRACE;
    let mut told: Vec<Seen> = Vec::new();
    while !nothing_is_left() {
        let end = *stop.lock().unwrap_or_else(PoisonError::into_inner);
        let force = Instant::now() >= end.unwrap_or(gentle);
        for process in below() {
            if force {
                signal(process.id, Signal::KILL);
            } else if !told.contains(&process) {
                signal(process.id, Signal::TERM);
                told.push(process);
            }
        }
        thread::sleep(if force { QUICK } else { TICK });
    }
}

/// Collects what has ended. As this process takes in whatever loses its parent, something can only
/// run below it as long as it has a child.
fn nothing_is_left() -> bool {
    loop {
        match rustix::process::wait(WaitOptions::NOHANG) {
            Err(Errno::CHILD) => return true,
            Ok(Some(_)) | Err(Errno::INTR) => {}
            Ok(None) | Err(_) => return false,
        }
    }
}

/// What can be seen below this process now. It may be more.
fn below() -> Vec<Seen> {
    Table::read().map_or(Vec::new(), |table| table.below(std::process::id()))
}

fn signal(id: u32, signal: Signal) {
    // One that is already gone is what we want. Whether any is left is always asked separately.
    if let Some(id) = Pid::from_raw(id.cast_signed()) {
        let _ = kill_process(id, signal);
    }
}

/// Waits for a guard that was told to stop, or that has no Host any more. Never ends it by force,
/// because only the guard can find everything. `true` once it has ended.
pub(crate) fn wait_for_guard(
    guard: u32,
    grace: Duration,
    mut ended: impl FnMut() -> io::Result<bool>,
) -> io::Result<bool> {
    let end = Instant::now() + grace + PATIENCE;
    while !ended()? {
        if Instant::now() >= end {
            return Ok(false);
        }
        // An agent could have made it stand still.
        signal(guard, Signal::CONT);
        thread::sleep(TICK);
    }
    Ok(true)
}

/// What is left while the guard still runs. It goes on with its work.
pub(crate) fn still_at_it(recorded: &Recorded) -> Stopped {
    let guard = Seen {
        id: recorded.group,
        started: recorded.started.clone(),
    };
    let mut known = Table::read().map_or(Vec::new(), |table| table.below(recorded.group));
    known.push(guard);
    Stopped {
        confirmed: false,
        left: known.iter().map(|process| process.id).collect(),
        known,
    }
}

/// What is left once the guard has ended. If it did not finish its work, `stop` ends what surely
/// belongs to it, and this names what may.
pub(crate) fn after_guard(
    recorded: &Recorded,
    path: &Path,
    stop: impl FnOnce() -> io::Result<Stopped>,
) -> io::Result<Stopped> {
    let record = Record::read(path)?;
    let mut stopped = stop()?;
    let Some(record) = record else {
        return Ok(stopped);
    };
    // The list is not read in one moment, so a program that goes on in another one can be missed.
    for look in 0..LOOKS {
        if look > 0 {
            thread::sleep(TICK);
        }
        let table = Table::read()?;
        if table.began_after(&recorded.started) {
            break;
        }
        let may = strangers(&table, &recorded.started, &record.above);
        let new = may.into_iter().filter(|id| !stopped.left.contains(id));
        let new: Vec<u32> = new.collect();
        stopped.left.extend(new);
        stopped.confirmed = stopped.left.is_empty();
        if !stopped.confirmed {
            break;
        }
    }
    Ok(stopped)
}

/// The guards that this Host started, to tell them from what it took in.
static GUARDS: Mutex<Vec<Seen>> = Mutex::new(Vec::new());

pub(crate) fn remember_guard(guard: &Recorded) {
    let mut guards = GUARDS.lock().unwrap_or_else(PoisonError::into_inner);
    guards.push(Seen {
        id: guard.group,
        started: guard.started.clone(),
    });
}

/// What may be left of a run, as far as the system tells.
fn strangers(table: &Table, started: &str, above: &[u32]) -> Vec<u32> {
    let own = std::process::id();
    // In a container the Host can be the first process. Then this comes to the Host itself. Its
    // other children, such as git, count as strangers for the moment that they run.
    let takes_in = own == 1 || !matches!(child_subreaper(), Ok(None));
    let mut guards = GUARDS.lock().unwrap_or_else(PoisonError::into_inner);
    guards.retain(|guard| table.started(guard.id) == Some(&guard.started));
    table.orphans_since(started, above, own, takes_in.then_some(&guards[..]))
}

/// See [`crate::stop_guarded`].
pub(crate) fn stop(
    recorded: &Recorded,
    path: &Path,
    known: &[Seen],
    grace: Duration,
) -> io::Result<Stopped> {
    let ended = || Ok(recorded.state()? != State::Running);
    if !wait_for_guard(recorded.group, grace, ended)? {
        return Ok(still_at_it(recorded));
    }
    after_guard(recorded, path, || stop_recorded(recorded, known, grace))
}
