use std::{io, path::Path, process::Command};

use rustix::process::{Resource, getrlimit};

use crate::group::Table;

/// The largest file a worker or a check may write.
const FILE_BLOCKS: u64 = 8 * 1024 * 1024 * 1024 / 512;
/// How many more processes than now may run. The system only counts all of the owner's together.
const MORE_PROCESSES: u64 = 1000;
/// Left for the owner, and for finding and stopping what runs away.
const SPARE: u64 = 200;

/// Sets both limits for good and then becomes the program. A shell does this because Rust can
/// only do it for its own process, which has to stay without limits to clean up.
const SCRIPT: &str = r#"ulimit -f "$1" && ulimit -u "$2" && shift 2 && exec "$@""#;

/// The program and its arguments, started so that neither it nor its children can fill the disk
/// with one file or take every process the owner may have.
pub fn limited(program: &Path, args: &[String]) -> io::Result<Command> {
    // The shell's own words for this would be less clear.
    if program.is_absolute() && !program.is_file() {
        return Err(io::Error::new(
            io::ErrorKind::NotFound,
            format!("cannot start {}: there is no such file", program.display()),
        ));
    }
    let running = Table::read()?.len() as u64;
    let most = getrlimit(Resource::Nproc).current.unwrap_or(u64::MAX);
    let processes = (running + MORE_PROCESSES).min(most.saturating_sub(SPARE));
    let mut command = Command::new("/bin/sh");
    command
        .args(["-c", SCRIPT, "sh"])
        .args([FILE_BLOCKS.to_string(), processes.to_string()])
        .arg(program)
        .args(args);
    Ok(command)
}
