//! Cuts a step short where it pauses, as a crash would.

use std::{
    future::{Future, poll_fn},
    pin::pin,
    task::Poll,
};

/// Drop the work after it has paused `pauses` times, as a crash would. `None` if it was cut short.
pub async fn cut_short<T>(pauses: usize, work: impl Future<Output = T>) -> Option<T> {
    let mut work = pin!(work);
    let mut left = pauses;
    poll_fn(|cx| match work.as_mut().poll(cx) {
        Poll::Ready(value) => Poll::Ready(Some(value)),
        Poll::Pending if left == 0 => Poll::Ready(None),
        Poll::Pending => {
            left -= 1;
            Poll::Pending
        }
    })
    .await
}

/// How often a step was cut short, and after how many pauses the next one is.
///
/// On a busy computer the database can answer before anybody asks again, and then a step has too few
/// pauses. So the cuts begin again from the first pause until there are enough.
#[derive(Default)]
pub struct Cuts {
    pub made: usize,
    pub pauses: usize,
}

impl Cuts {
    /// How often a test tries before it fails.
    pub const TRIES: usize = 200;

    /// True once there are enough and the step also came to its end.
    pub fn enough(&mut self, finished: bool) -> bool {
        if finished {
            self.pauses = 0;
            return self.made >= 5;
        }
        self.made += 1;
        self.pauses += 1;
        false
    }
}
