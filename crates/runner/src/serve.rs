//! Holds a program that goes on until somebody ends it, such as a server that the owner looks at.

use std::{
    io::{self, Read},
    os::unix::process::CommandExt,
    process::{Child, Command, ExitStatus, Stdio},
    sync::{Arc, Mutex, PoisonError},
    thread::{self, JoinHandle},
    time::{Duration, Instant},
};

use rustix::process::{Pid, Signal, kill_process_group};

use crate::{error::Result, group::spawning, run::Launch, text::plain};

/// The last bytes it printed that are kept.
const LONGEST: usize = 8000;
/// The leash needs this at most, see its own limits.
const LIMIT: Duration = Duration::from_secs(20);
const TICK: Duration = Duration::from_millis(20);

/// Dropping this ends it.
pub struct Served {
    leash: Child,
    ended: Option<ExitStatus>,
    printed: Arc<Mutex<Vec<u8>>>,
    readers: Vec<JoinHandle<()>>,
}

impl Served {
    /// `held` comes from [`crate::CheckRoom::leashed`]. After the end, ask the
    /// [`crate::Attempt`] whether something is left.
    pub fn start(held: &Launch) -> Result<Self> {
        let mut command = Command::new(&held.program);
        command
            .args(&held.args)
            .env_clear()
            .envs(held.env.iter().map(|(key, value)| (key, value)))
            .current_dir(&held.folder)
            .process_group(0)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        let mut leash = spawning(&mut command)?;
        let printed = Arc::default();
        let out = leash.stdout.take().map(|out| read(out, &printed));
        let err = leash.stderr.take().map(|err| read(err, &printed));
        Ok(Self {
            leash,
            ended: None,
            readers: out.into_iter().chain(err).collect(),
            printed,
        })
    }

    /// How it ended, or `None` while it runs.
    pub fn ended(&mut self) -> io::Result<Option<ExitStatus>> {
        if self.ended.is_none() {
            self.ended = self.leash.try_wait()?;
        }
        Ok(self.ended)
    }

    /// The end of what it printed until now.
    pub fn printed(&self) -> String {
        let printed = self.printed.lock().unwrap_or_else(PoisonError::into_inner);
        plain(&printed, LONGEST)
    }

    /// Asks the leash to end everything, and waits for that.
    pub fn stop(&mut self) {
        self.signal(Signal::TERM);
        if !self.wait(LIMIT) {
            self.signal(Signal::KILL);
            self.wait(LIMIT);
        }
        // A program that got away can hold them open for ever.
        let end = Instant::now() + Duration::from_secs(1);
        while Instant::now() < end && !self.readers.iter().all(JoinHandle::is_finished) {
            thread::sleep(TICK);
        }
    }

    /// Only while nobody else can have its number.
    fn signal(&mut self, signal: Signal) {
        if matches!(self.ended(), Ok(None)) {
            let _ = kill_process_group(Pid::from_child(&self.leash), signal);
        }
    }

    fn wait(&mut self, limit: Duration) -> bool {
        let end = Instant::now() + limit;
        while !matches!(self.ended(), Ok(Some(_))) {
            if Instant::now() >= end {
                return false;
            }
            thread::sleep(TICK);
        }
        true
    }
}

impl Drop for Served {
    fn drop(&mut self) {
        self.stop();
    }
}

fn read(mut from: impl Read + Send + 'static, to: &Arc<Mutex<Vec<u8>>>) -> JoinHandle<()> {
    let to = Arc::clone(to);
    thread::spawn(move || {
        let mut part = [0; 4096];
        loop {
            match from.read(&mut part) {
                Ok(0) => return,
                Ok(count) => {
                    let mut all = to.lock().unwrap_or_else(PoisonError::into_inner);
                    all.extend_from_slice(&part[..count]);
                    let old = all.len().saturating_sub(LONGEST);
                    all.drain(..old);
                }
                Err(error) if error.kind() == io::ErrorKind::Interrupted => {}
                Err(_) => return,
            }
        }
    })
}
