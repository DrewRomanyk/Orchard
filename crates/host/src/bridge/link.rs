use std::{io, path::PathBuf, time::Duration};

use axum::body::Bytes;
use http_body_util::{BodyExt, Full, Limited};
use hyper::{Method, Request, StatusCode, client::conn::http1, header};
use hyper_util::rt::TokioIo;
use serde::Deserialize;
use serde_json::Value;
use tokio::{
    net::TcpStream,
    time::{Instant, sleep, timeout},
};

use crate::{
    RunFile,
    proof::{CALL, HAS_BRIEF, NONCE, PROOF, Question, SESSION},
    secret::random,
};

/// Whom the bridge speaks for.
pub enum Speaks {
    /// The model of one run.
    Run(RunFile),
    /// A tool that the owner lets read. Its file can change while the bridge runs, because the
    /// Host starts again on another port or the owner takes it back.
    Reader(PathBuf),
}

impl Speaks {
    pub fn is_reader(&self) -> bool {
        matches!(self, Self::Reader(_))
    }

    fn file(&self) -> Result<RunFile, Failure> {
        match self {
            Self::Run(file) => Ok(file.clone()),
            Self::Reader(path) => RunFile::read(path).map_err(|error| match error.kind() {
                io::ErrorKind::NotFound => Failure::Ended {
                    perhaps_done: false,
                },
                _ => Failure::Refused(format!(
                    "Orchard cannot use {}: {error}. Tell the owner.",
                    path.display()
                )),
            }),
        }
    }

    /// Whether it has another token than this by now.
    fn has_another(&self, than: &RunFile) -> bool {
        self.file().is_ok_and(|now| now.token != than.token)
    }

    fn tools(&self) -> &'static str {
        match self {
            Self::Run(_) => "/worker/tools",
            Self::Reader(_) => "/reader/tools",
        }
    }
}

/// Why the Host did not do something, in words for the model.
#[derive(Debug, PartialEq, Eq)]
pub enum Failure {
    /// The token does not work any more, so nothing ever will again. `perhaps_done` if the
    /// answer to an earlier attempt got lost and the Host does not know it either.
    Ended {
        perhaps_done: bool,
    },
    Refused(String),
    /// `perhaps_done` if a request was sent and its answer got lost.
    Unreachable {
        perhaps_done: bool,
    },
}

#[derive(Debug, Deserialize)]
pub struct Said {
    pub text: String,
    pub ended: bool,
}

#[derive(Deserialize)]
struct Refused {
    message: String,
}

#[derive(Deserialize)]
struct Listed {
    tools: Vec<Value>,
}

#[derive(Deserialize)]
struct FreshToken {
    token: String,
}

struct Times {
    /// How long a Host may be away or too busy. That is much longer than a restart takes, because
    /// a call that fails can cost the agent the result of its whole run. Each try has the same ID,
    /// so it counts once.
    patience: Duration,
    /// A save of a large folder takes a while.
    answer: Duration,
    /// For everything about one request of the agent, from the moment it arrives: the calls before
    /// it, the list of tools, every try and the question what became of it.
    whole: Duration,
}

const TIMES: Times = Times {
    patience: Duration::from_secs(2 * 60),
    answer: Duration::from_secs(5 * 60),
    whole: Duration::from_secs(12 * 60),
};

/// Somebody sits at a connected tool and waits for the answer, and nothing gets lost if it asks
/// again later. So it only waits for as long as Orchard needs to start again.
const TIMES_TO_READ: Times = Times {
    patience: Duration::from_secs(10),
    answer: Duration::from_secs(60),
    whole: Duration::from_secs(2 * 60),
};

const _: () = {
    let Times {
        patience,
        answer,
        whole,
    } = TIMES;
    // The agent hears something before it gives up itself.
    assert!(whole.as_secs() + 60 <= orchard_runner::LONGEST_CALL);
    // An answer that got lost at the last moment can still be asked for.
    assert!(patience.as_secs() + answer.as_secs() + patience.as_secs() <= whole.as_secs());
    // A Host whose line is full says so early enough for another try.
    assert!(2 * orchard_store::IN_LINE.as_secs() < patience.as_secs());
};

