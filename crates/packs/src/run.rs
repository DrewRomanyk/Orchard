use std::{
    collections::VecDeque,
    ffi::OsString,
    fmt,
    io::{Read, Write},
    path::Path,
    process::{Command, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc::{Receiver, RecvTimeoutError, SyncSender, sync_channel},
    },
    thread,
    time::{Duration, Instant},
};

use orchard_core::delivery::is_result;
use serde::Deserialize;

use crate::{Extension, Request, check_line, ensure, group::Group, is_unsafe, not_null, object};

/// The one kind whose reports count as facts.
pub const CHECK_CHANGED: &str = "check_changed";

const MOST_OUTPUT: usize = 4 * 1024 * 1024;
const LONGEST_CHECK_OUTPUT: usize = 16_000;
const LONGEST_LOG: usize = 64 * 1024;
const TICK: Duration = Duration::from_millis(20);
/// How long output may stay open after the whole group was stopped.
const GRACE: Duration = Duration::from_secs(2);

/// Everything about one run that the extension does not choose.
#[derive(Clone, Copy, Debug)]
pub struct Job<'a> {
    /// The working directory.
    pub folder: &'a Path,
    /// Put before the extension's own command, to run all of it inside something such as a
    /// sandbox. Program and arguments. Empty to run the extension directly.
    pub wrapper: &'a [OsString],
    pub request: &'a Request,
    /// The whole environment. Nothing is inherited from this process. It needs a `PATH`, whose
    /// relative entries are left out.
    pub env: &'a [(String, String)],
    /// Set it to end the run early, for example when the Host shuts down.
    pub stop: &'a AtomicBool,
}

impl Job<'_> {
    /// How long [`Extension::run`] waits for a program that was asked to end. A wrapper may first
    /// have to end what the program left running. See [`Extension::run_with_patience`].
    pub const PATIENCE: Duration = Duration::from_secs(25);
}

/// One thing the extension saw, about an item and a revision the Host asked for.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Report {
    pub about: String,
    pub kind: String,
    /// A result Orchard knows for a check. For any other kind this is untrusted text.
    pub value: String,
    /// The end of what a check printed. Untrusted text, and never a reason to change `value`.
    pub output: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Observation {
    /// Final reports. For checks there is exactly one for every item.
    pub reports: Vec<Report>,
    /// The end of what it wrote to standard error. Untrusted text.
    pub log: String,
}

/// The run says nothing about any item, whatever it printed before.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Problem {
    pub why: Why,
    /// The end of what it wrote to standard error. Untrusted text.
    pub log: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Why {
    NotStarted(String),
    /// The caller ended it.
    Stopped,
    TimeLimit(Duration),
    TooMuchOutput,
    BadReport(String),
    Crashed(String),
    /// It ended well but left something out.
    Unfinished(String),
    /// Something it started left the group and still holds its output.
    LeftRunning,
}

impl fmt::Display for Why {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::NotStarted(why) => write!(f, "It could not start: {why}."),
            Self::Stopped => write!(f, "It was stopped before it finished."),
            Self::TimeLimit(limit) => write!(f, "It ran longer than {} seconds.", limit.as_secs()),
            Self::TooMuchOutput => write!(f, "It printed more than {MOST_OUTPUT} bytes."),
            Self::BadReport(why) => write!(f, "It sent a report Orchard refuses: {why}."),
            Self::Crashed(how) => write!(f, "It failed with {how}."),
            Self::Unfinished(what) => write!(f, "It ended too early: {what}."),
            Self::LeftRunning => write!(f, "It left a process running that Orchard cannot stop."),
        }
    }
}

#[derive(Default, Deserialize)]
#[serde(default, deny_unknown_fields)]
struct Line {
    #[serde(deserialize_with = "not_null")]
    about: Option<String>,
    #[serde(deserialize_with = "not_null")]
    kind: Option<String>,
    #[serde(deserialize_with = "not_null")]
    value: Option<String>,
    #[serde(deserialize_with = "not_null")]
    output: Option<String>,
    #[serde(deserialize_with = "not_null")]
    done: Option<bool>,
}

impl Extension {
    /// Run once and wait. `progress` hears about checks that are queued or running. Final
    /// results are returned only after the run ended well, so a crash after "pass" is no pass.
    pub fn run(
        &self,
        job: &Job<'_>,
        progress: &mut dyn FnMut(&Report),
    ) -> Result<Observation, Problem> {
        self.run_with_patience(job, Job::PATIENCE, progress)
    }

    /// The same for a wrapper that needs another time to end. After `patience` the whole group is
    /// killed, and then nobody ends what only the wrapper knew.
    pub fn run_with_patience(
        &self,
        job: &Job<'_>,
        patience: Duration,
        progress: &mut dyn FnMut(&Report),
    ) -> Result<Observation, Problem> {
        let mut log = Log::default();
        let outcome = self.watch(job, patience, progress, &mut log);
        let log = log.into_text();
        match outcome {
            Ok(reports) => Ok(Observation { reports, log }),
            Err(why) => Err(Problem { why, log }),
        }
    }

