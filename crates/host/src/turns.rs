use std::{
    collections::HashMap,
    sync::{Arc, Mutex, PoisonError, Weak},
};

use tokio::sync::{Mutex as Turn, OwnedMutexGuard};

/// One tool call of a run at a time, in the order they arrive. The bridge does this too, but a
/// bridge can be stopped while the Host still works on its last call.
#[derive(Default)]
pub struct Turns(Mutex<HashMap<String, Weak<Turn<()>>>>);

impl Turns {
    pub async fn take(&self, run: &str) -> OwnedMutexGuard<()> {
        self.of(run).lock_owned().await
    }

    fn of(&self, run: &str) -> Arc<Turn<()>> {
        let mut runs = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        if let Some(turn) = runs.get(run).and_then(Weak::upgrade) {
            return turn;
        }
        runs.retain(|_, turn| turn.strong_count() > 0);
        let turn = Arc::default();
        runs.insert(run.into(), Arc::downgrade(&turn));
        turn
    }
}
