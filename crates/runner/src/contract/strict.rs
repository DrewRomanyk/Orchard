use std::sync::{Mutex, MutexGuard, PoisonError};

use super::{Answer, Ask, Limit, NoAnswer, Request, RunId, Runner, Talk, ask};

/// Lets only answers through that fit everything said before. After a restart of the Host it knows
/// nothing yet, so look at a run first.
#[derive(Debug, Default)]
pub struct Strict<R> {
    runner: R,
    talk: Mutex<Talk>,
}

impl<R> Strict<R> {
    pub fn new(runner: R) -> Self {
        Self {
            runner,
            talk: Mutex::default(),
        }
    }

    /// See [`Talk::forget`].
    pub fn forget(&self, run: &RunId) {
        self.talk().forget(run);
    }

    /// Never held during a call, so a stop gets past a look.
    fn talk(&self) -> MutexGuard<'_, Talk> {
        self.talk.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

impl<R: Runner> Ask for Strict<R> {
    fn ask(&self, request: &Request, limit: &Limit) -> Result<Answer, NoAnswer> {
        let sent = self.talk().sends(request);
        let answer = ask(&self.runner, request, limit)?;
        self.talk().exchange(sent, request, &answer)?;
        Ok(answer)
    }
}
