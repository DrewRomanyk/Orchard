//! Every request passes [`everything`] and then the one guard its route's [`Access`] names.
//!
//! [`Access`]: crate::Access

use std::{future::pending, sync::Arc};

use axum::{
    Json,
    body::{Bytes, to_bytes},
    extract::{FromRequest, Request, State},
    http::{HeaderMap, HeaderName, HeaderValue, Method, StatusCode, header},
    middleware::Next,
    response::{Html, IntoResponse, Response},
};
use serde::de::DeserializeOwned;
use tokio::task::{JoinError, JoinHandle};

use crate::{
    crowd::Caller,
    desk::{ReaderDesk, WorkerDesk},
    door::Visitor,
    panel,
    proof::{Asked, CALL, SESSION, is_key},
    reader::plainly,
    room_tools::OneSession,
    secret::hash,
    server::{App, own_name},
    types::{Problem, Refusal, RequestId},
    worker,
};

const SEC_FETCH_SITE: HeaderName = HeaderName::from_static("sec-fetch-site");
const SEC_FETCH_DEST: HeaderName = HeaderName::from_static("sec-fetch-dest");
/// The half of a session that the page keeps. Empty while it has none.
const PAGE_KEY: HeaderName = HeaderName::from_static("x-orchard-page-key");

/// Every browser sends it with `script` when it asks for a service worker.
const SERVICE_WORKER: HeaderName = HeaderName::from_static("service-worker");
/// Lets a script stand in front of more than its own folder. A browser asks for it with each
/// version again, and without it keeps the one that was left behind.
const SERVICE_WORKER_ALLOWED: HeaderName = HeaderName::from_static("service-worker-allowed");
const OWN_SERVICE_WORKER: &str = "/sw.js";
/// Takes the place of the one left behind, goes, and loads its pages again from here.
const REMOVE_YOURSELF: &str = "addEventListener('install', () => skipWaiting());
addEventListener('activate', (event) => event.waitUntil((async () => {
  await registration.unregister();
  for (const page of await clients.matchAll({ type: 'window' })) await page.navigate(page.url);
})()));
";

/// Only Orchard's own files, and no page may frame it. What evidence shows is at `blob:`, where only
/// the page itself can put anything: a picture's own request could not carry the key of the session.
const CONTENT_POLICY: &str = "default-src 'none'; script-src 'self'; style-src 'self'; \
    img-src 'self' blob:; media-src blob:; font-src 'self'; connect-src 'self'; manifest-src 'self'; \
    base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

/// That, and the page may show panels of this Host. Nothing else of it lets itself be framed.
fn content_policy(port: u16) -> HeaderValue {
    let panels = format!("{}{}", own_name(port), panel::PLACE);
    let policy = CONTENT_POLICY.replace("base-uri", &format!("frame-src {panels}; base-uri"));
    HeaderValue::from_str(&policy).expect("a name and a number")
}

