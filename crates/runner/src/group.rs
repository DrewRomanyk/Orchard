use std::{
    collections::HashMap,
    io::{self, Read},
    process::{Child, Command, Output, Stdio},
    sync::{Mutex, PoisonError, mpsc},
    thread,
    time::{Duration, Instant},
};

use rustix::{
    io::retry_on_intr,
    process::{Pid, Signal, WaitId, WaitIdOptions, waitid},
};
use serde::{Deserialize, Serialize};

/// Starts one program at a time. macOS cannot make a pipe that is closed to other programs from
/// its first moment, so two starts at once could leak a guard's stdin, and the guard would then
/// not notice that the Host died.
pub(crate) fn spawning(command: &mut Command) -> io::Result<Child> {
    spawning_heard(command).map(|(child, _)| child)
}

/// The same, with what its guard says after [`crate::guard::own::ask_first`]. Without a guard there is none.
pub(crate) fn spawning_heard(command: &mut Command) -> io::Result<(Child, Option<io::PipeReader>)> {
    static ONE: Mutex<()> = Mutex::new(());
    let one = ONE.lock().unwrap_or_else(PoisonError::into_inner);
    crate::guard::own::starting(command, one)
}

/// An error if it does not end in time. It stays in the group of whoever asks, so the leash does
/// not take it for a part of the check that moved away.
pub(crate) fn listed(command: &mut Command, limit: Duration) -> io::Result<Output> {
    let end = Instant::now() + limit;
    let quiet = command.stdin(Stdio::null()).stderr(Stdio::null());
    let mut child = spawning(quiet.stdout(Stdio::piped()))?;
    let mut from = child.stdout.take().expect("it was asked for");
    let (done, all) = mpsc::channel();
    thread::spawn(move || {
        let mut bytes = Vec::new();
        let _ = done.send(from.read_to_end(&mut bytes).map(|_| bytes));
    });
    let said = all.recv_timeout(limit);
    loop {
        let status = if said.is_ok() {
            child.try_wait()
        } else {
            Ok(None)
        };
        match (&said, status) {
            (Ok(_), Ok(Some(status))) => {
                return Ok(Output {
                    status,
                    stdout: said.expect("it was looked at")?,
                    stderr: Vec::new(),
                });
            }
            (Ok(_), Ok(None)) if Instant::now() < end => thread::sleep(Duration::from_millis(2)),
            _ => {
                crate::guard::own::force_one(&mut child);
                let _ = child.wait();
                let name = command.get_program().to_string_lossy();
                let why = format!("{name} did not end within {} seconds", limit.as_secs());
                return Err(io::Error::new(io::ErrorKind::TimedOut, why));
            }
        }
    }
}

/// Whether this process ID is in use, by anyone.
pub(crate) fn runs(pid: u32) -> bool {
    let pid = i32::try_from(pid).ok().and_then(Pid::from_raw);
    pid.is_some_and(|pid| rustix::process::test_kill_process(pid) != Err(rustix::io::Errno::SRCH))
}

/// The child is not collected, so its number, which is also its group's, cannot become somebody
/// else's yet. An error means that nobody knows, and is no end.
pub(crate) fn has_ended(child: u32) -> io::Result<bool> {
    Ok(peek(child, WaitIdOptions::EXITED)?)
}

/// Waits until this child has ended, and does not collect it either.
pub(crate) fn ends(child: u32) {
    if let Some(child) = Pid::from_raw(child.cast_signed()) {
        let how = WaitIdOptions::EXITED | WaitIdOptions::NOWAIT;
        let _ = retry_on_intr(|| waitid(WaitId::Pid(child), how));
    }
}

/// Whether somebody made this child stand still.
pub(crate) fn is_stopped(child: u32) -> bool {
    peek(child, WaitIdOptions::STOPPED).unwrap_or(false)
}

fn peek(child: u32, what: WaitIdOptions) -> rustix::io::Result<bool> {
    let child = Pid::from_raw(child.cast_signed()).ok_or(rustix::io::Errno::CHILD)?;
    let how = what | WaitIdOptions::NOHANG | WaitIdOptions::NOWAIT;
    Ok(retry_on_intr(|| waitid(WaitId::Pid(child), how))?.is_some())
}

const TERM_GRACE: Duration = Duration::from_secs(2);
const KILL_GRACE: Duration = Duration::from_secs(5);

/// What the Host stores to find a worker again after a restart.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Recorded {
    /// The guard's process ID, which is also the group's.
    pub group: u32,
    /// In the words of this system. A reused ID has another start.
    pub started: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum State {
    Running,
    Gone,
    /// The number now belongs to something else, so the group is gone.
    Reused,
    /// The guard is gone but the group has members. They cannot be told from strangers.
    Unsure,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Stopped {
    /// On Linux: nothing of it is left. On a Mac: Orchard found nothing more of it, and a program can
    /// hide there, see [`crate::hidden`].
    pub confirmed: bool,
    /// Process IDs still there. One that is not in `known` only may belong to the worker, and
    /// nothing ends it.
    pub left: Vec<u32>,
    /// Those of them that certainly belong to the worker. Store them, and pass them to the next
    /// try, because some are no longer in the group and cannot be found again.
    pub known: Vec<Seen>,
}

/// A process that belongs to a worker. A reused ID has another start.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Seen {
    pub id: u32,
    pub started: String,
}

