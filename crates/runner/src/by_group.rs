//! The guard's work where the system cannot give it whatever detaches below it, which is on a Mac.
//! It knows its own group, and what it sees leaving that.

use std::{
    io::{self, Read},
    os::unix::process::ExitStatusExt,
    process::{ExitCode, ExitStatus},
    sync::{
        Arc, Mutex, PoisonError,
        atomic::{AtomicBool, Ordering},
    },
    thread,
    time::{Duration, Instant},
};

use rustix::process::Signal;

use crate::{
    group::Tree,
    guard::{GRACE, command, spawned},
    run::Launch,
};

pub(crate) fn run(launch: &Launch, mut stdin: impl Read + Send + 'static) -> io::Result<ExitCode> {
    let mut child = spawned(&mut command(launch, false)?, launch)?;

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

/// Ends every other process of the group. If that fails, the whole group goes, with the guard and
/// the agent's exit code. That is still better than leaving something behind.
fn stop_leftovers() {
    let mut tree = Tree::new(std::process::id());
    if !tree
        .stop_others(&mut || {})
        .is_ok_and(|left| left.is_empty())
    {
        tree.signal(Signal::KILL);
    }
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
