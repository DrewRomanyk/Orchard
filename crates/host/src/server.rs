use std::{io, net::Ipv4Addr, sync::Arc, time::Duration};

use axum::{
    Router,
    extract::{Request, State},
    handler::Handler,
    http::Method,
    middleware::from_fn_with_state,
    response::{IntoResponse, Response},
    routing::{MethodFilter, MethodRouter, on},
};
use hyper::server::conn::http1;
use hyper_util::{
    rt::{TokioIo, TokioTimer},
    service::TowerToHyperService,
};
use tokio::{
    net::{TcpListener, TcpStream},
    sync::Semaphore,
};

use crate::{
    Door, Feed, Files, Limits,
    desk::{OwnerDesk, WorkerDesk},
    guard, owner,
    types::{Problem, Refusal},
    worker,
};

/// Who may use a route. The guard follows from this alone, so no route can forget its own.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Access {
    /// Signing in, and asking whether one is signed in.
    Anyone,
    Owner,
    Worker,
}

pub(crate) struct Route<D> {
    method: Method,
    path: &'static str,
    access: Access,
    handler: MethodRouter<App<D>>,
}

impl<D: Send + Sync + 'static> Route<D> {
    pub(crate) fn new<H, T>(access: Access, method: Method, path: &'static str, handler: H) -> Self
    where
        H: Handler<T, App<D>>,
        T: 'static,
    {
        let filter = MethodFilter::try_from(method.clone()).expect("an ordinary method");
        let prefix = path.starts_with("/worker/");
        assert_eq!(
            prefix,
            access == Access::Worker,
            "{path} has the wrong prefix"
        );
        Self {
            method,
            path,
            access,
            handler: on(filter, handler),
        }
    }
}

pub(crate) struct App<D> {
    pub desk: Arc<D>,
    pub door: Arc<Door>,
    pub feed: Arc<Feed>,
    pub files: Arc<Files>,
    pub limits: Arc<Limits>,
    pub streams: Arc<Semaphore>,
    pub port: u16,
}

impl<D> Clone for App<D> {
    fn clone(&self) -> Self {
        Self {
            desk: self.desk.clone(),
            door: self.door.clone(),
            feed: self.feed.clone(),
            files: self.files.clone(),
            limits: self.limits.clone(),
            streams: self.streams.clone(),
            port: self.port,
        }
    }
}

/// The one list of routes. The router is built from it and tests read it.
fn table<D: OwnerDesk + WorkerDesk>() -> Vec<Route<D>> {
    let mut routes = owner::routes();
    routes.extend(worker::routes());
    routes
}

/// Every route with the way it is guarded.
pub fn routes<D: OwnerDesk + WorkerDesk>() -> Vec<(Method, &'static str, Access)> {
    let table = table::<D>().into_iter();
    table.map(|r| (r.method, r.path, r.access)).collect()
}

fn router<D: OwnerDesk + WorkerDesk>(app: App<D>) -> Router {
    let mut router = Router::new();
    for route in table() {
        let app = app.clone();
        let guarded = match route.access {
            Access::Anyone => route
                .handler
                .route_layer(from_fn_with_state(app, guard::anyone)),
            Access::Owner => route
                .handler
                .route_layer(from_fn_with_state(app, guard::owner)),
            Access::Worker => route
                .handler
                .route_layer(from_fn_with_state(app, guard::worker)),
        };
        router = router.route(route.path, guarded);
    }
    router
        .fallback(other::<D>)
        .layer(from_fn_with_state(app.clone(), guard::everything))
        .with_state(app)
}

async fn other<D>(State(app): State<App<D>>, request: Request) -> Response {
    let path = request.uri().path();
    let operation = guard::is_operation(path);
    if operation || !matches!(*request.method(), Method::GET | Method::HEAD) {
        return Refusal::new(Problem::NotFound, "Orchard has no such address.").into_response();
    }
    app.files.answer(path)
}

pub struct Settings {
    /// 0 takes any free port.
    pub port: u16,
    pub owner: String,
    pub files: Files,
    pub limits: Limits,
}

pub struct Host<D> {
    listener: TcpListener,
    app: App<D>,
}

impl<D: OwnerDesk + WorkerDesk> Host<D> {
    /// Listens on this computer only.
    pub async fn bind(settings: Settings, desk: Arc<D>) -> io::Result<Self> {
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, settings.port)).await?;
        let limits = settings.limits;
        let app = App {
            desk,
            door: Arc::new(Door::new(settings.owner, &limits)),
            feed: Arc::default(),
            files: Arc::new(settings.files),
            streams: Arc::new(Semaphore::new(limits.event_streams)),
            limits: Arc::new(limits),
            port: listener.local_addr()?.port(),
        };
        Ok(Self { listener, app })
    }

    pub fn port(&self) -> u16 {
        self.app.port
    }

    /// Where the one-time codes come from.
    pub fn door(&self) -> Arc<Door> {
        self.app.door.clone()
    }

    /// Tell this about every stored change, so open pages follow.
    pub fn feed(&self) -> Arc<Feed> {
        self.app.feed.clone()
    }

    pub async fn run(self) {
        let places = Arc::new(Semaphore::new(self.app.limits.connections));
        let limits = self.app.limits.clone();
        let router = router(self.app);
        loop {
            let place = places.clone().acquire_owned().await;
            let Ok((stream, _)) = self.listener.accept().await else {
                // Out of file handles, for example. Trying again at once would only spin.
                tokio::time::sleep(Duration::from_millis(50)).await;
                continue;
            };
            let talk = talk(stream, router.clone(), limits.clone());
            tokio::spawn(async move {
                talk.await;
                drop(place);
            });
        }
    }
}

async fn talk(stream: TcpStream, router: Router, limits: Arc<Limits>) {
    // A broken connection concerns nobody but its client.
    let _ = http1::Builder::new()
        .timer(TokioTimer::new())
        .header_read_timeout(limits.receive_time)
        .max_buf_size(64 * 1024)
        .serve_connection(TokioIo::new(stream), TowerToHyperService::new(router))
        .await;
}
