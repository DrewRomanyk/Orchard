//! The small process between the Host and an agent. It leads a session and a process group of its
//! own. The Host waits for that, records it, and only then says go. The `orchard` program runs [`main`] as a
//! subcommand.

use std::{
    fs::File,
    io::{self, BufRead, Read},
    path::Path,
    process::{Child, Command, ExitCode, Stdio},
    sync::{Arc, atomic::AtomicBool},
    time::Duration,
};

use signal_hook::consts::{SIGCHLD, SIGHUP, SIGINT, SIGTERM};

use crate::{
    group::{Recorded, Seen, Stopped, spawning},
    limits::limited,
    run::Launch,
};

const LONGEST_GO: u64 = 4 * 1024 * 1024;
pub(crate) const GRACE: Duration = Duration::from_secs(5);

/// Before the path of the record, for a guard that lets a room see when it is gone.
pub(crate) const HOLDS: &str = "holds";
/// And for a room with a process list of its own, in which only what runs there counts. See
/// [`limited`].
pub(crate) const COUNTS_APART: &str = "counts-apart";

/// What the words before the path of the record say.
#[derive(Clone, Copy, Default)]
pub(crate) struct Around {
    pub holds: bool,
    pub counts_apart: bool,
}

impl Around {
    fn from(words: &[String]) -> Option<Self> {
        let mut around = Self::default();
        for word in words {
            match word.as_str() {
                HOLDS => around.holds = true,
                COUNTS_APART => around.counts_apart = true,
                _ => return None,
            }
        }
        Some(around)
    }
}

/// `args` ends with the path that [`crate::Waiting::start`] was given. Waits for one line on stdin that
/// says what to start. Without it, nothing starts.
/// When stdin ends later, the Host is gone, and so everything is stopped. The guard also outlives
/// what the agent left running, because a group without its guard belongs to nobody that the next
/// Host could recognize.
pub fn main(args: &[String]) -> ExitCode {
    let known = args.split_last();
    let known = known.and_then(|(record, words)| Some((record, Around::from(words)?)));
    let done = match known {
        Some((record, around)) => guard(Path::new(record), around),
        None => Err(io::Error::other("it needs the path of its record")),
    };
    match done {
        Ok(code) => code,
        Err(error) => {
            eprintln!("orchard guard: {error}");
            ExitCode::from(127)
        }
    }
}

fn guard(record: &Path, around: Around) -> io::Result<ExitCode> {
    // Away from the terminal that the Host was started in. An agent could type a command into that
    // one, and it would run as the owner.
    rustix::process::setsid()?;
    // The Host signals the whole group. The guard outlives that, to finish the job if the Host
    // dies halfway. If whoever started the Host ignores the ends of children, the system collects
    // them by itself, and a number could be used again before a signal to it. So those are caught
    // too. A caught signal goes back to normal in the program started below.
    for signal in [SIGTERM, SIGINT, SIGHUP, SIGCHLD] {
        signal_hook::flag::register(signal, Arc::new(AtomicBool::new(false)))?;
    }
    let mut stdin = io::BufReader::new(io::stdin());
    let mut line = Vec::new();
    (&mut stdin).take(LONGEST_GO).read_until(b'\n', &mut line)?;
    if line.pop() != Some(b'\n') {
        return Ok(ExitCode::SUCCESS);
    }
    let launch: Launch = serde_json::from_slice(&line)?;
    #[cfg(target_os = "linux")]
    return crate::below::run(&launch, stdin, record, around);
    #[cfg(not(target_os = "linux"))]
    {
        let _ = (record, around);
        crate::by_group::run(&launch, stdin)
    }
}

/// Stops an agent that an earlier Host started. `record` is what [`crate::Waiting::start`] was
/// given, and `known` what an earlier try returned.
pub fn stop_guarded(
    recorded: &Recorded,
    record: &Path,
    known: &[Seen],
    grace: Duration,
) -> io::Result<Stopped> {
    #[cfg(target_os = "linux")]
    return crate::below::stop(recorded, record, known, grace);
    #[cfg(not(target_os = "linux"))]
    {
        let _ = record;
        crate::group::stop_recorded(recorded, known, grace)
    }
}

/// The agent's exit code, if it has ended but its guard is still busy with what it left.
pub(crate) fn agent_ended(record: &Path) -> Option<u8> {
    #[cfg(target_os = "linux")]
    return crate::below::Record::read(record).ok()??.agent;
    #[cfg(not(target_os = "linux"))]
    {
        let _ = record;
        None
    }
}

/// `counts_apart` as for [`limited`].
pub(crate) fn command(launch: &Launch, counts_apart: bool) -> io::Result<Command> {
    let input = match &launch.stdin {
        Some(path) => File::open(path)?.into(),
        None => Stdio::null(),
    };
    let mut command = limited(&launch.program, &launch.args, counts_apart)?;
    command
        .env_clear()
        .envs(launch.env.iter().map(|(k, v)| (k, v)))
        .current_dir(&launch.folder)
        .stdin(input);
    Ok(command)
}

pub(crate) fn spawned(command: &mut Command, launch: &Launch) -> io::Result<Child> {
    spawning(command).map_err(|error| {
        let program = launch.program.display();
        io::Error::new(error.kind(), format!("cannot start {program}: {error}"))
    })
}
