use std::{
    env,
    ffi::OsStr,
    fs::File,
    io::{Read, Write},
    path::{Path, PathBuf},
    process::{Command, Output, Stdio},
    sync::mpsc::{self, Receiver},
    thread,
    time::{Duration, Instant},
};

use rustix::fs::{Access, access};

use crate::{
    error::{Error, Result, failed, refused},
    group::{ends, spawning},
    text::plain,
};

/// Attributes are read from here, so no file can name a filter.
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
/// then change what is saved. Orchard is tested with 2.43 and newer.
const OLDEST: (u32, u32) = (2, 43);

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

/// Where the system would find `name` on this `PATH`. If a program gets another `PATH`, Rust starts it by
/// its name only with a fork of the whole Host, which takes many times as long as by its place:
/// <https://github.com/rust-lang/rust/blob/1.95.0/library/std/src/sys/process/unix/unix.rs>. `None`
/// leaves it to the system. That is so for a script, because the system looks on if its interpreter is
/// missing and gives it to `sh` if it names none, and for a folder that depends on where the program starts.
fn place_on(path: &OsStr, name: &str) -> Option<PathBuf> {
    for folder in env::split_paths(path) {
        if !folder.is_absolute() {
            return None;
        }
        let place = folder.join(name);
        if place.is_file() && access(&place, Access::EXEC_OK).is_ok() {
            return is_native(&place).then_some(place);
        }
    }
    None
}

/// Whether it is a program of Linux or of a Mac, and no script.
fn is_native(program: &Path) -> bool {
    let mut first = [0; 4];
    let read = File::open(program).and_then(|mut file| file.read_exact(&mut first));
    let mac = [[0xcf, 0xfa, 0xed, 0xfe], [0xca, 0xfe, 0xba, 0xbe]];
    read.is_ok() && (first == *b"\x7fELF" || mac.contains(&first))
}

/// For what works on files Orchard has already, which ends by itself.
pub(super) const NO_LIMIT: Duration = Duration::from_secs(24 * 60 * 60);

/// How long the last words of a program that ended may take to arrive.
const LAST_WORDS: Duration = Duration::from_secs(5);

/// On a thread of its own, which can be left alone if something never closes its end.
fn read(from: Option<impl Read + Send + 'static>) -> Receiver<Vec<u8>> {
    let (done, all) = mpsc::channel();
    thread::spawn(move || {
        let mut all = Vec::new();
        if let Some(mut from) = from {
            // What a killed program left unsaid is not used.
            let _ = from.read_to_end(&mut all);
        }
        let _ = done.send(all);
    });
    all
}

/// For people. `gh` can warn at length first, and the reason comes last.
pub(super) fn said(stderr: &[u8], limit: usize) -> String {
    let all = String::from_utf8_lossy(stderr);
    let lines = all.lines().filter(|line| !line.starts_with("WARNING: gh"));
    let all = lines.collect::<Vec<_>>().join("\n");
    let all = all.trim();
    let before = all.chars().count().saturating_sub(limit);
    let kept: String = all.chars().skip(before).collect();
    let cut = if before > 0 { "…" } else { "" };
    format!("{cut}{}", plain(kept.as_bytes(), limit))
}

/// Whether git says that the disk is full. It always speaks English here. A name from a project
/// stands in quotes, so none ends a line like this.
fn is_for_room(stderr: &[u8]) -> bool {
    let ends = |line: &str| {
        let line = line.trim_end();
        // The last one is all that it says about the index and about loose objects.
        let ends = [
            "No space left on device",
            "Disk quota exceeded",
            "write error. Out of diskspace",
        ];
        ends.iter().any(|end| line.ends_with(end))
    };
    String::from_utf8_lossy(stderr).lines().any(ends)
}

/// In a group of its own. Nothing of the group is left afterwards, and nothing that left the group
/// can hold this up. `name` is for people.
pub fn output_within(
    name: &str,
    command: Command,
    limit: Duration,
    input: &[u8],
) -> Result<Output> {
    output_while(name, command, limit, input, &|| Ok(()))
}

const LOOK: Duration = Duration::from_millis(50);

/// Also ends as soon as `may_go_on` says no. Its reason is then the error.
fn output_while(
    name: &str,
    mut command: Command,
    limit: Duration,
    input: &[u8],
    may_go_on: &dyn Fn() -> Result<()>,
) -> Result<Output> {
    let until = Instant::now() + limit;
    crate::guard::own::separate(&mut command)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let mut child = spawning(&mut command)?;
    let (mut stdin, input) = (child.stdin.take(), input.to_vec());
    // It may stop reading early. Its exit status says whether that matters.
    thread::spawn(move || stdin.take().map(|mut pipe| pipe.write_all(&input)));
    let (out, err) = (read(child.stdout.take()), read(child.stderr.take()));
    let (ended, wait) = mpsc::channel();
    let id = child.id();
    thread::spawn(move || {
        ends(id);
        ended.send(())
    });
    let (in_time, went_on) = loop {
        let left = until.saturating_duration_since(Instant::now());
        if wait.recv_timeout(left.min(LOOK)).is_ok() {
            break (true, may_go_on());
        }
        let went_on = may_go_on();
        if left.is_zero() || went_on.is_err() {
            break (false, went_on);
        }
    };
    // Its status is not collected yet, so the number is still ours.
    crate::guard::own::force(&child);
    let status = child.wait()?;
    went_on?;
    if !in_time {
        return refused(format!(
            "{name} did not finish within {} seconds",
            limit.as_secs()
        ));
    }
    let until = Instant::now() + LAST_WORDS;
    let all = |from: Receiver<Vec<u8>>| {
        from.recv_timeout(until.saturating_duration_since(Instant::now()))
    };
    match (all(out), all(err)) {
        (Ok(stdout), Ok(stderr)) => Ok(Output {
            status,
            stdout,
            stderr,
        }),
        _ => refused(format!(
            "{name} left something running that does not let go of its output"
        )),
    }
}

