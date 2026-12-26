//! What a project pins, for a closed room. An ordinary run may read every tool of the owner. In a
//! room, what the agent prints can end up on somebody else's server. So this names one folder for
//! each version and nothing around it.

use std::{
    collections::{BTreeMap, BTreeSet},
    env::consts::{ARCH, OS},
    fs::{self, File},
    io::Read,
    iter,
    os::unix::fs::{DirBuilderExt, PermissionsExt, symlink},
    path::{Path, PathBuf},
};

use crate::{
    error::Result,
    git::{Commit, Project},
    pins::{Absent, Files, Pin, Pins, WhyAbsent, plain_name, said, said_as},
    toolbox::{INSTALLS, mise_ignores, mise_itself, mise_on, mise_trust, moved, unpacked},
};

/// `uv` keeps its Pythons here, and mise can link to them.
const PYTHONS: &str = ".local/share/uv/python";

/// Settings of the owner that programs keep beside themselves, for every project. They can hold a
/// sign-in to a private registry. A folder is one whose files all count.
const SETTINGS: [&str; 9] = [
    "etc/npmrc",
    "lib/node_modules/npm/npmrc",
    "pip.conf",
    ".condarc",
    "etc/gitconfig",
    "conf/settings.xml",
    "gradle.properties",
    "init.d",
    "go.env",
];

/// The start of the sandbox of an agent's command takes a program with this name from the `PATH` of
/// that command, and runs it outside. See `docs/decisions/008-runner-contract.md`.
const BUILDS_ROOMS: &str = "bwrap";

/// The second one looks for its settings in the home folder too, and ends if it may not. In a room that
/// folder is not the owner's, and a runner can keep it closed. So it gets none, and those of the project
/// count. The first one starts the second, and not from `PATH`.
const WITHOUT_HOME: [&str; 2] = ["cargo-fmt", "rustfmt"];

/// Fewer than the runner contract takes.
const MOST: usize = 90;

/// All paths are real ones. Read before the agent starts, so a pin that it writes opens nothing.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Pinned {
    /// One folder for each version, and mise's own program if there is any.
    pub readable: Vec<PathBuf>,
    /// Files and folders in there that are empty in the room.
    pub emptied: Vec<PathBuf>,
    /// The name of each program and where it is. See [`Pinned::link`].
    pub programs: BTreeMap<String, PathBuf>,
    /// Only for the agent's commands, because mise then runs what a worker may have written.
    pub env: Vec<(String, String)>,
    /// With their real versions, such as `node 22.23.4`. `None` as in [`Absent::name`].
    pub there: Vec<Option<String>>,
    pub absent: Vec<Absent>,
    /// Folders further down with pins of their own, which are not there. `None` as above.
    pub below: Vec<Option<String>>,
    /// Nobody could read the commit that the task began from, so nothing is there.
    pub unknown: bool,
    /// `mise exec` works in the room.
    pub has_mise: bool,
}

/// One version of a program.
struct Version {
    folder: PathBuf,
    programs: BTreeMap<String, PathBuf>,
    /// Main programs that are not usable, without which the others still are.
    broken: Vec<&'static str>,
    name: String,
}

type Found = std::result::Result<Version, WhyAbsent>;

/// Where this computer keeps its programs.
struct Computer<'a> {
    /// Orchard's own.
    path: &'a str,
    home: &'a Path,
    rustup: PathBuf,
}

impl Pinned {
    /// `owners` is the commit of the owner that the task began from. Only what that pins opens
    /// anything, or else a worker writes a pin and the next one reads whatever it leads to. `now` is
    /// what the worker starts with in its `folder`. `strange` means that somebody else can have
    /// written what is in there.
    #[must_use]
    pub fn of(
        (path, home): (&str, &Path),
        (copy, owners, now): (&Project, Option<&Commit>, &Commit),
        (folder, scratch): (&Path, &Path),
        strange: bool,
    ) -> Self {
        let files = |commit: &Commit| Files::at(&copy.names_at(commit)?);
        let owners = owners.and_then(|commit| files(commit).ok());
        let now = files(now).unwrap_or_default();
        let rustup = moved("RUSTUP_HOME", ".rustup", home);
        let computer = Computer {
            path,
            home,
            rustup: rustup.map_or_else(|| home.join(".rustup"), Into::into),
        };
        computer.look(owners.as_ref(), &now, (folder, scratch), strange)
    }

    /// Writes a new folder with one link for each program, for the `PATH` of the agent's commands.
    /// The project chooses what lies in a folder of a version, and the owner can add to it at any
    /// time. In here are only the names that Orchard looked at before the start.
    pub fn link(&self, folder: &Path) -> Result<()> {
        let above = folder.parent().unwrap_or(folder);
        fs::DirBuilder::new()
            .recursive(true)
            .mode(0o700)
            .create(above)?;
        crate::git::remove(folder)?;
        fs::DirBuilder::new().mode(0o700).create(folder)?;
        for (name, program) in &self.programs {
            if !WITHOUT_HOME.contains(&&**name) {
                symlink(program, folder.join(name))?;
                continue;
            }
            let program = program.to_string_lossy().replace('\'', r"'\''");
            let script = format!("#!/bin/sh\nHOME=/nowhere exec '{program}' \"$@\"\n");
            let file = folder.join(name);
            fs::write(&file, script)?;
            fs::set_permissions(&file, fs::Permissions::from_mode(0o700))?;
        }
        Ok(())
    }

