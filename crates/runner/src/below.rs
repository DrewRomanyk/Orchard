//! Everything below a guard, on Linux. The guard takes in whatever detaches from an agent, so that
//! nothing gets away from it by losing its parent. It ends only when the system says that it has no
//! child left. A file says so for as long as that is not the case, also to a Host that started
//! again.
//!
//! If somebody ends the guard itself by force, what it had taken in goes to the next process above
//! that takes in others, usually the first one. Then nobody can tell for sure any more, and
//! [`finish`] names what may belong to the run without touching it.

use std::{
    fs,
    io::{self, BufRead, Stdin, Write},
    os::fd::AsFd,
    path::Path,
    process::ExitCode,
    sync::{Mutex, PoisonError},
    thread,
    time::{Duration, Instant},
};

use rustix::{
    event::{PollFd, PollFlags, Timespec, poll},
    io::Errno,
    process::{
        Pid, Signal, WaitOptions, WaitStatus, child_subreaper, getpid, kill_process,
        set_child_subreaper, wait,
    },
};
use serde::{Deserialize, Serialize};

use crate::{
    group::{Recorded, Seen, State, Stopped, Table, stop_recorded},
    guard::{Around, GRACE, command, spawned},
    leash::hold,
    private::sync_folder_of,
    run::Launch,
};

/// How long what an agent left running gets to end by itself.
const LEFTOVER_GRACE: Duration = Duration::from_secs(2);
/// How much longer than the agent's own time the Host waits for a guard. The guard goes on after
/// that, so the Host can ask again.
const PATIENCE: Duration = Duration::from_secs(10);
const TICK: Duration = Duration::from_millis(50);
/// How often the Host has to see nothing after a guard was killed.
const LOOKS: usize = 3;
/// Between two tries to end something by force.
const QUICK: Duration = Duration::from_millis(10);
/// How often the guard asks for its own children before it looks at every process again.
const ASKS: usize = 20;

/// Written before the agent starts, and removed when nothing is left below the guard. Removing
/// needs no space on a full disk.
#[derive(Serialize, Deserialize)]
pub(crate) struct Record {
    /// What stood above the guard. One of these takes over if the guard is ended by force.
    above: Vec<u32>,
    /// The control groups of the guard, as Linux lists them. Whatever starts below it is in the same
    /// ones. `None` if nobody could read them.
    #[serde(default)]
    groups: Option<String>,
    /// The agent's exit code, if it has ended but something that it left has not.
    pub agent: Option<u8>,
}

