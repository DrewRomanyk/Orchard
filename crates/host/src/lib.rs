//! The Host: sign-in, HTTP, the event stream, worker sessions and the MCP bridge.
//!
//! The owner's side is in [`owner`], a run's side in [`worker`], and that of a connected tool,
//! which reads and leaves drafts, in [`reader`]. They share no route, no credential and no code path. What they
//! do is behind [`desk`].

pub mod bridge;
pub mod by_use;
mod crowd;
pub mod data;
pub mod desk;
mod door;
mod evidence_file;
mod feed;
mod files;
mod guard;
pub mod link;
pub mod orchard;
pub mod own_parts;
mod owner;
mod panel;
mod proof;
mod reader;
mod room_tools;
mod run_file;
mod schema;
mod secret;
mod server;
mod tools;
mod turns;
pub mod types;
mod worker;

use std::time::Duration;

pub use door::Door;
pub use feed::Feed;
pub use files::Files;
pub use proof::HostKey;
pub use reader::ReaderTool;
pub use room_tools::{AboutSessions, RoomTools};
pub use run_file::RunFile;
pub use secret::hash;
pub use server::{Access, Host, Settings, own_name, routes};
pub use tools::Tool;

/// Where a Host listens if nobody says another number.
pub const PORT: u16 = 4777;

/// What a client may cost and how long things last.
#[derive(Clone, Debug)]
pub struct Limits {
    pub code_life: Duration,
    pub session_life: Duration,
    pub body_bytes: usize,
    /// For the headers and for the body, each.
    pub receive_time: Duration,
    /// For the owner and the runs together.
    pub connections: usize,
    /// For everyone who has not shown who they are. Beyond this the oldest one is closed.
    pub strangers: usize,
    pub event_streams: usize,
    pub heartbeat: Duration,
    /// How long changes in progress may still take when the Host stops.
    pub last_changes: Duration,
}

impl Default for Limits {
    fn default() -> Self {
        Self {
            code_life: Duration::from_secs(10 * 60),
            session_life: Duration::from_secs(12 * 60 * 60),
            body_bytes: 1024 * 1024,
            receive_time: Duration::from_secs(10),
            // Together well below the 256 files that macOS lets a program open.
            connections: 96,
            strangers: 32,
            event_streams: 16,
            heartbeat: Duration::from_secs(15),
            last_changes: Duration::from_secs(5),
        }
    }
}