    fn watch(
        &self,
        job: &Job<'_>,
        patience: Duration,
        progress: &mut dyn FnMut(&Report),
        log: &mut Log,
    ) -> Result<Vec<Report>, Why> {
        let (mut group, output) = self.start(job, patience).map_err(Why::NotStarted)?;
        let mut reports = Reports::new(self, job.request, progress);
        let deadline = Instant::now() + self.time_limit;
        let mut early = None;
        while early.is_none() && !group.has_exited() {
            early = if job.stop.load(Ordering::Relaxed) {
                Some(Why::Stopped)
            } else if Instant::now() >= deadline {
                Some(Why::TimeLimit(self.time_limit))
            } else {
                match output.recv_timeout(TICK) {
                    Ok(chunk) => take(chunk, &mut reports, log).err(),
                    Err(RecvTimeoutError::Timeout) => None,
                    Err(RecvTimeoutError::Disconnected) => {
                        thread::sleep(TICK);
                        None
                    }
                }
            };
        }
        // Only a run that has failed is asked to end, so only its log still counts.
        let ended = group.end(&mut || match output.recv_timeout(TICK) {
            Ok(Chunk::Log(bytes)) => log.add(&bytes),
            Ok(Chunk::Out(_)) | Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => thread::sleep(TICK),
        });
        let ending = match (early, ended) {
            (Some(why), _) => Err(why),
            (None, Ok(status)) if status.success() => Ok(()),
            (None, Ok(status)) => Err(Why::Crashed(status.to_string())),
            (None, Err(error)) => Err(Why::Crashed(error.to_string())),
        };
        drain(&output, ending, &mut reports, log)?;
        reports.finish()
    }

    fn start(&self, job: &Job<'_>, patience: Duration) -> Result<(Group, Receiver<Chunk>), String> {
        ensure(cfg!(unix), || {
            "extensions run only on macOS and Linux so far".into()
        })?;
        let request = job.request.to_json()?;
        let own = self.program().map_err(|invalid| invalid.to_string())?;
        let program = [job.wrapper, &own].concat();
        ensure(job.folder.is_dir(), || {
            format!("{} is not a folder", job.folder.display())
        })?;
        let path = search_path(job.env)?;
        let mut group = Group::start(
            Command::new(&program[0])
                .args(&program[1..])
                .current_dir(job.folder)
                .env_clear()
                .envs(job.env.iter().map(|(name, value)| (name, value)))
                .env("PATH", path)
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .stderr(Stdio::piped()),
            patience,
        )
        .map_err(|error| format!("{}: {error}", program[0].to_string_lossy()))?;

        let (send, receive) = sync_channel(16);
        if let Some(out) = group.child.stdout.take() {
            forward(out, Chunk::Out, send.clone());
        }
        if let Some(err) = group.child.stderr.take() {
            forward(err, Chunk::Log, send);
        }
        if let Some(mut input) = group.child.stdin.take() {
            // An extension that does not read its request must not block this one. What it then
            // reports is checked like anything else.
            thread::spawn(move || input.write_all(request.as_bytes()));
        }
        Ok((group, receive))
    }
}

/// The PATH of the job without entries relative to the working directory. Through one of those
/// the files under observation could supply the program.
fn search_path(env: &[(String, String)]) -> Result<String, String> {
    let path = env.iter().rev().find(|(name, _)| name == "PATH");
    let (_, path) = path.ok_or("the job sets no PATH")?;
    let absolute = path.split(':').filter(|entry| entry.starts_with('/'));
    let absolute: Vec<_> = absolute.collect();
    ensure(!absolute.is_empty(), || {
        "PATH has no absolute folder".into()
    })?;
    Ok(absolute.join(":"))
}

enum Chunk {
    Out(Vec<u8>),
    Log(Vec<u8>),
}

/// Ends when the output closes or nobody listens any more.
fn forward(
    mut from: impl Read + Send + 'static,
    wrap: fn(Vec<u8>) -> Chunk,
    to: SyncSender<Chunk>,
) {
    thread::spawn(move || {
        let mut buffer = [0; 8192];
        while let Ok(n @ 1..) = from.read(&mut buffer) {
            if to.send(wrap(buffer[..n].to_vec())).is_err() {
                break;
            }
        }
    });
}

fn take(chunk: Chunk, reports: &mut Reports<'_>, log: &mut Log) -> Result<(), Why> {
    match chunk {
        Chunk::Out(bytes) => reports.read(&bytes),
        Chunk::Log(bytes) => {
            log.add(&bytes);
            Ok(())
        }
    }
}

/// Read what was written before the group ended. Once the run has failed, only the log counts.
fn drain(
    output: &Receiver<Chunk>,
    mut result: Result<(), Why>,
    reports: &mut Reports<'_>,
    log: &mut Log,
) -> Result<(), Why> {
    let deadline = Instant::now() + GRACE;
    loop {
        let left = deadline.saturating_duration_since(Instant::now());
        match output.recv_timeout(left) {
            _ if left.is_zero() => return result.and(Err(Why::LeftRunning)),
            Ok(Chunk::Out(_)) if result.is_err() => {}
            Ok(chunk) => result = result.and(take(chunk, reports, log)),
            Err(RecvTimeoutError::Timeout) => return result.and(Err(Why::LeftRunning)),
            Err(RecvTimeoutError::Disconnected) => return result,
        }
    }
}

