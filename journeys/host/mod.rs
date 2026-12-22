//! A Host on a free port with a stand-in for everything behind it, and a raw HTTP client that
//! can send what no browser would.
#![allow(dead_code)] // Each journey uses its own part of this.

use std::{
    path::Path,
    sync::{Arc, Mutex, mpsc},
    time::Duration,
};

use orchard_host::{
    Door, Feed, Files, Host, HostKey, Limits, RunFile, Settings, desk::*, hash, own_name, types::*,
};
use serde_json::Value;
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::TcpStream,
    sync::oneshot,
    time::timeout,
};

pub const WORKER: &str = "worker-token";
pub const LEAD: &str = "lead-token";

/// Remembers what reached it. A run ends as the real one does: with its question or its result.
#[derive(Default)]
pub struct Desk {
    pub done: Mutex<Vec<String>>,
    pub ended: Mutex<Vec<Role>>,
    /// The ID of every attempt to save.
    pub calls: Mutex<Vec<String>>,
    /// While set, saving waits this long.
    pub slow: Mutex<Duration>,
    /// What a real Host keeps in its folder, so it survives a restart as this desk does.
    pub key: HostKey,
}

impl Desk {
    fn note(&self, what: String) {
        self.done.lock().unwrap().push(what);
    }

    pub fn done(&self) -> Vec<String> {
        self.done.lock().unwrap().clone()
    }

    fn end(&self, worker: &Worker, what: String) {
        self.note(what);
        self.ended.lock().unwrap().push(worker.role);
    }
}

impl OwnerDesk for Desk {
    async fn inbox(&self) -> Reply<Inbox> {
        Ok(Inbox { items: vec![] })
    }

    async fn phase_log(&self, phase: &str, after: i64) -> Reply<Vec<LogLine>> {
        self.note(format!("log {phase} {after}"));
        Ok(vec![])
    }

    async fn set_budget(&self, owner: &str, account: &str, set: SetBudget) -> Reply<Account> {
        self.calls
            .lock()
            .unwrap()
            .push(set.request_id.as_str().into());
        let slow = *self.slow.lock().unwrap();
        tokio::time::sleep(slow).await;
        self.note(format!(
            "{owner} budget {account} {}",
            set.request_id.as_str()
        ));
        Err(Refusal::new(
            Problem::Outdated,
            "Someone else changed this.",
        ))
    }

    async fn packs(&self) -> Reply<Vec<Pack>> {
        Ok(vec![])
    }
}

impl WorkerDesk for Desk {
    async fn admitted(&self, token_hash: &str) -> Reply<Option<Worker>> {
        let roles = [(WORKER, Role::Worker), (LEAD, Role::Lead)];
        let found = roles
            .into_iter()
            .find(|(token, _)| hash(token) == token_hash);
        Ok(found
            .filter(|(_, role)| !self.ended.lock().unwrap().contains(role))
            .map(|(_, role)| Worker {
                space: "home".into(),
                phase: "phase-1".into(),
                generation: 1,
                role,
            }))
    }

    async fn brief(&self, worker: &Worker) -> Reply<Brief> {
        self.note(format!("brief {:?}", worker.role));
        Ok(Brief {
            project: "Orchard".into(),
            task: None,
            phase: "Build".into(),
            purpose: "Make it work".into(),
            proof: "The parser's cases".into(),
            read_only: false,
            design: None,
            last_save: None,
            skills: vec![],
        })
    }

    async fn save_progress(&self, _: &Worker, call: &str, save: SaveProgress) -> Reply<Saved> {
        self.calls.lock().unwrap().push(call.into());
        let slow = *self.slow.lock().unwrap();
        tokio::time::sleep(slow).await;
        self.note(format!("save {}", save.note));
        Ok(Saved {
            save: 1,
            commit: "c1".into(),
        })
    }

    async fn attach_evidence(
        &self,
        _: &Worker,
        _: &str,
        evidence: AttachEvidence,
    ) -> Reply<Attached> {
        self.note(format!("evidence {}", evidence.claim));
        Ok(Attached {
            commit: "c1".into(),
        })
    }