impl Times {
    /// A test that waits in vain says how many seconds each of them is, in this order. Only for
    /// debug builds.
    fn known(usually: Self) -> Self {
        let said = std::env::var("ORCHARD_LOOKS_FOR").ok();
        let said = said.filter(|_| cfg!(debug_assertions)).unwrap_or_default();
        let mut said = said.split(',').map(|n| n.parse().map(Duration::from_secs));
        let mut next = |usual| said.next().and_then(Result::ok).unwrap_or(usual);
        Self {
            patience: next(usually.patience),
            answer: next(usually.answer),
            whole: next(usually.whole),
        }
    }
}

/// Far more than any answer of the Host. It only stops a program that never ends.
const LARGEST_ANSWER: usize = 16 * 1024 * 1024;

/// Only a call has them.
#[derive(Clone, Copy, Default)]
pub struct Ids<'a> {
    pub session: Option<&'a str>,
    /// The same on every attempt, so the Host can recognize a repeat.
    pub call: Option<&'a str>,
    /// See [`HAS_BRIEF`]. Asked on every attempt, because the tool can cancel a brief in between.
    pub has_brief: Option<&'a (dyn Fn() -> Option<String> + Sync)>,
}

/// The bridge's only way to the Host. It has one token and no other authority.
pub struct Link {
    speaks: Speaks,
    times: Times,
}

impl Link {
    pub fn new(speaks: Speaks) -> Self {
        let usually = match speaks {
            Speaks::Run(_) => TIMES,
            Speaks::Reader(_) => TIMES_TO_READ,
        };
        Self {
            speaks,
            times: Times::known(usually),
        }
    }

    pub fn is_reader(&self) -> bool {
        self.speaks.is_reader()
    }

    /// When the agent has to have its answer to a request that arrives now.
    pub fn until(&self) -> Instant {
        Instant::now() + self.times.whole
    }

    pub async fn tools(&self, until: Instant) -> Result<Vec<Value>, Failure> {
        let listed: Listed = self
            .ask(
                Method::GET,
                "/worker/tools",
                Ids::default(),
                String::new(),
                until,
            )
            .await?;
        Ok(listed.tools)
    }

    /// For the tool itself, never for its model.
    pub async fn token(&self, until: Instant) -> Result<String, Failure> {
        let fresh: FreshToken = self
            .ask(
                Method::GET,
                "/worker/token",
                Ids::default(),
                String::new(),
                until,
            )
            .await?;
        Ok(fresh.token)
    }

    pub async fn call(
        &self,
        tool: &str,
        arguments: &Value,
        ids: Ids<'_>,
        until: Instant,
    ) -> Result<Said, Failure> {
        let path = format!("{}/{tool}", self.speaks.tools());
        let body = arguments.to_string();
        self.ask(Method::POST, &path, ids, body, until).await
    }

    async fn ask<T: for<'a> Deserialize<'a>>(
        &self,
        method: Method,
        path: &str,
        ids: Ids<'_>,
        body: String,
        until: Instant,
    ) -> Result<T, Failure> {
        let mut perhaps_done = false;
        let (status, answer) = self
            .persist(method, path, ids, body, until, &mut perhaps_done)
            .await?;
        if status == StatusCode::UNAUTHORIZED {
            return Err(Failure::Ended { perhaps_done });
        }
        if status.is_success() {
            let unclear = |_| Failure::Unreachable { perhaps_done: true };
            return serde_json::from_slice(&answer).map_err(unclear);
        }
        let refused = serde_json::from_slice::<Refused>(&answer);
        Err(Failure::Refused(refused.map_or_else(
            |_| format!("Orchard refused this without a reason ({status})."),
            |refused| refused.message,
        )))
    }

