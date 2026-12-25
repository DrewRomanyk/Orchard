//! What comes with macOS: `sandbox-exec` and a profile of rules.

use std::{
    env, fs,
    path::{Path, PathBuf},
};

use super::{CheckRoom, Network, Sandbox, text};
use crate::{
    error::{Result, refused},
    run::GuardCommand,
};

const SANDBOX_EXEC: &str = "/usr/bin/sandbox-exec";

/// The same everywhere.
pub(super) type How = ();

pub(super) fn try_out(private: &Path) -> Result<Sandbox> {
    match Path::new(SANDBOX_EXEC).is_file() {
        true => Ok(Sandbox {
            program: SANDBOX_EXEC.into(),
            notice: None,
            private: private.into(),
            how: (),
        }),
        false => refused("Checks cannot run: this system has no sandbox for them."),
    }
}

/// The program that builds the sandbox, and its arguments.
pub(super) fn command(
    room: &CheckRoom,
    program: &Path,
    args: &[String],
    _leashed: bool,
) -> Result<(PathBuf, Vec<String>)> {
    Ok((room.sandbox.program.clone(), room.sandboxed(program, args)?))
}

/// The inner half finds out by itself whether it is in the sandbox.
pub(super) fn facts(_room: &CheckRoom) -> Result<Vec<String>> {
    Ok(Vec::new())
}

pub(super) fn try_agent(_: &Sandbox, _: &GuardCommand) -> Result<()> {
    refused(NEEDS_LINUX)
}

pub(super) fn try_tool(_: &Sandbox, _: &GuardCommand) -> Result<()> {
    refused(NEEDS_LINUX)
}

pub(super) fn tool_command(_: &Sandbox, _: &Path) -> (PathBuf, Vec<PathBuf>) {
    // Nobody gets this far, because the try before it always refuses.
    ("/usr/bin/false".into(), Vec::new())
}

const NEEDS_LINUX: &str = "that needs Linux with bubblewrap.";

pub(super) fn agent_command(
    _: &[(&'static str, &Path)],
    _: &Path,
    _: &Sandbox,
    _: &Path,
) -> Result<(PathBuf, Vec<PathBuf>, Ids)> {
    refused(NEEDS_LINUX)
}

/// Each path with the disk and the number on it.
pub(crate) type Ids = Vec<(PathBuf, (u64, u64))>;

impl CheckRoom {
    fn sandboxed(&self, program: &Path, args: &[String]) -> Result<Vec<String>> {
        let home = env::home_dir().unwrap_or_else(|| "/Users".into());
        let mut wrapped = Vec::new();
        let mut name = |key: String, path: &Path| -> Result<()> {
            wrapped.extend(["-D".into(), format!("{key}={}", text(path)?)]);
            Ok(())
        };
        name("HOME".into(), &fs::canonicalize(home)?)?;
        name("PRIVATE".into(), &self.sandbox.private)?;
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
        match self.network {
            Network::Closed => {}
            Network::Loopback => profile.push_str(&local("ip", "*")),
            Network::Port(port) => profile.push_str(&local("tcp", &port.to_string())),
        }
        profile.push_str(PRIVATE);
        profile
    }
}

const PROFILE: &str = r#"(version 1)
(deny default)
(allow process-exec process-fork)
; The leash tries every process there is. Each refusal would fill the owner's system log.
(deny signal (with no-log))
; Which programs run and where they are connected. The default does not refuse all of it: without
; this line lsof sees both. A rule for others alone leaves out those of the same process group.
(deny process-info*)
(allow process-info* signal (target same-sandbox))
(allow sysctl-read)
(allow system-socket (require-all (socket-domain AF_SYSTEM) (socket-protocol 2)))
(allow mach-lookup (global-name "com.apple.system.opendirectoryd.libinfo"))
; Not opendirectoryd.membership and not com.apple.bsd.dirhelper. With either, macOS can name the
; owner's temporary folder. mktemp prefers that one to TMPDIR and then fails, because it is closed.
; Apple's shims for git and cc keep their cache in TMPDIR too, so the first direct start of one in
; a check takes seconds.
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

/// `localhost` also covers listening on all addresses. There is no word for this computer only.
fn local(kind: &str, port: &str) -> String {
    format!(
        "(allow network-bind network-inbound (local {kind} \"localhost:{port}\"))
(allow network-outbound (remote {kind} \"localhost:{port}\"))
"
    )
}
