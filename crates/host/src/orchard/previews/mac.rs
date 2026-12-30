//! The program listens on this computer itself. So at each look Orchard asks the system whose
//! program has the port.

use orchard_runner::{Attempt, Launch, Listening, Result, Served, free_port};

use super::{Look, PREVIEW_PORTS, unknown};

const STRANGER: &str = "Orchard could not be sure that the page is from this result: something \
    else listens on its port. That is another program, or a server that its command put into the \
    background. The command has to stay in the foreground.";
const FOR_EVERYONE: &str = "The program listens on all addresses, so other computers in your \
    network could open it. It has to listen at 127.0.0.1 only.";

/// A port on which nobody listened a moment ago.
pub(super) struct Way(u16);

impl Way {
    pub(super) fn free() -> Result<Option<Self>> {
        Ok(free_port(PREVIEW_PORTS)?.map(Self))
    }

    pub(super) fn port(&self) -> u16 {
        self.0
    }

    pub(super) fn start(self, held: &Launch) -> Result<Served> {
        Served::start(held)
    }
}

pub(super) fn look(attempt: &Attempt, _: &Served, port: u16) -> Look {
    judge(attempt.who_listens(port))
}

fn judge(who: Result<Listening>) -> Look {
    match who {
        Ok(Listening::Ours) => Look::Open,
        Ok(Listening::Nobody) => Look::Silent,
        Ok(Listening::Stranger) => Look::Over(STRANGER.into()),
        Ok(Listening::OursForEveryone) => Look::Over(FOR_EVERYONE.into()),
        Err(error) => unknown(&error),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg_attr(on_a_mac_too, doc = "Who has a port is found out in another way")]
    #[test]
    fn only_a_look_that_finds_nobody_else_is_open() {
        assert_eq!(judge(Ok(Listening::Ours)), Look::Open);
        assert_eq!(judge(Ok(Listening::Nobody)), Look::Silent);
        let failed = Err(orchard_runner::Error::Failed("No list".into()));
        assert!(matches!(judge(failed), Look::Unsure(_)));
        for who in [Listening::Stranger, Listening::OursForEveryone] {
            assert!(matches!(judge(Ok(who)), Look::Over(_)));
        }
    }
}
