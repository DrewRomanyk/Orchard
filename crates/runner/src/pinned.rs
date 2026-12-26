//! What a project pins, for a closed room. An ordinary run may read every tool of the owner. In a
//! room, what the agent prints can end up on somebody else's server. So this names one folder for
//! each version and nothing around it.

use std::{
    env::consts::ARCH,
    fs, iter,
    path::{Path, PathBuf},
};

use crate::{
    text::one_line,
    toolbox::{
        INSTALLS, listed, mise_ignores, mise_itself, mise_on, mise_trust, moved, pins, plain_name,
        small_file, unpacked,
    },
};

/// `uv` keeps its Pythons here, and mise can link to them.
const PYTHONS: &str = ".local/share/uv/python";

/// Settings of the owner that programs keep beside themselves, for every project. They can hold a
/// sign-in to a private registry.
const SETTINGS: [&str; 5] = [
    "etc/npmrc",
    "lib/node_modules/npm/npmrc",
    "pip.conf",
    ".condarc",
    "etc/gitconfig",
];

/// All paths are real ones. Read before the agent starts, so a pin that it writes opens nothing.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Pinned {
    /// One folder for each version, and mise's own program if there is any.
    pub readable: Vec<PathBuf>,
    /// Files in there that nobody in the room may read.
    pub closed: Vec<PathBuf>,
    /// For the `PATH` of the agent's commands, and of nothing else: a project chooses what is in it.
    pub path: Vec<PathBuf>,
    /// Also only for those, because mise then runs what a worker may have written.
    pub env: Vec<(String, String)>,
    /// With their real versions, such as `node 22.23.4`.
    pub there: Vec<String>,
    /// Not installed, such as `node 99`.
    pub missing: Vec<String>,
    /// Installed where a room cannot show just this one, or pinned in a way that nobody reads here.
    pub elsewhere: Vec<String>,
    /// `mise exec` works in the room.
    pub has_mise: bool,
}

/// One version of a program.
struct Version {
    folder: PathBuf,
    programs: PathBuf,
    name: String,
}

enum Found {
    Here(Version),
    Missing,
    Elsewhere,
}

impl Pinned {
    /// `path` is Orchard's own. `strange` means that somebody else can have written what is in the
    /// project. This only reads files, like [`crate::Toolbox::for_project`].
    #[must_use]
    pub fn of(path: &str, home: &Path, project: &Path, scratch: &Path, strange: bool) -> Self {
        let rustup = moved("RUSTUP_HOME", ".rustup", home);
        let rustup = rustup.map_or_else(|| home.join(".rustup"), Into::into);
        Self::with_rustup(&rustup, path, home, project, scratch, strange)
    }

    fn with_rustup(
        rustup: &Path,
        path: &str,
        home: &Path,
        project: &Path,
        scratch: &Path,
        strange: bool,
    ) -> Self {
        let mut pinned = Self::default();
        let mut pins = pins(project);
        // mise's settings count more, as they do for rustup.
        pins.extend(rustups(project).filter(|_| pins.iter().all(|(tool, _)| tool != "rust")));
        for (tool, version) in &pins {
            let said = format!("{tool} {version}");
            let found = match &**tool {
                "rust" => toolchain(rustup, home, version),
                _ => installed(home, tool, version),
            };
            match found {
                Found::Here(its) => {
                    pinned.there.push(match its.name == *version {
                        true => said,
                        false => format!("{tool} {}, pinned as {version}", its.name),
                    });
                    pinned.closed.extend(settings(&its.folder));
                    pinned.readable.push(its.folder);
                    pinned.path.push(its.programs);
                }
                Found::Missing => pinned.missing.push(said),
                Found::Elsewhere => pinned.elsewhere.push(said),
            }
        }
        let others = listed(project).into_iter();
        let others = others.filter(|(name, _)| pins.iter().all(|(tool, _)| tool != name));
        pinned
            .elsewhere
            .extend(others.map(|(tool, version)| one_line(&format!("{tool} {version}"), 100)));
        if !pinned.there.is_empty() {
            pinned.add_mise(path, home);
        }
        if pinned.has_mise {
            pinned.env = match strange {
                true => mise_ignores(project).into(),
                false => mise_trust(project, scratch),
            };
            pinned.settle_mise(&pins, scratch);
        }
        pinned
    }