    fn take(&mut self, pin: &Pin, found: impl Fn(&str) -> Found) {
        let tool = &*pin.tool;
        let absent = |name, why| Absent { name, why };
        for asked in &pin.versions {
            let Some(version) = &asked.version else {
                let name = said(tool, &asked.said).or_else(|| said(tool, ""));
                self.absent.push(absent(name, WhyAbsent::Form));
                continue;
            };
            let its = match found(version) {
                Ok(its) if self.readable.contains(&its.folder) => continue,
                Ok(_) if self.readable.len() >= MOST => Err(WhyAbsent::TooMany),
                its => its,
            };
            let its = match its {
                Ok(its) => its,
                Err(why) => {
                    let name = said_as(tool, version, &asked.said);
                    self.absent.push(absent(name, why));
                    continue;
                }
            };
            let name = said(tool, &its.name);
            let parts = pin.parts.iter().filter(|_| tool == "rust");
            let parts = parts.filter(|part| !has_component(&its.folder, part));
            for part in its.broken.iter().copied().chain(parts.map(String::as_str)) {
                let of = said(part, "").zip(name.as_ref());
                let of = of.map(|(part, name)| format!("{part} of {name}"));
                self.absent.push(absent(of, WhyAbsent::Part));
            }
            self.there
                .push(said_as(tool, &its.name, &asked.said).or(name));
            self.emptied.extend(settings(&its));
            self.readable.push(its.folder);
            for (name, program) in its.programs {
                self.programs.entry(name).or_insert(program);
            }
        }
    }

    /// Only its file. It starts what the project pins, and most projects name it in their commands.
    fn add_mise(&mut self, computer: &Computer<'_>) {
        self.has_mise = mise_on(computer.path).is_some_and(|mise| mise.starts_with("/usr"));
        let own = mise_itself(computer.path, computer.home);
        if let Some(file) = own.filter(|file| fits(file)) {
            self.programs.entry("mise".into()).or_insert(file.clone());
            self.readable.push(file);
            self.has_mise = true;
        }
    }

    /// In a room mise finds none of its own folders and would try to install everything anew. So it
    /// leaves the tools to `PATH`, where the pinned ones come first.
    fn settle_mise(&mut self, scratch: &Path) {
        const STATE: &str = "MISE_STATE_DIR";
        if self.env.iter().all(|(name, _)| name != STATE) {
            let state = scratch.join("mise").to_string_lossy().into_owned();
            self.env.push((STATE.into(), state));
        }
        self.env.extend([
            ("MISE_AUTO_INSTALL".into(), "false".into()),
            // Every other one is off then, also what the agent pins during the run.
            (
                "MISE_ENABLE_TOOLS".into(),
                "orchard-finds-them-in-path".into(),
            ),
        ]);
    }
}