const ON_EVERY_ANSWER: [(HeaderName, &str); 5] = [
    (header::CACHE_CONTROL, "no-store"),
    (header::REFERRER_POLICY, "no-referrer"),
    (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
    (
        HeaderName::from_static("cross-origin-resource-policy"),
        "same-origin",
    ),
    (
        HeaderName::from_static("cross-origin-opener-policy"),
        "same-origin",
    ),
];

impl IntoResponse for Refusal {
    fn into_response(self) -> Response {
        let status = match self.error {
            Problem::SignedOut => StatusCode::UNAUTHORIZED,
            Problem::Forbidden => StatusCode::FORBIDDEN,
            Problem::NotFound => StatusCode::NOT_FOUND,
            Problem::Invalid => StatusCode::BAD_REQUEST,
            Problem::Outdated => StatusCode::CONFLICT,
            Problem::Blocked => StatusCode::UNPROCESSABLE_ENTITY,
            Problem::Busy => StatusCode::SERVICE_UNAVAILABLE,
            Problem::Failed => StatusCode::INTERNAL_SERVER_ERROR,
        };
        (status, Json(self)).into_response()
    }
}

fn forbidden(message: &str) -> Refusal {
    Refusal::new(Problem::Forbidden, message)
}

pub fn is_operation(path: &str) -> bool {
    is_under(path, "/api") || is_under(path, "/panels") || is_for_programs(path)
}

/// For `orchard mcp`, which uses the plain address and wants a proof with each answer.
fn is_for_programs(path: &str) -> bool {
    is_under(path, "/worker") || is_under(path, "/reader")
}

fn is_under(path: &str, prefix: &str) -> bool {
    path.strip_prefix(prefix)
        .is_some_and(|rest| rest.is_empty() || rest.starts_with('/'))
}

pub async fn everything<D>(State(app): State<App<D>>, request: Request, next: Next) -> Response {
    let path = request.uri().path();
    let operation = is_operation(path);
    let left_behind = is_left_behind(&request, app.port);
    let asked = (is_for_programs(path) && !left_behind).then(|| Asked::from(&request, &app.key));
    let mut response = match right_name(&request, app.port) {
        _ if left_behind => remove_yourself(),
        Ok(()) => next.run(request).await,
        Err(elsewhere) => elsewhere,
    };
    if operation {
        response = in_plain_words(response);
    }
    if let Some(asked) = asked.flatten() {
        response = asked.prove(response).await;
    }
    for (name, value) in ON_EVERY_ANSWER {
        response
            .headers_mut()
            .insert(name, HeaderValue::from_static(value));
    }
    // Only a panel has its own.
    let policy = response
        .headers_mut()
        .entry(header::CONTENT_SECURITY_POLICY);
    policy.or_insert_with(|| content_policy(app.port));
    response
}

/// While Orchard is off, another program can take its port and leave a service worker in the
/// owner's browser. That one stands in front of Orchard's page from then on. With each visit the
/// browser asks here for a newer script of it, whatever its address. An error would let it stay.
fn is_left_behind(request: &Request, port: u16) -> bool {
    let address = request.uri().path_and_query().map(|all| all.as_str());
    !is_change(request)
        && only(request.headers(), &SERVICE_WORKER) == Some("script")
        && name_in(request) == Some(&own_name(port))
        && address != Some(OWN_SERVICE_WORKER)
}

fn remove_yourself() -> Response {
    let headers = [
        (header::CONTENT_TYPE, "text/javascript; charset=utf-8"),
        (SERVICE_WORKER_ALLOWED, "/"),
    ];
    (headers, REMOVE_YOURSELF).into_response()
}

/// The owner uses Orchard's own name and a worker the plain address, so neither side ever sees
/// what a client sends to the other. A web page elsewhere can point its own name at this computer,
/// and its requests then carry that name.
fn right_name(request: &Request, port: u16) -> Result<(), Response> {
    let own = own_name(port);
    let address = format!("127.0.0.1:{port}");
    let path = request.uri().path();
    let asked = name_in(request);
    let right = if is_for_programs(path) {
        &address
    } else {
        &own
    };
    if asked == Some(right) {
        return Ok(());
    }
    let page = !is_operation(path) && !is_change(request);
    let others = [
        address,
        format!("localhost:{port}"),
        format!("[::1]:{port}"),
    ];
    if page && others.iter().any(|name| asked == Some(name)) {
        return Err(signpost(&own));
    }
    if page && asked.is_some_and(is_here) {
        return Err(other_port(&own, port));
    }
    let message = format!("Orchard is at http://{own} and does not answer here.");
    Err(forbidden(&message).into_response())
}

fn signpost(own: &str) -> Response {
    let page = format!(
        "<!doctype html><html lang=\"en\"><title>Orchard</title>\
         <p>Orchard is at <a href=\"http://{own}/\">http://{own}</a>.</p></html>"
    );
    (StatusCode::NOT_FOUND, Html(page)).into_response()
}

/// Whether this is one of our names with another port, as when a forwarded port got a new number.
fn is_here(asked: &str) -> bool {
    let name = asked.rsplit_once(':').map_or(asked, |(name, _)| name);
    ["orchard.localhost", "localhost", "127.0.0.1", "[::1]"].contains(&name)
}

fn other_port(own: &str, port: u16) -> Response {
    let page = format!(
        "<!doctype html><html lang=\"en\"><title>Orchard</title>\
         <p>Orchard answers only at http://{own}, with exactly this number.</p>\
         <p>If you come through SSH, use the same number on both sides:</p>\
         <pre>ssh -N -L {port}:127.0.0.1:{port} &lt;user&gt;@&lt;machine&gt;</pre>\
         <p>If {port} is taken on this computer, start Orchard with another <code>--port</code> \
         and use that number on both sides.</p></html>"
    );
    (StatusCode::FORBIDDEN, Html(page)).into_response()
}

fn name_in(request: &Request) -> Option<&str> {
    let host = only(request.headers(), &header::HOST)?;
    let target = request.uri().authority();
    target.is_none_or(|t| t.as_str() == host).then_some(host)
}

pub fn bearer(headers: &HeaderMap) -> Option<&str> {
    only(headers, &header::AUTHORIZATION)?.strip_prefix("Bearer ")
}

/// The value of a header that is there exactly once.
fn only<'a>(headers: &'a HeaderMap, name: &HeaderName) -> Option<&'a str> {
    let mut values = headers.get_all(name).iter();
    let value = values.next()?.to_str().ok()?;
    values.next().is_none().then_some(value)
}

