use std::{io, time::Duration};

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
    proof::{CALL, NONCE, PROOF, Question},
    secret::random,
};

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

/// How long a Host may be away or too busy. That is much longer than a restart takes, because a call
/// that fails can cost the agent the result of its whole run. Each try has the same ID, so it
/// counts once.
const PATIENCE: Duration = Duration::from_secs(120);

/// A test that waits for a Host in vain says how many seconds it waits. Only for debug builds.
fn patience() -> Duration {
    let said = std::env::var("ORCHARD_LOOKS_FOR").ok();
    let said = said.filter(|_| cfg!(debug_assertions));
    let seconds = said.and_then(|seconds| seconds.parse().ok());
    seconds.map_or(PATIENCE, Duration::from_secs)
}
/// A save of a large folder takes a while.
const LONGEST_ANSWER: Duration = Duration::from_secs(5 * 60);

/// A call may have to ask for the list of tools first. The agent has to wait for both.
const _: () = {
    let longest = 2 * (PATIENCE.as_secs() + LONGEST_ANSWER.as_secs());
    assert!(longest < orchard_runner::LONGEST_CALL);
};

/// Far more than any answer of the Host. It only stops a program that never ends.
const LARGEST_ANSWER: usize = 16 * 1024 * 1024;

/// The bridge's only way to the Host. It has the run's token and no other authority.
pub struct Link {
    run: RunFile,
}

impl Link {
    pub fn new(run: RunFile) -> Self {
        Self { run }
    }

    pub async fn tools(&self) -> Result<Vec<Value>, Failure> {
        let listed: Listed = self
            .ask(Method::GET, "/worker/tools", None, String::new())
            .await?;
        Ok(listed.tools)
    }

    pub async fn call(&self, tool: &str, arguments: &Value) -> Result<Said, Failure> {
        // The same ID on every attempt, so the Host can recognize a repeat.
        let call = random::<16>();
        let path = format!("/worker/tools/{tool}");
        self.ask(Method::POST, &path, Some(&call), arguments.to_string())
            .await
    }

    async fn ask<T: for<'a> Deserialize<'a>>(
        &self,
        method: Method,
        path: &str,
        call: Option<&str>,
        body: String,
    ) -> Result<T, Failure> {
        let mut perhaps_done = false;
        let (status, answer) = self
            .persist(method, path, call, body, &mut perhaps_done)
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

    /// Tries again while the Host is away or too busy.
    async fn persist(
        &self,
        method: Method,
        path: &str,
        call: Option<&str>,
        body: String,
        perhaps_done: &mut bool,
    ) -> Result<(StatusCode, Bytes), Failure> {
        let deadline = Instant::now() + patience();
        loop {
            let mut busy = None;
            // Nothing was sent if this fails.
            if let Ok(stream) = TcpStream::connect(self.run.host).await {
                let exchange = self.exchange(stream, method.clone(), path, call, body.clone());
                match timeout(LONGEST_ANSWER, exchange).await {
                    Ok(Ok(answer)) if answer.0 == StatusCode::SERVICE_UNAVAILABLE => {
                        busy = Some(answer);
                    }
                    Ok(Ok(answer)) => return Ok(answer),
                    _ => *perhaps_done = method != Method::GET,
                }
            }
            if Instant::now() >= deadline {
                // It says itself what to do.
                return busy.ok_or(Failure::Unreachable {
                    perhaps_done: *perhaps_done,
                });
            }
            sleep(Duration::from_millis(250)).await;
        }
    }

    /// An answer without proof is no answer, because another program may have taken the port.
    async fn exchange(
        &self,
        stream: TcpStream,
        method: Method,
        path: &str,
        call: Option<&str>,
        body: String,
    ) -> io::Result<(StatusCode, Bytes)> {
        let mut request = Request::builder()
            .method(method)
            .uri(path)
            .header(header::HOST, self.run.host.to_string())
            .header(header::AUTHORIZATION, format!("Bearer {}", self.run.token))
            .header(NONCE, random::<16>())
            .header(header::CONTENT_TYPE, "application/json")
            .body(Full::new(Bytes::from(body)))
            .map_err(io::Error::other)?;
        if let Some(call) = call {
            let call = header::HeaderValue::from_str(call).map_err(io::Error::other)?;
            request.headers_mut().insert(CALL, call);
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
            let key = &self.run.proof_key;
            let proven = question.zip(proof).is_some_and(|(question, proof)| {
                question.is_answered(key, head.status, &body, proof)
            });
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
}
