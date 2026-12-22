//! The small process between the Host and an agent. The Host starts it as the leader of a new
//! process group, records it, and only then says go. The `orchard` program runs [`main`] as a
//! subcommand.

use std::{
    fs::File,
    io::{self, BufRead, Read},
    os::unix::process::ExitStatusExt,
    process::{Child, Command, ExitCode, ExitStatus, Stdio},
    sync::{
        Arc, Mutex, PoisonError,
        atomic::{AtomicBool, Ordering},
    },
    thread,
    time::{Duration, Instant},
};

use rustix::process::{Pid, Signal, kill_process};
use signal_hook::consts::{SIGHUP, SIGINT, SIGTERM};

use crate::{
    group::{Seen, Tree, runs, spawning},
    run::{LEFTOVER_GRACE, Launch},
};

const LONGEST_GO: u64 = 4 * 1024 * 1024;
const GRACE: Duration = Duration::from_secs(5);

/// Waits for one line on stdin that says what to start. Without it, nothing starts.
/// When stdin ends later, the Host is gone, and so the whole group is stopped. The guard also
/// outlives what the agent left running, because a group without its guard belongs to nobody that
/// the next Host could recognize.
pub fn main() -> ExitCode {
    match guard() {
        Ok(code) => code,
        Err(error) => {
            eprintln!("orchard guard: {error}");
            ExitCode::from(127)
        }
    }
}

fn guard() -> io::Result<ExitCode> {
    // The Host signals the whole group. The guard outlives that, to finish the job if the Host
    // dies halfway. A caught signal goes back to normal in the program started below.
    for signal in [SIGTERM, SIGINT, SIGHUP] {
        signal_hook::flag::register(signal, Arc::new(AtomicBool::new(false)))?;
    }
    let mut stdin = io::BufReader::new(io::stdin());
    let mut line = Vec::new();
    (&mut stdin).take(LONGEST_GO).read_until(b'\n', &mut line)?;
    if line.pop() != Some(b'\n') {
        return Ok(ExitCode::SUCCESS);
    }
    let launch: Launch = serde_json::from_slice(&line)?;
    let mut child = start(&launch)?;

    let stopping = Arc::new(Mutex::new(false));
    let ended = Arc::new(AtomicBool::new(false));
    let watch = (Arc::clone(&stopping), Arc::clone(&ended));
    thread::spawn(move || {
        let _ = io::copy(&mut stdin, &mut io::sink());
        *watch.0.lock().unwrap_or_else(PoisonError::into_inner) = true;
        stop_all(&watch.1)
    });

    let status = child.wait()?;
    ended.store(true, Ordering::SeqCst);
    stop_leftovers();
    let stopping = stopping.lock().unwrap_or_else(PoisonError::into_inner);
    if *stopping {
        drop(stopping);
        // The other thread ends this process together with the group.
        loop {
            thread::park();
        }
    }
    Ok(code(status))
}

fn start(launch: &Launch) -> io::Result<Child> {
    let input = match &launch.stdin {
        Some(path) => File::open(path)?.into(),
        None => Stdio::null(),
    };
    let mut command = Command::new(&launch.program);
    command
        .args(&launch.args)
        .env_clear()
        .envs(launch.env.iter().map(|(k, v)| (k, v)))
        .current_dir(&launch.folder)
        .stdin(input);
    spawning(&mut command).map_err(|error| {
        let program = launch.program.display();
        io::Error::new(error.kind(), format!("cannot start {program}: {error}"))
    })
}

/// Ends every other process of the group. Not by a signal to the group, which would end the guard
/// and lose the agent's exit code. That is still better than leaving something behind, so it
/// comes last, also if the processes cannot be listed.
fn stop_leftovers() {
    let mut tree = Tree::new(std::process::id());
    for (signal, limit) in [(Signal::TERM, LEFTOVER_GRACE), (Signal::KILL, GRACE)] {
        let end = Instant::now() + limit;
        let mut told = Vec::new();
        while Instant::now() < end {
            let Ok(left) = others(&mut tree) else {
                thread::sleep(Duration::from_millis(50));
                continue;
            };
            if left.is_empty() {
                return;
            }
            for process in left {
                // Once is enough for each, but new ones can appear meanwhile.
                if let Some(id) = Pid::from_raw(process.id.cast_signed())
                    && !told.contains(&process)
                {
                    let _ = kill_process(id, signal);
                    told.push(process);
                }
            }
            thread::sleep(Duration::from_millis(50));
        }
    }
    tree.signal(Signal::KILL);
}

/// The program that lists processes is one of ours too, but it has ended by then.
fn others(tree: &mut Tree) -> io::Result<Vec<Seen>> {
    let mut all = tree.look()?;
    all.retain(|process| process.id != std::process::id() && runs(process.id));
    Ok(all)
}

fn stop_all(ended: &AtomicBool) -> ! {
    let mut tree = Tree::new(std::process::id());
    // If processes cannot be listed, the group is still stopped below.
    let _ = tree.look();
    tree.signal(Signal::TERM);
    let end = Instant::now() + GRACE;
    while !ended.load(Ordering::SeqCst) && Instant::now() < end {
        thread::sleep(Duration::from_millis(50));
    }
    let _ = tree.look();
    tree.signal_outside(Signal::KILL);
    // This includes the guard itself.
    tree.signal(Signal::KILL);
    std::process::exit(1)
}

/// The agent's own exit code, or 128 and the signal, as shells do.
fn code(status: ExitStatus) -> ExitCode {
    let code = status
        .code()
        .unwrap_or_else(|| 128 + status.signal().unwrap_or(0));
    ExitCode::from(u8::try_from(code).unwrap_or(1))
}
