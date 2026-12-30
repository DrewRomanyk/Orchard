//! The Host's own short commands need all three streams, including stdin. Like the leash,
//! this guard watches its parent. Unlike a worker it never has to be found again by number.
//!
//! If the Host is gone, closes or gives a command up, everything ends that the command started. If
//! the command ends by itself, the caller decides what goes on: nothing, what [`leave_detached`]
//! allows, or all of it with [`leave_background`]. With [`ask_first`] it decides that only after the
//! end.

use std::{
    cell::Cell,
    env,
    ffi::OsStr,
    fs::{self, File},
    io::{self, Read, Write},
    os::fd::AsRawFd,
    os::unix::{
        fs::FileExt,
        process::{CommandExt, ExitStatusExt, parent_id},
    },
    path::{Path, PathBuf},
    process::{Child, Command, ExitCode},
    sync::{
        Arc, OnceLock,
        atomic::{AtomicBool, Ordering},
    },
    thread,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use rustix::process::{Pid, Signal, kill_process, kill_process_group};
use signal_hook::consts::{SIGCHLD, SIGHUP, SIGINT, SIGTERM, SIGUSR1, SIGUSR2};

/// At entry to the Host, before any threads or pipes exist.
fn close_inherited() {
    close_fds::set_fds_cloexec(3, &[]);
}

static HOST: OnceLock<PathBuf> = OnceLock::new();
static LOCK: OnceLock<(PathBuf, String)> = OnceLock::new();

/// Once in the serving process, before it starts any threads.
pub fn install() -> io::Result<()> {
    close_inherited();
    signal_hook::flag::register(SIGCHLD, Arc::new(AtomicBool::new(false)))?;
    HOST.set(crate::limits::this_program()?)
        .map_err(|_| io::Error::other("already serving"))
}

/// Demo setup runs before the data folder exists. From here on, recovery waits for us. With the word that
/// [`begin`] gave.
pub fn in_folder(lock: &Path, word: &str) -> io::Result<()> {
    LOCK.set((lock.into(), word.into()))
        .map_err(|_| io::Error::other("only one data folder"))
}

/// Ends the word of a Host in the lock. Without it the Host closes.
const OPEN: char = '.';

/// Lets the guards of this process act, and none of an earlier one: also not a guard that was so slow that
/// it has the lock only now. Linux lets go of the locks of a process that ends before that process stops
/// being the parent, so a look at the parent alone would come too early. Only for who has the lock alone.
/// Returns the word.
pub fn begin(lock: &File) -> io::Result<String> {
    let now = SystemTime::now().duration_since(UNIX_EPOCH);
    let now = now.unwrap_or_default().as_nanos();
    lock.set_len(0)?;
    let word = format!("{}-{now}", std::process::id());
    lock.write_all_at(format!("{word}{OPEN}").as_bytes(), 0)?;
    Ok(word)
}

/// Every guard of this Host ends its command from now on, and a new one starts nothing. Who they are can
/// still be read. It takes no room on the disk. If it fails, they only end once this process is gone.
pub fn close(lock: &File, word: &str) -> io::Result<()> {
    lock.set_len(word.len() as u64)
}

fn said_in(lock: &File) -> io::Result<String> {
    let mut said = [0; 64];
    let read = loop {
        match lock.read_at(&mut said, 0) {
            Err(error) if error.kind() == io::ErrorKind::Interrupted => {}
            read => break read?,
        }
    };
    Ok(String::from_utf8_lossy(&said[..read]).into_owned())
}

/// Whether the Host with this word still wants what its guards do.
fn is_open(lock: &File, word: &str) -> bool {
    said_in(lock).is_ok_and(|said| said.strip_suffix(OPEN) == Some(word))
}

/// The guards of the Host that wrote its word into this lock last. None of an earlier one keeps the lock,
/// but one that was too slow has it until it has read the word. And an Orchard from before 2026-12-30 left
/// no word. Nobody can tell which process it is then. Another program can have the same words, such as one
/// that looks for them, so it also has to have this file open.
pub fn left(lock: &File) -> io::Result<Vec<u32>> {
    let said = said_in(lock)?;
    let word = said.trim_end_matches(OPEN);
    if word.is_empty() {
        return Ok(vec![]);
    }
    #[cfg(target_os = "linux")]
    {
        use std::os::unix::fs::MetadataExt;
        let ours = lock.metadata()?;
        let ours = (ours.dev(), ours.ino());
        let is_same = |to: &Path| fs::metadata(to).is_ok_and(|one| (one.dev(), one.ino()) == ours);
        let is_one = |all: &[u8]| {
            let mut words = all.split(|byte| *byte == 0).skip(1);
            words.next() == Some(b"guard-own") && words.next() == Some(word.as_bytes())
        };
        let all = fs::read_dir("/proc")?.filter_map(|entry| {
            let entry = entry.ok()?;
            let id = entry.file_name().to_str()?.parse().ok()?;
            let is_it = is_one(&fs::read(entry.path().join("cmdline")).ok()?);
            let mut open = fs::read_dir(is_it.then(|| entry.path().join("fd"))?).ok()?;
            open.any(|one| one.is_ok_and(|one| is_same(&one.path())))
                .then_some(id)
        });
        Ok(all.collect())
    }
    #[cfg(not(target_os = "linux"))]
    {
        let known = format!(" guard-own {word} ");
        let commands = asked("/bin/ps", &["-x", "-ww", "-o", "pid=,command="])?;
        let lines = commands.lines().filter(|line| line.contains(&known));
        let may: Vec<_> = lines
            .filter_map(|line| line.split_whitespace().next())
            .collect();
        if may.is_empty() {
            return Ok(vec![]);
        }
        let place = rustix::fs::getpath(lock)?;
        let place = place.to_str().map_err(io::Error::other)?;
        // It fails if one of them has ended meanwhile, and says the rest all the same.
        let ids = may.join(",");
        let open = asked(
            "/usr/sbin/lsof",
            &["-w", "-t", "-a", "-p", &ids, "--", place],
        )?;
        Ok(open.lines().filter_map(|id| id.parse().ok()).collect())
    }
}

/// Without a guard, because none starts anything while the Host closes.
#[cfg(not(target_os = "linux"))]
fn asked(program: &str, words: &[&str]) -> io::Result<String> {
    let mut command = Command::new(program);
    command.args(words).env_clear().env("LC_ALL", "C");
    let output = crate::group::listed(&mut command, Duration::from_secs(2))?;
    Ok(String::from_utf8_lossy(&output.stdout).into_owned())
}

pub fn command(program: impl AsRef<OsStr>) -> Command {
    named(program.as_ref(), program.as_ref())
}

pub fn named(program: &OsStr, name: &OsStr) -> Command {
    let Some(host) = HOST.get() else {
        let mut command = Command::new(program);
        command.arg0(name);
        return command;
    };
    let (lock, word) = match LOCK.get() {
        Some((lock, word)) => (lock.as_os_str(), word.clone()),
        None => (OsStr::new(""), std::process::id().to_string()),
    };
    let mut command = Command::new(host);
    command
        .arg("guard-own")
        .arg(word)
        .arg(lock)
        .arg(program)
        .arg(name);
    command
}

/// The guard makes its own session. A direct launch still needs a separate group.
pub(crate) fn separate(command: &mut Command) -> &mut Command {
    if HOST.get().is_none() {
        command.process_group(0);
    }
    command
}

/// Only for an uncollected child of this process. The guard has to live to collect its own.
pub(crate) fn force_one(child: &mut Child) {
    if HOST.get().is_some() {
        force(child);
    } else {
        let _ = child.kill();
    }
}

pub fn force(child: &Child) {
    let pid = Pid::from_child(child);
    if HOST.get().is_some() {
        let _ = kill_process(pid, Signal::USR1);
    } else {
        let _ = kill_process_group(pid, Signal::KILL);
        let _ = kill_process(pid, Signal::KILL);
    }
}

const REPORT: &str = "ORCHARD_GUARD_REPORT";
const AFTER: &str = "ORCHARD_GUARD_AFTER";
const MARK: &str = "ORCHARD_GUARD_MARK";
const FOLDER: &str = "ORCHARD_GUARD_FOLDER";
/// The program and all that it starts inherit it, and no other call has the same. A Mac shows that to the
/// guard, so it also finds what lost its parent.
const TRACE: &str = "ORCHARD_PLUGIN_START";

pub fn spawn(command: &mut Command) -> io::Result<Child> {
    crate::group::spawning(command)
}

/// What the command left goes on after its own end, such as the browser that the owner signs in with.
pub(crate) fn leave_background(command: &mut Command) {
    if HOST.get().is_some() {
        command.env(AFTER, "leave");
    }
}

/// What moved to a group of its own goes on after the command's own end, and the rest of its group ends.
pub(crate) fn leave_detached(command: &mut Command) {
    if HOST.get().is_some() {
        command.env(AFTER, "group");
    }
}

/// The same, but only if the command succeeds and the Host then says [`let_go`]. What it started may be
/// known to nobody else, so without that word nothing goes on. Start it with
/// [`crate::group::spawning_heard`], whose pipe says when the command has succeeded.
pub(crate) fn ask_first(command: &mut Command) {
    if HOST.get().is_some() {
        command.env(AFTER, "ask");
    }
}

/// Keeps `file` from right before the command starts until its guard has ended all that the command
/// started. It stays if the guard cannot know that, was ended itself, or let something go on. So whoever
/// finds it later, also after a restart of the Host, knows that something can have got away.
pub(crate) fn mark(command: &mut Command, mark: &StartMark) {
    if HOST.get().is_some() {
        command.env(MARK, &mark.file).env(FOLDER, &mark.folder);
    }
}

/// See [`mark`].
#[derive(Debug, Clone)]
pub struct StartMark {
    pub file: PathBuf,
    /// Where the agent of this start works, and nobody else.
    pub folder: PathBuf,
}

/// Whether what a command with this [`mark`] started can still run. Nothing outlasts a restart of the
/// computer.
pub fn may_be_left(mark: &Path) -> bool {
    match fs::read_to_string(mark) {
        Err(error) => error.kind() != io::ErrorKind::NotFound,
        Ok(began) => {
            began.is_empty() || crate::group::this_start().map_or(true, |now| now == began)
        }
    }
}

/// Only after the pipe has said that the command succeeded.
pub(crate) fn let_go(child: &Child) {
    let _ = kill_process(Pid::from_child(child), Signal::USR2);
}

/// Report only a definite failure to start. A guard that dies without replying may already
/// have started the action. The caller must then see a crash, never permission to try again.
pub(crate) fn starting(
    command: &mut Command,
    one: std::sync::MutexGuard<'_, ()>,
) -> io::Result<(Child, Option<io::PipeReader>)> {
    if HOST
        .get()
        .is_none_or(|host| host.as_os_str() != command.get_program())
        || command.get_args().next() != Some(OsStr::new("guard-own"))
    {
        return Ok((command.spawn()?, None));
    }
    let (mut read, write) = io::pipe()?;
    rustix::io::fcntl_setfd(&write, rustix::io::FdFlags::empty())?;
    let mut child = command.env(REPORT, write.as_raw_fd().to_string()).spawn()?;
    drop(write);
    drop(one);
    let mut bytes = [0; 4];
    if read.read_exact(&mut bytes).is_ok() && bytes != [0; 4] {
        let _ = child.wait();
        return Err(io::Error::from_raw_os_error(i32::from_ne_bytes(bytes)));
    }
    Ok((child, Some(read)))
}

pub fn main() -> ExitCode {
    match run() {
        Ok(code) => ExitCode::from(code),
        Err(error) => {
            eprintln!("orchard guard: {error}");
            ExitCode::from(127)
        }
    }
}

fn run() -> io::Result<u8> {
    rustix::process::setsid()?;
    let mut args = env::args_os().skip(2);
    let missing = || io::Error::other("incomplete command");
    let word = args.next().and_then(|word| word.into_string().ok());
    let word = word.ok_or_else(missing)?;
    let parent = word.split('-').next().and_then(|id| id.parse::<u32>().ok());
    let parent = parent.ok_or_else(missing)?;
    // Lock before reading the word. If a new Host already had the lock alone, it left another word, and
    // nothing can start.
    let path = args.next().ok_or_else(missing)?;
    let lock = (!path.is_empty()).then(|| File::open(path)).transpose()?;
    if let Some(file) = &lock {
        file.lock_shared()?;
    }
    let after = env::var(AFTER).unwrap_or_default();
    let report = env::var(REPORT).ok().and_then(|s| s.parse::<i32>().ok());
    let mut report = report
        .map(|fd| File::options().write(true).open(format!("/dev/fd/{fd}")))
        .transpose()?;
    #[cfg(target_os = "linux")]
    let keep = env::var(crate::leash::LEASH_END)
        .ok()
        .and_then(|s| s.parse::<i32>().ok());
    #[cfg(not(target_os = "linux"))]
    let keep: Option<i32> = None;
    close_fds::set_fds_cloexec(3, keep.as_slice());
    let mut command = Command::new(args.next().ok_or_else(missing)?);
    let mark = env::var_os(MARK).map(PathBuf::from);
    #[cfg(not(target_os = "linux"))]
    let folder = PathBuf::from(env::var_os(FOLDER).unwrap_or_default());
    let now = SystemTime::now().duration_since(UNIX_EPOCH);
    let trace = format!(
        "{}-{}",
        std::process::id(),
        now.unwrap_or_default().as_nanos()
    );
    command
        .env_remove(REPORT)
        .env_remove(AFTER)
        .env_remove(MARK)
        .env_remove(FOLDER)
        .envs(mark.as_ref().map(|_| (TRACE, &trace)));
    command
        .arg0(args.next().ok_or_else(missing)?)
        .args(args)
        .process_group(0);
    let stop = Arc::new(AtomicBool::new(false));
    let force = Arc::new(AtomicBool::new(false));
    for signal in [SIGTERM, SIGINT, SIGHUP] {
        signal_hook::flag::register(signal, stop.clone())?;
    }
    signal_hook::flag::register(SIGUSR1, force.clone())?;
    let kept = Arc::new(AtomicBool::new(false));
    signal_hook::flag::register(SIGUSR2, kept.clone())?;
    signal_hook::flag::register(SIGCHLD, Arc::new(AtomicBool::new(false)))?;
    #[cfg(target_os = "linux")]
    rustix::process::set_child_subreaper(Some(rustix::process::getpid()))?;
    let closes = || lock.as_ref().is_some_and(|lock| !is_open(lock, &word));
    // Once and for all, because one look at the word can fail and the next one work.
    let is_over = Cell::new(false);
    let given_up = || {
        let now = || parent_id() != parent || force.load(Ordering::Relaxed) || closes();
        is_over.set(is_over.get() || now());
        is_over.get()
    };
    if given_up() || stop.load(Ordering::Relaxed) {
        // No code, because that could count as an answer of the command that never ran.
        signal_hook::low_level::emulate_default_handler(Signal::KILL.as_raw())?;
        return Ok(1);
    }
    // Without a name for this start of the computer the mark simply holds for longer.
    let marked = mark.as_ref().map_or(Ok(()), |mark| {
        fs::write(mark, crate::group::this_start().unwrap_or_default())
    });
    let started = marked.and_then(|()| command.spawn());
    let unmark = || mark.as_ref().map(fs::remove_file);
    if started.is_err() {
        unmark();
    }
    if let Some(pipe) = &mut report {
        let error = started
            .as_ref()
            .err()
            .and_then(io::Error::raw_os_error)
            .unwrap_or(0);
        let _ = pipe.write_all(&error.to_ne_bytes());
    }
    let mut child = started?;
    let group = Pid::from_child(&child);
    let mut delay = Duration::from_micros(250);
    #[cfg(not(target_os = "linux"))]
    let mut tree = crate::group::Tree::new(std::process::id());
    #[cfg(not(target_os = "linux"))]
    let mut found = false;
    while !crate::group::has_ended(child.id())? {
        if given_up() {
            #[cfg(not(target_os = "linux"))]
            {
                // Standing still, it can neither start another one after this look nor end by itself.
                // Once it has ended, nothing leads to what has a session of its own. So it stands until
                // a look has worked, and whoever waits for the lock can name this guard.
                let _ = kill_process_group(group, Signal::STOP);
                while tree.look().is_err() {
                    thread::sleep(Duration::from_millis(100));
                }
                found = true;
                tree.signal_outside(Signal::KILL);
            }
            break;
        }
        if stop.swap(false, Ordering::Relaxed) {
            let _ = kill_process_group(group, Signal::TERM);
        }
        thread::sleep(delay);
        delay = (delay * 2).min(Duration::from_millis(20));
    }
    // The leader is our unreaped child until after the last signal.
    let interrupted = given_up();
    if interrupted || after != "leave" {
        let _ = kill_process_group(group, Signal::KILL);
    }
    let status = child.wait()?;
    let mut refused = after == "ask" && !status.success();
    if after == "ask" && !interrupted && !refused {
        // Its group is gone, so nothing of that can still write.
        let _ = report.iter_mut().try_for_each(|pipe| pipe.write_all(b"."));
        while !kept.load(Ordering::Relaxed) {
            if given_up() {
                refused = true;
                break;
            }
            thread::sleep(Duration::from_millis(1));
        }
    }
    #[cfg(not(target_os = "linux"))]
    if refused || !kept.load(Ordering::Relaxed) && given_up() {
        while !tree
            .stop_others(&mut || {})
            .is_ok_and(|left| left.is_empty())
        {
            thread::sleep(Duration::from_millis(100));
        }
        // If it had ended by itself before, what it started was nobody's by the time of that look.
        if found && status.signal() == Some(Signal::KILL.as_raw()) && mark.is_some() {
            // A process between them can have ended all the same, as daemons start.
            let name = format!(" {TRACE}=");
            if crate::hidden::stop_with(&mut tree, &name, &trace, &folder).is_ok() {
                unmark();
            }
        }
    }
    // Only Linux gives this process what detached itself. On a Mac nobody can tell any more whose it was
    // once its parent has ended, unless it is still in this session. Finding that takes a list of all
    // processes, which not every command that ends well can wait for, so there it goes on.
    #[cfg(target_os = "linux")]
    if interrupted || refused || after.is_empty() {
        crate::below::finish_children();
        unmark();
    }
    if let Some(signal) = status.signal() {
        signal_hook::low_level::emulate_default_handler(signal)?;
    }
    let code = status
        .code()
        .unwrap_or_else(|| 128 + status.signal().unwrap_or(0));
    Ok(u8::try_from(code).unwrap_or(1))
}
