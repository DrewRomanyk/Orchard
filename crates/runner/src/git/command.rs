use std::{
    ffi::OsStr,
    io::{Read, Write},
    os::unix::process::CommandExt,
    path::Path,
    process::{Command, Output, Stdio},
    sync::mpsc::{self, RecvTimeoutError},
    thread,
    time::Duration,
};

use rustix::process::{Pid, Signal, kill_process_group};

use crate::{
    error::{Result, failed, refused},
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
    // Nor can a save hold a name that a Mac takes for `.git`, wherever it is made.
    ("core.protectHFS", "true"),
    ("core.autocrlf", "false"),
    ("core.safecrlf", "false"),
    ("core.sparseCheckout", "false"),
    // As safe against a power cut as SQLite's default on a Mac, and a crash loses nothing.
    ("core.fsync", "all"),
    ("core.fsyncMethod", "writeout-only"),
    // Larger files count as binary, so nobody waits for a comparison they cannot read.
    ("core.bigFileThreshold", "2m"),
    // Always one pack, however small.
    ("fetch.unpackLimit", "1"),
    ("core.pager", "cat"),
    ("commit.gpgSign", "false"),
    ("core.logAllRefUpdates", "false"),
    ("gc.auto", "0"),
    ("maintenance.auto", "false"),
    ("submodule.recurse", "false"),
    ("protocol.allow", "never"),
    ("protocol.file.allow", "always"),
];

/// Before 2.41 git does not know `GIT_ATTR_SOURCE` and says nothing. The files of a project could
/// then change what is saved. The extension stack-watch needs `show-ref --exists` from 2.43, and
/// one number is easier to keep than two.
const OLDEST: (u32, u32) = (2, 43);

/// Refuses a git that is too old, by what `git version` prints.
fn new_enough(version: &str) -> Result<()> {
    let number = version.split_whitespace().nth(2).unwrap_or_default();
    let mut parts = number.split('.').map(|part| part.parse().unwrap_or(0));
    let found = (parts.next().unwrap_or(0), parts.next().unwrap_or(0));
    if found >= OLDEST {
        return Ok(());
    }
    let (major, minor) = OLDEST;
    let found = plain(version.trim().as_bytes(), 100);
    refused(format!(
        "Orchard needs git {major}.{minor} or newer, and this is {found:?}"
    ))
}

/// For what works on files Orchard has already, which ends by itself.
const NO_LIMIT: Duration = Duration::from_secs(24 * 60 * 60);

fn read(from: Option<impl Read>) -> Vec<u8> {
    let mut all = Vec::new();
    if let Some(mut from) = from {
        // What a killed program left unsaid is not used.
        let _ = from.read_to_end(&mut all);
    }
    all
}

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

    /// Ask before anything is made. The folder does not have to exist.
    pub fn check_version(self) -> Result<()> {
        new_enough(&self.arg("version").word(b"")?)
    }

    pub fn env(mut self, key: &str, value: impl AsRef<OsStr>) -> Self {
        self.command.env(key, value);
        self
    }

    /// Reads the settings of whoever owns the repository too, and signs as they do.
    pub fn for_its_owner(mut self) -> Self {
        for orchards in [
            "GIT_CONFIG_NOSYSTEM",
            "GIT_CONFIG_GLOBAL",
            "GIT_AUTHOR_NAME",
            "GIT_AUTHOR_EMAIL",
        ] {
            self.command.env_remove(orchards);
        }
        self
    }

    /// Stronger than what Orchard sets for every call.
    pub fn set(mut self, key: &str, value: &str) -> Self {
        self.settings.push((key.into(), value.into()));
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
        self.output_within(NO_LIMIT, input)
    }

    /// Ends git and everything it started after `limit`.
    pub fn output_within(self, limit: Duration, input: &[u8]) -> Result<Output> {
        output_within("Git", self.command(), limit, input)
    }

    pub fn run(self, input: &[u8]) -> Result<Vec<u8>> {
        self.run_within(NO_LIMIT, input)
    }

    pub fn run_within(self, limit: Duration, input: &[u8]) -> Result<Vec<u8>> {
        let output = self.output_within(limit, input)?;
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

/// Ends the program and everything it started after `limit`. `name` is for people.
pub fn output_within(
    name: &str,
    mut command: Command,
    limit: Duration,
    input: &[u8],
) -> Result<Output> {
    command
        .process_group(0)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let mut child = spawning(&mut command)?;
    let mut stdin = child.stdin.take();
    thread::scope(|scope| {
        // Git may stop reading early. Its exit status says whether that matters.
        scope.spawn(move || stdin.take().map(|mut pipe| pipe.write_all(input)));
        let group = Pid::from_child(&child);
        let (ended, wait) = mpsc::channel::<()>();
        let watch = scope.spawn(move || {
            let late = wait.recv_timeout(limit) == Err(RecvTimeoutError::Timeout);
            if late {
                // Its status is not collected before this thread ends, so the number is ours.
                let _ = kill_process_group(group, Signal::KILL);
            }
            late
        });
        let (out, err) = (child.stdout.take(), child.stderr.take());
        let err = scope.spawn(move || read(err));
        let out = read(out);
        let err = err.join().unwrap_or_default();
        drop(ended);
        let late = watch.join().unwrap_or(true);
        let status = child.wait()?;
        if late {
            return refused(format!(
                "{name} did not finish within {} seconds",
                limit.as_secs()
            ));
        }
        Ok(Output {
            status,
            stdout: out,
            stderr: err,
        })
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Instant;

    #[test]
    fn a_git_that_would_ignore_a_setting_is_refused() {
        for good in [
            "git version 2.43.0",
            "git version 2.54.0 (Apple Git-157)",
            "git version 3.0",
        ] {
            new_enough(good).unwrap();
        }
        for old in [
            "git version 2.42.9",
            "git version 2.39.5",
            "git version 1.99",
            "git",
            "",
        ] {
            let why = new_enough(old).unwrap_err().to_string();
            assert!(why.contains("needs git 2.43"), "{old}: {why}");
        }
    }

    #[test]
    fn a_git_that_never_ends_is_ended() {
        let dir = tempfile::tempdir().unwrap();
        let git = dir.path().join("x.git");
        Git::at(&git)
            .args(["init", "--quiet", "--bare"])
            .run(b"")
            .unwrap();
        // Git opens this and waits for a writer.
        let pipe = git.join("objects/info/alternates");
        assert!(Command::new("mkfifo").arg(pipe).status().unwrap().success());
        let began = Instant::now();
        let looked = Git::at(&git)
            .args(["cat-file", "-t", &"1".repeat(40)])
            .output_within(Duration::from_secs(1), b"");
        assert!(looked.unwrap_err().to_string().contains("did not finish"));
        assert!(began.elapsed() < Duration::from_secs(5));
    }
}
