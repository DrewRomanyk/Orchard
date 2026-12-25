//! What a run on a Mac left behind that hides from its guard: it has a session of its own and lost
//! its parent before anybody looked. Two traces are left. One is in the environment, and only this
//! run has that. macOS hides it for its own programs, such as `sleep`. The other one is the folder
//! that a program works in, and that can also be the owner's. So nothing ends such a program, and
//! the log names it. A program without both traces is not found.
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