impl Stopped {
    pub(crate) fn left(known: Vec<Seen>) -> Self {
        Self {
            confirmed: known.is_empty(),
            left: known.iter().map(|process| process.id).collect(),
            known,
        }
    }

    /// Adds who is in the group although nobody can tell whose they are. Without that look nobody
    /// knows whether anything is left. What is known must not get lost then, because the next try
    /// could not find it again.
    fn with_last_look(mut self, recorded: &Recorded, table: io::Result<Table>) -> Self {
        let Ok(table) = table else {
            self.confirmed = false;
            return self;
        };
        if recorded.state_in(&table) == State::Unsure {
            let members = table.members(recorded.group).into_iter();
            let strange = members.filter(|id| !self.known.iter().any(|p| p.id == *id));
            self.left.extend(strange);
            self.confirmed &= self.left.is_empty();
        }
        self
    }
}

impl Seen {
    /// Signals this process and never another one that has its number by now. One that is already
    /// gone is what we want. Whether any is left is always checked separately.
    #[cfg(target_os = "linux")]
    pub(crate) fn signal(&self, signal: Signal) {
        use rustix::process::{PidfdFlags, pidfd_open, pidfd_send_signal};
        let Some(id) = Pid::from_raw(self.id.cast_signed()) else {
            return;
        };
        // Held first. If it is still the one that we mean after that, the signal can only reach it.
        // Where the system refuses to hold it, it stays alone, and the next look still finds it.
        if let Ok(held) = pidfd_open(id, PidfdFlags::empty())
            && read_stat(self.id, boot_of(&self.started)).is_ok_and(|(process, _)| {
                process.is_some_and(|process| process.started == self.started)
            })
        {
            let _ = pidfd_send_signal(held, signal);
        }
    }

    /// For what `table` shows as a child of this process, if only this thread collects those. Its
    /// number stays its own until then. Looking again first would take so long that a program that
    /// starts the next one and ends is mostly missed.
    #[cfg(target_os = "linux")]
    pub(crate) fn signal_from(&self, table: &Table, signal: Signal) {
        let parent = table.0.get(&self.id).map(|process| process.parent);
        match Pid::from_raw(self.id.cast_signed()) {
            Some(id) if parent == Some(std::process::id()) => {
                let _ = rustix::process::kill_process(id, signal);
            }
            _ => self.signal(signal),
        }
    }

    #[cfg(not(target_os = "linux"))]
    pub(crate) fn signal(&self, signal: Signal) {
        if let Some(id) = Pid::from_raw(self.id.cast_signed()) {
            let _ = rustix::process::kill_process(id, signal);
        }
    }
}

impl Recorded {
    pub(crate) fn guard(&self) -> Seen {
        Seen {
            id: self.group,
            started: self.started.clone(),
        }
    }

    pub fn state(&self) -> io::Result<State> {
        Ok(self.state_in(&Table::read()?))
    }

    fn state_in(&self, table: &Table) -> State {
        let members = table.members(self.group);
        match table.0.get(&self.group) {
            Some(p) if p.group == self.group && p.started == self.started => State::Running,
            // It leads a new group with this number, or none has this number any more.
            Some(p) if p.group == self.group || members.is_empty() => State::Reused,
            None if members.is_empty() => State::Gone,
            _ => State::Unsure,
        }
    }
}

/// Stops a group recorded before a restart, its leader too, and what an earlier try saw of it and
/// could not stop. For an agent use [`crate::stop_guarded`]. Never signals a process it cannot
/// recognize.
pub fn stop_recorded(recorded: &Recorded, known: &[Seen], grace: Duration) -> io::Result<Stopped> {
    let mut tree = Tree::with(recorded, known);
    let stopped = tree.stop(grace, &mut || {}).unwrap_or_else(|_| Stopped {
        confirmed: false,
        ..Stopped::left(tree.known())
    });
    Ok(stopped.with_last_look(recorded, Table::read()))
}

struct Process {
    parent: u32,
    group: u32,
    started: String,
    /// How many this is for the owner's limit. None if it belongs to someone else.
    tasks: u64,
}

/// Every process on the computer that has not ended, what Linux calls this start of it, and how
/// many of the owner's have ended without being collected. Last, whether the system hides one of
/// the owner's. What is visible can still be ended then, but that nothing is left cannot be told.
pub(crate) struct Table(
    HashMap<u32, Process>,
    String,
    u64,
    #[cfg_attr(not(target_os = "linux"), expect(dead_code))] bool,
);

impl Table {
    /// Not from `ps`, which works out the start from the clock. When the clock is set, every
    /// process seems to have started at another time, and a worker would no longer be recognized.
    #[cfg(target_os = "linux")]
    pub fn read() -> io::Result<Self> {
        Self::read_after(|_| {})
    }

    /// `first` gets each process right before this looks at it. So what it reads is there for each
    /// one in the table, also if that ends soon.
    #[cfg(target_os = "linux")]
    pub fn read_after(mut first: impl FnMut(u32)) -> io::Result<Self> {
        // Each is read right after it was listed, so that few of them end in between.
        let all = std::fs::read_dir("/proc")?.filter_map(|entry| {
            let name = entry.map(|entry| entry.file_name());
            name.map(|name| name.to_str()?.parse().ok()).transpose()
        });
        Self::of(all.inspect(|pid| {
            if let Ok(pid) = pid {
                first(*pid);
            }
        }))
    }

