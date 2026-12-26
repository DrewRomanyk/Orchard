//! How much of what an agent writes one run may leave in the log. It is the same for a run of
//! Orchard's own and for one through a plugin. The run goes on, and Orchard's own lines always fit.

use crate::adapter::{LineKind, LogLine};

/// Twice what a very long run left: an agent that worked in 24 of 30 hours.
const MOST: usize = 4_000_000;
/// What a line needs besides its text, so that very short ones have an end too.
const LINE: usize = 100;
/// What the steps hold besides, such as the output of commands. Without it a line still says what
/// was done.
const MOST_IN_STEPS: usize = 40_000_000;
/// Lines about what left this computer, which a full log still takes.
const MOST_SENT_OUT: usize = 2_000;

/// The line that says so, once in each log.
pub const FULL: &str = "This run has written more than its log can hold. The rest is left out here. \
    The run goes on, and what the agent hands in counts.";
const SENT_TOO_MUCH: &str = "It sent out more than the log can hold. The rest is not shown.";

#[derive(Debug, Clone, Default)]
pub struct Room {
    taken: usize,
    in_steps: usize,
    sent_out: usize,
    is_full: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Fits {
    Yes,
    /// The later ones are left out too, and the log says this instead.
    Last(LogLine),
    No,
}

impl Room {
    /// `lines` and `bytes` are in the log already.
    pub fn with(lines: usize, bytes: usize, is_full: bool) -> Self {
        Self {
            taken: bytes + lines * LINE,
            in_steps: 0,
            sent_out: 0,
            is_full,
        }
    }

    /// Whether so much of what a step holds still has room. A smaller one later can still have.
    pub fn takes_step(&mut self, bytes: usize) -> bool {
        let fits = self.in_steps + bytes <= MOST_IN_STEPS;
        self.in_steps += if fits { bytes } else { 0 };
        fits
    }

    /// `sent` marks a line about something that left this computer.
    pub fn take(&mut self, text: &str, sent: bool) -> Fits {
        let size = text.len() + LINE;
        if sent {
            self.sent_out += 1;
            return match self.sent_out {
                ..=MOST_SENT_OUT => {
                    self.taken += size;
                    Fits::Yes
                }
                n if n == MOST_SENT_OUT + 1 => Fits::Last(LogLine::must_see(SENT_TOO_MUCH)),
                _ => Fits::No,
            };
        }
        if self.is_full {
            Fits::No
        } else if self.taken + size > MOST {
            self.is_full = true;
            Fits::Last(LogLine::new(LineKind::Orchard, FULL))
        } else {
            self.taken += size;
            Fits::Yes
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn what_steps_hold_has_an_end_that_a_small_one_can_still_fit_under() {
        let mut room = Room::default();
        let most = [MOST_IN_STEPS - 10, 20, 10, 1].map(|bytes| room.takes_step(bytes));
        assert_eq!(most, [true, false, true, false]);
        assert_eq!(room.take("The line itself", false), Fits::Yes);
    }
}
