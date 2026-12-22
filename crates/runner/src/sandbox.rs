use std::{
    env, fs,
    path::{Path, PathBuf},
};

use crate::{
    error::{Result, refused},
    run::Launch,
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
    /// A clean copy of the exact commit, made for this check by [`crate::Project::copy`].
    pub copy: PathBuf,
    /// Temporary files. Remove it with the copy.
    pub scratch: PathBuf,
    /// Build output. Keep it between checks of one phase to save time. An earlier check can
    /// change what a later one finds here, so never share it between phases.
    pub output: PathBuf,
    /// Orchard's private folder.
    pub private: PathBuf,
    /// The only readable folders in the owner's home, such as [`toolchains`].
    pub readable: Vec<PathBuf>,
    /// Lets a check talk to servers on this computer, which tests of a server need. It can then
    /// also reach other local services, so ask the owner.
    pub loopback: bool,
    pub path: String,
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

    fn sandboxed(&self, program: &Path, args: &[String]) -> Result<Vec<String>> {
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
        wrapped.extend(["-p".into(), self.profile()]);
        wrapped.push(program.to_string_lossy().into_owned());
        wrapped.extend_from_slice(args);
        Ok(wrapped)
    }

    /// The last rule that matches wins. Paths are parameters, so none can add a rule.
    fn profile(&self) -> String {
        let mut profile = String::from(PROFILE);
        for n in 0..self.readable.len() {
            profile.push_str(&format!(
                "(allow file-read* (subpath (param \"READ{n}\")))\n"
            ));
        }
        profile.push_str(OWN_FOLDERS);
        if self.loopback {
            profile.push_str(LOOPBACK);
        }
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
            ("GIT_CONFIG_GLOBAL", "/dev/null".into()),
            ("CARGO_TARGET_DIR", text(&self.output.join("cargo"))),
            ("CARGO_NET_OFFLINE", "true".into()),
            ("npm_config_offline", "true".into()),
            ("npm_config_logs_max", "0".into()),
            ("npm_config_update_notifier", "false".into()),
            ("XDG_CACHE_HOME", text(&self.output.join("cache"))),
            ("XDG_CONFIG_HOME", text(&self.output.join("config"))),
        ];
        list.extend(own.map(|(k, v)| (k.to_owned(), v)));
        list
    }
}

/// Where Rust, Node and Python tools and their downloads usually are, as far as they exist here.
/// Leaves out files beside them that hold logins, such as `~/.cargo/credentials.toml`.
pub fn toolchains(home: &Path) -> Vec<PathBuf> {
    [
        ".cargo/bin",
        ".cargo/registry",
        ".cargo/git",
        ".rustup",
        ".local/share/mise",
        ".local/share/uv",
        ".local/share/pnpm",
        ".npm/_cacache",
        "Library/pnpm",
        "Library/Caches/ms-playwright",
    ]
    .iter()
    .filter_map(|name| fs::canonicalize(home.join(name)).ok())
    .collect()
}

const PROFILE: &str = r#"(version 1)
(deny default)
(allow process-exec process-fork)
(allow process-info* signal (target same-sandbox))
(allow sysctl-read)
(allow pseudo-tty)
(allow ipc-posix-sem ipc-posix-shm)
(allow system-socket (require-all (socket-domain AF_SYSTEM) (socket-protocol 2)))
(allow mach-lookup
  (global-name "com.apple.system.opendirectoryd.libinfo")
  (global-name "com.apple.system.opendirectoryd.membership")
  (global-name "com.apple.system.notification_center")
  (global-name "com.apple.system.logger")
  (global-name "com.apple.bsd.dirhelper")
  (global-name "com.apple.SystemConfiguration.configd")
  (global-name "com.apple.logd"))
(allow file-read-metadata)
(allow file-read*)
(deny file-read* (subpath (param "HOME")) (subpath "/Users") (subpath "/Volumes"))
(deny file-read* (subpath "/private/tmp") (subpath "/private/var/folders"))
(allow file-read-metadata)
; Apple's shims for git and cc look up the real tool here. Without it each start takes a second.
; Never writable: a changed entry would make the owner's own git start another program.
(allow file-read* (regex #"^/private/var/folders/[^/]+/[^/]+/T/xcrun_db$"))
(allow file-ioctl file-write-data file-read* (literal "/dev/null") (literal "/dev/zero")
  (literal "/dev/random") (literal "/dev/urandom") (literal "/dev/dtracehelper")
  (literal "/dev/tty") (literal "/dev/ptmx") (regex #"^/dev/ttys[0-9]+$") (regex #"^/dev/fd/"))
"#;

const OWN_FOLDERS: &str = r#"(deny file-read* file-write* (subpath (param "PRIVATE")))
(allow file-read* file-write*
  (subpath (param "COPY")) (subpath (param "SCRATCH")) (subpath (param "OUTPUT")))
"#;

const LOOPBACK: &str = r#"(allow network-bind network-inbound (local ip "localhost:*"))
(allow network-outbound (remote ip "localhost:*"))
"#;