/// The web framework refuses some requests by itself, in its own format.
fn in_plain_words(response: Response) -> Response {
    let status = response.status();
    let json = HeaderValue::from_static("application/json");
    let ours = response.headers().get(header::CONTENT_TYPE) == Some(&json);
    if ours || !(status.is_client_error() || status.is_server_error()) {
        return response;
    }
    let refusal = match status {
        StatusCode::NOT_FOUND | StatusCode::METHOD_NOT_ALLOWED => {
            Refusal::new(Problem::NotFound, "Orchard has no such address.")
        }
        _ if status.is_server_error() => broke(),
        _ => Refusal::new(Problem::Invalid, "Orchard cannot read this address."),
    };
    (status, Json(refusal)).into_response()
}

fn broke() -> Refusal {
    Refusal::new(
        Problem::Failed,
        "Orchard ran into a problem. Load the state again before you repeat this.",
    )
}

/// Signing in and asking for the session. There is no session yet, so nothing to check it with.
pub async fn anyone<D>(
    State(app): State<App<D>>,
    mut request: Request,
    next: Next,
) -> Result<Response, Refusal> {
    from_orchard_itself(&request, app.port)?;
    // A page from before this rule would sign in, lose the second half and ask for another code.
    if is_change(&request) && !request.headers().contains_key(PAGE_KEY) {
        return Err(forbidden(
            "This page is older than Orchard. Load it again and sign in there. Your code was not \
             used.",
        ));
    }
    if let Some(visitor) = visitor(&app, request.headers()) {
        known(&request);
        request.extensions_mut().insert(visitor);
    }
    Ok(run(&app, request, next, ()).await)
}

pub async fn owner<D>(
    State(app): State<App<D>>,
    mut request: Request,
    next: Next,
) -> Result<Response, Refusal> {
    from_orchard_itself(&request, app.port)?;
    let Some(visitor) = visitor(&app, request.headers()) else {
        return Err(Refusal::new(
            Problem::SignedOut,
            "Sign in to Orchard first.",
        ));
    };
    known(&request);
    request.extensions_mut().insert(visitor);
    Ok(run(&app, request, next, ()).await)
}

/// A frame of the page asks, and nobody else. Its address says which panel, and nobody can guess one.
pub async fn panel<D>(
    State(app): State<App<D>>,
    request: Request,
    next: Next,
) -> Result<Response, Refusal> {
    from_orchard_itself(&request, app.port)?;
    let place = only(request.headers(), &SEC_FETCH_DEST);
    if place.is_some_and(|place| place != "iframe") {
        return Err(forbidden("Orchard shows a panel only in its own page."));
    }
    Ok(next.run(request).await)
}

