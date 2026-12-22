//! Every request passes [`everything`] and then the one guard its route's [`Access`] names.
//!
//! [`Access`]: crate::Access

use axum::{
    Json,
    body::{Bytes, to_bytes},
    extract::{FromRequest, Request, State},
    http::{HeaderMap, HeaderName, HeaderValue, Method, StatusCode, header},
    middleware::Next,
    response::{IntoResponse, Response},
};
use serde::de::DeserializeOwned;

use crate::{
    desk::WorkerDesk,
    door::Visitor,
    secret::hash,
    server::App,
    types::{Problem, Refusal},
};

const SEC_FETCH_SITE: HeaderName = HeaderName::from_static("sec-fetch-site");
const CSRF: HeaderName = HeaderName::from_static("x-orchard-csrf");

/// Only Orchard's own files, and no page may frame it.
const CONTENT_POLICY: &str = "default-src 'none'; script-src 'self'; style-src 'self'; \
    img-src 'self'; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; \
    frame-ancestors 'none'";

const ON_EVERY_ANSWER: [(HeaderName, &str); 6] = [
    (header::CACHE_CONTROL, "no-store"),
    (header::CONTENT_SECURITY_POLICY, CONTENT_POLICY),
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
            Problem::Failed => StatusCode::INTERNAL_SERVER_ERROR,
        };
        (status, Json(self)).into_response()
    }
}

fn forbidden(message: &str) -> Refusal {
    Refusal::new(Problem::Forbidden, message)
}

pub fn is_operation(path: &str) -> bool {
    ["/api", "/worker"].iter().any(|prefix| {
        path.strip_prefix(prefix)
            .is_some_and(|rest| rest.is_empty() || rest.starts_with('/'))
    })
}

pub async fn everything<D>(State(app): State<App<D>>, request: Request, next: Next) -> Response {
    let operation = is_operation(request.uri().path());
    let mut response = match local_name(&request, app.port) {
        Ok(_) => next.run(request).await,
        Err(refusal) => refusal.into_response(),
    };
    if operation {
        response = in_plain_words(response);
    }
    for (name, value) in ON_EVERY_ANSWER {
        response
            .headers_mut()
            .insert(name, HeaderValue::from_static(value));
    }
    response
}

/// A web page elsewhere can point its own name at this computer. Its requests then carry that
/// name, so only Orchard's own names are answered. Returns the one that was used.
fn local_name(request: &Request, port: u16) -> Result<&str, Refusal> {
    let refused = || forbidden("Open Orchard at the address its terminal shows.");
    let host = only(request.headers(), &header::HOST).ok_or_else(refused)?;
    let known = [format!("127.0.0.1:{port}"), format!("localhost:{port}")];
    let other_target = request
        .uri()
        .authority()
        .is_some_and(|a| a.as_str() != host);
    if other_target || !known.iter().any(|name| name == host) {
        return Err(refused());
    }
    Ok(host)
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
    if let Some(visitor) = visitor(&app, request.headers()) {
        request.extensions_mut().insert(visitor);
    }
    Ok(run(request, next).await)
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
    if is_change(&request) && only(request.headers(), &CSRF).map(hash) != Some(hash(&visitor.csrf))
    {
        return Err(forbidden("Load Orchard again. This page is out of date."));
    }
    request.extensions_mut().insert(visitor);
    Ok(run(request, next).await)
}

/// A run's token only. A browser cannot get here, whoever is signed in.
pub async fn worker<D: WorkerDesk>(
    State(app): State<App<D>>,
    mut request: Request,
    next: Next,
) -> Result<Response, Refusal> {
    let headers = request.headers();
    let browser = [
        header::COOKIE,
        header::ORIGIN,
        header::REFERER,
        SEC_FETCH_SITE,
    ];
    if browser.iter().any(|name| headers.contains_key(name)) {
        return Err(forbidden("Only a running worker can use this."));
    }
    let token = only(headers, &header::AUTHORIZATION).and_then(|v| v.strip_prefix("Bearer "));
    let run_of = match token {
        Some(token) => app.desk.admitted(&hash(token)).await?,
        None => None,
    };
    let Some(worker) = run_of else {
        return Err(Refusal::new(
            Problem::SignedOut,
            "This run has ended, or it never existed.",
        ));
    };
    is_json(&request)?;
    request.extensions_mut().insert(worker);
    Ok(run(request, next).await)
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
    let own = format!("http://{}", local_name(request, port)?);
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

/// Another program on this computer can add cookies of the same name, so try each.
fn visitor<D>(app: &App<D>, headers: &HeaderMap) -> Option<Visitor> {
    let name = cookie_name(app.port);
    let cookies = headers.get_all(header::COOKIE).iter();
    cookies
        .filter_map(|line| line.to_str().ok())
        .flat_map(|line| line.split(';'))
        .filter_map(|pair| pair.trim().split_once('='))
        .filter(|(key, _)| *key == name)
        .find_map(|(_, token)| app.door.session(token))
}

/// A change runs to its end even if the client goes away, so it never stops halfway.
async fn run(request: Request, next: Next) -> Response {
    if !is_change(&request) {
        return next.run(request).await;
    }
    let change = tokio::spawn(next.run(request)).await;
    change.unwrap_or_else(|_| broke().into_response())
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