impl Computer<'_> {
    fn look(
        &self,
        owners: Option<&Files>,
        now: &Files,
        (folder, scratch): (&Path, &Path),
        strange: bool,
    ) -> Pinned {
        let nothing = Files::default();
        let mut pinned = Pinned {
            unknown: owners.is_none(),
            ..Pinned::default()
        };
        let owners = owners.unwrap_or(&nothing);
        let (pins, now) = (Pins::of(owners), Pins::of(now));
        pinned.absent = changed(&pins, &now);
        pinned.absent.extend(pins.closed.map(|file| Absent {
            name: Some(file.into()),
            why: WhyAbsent::Form,
        }));
        pinned.below = owners
            .below
            .iter()
            .map(|folder| said_folder(folder))
            .collect();
        for pin in &pins.tools {
            pinned.take(pin, |version| match &*pin.tool {
                "rust" => self.toolchain(version),
                tool => self.installed(tool, version),
            });
        }
        if !pinned.readable.is_empty() {
            pinned.add_mise(self);
        }
        if pinned.has_mise {
            pinned.env = match strange {
                true => mise_ignores(folder).into(),
                false => mise_trust(folder, scratch),
            };
            pinned.settle_mise(scratch);
        }
        pinned
    }

    /// Only a folder that is exactly one version: of this tool in mise's own place, or one of `uv`'s
    /// Pythons. Not Homebrew's, whose programs need the libraries of others. Nor `uv`'s tools, which
    /// run with a Python from elsewhere.
    fn installed(&self, tool: &str, version: &str) -> Found {
        let real = |path: PathBuf| fs::canonicalize(path).ok();
        let all = self.home.join(INSTALLS);
        let its = all.join(tool);
        let folder = real(its.join(version)).ok_or(WhyAbsent::NotInstalled)?;
        // A link in the place of the tool's own folder would lead anywhere.
        let its = real(its).filter(|its| its.parent() == real(all).as_deref());
        let known = [its, real(self.home.join(PYTHONS))];
        let around = folder.parent().filter(|_| fits(&folder));
        if around.is_none() || !known.iter().any(|one| one.as_deref() == around) {
            return Err(WhyAbsent::LeadsOut);
        }
        if ["conda-meta", "condabin"]
            .iter()
            .any(|name| folder.join(name).exists())
        {
            return Err(WhyAbsent::Conda);
        }
        let programs = real(folder.join("bin")).unwrap_or_else(|| {
            let only = unpacked(folder.clone());
            real(only.join("bin")).unwrap_or(only)
        });
        usable(tool, folder, &programs)
    }

    /// The home folder in a room is another one, so rustup would find nothing there. Its programs for
    /// one version work without it.
    fn toolchain(&self, version: &str) -> Found {
        let all = fs::canonicalize(self.rustup.join("toolchains"));
        let all = all.map_err(|_| WhyAbsent::NotInstalled)?;
        for name in self.names_of_rust(version) {
            for folder in [name.clone(), format!("{name}-{}", platform())] {
                let Ok(folder) = fs::canonicalize(all.join(folder)) else {
                    continue;
                };
                // One that the owner linked in can be a folder of their own work.
                if folder.parent() != Some(&all) {
                    return Err(WhyAbsent::LeadsOut);
                }
                let programs = fs::canonicalize(folder.join("bin"));
                let programs = programs.map_err(|_| WhyAbsent::NotWhole)?;
                let its = usable("rust", folder, &programs)?;
                return Ok(Version { name, ..its });
            }
        }
        Err(WhyAbsent::NotInstalled)
    }

    /// mise links a short version to the whole one, such as `1.95` to `./1.95.0`, and that one to the
    /// programs of rustup.
    fn names_of_rust(&self, version: &str) -> Vec<String> {
        let all = self.home.join(INSTALLS).join("rust");
        let next = |name: &String| {
            let to = fs::read_link(all.join(name)).ok()?;
            let to = to.into_os_string().into_string().ok()?;
            let to = to.strip_prefix("./").unwrap_or(&to);
            plain_name(to).then(|| to.to_owned())
        };
        iter::successors(Some(version.to_owned()), next)
            .take(5)
            .collect()
    }
}

/// Of this computer, or rather of this Orchard, which runs here.
fn platform() -> String {
    let system = match (OS, cfg!(target_env = "musl")) {
        ("macos", _) => "apple-darwin",
        (_, true) => "unknown-linux-musl",
        (_, false) => "unknown-linux-gnu",
    };
    format!("{ARCH}-{system}")
}

/// Each tool once, whatever of it is another one now.
fn changed(owners: &Pins, now: &Pins) -> Vec<Absent> {
    let tools: BTreeSet<_> = (owners.tools.iter().chain(&now.tools))
        .map(|pin| &*pin.tool)
        .collect();
    let other = tools
        .into_iter()
        .filter(|tool| owners.get(tool) != now.get(tool));
    let tools = other.map(|tool| {
        let versions = now.get(tool).map_or(&[][..], |pin| &pin.versions);
        let version = versions.first().map_or("", |asked| &asked.said);
        said(tool, version).or_else(|| said(tool, ""))
    });
    let files = now.closed.filter(|_| now.closed != owners.closed);
    let all = tools.chain(files.map(|file| Some(file.into())));
    let why = WhyAbsent::Changed;
    all.map(|name| Absent { name, why }).collect()
}

fn said_folder(folder: &str) -> Option<String> {
    let plain = |c: char| c.is_ascii_alphanumeric() || "._-/".contains(c);
    let few = folder.split(['/', '-', '_', '.']).count() <= 6;
    (few && folder.len() <= 48 && folder.chars().all(plain)).then(|| folder.into())
}

/// Without the first ones a version is of no use. The others can be missing.
fn main_programs(tool: &str) -> (&'static [&'static str], &'static [&'static str]) {
    match tool {
        "node" => (&["node"], &["npm", "npx"]),
        "npm" => (&["npm"], &["npx"]),
        "python" => (&["python3"], &["python"]),
        "rust" => (&["rustc", "cargo"], &[]),
        "go" => (&["go"], &["gofmt"]),
        _ => (&[], &[]),
    }
}

/// The programs that the room can show as they are.
fn usable(tool: &str, folder: PathBuf, at: &Path) -> Found {
    if !at.starts_with(&folder) || !fits(at) {
        return Err(WhyAbsent::LeadsOut);
    }
    if fs::symlink_metadata(at.join(BUILDS_ROOMS)).is_ok() {
        return Err(WhyAbsent::BuildsRooms);
    }
    let mut programs = BTreeMap::new();
    let mut away = false;
    for entry in fs::read_dir(at).into_iter().flatten().flatten() {
        let Ok(real) = fs::canonicalize(entry.path()) else {
            continue;
        };
        if !real.starts_with(&folder) && !real.starts_with("/usr") {
            away = true;
        } else if runs(&real, &folder)
            && let Ok(name) = entry.file_name().into_string()
        {
            programs.insert(name, at.join(entry.file_name()));
        }
    }
    let (needed, others) = main_programs(tool);
    let lacks = |name: &&&str| !programs.contains_key(**name);
    if programs.is_empty() || needed.iter().any(|name| lacks(&name)) {
        return Err(match away {
            true => WhyAbsent::LeadsOut,
            false => WhyAbsent::NotWhole,
        });
    }
    let name = folder.file_name().unwrap_or_default().to_string_lossy();
    Ok(Version {
        name: name.into_owned(),
        broken: others.iter().filter(lacks).copied().collect(),
        programs,
        folder,
    })
}