pub struct Git {
    command: Command,
    settings: Vec<(String, String)>,
}

impl Git {
    /// `dir` is always a git directory Orchard made, or the owner's own.
    /// It is never the `.git` of a folder a worker has touched.
    pub fn at(dir: &Path) -> Self {
        let path = env::var_os("PATH").unwrap_or_default();
        let mut command = crate::guard::own::named(
            place_on(&path, "git")
                .as_deref()
                .map_or("git".as_ref(), Path::as_os_str),
            "git".as_ref(),
        );
        command
            .env_clear()
            .env("PATH", path)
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
        crate::guard::own::leave_detached(&mut command);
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

    /// For a caller that bounds the output itself.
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

    /// Also ends as soon as `may_go_on` says no.
    pub fn output_while(
        self,
        limit: Duration,
        may_go_on: &dyn Fn() -> Result<()>,
    ) -> Result<Output> {
        output_while("Git", self.command(), limit, b"", may_go_on)
    }

    pub fn run(self, input: &[u8]) -> Result<Vec<u8>> {
        self.run_within(NO_LIMIT, input)
    }

    pub fn run_within(self, limit: Duration, input: &[u8]) -> Result<Vec<u8>> {
        let output = self.output_within(limit, input)?;
        if output.status.success() {
            return Ok(output.stdout);
        }
        let why = format!("git: {}", said(&output.stderr, 500));
        match is_for_room(&output.stderr) {
            true => Err(Error::NoRoom(why)),
            false => failed(why),
        }
    }

    pub fn word(self, input: &[u8]) -> Result<String> {
        Ok(String::from_utf8_lossy(&self.run(input)?).trim().into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_reason_of_a_failure_is_not_cut_off() {
        let warning = format!("WARNING: gh: {}\n", "x".repeat(400));
        let long = format!("{warning}remote: {}\nerror: rejected", "y".repeat(600));
        let said = said(long.as_bytes(), 300);
        assert!(said.starts_with('…') && said.ends_with("error: rejected"));
        assert!(!said.contains("WARNING"), "{said}");
    }

    #[test]
    fn a_full_disk_is_told_from_a_file_with_such_a_name() {
        for full in [
            "fatal: write error: No space left on device\n",
            "error: unable to write file x: Disk quota exceeded\nfatal: it failed",
            "fatal: sha1 file '/x/index.lock' write error. Out of diskspace\n",
        ] {
            assert!(is_for_room(full.as_bytes()), "{full}");
        }
        let named = b"error: invalid path 'No space left on device'\nfatal: it failed";
        assert!(!is_for_room(named));
    }

    #[cfg_attr(on_a_mac_too, doc = "It has other programs to start")]
    #[test]
    fn a_program_is_found_where_the_system_would_find_it() {
        use std::{fs, os::unix::fs::PermissionsExt};
        let dir = tempfile::tempdir().unwrap();
        let at = |name: &str| dir.path().join(name);
        // One without `it`, a folder of that name, a file that nobody may run, two that fit, and a script.
        for folder in ["none", "folder/it", "text", "first", "second", "script"] {
            fs::create_dir_all(at(folder)).unwrap();
        }
        for (file, mode) in [
            ("text/it", 0o644),
            ("first/it", 0o755),
            ("second/it", 0o755),
            ("script/it", 0o755),
        ] {
            let says = if file == "script/it" {
                "#!/gone\n"
            } else {
                "\x7fELF"
            };
            fs::write(at(file), says).unwrap();
            fs::set_permissions(at(file), fs::Permissions::from_mode(mode)).unwrap();
        }
        let on = |folders: &[PathBuf]| place_on(&env::join_paths(folders).unwrap(), "it");
        let all = ["none", "folder", "text", "first", "second"].map(at);
        assert_eq!(on(&all), Some(at("first/it")));
        assert_eq!(on(&all[..3]), None);
        assert_eq!(on(&[at("script"), at("first")]), None);
        // The system would look below the folder that the program starts in.
        assert_eq!(on(&["".into(), at("first")]), None);
        assert_eq!(on(&["bin".into(), at("first")]), None);
        assert_eq!(on(&[at("first"), "bin".into()]), Some(at("first/it")));

        let git = Git::at(dir.path()).command();
        assert!(Path::new(git.get_program()).is_absolute(), "{git:?}");
    }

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

    #[cfg_attr(on_a_mac_too, doc = "What git leaves is found in another way")]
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

    #[cfg_attr(on_a_mac_too, doc = "What git leaves is found in another way")]
    #[test]
    fn nothing_that_is_left_behind_holds_this_up() {
        let sh = |script: &str| {
            let mut command = Command::new("sh");
            command.args(["-c", script]);
            let began = Instant::now();
            let ended = output_within("It", command, Duration::from_secs(2), b"");
            assert!(began.elapsed() < Duration::from_secs(10), "{script}");
            ended.map_err(|error| error.to_string())
        };
        // It closed what it writes to, and goes on.
        let late = sh("exec >&- 2>&-; sleep 60").unwrap_err();
        assert!(late.contains("It did not finish"), "{late}");
        // It ended, and something of it holds the output.
        let ended = sh("sleep 60 & echo $!").unwrap();
        let left = String::from_utf8(ended.stdout).unwrap();
        let left: u32 = left.trim().parse().unwrap();
        while crate::group::runs(left) {
            thread::sleep(Duration::from_millis(20));
        }
    }
}
