use std::{
    collections::VecDeque,
    sync::{Mutex, PoisonError},
};

use tokio::sync::watch;

use crate::{secret::random, types::Changed};

/// Tells open pages what to load again. It keeps a short history in memory. A cursor it does not
/// know, such as one from before a restart, gets "load everything", so nothing is missed.
pub struct Feed {
    boot: String,
    history: Mutex<VecDeque<(u64, Changed)>>,
    newest: watch::Sender<u64>,
}

const KEPT: usize = 256;

impl Default for Feed {
    fn default() -> Self {
        Self {
            boot: random::<4>(),
            history: Mutex::default(),
            newest: watch::Sender::new(0),
        }
    }
}

impl Feed {
    /// Call this after the change is stored. Empty lists only mean that everything changed.
    pub fn changed(&self, changed: Changed) {
        let mut history = self.history.lock().unwrap_or_else(PoisonError::into_inner);
        let number = *self.newest.borrow() + 1;
        history.push_back((number, changed));
        if history.len() > KEPT {
            history.pop_front();
        }
        self.newest.send_replace(number);
    }

    pub fn listen(&self) -> watch::Receiver<u64> {
        self.newest.subscribe()
    }

    /// Everything after a cursor as one change, with the new cursor. `None` if nothing is new.
    pub fn since(&self, cursor: Option<&str>) -> Option<(String, Changed)> {
        let history = self.history.lock().unwrap_or_else(PoisonError::into_inner);
        let newest = *self.newest.borrow();
        let seen = cursor.and_then(|cursor| self.number(cursor));
        let changed = match seen {
            Some(seen) if seen == newest => return None,
            // Only if the change right after the cursor is still here is the list complete.
            Some(seen) if history.front().is_some_and(|(first, _)| *first <= seen + 1) => {
                merge(history.iter().filter(|(n, _)| *n > seen).map(|(_, c)| c))
            }
            _ => everything(),
        };
        Some((format!("{}-{newest}", self.boot), changed))
    }

    fn number(&self, cursor: &str) -> Option<u64> {
        let (boot, number) = cursor.split_once('-')?;
        let number = number.parse().ok()?;
        (boot == self.boot && number <= *self.newest.borrow()).then_some(number)
    }
}

fn everything() -> Changed {
    Changed {
        tasks: vec![],
        projects: vec![],
        threads: vec![],
    }
}

fn merge<'a>(changes: impl Iterator<Item = &'a Changed>) -> Changed {
    let mut all = everything();
    for change in changes {
        if change == &everything() {
            return everything();
        }
        add(&mut all.tasks, &change.tasks);
        add(&mut all.projects, &change.projects);
        add(&mut all.threads, &change.threads);
    }
    all
}

fn add(all: &mut Vec<String>, more: &[String]) {
    for id in more {
        if !all.contains(id) {
            all.push(id.clone());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn task(id: &str) -> Changed {
        Changed {
            tasks: vec![id.into()],
            projects: vec![],
            threads: vec![],
        }
    }

    #[test]
    fn a_cursor_gets_exactly_what_is_new() {
        let feed = Feed::default();
        let (start, first) = feed.since(None).unwrap();
        assert_eq!(first, everything());
        assert_eq!(feed.since(Some(&start)), None);
        for id in ["a", "b", "a"] {
            feed.changed(task(id));
        }
        let (now, changed) = feed.since(Some(&start)).unwrap();
        assert_eq!(changed.tasks, ["a", "b"]);
        assert_eq!(feed.since(Some(&now)), None);
        feed.changed(everything());
        feed.changed(task("c"));
        assert_eq!(feed.since(Some(&now)).unwrap().1, everything());
    }

    #[test]
    fn an_unknown_or_old_cursor_loads_everything() {
        let feed = Feed::default();
        let (start, _) = feed.since(None).unwrap();
        for _ in 0..KEPT {
            feed.changed(task("a"));
        }
        assert_eq!(feed.since(Some(&start)).unwrap().1, task("a"));
        feed.changed(task("b"));
        for cursor in [&start, &Feed::default().since(None).unwrap().0, "", "x-y"] {
            assert_eq!(
                feed.since(Some(cursor)).unwrap().1,
                everything(),
                "{cursor}"
            );
        }
        // The Host restarted and has counted as far as before.
        let restarted = Feed::default();
        restarted.changed(task("c"));
        let earlier = format!("{}-0", feed.boot);
        assert_eq!(restarted.since(Some(&earlier)).unwrap().1, everything());
        let ahead = format!("{}-9999", feed.boot);
        assert_eq!(feed.since(Some(&ahead)).unwrap().1, everything());
    }
}