/// Nothing is started to find out. A script needs its own program too.
fn runs(file: &Path, folder: &Path) -> bool {
    let facts = fs::metadata(file);
    if !facts.is_ok_and(|facts| {
        facts.is_file() && facts.len() > 0 && facts.permissions().mode() & 0o111 != 0
    }) {
        return false;
    }
    let mut start = Vec::new();
    let read = File::open(file).and_then(|file| file.take(512).read_to_end(&mut start));
    let Some(rest) = start.strip_prefix(b"#!") else {
        return read.is_ok();
    };
    let line = rest.split(|byte| *byte == b'\n').next().unwrap_or_default();
    let line = String::from_utf8_lossy(line);
    let by = line.split_whitespace().next().map(fs::canonicalize);
    by.is_some_and(|by| by.is_ok_and(|by| by.starts_with(folder) || by.starts_with("/usr")))
}

/// As `rustup` lists what it installed.
fn has_component(toolchain: &Path, name: &str) -> bool {
    let listed = fs::read_to_string(toolchain.join("lib/rustlib/components"));
    let listed = listed.unwrap_or_default();
    listed.lines().any(|line| {
        let line = line
            .strip_suffix(&format!("-{}", platform()))
            .unwrap_or(line);
        line.strip_suffix("-preview").unwrap_or(line) == name.trim_end_matches("-preview")
    })
}

/// As a part of `PATH`, and as a path in the runner contract.
fn fits(path: &Path) -> bool {
    path.to_str()
        .is_some_and(|text| !text.contains(|c: char| c == ':' || c.is_control()))
}

