use std::{
    future::{Future, pending},
    io,
    net::{Ipv4Addr, Ipv6Addr},
    pin::pin,
    sync::Arc,
    time::Duration,
};

use axum::{
    Router,
    extract::{Request, State},
    handler::Handler,
    http::Method,
    middleware::from_fn_with_state,
    response::{IntoResponse, Response},
    routing::{MethodFilter, MethodRouter, on},
};
use hyper::{
    body::Incoming,
    server::conn::http1,
    service::{Service, service_fn},
};
use hyper_util::{
    rt::{TokioIo, TokioTimer},
    service::TowerToHyperService,
};
use tokio::{
    net::{TcpListener, TcpStream},
    runtime::Handle,
    sync::{Semaphore, oneshot, watch},
    time::timeout,
};

use crate::{
    Door, Feed, Files, HostKey, Limits, RoomTools,
    crowd::{Caller, Crowd},
    desk::{DraftDesk, OwnerDesk, ReaderDesk, WorkerDesk},
    guard, owner, panel, reader,
    turns::Turns,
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
    /// A connected tool, which the owner lets read.
    Reader,
    /// A closed frame in Orchard's page, which cannot show who signed in. Its address is the secret.
    Panel,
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
        let prefix = match access {
            Access::Anyone | Access::Owner => "/api/",
            Access::Worker => "/worker/",
            Access::Reader => "/reader/",
            Access::Panel => panel::PLACE,
        };
        assert!(path.starts_with(prefix), "{path} has the wrong prefix");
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
    pub key: HostKey,
    pub demo: bool,
    pub turns: Arc<Turns>,
    /// Each change in progress holds a receiver of this.
    pub changes: watch::Sender<()>,
    /// True once the Host stops.
    pub stopping: watch::Receiver<bool>,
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
            key: self.key.clone(),
            demo: self.demo,
            turns: self.turns.clone(),
            changes: self.changes.clone(),
            stopping: self.stopping.clone(),
            port: self.port,
        }
    }
}

/// The one list of routes. The router is built from it and tests read it.
fn table<D: OwnerDesk + WorkerDesk + ReaderDesk + DraftDesk>() -> Vec<Route<D>> {
    let mut routes = owner::routes();
    routes.extend(worker::routes());
    routes.extend(reader::routes());
    routes
}

/// Every route with the way it is guarded.
pub fn routes<D: OwnerDesk + WorkerDesk + ReaderDesk + DraftDesk>()
-> Vec<(Method, &'static str, Access)> {
    let table = table::<D>().into_iter();
    table.map(|r| (r.method, r.path, r.access)).collect()
}

fn router<D: OwnerDesk + WorkerDesk + ReaderDesk + DraftDesk>(app: App<D>) -> Router {
    guarded(&app, table())
        .fallback(other::<D>)
        .layer(from_fn_with_state(app.clone(), guard::everything))
        .with_state(app)
}

fn guarded<D: OwnerDesk + WorkerDesk + ReaderDesk + DraftDesk>(
    app: &App<D>,
    routes: Vec<Route<D>>,
) -> Router<App<D>> {
    let mut router = Router::new();
    for route in routes {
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
            Access::Reader => route
                .handler
                .route_layer(from_fn_with_state(app, guard::reader)),
            Access::Panel => route
                .handler
                .route_layer(from_fn_with_state(app, guard::panel)),
        };
        router = router.route(route.path, guarded);
    }
    router
}

fn no_such_address() -> Refusal {
    Refusal::new(Problem::NotFound, "Orchard has no such address.")
}

async fn other<D>(State(app): State<App<D>>, request: Request) -> Response {
    let path = request.uri().path();
    let operation = guard::is_operation(path);
    if operation || !matches!(*request.method(), Method::GET | Method::HEAD) {
        return no_such_address().into_response();
    }
    app.files.answer(path)
}