impl Record {
    /// `lasting` is for after a power failure. A slow disk can take many seconds for that.
    fn write(&self, path: &Path, lasting: bool) -> io::Result<()> {
        let new = path.with_extension("new");
        let mut file = fs::File::create(&new)?;
        file.write_all(&serde_json::to_vec(self)?)?;
        if lasting {
            // Or the name could be there with nothing in it.
            file.sync_all()?;
        }
        fs::rename(new, path)?;
        if lasting {
            sync_folder_of(path)?;
        }
        Ok(())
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
    stdin: io::BufReader<Stdin>,
    path: &Path,
    around: Around,
) -> io::Result<ExitCode> {
    // Before the agent exists, so there is no moment in which something could get away.
    set_child_subreaper(Some(getpid()))?;
    let mut record = Record {
        above: Table::read()?.above(std::process::id()),
        groups: groups_of(Path::new("/proc/self")),
        agent: None,
    };
    record.write(path, true)?;
    let started = command(launch, around.counts_apart).and_then(|mut command| {
        // Bubblewrap ends with this guard only if it had got far enough to ask for that.
        let held = around.holds.then(|| hold(&mut command)).transpose()?;
        Ok((spawned(&mut command, launch)?, held))
    });
    let code = started.map(|(agent, _held)| {
        let ended = |code| {
            record.agent = Some(code);
            // Without it the Host only learns later that the agent has ended. Nothing waits here, or
            // what the agent left would go on meanwhile.
            let _ = record.write(path, false);
        };
        ExitCode::from(watch(Pid::from_child(&agent), stdin, ended))
    });
    // If it stays, the Host looks around once more and may name a stranger, but misses nothing.
    let _ = fs::remove_file(path);
    code
}

/// Collects whatever ends, and ends whatever is left once the agent has ended or the Host says so.
/// Comes back with the agent's code when the system says that nothing is left, however long that
/// takes: a program that starts the next one and ends can be faster than a look.
///
/// One thread does all of it, so nothing is collected between looking at a child and ending it.
fn watch(agent: Pid, mut stdin: io::BufReader<Stdin>, ended: impl FnOnce(u8)) -> u8 {
    let mut ended = Some(ended);
    let mut code = None;
    let mut word = Some(Vec::new());
    let mut force: Option<Instant> = None;
    let sooner = |force: Option<Instant>, grace| {
        let new = Instant::now() + grace;
        Some(force.map_or(new, |old| old.min(new)))
    };
    let mut told: Vec<Seen> = Vec::new();
    while !collect(agent, &mut code) {
        let forced = force.is_some_and(|force| Instant::now() >= force);
        let moment = if forced { QUICK } else { TICK };
        if let Some(code) = code
            && let Some(ended) = ended.take()
        {
            ended(code);
            force = sooner(force, LEFTOVER_GRACE);
        }
        match &mut word {
            Some(so_far) => {
                if let Some(grace) = heard(&mut stdin, so_far, moment) {
                    word = None;
                    force = sooner(force, grace);
                }
            }
            None => thread::sleep(moment),
        }
        if force.is_none() {
            continue;
        }
        if forced {
            for _ in 0..ASKS {
                for child in children() {
                    let _ = kill_process(child, Signal::KILL);
                }
            }
        }
        let Ok(table) = Table::read() else { continue };
        for process in table.below(std::process::id()) {
            if forced {
                process.signal_from(&table, Signal::KILL);
            } else if !told.contains(&process) {
                process.signal_from(&table, Signal::TERM);
                told.push(process);
            }
        }
    }
    code.unwrap_or(1)
}

/// This thread's own children, right now. A look at every process takes milliseconds, and the
/// newest comes last in it, so a program that starts the next one and ends is gone by then, always
/// if there are many others. This takes microseconds. Such a program has lost its parent, so this
/// process has taken it in.
///
/// Only for the thread that collects them: until then a child keeps its number, also after it has
/// ended. Empty if the system does not say (`CONFIG_PROC_CHILDREN`), and [`Table`] still finds
/// them.
fn children() -> Vec<Pid> {
    let list = fs::read_to_string("/proc/thread-self/children").unwrap_or_default();
    let ids = list.split_ascii_whitespace();
    ids.filter_map(|id| Pid::from_raw(id.parse().ok()?))
        .collect()
}

/// Collects what has ended. `true` if no child is left. As this process takes in whatever loses its
/// parent, nothing can run below it then.
fn collect(agent: Pid, code: &mut Option<u8>) -> bool {
    loop {
        match wait(WaitOptions::NOHANG) {
            Err(Errno::CHILD) => return true,
            Ok(Some((id, status))) if id == agent => *code = Some(code_of(status)),
            Ok(Some(_)) | Err(Errno::INTR) => {}
            Ok(None) | Err(_) => return false,
        }
    }
}

/// Waits a moment for the Host's word to stop, which says how many milliseconds the agent has. An
/// end without a word means that the Host is gone.
fn heard(
    stdin: &mut io::BufReader<Stdin>,
    word: &mut Vec<u8>,
    moment: Duration,
) -> Option<Duration> {
    if stdin.buffer().is_empty() {
        let mut one = [PollFd::from_borrowed_fd(
            stdin.get_ref().as_fd(),
            PollFlags::IN,
        )];
        let moment = Timespec {
            tv_sec: 0,
            tv_nsec: moment.subsec_nanos().into(),
        };
        match poll(&mut one, Some(&moment)) {
            Ok(0) | Err(Errno::INTR) => return None,
            Ok(_) | Err(_) => {}
        }
    }
    let read = stdin.fill_buf().map_or(0, |new| {
        word.extend(new);
        new.len()
    });
    stdin.consume(read);
    if read > 0 && !word.contains(&b'\n') {
        return None;
    }
    let word = String::from_utf8_lossy(word);
    Some(word.trim().parse().map_or(GRACE, Duration::from_millis))
}

fn code_of(status: WaitStatus) -> u8 {
    let signal = || 128 + status.terminating_signal().unwrap_or(0);
    u8::try_from(status.exit_status().unwrap_or_else(signal)).unwrap_or(1)
}

/// Waits for a guard that was told to stop, or that has no Host any more, and says what is left.
///
/// Nobody else ends the guard by force, because only the guard can find everything. An agent can
/// keep it from working. So once the time is over, this also ends what runs below it.
///
/// If the guard was ended by force, `stop` ends what surely belongs to it, and this names what may.
pub(crate) fn finish(
    recorded: &Recorded,
    path: &Path,
    grace: Duration,
    meanwhile: &mut dyn FnMut(),
    ended: impl Fn() -> io::Result<bool>,
    stop: impl FnOnce(&mut dyn FnMut()) -> io::Result<Stopped>,
) -> io::Result<Stopped> {
    let force = Instant::now() + grace;
    while !ended()? {
        meanwhile();
        let mut known = match Instant::now() >= force {
            true => Table::read()?.below_guard(recorded),
            false => vec![],
        };
        for process in &known {
            process.signal(Signal::KILL);
        }
        let guard = recorded.guard();
        guard.signal(Signal::CONT);
        if Instant::now() >= force + PATIENCE {
            known.push(guard);
            return Ok(Stopped::left(known));
        }
        thread::sleep(TICK);
    }
    // Nothing is left from before the computer started, whatever became of the record.
    if Table::read().is_ok_and(|table| table.began_after(&recorded.started)) {
        return Ok(Stopped::left(vec![]));
    }
    let Some(record) = Record::read(path)? else {
        // The guard has seen to it, or never started anything. Its number can be a stranger's now.
        return Ok(Stopped::left(vec![]));
    };
    let mut stopped = stop(meanwhile)?;
    // The list is not read in one moment, so a program that goes on in another one can be missed.
    for _ in 0..LOOKS {
        let Ok(table) = Table::read() else {
            // What is known must not get lost.
            stopped.confirmed = false;
            break;
        };
        if table.began_after(&recorded.started) {
            break;
        }
        let mut may = strangers(&table, &recorded.started, &record.above);
        may.retain(|id| !stopped.left.contains(id) && !is_elsewhere(&record, *id));
        stopped.left.extend(may);
        stopped.confirmed &= stopped.left.is_empty() && !table.is_incomplete();
        if !stopped.confirmed {
            break;
        }
        thread::sleep(TICK);
    }
    Ok(stopped)
}

fn groups_of(process: &Path) -> Option<String> {
    let groups = fs::read_to_string(process.join("cgroup")).ok()?;
    (!groups.is_empty()).then_some(groups)
}

/// Whether a process is in another control group than the guard was. A desktop gives each program
/// that the owner opens one of its own. If nobody can read either of them, it is not elsewhere.
///
/// Known limit: a program can move itself to another one that the owner may write to.
fn is_elsewhere(record: &Record, id: u32) -> bool {
    let its = groups_of(Path::new(&format!("/proc/{id}")));
    record.groups.is_some() && its.is_some() && its != record.groups
}

/// Whether this process gets what loses its parent. In a container the Host can be the first one.
fn takes_in() -> bool {
    std::process::id() == 1 || !matches!(child_subreaper(), Ok(None))
}

/// The guards of a Host that takes in others, to tell them from those.
static GUARDS: Mutex<Vec<Seen>> = Mutex::new(Vec::new());

pub(crate) fn remember_guard(guard: &Recorded) {
    if takes_in() {
        let mut guards = GUARDS.lock().unwrap_or_else(PoisonError::into_inner);
        guards.push(guard.guard());
    }
}

/// What may be left of a run, as far as the system tells. If the Host takes in others, its own
/// children that are no guards, such as git, count too for the moment that they run.
fn strangers(table: &Table, started: &str, above: &[u32]) -> Vec<u32> {
    let mut guards = GUARDS.lock().unwrap_or_else(PoisonError::into_inner);
    guards.retain(|guard| table.started(guard.id) == Some(&guard.started));
    let children = takes_in().then_some(&guards[..]);
    table.orphans_since(started, above, std::process::id(), children)
}

/// See [`crate::stop_guarded`].
pub(crate) fn stop(
    recorded: &Recorded,
    path: &Path,
    known: &[Seen],
    grace: Duration,
) -> io::Result<Stopped> {
    let ended = || Ok(recorded.state()? != State::Running);
    let stop = |_: &mut dyn FnMut()| stop_recorded(recorded, known, grace);
    finish(recorded, path, grace, &mut || {}, ended, stop)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_another_control_group_that_can_be_read_is_elsewhere() {
        let own = std::process::id();
        let elsewhere = |groups: Option<&str>, id| {
            let groups = groups.map(str::to_owned);
            let record = Record {
                above: vec![],
                groups,
                agent: None,
            };
            is_elsewhere(&record, id)
        };
        let here = groups_of(Path::new("/proc/self")).unwrap();
        assert!(!elsewhere(Some(&here), own));
        assert!(elsewhere(Some("0::/user.slice/an-app.scope\n"), own));
        assert!(!elsewhere(None, own));
        // No process ever has this number.
        assert!(!elsewhere(Some(&here), u32::MAX));
        // What an earlier Orchard wrote.
        let old: Record = serde_json::from_str(r#"{"above":[1],"agent":null}"#).unwrap();
        assert_eq!(old.groups, None);
    }

    #[test]
    fn a_guard_that_finished_leaves_nothing_to_stop() {
        let recorded = Recorded {
            group: std::process::id(),
            started: "another".into(),
        };
        let missing = Path::new("/does/not/exist");
        let never = |_: &mut dyn FnMut()| panic!("this could reach a stranger");
        let stopped = finish(&recorded, missing, GRACE, &mut || {}, || Ok(true), never).unwrap();
        assert_eq!(stopped, Stopped::left(vec![]));
        assert!(stopped.confirmed);
    }

    #[test]
    fn a_guard_that_nobody_can_ask_about_did_not_finish() {
        let recorded = Recorded {
            group: std::process::id(),
            started: "another".into(),
        };
        let missing = Path::new("/does/not/exist");
        let never = |_: &mut dyn FnMut()| panic!("nobody knows whether it ended");
        // No process is its own child, so the system cannot say.
        let ended = || crate::group::has_ended(std::process::id());
        assert!(finish(&recorded, missing, GRACE, &mut || {}, ended, never).is_err());
    }
}
