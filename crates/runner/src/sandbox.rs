use std::{
    env, fs,
    path::{Path, PathBuf},
    process::{Command, Stdio},
};

use crate::{
    attempt::Attempt,
    error::{Result, failed, refused},
    git::{remove, unique},
    group::spawning,
    leash::{ALONE, AROUND, INSIDE},
    run::{GuardCommand, Launch},
};

const SANDBOX_EXEC: &str = "/usr/bin/sandbox-exec";

/// What to do on a system without a sandbox this crate knows.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Unsandboxed {
    Refuse,
    /// The owner said that checks may run with their full rights on this system.
    OwnerAllows,
}

/// A place to run a project's checks. The code there may have been written by a worker, so it
/// gets no network and can write to its own folders only.
#[derive(Debug, Clone)]
pub struct CheckRoom {
    /// A clean copy of the exact commit, made for this check by [`crate::Project::copy`]. Take
    /// this and the next two from a new [`crate::Attempt`].
    pub copy: PathBuf,
    /// Temporary files. Remove it with the copy.
    pub scratch: PathBuf,
    /// Build output and caches. Only for this check: an earlier one could have put anything here.
    pub output: PathBuf,
    /// Orchard's private folder.
    pub private: PathBuf,
    /// The only readable folders in the owner's home, such as those of a [`crate::Toolbox`].
    pub readable: Vec<PathBuf>,
    /// Lets a check talk to servers on this computer, which tests of a server need. It can then
    /// also reach other local services, so ask the owner. macOS cannot tell a server on this
    /// computer's own address from one on all addresses, so other computers in the same network
    /// can reach a check that listens on all of them while it runs.
    pub loopback: bool,
    /// Both from a [`crate::Toolbox`].
    pub path: String,
    pub env: Vec<(String, String)>,
}

impl CheckRoom {
    /// The command, wrapped so that it runs in this room. Start it with [`crate::Waiting`].
    pub fn wrap(&self, program: &Path, args: &[String], without: Unsandboxed) -> Result<Launch> {
        let (program, args) = match (Path::new(SANDBOX_EXEC).is_file(), without) {
            (true, _) => (SANDBOX_EXEC.into(), self.sandboxed(program, args)?),
            (false, Unsandboxed::OwnerAllows) => (program.into(), args.to_vec()),
            (false, Unsandboxed::Refuse) => {
                return refused(
                    "This system has no sandbox for checks. They would run with all your rights.",
                );
            }
        };
        Ok(Launch {
            program,
            args,
            env: self.environment(),
            folder: self.copy.clone(),
            stdin: None,
        })
    }

    /// Copies downloads the owner prepared for this project into the output folder, in place of
    /// whatever is there. For tools like `uv` that cannot use a cache they may not write to.
    /// `prepared` is laid out like `~/.cache`. Keep it small: it is copied for every check.
    pub fn use_prepared(&self, prepared: &Path) -> Result<()> {
        if fs::canonicalize(&self.output).ok().as_ref() != Some(&self.output) {
            return refused("The output folder is missing or leads elsewhere");
        }
        let new = self.output.join(format!("cache-{}", unique()));
        remove(&new)?;
        let mut command = Command::new("/bin/cp");
        // Shares the blocks on disk where the file system can.
        command.arg(if cfg!(target_os = "macos") {
            "-cR"
        } else {
            "-R"
        });
        command.arg(prepared).arg(&new).env_clear();
        let output = command.stdin(Stdio::null()).stdout(Stdio::null());
        if !spawning(output)?.wait()?.success() {
            return failed("The prepared downloads could not be copied");
        }
        let cache = self.output.join("cache");
        remove(&cache)?;
        Ok(fs::rename(new, cache)?)
    }

