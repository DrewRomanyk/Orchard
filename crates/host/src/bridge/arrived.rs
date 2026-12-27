//! Which briefs were handed to the tool before it asked for something. See
//! [`crate::proof::HAS_BRIEF`].

use std::time::Duration;

use tokio::{sync::watch, time::timeout};

/// So many calls stand in one header at most. A brief with more parts never counts as read, so a new
/// agent begins.
const MOST: usize = 64;
/// Writing takes a moment, unless nobody reads.
const WRITING: Duration = Duration::from_secs(2);

#[derive(Default)]
pub struct Arrived(watch::Sender<Before>);

/// The calls whose briefs were written before a request came, and the one that was being written.
#[derive(Clone, Default)]
pub struct Before {
    written: Vec<String>,
    writing: Option<String>,
}

impl Arrived {
    pub fn begins(&self, call: &str) {
        self.0.send_modify(|now| now.writing = Some(call.into()));
    }

    pub fn is_written(&self) {
        self.0
            .send_modify(|now| now.written.extend(now.writing.take()));
    }

    /// To be asked as soon as a request came. What begins later proves nothing about it.
    pub fn before(&self) -> Before {
        self.0.borrow().clone()
    }

    /// The tool can answer to a brief before the bridge hears that it was written. So this waits for the
    /// end of that one.
    pub async fn named(&self, before: Before) -> String {
        self.named_within(before, WRITING).await
    }

    async fn named_within(&self, before: Before, limit: Duration) -> String {
        let mut calls = before.written;
        if let Some(last) = before.writing {
            let mut now = self.0.subscribe();
            let ends = now.wait_for(|now| now.written.contains(&last));
            if matches!(timeout(limit, ends).await, Ok(Ok(_))) {
                calls.push(last);
            }
        }
        calls.split_off(calls.len().saturating_sub(MOST)).join(",")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn only_a_brief_that_was_on_its_way_before_the_call_counts() {
        let arrived = Arrived::default();
        let early = arrived.before();
        arrived.begins("a");
        let at_once = arrived.before();
        let never = Duration::from_millis(20);
        let stuck = arrived.named_within(at_once.clone(), never).await;
        assert_eq!(stuck, "", "nobody read it");

        let waits = arrived.named(at_once);
        let ends = async {
            tokio::task::yield_now().await;
            arrived.is_written();
            arrived.begins("b");
        };
        let (named, ()) = tokio::join!(waits, ends);
        assert_eq!(named, "a");
        assert_eq!(arrived.named(early).await, "", "it began later");

        arrived.is_written();
        assert_eq!(arrived.named(arrived.before()).await, "a,b");
    }

    #[tokio::test]
    async fn a_header_names_only_the_last_ones() {
        let arrived = Arrived::default();
        for call in 0..=MOST {
            arrived.begins(&call.to_string());
            arrived.is_written();
        }
        let named = arrived.named(arrived.before()).await;
        assert_eq!(named.split(',').count(), MOST);
        assert!(named.starts_with("1,") && named.ends_with(",64"), "{named}");
    }
}
