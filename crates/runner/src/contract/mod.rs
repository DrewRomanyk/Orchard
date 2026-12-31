//! What a closed room for a whole agent may hold.

mod plan;
mod words;

pub use plan::RoomPlan;
pub(crate) use plan::{is_not_home, stays_out};
pub use words::*;