    /// Only its file. It starts what the project pins, and most projects name it in their commands.
    fn add_mise(&mut self, path: &str, home: &Path) {
        self.has_mise = mise_on(path).is_some_and(|mise| mise.starts_with("/usr"));
        let own = mise_itself(path, home).filter(|file| file.ends_with("mise") && fits(file));
        if let Some((file, folder)) =
            own.and_then(|file| Some((file.clone(), file.parent()?.into())))
        {
            self.readable.push(file);
            self.path.push(folder);
            self.has_mise = true;
        }
    }

    /// In a room mise finds none of its own folders and would try to install everything anew. So it
    /// leaves the tools to `PATH`, where the pinned ones come first.
    fn settle_mise(&mut self, pins: &[(String, String)], scratch: &Path) {
        const STATE: &str = "MISE_STATE_DIR";
        if self.env.iter().all(|(name, _)| name != STATE) {
            let state = scratch.join("mise").to_string_lossy().into_owned();
            self.env.push((STATE.into(), state));
        }
        let tools: Vec<_> = pins.iter().map(|(tool, _)| &**tool).collect();
        self.env.extend([
            ("MISE_AUTO_INSTALL".into(), "false".into()),
            ("MISE_DISABLE_TOOLS".into(), tools.join(",")),
        ]);
    }
}

/// What `rustup` itself reads. A link leads to nothing here.
fn rustups(project: &Path) -> Option<(String, String)> {
    let names = ["rust-toolchain", "rust-toolchain.toml"];
    let text = names.iter().find_map(|name| small_file(project, name))?;
    let mut lines = text.lines().map(str::trim).filter(|line| !line.is_empty());
    let channel = match lines.clone().count() {
        1 if !text.contains('=') => lines.next()?.to_owned(),
        _ => {
            let is_it =
                |line: &&str| line.split('=').next().unwrap_or_default().trim() == "channel";
            let line = lines.find(is_it)?;
            line.split(['"', '\'']).nth(1)?.to_owned()
        }
    };
    plain_name(&channel).then(|| ("rust".into(), channel))
}

/// Only a folder that is exactly one version: of this tool in mise's own place, or one of `uv`'s
/// Pythons. Not Homebrew's, whose programs need the libraries of others. Nor `uv`'s tools, which run
/// with a Python from elsewhere.
fn installed(home: &Path, tool: &str, version: &str) -> Found {
    let real = |path: PathBuf| fs::canonicalize(path).ok();
    let its = home.join(INSTALLS).join(tool);
    let Some(folder) = real(its.join(version)) else {
        return Found::Missing;
    };
    // A link in the place of the tool's own folder would lead anywhere.
    let its = real(its).filter(|its| its.parent() == real(home.join(INSTALLS)).as_deref());
    let around = folder.parent();
    if around.is_none()
        || ![its, real(home.join(PYTHONS))]
            .iter()
            .any(|one| one.as_deref() == around)
    {
        return Found::Elsewhere;
    }
    let programs = real(folder.join("bin")).unwrap_or_else(|| unpacked(folder.clone()));
    whole(folder, programs)
}

/// The home folder in a room is another one, so rustup would find nothing there. Its programs for
/// one version work without it.
fn toolchain(rustup: &Path, home: &Path, version: &str) -> Found {
    let Ok(all) = fs::canonicalize(rustup.join("toolchains")) else {
        return Found::Missing;
    };
    let systems = ["unknown-linux-gnu", "unknown-linux-musl", "apple-darwin"];
    for name in names_of_rust(home, version) {
        let whole_names = systems.map(|system| format!("{name}-{ARCH}-{system}"));
        for folder in iter::once(name.clone()).chain(whole_names) {
            let Ok(folder) = fs::canonicalize(all.join(folder)) else {
                continue;
            };
            // One that the owner linked in can be a folder of their own work.
            if folder.parent() != Some(&all) {
                return Found::Elsewhere;
            }
            let Ok(programs) = fs::canonicalize(folder.join("bin")) else {
                return Found::Elsewhere;
            };
            return match whole(folder, programs) {
                Found::Here(its) => Found::Here(Version { name, ..its }),
                other => other,
            };
        }
    }
    Found::Missing
}