    /// The command, wrapped like [`CheckRoom::wrap`] and held by [`crate::leash`], so that nothing
    /// it starts outlives it. `leash` is how to run [`crate::leash::main`], such as
    /// `orchard leash`. Start it as the leader of a new group. To end it early, send SIGTERM to
    /// that group and wait. Any exit code but the command's own means that there is no result.
    pub fn leashed(
        &self,
        attempt: &Attempt,
        leash: &GuardCommand,
        program: &Path,
        args: &[String],
        without: Unsandboxed,
    ) -> Result<Launch> {
        let words = |half: &str, rest: &[&Path], args: &[String]| -> Result<Vec<String>> {
            let mut all = leash.args.clone();
            all.push(half.into());
            for path in rest {
                match path.to_str() {
                    Some(path) => all.push(path.into()),
                    None => return refused("Every path must be plain text"),
                }
            }
            all.extend_from_slice(args);
            Ok(all)
        };
        let has_sandbox = Path::new(SANDBOX_EXEC).is_file();
        let (inside, half) = match has_sandbox {
            true => {
                let mut room = self.clone();
                // It starts in the sandbox too, and is the only file there of its folder.
                room.readable.push(leash.program.canonicalize()?);
                let args = words(INSIDE, &[&self.private, program], args)?;
                (
                    room.wrap(&room.readable[self.readable.len()], &args, without)?,
                    AROUND,
                )
            }
            false => (self.wrap(program, args, without)?, ALONE),
        };
        Ok(Launch {
            program: leash.program.clone(),
            args: words(half, &[&attempt.record(), &inside.program], &inside.args)?,
            ..inside
        })
    }

    fn sandboxed(&self, program: &Path, args: &[String]) -> Result<Vec<String>> {
        for own in [&self.copy, &self.scratch, &self.output] {
            if own.starts_with(&self.private) || self.private.starts_with(own) {
                return refused("A check's folders and Orchard's private folder must be apart");
            }
        }
        let home = env::home_dir().unwrap_or_else(|| "/Users".into());
        let mut wrapped = Vec::new();
        let mut name = |key: String, path: &Path| -> Result<()> {
            // The sandbox compares real paths, so a link would silently match nothing.
            let real = fs::canonicalize(path).ok();
            match (real.as_deref() == Some(path), path.to_str()) {
                (true, Some(path)) => {
                    wrapped.extend(["-D".into(), format!("{key}={path}")]);
                    Ok(())
                }
                _ => refused(format!("{} is missing or leads elsewhere", path.display())),
            }
        };
        name("HOME".into(), &fs::canonicalize(home)?)?;
        name("PRIVATE".into(), &self.private)?;
        name("COPY".into(), &self.copy)?;
        name("SCRATCH".into(), &self.scratch)?;
        name("OUTPUT".into(), &self.output)?;
        for (n, path) in self.readable.iter().enumerate() {
            name(format!("READ{n}"), path)?;
        }
        // Tools look up every folder on the way to a file. They learn nothing else about these.
        let mut above: Vec<&Path> = [&self.copy, &self.scratch, &self.output]
            .into_iter()
            .chain(&self.readable)
            .flat_map(|path| path.ancestors().skip(1))
            .collect();
        above.sort_unstable();
        above.dedup();
        for (n, path) in above.iter().enumerate() {
            name(format!("ABOVE{n}"), path)?;
        }
        wrapped.extend(["-p".into(), self.profile(above.len())]);
        wrapped.push(program.to_string_lossy().into_owned());
        wrapped.extend_from_slice(args);
        Ok(wrapped)
    }

    /// The last rule that matches wins. Paths are parameters, so none can add a rule.
    fn profile(&self, above: usize) -> String {
        let mut profile = String::from(PROFILE);
        for n in 0..self.readable.len() {
            profile.push_str(&format!(
                "(allow file-read* (subpath (param \"READ{n}\")))\n"
            ));
        }
        for n in 0..above {
            profile.push_str(&format!(
                "(allow file-read-metadata (literal (param \"ABOVE{n}\")))\n"
            ));
        }
        profile.push_str(OWN_FOLDERS);
        if self.loopback {
            profile.push_str(LOOPBACK);
        }
        profile.push_str(PRIVATE);
        profile
    }

