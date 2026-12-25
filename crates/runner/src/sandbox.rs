use std::{
    env, fs,
    io::ErrorKind,
    path::{Path, PathBuf},
    process::{Command, Stdio},
};

use crate::{
    attempt::Attempt,
    error::{Result, failed, refused},
    git::{remove, unique},
    group::spawning,
    leash::{AROUND, INSIDE},
    run::{GuardCommand, Launch},
};

#[cfg(target_os = "linux")]
mod filter;
#[cfg(target_os = "linux")]
mod linux;
#[cfg(not(target_os = "linux"))]
mod mac;
#[cfg(target_os = "linux")]
use linux as system;
#[cfg(target_os = "linux")]
pub(crate) use linux::{Id, SERVERS, SETTINGS, SYSTEM, id};
#[cfg(not(target_os = "linux"))]
use mac as system;
pub(crate) use system::Ids;

/// What keeps checks apart on this computer. There is only one that was tried, and a
/// [`CheckRoom`] is built exactly like it. So its notice is always about the same sandbox.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Sandbox {
    /// The program that builds it.
    pub program: PathBuf,
    /// What it cannot promise here. Show it with every result.
    pub notice: Option<&'static str>,
    /// Orchard's private folder.
    private: PathBuf,
    how: system::How,
}

impl Sandbox {
    /// Starts a program in it, and refuses with the reason and the next step if that does not
    /// work. Checks never run without it. `private` is Orchard's private folder, which no check
    /// can read.
    pub fn try_out(private: &Path) -> Result<Self> {
        // Before anything is written there or compared with it.
        real(private)?;
        system::try_out(private)
    }

    /// See [`crate::AgentRoom::try_out`].
    pub(crate) fn for_agents(private: &Path, helper: &GuardCommand) -> Result<Self> {
        let what = "Orchard cannot give an agent a closed room";
        Self::that(private, what, |sandbox| system::try_agent(sandbox, helper))
    }

    /// See [`crate::OnlyGateway::try_out`].
    pub(crate) fn for_tools(private: &Path, helper: &GuardCommand) -> Result<Self> {
        let what = "Orchard cannot give a tool a network of its own";
        Self::that(private, what, |sandbox| system::try_tool(sandbox, helper))
    }

    fn that(private: &Path, what: &str, works: impl Fn(&Self) -> Result<()>) -> Result<Self> {
        let tried = Self::try_out(private).and_then(|sandbox| {
            works(&sandbox)?;
            Ok(sandbox)
        });
        tried.or_else(|error| {
            let why = error.to_string();
            let why = why.strip_prefix("Checks cannot run: ").unwrap_or(&why);
            refused(format!("{what}: {why}"))
        })
    }

    /// Bubblewrap with everything up to the program in a network of its own.
    pub(crate) fn around_tool(&self, folder: &Path) -> Result<(PathBuf, Vec<String>)> {
        let (program, args) = system::tool_command(self, folder);
        let args: Result<_> = args.iter().map(|path| text(path)).collect();
        Ok((program, args?))
    }

    /// Bubblewrap with everything up to the program in the room. Each of `shown` is there at its
    /// own path, from the outside in, and the last part says what it was. `door` is where the socket
    /// of its way out is.
    pub(crate) fn around_agent(
        &self,
        shown: &[(&'static str, &Path)],
        door: &Path,
        folder: &Path,
    ) -> Result<(PathBuf, Vec<String>, Ids)> {
        let (program, args, ids) = system::agent_command(shown, door, self, folder)?;
        let args: Result<_> = args.iter().map(|path| text(path)).collect();
        Ok((program, args?, ids))
    }
}

/// Always there, whatever languages the owner installed.
const LANGUAGE: &str = match cfg!(target_os = "macos") {
    true => "en_US.UTF-8",
    false => "C.UTF-8",
};

/// What a room can reach. Never the internet.
///
/// On Linux all three are the same, see [`CheckRoom::LOOPBACK_OPENS`]. There every room has a
/// network of its own, with only the servers in it that it started itself.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Network {
    Closed,
    /// Every server on this computer, which tests of a server need. So it also reaches other
    /// local services. Ask the owner.
    Loopback,
    /// Only this TCP port of this computer, to listen and to connect. For a server that the owner
    /// opens in a browser. See [`crate::Attempt::who_listens`], and on Linux `WayIn`.
    ///
    /// macOS cannot tell a server on this computer's own address from one on all addresses. So here
    /// and with `Loopback`, other computers in the same network can reach one that listens on all.
    Port(u16),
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
    pub sandbox: Sandbox,
    /// The only readable folders in the owner's home, such as those of a [`crate::Toolbox`]. All of
    /// them must be there.
    pub readable: Vec<PathBuf>,
    /// The `files` of a [`crate::Toolbox`]. One that is gone by now is left out.
    pub files: Vec<PathBuf>,
    pub network: Network,
    /// Both from a [`crate::Toolbox`].
    pub path: String,
    pub env: Vec<(String, String)>,
}

impl CheckRoom {
    /// Whether [`Network::Loopback`] opens anything on this system. Where it does not, tell the owner.
    pub const LOOPBACK_OPENS: bool = cfg!(not(target_os = "linux"));