struct Reports<'a> {
    extension: &'a Extension,
    request: &'a Request,
    progress: &'a mut dyn FnMut(&Report),
    size: usize,
    /// The start of a line whose end has not arrived.
    partial: Vec<u8>,
    ready: Vec<Report>,
    done: bool,
}

impl<'a> Reports<'a> {
    fn new(
        extension: &'a Extension,
        request: &'a Request,
        progress: &'a mut dyn FnMut(&Report),
    ) -> Self {
        Self {
            extension,
            request,
            progress,
            size: 0,
            partial: Vec::new(),
            ready: Vec::new(),
            done: false,
        }
    }

    fn read(&mut self, bytes: &[u8]) -> Result<(), Why> {
        self.size += bytes.len();
        if self.size > MOST_OUTPUT {
            return Err(Why::TooMuchOutput);
        }
        for piece in bytes.split_inclusive(|b| *b == b'\n') {
            self.partial.extend_from_slice(piece);
            if piece.ends_with(b"\n") {
                let line = std::mem::take(&mut self.partial);
                self.line(&line).map_err(Why::BadReport)?;
            }
        }
        Ok(())
    }

    fn line(&mut self, line: &[u8]) -> Result<(), String> {
        ensure(!self.done, || "it wrote a line after done".into())?;
        let line = std::str::from_utf8(line).map_err(|error| error.to_string())?;
        match object(line)? {
            Line {
                about: None,
                kind: None,
                value: None,
                output: None,
                done: Some(true),
            } => {
                self.done = true;
                Ok(())
            }
            Line {
                about: Some(about),
                kind: Some(kind),
                value: Some(value),
                output,
                done: None,
            } => self.report(Report {
                about,
                kind,
                value,
                output: output.as_deref().map(inert),
            }),
            _ => Err("a line needs about, kind and value, or only done".into()),
        }
    }

    fn report(&mut self, new: Report) -> Result<(), String> {
        let Report {
            about,
            kind,
            value,
            output,
        } = &new;
        ensure(self.extension.reports.contains(kind), || {
            format!("it did not declare the kind {kind:?}")
        })?;
        ensure(self.request.items.iter().any(|i| i.name == *about), || {
            format!("nobody asked about {about:?}")
        })?;
        ensure(!self.has(about, kind), || {
            format!("it already reported {kind} for {about:?}")
        })?;
        if kind != CHECK_CHANGED {
            check_line("value", value, 500)?;
            ensure(output.is_none(), || "only a check has output".into())?;
            self.ready.push(new);
            return Ok(());
        }
        ensure(is_result(value), || {
            format!("{value:?} is not the result of a check")
        })?;
        let length = output.as_ref().map_or(0, |text| text.chars().count());
        ensure(length <= LONGEST_CHECK_OUTPUT, || {
            format!("output is longer than {LONGEST_CHECK_OUTPUT} characters")
        })?;
        if ["queued", "running"].contains(&value.as_str()) {
            (self.progress)(&new);
        } else {
            self.ready.push(new);
        }
        Ok(())
    }

    fn has(&self, about: &str, kind: &str) -> bool {
        self.ready
            .iter()
            .any(|r| r.about == about && r.kind == kind)
    }

    fn finish(self) -> Result<Vec<Report>, Why> {
        ensure(self.partial.is_empty(), || {
            "its last line has no end".into()
        })
        .and_then(|()| ensure(self.done, || "it never said it was done".into()))
        .and_then(|()| self.every_check_ended())
        .map_err(Why::Unfinished)?;
        Ok(self.ready)
    }

    fn every_check_ended(&self) -> Result<(), String> {
        if !self.extension.reports.iter().any(|k| k == CHECK_CHANGED) {
            return Ok(());
        }
        let mut items = self.request.items.iter();
        match items.find(|item| !self.has(&item.name, CHECK_CHANGED)) {
            Some(item) => Err(format!("{:?} has no result", item.name)),
            None => Ok(()),
        }
    }
}

/// The last part of what a program wrote to standard error.
#[derive(Default)]
struct Log(VecDeque<u8>);

impl Log {
    fn add(&mut self, bytes: &[u8]) {
        self.0.extend(bytes);
        let extra = self.0.len().saturating_sub(LONGEST_LOG);
        self.0.drain(..extra);
    }

    fn into_text(self) -> String {
        let bytes: Vec<u8> = self.0.into();
        inert(&String::from_utf8_lossy(&bytes))
    }
}

/// Cannot steer a terminal, and reads in the order it was written.
fn inert(text: &str) -> String {
    let keep = |c: &char| !is_unsafe(*c) || matches!(c, '\n' | '\t');
    text.chars().filter(keep).collect()
}
