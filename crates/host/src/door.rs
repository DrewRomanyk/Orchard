use std::{
    collections::HashMap,
    sync::{Mutex, MutexGuard, OnceLock, PoisonError},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

use tokio::sync::watch;

use crate::{
    Limits,
    link::Links,
    secret::{Deadline, hash, random},
    types::{Problem, Refusal},
};

/// Lets the owner in. Everything here is only in memory, so a restart signs everyone out. A code
/// from another terminal waits in a file, but only this Host accepts it. See [`crate::link`].
pub struct Door {
    owner: String,
    code_life: Duration,
    session_life: Duration,
    code: Mutex<Option<Code>>,
    others: OnceLock<Links>,
    /// How many wrong codes there were. They never cost the owner a code: a code has 128 random
    /// bits, so guessing gets nowhere, but any program here could send wrong ones.
    wrong: watch::Sender<u64>,
    sessions: Mutex<Sessions>,
}

/// Each by the hash of its token.
#[derive(Default)]
struct Sessions {
    alive: HashMap<String, Session>,
    /// The last ones that the owner signed out of, until they would have run out. The answer to
    /// signing out can get lost, and only this tells a page that comes back what to do with the
    /// owner's words.
    left: HashMap<String, Session>,
    /// The `began` of the newest one.
    newest: i64,
}

impl Sessions {
    /// Goes on by this computer's clock, so that it also orders those from before a restart, unless the
    /// clock was set back between the two.
    fn begin(&mut self) -> i64 {
        let now = SystemTime::now().duration_since(UNIX_EPOCH);
        let now = now.map_or(0, |now| now.as_millis() as i64);
        self.newest = now.max(self.newest + 1);
        self.newest
    }
}

/// Makes room for one more, if need be in place of the oldest.
fn make_room(sessions: &mut HashMap<String, Session>) {
    sessions.retain(|_, session| !session.until.passed());
    if sessions.len() >= MOST_SESSIONS {
        let oldest = sessions.iter().min_by_key(|(_, s)| s.since);
        let oldest = oldest.map(|(token, _)| token.clone());
        oldest.and_then(|token| sessions.remove(&token));
    }
}

struct Code {
    hash: String,
    until: Deadline,
}

struct Session {
    /// The hash of the second half, which only the page has.
    page_key: String,
    /// In Unix milliseconds, and higher than for every one that this Host began before it.
    began: i64,
    /// When it began, or when the owner signed out of it.
    since: Instant,
    until: Deadline,
    /// Dropped with the session, which tells the event streams.
    alive: watch::Sender<()>,
}

/// A signed-in owner, for one request or one event stream.
#[derive(Clone, Debug)]
pub struct Visitor {
    pub owner: String,
    /// Higher than for every session that this Host began before this one.
    pub began: i64,
    token: String,
    until: Deadline,
    alive: watch::Receiver<()>,
}

/// A session that just began. Nothing gives out either half again.
pub struct Began {
    /// For the cookie. A browser sends it to every port of the name.
    pub token: String,
    /// For the page, whose storage belongs to the port too.
    pub page_key: String,
    pub visitor: Visitor,
}

impl Visitor {
    pub fn is_over(&self) -> bool {
        self.until.passed() || self.alive.has_changed().is_err()
    }

    /// Returns when the session was ended. It does not notice one that only ran out of time.
    pub async fn ended(&mut self) {
        while self.alive.changed().await.is_ok() {}
    }
}

const MOST_SESSIONS: usize = 8;

impl Door {
    pub fn new(owner: String, limits: &Limits) -> Self {
        Self {
            owner,
            code_life: limits.code_life,
            session_life: limits.session_life,
            code: Mutex::default(),
            others: OnceLock::new(),
            wrong: watch::Sender::new(0),
            sessions: Mutex::default(),
        }
    }

    /// A new one-time code of 128 random bits. The one before stops working.
    pub fn new_code(&self) -> String {
        let code = random::<16>();
        *lock(&self.code) = Some(Code {
            hash: hash(&code),
            until: Deadline::after(self.code_life),
        });
        code
    }

    /// Also takes the code that waits there.
    pub(crate) fn also_accept(&self, links: Links) {
        let _ = self.others.set(links);
    }

    /// Trade the code for a session. Every refusal reads the same, so a guess learns nothing.
    pub fn sign_in(&self, code: &str) -> Result<Began, Refusal> {
        if !self.use_up(code) {
            return Err(Refusal::new(
                Problem::SignedOut,
                "This code does not work, or not any more. For a new link press Enter in the \
                 terminal that runs Orchard, or run `target/release/orchard link` in Orchard's own \
                 folder.",
            ));
        }
        let (token, page_key) = (random::<32>(), random::<32>());
        let mut sessions = lock(&self.sessions);
        let session = Session {
            page_key: hash(&page_key),
            began: sessions.begin(),
            since: Instant::now(),
            until: Deadline::after(self.session_life),
            alive: watch::Sender::new(()),
        };
        make_room(&mut sessions.alive);
        let token_hash = hash(&token);
        let visitor = self.visitor(&token_hash, &session);
        sessions.alive.insert(token_hash, session);
        Ok(Began {
            token,
            page_key,
            visitor,
        })
    }

    /// Whoever is signed in already keeps that session. The code still stops working.
    pub fn spend(&self, code: &str) {
        self.use_up(code);
    }

    /// Changes with every wrong code, so the terminal can say so.
    pub fn wrong_codes(&self) -> watch::Receiver<u64> {
        self.wrong.subscribe()
    }

    fn use_up(&self, given: &str) -> bool {
        let mut slot = lock(&self.code);
        slot.take_if(|code| code.until.passed());
        let right = slot.take_if(|code| hash(given) == code.hash).is_some()
            || (self.others.get()).is_some_and(|links| links.use_up(given, self.code_life));
        if !right {
            self.wrong.send_modify(|wrong| *wrong += 1);
        }
        right
    }

    /// Only for both halves of one session.
    pub fn session(&self, token: &str, page_key: &str) -> Option<Visitor> {
        let sessions = &mut lock(&self.sessions).alive;
        let token = hash(token);
        if sessions.get(&token)?.until.passed() {
            sessions.remove(&token);
        }
        let session = sessions.get(&token)?;
        (hash(page_key) == session.page_key).then(|| self.visitor(&token, session))
    }

    fn visitor(&self, token: &str, session: &Session) -> Visitor {
        Visitor {
            owner: self.owner.clone(),
            began: session.began,
            token: token.into(),
            until: session.until,
            alive: session.alive.subscribe(),
        }
    }

    pub fn sign_out(&self, visitor: &Visitor) {
        let mut sessions = lock(&self.sessions);
        let Some(session) = sessions.alive.remove(&visitor.token) else {
            return;
        };
        make_room(&mut sessions.left);
        // A new sender, because dropping the old one is what ends the event streams.
        let session = Session {
            since: Instant::now(),
            alive: watch::Sender::new(()),
            ..session
        };
        sessions.left.insert(visitor.token.clone(), session);
    }

    /// When this session began, if the owner signed out of it. Also only for both halves of it.
    pub fn left(&self, token: &str, page_key: &str) -> Option<i64> {
        let sessions = lock(&self.sessions);
        let session = sessions.left.get(&hash(token))?;
        (!session.until.passed() && hash(page_key) == session.page_key).then_some(session.began)
    }
}

/// Nothing here can panic halfway through a change, so a poisoned lock still guards good data.
fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_session_begins_after_the_one_before_whatever_the_clock_says() {
        let clock = || {
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_millis() as i64
        };
        let (door, before) = (Door::new(String::new(), &Limits::default()), clock());
        let began: Vec<_> = (0..500)
            .map(|_| door.sign_in(&door.new_code()).unwrap().visitor.began)
            .collect();
        assert!(before <= began[0] && began[0] <= clock());
        assert!(began.is_sorted_by(|one, next| one < next));
        // As if the clock had been set back since.
        let ahead = clock() + 3_600_000;
        lock(&door.sessions).newest = ahead;
        let next = door.sign_in(&door.new_code()).unwrap().visitor.began;
        assert_eq!(next, ahead + 1);
    }
}