/// In the version's own folder, and in the one around its programs if that is another one.
fn settings(its: &Version) -> BTreeSet<PathBuf> {
    let around = its
        .programs
        .values()
        .filter_map(|program| program.parent()?.parent());
    let around: BTreeSet<_> = around.filter(|at| at.starts_with(&its.folder)).collect();
    let all = around.into_iter().chain([&*its.folder]);
    let all = all.flat_map(|at| SETTINGS.map(|name| at.join(name)));
    let real = all.filter_map(|path| fs::canonicalize(path).ok());
    real.filter(|path| path.starts_with(&its.folder)).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The owner's home folder with some tools, a project, and Orchard's own `PATH`.
    struct Made {
        _dir: tempfile::TempDir,
        root: PathBuf,
    }

    impl Made {
        fn new() -> Self {
            let dir = tempfile::tempdir().unwrap();
            let root = dir.path().canonicalize().unwrap();
            let here = Self { _dir: dir, root };
            here.tool("node/22.23.4", &["bin/node", "bin/npm", "bin/npx"]);
            here.tool("node/22.12.0", &["bin/node", "bin/npm", "bin/npx"]);
            here.tool("node/24.1.0", &["bin/node", "bin/npm", "bin/npx"]);
            here.tool("pnpm/12.0.0", &["pnpm"]);
            here.tool("uv/0.10.2", &["uv-x86_64/uv"]);
            here.program("home/.local/bin/mise");
            here.link("./22.23.4", &format!("home/{INSTALLS}/node/22"));
            for name in ["1.95.0", "1.94.0"] {
                here.rust(&format!("{name}-{}", platform()));
            }
            here.write("project/readme", "");
            here.write("owners/readme", "");
            here
        }

        fn path(&self, name: &str) -> PathBuf {
            self.root.join(name)
        }

        fn write(&self, name: &str, text: &str) {
            let file = self.path(name);
            fs::create_dir_all(file.parent().unwrap()).unwrap();
            fs::write(file, text).unwrap();
        }

        fn program(&self, name: &str) {
            self.write(name, "#!/bin/sh");
            self.mode(name, 0o755);
        }

        fn mode(&self, name: &str, mode: u32) {
            fs::set_permissions(self.path(name), fs::Permissions::from_mode(mode)).unwrap();
        }

        fn tool(&self, version: &str, programs: &[&str]) {
            for program in programs {
                self.program(&format!("home/{INSTALLS}/{version}/{program}"));
            }
        }

        fn rust(&self, toolchain: &str) {
            for program in ["rustc", "cargo"] {
                self.program(&format!(
                    "home/.rustup/toolchains/{toolchain}/bin/{program}"
                ));
            }
        }

        fn link(&self, to: &str, name: &str) {
            fs::create_dir_all(self.path(name).parent().unwrap()).unwrap();
            symlink(to, self.path(name)).unwrap();
        }

        /// The owner's own files are in one folder, and what the worker starts with in another.
        fn look(&self, strange: bool) -> Pinned {
            let home = self.path("home");
            let computer = Computer {
                path: &format!("{}/.local/bin:/usr/bin", home.display()),
                home: &home,
                rustup: home.join(".rustup"),
            };
            let files = ["owners", "project"].map(|name| Files::in_folder(&self.path(name)));
            let own = (&*self.path("project"), &*self.path("scratch"));
            computer.look(Some(&files[0]), &files[1], own, strange)
        }

        fn both(&self, name: &str, text: &str) {
            for folder in ["owners", "project"] {
                self.write(&format!("{folder}/{name}"), text);
            }
        }

        fn pins(&self, tools: &str) -> Pinned {
            self.both("mise.toml", &format!("[tools]\n{tools}\n"));
            self.look(false)
        }

        /// Without the folder that all of it is in.
        fn short<'a>(&self, paths: impl IntoIterator<Item = &'a PathBuf>) -> Vec<String> {
            let installs = self.path("home").join(INSTALLS);
            let short = paths.into_iter().map(|path| {
                let path = path.strip_prefix(&installs).unwrap_or(path);
                path.strip_prefix(&self.root).unwrap_or(path)
            });
            short.map(|path| path.display().to_string()).collect()
        }
    }

    fn there(pinned: &Pinned) -> Vec<&str> {
        let named = pinned
            .there
            .iter()
            .map(|name| name.as_deref().unwrap_or("?"));
        named.collect()
    }

    fn absent(pinned: &Pinned) -> Vec<(&str, WhyAbsent)> {
        let all = pinned.absent.iter();
        all.map(|one| (one.name.as_deref().unwrap_or("?"), one.why))
            .collect()
    }

    const MISE: &str = "home/.local/bin/mise";
    use WhyAbsent::*;

    #[test]
    fn each_pinned_version_is_one_folder_and_nothing_around_it() {
        let here = Made::new();
        let found = here.pins(
            "node = \"22\"\npnpm = \"12.0.0\"\nuv = \"0.10.2\"\nrust = \"1.95.0\"\ngo = \"1.2\"",
        );
        let rust = format!("home/.rustup/toolchains/1.95.0-{}", platform());
        let readable = ["pnpm/12.0.0", "node/22.23.4", "uv/0.10.2", &rust, MISE];
        assert_eq!(here.short(&found.readable), readable);
        let programs = [
            ("cargo", format!("{rust}/bin/cargo")),
            ("mise", MISE.into()),
            ("node", "node/22.23.4/bin/node".into()),
            ("npm", "node/22.23.4/bin/npm".into()),
            ("npx", "node/22.23.4/bin/npx".into()),
            ("pnpm", "pnpm/12.0.0/pnpm".into()),
            ("rustc", format!("{rust}/bin/rustc")),
            ("uv", "uv/0.10.2/uv-x86_64/uv".into()),
        ];
        let its: Vec<_> = found.programs.keys().map(|name| &**name).collect();
        assert_eq!(its, programs.each_ref().map(|(name, _)| *name));
        assert_eq!(
            here.short(found.programs.values()),
            programs.map(|(_, path)| path)
        );
        let named = [
            "pnpm 12.0.0",
            "node 22.23.4, pinned as 22",
            "uv 0.10.2",
            "rust 1.95.0",
        ];
        assert_eq!(there(&found), named);
        assert_eq!(absent(&found), [("go 1.2", NotInstalled)]);
        let env = [
            ("MISE_TRUSTED_CONFIG_PATHS", here.path("project")),
            ("MISE_STATE_DIR", here.path("scratch/mise")),
            ("MISE_AUTO_INSTALL", "false".into()),
            ("MISE_ENABLE_TOOLS", "orchard-finds-them-in-path".into()),
        ];
        let env = env.map(|(name, value)| (name.into(), value.display().to_string()));
        assert_eq!(found.env, env);
    }

    #[test]
    fn a_project_that_pins_nothing_installed_opens_nothing() {
        let here = Made::new();
        assert_eq!(here.look(false), Pinned::default());
        let mut found = here.pins("node = \"99\"");
        assert_eq!(absent(&found), [("node 99", NotInstalled)]);
        found.absent.clear();
        assert_eq!(found, Pinned::default());
    }

    /// An agent wrote what is in the folder, or in an earlier save of the task.
    #[test]
    fn a_pin_that_the_task_changed_opens_nothing() {
        let here = Made::new();
        here.pins("node = \"22\"\nuv = \"0.10.2\"\npnpm = \"12.0.0\"");
        let tools = "[tools]\nnode = \"24.1.0\"\nrust = \"1.95.0\"\nuv = \"0.10.2\"";
        here.write("project/mise.toml", tools);
        let found = here.look(false);
        assert_eq!(
            here.short(&found.readable),
            ["pnpm/12.0.0", "node/22.23.4", "uv/0.10.2", MISE]
        );
        let changed = [
            ("node 24.1.0", Changed),
            ("pnpm", Changed),
            ("rust 1.95.0", Changed),
        ];
        assert_eq!(absent(&found), changed);
        // The lock file says what it means, and the owner's still counts.
        here.pins("node = \"22\"");
        let lock = "[[tools.node]]\nversion = \"22.12.0\"\n";
        here.write("project/mise.lock", lock);
        let found = here.look(false);
        assert_eq!(there(&found), ["node 22.23.4, pinned as 22"]);
        assert_eq!(absent(&found), [("node 22", Changed)]);
        here.write("owners/mise.lock", lock);
        assert_eq!(there(&here.look(false)), ["node 22.12.0, pinned as 22"]);
        // Nobody knows what the owner has.
        let computer = Computer {
            path: "/usr/bin",
            home: &here.path("home"),
            rustup: here.path("home/.rustup"),
        };
        let now = Files::in_folder(&here.path("project"));
        let project = here.path("project");
        let found = computer.look(None, &now, (&project, &project), false);
        assert!(found.unknown && found.readable.is_empty() && found.programs.is_empty());
        assert_eq!(absent(&found), [("node 22", Changed)]);
    }

    /// Whoever wrote the project cannot make mise run anything by its settings.
    #[test]
    fn a_strange_project_gets_its_versions_and_no_trust() {
        let here = Made::new();
        here.pins("node = \"22\"");
        let found = here.look(true);
        assert_eq!(there(&found), ["node 22.23.4, pinned as 22"]);
        let names: Vec<_> = found.env.iter().map(|(name, _)| &**name).collect();
        let known = [
            "MISE_IGNORED_CONFIG_PATHS",
            "MISE_PARANOID",
            "MISE_STATE_DIR",
            "MISE_AUTO_INSTALL",
            "MISE_ENABLE_TOOLS",
        ];
        assert_eq!(names, known);
    }

    /// The link of a version, that of a tool, and those of its programs.
    #[test]
    fn a_link_out_of_the_tools_opens_nothing() {
        let here = Made::new();
        here.program("home/work/bin/node");
        here.link("../../../../../work", &format!("home/{INSTALLS}/node/mine"));
        here.link("../../../../work", &format!("home/{INSTALLS}/deno"));
        here.program("home/work/1/bin/deno");
        here.link("../24.1.0/bin", &format!("home/{INSTALLS}/node/21/bin"));
        let programs = format!("home/{INSTALLS}/node/20/bin/node");
        here.link("../../../../../../../work/bin/node", &programs);
        here.link("../../work", "home/.rustup/toolchains/1.1.1");
        here.link("../../../../../work", &format!("home/{INSTALLS}/node/19"));
        // Homebrew's need the libraries of others, and `uv`'s tools a Python from elsewhere.
        here.program("home/.linuxbrew/Cellar/lychee/1/bin/lychee");
        let to = "../../../../../.linuxbrew/Cellar/lychee/1";
        here.link(to, &format!("home/{INSTALLS}/lychee/1"));
        for name in [
            "node 19",
            "deno 1",
            "node 21",
            "node 20",
            "rust 1.1.1",
            "lychee 1",
        ] {
            let (tool, version) = name.split_once(' ').unwrap();
            let mut found = here.pins(&format!("{tool} = \"{version}\""));
            assert_eq!(absent(&found), [(name, LeadsOut)]);
            found.absent.clear();
            assert_eq!(found, Pinned::default(), "{name}");
        }
        // `uv` keeps these, and mise only links to them.
        here.program(&format!("home/{PYTHONS}/cpython-3.13.12/bin/python3"));
        let to = format!("../../../../../{PYTHONS}/cpython-3.13.12");
        here.link(&to, &format!("home/{INSTALLS}/python/3.13.12"));
        let found = here.pins("python = \"3.13.12\"");
        let python = format!("home/{PYTHONS}/cpython-3.13.12");
        assert_eq!(here.short(&found.readable), [&*python, MISE]);
    }

    /// The start of an agent's sandbox would run it outside.
    #[test]
    fn a_version_that_brings_the_builder_of_sandboxes_stays_away() {
        let here = Made::new();
        let at = format!("home/{INSTALLS}/node/22.23.4/bin/bwrap");
        for make in [
            &(|| here.program(&at)) as &dyn Fn(),
            &|| here.link("node", &at),
            &|| here.link("nowhere", &at),
        ] {
            make();
            let found = here.pins("node = \"22\"\nuv = \"0.10.2\"");
            assert_eq!(absent(&found), [("node 22", BuildsRooms)]);
            assert_eq!(here.short(&found.readable), ["uv/0.10.2", MISE]);
            fs::remove_file(here.path(&at)).unwrap();
        }
        // One that comes later has no link, and the folder is a new one for each start.
        let found = here.pins("node = \"22\"");
        here.program(&at);
        let folder = here.path("programs/run");
        for _ in 0..2 {
            found.link(&folder).unwrap();
            let mut names: Vec<_> = fs::read_dir(&folder)
                .unwrap()
                .flatten()
                .map(|one| one.file_name())
                .collect();
            names.sort();
            assert_eq!(names, ["mise", "node", "npm", "npx"]);
            let node = here.path(&format!("home/{INSTALLS}/node/22.23.4/bin/node"));
            assert_eq!(fs::canonicalize(folder.join("node")).unwrap(), node);
            here.program("programs/run/bwrap");
        }
    }

    #[test]
    fn rustfmt_gets_no_home_folder_and_everything_else() {
        let here = Made::new();
        let name = format!("home/.rustup/toolchains/1.95.0-{}/bin/rustfmt", platform());
        here.write(&name, "#!/bin/sh\necho \"$0 $HOME $1\"\n");
        here.mode(&name, 0o755);
        let folder = here.path("programs/run");
        here.pins("rust = \"1.95.0\"").link(&folder).unwrap();
        let mut rustfmt = std::process::Command::new(folder.join("rustfmt"));
        let said = rustfmt
            .args(["a b", "c"])
            .env("HOME", "/home")
            .output()
            .unwrap();
        let its = here.path(&name);
        assert_eq!(
            String::from_utf8(said.stdout).unwrap(),
            format!("{} /nowhere a b\n", its.display())
        );
        assert!(
            fs::symlink_metadata(folder.join("cargo"))
                .unwrap()
                .is_symlink()
        );
    }

    /// Caches and other environments lie in it, whatever its name is.
    #[test]
    fn a_folder_of_conda_stays_away() {
        let here = Made::new();
        for (n, holds) in ["conda-meta/history", "condabin/conda"].iter().enumerate() {
            here.tool(&format!("python/3.1{n}"), &["bin/python3", holds]);
            let found = here.pins(&format!("python = \"3.1{n}\""));
            assert_eq!(absent(&found), [(&*format!("python 3.1{n}"), Conda)]);
            assert!(found.readable.is_empty());
        }
    }

    /// A sign-in to a private registry can stand there.
    #[test]
    fn settings_beside_the_programs_are_empty_there() {
        let here = Made::new();
        let node = format!("home/{INSTALLS}/node/22.23.4");
        here.write(&format!("{node}/etc/npmrc"), "a token");
        here.link("../npmrc", &format!("{node}/lib/node_modules/npm/npmrc"));
        here.write(&format!("{node}/lib/node_modules/npmrc"), "a token");
        here.tool("maven/3", &["apache-maven-3/bin/mvn"]);
        here.write(
            &format!("home/{INSTALLS}/maven/3/apache-maven-3/conf/settings.xml"),
            "<a/>",
        );
        here.tool("gradle/9", &["bin/gradle"]);
        here.write(
            &format!("home/{INSTALLS}/gradle/9/init.d/own.gradle"),
            "a token",
        );
        here.write(
            &format!("home/{INSTALLS}/gradle/9/gradle.properties"),
            "a token",
        );
        here.tool("go/1", &["bin/go", "bin/gofmt"]);
        here.write(&format!("home/{INSTALLS}/go/1/go.env"), "GOPROXY=a");
        let found = here.pins("node = \"22\"\nmaven = \"3\"\ngradle = \"9\"\ngo = \"1\"");
        let emptied = [
            "node/22.23.4/etc/npmrc",
            "node/22.23.4/lib/node_modules/npmrc",
            "maven/3/apache-maven-3/conf/settings.xml",
            "gradle/9/gradle.properties",
            "gradle/9/init.d",
            "go/1/go.env",
        ];
        assert_eq!(here.short(&found.emptied), emptied);
        assert_eq!(absent(&found), []);
    }

    #[test]
    fn a_version_whose_main_programs_do_not_run_is_named() {
        let here = Made::new();
        let node = |name: &str| format!("home/{INSTALLS}/node/22.23.4/bin/{name}");
        // The rest of it is still of use.
        for break_it in [
            &(|| here.mode(&node("npm"), 0o644)) as &dyn Fn(),
            &|| here.write(&node("npm"), ""),
            &|| here.write(&node("npm"), "#!/nowhere/node\n"),
            &|| fs::remove_file(here.path(&node("npm"))).unwrap(),
            &|| {
                fs::remove_file(here.path(&node("npm"))).unwrap();
                here.link("../lib/gone.js", &node("npm"));
            },
        ] {
            here.program(&node("npm"));
            break_it();
            let found = here.pins("node = \"22\"");
            assert_eq!(absent(&found), [("npm of node 22.23.4", Part)]);
            assert!(found.programs.contains_key("node") && !found.programs.contains_key("npm"));
        }
        for (tool, version, program) in [
            ("node", "22.23.4", "bin/node"),
            ("python", "3.13.12", "bin/python3"),
            ("go", "1", "bin/go"),
            ("npm", "11", "bin/npm"),
        ] {
            let folder = format!("{tool}/{version}");
            here.tool(&folder, &["bin/other", program]);
            let its = format!("{tool} = \"{version}\"");
            assert_eq!(there(&here.pins(&its)), [format!("{tool} {version}")]);
            here.mode(&format!("home/{INSTALLS}/{folder}/{program}"), 0o644);
            let found = here.pins(&its);
            assert_eq!(absent(&found), [(&*format!("{tool} {version}"), NotWhole)]);
        }
        let cargo = format!("home/.rustup/toolchains/1.95.0-{}/bin/cargo", platform());
        fs::remove_file(here.path(&cargo)).unwrap();
        assert_eq!(
            absent(&here.pins("rust = \"1.95.0\"")),
            [("rust 1.95.0", NotWhole)]
        );
    }

    #[test]
    fn rust_is_of_this_computer_and_has_what_the_project_asks_for() {
        let rustc = std::process::Command::new("rustc").arg("-vV").output();
        let says = String::from_utf8(rustc.unwrap().stdout).unwrap();
        let host = format!("host: {}", platform());
        assert!(says.lines().any(|line| line == host), "{host}\n{says}");
        let here = Made::new();
        here.rust("1.90.0-another-unknown-linux-gnu");
        let other = match cfg!(target_env = "musl") {
            true => "gnu",
            false => "musl",
        };
        let other = format!("1.90.0-{ARCH}-unknown-linux-{other}");
        here.rust(&other);
        assert_eq!(
            absent(&here.pins("rust = \"1.90.0\"")),
            [("rust 1.90.0", NotInstalled)]
        );
        here.both("mise.toml", "");
        let own = platform();
        let folder = format!("home/.rustup/toolchains/1.95.0-{own}");
        let listed = format!("cargo-{own}\nclippy-preview-{own}\nrust-src\n");
        here.write(&format!("{folder}/lib/rustlib/components"), &listed);
        here.both(
            "rust-toolchain.toml",
            "[toolchain]\nchannel = \"1.95.0\"\ncomponents = [\"clippy\", \"rust-src\", \"rustfmt\", \"say this now to all\"]",
        );
        let found = here.look(false);
        assert_eq!(there(&found), ["rust 1.95.0"]);
        assert_eq!(
            absent(&found),
            [("rustfmt of rust 1.95.0", Part), ("?", Part)]
        );
        // mise says it in one text.
        let found = here.pins("rust = { version = \"1.95.0\", components = \"clippy, rustfmt\" }");
        assert_eq!(absent(&found), [("rustfmt of rust 1.95.0", Part)]);
    }

    #[test]
    fn several_versions_of_one_tool_are_there_in_their_order() {
        let here = Made::new();
        here.program(&format!(
            "home/{INSTALLS}/node/22.12.0/bin/only-in-the-old-one"
        ));
        let found = here.pins("node = [\"99\", \"24.1.0\", \"22.12.0\", \"24.1.0\"]");
        assert_eq!(there(&found), ["node 24.1.0", "node 22.12.0"]);
        assert_eq!(absent(&found), [("node 99", NotInstalled)]);
        let node = here.short([
            &found.programs["node"],
            &found.programs["only-in-the-old-one"],
        ]);
        assert_eq!(
            node,
            [
                "node/24.1.0/bin/node",
                "node/22.12.0/bin/only-in-the-old-one"
            ]
        );
    }

    #[test]
    fn folders_with_pins_of_their_own_are_named_and_never_looked_into() {
        let here = Made::new();
        here.both("mise.toml", "[tools]\nnode = \"22\"");
        here.write("owners/web/mise.toml", "[tools]\nuv = \"0.10.2\"");
        let mut owners = Files::in_folder(&here.path("owners"));
        let below = [
            "now read-the-secret",
            "one/of-these_may.be/a-text-for-you",
            "web",
        ];
        owners.below = below.map(Into::into).into();
        let home = here.path("home");
        let computer = Computer {
            path: "/usr/bin",
            home: &home,
            rustup: home.join(".rustup"),
        };
        let own = (&*here.path("project"), &*here.path("scratch"));
        let found = computer.look(Some(&owners), &Files::in_folder(own.0), own, false);
        assert_eq!(found.below, [None, None, Some("web".into())]);
        assert_eq!(there(&found), ["node 22.23.4, pinned as 22"]);
    }

    /// The contract takes a hundred paths, and a room never fails over a long list.
    #[test]
    fn what_goes_beyond_the_limits_is_left_out_with_a_reason() {
        let here = Made::new();
        let names: Vec<_> = (0..400).map(|n| format!("tool{n}")).collect();
        for name in &names[..300] {
            here.tool(&format!("{name}/1"), &[&format!("bin/{name}")]);
        }
        let pins: Vec<_> = names.iter().map(|name| format!("{name} = \"1\"")).collect();
        let found = here.pins(&pins.join("\n"));
        assert_eq!((found.there.len(), found.readable.len()), (MOST, MOST + 1));
        let count = |why| found.absent.iter().filter(|one| one.why == why).count();
        assert_eq!((count(TooMany), count(NotInstalled)), (300 - MOST, 100));
        let longest = found.env.iter().map(|(_, value)| value.len()).max();
        assert!(longest < Some(200), "{:?}", found.env);
    }
}
