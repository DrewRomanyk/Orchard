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
    #[cfg(target_os = "linux")]
    way_in: Option<crate::WayIn>,
}

impl Served {
    /// `held` comes from [`crate::CheckRoom::leashed`]. After the end, ask the
    /// [`crate::Attempt`] whether something is left.
    pub fn start(held: &Launch) -> Result<Self> {
        Self::launch(command(held))
    }

    /// The same, and whoever opens the port of `way_in` on this computer reaches the server that
    /// listens on it in the room. See [`crate::WayIn`].
    #[cfg(target_os = "linux")]
    pub fn start_open(held: &Launch, mut way_in: crate::WayIn) -> Result<Self> {
        let mut command = command(held);
        way_in.lead_into(&mut command)?;
        let mut served = Self::launch(command)?;
        way_in.begin()?;
        served.way_in = Some(way_in);
        Ok(served)
    }

    fn launch(mut command: Command) -> Result<Self> {
        // Whatever fails from here on, dropping this ends it.
        let mut served = Self {
            leash: spawning(&mut command)?,
            ended: None,
            printed: Arc::default(),
            readers: Vec::new(),
            #[cfg(target_os = "linux")]
            way_in: None,
        };
        if let Some(out) = served.leash.stdout.take() {
            served.readers.push(read(out, &served.printed)?);
        }
        if let Some(err) = served.leash.stderr.take() {
            served.readers.push(read(err, &served.printed)?);
        }
        Ok(served)
    }

    /// How it ended, or `None` while it runs.
    pub fn ended(&mut self) -> io::Result<Option<ExitStatus>> {
        if self.ended.is_none() {
            self.ended = self.leash.try_wait()?;
        }
        // Nobody is there any more, so the port is free for others.
        #[cfg(target_os = "linux")]
        if self.ended.is_some() {
            self.way_in = None;
        }
        Ok(self.ended)
    }

    /// Whether a server in the room listens on the port of the way in. An error means that nobody
    /// knows. Without a way in nobody does.
    #[cfg(target_os = "linux")]
    pub fn is_answered(&self) -> Result<bool> {
        let way_in = self.way_in.as_ref();
        Ok(way_in.map_or(Ok(false), crate::WayIn::is_answered)?)
    }

    /// The end of what it printed until now.
    pub fn printed(&self) -> String {
        let printed = self.printed.lock().unwrap_or_else(PoisonError::into_inner);
        plain(&printed, LONGEST)
    }

    /// Asks the leash to end everything, and waits for that.
    pub fn stop(&mut self) {
        #[cfg(target_os = "linux")]
        drop(self.way_in.take());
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

fn command(held: &Launch) -> Command {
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
    command
}

impl Drop for Served {
    fn drop(&mut self) {
        self.stop();
    }
}

fn read(
    mut from: impl Read + Send + 'static,
    to: &Arc<Mutex<Vec<u8>>>,
) -> io::Result<JoinHandle<()>> {
    let to = Arc::clone(to);
    thread::Builder::new().spawn(move || {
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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::group::{Recorded, State, Table};

    /// The folder has to stay while it runs.
    fn serve(script: &str) -> (tempfile::TempDir, Served) {
        let folder = tempfile::tempdir().unwrap();
        let held = Launch {
            program: "/bin/sh".into(),
            args: vec!["-c".into(), script.into()],
            env: vec![("PATH".into(), "/usr/bin:/bin".into())],
            folder: folder.path().into(),
            stdin: None,
        };
        let served = Served::start(&held).unwrap();
        (folder, served)
    }

    fn until_printed(served: &Served, words: &[&str]) {
        let end = Instant::now() + Duration::from_secs(10);
        while !words.iter().all(|word| served.printed().contains(word)) {
            assert!(Instant::now() < end, "{}", served.printed());
            thread::sleep(TICK);
        }
    }

    #[test]
    fn dropping_it_ends_it_and_the_last_words_stay_until_then() {
        // All in one stream. Of two, either can be read last and push the other one out.
        let (_folder, mut served) = serve("seq 5000; echo Ready.; exec sleep 600");
        let group = served.leash.id();
        let started = Table::read().unwrap().started(group).unwrap().to_owned();
        let recorded = Recorded { group, started };
        until_printed(&served, &["\n5000\nReady.\n"]);
        assert!(served.printed().len() <= LONGEST + 3 && !served.printed().contains("\n1\n"));
        assert_eq!(served.ended().unwrap(), None);
        assert_eq!(recorded.state().unwrap(), State::Running);
        drop(served);
        assert_ne!(recorded.state().unwrap(), State::Running);
    }

    #[test]
    fn it_keeps_what_comes_through_either_stream() {
        let (_folder, served) = serve("echo Ready.; echo Careful. >&2; exec sleep 600");
        until_printed(&served, &["Ready.\n", "Careful.\n"]);
    }
}
