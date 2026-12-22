//! Git, processes and agent tools for the Host. It keeps no state and knows no store.

mod error;
mod git;
mod group;
mod private;
mod text;

pub use error::{Error, Result};
pub use git::{
    Aside, Branch, Changes, Commit, FileChange, Kept, LeftOut, Name, Project, Reason, Written, park,
};
pub use group::{Recorded, State, Stopped, stop_recorded};
