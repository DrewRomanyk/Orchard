//! What a run on a Mac left behind that hides from its guard: it has a session of its own and lost
//! its parent before anybody looked. One trace is sure: `TMPDIR` in its environment, which only this
//! run has. macOS hides it for its own programs, such as `sleep`. Two only say that it may be the
//! run's: the folder that it works in, and the guard's session once the guard itself is gone. Such a
//! program can also be the owner's. So nothing ends it, and the log names it. A program without any
//! of these is not found.
//!
//! On Linux nothing hides from a guard, see [`crate::below`].

use std::{io, path::PathBuf};

use crate::group::{Recorded, Stopped};

#[cfg(not(target_os = "linux"))]
mod mac;

/// What leads to the programs of one run.
#[derive(Debug, Clone)]
pub struct Traces {
    /// Where the agent works.
    pub folder: PathBuf,
    /// Its own folder for temporary files, which every program that it starts is told. No other run
    /// ever has the same.
    pub scratch: Option<PathBuf>,
}

/// Ends what surely belongs to a run whose guard an earlier Host started, after
/// [`crate::stop_guarded`]. Also says in a line for the log what only may belong to it.
pub fn stop_hidden(recorded: &Recorded, traces: &Traces) -> io::Result<(Stopped, Option<String>)> {
    #[cfg(target_os = "linux")]
    {
        let _ = (recorded, traces);
        Ok((Stopped::left(vec![]), None))
    }
    #[cfg(not(target_os = "linux"))]
    {
        let mut tree = crate::group::Tree::with(recorded, &[]);
        traces.stop(&mut tree, recorded, &mut || {})
    }
}
