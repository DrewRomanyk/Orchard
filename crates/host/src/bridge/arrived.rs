//! Which briefs were handed to the tool before it asked for something. See
//! [`crate::proof::HAS_BRIEF`].

use std::sync::{Mutex, PoisonError};

/// So many calls stand in one header at most. A brief with more parts never counts as read, so a new
/// agent begins.
const MOST: usize = 64;

/// A tool can cancel a call whose answer is on its way already, and nobody hears whether it read that. So
/// each such cancellation begins a new era, and nothing from before it counts any more.
#[derive(Default)]
pub struct Arrived(Mutex<Before>);

/// The calls whose briefs were written before a request came.
#[derive(Clone, Default)]
pub struct Before {
    era: u64,
    calls: Vec<String>,
}

/// An answer that has a brief.
pub struct Leaves {
    era: u64,
    call: String,
}

impl Arrived {
    fn now(&self) -> std::sync::MutexGuard<'_, Before> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    pub fn leaves(&self, call: String) -> Leaves {
        let era = self.now().era;
        Leaves { era, call }
    }

    /// The whole answer was written. On a busy computer the next request can come before this is known. Then
    /// it proves nothing, and only the one after it does.
    pub fn is_written(&self, one: Leaves) {
        let mut now = self.now();
        if now.era == one.era {
            now.calls.push(one.call);
        }
    }

    pub fn cancelled(&self) {
        let mut now = self.now();
        now.era += 1;
        now.calls.clear();
    }

    /// To be asked as soon as a request came. What is written while it waits proves nothing about it.
    pub fn before(&self) -> Before {
        self.now().clone()
    }

    /// To be asked each time that the request goes to the Host. `None` if there is nothing to say.
    pub fn named(&self, before: &Before) -> Option<String> {
        let calls = &before.calls[before.calls.len().saturating_sub(MOST)..];
        (before.era == self.now().era && !calls.is_empty()).then(|| calls.join(","))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_cancellation_leaves_nothing_of_what_was_written_or_on_its_way() {
        let arrived = Arrived::default();
        let named = |before: &Before| arrived.named(before);
        let (a, b) = (arrived.leaves("a".into()), arrived.leaves("b".into()));
        let early = arrived.before();
        arrived.is_written(a);
        let waits = arrived.before();
        assert_eq!(named(&early), None, "it was written later");
        assert_eq!(named(&waits).as_deref(), Some("a"));

        arrived.cancelled();
        assert_eq!(named(&waits), None, "also for whoever waits for its turn");
        arrived.is_written(b);
        assert_eq!(named(&arrived.before()), None);

        arrived.is_written(arrived.leaves("c".into()));
        assert_eq!(named(&arrived.before()).as_deref(), Some("c"));
    }

    #[test]
    fn a_header_names_only_the_last_ones() {
        let arrived = Arrived::default();
        for call in 0..=MOST {
            arrived.is_written(arrived.leaves(call.to_string()));
        }
        let named = arrived.named(&arrived.before()).unwrap();
        assert_eq!(named.split(',').count(), MOST);
        assert!(named.starts_with("1,") && named.ends_with(",64"), "{named}");
    }
}