/// mise links a short version to the whole one, such as `1.95` to `./1.95.0`, and that one to the
/// programs of rustup.
fn names_of_rust(home: &Path, version: &str) -> Vec<String> {
    let mut names = vec![version.to_owned()];
    while let Some(last) = names.last().filter(|_| names.len() < 5) {
        let next = fs::read_link(home.join(INSTALLS).join("rust").join(last));
        let next = next
            .ok()
            .and_then(|to| to.into_os_string().into_string().ok());
        let Some(next) = next else { break };
        let next = next.strip_prefix("./").unwrap_or(&next);
        if !plain_name(next) {
            break;
        }
        names.push(next.into());
    }
    names
}

/// Whether the room can show it as it is. A link to something outside of the folder leads nowhere
/// in there, and then the brief may not promise the program.
fn whole(folder: PathBuf, programs: PathBuf) -> Found {
    let is_whole = |entry: fs::DirEntry| {
        let real = fs::canonicalize(entry.path());
        real.is_ok_and(|file| {
            file.is_file() && (file.starts_with(&folder) || file.starts_with("/usr"))
        })
    };
    let mut all = fs::read_dir(&programs).into_iter().flatten().flatten();
    if !programs.starts_with(&folder) || !fits(&programs) || !all.any(is_whole) {
        return Found::Elsewhere;
    }
    let name = folder.file_name().unwrap_or_default().to_string_lossy();
    Found::Here(Version {
        name: name.into_owned(),
        programs,
        folder,
    })
}

/// As a part of `PATH`, and as a path in the runner contract.
fn fits(path: &Path) -> bool {
    path.to_str()
        .is_some_and(|text| !text.contains(|c: char| c == ':' || c.is_control()))
}

fn settings(folder: &Path) -> impl Iterator<Item = PathBuf> {
    let real = SETTINGS
        .iter()
        .filter_map(|name| fs::canonicalize(folder.join(name)).ok());
    real.filter(move |file| file.starts_with(folder) && file.is_file())
}

#[cfg(test)]
mod tests {
    use std::os::unix::fs::{PermissionsExt, symlink};

    use super::*;

    /// The owner's home folder with some tools, a project, and Orchard's own `PATH`.
    struct Computer {
        _dir: tempfile::TempDir,
        root: PathBuf,
    }

    impl Computer {
        fn new() -> Self {
            let dir = tempfile::tempdir().unwrap();
            let root = dir.path().canonicalize().unwrap();
            let here = Self { _dir: dir, root };
            for program in [
                "node/22.23.4/bin/node",
                "node/24.1.0/bin/node",
                "pnpm/12.0.0/pnpm",
                "uv/0.10.2/uv-x86_64/uv",
            ] {
                here.program(&format!("home/{INSTALLS}/{program}"));
            }
            here.program("home/.local/bin/mise");
            here.link("./22.23.4", &format!("home/{INSTALLS}/node/22"));
            for name in ["1.95.0", "1.94.0"] {
                let name = format!("{name}-{ARCH}-unknown-linux-gnu");
                here.program(&format!("home/.rustup/toolchains/{name}/bin/cargo"));
            }
            here.write("project/readme", "");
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
            let runs = fs::Permissions::from_mode(0o755);
            fs::set_permissions(self.path(name), runs).unwrap();
        }

        fn link(&self, to: &str, name: &str) {
            fs::create_dir_all(self.path(name).parent().unwrap()).unwrap();
            symlink(to, self.path(name)).unwrap();
        }

