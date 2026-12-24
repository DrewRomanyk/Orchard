//! The tools of one run in a closed room. The Host's own port is not in such a room. Each connection
//! that the room opens to that number comes here instead, and here are the tools and no other route,
//! for this run and for no other.

use std::{net::TcpStream, sync::Arc};

use axum::{
    Router,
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
