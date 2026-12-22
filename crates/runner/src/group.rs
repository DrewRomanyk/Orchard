use std::{
    collections::HashMap,
    io,
    process::{Child, Command, Stdio},
    sync::{Mutex, PoisonError},
    thread,
    time::{Duration, Instant},
};

use rustix::process::{Pid, Signal};
use serde::{Deserialize, Serialize};

/// Starts one program at a time. macOS cannot make a pipe that is closed to other programs from
/// its first moment, so two starts at once could leak a guard's stdin, and the guard would then
/// not notice that the Host died.
pub(crate) fn spawning(command: &mut Command) -> io::Result<Child> {
    static ONE: Mutex<()> = Mutex::new(());
    let _one = ONE.lock().unwrap_or_else(PoisonError::into_inner);
    command.spawn()
}

/// Whether this process ID is in use, by anyone.
pub(crate) fn runs(pid: u32) -> bool {
    let pid = i32::try_from(pid).ok().and_then(Pid::from_raw);
    pid.is_some_and(|pid| rustix::process::test_kill_process(pid) != Err(rustix::io::Errno::SRCH))
}

const TERM_GRACE: Duration = Duration::from_secs(2);
const KILL_GRACE: Duration = Duration::from_secs(5);

/// What the Host stores to find a worker again after a restart.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Recorded {
    /// The guard's process ID, which is also the group's.
    pub group: u32,
    /// When the guard started, to the second, in UTC. A reused ID has another start.
    pub started: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum State {
    Running,
    /// No process of the group is left.
    Gone,
    /// The number now belongs to something else, so the group is gone.
    Reused,
    /// The guard is gone but the group has members. They cannot be told from strangers.
    Unsure,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Stopped {
    /// No process of the group, or seen below it, is left.
    pub confirmed: bool,
    /// Process IDs still there.
    pub left: Vec<u32>,
    /// Those of them that certainly belong to the worker. Store them, and pass them to
    /// [`stop_recorded`], because some are no longer in the group and cannot be found again.
    pub known: Vec<Seen>,
}

/// A process that belongs to a worker. A reused ID has another start.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Seen {
    pub id: u32,
    pub started: String,
}

impl Recorded {
    pub fn state(&self) -> io::Result<State> {
        let table = Table::read()?;
        let members = table.members(self.group);
        Ok(match table.0.get(&self.group) {
            Some(p) if p.group == self.group && p.started == self.started => State::Running,
            // It leads a new group with this number, or none has this number any more.
            Some(p) if p.group == self.group || members.is_empty() => State::Reused,
            None if members.is_empty() => State::Gone,
            _ => State::Unsure,
        })
    }
}

/// Stops a worker recorded before a restart, and what an earlier try saw of it and could not
/// stop. Never signals a process it cannot recognize.
pub fn stop_recorded(recorded: &Recorded, known: &[Seen], grace: Duration) -> io::Result<Stopped> {
    let state = recorded.state()?;
    let mut tree = Tree {
        group: (state == State::Running).then_some(recorded.group),
        outside: known.iter().map(|p| (p.id, p.started.clone())).collect(),
    };
    let mut stopped = tree.stop(grace, &mut || {})?;
    if state == State::Unsure {
        let known: Vec<u32> = stopped.known.iter().map(|p| p.id).collect();
        let members = Table::read()?.members(recorded.group).into_iter();
        stopped
            .left
            .extend(members.filter(|id| !known.contains(id)));
        stopped.confirmed = stopped.left.is_empty();
    }
    Ok(stopped)
}

struct Process {
    parent: u32,
    group: u32,
    started: String,
}

/// Every process on the computer that has not ended.
pub(crate) struct Table(HashMap<u32, Process>);

impl Table {
    pub fn read() -> io::Result<Self> {
        let output = spawning(
            Command::new("/bin/ps")
                .args(["-A", "-o", "pid=,ppid=,pgid=,stat=,lstart="])
                .env_clear()
                .env("LC_ALL", "C")
                .env("TZ", "UTC")
                .stdin(Stdio::null())
                .stdout(Stdio::piped())
                .stderr(Stdio::null()),
        )?
        .wait_with_output()?;
        if !output.status.success() {
            return Err(io::Error::other("ps could not list processes"));
        }
        let text = String::from_utf8_lossy(&output.stdout);
        Ok(Self(text.lines().filter_map(parse).collect()))
    }

    pub fn len(&self) -> usize {
        self.0.len()
    }

    pub fn group_of(&self, pid: u32) -> Option<u32> {
        self.0.get(&pid).map(|p| p.group)
    }

    pub fn started(&self, pid: u32) -> Option<&str> {
        self.0.get(&pid).map(|p| p.started.as_str())
    }

    fn members(&self, group: u32) -> Vec<u32> {
        let mut members: Vec<u32> = self
            .0
            .iter()
            .filter(|(_, p)| p.group == group)
            .map(|(pid, _)| *pid)
            .collect();
        members.sort_unstable();
        members
    }
}