/// A run's token only. A browser cannot get here, whoever is signed in.
pub async fn worker<D: WorkerDesk>(
    State(app): State<App<D>>,
    mut request: Request,
    next: Next,
) -> Result<Response, Refusal> {
    let headers = request.headers();
    if comes_from_a_browser(headers) {
        return Err(forbidden("Only a running worker can use this."));
    }
    let over = || {
        let message = "This run has ended, or it never existed.";
        Refusal::new(Problem::SignedOut, message)
    };
    let token = token_hash(headers).ok_or_else(over)?;
    let call = only(headers, &CALL).and_then(|call| RequestId::try_from(call.to_string()).ok());
    // Before looking at the run, because the call before this one may end it.
    let turn = match is_change(&request) {
        true => Some(app.turns.take(&token).await),
        false => None,
    };
    let Some(worker) = app.desk.admitted(&token).await? else {
        // The call that ended the run may be here again, because its reply got lost.
        let call = call.ok_or_else(over)?;
        let receipt = app.desk.receipt(&token, call.as_str()).await?;
        let again = receipt.and_then(|receipt| worker::again(request.uri().path(), &receipt));
        return again.ok_or_else(over).map(IntoResponse::into_response);
    };
    known(&request);
    is_json(&request)?;
    if is_change(&request) {
        let missing = || Refusal::new(Problem::Invalid, "This call has no usable ID.");
        request.extensions_mut().insert(call.ok_or_else(missing)?);
    }
    if let Some(one) = request.extensions().get::<Arc<OneSession>>()
        && is_change(&request)
    {
        one.is_from(only(request.headers(), &SESSION).filter(|word| is_key(word)))?;
    }
    request.extensions_mut().insert(worker);
    Ok(run(&app, request, next, turn).await)
}

/// Who asks, as the store knows it, and the ID of the call. Reading needs none.
#[derive(Clone)]
pub(crate) struct ReaderToken {
    pub hash: String,
    pub call: Option<RequestId>,
}

/// The credential of a connected tool. It is none of a run and none of the owner.
pub async fn reader<D: ReaderDesk>(
    State(app): State<App<D>>,
    mut request: Request,
    next: Next,
) -> Result<Response, Refusal> {
    let headers = request.headers();
    if comes_from_a_browser(headers) {
        return Err(forbidden("Only a connected tool can use this."));
    }
    let over = || {
        let message = "The owner does not let this tool read, or not any more.";
        Refusal::new(Problem::SignedOut, message)
    };
    let token = token_hash(headers).ok_or_else(over)?;
    let call = only(headers, &CALL).and_then(|call| RequestId::try_from(call.to_string()).ok());
    if !app.desk.may_read(&token).await.map_err(plainly)? {
        return Err(over());
    }
    known(&request);
    is_json(&request)?;
    request
        .extensions_mut()
        .insert(ReaderToken { hash: token, call });
    Ok(run(&app, request, next, ()).await)
}

fn comes_from_a_browser(headers: &HeaderMap) -> bool {
    let browser = [
        header::COOKIE,
        header::ORIGIN,
        header::REFERER,
        SEC_FETCH_SITE,
    ];
    browser.iter().any(|name| headers.contains_key(name))
}

fn token_hash(headers: &HeaderMap) -> Option<String> {
    bearer(headers).map(hash)
}

/// The connection has shown who it is, so strangers cannot push it out.
fn known(request: &Request) {
    if let Some(caller) = request.extensions().get::<Arc<Caller>>() {
        caller.is_known();
    }
}

fn is_change(request: &Request) -> bool {
    !matches!(*request.method(), Method::GET | Method::HEAD)
}

