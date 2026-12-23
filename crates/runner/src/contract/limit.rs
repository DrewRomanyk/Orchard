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

    /// How long a call may still wait for something else. Nothing once it was given up, but that
    /// does not wake whoever waits elsewhere. So wait in short steps there.
    pub fn left(&self) -> Duration {
        let given_up = self.given_up.0.lock();
        if *given_up.unwrap_or_else(PoisonError::into_inner) {
            return Duration::ZERO;
        }
        self.end.saturating_duration_since(Instant::now())
    }

    pub fn is_over(&self) -> bool {
        self.left().is_zero()
    }

    /// Waits this long, or until the call is over. Says whether it may go on.
    pub fn pause(&self, time: Duration) -> bool {
        let time = time.min(self.left());
        let (given_up, changed) = &*self.given_up;
        let given_up = given_up.lock().unwrap_or_else(PoisonError::into_inner);
        drop(changed.wait_timeout_while(given_up, time, |given_up| !*given_up));
        !self.is_over()
    }
}
