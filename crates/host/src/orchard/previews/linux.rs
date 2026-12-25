//! The room has a network of its own, so a page that answers is always from this try. Orchard holds
//! the port on this computer from before the start until the end.

use orchard_runner::{Attempt, Launch, Result, Served, WayIn};

use super::{Look, PREVIEW_PORTS, unknown};

/// Always the first free one. Whoever opens Orchard from another computer has to pass it on.
pub(super) struct Way(WayIn);

impl Way {
    pub(super) fn free() -> Result<Option<Self>> {
        Ok(WayIn::open(PREVIEW_PORTS)?.map(Self))
    }

    pub(super) fn port(&self) -> u16 {
        self.0.port()
    }

    pub(super) fn start(self, held: &Launch) -> Result<Served> {
        Served::start_open(held, self.0)
    }
}

pub(super) fn look(_: &Attempt, program: &Served, _: u16) -> Look {
    match program.is_answered() {
        Ok(true) => Look::Open,
        Ok(false) => Look::Silent,
        Err(error) => unknown(&error),
    }
}
