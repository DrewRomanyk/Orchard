use std::{
    ffi::OsStr,
    io::Write,
    path::Path,
    process::{Command, Output, Stdio},
    thread,
};

use crate::{
    error::{Result, failed},
    group::spawning,
    text::plain,
};

/// The tree with nothing in it. Attributes are read from here, so no file can name a filter.
const EMPTY_TREE: &str = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

/// Settings that could start a program, reach the network or change bytes.
const SETTINGS: &[(&str, &str)] = &[
    ("core.hooksPath", "/dev/null"),
    ("core.fsmonitor", "false"),
    ("core.untrackedCache", "false"),
    ("core.attributesFile", "/dev/null"),
    ("core.excludesFile", "/dev/null"),
    // A Mac finds `a` under `A`. Names are compared as they are spelled instead.
    ("core.ignoreCase", "false"),
    ("core.autocrlf", "false"),
    ("core.safecrlf", "false"),
    ("core.sparseCheckout", "false"),
    // As safe against a power cut as SQLite's default on a Mac, and a crash loses nothing.
    ("core.fsync", "all"),
    ("core.fsyncMethod", "writeout-only"),
    // Larger files count as binary, so nobody waits for a comparison they cannot read.
    ("core.bigFileThreshold", "2m"),
    ("core.pager", "cat"),
    ("commit.gpgSign", "false"),
    ("core.logAllRefUpdates", "false"),
    ("gc.auto", "0"),
    ("maintenance.auto", "false"),
    ("submodule.recurse", "false"),
    ("protocol.allow", "never"),
    ("protocol.file.allow", "always"),
];

pub struct Git {
    command: Command,
    settings: Vec<(String, String)>,
}

impl Git {
    /// `dir` is always a git directory Orchard made, or the owner's own.
    /// It is never the `.git` of a folder a worker has touched.
    pub fn at(dir: &Path) -> Self {
        let mut command = Command::new("git");
        command
            .env_clear()
            .env("PATH", std::env::var_os("PATH").unwrap_or_default())
            .env("LC_ALL", "C")
            .env("GIT_DIR", dir)
            .env("GIT_CONFIG_NOSYSTEM", "1")
            .env("GIT_CONFIG_GLOBAL", "/dev/null")
            .env("GIT_ATTR_NOSYSTEM", "1")
            .env("GIT_ATTR_SOURCE", EMPTY_TREE)
            .env("GIT_TERMINAL_PROMPT", "0")
            .env("GIT_NO_REPLACE_OBJECTS", "1")
            .env("GIT_NO_LAZY_FETCH", "1")
            .env("GIT_OPTIONAL_LOCKS", "0")
            .env("GIT_AUTHOR_NAME", "Orchard")
            .env("GIT_AUTHOR_EMAIL", "orchard@localhost")
            .env("GIT_COMMITTER_NAME", "Orchard")
            .env("GIT_COMMITTER_EMAIL", "orchard@localhost")
            .current_dir("/");
        let settings = SETTINGS
            .iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect();
        Self { command, settings }
    }

    pub fn set(mut self, key: String, value: &str) -> Self {
        self.settings.push((key, value.into()));
        self
    }

    pub fn env(mut self, key: &str, value: impl AsRef<OsStr>) -> Self {
        self.command.env(key, value);
        self
    }

    pub fn arg(mut self, arg: impl AsRef<OsStr>) -> Self {
        self.command.arg(arg);
        self
    }

    pub fn args<S: AsRef<OsStr>>(mut self, args: impl IntoIterator<Item = S>) -> Self {
        self.command.args(args);
        self
    }

    /// Ready to start, for a caller that bounds the output itself.
    pub fn command(mut self) -> Command {
        self.command
            .env("GIT_CONFIG_COUNT", self.settings.len().to_string());
        for (i, (key, value)) in self.settings.iter().enumerate() {
            self.command
                .env(format!("GIT_CONFIG_KEY_{i}"), key)
                .env(format!("GIT_CONFIG_VALUE_{i}"), value);
        }
        self.command
    }

    pub fn output(self, input: &[u8]) -> Result<Output> {
        let mut command = self.command();
        command
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        let mut child = spawning(&mut command)?;
        let mut stdin = child.stdin.take();
        thread::scope(|scope| {
            // Git may stop reading early. Its exit status says whether that matters.
            scope.spawn(move || stdin.take().map(|mut pipe| pipe.write_all(input)));
            Ok(child.wait_with_output()?)
        })
    }

    pub fn run(self, input: &[u8]) -> Result<Vec<u8>> {
        let output = self.output(input)?;
        if output.status.success() {
            return Ok(output.stdout);
        }
        failed(format!("git: {}", plain(output.stderr.trim_ascii(), 500)))
    }

    /// The one word most plumbing commands print.
    pub fn word(self, input: &[u8]) -> Result<String> {
        Ok(String::from_utf8_lossy(&self.run(input)?).trim().into())
    }
}