/// Where the owner opens Orchard. Browsers send cookies to every port of a name, so Orchard has a
/// name that no other local server uses.
pub fn own_name(port: u16) -> String {
    format!("orchard.localhost:{port}")
}

pub struct Settings {
    /// 0 takes any free port.
    pub port: u16,
    pub owner: String,
    pub files: Files,
    pub limits: Limits,
    pub key: HostKey,
    /// Whether the page says that this is a demo.
    pub demo: bool,
}

pub struct Host<D> {
    doors: Doors,
    stop: watch::Sender<bool>,
    /// Each connection holds a receiver of this.
    connections: watch::Sender<()>,
    app: App<D>,
}

impl<D: OwnerDesk + WorkerDesk + ReaderDesk + DraftDesk> Host<D> {
    /// Listens on this computer only.
    pub async fn bind(settings: Settings, desk: Arc<D>) -> io::Result<Self> {
        let doors = Doors::open(settings.port).await?;
        let limits = settings.limits;
        let (stop, stopping) = watch::channel(false);
        let app = App {
            desk,
            door: Arc::new(Door::new(settings.owner, &limits)),
            feed: Arc::default(),
            files: Arc::new(settings.files),
            streams: Arc::new(Semaphore::new(limits.event_streams)),
            limits: Arc::new(limits),
            key: settings.key,
            demo: settings.demo,
            turns: Arc::default(),
            changes: watch::Sender::new(()),
            stopping,
            port: doors.v4.local_addr()?.port(),
        };
        Ok(Self {
            doors,
            stop,
            connections: watch::Sender::new(()),
            app,
        })
    }

    pub fn port(&self) -> u16 {
        self.app.port
    }

    /// Where the one-time codes come from.
    pub fn door(&self) -> Arc<Door> {
        self.app.door.clone()
    }

    /// For runs in a closed room. It answers as long as this Host runs.
    pub fn room_tools(&self) -> RoomTools {
        self.tools_with(worker::tools())
    }

    /// The same for a run of Orchard's own that is held to its gateway. Its tool also asks for the
    /// tokens of its account.
    pub fn tools_of_own_runs(&self) -> RoomTools {
        self.tools_with(worker::routes())
    }

    fn tools_with(&self, routes: Vec<Route<D>>) -> RoomTools {
        let app = self.app.clone();
        let router = guarded(&app, routes)
            .fallback(async || no_such_address())
            .layer(from_fn_with_state(app.clone(), guard::everything))
            .with_state(app);
        RoomTools {
            router,
            limits: self.app.limits.clone(),
            stopping: self.app.stopping.clone(),
            connections: self.connections.clone(),
            runtime: Handle::current(),
        }
    }

    /// Tell this about every stored change, so open pages follow.
    pub fn feed(&self) -> Arc<Feed> {
        self.app.feed.clone()
    }

    /// Answer until `stop` is ready. Then nothing new is accepted, event streams end, and changes
    /// in progress get a few seconds. False means that something was still running after that.
    pub async fn run(self, stop: impl Future<Output = ()>) -> bool {
        let limits = self.app.limits.clone();
        let crowd = Crowd::new(limits.connections, limits.strangers);
        let connections = self.connections;
        let changes = self.app.changes.clone();
        let stopping = self.app.stopping.clone();
        let router = router(self.app);
        let mut stop = pin!(stop);
        loop {
            let stream = tokio::select! {
                () = &mut stop => break,
                stream = self.doors.accept() => stream,
            };
            let Ok(stream) = stream else {
                // Out of file handles, for example. Trying again at once would only spin.
                tokio::time::sleep(Duration::from_millis(50)).await;
                continue;
            };
            let (caller, go) = crowd.enter();
            let talk = talk(
                stream,
                router.clone(),
                limits.clone(),
                Some(caller),
                stopping.clone(),
            );
            let open = connections.subscribe();
            tokio::spawn(async move {
                tokio::select! {
                    () = talk => {}
                    () = sent_away(go) => {}
                }
                drop(open);
            });
        }
        drop(self.doors);
        self.stop.send_replace(true);
        let finished = async {
            // Connections first, because each can still begin the change it was sending.
            connections.closed().await;
            changes.closed().await;
        };
        timeout(limits.last_changes, finished).await.is_ok()
    }
}