    async fn request_help(&self, worker: &Worker, _: &str, help: RequestHelp) -> Reply<Asked> {
        self.end(worker, format!("ask {}", help.ask));
        Ok(Asked {
            request_id: "q-1".into(),
            with: With::Lead,
        })
    }

    async fn finish_phase(&self, worker: &Worker, _: &str, finish: FinishPhase) -> Reply<Proposed> {
        self.end(worker, format!("result {}", finish.summary));
        Ok(Proposed {
            result_id: "r-1".into(),
            commit: "c1".into(),
        })
    }

    async fn answer_question(&self, _: &Worker, _: &str, _: AnswerQuestion) -> Reply<Settled> {
        Err(Refusal::new(
            Problem::Forbidden,
            "Only the owner decides this. Use pass_up.",
        ))
    }
}

/// A running Host. It stops when this is dropped, with every connection it had.
pub struct Running {
    pub port: u16,
    pub desk: Arc<Desk>,
    pub door: Arc<Door>,
    pub feed: Arc<Feed>,
    stop: Option<oneshot::Sender<()>>,
    stopped: mpsc::Receiver<bool>,
    runtime: Option<tokio::runtime::Runtime>,
}

impl Running {
    pub fn start(limits: Limits) -> Self {
        Self::start_at(0, limits, Path::new("/nowhere"), Arc::default())
    }

    /// In a runtime of its own, so that stopping it is as sudden as a crash.
    pub fn start_at(port: u16, limits: Limits, web: &Path, desk: Arc<Desk>) -> Self {
        let runtime = tokio::runtime::Runtime::new().unwrap();
        let web = web.to_path_buf();
        let (tell, started) = mpsc::channel();
        let (stop, stopping) = oneshot::channel::<()>();
        let (done, stopped) = mpsc::channel();
        let behind = desk.clone();
        runtime.spawn(async move {
            let settings = || Settings {
                port,
                owner: "Drew".into(),
                files: Files::read(&web).unwrap(),
                limits: limits.clone(),
                key: behind.key.clone(),
            };
            // A Host that was just stopped may hold its port a moment longer.
            let deadline = tokio::time::Instant::now() + Duration::from_secs(5);
            let host = loop {
                match Host::bind(settings(), behind.clone()).await {
                    Ok(host) => break host,
                    Err(error) => assert!(tokio::time::Instant::now() < deadline, "{error}"),
                }
                tokio::time::sleep(Duration::from_millis(10)).await;
            };
            tell.send((host.port(), host.door(), host.feed())).unwrap();
            let told = async {
                if stopping.await.is_err() {
                    std::future::pending().await
                }
            };
            let _ = done.send(host.run(told).await);
        });
        let (port, door, feed) = started.recv().unwrap();
        Self {
            port,
            desk,
            door,
            feed,
            stop: Some(stop),
            stopped,
            runtime: Some(runtime),
        }
    }

    /// Asks it to stop as Ctrl-C does.
    pub fn tell_to_stop(&mut self) {
        self.stop.take().unwrap().send(()).unwrap();
    }

    /// Whether everything in progress was finished when it stopped.
    pub fn stopped(&self) -> bool {
        self.stopped.recv_timeout(Duration::from_secs(20)).unwrap()
    }

    pub fn run_file(&self, token: &str) -> RunFile {
        RunFile::new(self.port, token.into(), &self.desk.key)
    }

    /// What a browser on Orchard's own page sends with a change.
    pub fn page(&self) -> Vec<(&'static str, String)> {
        vec![
            ("Host", own_name(self.port)),
            ("Origin", format!("http://{}", own_name(self.port))),
            ("Sec-Fetch-Site", "same-origin".into()),
            ("Content-Type", "application/json".into()),
        ]
    }

    /// Where a worker's bridge finds it.
    pub fn address(&self) -> String {
        format!("127.0.0.1:{}", self.port)
    }

