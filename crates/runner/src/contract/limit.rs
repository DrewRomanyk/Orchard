use std::{
    sync::{Arc, Condvar, Mutex, PoisonError},
    time::{Duration, Instant},
};

/// How long one call may take. A clone in another thread can give the call up before that.
#[derive(Debug, Clone)]
pub struct Limit {
    end: Instant,
    given_up: Arc<(Mutex<bool>, Condvar)>,
}

impl Limit {
    pub fn new(time: Duration) -> Self {
        Self {
            end: Instant::now() + time,
            given_up: Arc::default(),
        }
    }

    /// Nobody wants the answer any more. Wakes a call that pauses.
    pub fn give_up(&self) {
        let (given_up, changed) = &*self.given_up;
        *given_up.lock().unwrap_or_else(PoisonError::into_inner) = true;
        changed.notify_all();
    }

    pub fn is_over(&self) -> bool {
        !self.pause(Duration::ZERO)
    }

    /// Waits this long, or until the call is over. Says whether it may go on.
    pub fn pause(&self, time: Duration) -> bool {
        let (given_up, changed) = &*self.given_up;
        let left = self.end.saturating_duration_since(Instant::now());
        let given_up = given_up.lock().unwrap_or_else(PoisonError::into_inner);
        let (given_up, _) = changed
            .wait_timeout_while(given_up, time.min(left), |given_up| !*given_up)
            .unwrap_or_else(PoisonError::into_inner);
        !*given_up && Instant::now() < self.end
    }
}