    /// Tries again while the Host is away or too busy. If an answer got lost, only one to the same
    /// call says what became of it. The Host does the calls of a run one after another, so that
    /// answer waits for the lost one. "Too busy" says nothing about it.
    async fn persist(
        &self,
        method: Method,
        path: &str,
        ids: Ids<'_>,
        body: String,
        until: Instant,
        perhaps_done: &mut bool,
    ) -> Result<(StatusCode, Bytes), Failure> {
        let mut last = until.min(Instant::now() + self.times.patience);
        loop {
            let left = until.saturating_duration_since(Instant::now());
            // Otherwise it could happen without anybody hearing of it.
            let has_time = *perhaps_done || left >= self.times.answer;
            let mut busy = None;
            // Nothing was sent if this fails.
            let run = self.speaks.file()?;
            if has_time && let Some(stream) = connect(&run).await {
                let exchange = exchange(&run, stream, method.clone(), path, ids, body.clone());
                match timeout(self.times.answer.min(left), exchange).await {
                    Ok(Ok(answer)) if answer.0 == StatusCode::SERVICE_UNAVAILABLE => {
                        busy = Some(answer);
                    }
                    // The Host started again in between, and wrote another token first.
                    Ok(Ok((StatusCode::UNAUTHORIZED, _))) if self.speaks.has_another(&run) => {
                        continue;
                    }
                    Ok(Ok(answer)) => return Ok(answer),
                    _ if method != Method::GET && !*perhaps_done => {
                        *perhaps_done = true;
                        last = until.min(Instant::now() + self.times.patience);
                    }
                    _ => {}
                }
            }
            if !has_time || Instant::now() >= last {
                // A Host that is only too busy says itself what to do.
                let busy = busy.filter(|_| !*perhaps_done);
                return busy.ok_or(Failure::Unreachable {
                    perhaps_done: *perhaps_done,
                });
            }
            sleep(Duration::from_millis(250)).await;
        }
    }
}

async fn connect(run: &RunFile) -> Option<TcpStream> {
    // The Host is on this computer, so a program that takes longer is stuck.
    let stream = timeout(Duration::from_secs(5), TcpStream::connect(run.host));
    stream.await.ok()?.ok()
}

/// An answer without proof is no answer, because another program may have taken the port.
async fn exchange(
    run: &RunFile,
    stream: TcpStream,
    method: Method,
    path: &str,
    ids: Ids<'_>,
    body: String,
) -> io::Result<(StatusCode, Bytes)> {
    let mut request = Request::builder()
        .method(method)
        .uri(path)
        .header(header::HOST, run.host.to_string())
        .header(header::AUTHORIZATION, format!("Bearer {}", run.token))
        .header(NONCE, random::<16>())
        .header(header::CONTENT_TYPE, "application/json")
        .body(Full::new(Bytes::from(body)))
        .map_err(io::Error::other)?;
    let has_brief = ids.has_brief.and_then(|calls| calls());
    let own = [
        (SESSION, ids.session),
        (CALL, ids.call),
        (HAS_BRIEF, has_brief.as_deref()),
    ];
    for (name, value) in own {
        let Some(value) = value else { continue };
        let value = header::HeaderValue::from_str(value).map_err(io::Error::other)?;
        request.headers_mut().insert(name, value);
    }
    let question = Question::of(&request);
    let (mut sender, connection) = http1::handshake(TokioIo::new(stream))
        .await
        .map_err(io::Error::other)?;
    let talk = async {
        let response = sender.send_request(request).await;
        let response = response.map_err(io::Error::other)?;
        let (head, body) = response.into_parts();
        let body = Limited::new(body, LARGEST_ANSWER).collect().await;
        let body = body.map_err(io::Error::other)?.to_bytes();
        let proof = head
            .headers
            .get(PROOF)
            .and_then(|proof| proof.to_str().ok());
        let key = &run.proof_key;
        let proven = question
            .zip(proof)
            .is_some_and(|(question, proof)| question.is_answered(key, head.status, &body, proof));
        if !proven {
            return Err(io::Error::other("this is not the Host"));
        }
        Ok((head.status, body))
    };
    tokio::pin!(talk);
    // The connection only makes progress while it is polled too.
    tokio::select! {
        answer = &mut talk => answer,
        _ = connection => talk.await,
    }
}