    fn environment(&self) -> Vec<(String, String)> {
        let text = |path: &Path| path.to_string_lossy().into_owned();
        let mut list: Vec<(String, String)> = ["HOME", "USER", "LOGNAME"]
            .iter()
            .filter_map(|key| Some(((*key).to_owned(), env::var(key).ok()?)))
            .collect();
        let own = [
            ("PATH", self.path.clone()),
            ("LANG", "en_US.UTF-8".into()),
            ("TMPDIR", text(&self.scratch)),
            ("CI", "true".into()),
            // Without a home of its own, dotnet does not start.
            ("DOTNET_CLI_HOME", text(&self.scratch)),
            ("GIT_CONFIG_GLOBAL", "/dev/null".into()),
            // Homebrew's git has its own in a closed folder, and stops when it cannot read them.
            ("GIT_CONFIG_NOSYSTEM", "1".into()),
            ("CARGO_TARGET_DIR", text(&self.output.join("cargo"))),
            ("CARGO_NET_OFFLINE", "true".into()),
            ("npm_config_offline", "true".into()),
            ("npm_config_logs_max", "0".into()),
            ("npm_config_update_notifier", "false".into()),
            ("XDG_CACHE_HOME", text(&self.output.join("cache"))),
            ("XDG_CONFIG_HOME", text(&self.output.join("config"))),
        ];
        list.extend(own.map(|(k, v)| (k.to_owned(), v)));
        // These look in the owner's home folder instead of `XDG_CACHE_HOME`. It is closed.
        let caches = [
            ("BUN_INSTALL_CACHE_DIR", "bun"),
            ("GOCACHE", "go-build"),
            ("GOMODCACHE", "go/mod"),
            ("NUGET_PACKAGES", "nuget"),
        ];
        let cache = self.output.join("cache");
        list.extend(caches.map(|(key, name)| (key.to_owned(), text(&cache.join(name)))));
        list.extend(self.env.iter().cloned());
        list
    }
}

const PROFILE: &str = r#"(version 1)
(deny default)
(allow process-exec process-fork)
; The leash tries every process there is. Each refusal would fill the owner's system log.
(deny signal (with no-log))
(allow process-info* signal (target same-sandbox))
(allow sysctl-read)
(allow system-socket (require-all (socket-domain AF_SYSTEM) (socket-protocol 2)))
(allow mach-lookup
  (global-name "com.apple.system.opendirectoryd.libinfo")
  (global-name "com.apple.system.opendirectoryd.membership")
  (global-name "com.apple.bsd.dirhelper"))
(allow file-read*)
; Files of people and of other programs. Not even their names or sizes.
(deny file-read* (subpath (param "HOME")) (subpath "/Users") (subpath "/Volumes")
  (subpath "/private/tmp") (subpath "/private/var/tmp") (subpath "/private/var/folders"))
; Settings and data of servers that Homebrew installed.
(deny file-read* (subpath "/opt/homebrew/etc") (subpath "/opt/homebrew/var")
  (subpath "/usr/local/etc") (subpath "/usr/local/var"))
; No terminals: one of them may be where the owner types a password.
(deny file-read* (subpath "/dev"))
(allow file-read-metadata (literal "/dev") (subpath "/dev/fd"))
(allow file-ioctl file-write-data file-read* (literal "/dev/null") (literal "/dev/zero")
  (literal "/dev/random") (literal "/dev/urandom") (literal "/dev/dtracehelper")
  (regex #"^/dev/fd/"))
; Apple's shims for git and cc look up the real tool here. Without it each start takes a second.
; Never writable: a changed entry would make the owner's own git start another program.
(allow file-read* (regex #"^/private/var/folders/[^/]+/[^/]+/T/xcrun_db$"))
"#;

const OWN_FOLDERS: &str = r#"(allow file-read* file-write*
  (subpath (param "COPY")) (subpath (param "SCRATCH")) (subpath (param "OUTPUT")))
; The folders themselves stay where they are. The Host writes into them between checks, and a
; link in their place would lead it elsewhere.
(deny file-write-unlink file-write-create
  (literal (param "COPY")) (literal (param "SCRATCH")) (literal (param "OUTPUT")))
; Either can make a file that nobody may delete.
(deny file-write-flags file-write-acl)
"#;

/// Comes last, so nothing above can open it.
const PRIVATE: &str = r#"(deny file-read* file-write* (subpath (param "PRIVATE")))
"#;

const LOOPBACK: &str = r#"(allow network-bind network-inbound (local ip "localhost:*"))
(allow network-outbound (remote ip "localhost:*"))
"#;
