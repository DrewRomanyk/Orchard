//! `orchard mcp`: offers a run's tools to a model over the Model Context Protocol, on standard
//! input and output. It decides nothing. The Host chooses the tools and answers every call.
//!
//! It speaks revision 2026-07-28, where every request names its version, and the two before it,
//! which open with `initialize`.

mod link;

use std::{
    collections::HashMap,
    future::Future,
    io,
    sync::{
        Arc, Mutex, PoisonError,
        atomic::{AtomicBool, Ordering},
    },
    time::Duration,
};

use serde_json::{Map, Value, json};
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader, Stdin, stdin, stdout},
    sync::{OnceCell, mpsc},
    task::AbortHandle,
    time::{sleep, timeout},
};

use crate::RunFile;
use link::{Failure, Link};

const CURRENT: &str = "2026-07-28";
/// Revisions with a handshake, newest first.
const EARLIER: [&str; 2] = ["2025-11-25", "2025-06-18"];
const LONGEST_MESSAGE: usize = 1024 * 1024;
/// How long calls may still take once the client closed the input.
const LAST_CALLS: Duration = Duration::from_secs(5);

const INSTRUCTIONS: &str = "Orchard gives you one assignment and keeps your work. Start with \
    get_brief, then take_messages. Only what you save or send through these tools survives you. \
    request_help, finish_phase and finish end your run: after one of them succeeds, end your turn.";

const PARSE_ERROR: i64 = -32700;
const INVALID_REQUEST: i64 = -32600;
const NO_SUCH_METHOD: i64 = -32601;
const INVALID_PARAMS: i64 = -32602;
const INTERNAL_ERROR: i64 = -32603;
const UNSUPPORTED_VERSION: i64 = -32022;

const METHODS: [&str; 5] = [
    "initialize",
    "ping",
    "server/discover",
    "tools/list",
    "tools/call",
];

type Answer = Result<Value, Value>;

fn error(code: i64, message: &str) -> Value {
    json!({ "code": code, "message": message })
}

fn no_such_method() -> Value {
    error(NO_SUCH_METHOD, "Orchard has no such method.")
}

/// Speak until the client closes the input or stops reading. The caller needs a runtime with
/// one thread, because calls are answered in the order their tasks were started.
pub async fn run(file: RunFile) -> io::Result<()> {
    let (out, messages) = mpsc::unbounded_channel();
    let writer = tokio::spawn(write(messages));
    let bridge = Arc::new(Bridge {
        link: Link::new(file),
        out,
        greeted: AtomicBool::new(false),
        ended: AtomicBool::new(false),
        tools: OnceCell::new(),
        turn: tokio::sync::Mutex::new(()),
        open: Mutex::default(),
    });
    let mut input = BufReader::new(stdin());
    tokio::pin!(writer);
    loop {
        tokio::select! {
            line = next_line(&mut input) => match line? {
                Line::Text(line) => bridge.receive(&line),
                Line::TooLong => bridge.fail(None, error(INVALID_REQUEST, "This message is too long.")),
                Line::End => break,
            },
            gone = &mut writer => return gone.map_err(io::Error::other)?,
        }
    }
    let _ = timeout(LAST_CALLS, bridge.idle()).await;
    drop(bridge);
    timeout(LAST_CALLS, writer)
        .await
        .map_err(io::Error::other)?
        .map_err(io::Error::other)?
}

/// The only place that writes to standard output, one whole message per line.
async fn write(mut messages: mpsc::UnboundedReceiver<Value>) -> io::Result<()> {
    let mut output = stdout();
    while let Some(message) = messages.recv().await {
        output.write_all(format!("{message}\n").as_bytes()).await?;
        output.flush().await?;
    }
    Ok(())
}

enum Line {
    Text(Vec<u8>),
    TooLong,
    End,
}

async fn next_line(input: &mut BufReader<Stdin>) -> io::Result<Line> {
    let (mut line, mut too_long) = (vec![], false);
    loop {
        let read = input.fill_buf().await?;
        let end = read.iter().position(|&byte| byte == b'\n');
        let part = &read[..end.unwrap_or(read.len())];
        too_long |= line.len() + part.len() > LONGEST_MESSAGE;
        if !too_long {
            line.extend_from_slice(part);
        }
        let (used, at_end) = (part.len() + usize::from(end.is_some()), read.is_empty());
        input.consume(used);
        match (end.is_some() || at_end, too_long) {
            (false, _) => {}
            (true, true) => return Ok(Line::TooLong),
            (true, false) if at_end && line.is_empty() => return Ok(Line::End),
            (true, false) => return Ok(Line::Text(line)),
        }
    }
}