    /// The command, wrapped so that it runs in this room. Start it with [`crate::Waiting`].
    ///
    /// **Not for a check.** On Linux only [`CheckRoom::leashed`] looks at the folders again once
    /// they are in their place. Without it, something that exchanges one of them for a link in
    /// between chooses what the command sees there. On macOS nothing ends what the command leaves
    /// running.
    pub fn wrap(&self, program: &Path, args: &[String]) -> Result<Launch> {
        self.looked_at()?.inside(program, args, false)
    }

    /// The same room with only what is there now, and all of it in `readable`. Comes before
    /// anything is compared, because a link has another name than what it leads to.
    fn looked_at(&self) -> Result<Self> {
        let own = [&self.copy, &self.scratch, &self.output];
        for path in own.into_iter().chain(&self.readable) {
            real(path)?;
        }
        real(&self.sandbox.private)?;
        let mut room = self.clone();
        room.readable.extend(still_there(&self.files)?);
        room.files.clear();
        Ok(room)
    }

    /// Only for a room that was [`CheckRoom::looked_at`].
    fn inside(&self, program: &Path, args: &[String], leashed: bool) -> Result<Launch> {
        let private = &self.sandbox.private;
        let own = [&self.copy, &self.scratch, &self.output];
        for own in own {
            if own.starts_with(private) || private.starts_with(own) {
                return refused("A check's folders and Orchard's private folder must be apart");
            }
        }
        let (program, args) = system::command(self, program, args, leashed)?;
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
    ) -> Result<Launch> {
        let words = |half: &str, rest: &[String], args: &[String]| {
            let own = leash.args.iter().cloned().chain([half.to_owned()]);
            own.chain(rest.iter().chain(args).cloned()).collect()
        };
        let mut room = self.looked_at()?;
        // It starts in the sandbox too, and is the only file there of its folder.
        let own = leash.program.canonicalize()?;
        room.readable.push(own.clone());
        let mut rest = vec![text(&self.sandbox.private)?];
        rest.extend(system::facts(&room)?);
        rest.push(text(program)?);
        let args: Vec<String> = words(INSIDE, &rest, args);
        let inside = room.inside(&own, &args, true)?;
        // The first process of a container has the number that otherwise means that an orphan was
        // given to the system.
        let host = std::process::id().to_string();
        let rest = [text(&attempt.record())?, host, text(&inside.program)?];
        Ok(Launch {
            program: leash.program.clone(),
            args: words(AROUND, &rest, &inside.args),
            ..inside
        })
    }

    fn environment(&self) -> Vec<(String, String)> {
        let text = |path: &Path| path.to_string_lossy().into_owned();
        let mut list: Vec<(String, String)> = ["HOME", "USER", "LOGNAME"]
            .iter()
            .filter_map(|key| Some(((*key).to_owned(), env::var(key).ok()?)))
            .collect();
        let own = [
            ("PATH", self.path.clone()),
            ("LANG", LANGUAGE.into()),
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

pub(crate) fn text(path: &Path) -> Result<String> {
    match path.to_str() {
        Some(path) => Ok(path.into()),
        None => refused("Every path must be plain text"),
    }
}

/// A sandbox works with real paths. A link could match nothing, or lead elsewhere later.
pub(crate) fn real(path: &Path) -> Result<()> {
    match fs::canonicalize(path).is_ok_and(|real| real == path) {
        true => Ok(()),
        false => leads_elsewhere(path),
    }
}

/// Tools delete single files of their caches at any time, such as those that a database has only
/// while it is open. What is gone shows nothing to anyone. A link in its place is not gone, wherever
/// it leads. Never for a folder: without a whole tool, a check would seem to fail by itself.
pub(crate) fn still_there(files: &[PathBuf]) -> Result<Vec<PathBuf>> {
    let mut there = Vec::new();
    for path in files {
        match (real(path), fs::symlink_metadata(path)) {
            (Ok(()), _) => there.push(path.clone()),
            (Err(_), Err(why)) if why.kind() == ErrorKind::NotFound => {}
            (Err(why), _) => return Err(why),
        }
    }
    Ok(there)
}

fn leads_elsewhere<T>(path: &Path) -> Result<T> {
    refused(format!("{} is missing or leads elsewhere", path.display()))
}
