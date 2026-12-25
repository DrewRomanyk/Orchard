//! The tools of one run in a closed room. The Host's own port is not in such a room. Each connection
//! that the room opens to that number comes here instead, and here are the tools and no other route,
//! for this run and for no other. Only the session that calls one of them first can use them.

use std::{
    net::TcpStream,
    sync::{Arc, Once, OnceLock},
};

use axum::{
    Extension, Router,
    extract::Request,
    middleware::{Next, from_fn},
    response::{IntoResponse, Response},
};
use orchard_runner::MOST_TO_TOOLS;
use tokio::{
    runtime::Handle,
    sync::{Semaphore, watch},
};

use crate::{
    Limits, guard,
    secret::hash,
    server::talk,
    types::{Problem, Refusal},
};

/// The session that the tools of a room belong to, as long as the room is there. A product can have
/// more than one in there, and starts `orchard mcp` for each with the same token. It can also start
/// it more than once for the same session, for a helper of the agent or after a long pause.
pub(crate) struct OneSession {
    /// Its word, or nothing if its tool does not say which session calls.
    first: OnceLock<Option<String>>,
    tell: Box<dyn Fn(AboutSessions) + Send + Sync>,
    told: Once,
}

/// What the owner hears about it, each at most once in a room.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum AboutSessions {
    Another,
    CannotTell,
}

impl OneSession {
    /// For a call only. A list of the tools never comes with a word. Without words nobody can tell
    /// sessions apart, and an honest run counts for more than one that is mixed up. So all of
    /// those calls are from the same one.
    pub fn is_from(&self, session: Option<&str>) -> Result<(), Refusal> {
        let first = self.first.get_or_init(|| {
            if session.is_none() {
                (self.tell)(AboutSessions::CannotTell);
            }
            session.map(Into::into)
        });
        if first.as_deref() == session {
            return Ok(());
        }
        self.told.call_once(|| (self.tell)(AboutSessions::Another));
        let why = "Orchard's tools for this run belong to another session. Nothing was done. End \
                   your turn now.";
        Err(Refusal::new(Problem::Forbidden, why))
    }
}

/// From [`crate::Host::room_tools`].
#[derive(Clone)]
pub struct RoomTools {
    pub(crate) router: Router,
    pub(crate) limits: Arc<Limits>,
    pub(crate) stopping: watch::Receiver<bool>,
    /// The Host waits for whatever holds a receiver of this.
    pub(crate) connections: watch::Sender<()>,
    pub(crate) runtime: Handle,
}

impl RoomTools {
    /// For a test whose runs have no room.
    #[cfg(test)]
    pub(crate) fn none() -> Self {
        Self {
            router: Router::new(),
            limits: Arc::default(),
            stopping: watch::channel(false).1,
            connections: watch::Sender::new(()),
            runtime: Handle::current(),
        }
    }

    /// For a closed room, in which a product can have more than one session. As [`Self::of`], but
    /// only the first one that calls a tool can use them. `tell` hears what the owner should know.
    pub fn of_one_session(
        &self,
        token: &str,
        tell: impl Fn(AboutSessions) + Send + Sync + 'static,
    ) -> Arc<dyn Fn(TcpStream) + Send + Sync> {
        let session = Arc::new(OneSession {
            first: OnceLock::new(),
            tell: Box::new(tell),
            told: Once::new(),
        });
        let router = self.router.clone().layer(Extension(session));
        let all = Self {
            router,
            ..self.clone()
        };
        all.of(token)
    }

    /// Takes the connections of the run that has this token. It never waits, and closes those that
    /// are too many.
    pub fn of(&self, token: &str) -> Arc<dyn Fn(TcpStream) + Send + Sync> {
        let own = hash(token);
        let only_this_run = from_fn(move |request: Request, next: Next| {
            let is_own = guard::bearer(request.headers()).is_some_and(|token| hash(token) == own);
            async move {
                match is_own {
                    true => next.run(request).await,
                    false => stranger(),
                }
            }
        });
        let router = self.router.clone().layer(only_this_run);
        // A bridge has one for each call, and a client starts few bridges.
        let places = Arc::new(Semaphore::new(MOST_TO_TOOLS));
        let all = self.clone();
        Arc::new(move |stream| {
            let Ok(place) = Arc::clone(&places).try_acquire_owned() else {
                return;
            };
            let _inside = all.runtime.enter();
            let stream = stream
                .set_nonblocking(true)
                .and_then(|()| tokio::net::TcpStream::from_std(stream));
            let Ok(stream) = stream else {
                return;
            };
            let open = all.connections.subscribe();
            let talk = talk(
                stream,
                router.clone(),
                Arc::clone(&all.limits),
                None,
                all.stopping.clone(),
            );
            all.runtime.spawn(async move {
                talk.await;
                drop((open, place));
            });
        })
    }
}

fn stranger() -> Response {
    let why = "This room is for another run.";
    Refusal::new(Problem::Forbidden, why).into_response()
}

#[cfg(test)]
mod tests {
    use std::{sync::Barrier, thread};

    use super::*;

    /// Many times, because it is about two that come within the same moment.
    #[test]
    fn of_two_sessions_at_once_only_one_gets_the_tools() {
        for _ in 0..2000 {
            let one = OneSession {
                first: OnceLock::new(),
                tell: Box::new(|_| ()),
                told: Once::new(),
            };
            let start = Barrier::new(2);
            let ask = |name| {
                start.wait();
                one.is_from(Some(name)).is_ok()
            };
            let both = thread::scope(|scope| {
                let other = scope.spawn(|| ask("two"));
                [ask("one"), other.join().unwrap()]
            });
            assert_ne!(both[0], both[1]);
        }
    }
}