/// Only a page that Orchard served may ask. A change needs proof. For a read it is enough that
/// nothing speaks against it, because a page elsewhere has neither the cookie nor the answer.
fn from_orchard_itself(request: &Request, port: u16) -> Result<(), Refusal> {
    let headers = request.headers();
    if headers.contains_key(header::AUTHORIZATION) {
        return Err(forbidden("A worker cannot use this."));
    }
    let elsewhere = || forbidden("This request came from another page.");
    let own = format!("http://{}", own_name(port));
    let origin = only(headers, &header::ORIGIN) == Some(own.as_str());
    let site = only(headers, &SEC_FETCH_SITE);
    if is_change(request) {
        if !origin || site != Some("same-origin") {
            return Err(elsewhere());
        }
        return is_json(request);
    }
    let origin = origin || !headers.contains_key(header::ORIGIN);
    let site =
        matches!(site, Some("same-origin" | "none")) || !headers.contains_key(SEC_FETCH_SITE);
    if origin && site {
        Ok(())
    } else {
        Err(elsewhere())
    }
}

/// A form on another page can send a body, but not one of this type.
fn is_json(request: &Request) -> Result<(), Refusal> {
    let kind = only(request.headers(), &header::CONTENT_TYPE).unwrap_or_default();
    let kind = kind.split(';').next().unwrap_or_default().trim();
    if *request.method() != Method::POST || kind.eq_ignore_ascii_case("application/json") {
        return Ok(());
    }
    Err(Refusal::new(Problem::Invalid, "Send this as JSON."))
}

pub fn cookie_name(port: u16) -> String {
    format!("orchard_{port}")
}

/// Whoever shows both halves of a session. A browser gives the cookie to every local server at
/// Orchard's name, whatever its port, so a cookie without the page's key is a stranger's.
///
/// Another program on this computer can add cookies of the same name, so try each.
fn visitor<D>(app: &App<D>, headers: &HeaderMap) -> Option<Visitor> {
    with_both(app, headers, |token, key| app.door.session(token, key))
}

/// When the session began that both halves belong to, if the owner signed out of it.
pub fn left<D>(app: &App<D>, headers: &HeaderMap) -> Option<i64> {
    with_both(app, headers, |token, key| app.door.left(token, key))
}

fn with_both<D, T>(
    app: &App<D>,
    headers: &HeaderMap,
    look: impl Fn(&str, &str) -> Option<T>,
) -> Option<T> {
    let page_key = only(headers, &PAGE_KEY).filter(|key| is_key(key))?;
    let name = cookie_name(app.port);
    let cookies = headers.get_all(header::COOKIE).iter();
    cookies
        .filter_map(|line| line.to_str().ok())
        .flat_map(|line| line.split(';'))
        .filter_map(|pair| pair.trim().split_once('='))
        .filter(|(key, _)| *key == name)
        .find_map(|(_, token)| look(token, page_key))
}

/// A change runs to its end even if the client goes away, so it never stops halfway. All of it
/// shares the time that it may wait for the database.
/// `turn` is given back once it is done.
async fn run<D>(app: &App<D>, request: Request, next: Next, turn: impl Send + 'static) -> Response {
    if !is_change(&request) {
        return next.run(request).await;
    }
    let in_progress = app.changes.subscribe();
    let change = next.run(request);
    let change = tokio::spawn(async move {
        let response = orchard_store::within(orchard_store::IN_LINE, change).await;
        drop((in_progress, turn));
        response
    });
    let change = unless_cut_off(change).await;
    change.unwrap_or_else(|_| broke().into_response())
}

/// What a piece of work brought, or that it panicked. If the Host ends before the work does, this
/// never returns, and whoever waits ends too. An answer of that moment would say that it failed,
/// although it may have happened, and then nobody asks the next Host what became of it.
///
/// Not for work that somebody can abort, because that looks the same.
pub(crate) async fn unless_cut_off<T>(work: JoinHandle<T>) -> Result<T, JoinError> {
    match work.await {
        Err(end) if end.is_cancelled() => pending().await,
        ended => ended,
    }
}