struct Bridge {
    link: Link,
    out: mpsc::UnboundedSender<Value>,
    /// An earlier revision was agreed on with `initialize`.
    greeted: AtomicBool,
    ended: AtomicBool,
    /// The Host never changes a run's tools.
    tools: OnceCell<Vec<Value>>,
    /// One call at a time, in order. A model may send "attach evidence" and "finish" together.
    turn: tokio::sync::Mutex<()>,
    /// Requests without an answer yet. Whoever removes one may answer it.
    open: Mutex<HashMap<String, AbortHandle>>,
}

impl Bridge {
    fn receive(self: &Arc<Self>, line: &[u8]) {
        if line.trim_ascii().is_empty() {
            return;
        }
        let Ok(message) = serde_json::from_slice::<Value>(line) else {
            return self.fail(None, error(PARSE_ERROR, "This line is not JSON."));
        };
        let invalid = |why| self.fail(None, error(INVALID_REQUEST, why));
        if message["jsonrpc"] != "2.0" {
            return invalid("Send one JSON-RPC 2.0 message on each line.");
        }
        let params = message.get("params").cloned().unwrap_or(json!({}));
        match (message.get("id"), message["method"].as_str()) {
            (None, Some(method)) => self.notice(method, &params),
            (Some(id), Some(method)) if id.is_string() || id.is_i64() || id.is_u64() => {
                self.request(id.clone(), method, params);
            }
            (Some(_), Some(_)) => invalid("An `id` is text or a whole number."),
            // This bridge asks nothing, so an answer has no meaning here.
            (_, None) if message.get("result").or(message.get("error")).is_some() => {}
            (_, None) => invalid("A message needs a `method`."),
        }
    }

    fn notice(&self, method: &str, params: &Value) {
        if method == "notifications/cancelled"
            && let Some(id) = params.get("requestId")
            && let Some(task) = self.requests().remove(&id.to_string())
        {
            // A request that already reached the Host still runs to its end there.
            task.abort();
        }
    }

    fn request(self: &Arc<Self>, id: Value, method: &str, params: Value) {
        if self.requests().contains_key(&id.to_string()) {
            return self.fail(
                Some(id),
                error(INVALID_REQUEST, "This `id` is still in use."),
            );
        }
        // Clients try methods to find out what a server knows, so this is an ordinary answer.
        if !METHODS.contains(&method) {
            return self.fail(Some(id), no_such_method());
        }
        let modern = match self.is_modern(method, &params) {
            Ok(modern) => modern,
            Err(error) => return self.fail(Some(id), error),
        };
        let bridge = self.clone();
        match (method, modern) {
            ("initialize", false) => self.reply(id, self.greet(&params)),
            ("ping", false) => self.reply(id, Ok(json!({}))),
            ("server/discover", true) => self.reply(id, Ok(cacheable(whole(discovery())))),
            ("tools/list", _) => self.later(id, async move {
                let list = json!({ "tools": bridge.tools().await.map_err(failed_list)? });
                Ok(if modern { cacheable(whole(list)) } else { list })
            }),
            ("tools/call", _) => self.later(id, async move {
                let result = bridge.call(&params).await?;
                Ok(if modern { whole(result) } else { result })
            }),
            // It belongs to the other kind of revision.
            _ => self.fail(Some(id), no_such_method()),
        }
    }

    /// Whether a request names its version itself, as the current revision requires.
    fn is_modern(&self, method: &str, params: &Value) -> Result<bool, Value> {
        if method == "initialize" {
            return Ok(false);
        }
        let meta = |name: &str| params["_meta"].get(format!("io.modelcontextprotocol/{name}"));
        match meta("protocolVersion") {
            Some(version) if version != CURRENT => {
                let mut refused = error(UNSUPPORTED_VERSION, "Unsupported protocol version");
                refused["data"] = json!({ "supported": supported(), "requested": version });
                Err(refused)
            }
            Some(_) if meta("clientCapabilities").is_none_or(|c| !c.is_object()) => Err(error(
                INVALID_PARAMS,
                "`_meta` needs `io.modelcontextprotocol/clientCapabilities`.",
            )),
            Some(_) => Ok(true),
            None if method == "ping" => Ok(false),
            None if self.greeted.load(Ordering::Relaxed) => Ok(false),
            None => Err(error(
                INVALID_PARAMS,
                "Name the protocol version in `_meta`, or send `initialize` first.",
            )),
        }
    }

    fn greet(&self, params: &Value) -> Answer {
        let Some(wanted) = params["protocolVersion"].as_str() else {
            return Err(error(
                INVALID_PARAMS,
                "`initialize` needs a `protocolVersion`.",
            ));
        };
        let agreed = EARLIER.into_iter().find(|version| *version == wanted);
        self.greeted.store(true, Ordering::Relaxed);
        Ok(json!({
            "protocolVersion": agreed.unwrap_or(EARLIER[0]),
            "capabilities": { "tools": {} },
            "serverInfo": server(),
            "instructions": INSTRUCTIONS,
        }))
    }