    #[cfg(target_os = "linux")]
    fn of(all: impl Iterator<Item = io::Result<u32>>) -> io::Result<Self> {
        let own = rustix::process::getuid().as_raw();
        let boot = this_start()?;
        let mut table = HashMap::new();
        let mut ended = 0;
        let mut hidden = false;
        for pid in all {
            let pid = pid?;
            match read_stat(pid, &boot) {
                Ok((Some(mut process), user)) => {
                    if user != own {
                        process.tasks = 0;
                    }
                    table.insert(pid, process);
                }
                Ok((None, user)) => ended += u64::from(user == own),
                // It ended meanwhile.
                Err(error)
                    if error.raw_os_error() == Some(rustix::io::Errno::SRCH.raw_os_error())
                        || error.kind() == io::ErrorKind::NotFound => {}
                Err(error) if error.kind() == io::ErrorKind::PermissionDenied => {
                    hidden |= user_of(pid).ok() == Some(own);
                }
                Err(error) => return Err(error),
            }
        }
        Ok(Self(table, boot, ended, hidden))
    }

    #[cfg(not(target_os = "linux"))]
    pub fn read() -> io::Result<Self> {
        let output = listed(
            crate::guard::own::command("/bin/ps")
                .args(["-A", "-o", "pid=,ppid=,pgid=,stat=,ruid=,lstart="])
                .env_clear()
                .env("LC_ALL", "C")
                .env("TZ", "UTC"),
            Duration::from_secs(10),
        )?;
        if !output.status.success() {
            return Err(io::Error::other("ps could not list processes"));
        }
        Self::listed(&String::from_utf8_lossy(&output.stdout))
    }

    /// Whoever is not in there counts as ended. So a list that does not even have its reader is none.
    #[cfg(not(target_os = "linux"))]
    fn listed(text: &str) -> io::Result<Self> {
        let processes: HashMap<_, _> = text.lines().filter_map(parse).collect();
        if !processes.contains_key(&std::process::id()) {
            return Err(io::Error::other("ps did not list every process"));
        }
        Ok(Self(processes, String::new(), 0, false))
    }

    #[cfg(target_os = "linux")]
    pub fn is_incomplete(&self) -> bool {
        self.3
    }

    /// Tells one start of the computer from the next. The first process starts with it, or with
    /// the container. A system can hide that process, and then Linux still has a name.
    pub fn boot(&self) -> &str {
        self.started(1).unwrap_or(&self.1)
    }

    /// How many the system counts towards the owner's limit. One that has ended counts until its
    /// parent collects it, which the first program of a container often never does.
    pub fn tasks(&self) -> u64 {
        self.0.values().map(|p| p.tasks).sum::<u64>() + self.2
    }

    /// What stands above a process, nearest first. The first process of all is always one of them,
    /// also where the system hides it.
    #[cfg(target_os = "linux")]
    pub fn above(&self, pid: u32) -> Vec<u32> {
        let mut above = Vec::new();
        let mut next = pid;
        while let Some(process) = self.0.get(&next) {
            next = process.parent;
            if next == 0 || above.contains(&next) {
                break;
            }
            above.push(next);
        }
        if !above.contains(&1) {
            above.push(1);
        }
        above
    }

    pub fn below(&self, pid: u32) -> Vec<Seen> {
        let mut children: HashMap<u32, Vec<u32>> = HashMap::new();
        for (id, process) in &self.0 {
            children.entry(process.parent).or_default().push(*id);
        }
        let mut below = Vec::new();
        let mut next = vec![pid];
        while let Some(parent) = next.pop() {
            for id in children.remove(&parent).unwrap_or_default() {
                let started = self.0[&id].started.clone();
                below.push(Seen { id, started });
                next.push(id);
            }
        }
        below
    }

    /// Everything below a guard, as long as its number still is the guard's.
    #[cfg(target_os = "linux")]
    pub fn below_guard(&self, guard: &Recorded) -> Vec<Seen> {
        match self.started(guard.group) == Some(&guard.started) {
            true => self.below(guard.group),
            false => vec![],
        }
    }

    /// Whether the computer or the container started again after a process did. Nothing from
    /// before runs then.
    #[cfg(target_os = "linux")]
    pub fn began_after(&self, started: &str) -> bool {
        let first = self.started(1).and_then(ticks);
        ticks(started).is_some_and(|(then, boot)| {
            boot != self.1 || first.is_some_and(|(first, _)| first > then)
        })
    }

    /// The owner's processes that one of `above` may have taken in since. Not `own` or what stands
    /// above that. `own` may take in others too, as the first process of a container does. It
    /// knows its `children` then, and any other below it is a stranger.
    #[cfg(target_os = "linux")]
    pub fn orphans_since(
        &self,
        started: &str,
        above: &[u32],
        own: u32,
        children: Option<&[Seen]>,
    ) -> Vec<u32> {
        let since = ticks(started).map(|(then, _)| then);
        let mut not = self.above(own);
        not.push(own);
        let mut orphans: Vec<u32> = self
            .0
            .iter()
            .filter(|(id, p)| {
                p.tasks > 0
                    && above.contains(&p.parent)
                    && (p.parent != own
                        || children.is_some_and(|known| {
                            !known.iter().any(|c| c.id == **id && c.started == p.started)
                        }))
                    && !not.contains(id)
                    && ticks(&p.started).map(|(then, _)| then) >= since
            })
            .map(|(id, _)| *id)
            .collect();
        orphans.sort_unstable();
        orphans
    }

