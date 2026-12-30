//! For a Mac. On Linux nothing hides from a guard, see [`crate::below`]. A program can have a
//! session of its own and lose its parent before anybody looked. One trace is sure: `TMPDIR` in its
//! environment, which only this run has. macOS hides it for its own programs, such as `sleep`. Two
//! only say that it may be the run's: the folder that it works in, and the guard's session once the
//! guard itself is gone. Such a program can also be the owner's. So nothing ends it, and the log
//! names it. A program without any of these is not found.

use std::{io, path::PathBuf};

use crate::group::{Recorded, Seen, Stopped};

#[cfg(not(target_os = "linux"))]
mod mac;
#[cfg(not(target_os = "linux"))]
pub(crate) use mac::stop_with;

#[derive(Debug, Clone)]
pub struct Traces {
    pub folder: PathBuf,
    /// Every program that the run starts is told of it. No other run ever has the same.
    pub scratch: Option<PathBuf>,
}

/// Ends what surely belongs to a run whose guard an earlier Host started, after
/// [`crate::stop_guarded`]. Also says in a line for the log what only may belong to it, however it ends.
/// `unsure` keeps some of that from one try to the next.
pub fn stop_hidden(
    recorded: &Recorded,
    traces: &Traces,
    unsure: &mut Vec<Seen>,
) -> (io::Result<Stopped>, Option<String>) {
    #[cfg(target_os = "linux")]
    {
        let _ = (recorded, traces, unsure);
        (Ok(Stopped::left(vec![])), None)
    }
    #[cfg(not(target_os = "linux"))]
    {
        let mut tree = crate::group::Tree::with(recorded, &[]);
        traces.stop(&mut tree, recorded, unsure, &mut || {})
    }
}