    async fn tools(&self) -> Result<&Vec<Value>, Failure> {
        self.tools.get_or_try_init(|| self.link.tools()).await
    }

    /// What the model should know comes back as a result. An error is only for a broken request.
    async fn call(&self, params: &Value) -> Answer {
        let Some(name) = params["name"].as_str() else {
            return Err(error(INVALID_PARAMS, "`tools/call` needs a `name`."));
        };
        let none = json!({});
        let arguments = params.get("arguments").unwrap_or(&none);
        if !arguments.is_object() {
            return Err(error(INVALID_PARAMS, "`arguments` must be an object."));
        }
        let _turn = self.turn.lock().await;
        if self.ended.load(Ordering::Relaxed) {
            return Ok(problem(&Failure::Ended));
        }
        let answer = match self.tools().await {
            Ok(tools) if !tools.iter().any(|tool| tool["name"] == name) => {
                return Err(error(INVALID_PARAMS, &format!("Unknown tool: {name}")));
            }
            Ok(_) => self.link.call(name, arguments).await,
            Err(failure) => Err(failure),
        };
        let ended = answer
            .as_ref()
            .map_or_else(|f| *f == Failure::Ended, |said| said.ended);
        self.ended.fetch_or(ended, Ordering::Relaxed);
        Ok(match answer {
            Ok(said) => told(&said.text, false),
            Err(failure) => problem(&failure),
        })
    }

    /// Answer once the work is done, unless the client cancels it before.
    fn later(self: &Arc<Self>, id: Value, work: impl Future<Output = Answer> + Send + 'static) {
        let (bridge, key) = (self.clone(), id.to_string());
        let task = tokio::spawn({
            let key = key.clone();
            async move {
                let answer = work.await;
                if bridge.requests().remove(&key).is_some() {
                    bridge.reply(id, answer);
                }
            }
        });
        // With one thread the task has not started yet.
        self.requests().insert(key, task.abort_handle());
    }

    fn requests(&self) -> std::sync::MutexGuard<'_, HashMap<String, AbortHandle>> {
        self.open.lock().unwrap_or_else(PoisonError::into_inner)
    }

    async fn idle(&self) {
        while !self.requests().is_empty() {
            sleep(Duration::from_millis(10)).await;
        }
    }

    fn reply(&self, id: Value, answer: Answer) {
        match answer {
            Ok(result) => self.send(json!({ "jsonrpc": "2.0", "id": id, "result": result })),
            Err(error) => self.fail(Some(id), error),
        }
    }

    fn fail(&self, id: Option<Value>, error: Value) {
        let mut message = json!({ "jsonrpc": "2.0", "error": error });
        if let Some(id) = id {
            message["id"] = id;
        }
        self.send(message);
    }

    fn send(&self, message: Value) {
        // If the client stopped reading, `run` ends for that reason.
        let _ = self.out.send(message);
    }
}

fn server() -> Value {
    json!({ "name": "orchard", "version": env!("CARGO_PKG_VERSION") })
}

fn supported() -> Vec<&'static str> {
    [CURRENT].into_iter().chain(EARLIER).collect()
}

fn discovery() -> Value {
    json!({
        "supportedVersions": supported(),
        "capabilities": { "tools": {} },
        "instructions": INSTRUCTIONS,
    })
}

/// What the current revision adds to every result.
fn whole(result: Value) -> Value {
    let mut result = result;
    result["resultType"] = "complete".into();
    result["_meta"] = json!({ "io.modelcontextprotocol/serverInfo": server() });
    result
}

/// The tools belong to one run, so nobody may share the answer.
fn cacheable(result: Value) -> Value {
    let mut result = result;
    result["ttlMs"] = 3_600_000.into();
    result["cacheScope"] = "private".into();
    result
}

fn failed_list(failure: Failure) -> Value {
    error(INTERNAL_ERROR, &words(&failure))
}

fn problem(failure: &Failure) -> Value {
    told(&words(failure), true)
}

fn told(text: &str, is_error: bool) -> Value {
    let content = Map::from_iter([("type".into(), "text".into()), ("text".into(), text.into())]);
    json!({ "content": [content], "isError": is_error })
}

fn words(failure: &Failure) -> String {
    match failure {
        Failure::Ended => {
            "This run has ended. Orchard takes nothing more from it, and nothing was \
            done. End your turn now."
                .into()
        }
        Failure::Refused(why) => why.clone(),
        Failure::Unreachable {
            perhaps_done: false,
        } => "Orchard does not answer. Nothing was \
            done, and your files are still in your folder. Try again in a minute. If Orchard \
            stays away, end your turn."
            .into(),
        Failure::Unreachable { perhaps_done: true } => "Orchard stopped answering before it \
            confirmed this, so it may or may not have happened. Call get_brief to see the last \
            save before you repeat it. If Orchard stays away, end your turn."
            .into(),
    }
}