/// A JSON body, within the limits on size and time.
pub struct Sent<T>(pub T);

impl<T: DeserializeOwned, D: Send + Sync + 'static> FromRequest<App<D>> for Sent<T> {
    type Rejection = Response;

    async fn from_request(request: Request, app: &App<D>) -> Result<Self, Response> {
        let bytes = receive(request, app).await?;
        serde_json::from_slice(&bytes).map(Self).map_err(|error| {
            let message = format!("Orchard cannot read this: {error}.");
            Refusal::new(Problem::Invalid, message).into_response()
        })
    }
}

async fn receive<D>(request: Request, app: &App<D>) -> Result<Bytes, Response> {
    let refused = |status, message: &str| {
        (status, Json(Refusal::new(Problem::Invalid, message))).into_response()
    };
    let body = to_bytes(request.into_body(), app.limits.body_bytes);
    match tokio::time::timeout(app.limits.receive_time, body).await {
        Ok(Ok(bytes)) => Ok(bytes),
        Ok(Err(_)) => Err(refused(
            StatusCode::PAYLOAD_TOO_LARGE,
            "This is too large, or it did not arrive whole.",
        )),
        Err(_) => Err(refused(
            StatusCode::REQUEST_TIMEOUT,
            "This took too long to arrive.",
        )),
    }
}

/// Looks at it once, so that it begins in the runtime that is entered here.
#[cfg(test)]
pub(crate) fn begun<T>(work: std::pin::Pin<&mut impl Future<Output = T>>) -> std::task::Poll<T> {
    work.poll(&mut std::task::Context::from_waker(std::task::Waker::noop()))
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use axum::{Router, middleware::from_fn_with_state, routing::post};
    use hyper::service::Service;
    use hyper_util::service::TowerToHyperService;
    use tokio::{runtime::Runtime, sync::Semaphore, time::timeout};

    use super::*;
    use crate::{Door, Files, HostKey, Limits};

    fn app() -> App<()> {
        let limits = Limits::default();
        App {
            desk: Arc::new(()),
            door: Arc::new(Door::new(String::new(), &limits)),
            feed: Arc::default(),
            files: Arc::new(Files::read(std::path::Path::new("unused")).unwrap()),
            streams: Arc::new(Semaphore::new(limits.event_streams)),
            limits: Arc::new(limits),
            key: HostKey::new(),
            demo: false,
            turns: Arc::default(),
            changes: tokio::sync::watch::Sender::new(()),
            stopping: tokio::sync::watch::channel(false).1,
            port: 0,
        }
    }

    /// The answer to a change that does this.
    fn change<F>(work: fn() -> F) -> impl Future<Output = StatusCode>
    where
        F: Future<Output = ()> + Send + 'static,
    {
        let run = |State(app): State<App<()>>, request, next| async move {
            run(&app, request, next, ()).await
        };
        let router = Router::new()
            .route("/change", post(work))
            .layer(from_fn_with_state(app(), run));
        let request = Request::post("/change").body(axum::body::Body::empty());
        let answer = TowerToHyperService::new(router).call(request.unwrap());
        async move { answer.await.unwrap().status() }
    }

    /// The connection can be looked at once more after its change was cut off.
    #[tokio::test]
    async fn a_host_that_is_cut_off_says_nothing_about_a_change() {
        let host = Runtime::new().unwrap();
        let mut answer = Box::pin(change(pending));
        {
            let _inside = host.enter();
            assert!(begun(answer.as_mut()).is_pending());
        }
        host.shutdown_background();
        let told = timeout(Duration::from_millis(300), answer).await;
        assert!(told.is_err(), "it said {told:?}");
    }

    #[tokio::test]
    async fn a_change_that_panics_is_answered() {
        let answer = change(|| async { panic!("a mistake of ours") });
        let told = timeout(Duration::from_secs(20), answer).await;
        assert_eq!(told, Ok(StatusCode::INTERNAL_SERVER_ERROR));
    }
}
