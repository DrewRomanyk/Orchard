mod stand_in;

use std::{
    env, fs,
    path::{Path, PathBuf},
};

pub use stand_in::StandIn;

use crate::{
    error::{Result, refused},
    private::RunFolder,
    run::Launch,
    text::one_line,
};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    StandIn,
    Codex,
    Antigravity,
    Claude,
}

/// One agent tool. It only describes how to start the tool and how to read it. It never starts
/// or repeats a run: the Host does that, and the tool does its own retries.
pub trait Adapter: Send + Sync {
    fn kind(&self) -> Kind;
    /// Asks the tool itself. Takes up to half a minute and makes no model call.
    fn available(&self) -> Availability;
    fn prepare(&self, assignment: &Assignment) -> Result<Launch>;
    fn reader(&self) -> Box<dyn Reader>;
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Availability {
    pub version: Option<String>,
    /// Why it cannot be used, in plain words. `None` means it can.
    pub why_not: Option<String>,
}

/// The program that offers Orchard's tools over MCP, such as `orchard mcp --token-file <path>`.
/// Its arguments can be read by other programs, so the token itself must not be in them.
#[derive(Debug, Clone)]
pub struct McpCommand {
    pub program: PathBuf,
    pub args: Vec<String>,
    /// The name of every tool it offers this worker. One that is missing here may not reach it.
    pub tools: Vec<String>,
}

#[derive(Debug, Clone)]
pub struct Assignment {
    /// The worker's own copy of the project, or a Lead's notes. The only place it may change.
    pub folder: PathBuf,
    /// Temporary files. Outside the folder and outside Orchard's private folder.
    pub scratch: PathBuf,
    /// Orchard's private folder. No command of the worker may read it.
    pub private: PathBuf,
    pub run: RunFolder,
    /// Goes up with every worker of the phase. Only the stand-in looks at it.
    pub generation: u64,
    /// Also readable: toolchains, or the project for a Lead.
    pub readable: Vec<PathBuf>,
    /// The whole task, never a single model prompt.
    pub task: String,
    pub mcp: McpCommand,
    /// The tool's own default when absent.
    pub model: Option<String>,
    pub effort: Option<Effort>,
    /// `PATH` for the tool and its commands.
    pub path: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Effort {
    Low,
    Medium,
    High,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Stream {
    Out,
    Err,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LineKind {
    Said,
    Ran,
    Edited,
    Orchard,
    Problem,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LogLine {
    pub kind: LineKind,
    pub text: String,
}

impl LogLine {
    pub fn new(kind: LineKind, text: impl Into<String>) -> Self {
        let text = text.into();
        Self { kind, text }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Exit {
    pub code: Option<i32>,
    pub signal: Option<i32>,
}

/// How a run ended. `Finished` says that the agent ended its turn, not that the work is done.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Ending {
    Finished,
    Stopped,
    Failed { failure: Failure, detail: String },
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Failure {
    UsageLimit {
        resets: Option<Reset>,
    },
    SignedOut,
    PermissionDenied,
    Refusal,
    /// The connection or the provider failed, after the tool's own retries.
    Connection,
    Unknown,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Reset {
    /// Seconds since 1970, UTC.
    At(i64),
    /// The tool's own words, such as "at 11:08 PM". The day and time zone are not certain.
    Said(String),
}

/// Turns one tool's output into log lines and an ending. Lines arrive without their line break.
pub trait Reader: Send {
    fn line(&mut self, stream: Stream, line: &[u8]) -> Vec<LogLine>;
    /// Called once, after the last line, unless Orchard stopped the run.
    fn end(&mut self, exit: Exit) -> Ending;
}

impl Ending {
    fn failed(failure: Failure, detail: &str) -> Self {
        Self::Failed {
            failure,
            detail: one_line(detail, 300),
        }
    }

    /// For a tool that ended without saying how.
    fn unexplained(exit: Exit, last_error: &str) -> Self {
        let how = match (exit.code, exit.signal) {
            // The guard reports a signal as 128 and its number.
            (Some(code @ 129..=159), _) => format!("It was ended by signal {}", code - 128),
            (Some(code), _) => format!("It ended with code {code} without a result"),
            (None, Some(signal)) => format!("It was ended by signal {signal}"),
            (None, None) => "It ended without a result".into(),
        };
        let detail = match last_error.is_empty() {
            true => how,
            false => format!("{how}: {last_error}"),
        };
        Self::failed(Failure::Unknown, &detail)
    }
}

/// The environment of an agent tool. Everything else the Host has stays out, API keys included:
/// a key found there would quietly change who pays.
fn environment(assignment: &Assignment, own: &[&str]) -> Vec<(String, String)> {
    let mut list: Vec<(String, String)> = ["HOME", "USER", "LOGNAME"]
        .iter()
        .chain(own)
        .filter_map(|key| Some(((*key).to_owned(), env::var(key).ok()?)))
        .collect();
    list.push(("LANG".into(), "en_US.UTF-8".into()));
    list.push(("PATH".into(), assignment.path.clone()));
    list.push(("TMPDIR".into(), text(&assignment.scratch)));
    list
}

/// Paths go into settings and arguments as text, so an unusual one is refused up front.
fn check(assignment: &Assignment) -> Result<()> {
    let own = [&assignment.folder, &assignment.scratch];
    let paths = own.into_iter().chain(&assignment.readable);
    for path in paths.chain([&assignment.private, &assignment.mcp.program]) {
        let plain = path.to_str().is_some_and(|p| !p.chars().any(unusual));
        if !plain || !path.is_absolute() {
            return refused("A path for a worker must be absolute and hold no special characters");
        }
        if fs::canonicalize(path).ok().as_ref() != Some(path) {
            return refused(format!("{} is missing or leads elsewhere", path.display()));
        }
    }
    if own.iter().any(|p| p.starts_with(&assignment.private)) {
        return refused("A worker's folders cannot be inside Orchard's private folder");
    }
    let word = |name: &String| name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_');
    if !assignment.mcp.tools.iter().all(word) {
        return refused("That is not a tool name");
    }
    let model = assignment.model.as_deref().unwrap_or("default");
    let allowed = |c: char| c.is_ascii_alphanumeric() || "-_.:/[]".contains(c);
    if model.is_empty() || model.starts_with('-') || !model.chars().all(allowed) {
        return refused("That is not a model name");
    }
    Ok(())
}

/// Characters that mean something in one of the tools' rules.
fn unusual(c: char) -> bool {
    c.is_control() || "*?[]{}()\"'\\,".contains(c)
}

/// Only for paths that passed [`check`] or that Orchard named.
fn text(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}

/// Text at a path inside a JSON value, or nothing.
fn at<'a>(value: &'a serde_json::Value, pointer: &str) -> &'a str {
    value
        .pointer(pointer)
        .and_then(|v| v.as_str())
        .unwrap_or("")
}