    /// The owner's processes that began with this guard or later. Not this process and what it
    /// started, such as git or another run. An error if nobody can tell when the guard began.
    #[cfg(not(target_os = "linux"))]
    pub fn may_be_of(&self, guard: &Recorded) -> io::Result<Vec<Seen>> {
        let since = moment(&guard.started)
            .ok_or_else(|| io::Error::other("the guard's start cannot be read"))?;
        let mut may = self.others();
        may.retain(|one| moment(&one.started).is_none_or(|began| began >= since));
        Ok(may)
    }

    /// The owner's processes, without this process and what it started.
    #[cfg(not(target_os = "linux"))]
    pub fn others(&self) -> Vec<Seen> {
        let own = std::process::id();
        let below = self.below(own);
        let is_other = |id: u32, p: &Process| {
            p.tasks > 0 && id != own && !below.iter().any(|one| one.id == id)
        };
        let others = self.0.iter().filter(|(id, p)| is_other(**id, p));
        let seen = others.map(|(id, p)| Seen {
            id: *id,
            started: p.started.clone(),
        });
        seen.collect()
    }

    #[cfg(not(target_os = "linux"))]
    pub fn parent(&self, pid: u32) -> Option<u32> {
        self.0.get(&pid).map(|p| p.parent)
    }

    /// Whether whatever started it has ended, or it is one of the system's own services. Right after such an
    /// end the parent is gone already, and the system has not named another one yet.
    #[cfg(not(target_os = "linux"))]
    pub fn is_orphan(&self, pid: u32) -> bool {
        self.parent(pid)
            .is_some_and(|parent| parent == 1 || !self.0.contains_key(&parent))
    }

    /// Those of them that still run, and not another one with the same number.
    #[cfg(not(target_os = "linux"))]
    pub fn still(&self, mut seen: Vec<Seen>) -> Vec<Seen> {
        seen.retain(|one| self.started(one.id) == Some(&one.started));
        seen
    }

    /// Who is in the session of a guard that is gone. They can also be of a later program that had
    /// its number and is gone too. If something has that number now, they are of that one.
    #[cfg(not(target_os = "linux"))]
    pub fn session_after(&self, guard: &Recorded) -> Vec<u32> {
        if self.0.contains_key(&guard.group) {
            return vec![];
        }
        let members = self.session(guard.group).into_iter();
        members.map(|one| one.id).collect()
    }

    /// The session is called after its first process. They keep that number from others as long as
    /// one of them is left, also in groups of their own and without a parent.
    #[cfg(not(target_os = "linux"))]
    fn session(&self, first: u32) -> Vec<Seen> {
        let is_in = |id: u32| {
            let id = Pid::from_raw(id.cast_signed());
            let session = rustix::process::getsid(id).ok();
            session.is_some_and(|one| one.as_raw_pid().cast_unsigned() == first)
        };
        let members = self.0.iter().filter(|(id, _)| is_in(**id));
        let seen = members.map(|(id, p)| Seen {
            id: *id,
            started: p.started.clone(),
        });
        seen.collect()
    }

    pub fn group_of(&self, pid: u32) -> Option<u32> {
        self.0.get(&pid).map(|p| p.group)
    }

    pub fn started(&self, pid: u32) -> Option<&str> {
        self.0.get(&pid).map(|p| p.started.as_str())
    }

    /// None if there are several.
    #[cfg(target_os = "linux")]
    pub fn child_of(&self, parent: u32) -> Option<u32> {
        let mut children = self.0.iter().filter(|(_, p)| p.parent == parent);
        let (child, _) = children.next()?;
        children.next().is_none().then_some(*child)
    }

