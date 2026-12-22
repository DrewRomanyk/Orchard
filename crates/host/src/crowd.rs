//! Who holds a connection. A connection starts as a stranger's, because anything on this computer
//! can open one. Once it has shown a session or a run's token, it counts apart, so strangers can
//! never keep the owner or a worker out.

use std::{
    collections::BTreeMap,
    sync::{Arc, Mutex, MutexGuard, PoisonError},
};

use tokio::sync::{OwnedSemaphorePermit, Semaphore, oneshot};

pub struct Crowd {
    most_strangers: usize,
    strangers: Mutex<Strangers>,
    known: Arc<Semaphore>,
}

#[derive(Default)]
struct Strangers {
    /// Oldest first. Dropping an entry closes its connection.
    here: BTreeMap<u64, oneshot::Sender<()>>,
    next: u64,
}

/// One connection's place.
pub struct Caller {
    crowd: Arc<Crowd>,
    number: u64,
    known: Mutex<Option<OwnedSemaphorePermit>>,
}

impl Crowd {
    pub fn new(known: usize, most_strangers: usize) -> Arc<Self> {
        Arc::new(Self {
            most_strangers,
            strangers: Mutex::default(),
            known: Arc::new(Semaphore::new(known)),
        })
    }

    /// Always lets a new connection in. If there are too many strangers, the one that has been
    /// here longest has to go. The receiver tells the connection when that is its turn.
    pub fn enter(self: &Arc<Self>) -> (Arc<Caller>, oneshot::Receiver<()>) {
        let (stay, go) = oneshot::channel();
        let mut strangers = lock(&self.strangers);
        while strangers.here.len() >= self.most_strangers {
            strangers.here.pop_first();
        }
        let number = strangers.next;
        strangers.next += 1;
        strangers.here.insert(number, stay);
        let caller = Caller {
            crowd: self.clone(),
            number,
            known: Mutex::default(),
        };
        (Arc::new(caller), go)
    }
}

impl Caller {
    /// This connection belongs to the owner or to a run. When there are too many of those, it
    /// stays among the strangers and still gets its answer.
    pub fn is_known(&self) {
        let mut known = lock(&self.known);
        if known.is_some() {
            return;
        }
        let Ok(place) = self.crowd.known.clone().try_acquire_owned() else {
            return;
        };
        if let Some(stay) = lock(&self.crowd.strangers).here.remove(&self.number) {
            *known = Some(place);
            let _ = stay.send(());
        }
    }
}

impl Drop for Caller {
    fn drop(&mut self) {
        lock(&self.crowd.strangers).here.remove(&self.number);
    }
}

/// Nothing here can panic halfway through a change, so a poisoned lock still guards good data.
fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}
