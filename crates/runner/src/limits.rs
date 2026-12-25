//! What keeps an agent or a check from filling the disk with one file or taking every process the
//! owner may have. A small step of the `orchard` program, [`main`], sets both limits for itself
//! and then becomes the agent. The guard cannot do that for itself, because it has to stay without
//! limits to clean up, and a limit put on a program that already runs would miss what it started.
//! A shell could be the step, but each has other words for a limit, and some set it only until
//! somebody raises it again.

use std::{
    fs, io,
    os::unix::process::CommandExt,
    path::{Path, PathBuf},
    process::{Command, ExitCode},
};

use rustix::process::{Resource, Rlimit, getrlimit, setrlimit};

use crate::group::Table;

/// The first argument for [`main`]. Every program that runs [`crate::guard::main`] or
/// [`crate::leash::main`] has to know it too.
pub const LIMITED: &str = "limited";

/// The largest file a worker or a check may write.
const LARGEST_FILE: u64 = 8 * 1024 * 1024 * 1024;
/// How many more processes than now may run. The system counts all of the owner's together, and
/// Linux counts every thread as one. So whatever the owner starts later uses this up as well, and
/// builds and browsers beside a long run start thousands of threads.
const MORE_PROCESSES: u64 = if cfg!(target_os = "linux") {
    4000
} else {
    1000
};
/// Left for the owner, and for finding and stopping what runs away.
const SPARE: u64 = 200;
/// With less than this an agent would only fail in ways that nobody understands.
const LEAST: u64 = 100;

/// The program and its arguments, started so that neither it nor its children can undo the limits.
pub(crate) fn limited(program: &Path, args: &[String]) -> io::Result<Command> {
    let file = LARGEST_FILE.min(allowed(Resource::Fsize));
    let running = Table::read()?.tasks();
    let room = room(Path::new("/sys/fs/cgroup"), &own_cgroup());
    let allowed = allowed(Resource::Nproc).min(running.saturating_add(room));
    let processes = processes(running, allowed)?;
    let mut command = Command::new(this_program()?);
    command
        .args([LIMITED, &file.to_string(), &processes.to_string()])
        .arg(program)
        .args(args);
    Ok(command)
}

/// `args` come from [`limited`], after the first one.
pub fn main(args: &[String]) -> ExitCode {
    let Err(error) = become_limited(args) else {
        return ExitCode::FAILURE;
    };
    eprintln!("orchard: {error}");
    ExitCode::from(127)
}

/// Only comes back if it failed.
fn become_limited(args: &[String]) -> io::Result<()> {
    let wrong = || io::Error::other("Orchard starts this itself");
    let [file, processes, program, args @ ..] = args else {
        return Err(wrong());
    };
    for (resource, most) in [(Resource::Fsize, file), (Resource::Nproc, processes)] {
        let most = Some(most.parse().map_err(|_| wrong())?);
        let limit = Rlimit {
            current: most,
            maximum: most,
        };
        setrlimit(resource, limit)?;
    }
    let error = Command::new(program).args(args).exec();
    let why = format!("cannot start {program}: {error}");
    Err(io::Error::new(error.kind(), why))
}

/// What the owner's own limits leave. Orchard never loosens one.
fn allowed(resource: Resource) -> u64 {
    let limit = getrlimit(resource);
    let most = |limit: Option<u64>| limit.unwrap_or(u64::MAX);
    most(limit.current).min(most(limit.maximum))
}

/// Where Linux keeps this process among its control groups. Empty elsewhere, and with the first
/// version of them, which has no such line.
fn own_cgroup() -> String {
    let groups = fs::read_to_string("/proc/self/cgroup").unwrap_or_default();
    let own = groups.lines().find_map(|line| line.strip_prefix("0::/"));
    own.unwrap_or_default().into()
}

/// How many more processes this control group and all above it take. A container has such a limit.
fn room(root: &Path, cgroup: &str) -> u64 {
    let read = |path: PathBuf| fs::read_to_string(path).ok()?.trim().parse::<u64>().ok();
    let own = root.join(cgroup);
    let groups = own.ancestors().take_while(|group| group.starts_with(root));
    // Without a limit there is no file, or it says "max".
    let rooms = groups.filter_map(|group| {
        let most = read(group.join("pids.max"))?;
        Some(most.saturating_sub(read(group.join("pids.current"))?))
    });
    rooms.min().unwrap_or(u64::MAX)
}

fn processes(running: u64, allowed: u64) -> io::Result<u64> {
    let most = allowed.saturating_sub(SPARE);
    if most < running + LEAST {
        return Err(io::Error::other(format!(
            "too few processes are left to start this. You may run {allowed}, and {running} run \
             now. Raise the limit for processes, which most shells call `ulimit -u` and a \
             container calls `pids.max`"
        )));
    }
    Ok(most.min(running + MORE_PROCESSES))
}

/// Linux finds the running program even after an update replaced its file.
fn this_program() -> io::Result<PathBuf> {
    match cfg!(target_os = "linux") {
        true => Ok("/proc/self/exe".into()),
        false => std::env::current_exe(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_limit_leaves_enough_or_is_told() {
        let most = if cfg!(target_os = "linux") {
            4400
        } else {
            1400
        };
        assert_eq!(processes(400, u64::MAX).unwrap(), most);
        assert_eq!(processes(400, 1000).unwrap(), 800);
        assert_eq!(processes(400, 700).unwrap(), 500);
        for allowed in [0, 200, 400, 699] {
            let why = processes(400, allowed).unwrap_err().to_string();
            assert!(
                why.contains(&format!("may run {allowed}, and 400")),
                "{why}"
            );
        }
    }

    #[test]
    fn the_fullest_control_group_on_the_way_up_counts() {
        let root = tempfile::tempdir().unwrap();
        let inner = root.path().join("outer/inner");
        fs::create_dir_all(&inner).unwrap();
        let room = || room(root.path(), "outer/inner");
        assert_eq!(room(), u64::MAX);
        let limit = |group: &Path, most: &str, now: &str| {
            fs::write(group.join("pids.max"), format!("{most}\n")).unwrap();
            fs::write(group.join("pids.current"), format!("{now}\n")).unwrap();
        };
        limit(&inner, "max", "3");
        assert_eq!(room(), u64::MAX);
        limit(root.path(), "2048", "48");
        assert_eq!(room(), 2000);
        limit(&root.path().join("outer"), "500", "400");
        assert_eq!(room(), 100);
        limit(&inner, "5", "6");
        assert_eq!(room(), 0);
    }
}