fn parse(line: &str) -> Option<(u32, Process)> {
    let mut words = line.split_whitespace();
    let pid = words.next()?.parse().ok()?;
    let parent = words.next()?.parse().ok()?;
    let group = words.next()?.parse().ok()?;
    let zombie = words.next()?.starts_with('Z');
    let started = words.collect::<Vec<_>>().join(" ");
    (!zombie).then_some((
        pid,
        Process {
            parent,
            group,
            started,
        },
    ))
}

/// A worker's group, and processes seen below it that moved to a group of their own. Agent tools
/// do that for the commands they run.
pub(crate) struct Tree {
    /// `None` if the group's number may belong to something else by now.
    group: Option<u32>,
    outside: HashMap<u32, String>,
}

impl Tree {
    pub fn new(group: u32) -> Self {
        Self {
            group: Some(group),
            outside: HashMap::new(),
        }
    }

    /// What is there now.
    pub fn look(&mut self) -> io::Result<Vec<Seen>> {
        let table = Table::read()?;
        self.outside
            .retain(|pid, started| table.started(*pid) == Some(started));
        loop {
            let found: Vec<(u32, String)> = table
                .0
                .iter()
                .filter(|(pid, p)| Some(p.group) != self.group && !self.outside.contains_key(pid))
                .filter(|(_, p)| {
                    self.outside.contains_key(&p.parent)
                        || table
                            .0
                            .get(&p.parent)
                            .is_some_and(|q| Some(q.group) == self.group)
                })
                .map(|(pid, p)| (*pid, p.started.clone()))
                .collect();
            if found.is_empty() {
                break;
            }
            self.outside.extend(found);
        }
        let members = self.group.map_or(vec![], |group| table.members(group));
        let members = members.into_iter().filter_map(|id| {
            let started = table.started(id)?.to_owned();
            Some(Seen { id, started })
        });
        Ok(members.chain(self.outside()).collect())
    }

    /// Those seen outside the group so far.
    pub fn outside(&self) -> Vec<Seen> {
        let outside = self.outside.iter();
        outside
            .map(|(id, started)| Seen {
                id: *id,
                started: started.clone(),
            })
            .collect()
    }

    /// Asks everything to stop, then forces it after `grace`. `reap` collects ended children,
    /// which would otherwise count as still there.
    pub fn stop(&mut self, grace: Duration, reap: &mut dyn FnMut()) -> io::Result<Stopped> {
        self.look()?;
        self.signal(Signal::TERM);
        let mut left = self.wait(grace, reap)?;
        if !left.is_empty() {
            self.signal(Signal::KILL);
            left = self.wait(Duration::from_secs(3), reap)?;
        }
        Ok(Stopped {
            confirmed: left.is_empty(),
            left: left.iter().map(|p| p.id).collect(),
            known: left,
        })
    }

    /// Ends everything but the process that calls this, which leads the group. Not by a signal to
    /// the group, which would end the caller too. Returns what is left. An error means that nobody
    /// knows, because the processes could not be listed.
    pub fn stop_others(&mut self, reap: &mut dyn FnMut()) -> io::Result<Vec<Seen>> {
        let own = std::process::id();
        let mut left = Err(io::Error::other("the processes were never listed"));
        for (signal, limit) in [(Signal::TERM, TERM_GRACE), (Signal::KILL, KILL_GRACE)] {
            let end = Instant::now() + limit;
            let mut told = Vec::new();
            while Instant::now() < end {
                reap();
                left = self.look().map(|mut found| {
                    // The program that lists processes is one of ours too, but has ended by then.
                    found.retain(|process| process.id != own && runs(process.id));
                    found
                });
                if left.as_ref().is_ok_and(Vec::is_empty) {
                    return left;
                }
                for process in left.iter().flatten() {
                    // Once is enough for each, but new ones can appear meanwhile.
                    if let Some(id) = Pid::from_raw(process.id.cast_signed())
                        && !told.contains(process)
                    {
                        let _ = rustix::process::kill_process(id, signal);
                        told.push(process.clone());
                    }
                }
                thread::sleep(Duration::from_millis(50));
            }
        }
        left
    }

    pub fn signal(&self, signal: Signal) {
        // A process that is already gone is what we want, so errors do not matter here.
        // Whether anything is left is always checked separately.
        if let Some(group) = self
            .group
            .and_then(|group| Pid::from_raw(group.cast_signed()))
        {
            let _ = rustix::process::kill_process_group(group, signal);
        }
        self.signal_outside(signal);
    }

    pub fn signal_outside(&self, signal: Signal) {
        for pid in self.outside.keys() {
            if let Some(pid) = Pid::from_raw(pid.cast_signed()) {
                let _ = rustix::process::kill_process(pid, signal);
            }
        }
    }

    fn wait(&mut self, limit: Duration, reap: &mut dyn FnMut()) -> io::Result<Vec<Seen>> {
        let end = Instant::now() + limit;
        loop {
            reap();
            let left = self.look()?;
            if left.is_empty() || Instant::now() >= end {
                return Ok(left);
            }
            thread::sleep(Duration::from_millis(50));
        }
    }
}