    pub async fn ask(
        &self,
        method: &str,
        path: &str,
        headers: &[(&str, String)],
        body: &str,
    ) -> Answer {
        let mut request = format!("{method} {path} HTTP/1.1\r\nConnection: close\r\n");
        for (name, value) in headers {
            request += &format!("{name}: {value}\r\n");
        }
        request += &format!("Content-Length: {}\r\n\r\n{body}", body.len());
        let mut stream = self.connect().await;
        // The Host may refuse and close before it read everything.
        let _ = stream.write_all(request.as_bytes()).await;
        read_answer(&mut stream).await
    }

    pub async fn connect(&self) -> TcpStream {
        TcpStream::connect(("127.0.0.1", self.port)).await.unwrap()
    }

    /// Sign in as a browser would.
    pub async fn sign_in(&self) -> Owner {
        let code = self.door.new_code();
        let answer = self.try_code(&code).await;
        assert_eq!(answer.status, 200, "{}", answer.body);
        let cookie = answer.header("set-cookie").unwrap();
        Owner {
            cookie: cookie.split(';').next().unwrap().into(),
            csrf: answer.json()["csrf"].as_str().unwrap().into(),
        }
    }

    pub async fn try_code(&self, code: &str) -> Answer {
        let body = format!("{{\"code\":\"{code}\"}}");
        self.ask("POST", "/api/session", &self.page(), &body).await
    }

    /// The page's headers with the owner's session.
    pub fn signed(&self, owner: &Owner) -> Vec<(&'static str, String)> {
        let mut headers = self.page();
        headers.push(("Cookie", owner.cookie.clone()));
        headers.push(("X-Orchard-CSRF", owner.csrf.clone()));
        headers
    }
}

impl Drop for Running {
    fn drop(&mut self) {
        if let Some(runtime) = self.runtime.take() {
            runtime.shutdown_background();
        }
    }
}

pub struct Owner {
    pub cookie: String,
    pub csrf: String,
}

/// The same headers with one replaced, or left out if the value is empty.
pub fn with(
    headers: &[(&'static str, String)],
    name: &'static str,
    value: &str,
) -> Vec<(&'static str, String)> {
    let mut headers = headers.to_vec();
    headers.retain(|(other, _)| *other != name);
    if !value.is_empty() {
        headers.push((name, value.into()));
    }
    headers
}

#[derive(Debug)]
pub struct Answer {
    pub status: u16,
    pub head: String,
    pub body: String,
}

impl Answer {
    pub fn header(&self, name: &str) -> Option<&str> {
        let mut lines = self.head.lines().filter_map(|line| line.split_once(": "));
        lines
            .find(|(key, _)| key.eq_ignore_ascii_case(name))
            .map(|(_, value)| value)
    }

    pub fn json(&self) -> Value {
        serde_json::from_str(&self.body).unwrap_or_else(|_| panic!("not JSON: {}", self.body))
    }

    /// The word of a refusal in the contract's shape.
    pub fn refusal(&self) -> String {
        let body = self.json();
        assert!(
            body["message"].as_str().is_some_and(|m| !m.is_empty()),
            "{body}"
        );
        assert_eq!(body.as_object().unwrap().len(), 2, "{body}");
        body["error"].as_str().unwrap().into()
    }
}

/// Reads until the Host closes the connection.
pub async fn read_answer(stream: &mut TcpStream) -> Answer {
    let mut bytes = vec![];
    let read = timeout(Duration::from_secs(20), stream.read_to_end(&mut bytes)).await;
    let _ = read.expect("the Host neither answered nor closed");
    let text = String::from_utf8(bytes).unwrap();
    let (head, body) = text.split_once("\r\n\r\n").unwrap_or((&text, ""));
    let status = head
        .split(' ')
        .nth(1)
        .and_then(|status| status.parse().ok());
    Answer {
        status: status.unwrap_or(0),
        head: head.into(),
        body: body.into(),
    }
}
