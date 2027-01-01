// Decides: data, rights
//! A separate history for each project, installed artifact type, source ID and recipient.

#[derive(Default, Debug, PartialEq, Eq)]
pub struct History {
    pub round: i64,
    pub opening: i64,
    pub pending: bool,
    pub has_event: bool,
}

#[derive(Debug, PartialEq, Eq)]
pub enum Evidence {
    None,
    Known,
    New,
}

impl History {
    /// Only a direct, complete reading can set pending to false. A missing search result never calls this.
    pub fn observe(&mut self, opening: i64, pending: bool, event: Evidence) -> Option<i64> {
        if opening < self.opening {
            return None;
        }
        if !pending {
            self.pending = false;
            return None;
        }
        let again =
            !self.pending || opening > self.opening || (event == Evidence::New && self.has_event);
        if again {
            self.round += 1;
            self.has_event = false;
        }
        self.has_event |= event == Evidence::New;
        self.pending = true;
        self.opening = opening;
        Some(self.round)
    }
}

pub fn eligible(chosen: &[String], author: Option<&str>) -> bool {
    chosen.is_empty() || author.is_some_and(|id| chosen.iter().any(|one| one == id))
}

pub const EVERY: i64 = 300_000;

pub fn next_scan(now: i64, failures: u32, not_before: Option<i64>) -> i64 {
    (now + EVERY * (1 << failures.min(5))).max(not_before.unwrap_or_default())
}

#[cfg(test)]
mod tests {
    use super::{Evidence::*, *};
    #[test]
    fn events_and_pending_transitions_count_once() {
        let mut seen = History::default();
        for (opening, pending, event, round) in [
            (0, true, None, 1),
            (0, true, New, 1),
            (0, true, Known, 1),
            (0, true, New, 2),
            (0, false, None, 0),
            (0, true, Known, 3),
            (0, true, New, 3),
            (0, true, Known, 3),
            (1, true, New, 4),
            (0, true, New, 0),
            (1, true, None, 4),
        ] {
            assert_eq!(
                seen.observe(opening, pending, event).unwrap_or_default(),
                round
            );
        }
        assert!(!eligible(&["a".into()], Option::None));
        assert!(!eligible(&["a".into()], Some("A")));
        assert!(eligible(&["a".into()], Some("a")));
        assert_eq!(next_scan(0, 0, Option::None), EVERY);
        assert_eq!(next_scan(0, 3, Some(20 * EVERY)), 20 * EVERY);
    }
}