        fn look(&self, strange: bool) -> Pinned {
            let home = self.path("home");
            let path = format!("{}/.local/bin:/usr/bin", home.display());
            let rustup = home.join(".rustup");
            let (project, scratch) = (self.path("project"), self.path("scratch"));
            Pinned::with_rustup(&rustup, &path, &home, &project, &scratch, strange)
        }

        fn pins(&self, tools: &str) -> Pinned {
            self.write("project/mise.toml", &format!("[tools]\n{tools}\n"));
            self.look(false)
        }

        /// Without the folder that all of it is in.
        fn short(&self, paths: &[PathBuf]) -> Vec<String> {
            let installs = self.path("home").join(INSTALLS);
            let short = paths.iter().map(|path| {
                let path = path.strip_prefix(&installs).unwrap_or(path);
                path.strip_prefix(&self.root).unwrap_or(path)
            });
            short.map(|path| path.display().to_string()).collect()
        }
    }

    const NOTHING: [&str; 0] = [];
    const MISE: &str = "home/.local/bin/mise";

    #[test]
    fn each_pinned_version_is_one_folder_and_nothing_around_it() {
        let here = Computer::new();
        let found = here.pins(
            "node = \"22\"\npnpm = \"12.0.0\"\nuv = \"0.10.2\"\nrust = \"1.95.0\"\ngo = \"1.2\"",
        );
        let rust = format!("home/.rustup/toolchains/1.95.0-{ARCH}-unknown-linux-gnu");
        let readable = ["node/22.23.4", "pnpm/12.0.0", "uv/0.10.2", &rust, MISE];
        assert_eq!(here.short(&found.readable), readable);
        let path = [
            "node/22.23.4/bin",
            "pnpm/12.0.0",
            "uv/0.10.2/uv-x86_64",
            &format!("{rust}/bin"),
            "home/.local/bin",
        ];
        assert_eq!(here.short(&found.path), path);
        let there = [
            "node 22.23.4, pinned as 22",
            "pnpm 12.0.0",
            "uv 0.10.2",
            "rust 1.95.0",
        ];
        assert_eq!(found.there, there);
        assert_eq!(found.missing, ["go 1.2"]);
        assert_eq!(found.elsewhere, NOTHING);
        let env = [
            ("MISE_TRUSTED_CONFIG_PATHS", here.path("project")),
            ("MISE_STATE_DIR", here.path("scratch/mise")),
            ("MISE_AUTO_INSTALL", "false".into()),
            ("MISE_DISABLE_TOOLS", "node,pnpm,uv,rust,go".into()),
        ];
        let env = env.map(|(name, value)| (name.into(), value.display().to_string()));
        assert_eq!(found.env, env);
    }

    #[test]
    fn a_project_that_pins_nothing_installed_opens_nothing() {
        let here = Computer::new();
        assert_eq!(here.look(false), Pinned::default());
        let found = here.pins("node = \"99\"");
        let missing = vec!["node 99".to_owned()];
        assert_eq!(
            found,
            Pinned {
                missing,
                ..Pinned::default()
            }
        );
    }

    /// Whoever wrote the project cannot make mise run anything by its settings.
    #[test]
    fn a_strange_project_gets_its_versions_and_no_trust() {
        let here = Computer::new();
        here.pins("node = \"22\"");
        let found = here.look(true);
        assert_eq!(found.there, ["node 22.23.4, pinned as 22"]);
        let names: Vec<_> = found.env.iter().map(|(name, _)| &**name).collect();
        let known = [
            "MISE_IGNORED_CONFIG_PATHS",
            "MISE_PARANOID",
            "MISE_STATE_DIR",
            "MISE_AUTO_INSTALL",
            "MISE_DISABLE_TOOLS",
        ];
        assert_eq!(names, known);
    }