/// Both local addresses. A browser may try either for Orchard's name, so another program must not
/// get one of them.
struct Doors {
    v4: TcpListener,
    /// `None` only where this computer has no such address, so nobody else can have it either.
    v6: Option<TcpListener>,
}

impl Doors {
    async fn open(port: u16) -> io::Result<Self> {
        for _ in 0..20 {
            match Self::open_both(port).await {
                // The free port of one address was taken on the other. Take another one.
                Err(error) if port == 0 && error.kind() == io::ErrorKind::AddrInUse => {}
                opened => return opened,
            }
        }
        Err(io::ErrorKind::AddrInUse.into())
    }

    async fn open_both(port: u16) -> io::Result<Self> {
        let v4 = TcpListener::bind((Ipv4Addr::LOCALHOST, port)).await;
        let v4 = v4.map_err(|error| explain(error, "127.0.0.1", port))?;
        let port = v4.local_addr()?.port();
        let v6 = match TcpListener::bind((Ipv6Addr::LOCALHOST, port)).await {
            Err(error) if error.kind() == io::ErrorKind::AddrNotAvailable => None,
            v6 => Some(v6.map_err(|error| explain(error, "[::1]", port))?),
        };
        Ok(Self { v4, v6 })
    }

    async fn accept(&self) -> io::Result<TcpStream> {
        let v6 = async {
            match &self.v6 {
                Some(v6) => v6.accept().await,
                None => pending().await,
            }
        };
        let (stream, _) = tokio::select! {
            accepted = self.v4.accept() => accepted?,
            accepted = v6 => accepted?,
        };
        Ok(stream)
    }
}

fn explain(error: io::Error, address: &str, port: u16) -> io::Error {
    if error.kind() != io::ErrorKind::AddrInUse {
        return error;
    }
    let why = format!(
        "Another program already uses {address}:{port}. It may be another Orchard, then open \
         http://{} or stop it. To run this one as well, add --port 0 for a free port and --data \
         with a folder of its own.",
        own_name(port)
    );
    io::Error::new(error.kind(), why)
}

/// Ready when a stranger has to make room for a newer one. Never for the owner or a run.
async fn sent_away(go: oneshot::Receiver<()>) {
    if go.await.is_ok() {
        pending::<()>().await;
    }
}

pub(crate) async fn talk(
    stream: TcpStream,
    router: Router,
    limits: Arc<Limits>,
    caller: Option<Arc<Caller>>,
    mut stopping: watch::Receiver<bool>,
) {
    let router = TowerToHyperService::new(router);
    let service = service_fn(move |mut request: hyper::Request<Incoming>| {
        if let Some(caller) = &caller {
            request.extensions_mut().insert(caller.clone());
        }
        router.call(request)
    });
    let mut connection = pin!(
        http1::Builder::new()
            .timer(TokioTimer::new())
            .header_read_timeout(limits.receive_time)
            .max_buf_size(64 * 1024)
            .serve_connection(TokioIo::new(stream), service)
    );
    // A broken connection concerns nobody but its client.
    tokio::select! {
        _ = connection.as_mut() => return,
        _ = stopping.wait_for(|stopping| *stopping) => {}
    }
    connection.as_mut().graceful_shutdown();
    let _ = connection.await;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn a_taken_port_says_what_to_do() {
        let first = Doors::open(0).await.unwrap();
        let port = first.v4.local_addr().unwrap().port();
        let taken = Doors::open(port).await.err().unwrap();
        assert_eq!(taken.kind(), io::ErrorKind::AddrInUse);
        let said = taken.to_string();
        for part in ["another Orchard", &own_name(port), "--port 0", "--data"] {
            assert!(said.contains(part), "{said}");
        }
    }
}