    fn seen_in(&self, group: u32) -> Vec<Seen> {
        let members = self.members(group).into_iter();
        let seen = members.filter_map(|id| {
            let started = self.started(id)?.to_owned();
            Some(Seen { id, started })
        });
        seen.collect()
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

/// A start as `ps` writes it, such as `Thu Dec 24 20:26:00 2026`, to compare with others.
#[cfg(not(target_os = "linux"))]
fn moment(started: &str) -> Option<(u32, usize, u32, &str)> {
    const MONTHS: &str = "JanFebMarAprMayJunJulAugSepOctNovDec";
    let words: Vec<_> = started.split_whitespace().collect();
    let [_, month, day, time, year] = words[..] else {
        return None;
    };
    let month = MONTHS.find(month)?;
    Some((year.parse().ok()?, month, day.parse().ok()?, time))
}

/// A start as [`parse_stat`] writes it: when, and in which start of the computer.
#[cfg(target_os = "linux")]
fn ticks(started: &str) -> Option<(u64, &str)> {
    let (ticks, boot) = started.split_once(' ')?;
    Some((ticks.parse().ok()?, boot))
}

/// The name that Linux gives to this start of the computer, and to no other. The clock plays no part.
#[cfg(target_os = "linux")]
pub fn this_start() -> io::Result<String> {
    name_in("/proc/sys/kernel/random/boot_id".as_ref())
}

/// The same from a Mac.
#[cfg(not(target_os = "linux"))]
pub fn this_start() -> io::Result<String> {
    let mut asked = crate::guard::own::command("/usr/sbin/sysctl");
    asked.args(["-n", "kern.bootsessionuuid"]).env_clear();
    let said = listed(&mut asked, Duration::from_secs(10))?;
    named(&String::from_utf8_lossy(&said.stdout))
}

#[cfg(target_os = "linux")]
fn name_in(file: &std::path::Path) -> io::Result<String> {
    named(&std::fs::read_to_string(file)?)
}

/// Without a name nobody can say that something is from before.
fn named(name: &str) -> io::Result<String> {
    let name = name.trim();
    match name.is_empty() {
        true => Err(io::Error::other("this start of the computer has no name")),
        false => Ok(name.into()),
    }
}

/// The start of the computer in a recorded start.
#[cfg(target_os = "linux")]
fn boot_of(started: &str) -> &str {
    ticks(started).map_or("", |(_, boot)| boot)
}

/// `None` if it has ended. Also whose it is.
#[cfg(target_os = "linux")]
fn read_stat(pid: u32, boot: &str) -> io::Result<(Option<Process>, u32)> {
    let stat = std::fs::read(format!("/proc/{pid}/stat"))?;
    let process = parse_stat(&String::from_utf8_lossy(&stat), boot);
    Ok((process, user_of(pid)?))
}

#[cfg(target_os = "linux")]
fn user_of(pid: u32) -> io::Result<u32> {
    let facts = std::fs::metadata(format!("/proc/{pid}"))?;
    Ok(std::os::unix::fs::MetadataExt::uid(&facts))
}

/// `None` for one that has ended. Its name comes in brackets and can hold anything, also brackets.
#[cfg(target_os = "linux")]
fn parse_stat(stat: &str, boot: &str) -> Option<Process> {
    let (_, facts) = stat.rsplit_once(')')?;
    let facts: Vec<&str> = facts.split_whitespace().collect();
    let tasks = facts.get(17)?.parse().ok()?;
    // The first thread can end before the others. The process looks like a zombie then.
    let ended = facts[0] == "X" || facts[0] == "Z" && tasks <= 1;
    (!ended).then_some(Process {
        parent: facts[1].parse().ok()?,
        group: facts[2].parse().ok()?,
        // Counted from the start of the computer, so that needs a name too.
        started: format!("{} {boot}", facts.get(19)?),
        tasks,
    })
}

#[cfg(not(target_os = "linux"))]
fn parse(line: &str) -> Option<(u32, Process)> {
    let mut words = line.split_whitespace();
    let pid = words.next()?.parse().ok()?;
    let parent = words.next()?.parse().ok()?;
    let group = words.next()?.parse().ok()?;
    let zombie = words.next()?.starts_with('Z');
    let own = words.next()?.parse() == Ok(rustix::process::getuid().as_raw());
    let started = words.collect::<Vec<_>>().join(" ");
    (!zombie).then_some((
        pid,
        Process {
            parent,
            group,
            started,
            tasks: u64::from(own),
        },
    ))
}

/// A worker's group, and processes seen below it that moved to a group of their own. Agent tools
/// do that for the commands they run.
pub(crate) struct Tree {
    /// `None` if the group's number may belong to something else by now.
    group: Option<u32>,
    /// Who was in the group at the last look, if nothing holds its number for us. As long as one of
    /// them is still in it, the system gives the number to nobody else. `None` if this process leads
    /// the group or has not collected its leader.
    ///
    /// Known limit: if the last one that we know ends right after it started another one, no look
    /// sees both, and the other one is not ended but named as one that may still run. The guard and
    /// the leash normally end last, so this needs one that was ended by force.
    ours: Option<Vec<Seen>>,
    /// Whether a look found one of `ours` in the group. Until then nobody knows that it is ours.
    recognized: bool,
    outside: HashMap<u32, String>,
}

impl Tree {
    pub fn new(group: u32) -> Self {
        Self {
            group: Some(group),
            ours: None,
            recognized: false,
            outside: HashMap::new(),
        }
    }

    /// Goes on from what somebody else saw of a group whose number nothing holds for us.
    pub fn with(recorded: &Recorded, seen: &[Seen]) -> Self {
        Self {
            group: Some(recorded.group),
            ours: Some(vec![recorded.guard()]),
            recognized: false,
            outside: seen.iter().map(|p| (p.id, p.started.clone())).collect(),
        }
    }

    /// What is there now. Look again right before a signal, because the group's number can belong to
    /// something else by then.
    pub fn look(&mut self) -> io::Result<Vec<Seen>> {
        let table = Table::read()?;
        let seen = self.look_in(&table);
        #[cfg(not(target_os = "linux"))]
        if let Some(group) = self.group {
            // A guard leads its session too. What left the group and lost its parent is still there.
            let session = table.session(group).into_iter();
            let more: Vec<_> = session.filter(|one| !seen.contains(one)).collect();
            if !more.is_empty() {
                self.add(more);
                return Ok(self.look_in(&table));
            }
        }
        Ok(seen)
    }

    /// These surely belong to it, wherever they are.
    #[cfg(not(target_os = "linux"))]
    pub fn add(&mut self, seen: Vec<Seen>) {
        self.outside
            .extend(seen.into_iter().map(|one| (one.id, one.started)));
    }

    fn look_in(&mut self, table: &Table) -> Vec<Seen> {
        let mut members = self.group.map_or(vec![], |group| table.seen_in(group));
        if let Some(ours) = &mut self.ours {
            let held = members.iter().any(|member| ours.contains(member));
            self.recognized |= held;
            if self.recognized {
                // One can leave the group while its parent ends. Nothing else leads to it then.
                let away = ours.drain(..).filter(|one| !members.contains(one));
                self.outside.extend(away.map(|one| (one.id, one.started)));
            }
            if held {
                ours.clone_from(&members);
            } else {
                self.group = None;
                members.clear();
            }
        }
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
        members.extend(self.outside());
        members
    }

    pub fn outside(&self) -> Vec<Seen> {
        let outside = self.outside.iter();
        outside
            .map(|(id, started)| Seen {
                id: *id,
                started: started.clone(),
            })
            .collect()
    }

    /// Those that certainly belong to the worker, as of the last look.
    fn known(&self) -> Vec<Seen> {
        let ours = self.ours.iter().flatten().filter(|_| self.recognized);
        ours.cloned().chain(self.outside()).collect()
    }

    /// Asks everything to stop, then forces it after `grace`. `meanwhile` runs at every look.
    pub fn stop(&mut self, grace: Duration, meanwhile: &mut dyn FnMut()) -> io::Result<Stopped> {
        self.look()?;
        self.signal(Signal::TERM);
        let mut left = self.wait(grace, meanwhile)?;
        if !left.is_empty() {
            self.signal(Signal::KILL);
            left = self.wait(Duration::from_secs(3), meanwhile)?;
        }
        Ok(Stopped::left(left))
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
                    if !told.contains(process) {
                        process.signal(signal);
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
        for process in self.outside() {
            process.signal(signal);
        }
    }

    fn wait(&mut self, limit: Duration, meanwhile: &mut dyn FnMut()) -> io::Result<Vec<Seen>> {
        let end = Instant::now() + limit;
        loop {
            meanwhile();
            let left = self.look()?;
            if left.is_empty() || Instant::now() >= end {
                return Ok(left);
            }
            thread::sleep(Duration::from_millis(50));
        }
    }
}

#[cfg(all(test, not(target_os = "linux")))]
#[cfg_attr(on_a_mac_too, doc = "Its table of processes comes from ps")]
#[test]
fn starts_are_compared_by_the_calendar() {
    let earlier = moment("Thu Dec 31 23:59:59 2026").unwrap();
    assert!(earlier < moment("Fri Jan  1 00:00:00 2027").unwrap());
    assert!(moment("Fri Jan  9 08:00:00 2027") < moment("Sun Jan 10 07:00:00 2027"));
    assert_eq!(moment("something else"), None);
    let table = Table::read().unwrap();
    assert!(moment(table.boot()).is_some());
}

#[cfg(test)]
mod number_tests {
    use super::*;

    fn table(of: &[(u32, u32, u32, &str)]) -> Table {
        let of = of.iter().map(|(id, parent, group, started)| {
            let process = Process {
                parent: *parent,
                group: *group,
                started: (*started).into(),
                tasks: 1,
            };
            (*id, process)
        });
        Table(of.collect(), "one".into(), 0, false)
    }

    /// As after a restart of the Host, which nothing holds the number for.
    fn tree() -> Tree {
        let recorded = Recorded {
            group: 5,
            started: "a".into(),
        };
        Tree::with(&recorded, &[])
    }

    fn ids(seen: &[Seen]) -> Vec<u32> {
        seen.iter().map(|one| one.id).collect()
    }

    #[test]
    fn a_group_stays_ours_as_long_as_one_that_we_know_is_in_it() {
        let mut tree = tree();
        let all = table(&[(5, 1, 5, "a"), (6, 5, 5, "b"), (9, 1, 9, "a")]);
        assert_eq!(ids(&tree.look_in(&all)), [5, 6]);
        // Its leader ended. What it started goes on, and starts another one before it ends too.
        let without = table(&[(6, 1, 5, "b"), (7, 6, 5, "c")]);
        assert_eq!(ids(&tree.look_in(&without)), [6, 7]);
        let last = table(&[(7, 1, 5, "c")]);
        assert_eq!(ids(&tree.look_in(&last)), [7]);
        assert_eq!(tree.group, Some(5));
    }

    #[test]
    fn a_number_that_was_given_away_is_not_signalled_any_more() {
        let strangers = [
            table(&[(5, 1, 5, "later"), (8, 5, 5, "later")]),
            // Its leader ended already. Nobody can tell whose these are.
            table(&[(8, 1, 5, "later")]),
        ];
        for stranger in strangers {
            let mut tree = tree();
            tree.look_in(&table(&[(5, 1, 5, "a"), (6, 5, 5, "b")]));
            assert_eq!(ids(&tree.look_in(&stranger)), [0; 0]);
            // Without a number, a signal to the group reaches nobody.
            assert_eq!(tree.group, None);
            // Not even if one of the first ones seems to be back.
            let back = table(&[(5, 1, 5, "a")]);
            assert_eq!(ids(&tree.look_in(&back)), [0; 0]);
        }
        for first in [(5, 1, 5, "later"), (5, 1, 9, "a")] {
            let mut tree = tree();
            assert_eq!(ids(&tree.look_in(&table(&[first]))), [0; 0]);
        }
    }

    #[test]
    fn one_that_leaves_the_group_while_its_parent_ends_is_not_lost() {
        let start = table(&[(5, 1, 5, "a"), (6, 5, 5, "b"), (7, 5, 5, "c")]);
        // Somebody else has the number by now, or one that we know still holds it.
        for (other, group) in [("later", None), ("c", Some(5))] {
            let mut tree = tree();
            assert_eq!(ids(&tree.known()), [0; 0], "nobody has looked yet");
            tree.look_in(&start);
            assert_eq!(ids(&tree.known()), [5, 6, 7]);
            let after = table(&[(6, 1, 6, "b"), (7, 1, 5, other)]);
            let mut found = ids(&tree.look_in(&after));
            assert_eq!(ids(&tree.known()), found);
            found.sort_unstable();
            assert_eq!(found, if group.is_some() { vec![6, 7] } else { vec![6] });
            assert_eq!((tree.group, ids(&tree.outside())), (group, vec![6]));
            // Its number was given away.
            let reused = table(&[(6, 1, 6, "later")]);
            assert_eq!(ids(&tree.look_in(&reused)), [0; 0]);
        }
    }

    #[test]
    fn what_is_known_is_not_lost_when_the_last_look_fails() {
        let recorded = Recorded {
            group: 5,
            started: "a".into(),
        };
        let away = Seen {
            id: 6,
            started: "b".into(),
        };
        for known in [vec![], vec![away]] {
            let failed = Err(io::Error::other("no list"));
            let stopped = Stopped::left(known.clone()).with_last_look(&recorded, failed);
            assert!(!stopped.confirmed);
            assert_eq!((stopped.left, stopped.known), (ids(&known), known));
        }
        let empty = Stopped::left(vec![]).with_last_look(&recorded, Ok(table(&[])));
        assert!(empty.confirmed);
        let strange = Ok(table(&[(8, 1, 5, "later")]));
        let stopped = Stopped::left(vec![]).with_last_look(&recorded, strange);
        assert_eq!((stopped.confirmed, stopped.left), (false, vec![8]));
        assert_eq!(stopped.known, []);
    }
}

#[cfg(all(test, target_os = "linux"))]
mod tests {
    use super::*;

    /// After a guard was killed, a stranger that had just ended counted as something left of its run.
    #[test]
    fn a_process_that_ends_after_it_was_asked_about_is_in_no_table() {
        let mut child = Command::new("/bin/sleep").arg("60").spawn().unwrap();
        let id = child.id();
        let mut asked = false;
        let table = Table::read_after(|one| {
            if one == id {
                asked = true;
                child.kill().unwrap();
                child.wait().unwrap();
            }
        });
        child.wait().unwrap();
        assert!(asked && table.unwrap().started(id).is_none());
    }

    /// What the system tells about a process, with a name that a worker chose.
    fn stat(state: &str, threads: u32) -> String {
        format!("7 (a) Z 1 1 (b) {state} 5 6 7 0 -1 0 0 0 0 0 0 0 0 0 20 0 {threads} 0 4321 9 9\n")
    }

    #[test]
    fn a_process_is_read_whatever_its_name_and_until_its_last_thread_ends() {
        for (state, threads) in [("S", 1), ("R", 3), ("Z", 2)] {
            let process = parse_stat(&stat(state, threads), "boot").unwrap();
            assert_eq!((process.parent, process.group), (5, 6));
            assert_eq!(process.started, "4321 boot");
            assert_eq!(process.tasks, u64::from(threads));
        }
        for (state, threads) in [("Z", 1), ("X", 1), ("X", 2)] {
            assert!(parse_stat(&stat(state, threads), "boot").is_none());
        }
    }

    #[test]
    fn a_start_of_the_computer_without_a_name_is_an_error() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("boot_id");
        assert!(name_in(&file).is_err(), "it is not there");
        for (text, name) in [("", None), (" \n", None), ("one\n", Some("one"))] {
            std::fs::write(&file, text).unwrap();
            assert_eq!(name_in(&file).ok().as_deref(), name);
        }
    }

    #[test]
    fn a_restart_is_noticed_where_the_first_process_is_hidden() {
        let hidden = |boot: &str| Table(HashMap::new(), boot.into(), 0, false);
        assert_ne!(hidden("one").boot(), hidden("two").boot());
        let first = parse_stat(&stat("S", 1), "one").unwrap();
        let seen = Table(HashMap::from([(1, first)]), "one".into(), 0, false);
        // A container has its own first process, and starts again without the computer.
        assert_eq!(seen.boot(), "4321 one");
        assert!(!Table::read().unwrap().1.is_empty());
    }

    #[test]
    fn a_number_that_was_used_again_is_not_signalled() {
        let mut child = spawning(Command::new("/bin/sleep").arg("60")).unwrap();
        let table = Table::read().unwrap();
        let right = Seen {
            id: child.id(),
            started: table.started(child.id()).unwrap().into(),
        };
        let (_, boot) = ticks(&right.started).unwrap();
        let earlier = Seen {
            started: format!("1 {boot}"),
            ..right.clone()
        };
        earlier.signal(Signal::KILL);
        thread::sleep(Duration::from_millis(200));
        assert!(child.try_wait().unwrap().is_none());
        right.signal(Signal::KILL);
        assert!(!child.wait().unwrap().success());
    }

    fn family(of: &[(u32, u32, u64)]) -> Table {
        let of = of.iter().map(|(id, parent, began)| {
            let process = Process {
                parent: *parent,
                group: *id,
                started: format!("{began} one"),
                tasks: 1,
            };
            (*id, process)
        });
        Table(of.collect(), "one".into(), 0, false)
    }

    #[test]
    fn a_family_is_followed_up_and_down() {
        let table = family(&[
            (1, 0, 1),
            (5, 1, 2),
            (6, 5, 3),
            (7, 6, 4),
            (8, 6, 4),
            (9, 1, 5),
        ]);
        assert_eq!(table.above(7), [6, 5, 1]);
        let mut below: Vec<u32> = table.below(5).iter().map(|seen| seen.id).collect();
        below.sort_unstable();
        assert_eq!(below, [6, 7, 8]);
        // The system can hide the first process, which still takes in others.
        assert_eq!(family(&[(6, 5, 3)]).above(6), [5, 1]);
    }

    #[test]
    fn what_may_have_been_taken_in_is_told_from_the_rest() {
        let mut table = family(&[
            (1, 0, 1),
            (2, 1, 2),    // stood there before the guard
            (3, 1, 90),   // the shell of a Host that started again
            (4, 3, 95),   // that Host
            (5, 4, 96),   // what it started
            (20, 1, 50),  // taken in by the first process
            (21, 2, 51),  // taken in by one closer to the guard
            (22, 20, 52), // not taken in, and belongs to 20
            (23, 1, 53),  // of another account
        ]);
        table.0.get_mut(&23).unwrap().tasks = 0;
        assert_eq!(table.orphans_since("50 one", &[2, 1], 4, None), [20, 21]);
        // The Host of the run itself, which started 5 and takes in nothing.
        assert_eq!(table.orphans_since("50 one", &[4, 2, 1], 4, None), [20, 21]);
        // As the first process it does take in others, and only knows what it started.
        let started = |id| Seen {
            id,
            started: "50 one".into(),
        };
        let of = |children: &[Seen]| table.orphans_since("50 one", &[1], 1, Some(children));
        assert_eq!(of(&[]), [3, 20]);
        assert_eq!(of(&[started(20)]), [3]);
        assert_eq!(of(&[started(3)]), [3, 20], "the number was used again");
    }

    #[test]
    fn nothing_from_before_a_restart_still_runs() {
        let table = family(&[(1, 0, 40)]);
        assert!(!table.began_after("50 one"));
        assert!(table.began_after("50 two"), "the computer");
        assert!(table.began_after("30 one"), "the container");
        assert!(!family(&[]).began_after("50 one"));
    }

    #[test]
    fn what_nobody_collected_still_counts() {
        let mut children: Vec<Child> = (0..50)
            .map(|_| spawning(&mut Command::new("/bin/true")).unwrap())
            .collect();
        // Others on this computer end and are collected all the time.
        let own = || Table::of(children.iter().map(|child| Ok(child.id()))).unwrap();
        let end = Instant::now() + Duration::from_secs(10);
        while own().2 < 50 {
            assert!(Instant::now() < end, "they do not count");
            thread::sleep(Duration::from_millis(20));
        }
        assert_eq!((own().0.len(), own().tasks()), (0, 50));
        // They are among all of them too.
        let table = Table::read().unwrap();
        let running: u64 = table.0.values().map(|p| p.tasks).sum();
        assert!(table.tasks() >= running + 50);
        for child in &mut children {
            child.wait().unwrap();
        }
    }

    #[test]
    fn every_thread_counts_as_one() {
        let own = || Table::read().unwrap().0[&std::process::id()].tasks;
        let before = own();
        thread::scope(|scope| {
            let (done, wait) = std::sync::mpsc::channel::<()>();
            let wait = std::sync::Arc::new(Mutex::new(wait));
            for _ in 0..50 {
                let wait = std::sync::Arc::clone(&wait);
                scope.spawn(move || wait.lock().unwrap().recv());
            }
            // Other tests start and end threads meanwhile, but not that many.
            let during = own();
            drop(done);
            assert!(during >= before + 30, "{before}, then {during}");
        });
    }
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use super::*;

    #[cfg_attr(on_a_mac_too, doc = "Its table of processes comes from ps")]
    #[test]
    fn processes_of_others_do_not_count_for_the_owner() {
        // As `ps` prints them. No check in a sandbox may start it, so `tests/process.rs` does.
        let own = rustix::process::getuid().as_raw();
        let line = |pid, state, user| {
            format!("{pid:>5}     1 {pid:>5} {state:<4} {user:>5} Wed Dec 23 07:54:01 2026    ")
        };
        let lines = [
            line(1, "Ss", own + 1),
            line(20, "S+", own),
            line(21, "R", own),
            line(22, "Z", own),
        ];
        let table = Table(
            lines.iter().filter_map(|l| parse(l)).collect(),
            String::new(),
            0,
            false,
        );
        assert_eq!((table.0.len(), table.tasks()), (3, 2));
        assert_eq!(table.started(20), Some("Wed Dec 23 07:54:01 2026"));
    }

    #[cfg_attr(on_a_mac_too, doc = "It names a start of the computer in another way")]
    #[test]
    fn a_start_of_the_computer_has_one_name() {
        let name = this_start().unwrap();
        assert_eq!((name.len(), &name), (36, &this_start().unwrap()));
    }

    /// Else a short answer would say that everything ended.
    #[cfg(not(target_os = "linux"))]
    #[cfg_attr(on_a_mac_too, doc = "Its table of processes comes from ps")]
    #[test]
    fn a_list_without_its_own_reader_is_none() {
        let line = |pid: u32| format!("{pid} 1 {pid} S 501 Sun Dec 27 10:07:00 2026\n");
        let own = std::process::id();
        for short in [String::new(), "ps: it failed\n".into(), line(own + 1)] {
            assert!(Table::listed(&short).is_err(), "{short:?}");
        }
        let table = Table::listed(&(line(own + 1) + &line(own))).unwrap();
        assert!(table.started(own).is_some());
    }
}