    /// The link of a version, that of a tool, and those of its programs.
    #[test]
    fn a_link_out_of_the_tools_opens_nothing() {
        let here = Computer::new();
        here.program("home/work/bin/node");
        here.link("../../../../../work", &format!("home/{INSTALLS}/node/mine"));
        here.link("../../../../work", &format!("home/{INSTALLS}/deno"));
        here.program("home/work/1/bin/deno");
        here.link("../24.1.0/bin", &format!("home/{INSTALLS}/node/21/bin"));
        let programs = format!("home/{INSTALLS}/node/20/bin/node");
        here.link("../../../../../../../work/bin/node", &programs);
        here.link("../../work", "home/.rustup/toolchains/mine");
        for (tool, version) in [
            ("node", "mine"),
            ("deno", "1"),
            ("node", "21"),
            ("node", "20"),
            ("rust", "mine"),
        ] {
            let found = here.pins(&format!("{tool} = \"{version}\""));
            let elsewhere = vec![format!("{tool} {version}")];
            let nothing = Pinned {
                elsewhere,
                ..Pinned::default()
            };
            assert_eq!(found, nothing, "{tool} {version}");
        }
        // `uv` keeps these, and mise only links to them.
        here.program(&format!("home/{PYTHONS}/cpython-3.13.12/bin/python"));
        let to = format!("../../../../../{PYTHONS}/cpython-3.13.12");
        here.link(&to, &format!("home/{INSTALLS}/python/3.13.12"));
        let found = here.pins("python = \"3.13.12\"");
        let python = format!("home/{PYTHONS}/cpython-3.13.12");
        assert_eq!(here.short(&found.readable), [&*python, MISE]);
    }

    /// Homebrew's need the libraries of others, and `uv`'s tools a Python from elsewhere.
    #[test]
    fn what_cannot_be_shown_alone_or_read_here_is_named() {
        let here = Computer::new();
        here.program("home/.linuxbrew/Cellar/lychee/1/bin/lychee");
        let to = "../../../../../.linuxbrew/Cellar/lychee/1";
        here.link(to, &format!("home/{INSTALLS}/lychee/1"));
        let found = here.pins("lychee = \"1\"\nnode = \"22\"\n\"npm:x\" = \"1\"");
        assert_eq!(found.elsewhere, ["lychee 1", "npm:x 1"]);
        assert_eq!(here.short(&found.readable), ["node/22.23.4", MISE]);
    }

    /// A sign-in to a private registry can stand there.
    #[test]
    fn settings_beside_the_programs_are_closed() {
        let here = Computer::new();
        let node = format!("home/{INSTALLS}/node/22.23.4");
        here.write(&format!("{node}/etc/npmrc"), "a token");
        here.link("../npmrc", &format!("{node}/lib/node_modules/npm/npmrc"));
        here.write(&format!("{node}/lib/node_modules/npmrc"), "a token");
        let found = here.pins("node = \"22\"");
        let closed = [
            "node/22.23.4/etc/npmrc",
            "node/22.23.4/lib/node_modules/npmrc",
        ];
        assert_eq!(here.short(&found.closed), closed);
    }

    #[test]
    fn what_rustup_reads_counts_unless_mise_names_another() {
        let here = Computer::new();
        let is = |found: Pinned, version: &str| {
            assert_eq!(found.there, [format!("rust {version}")]);
        };
        here.write("project/rust-toolchain", "1.94.0\n");
        is(here.look(false), "1.94.0");
        here.pins("rust = \"1.95.0\"");
        is(here.look(false), "1.95.0");
        fs::remove_file(here.path("project/mise.toml")).unwrap();
        fs::remove_file(here.path("project/rust-toolchain")).unwrap();
        let text = "[toolchain]\nchannel = \"1.94.0\"\ncomponents = [\"clippy\"]\n";
        here.write("project/rust-toolchain.toml", text);
        is(here.look(false), "1.94.0");
        // A folder of one's own is no version.
        here.write(
            "project/rust-toolchain.toml",
            "[toolchain]\npath = \"/mine\"\n",
        );
        assert_eq!(here.look(false), Pinned::default());
    }
}
