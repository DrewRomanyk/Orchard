//! Which versions a project pins, read as mise reads them, but only from its files: mise itself can
//! run commands that stand in them. What is said here about mise was tried with 2026.12.15.

use std::{
    collections::{BTreeMap, BTreeSet},
    env::consts::{ARCH, OS},
    fs,
    path::Path,
};

use toml::{Table, Value};

use crate::{
    error::Result,
    git::{Small, Tree},
    toolbox::small_file_of,
};

/// The settings of a project for mise from the strongest to the weakest, each with the file that locks
/// its versions. One that counts only with `MISE_ENV` is not looked for.
pub(crate) const SETTINGS: [(&str, &str); 14] = [
    (".mise.local.toml", "mise.local.lock"),
    ("mise.local.toml", "mise.local.lock"),
    ("mise/config.local.toml", "mise/mise.local.lock"),
    (".mise/config.local.toml", ".mise/mise.local.lock"),
    (".config/mise.local.toml", ".config/mise.local.lock"),
    (
        ".config/mise/mise.local.toml",
        ".config/mise/mise.local.lock",
    ),
    (
        ".config/mise/config.local.toml",
        ".config/mise/mise.local.lock",
    ),
    (".mise.toml", "mise.lock"),
    ("mise.toml", "mise.lock"),
    ("mise/config.toml", "mise/mise.lock"),
    (".mise/config.toml", ".mise/mise.lock"),
    (".config/mise.toml", ".config/mise.lock"),
    (".config/mise/mise.toml", ".config/mise/mise.lock"),
    (".config/mise/config.toml", ".config/mise/mise.lock"),
];
/// Folders whose files are further settings, each with the file above that is the next stronger one.
/// Nobody here reads them.
const MORE: [(&str, &str); 3] = [
    ("mise/conf.d", "mise/config.toml"),
    (".mise/conf.d", ".mise/config.toml"),
    (".config/mise/conf.d", ".config/mise/config.toml"),
];
/// The weakest of all.
const VERSIONS: &str = ".tool-versions";
/// What rustup itself reads. The first one counts if both are there.
const RUSTUP: [&str; 2] = ["rust-toolchain", "rust-toolchain.toml"];

const LARGEST: u64 = 64 * 1024;
/// It has a line for each kind of computer.
const LARGEST_LOCK: u64 = 1024 * 1024;

pub(crate) enum Text {
    Missing,
    Is(String),
    /// It is there and nobody here can read it.
    Closed,
}

/// All files that can pin something. Each is read once.
#[derive(Default)]
pub(crate) struct Files {
    texts: BTreeMap<&'static str, Text>,
    /// Folders further down that have such files of their own. Only in a commit.
    pub below: BTreeSet<String>,
}

impl Files {
    /// No link is followed: one could lead to any file of the owner.
    pub fn in_folder(project: &Path) -> Self {
        let read = |name: &str, most| match small_file_of(project, name, most) {
            Some(text) => Text::Is(text),
            // Through a link too, because whatever it leads to is part of the settings.
            None if fs::symlink_metadata(project.join(name)).is_ok() => Text::Closed,
            None => Text::Missing,
        };
        let more = |folder: &str| {
            let entries = fs::read_dir(project.join(folder)).into_iter().flatten();
            let mut names = entries.flatten().map(|entry| entry.file_name());
            names.any(|name| name.as_encoded_bytes().ends_with(b".toml"))
        };
        Self {
            texts: names()
                .map(|(name, most)| (name, read(name, most)))
                .chain(closed(more))
                .collect(),
            below: BTreeSet::new(),
        }
    }

    pub fn at(tree: &Tree<'_>) -> Result<Self> {
        let read = |name: &str, most| -> Result<Text> {
            Ok(match tree.small(name, most)? {
                Small::Missing => Text::Missing,
                Small::Closed => Text::Closed,
                Small::Is(bytes) => String::from_utf8(bytes).map_or(Text::Closed, Text::Is),
            })
        };
        let more = |folder: &str| {
            let is_in = |path: &[u8]| {
                let rest = path.strip_prefix(folder.as_bytes());
                rest.is_some_and(|rest| rest.starts_with(b"/") && rest.ends_with(b".toml"))
            };
            tree.paths().any(is_in)
        };
        let texts = names().map(|(name, most)| Ok((name, read(name, most)?)));
        let mut texts = texts.collect::<Result<BTreeMap<_, _>>>()?;
        texts.extend(closed(more));
        Ok(Self {
            texts,
            below: tree.paths().filter_map(above).collect(),
        })
    }

    fn text(&self, name: &str) -> Option<&str> {
        match self.texts.get(name) {
            Some(Text::Is(text)) => Some(text),
            _ => None,
        }
    }

    fn is_closed(&self, name: &str) -> bool {
        matches!(self.texts.get(name), Some(Text::Closed))
    }

    /// Whether the project may say itself who installs tools from npm. That counts more than the
    /// owner's choice, but not more than a variable. Rather one time too often, because without the
    /// variable everything is as if the owner had chosen nothing.
    pub fn choose_npm(&self) -> bool {
        let speaks = |text: &str| {
            let plain = |c: &char| !c.is_whitespace() && !"\"'".contains(*c);
            let text: String = text.to_lowercase().chars().filter(plain).collect();
            let words = [
                "package_manager",
                "shell_out",
                "settings.npm",
                "npm.bun",
                "npm={",
            ];
            words.iter().any(|word| text.contains(word))
        };
        let names = SETTINGS.iter().chain(&MORE).map(|(name, _)| *name);
        let mut names = names.filter(|name| !matches!(self.texts.get(name), Some(Text::Missing)));
        names.any(|name| match self.texts.get(name) {
            Some(Text::Is(text)) => speaks(text),
            Some(_) => true,
            None => false,
        })
    }
}

fn names() -> impl Iterator<Item = (&'static str, u64)> {
    let settings = SETTINGS.iter().map(|(name, _)| *name);
    let settings = settings.chain([VERSIONS]).chain(RUSTUP);
    let locks: BTreeSet<_> = SETTINGS.iter().map(|(_, lock)| *lock).collect();
    settings
        .map(|name| (name, LARGEST))
        .chain(locks.into_iter().map(|name| (name, LARGEST_LOCK)))
}

fn closed(has: impl Fn(&str) -> bool) -> impl Iterator<Item = (&'static str, Text)> {
    let all = MORE.iter().map(|(folder, _)| *folder);
    all.filter(move |folder| has(folder))
        .map(|name| (name, Text::Closed))
}

/// The folder that a file pins something for, if that is not the project's own.
fn above(path: &[u8]) -> Option<String> {
    let path = std::str::from_utf8(path).ok()?;
    let settings = SETTINGS.iter().map(|(name, _)| *name);
    let known = settings.chain([VERSIONS]).chain(RUSTUP);
    // The longest one: `.config/mise/mise.toml` is no file of a folder `.config/mise`.
    let name = known
        .filter(|name| {
            path.strip_suffix(name)
                .is_some_and(|rest| rest.is_empty() || rest.ends_with('/'))
        })
        .max_by_key(|name| name.len())?;
    let folder = path[..path.len() - name.len()].trim_end_matches('/');
    (!folder.is_empty()).then(|| folder.into())
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Pin {
    pub tool: String,
    /// In their order. The first one that has a program wins.
    pub versions: Vec<Asked>,
    /// Components of Rust that the project asks for.
    pub parts: Vec<String>,
    /// From a file that rustup reads itself.
    pub by_rustup: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Asked {
    pub said: String,
    /// The same, or the version that a lock file names for it. `None` if this form is not supported.
    pub version: Option<String>,
}

#[derive(Debug, Default, PartialEq, Eq)]
pub(crate) struct Pins {
    /// Each tool once, in the order of their programs on `PATH`.
    pub tools: Vec<Pin>,
    /// The settings that nobody here can read. A weaker file counts for nothing then, because this
    /// one can name another version.
    pub closed: Option<&'static str>,
}

impl Pins {
    pub fn of(files: &Files) -> Self {
        let mut pins = Self::default();
        let mut read = Vec::new();
        for (name, lock) in SETTINGS {
            let more = MORE.iter().find(|(_, stronger)| *stronger == name);
            if files.is_closed(name) {
                pins.closed = Some(name);
                break;
            }
            if let Some(text) = files.text(name) {
                let Ok(table) = text.parse::<Table>() else {
                    pins.closed = Some(name);
                    break;
                };
                read.push((table, lock));
            }
            if let Some((folder, _)) = more.filter(|(folder, _)| files.is_closed(folder)) {
                pins.closed = Some(folder);
                break;
            }
        }
        if pins.closed.is_none() && files.is_closed(VERSIONS) {
            pins.closed = Some(VERSIONS);
        }
        let choices = Choices::of(&read);
        for (table, lock) in &read {
            let locked = Locked::of(files, lock, choices.locks);
            let tools = table.get("tools").and_then(Value::as_table);
            for (tool, value) in tools.into_iter().flatten() {
                let options = value.as_table();
                let parts = options.and_then(|its| its.get("components"));
                let asked = asked(value).map(|said| choices.resolve(tool, said, &locked));
                pins.add(tool, asked.collect(), parts.map(words).unwrap_or_default());
            }
        }
        if pins.closed.is_none() {
            for line in files.text(VERSIONS).into_iter().flat_map(str::lines) {
                let line = line.split('#').next().unwrap_or_default();
                let mut words = line.split_whitespace();
                let Some(tool) = words.next() else { continue };
                let asked = words.map(|said| choices.resolve(tool, Some(said), &Locked::Nothing));
                pins.add(tool, asked.collect(), vec![]);
            }
            // mise tells rustup what it found, and then rustup reads none of these.
            if pins.tools.iter().all(|pin| pin.tool != "rust") {
                pins.tools.extend(rustup(files));
            }
        }
        pins.tools
            .retain(|pin| choices.uses(&pin.tool) && !pin.versions.is_empty());
        // As mise does it, because a folder of Node can have programs with these names too. Not `yarn`.
        let managers = ["npm", "pnpm"];
        (pins.tools).sort_by_key(|pin| !managers.contains(&&*pin.tool));
        pins
    }

    fn add(&mut self, tool: &str, versions: Vec<Asked>, parts: Vec<String>) {
        let tool = known(tool);
        // Also if the stronger one names no version at all.
        if self.tools.iter().all(|pin| pin.tool != tool) {
            self.tools.push(Pin {
                tool: tool.into(),
                versions,
                parts,
                by_rustup: false,
            });
        }
    }

    pub fn get(&self, tool: &str) -> Option<&Pin> {
        self.tools.iter().find(|pin| pin.tool == tool)
    }
}

fn known(tool: &str) -> &str {
    match tool.strip_prefix("core:").unwrap_or(tool) {
        "nodejs" => "node",
        "golang" => "go",
        tool => tool,
    }
}

/// The versions in one value, `None` for each that has another form.
fn asked(value: &Value) -> impl Iterator<Item = Option<&str>> {
    let all = match value {
        Value::Array(all) => all.as_slice(),
        one => std::slice::from_ref(one),
    };
    all.iter()
        .filter(|one| one.as_table().is_none_or(is_for_this_computer))
        .map(|one| match one {
            Value::Table(its) => its.get("version")?.as_str(),
            one => one.as_str(),
        })
}

fn is_for_this_computer(options: &Table) -> bool {
    let arch = match ARCH {
        "x86_64" => "x64",
        "aarch64" => "arm64",
        other => other,
    };
    let own = [OS.to_owned(), format!("{OS}/{arch}")];
    options
        .get("os")
        .is_none_or(|os| words(os).iter().any(|one| own.contains(one)))
}

/// A list, or a text with commas between.
fn words(value: &Value) -> Vec<String> {
    match value {
        Value::String(text) => text.split(',').map(|word| word.trim().into()).collect(),
        Value::Array(all) => all
            .iter()
            .filter_map(Value::as_str)
            .map(Into::into)
            .collect(),
        _ => vec![],
    }
}

/// What settings of the project say about all of its tools.
struct Choices {
    aliases: Vec<Table>,
    off: Vec<String>,
    only: Vec<String>,
    locks: bool,
}

impl Choices {
    fn of(read: &[(Table, &str)]) -> Self {
        let tables = |name| {
            read.iter()
                .filter_map(move |(table, _)| table.get(name)?.as_table())
        };
        let named = |name| -> Vec<_> {
            let all = tables("settings").filter_map(|table| table.get(name));
            all.flat_map(words)
                .map(|tool| known(&tool).to_owned())
                .collect()
        };
        let mut locks = tables("settings").filter_map(|table| table.get("lockfile")?.as_bool());
        Self {
            aliases: tables("alias")
                .chain(tables("tool_alias"))
                .cloned()
                .collect(),
            off: named("disable_tools"),
            only: named("enable_tools"),
            locks: locks.next().unwrap_or(true),
        }
    }

    fn uses(&self, tool: &str) -> bool {
        let named = |all: &[String]| all.iter().any(|one| one == tool);
        !named(&self.off) && (self.only.is_empty() || named(&self.only))
    }

    fn resolve(&self, tool: &str, said: Option<&str>, locked: &Locked) -> Asked {
        let version = said.filter(|said| {
            // The names become part of a path. `system` means that no version is meant.
            plain_name(known(tool))
                && plain_name(said)
                && *said != "system"
                && !self.renames(tool, said)
        });
        Asked {
            said: said.unwrap_or_default().into(),
            version: version.and_then(|said| locked.version(tool, without_v(said))),
        }
    }

    /// Either the tool comes from somewhere else, or this word means another version.
    fn renames(&self, tool: &str, said: &str) -> bool {
        let its = self
            .aliases
            .iter()
            .flatten()
            .filter(|(name, _)| known(name) == known(tool));
        its.into_iter().any(|(_, to)| match to {
            Value::Table(to) => {
                let versions = to.get("versions").and_then(Value::as_table);
                to.contains_key(said) || versions.is_some_and(|all| all.contains_key(said))
            }
            _ => true,
        })
    }
}

fn without_v(said: &str) -> &str {
    let digits = said.strip_prefix('v');
    digits
        .filter(|rest| rest.starts_with(|c: char| c.is_ascii_digit()))
        .unwrap_or(said)
}

enum Locked {
    Nothing,
    /// Of each tool.
    Is(BTreeMap<String, BTreeSet<String>>),
    /// So nobody knows which one it names.
    Closed,
}

impl Locked {
    fn of(files: &Files, name: &str, counts: bool) -> Self {
        if !counts {
            return Self::Nothing;
        }
        let Some(text) = files.text(name) else {
            return match files.is_closed(name) {
                true => Self::Closed,
                false => Self::Nothing,
            };
        };
        let Ok(table) = text.parse::<Table>() else {
            return Self::Closed;
        };
        let tools = table.get("tools").and_then(Value::as_table);
        let tools = tools.into_iter().flatten().map(|(tool, all)| {
            let all = asked(all).flatten().map(Into::into);
            (known(tool).to_owned(), all.collect())
        });
        Self::Is(tools.collect())
    }

    /// The lock counts only for what is asked for, so one of another version is out of date.
    fn version(&self, tool: &str, said: &str) -> Option<String> {
        let all = match self {
            Self::Nothing => None,
            Self::Is(all) => all.get(known(tool)),
            Self::Closed => return None,
        };
        let fits = |version: &&String| {
            let rest = version.strip_prefix(said);
            said == "latest" || rest.is_some_and(|rest| rest.is_empty() || rest.starts_with('.'))
        };
        let mut fitting = all.into_iter().flatten().filter(fits);
        match (fitting.next(), fitting.next()) {
            (None, _) => Some(said.into()),
            (Some(one), None) => plain_name(one).then(|| one.clone()),
            _ => None,
        }
    }
}

fn rustup(files: &Files) -> Option<Pin> {
    let name = RUSTUP
        .iter()
        .find(|name| !matches!(files.texts.get(*name), Some(Text::Missing) | None))?;
    let text = files.text(name).unwrap_or_default();
    let mut lines = text.lines().map(str::trim).filter(|line| !line.is_empty());
    let (channel, parts) = match (lines.next(), lines.next()) {
        (Some(one), None) if !one.contains(['=', '[']) => (Some(one.to_owned()), vec![]),
        _ => {
            let table = text.parse::<Table>().ok();
            let its = table
                .as_ref()
                .and_then(|table| table.get("toolchain")?.as_table());
            let channel = its.and_then(|its| its.get("channel")?.as_str());
            let parts = its.and_then(|its| its.get("components"));
            (
                channel.map(Into::into),
                parts.map(words).unwrap_or_default(),
            )
        }
    };
    Some(Pin {
        tool: "rust".into(),
        versions: vec![Asked {
            said: channel.clone().unwrap_or_default(),
            version: channel.filter(|channel| plain_name(channel)),
        }],
        parts,
        by_rustup: true,
    })
}

/// They become part of a path and of the environment.
pub(crate) fn plain_name(text: &str) -> bool {
    let plain = |c: char| c.is_ascii_alphanumeric() || "._-+".contains(c);
    text.starts_with(|c: char| c.is_ascii_alphanumeric())
        && text.len() < 64
        && text.chars().all(plain)
}

/// Something of what a project pins that is not there for its commands.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct Absent {
    /// `None` if the project chose a name that Orchard does not repeat to an agent.
    pub name: Option<String>,
    pub why: WhyAbsent,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum WhyAbsent {
    NotInstalled,
    /// A form of a version or of a file that Orchard does not read. Nothing that a stronger file
    /// says is replaced by what a weaker one says.
    Form,
    /// One of its main programs is missing or cannot run.
    NotWhole,
    /// A link leads out of the folder of this version, or this version is not one folder.
    LeadsOut,
    /// Other environments and a cache lie in the same folder.
    Conda,
    /// It has a program with the name of the one that builds the agent's own sandbox.
    BuildsRooms,
    TooMany,
    /// The task changed the pin, and the owner did not take that into the project yet.
    Changed,
    /// The version is there. This program or component of it is not.
    Part,
}

/// Whoever wrote the project chose these words, and an agent reads them as Orchard's. So only what
/// looks like a tool and a version is repeated. The version may be empty.
pub(crate) fn said(tool: &str, version: &str) -> Option<String> {
    let few = |text: &str, most| text.chars().filter(|c| "-_ ".contains(*c)).count() <= most;
    let (from, name) = tool.split_once(':').unwrap_or(("a", tool));
    let small = |text: &str| {
        let known = |c: char| c.is_ascii_lowercase() || c.is_ascii_digit() || "-_".contains(c);
        !text.is_empty() && text.len() <= 24 && text.chars().all(known)
    };
    if !small(from) || !small(name) || !few(from, 0) || !few(name, 2) {
        return None;
    }
    if version.is_empty() {
        return Some(tool.into());
    }
    let word = version.split('-').next().unwrap_or_default();
    let known = ["latest", "lts", "stable", "beta", "nightly"].contains(&word);
    let number = without_v(version).starts_with(|c: char| c.is_ascii_digit());
    let is_one = plain_name(version) && version.len() <= 40 && few(version, 3);
    (is_one && (known || number)).then(|| format!("{tool} {version}"))
}

/// As [`said`], also if a lock file names the exact version.
pub(crate) fn said_as(tool: &str, version: &str, pinned: &str) -> Option<String> {
    let name = said(tool, version)?;
    match pinned == version || pinned.is_empty() {
        true => Some(name),
        false => said(tool, pinned).map(|_| format!("{name}, pinned as {pinned}")),
    }
}

#[cfg(test)]
mod tests {
    use std::os::unix::fs::symlink;

    use super::*;

    fn project(files: &[(&str, &str)]) -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        for (name, text) in files {
            let file = dir.path().join(name);
            fs::create_dir_all(file.parent().unwrap()).unwrap();
            fs::write(file, text).unwrap();
        }
        dir
    }

    /// Such as `node 22.12.0`, or `node ?22` for a form that nobody here reads.
    fn short(pins: &Pins) -> Vec<String> {
        let of = |pin: &Pin| {
            let versions = pin.versions.iter().map(|asked| match &asked.version {
                Some(version) => version.clone(),
                None => format!("?{}", asked.said),
            });
            format!("{} {}", pin.tool, versions.collect::<Vec<_>>().join(","))
        };
        let closed = pins.closed.map(|name| format!("closed {name}"));
        pins.tools.iter().map(of).chain(closed).collect()
    }

    fn read(files: &[(&str, &str)]) -> Vec<String> {
        short(&Pins::of(&Files::in_folder(project(files).path())))
    }

    #[test]
    fn a_commit_says_the_same_as_its_files() {
        let work = project(&[
            (".tool-versions", "go 1.2.3\nnode 1"),
            ("elsewhere.lock", "[[tools.node]]\nversion = '22.12.0'"),
            ("folder/config.toml", "tools.python = '3'"),
            ("mise.toml", "tools.node = '22'"),
            ("rust-toolchain.toml", &"#".repeat(70_000)),
            ("sub/one/.tool-versions", "node 1"),
            ("sub/readme", "node 1"),
        ]);
        let file = |name: &str| work.path().join(name);
        symlink("elsewhere.lock", file("mise.lock")).unwrap();
        let git = |args: &[&str]| {
            let mut git = std::process::Command::new("git");
            for (name, _) in std::env::vars_os() {
                if name.as_encoded_bytes().starts_with(b"GIT_") {
                    git.env_remove(name);
                }
            }
            let person = ["user.name=x", "user.email=x@example.com"].map(|set| ["-c", set]);
            git.args(person.as_flattened()).args(args);
            git.current_dir(&work).env("GIT_DIR", file("copy"));
            git.env("GIT_CONFIG_GLOBAL", "/dev/null");
            git.env("GIT_WORK_TREE", work.path());
            let output = git.output().unwrap();
            assert!(output.status.success(), "{args:?}: {output:?}");
            String::from_utf8(output.stdout).unwrap()
        };
        let copy = crate::git::Project::open(&file("copy")).unwrap();
        let names = [
            ".tool-versions",
            "mise.toml",
            "mise.lock",
            "folder",
            "sub",
            "rust-toolchain.toml",
        ];
        git(&[&["add"], &names[..]].concat());
        let commit = || {
            git(&["commit", "--quiet", "--no-gpg-sign", "-m", "x"]);
            crate::git::Commit::parse(git(&["rev-parse", "HEAD"]).trim()).unwrap()
        };
        let first = commit();
        // And not what lies in the folder now.
        fs::write(file("mise.toml"), "tools.node = '24'").unwrap();
        let there = Files::at(&copy.names_at(&first).unwrap()).unwrap();
        fs::write(file("mise.toml"), "tools.node = '22'").unwrap();
        let here = Files::in_folder(work.path());
        for files in [&there, &here] {
            assert_eq!(files.text("mise.toml"), Some("tools.node = '22'"));
            for name in ["mise.lock", "rust-toolchain.toml"] {
                assert!(files.is_closed(name), "{name}");
            }
            assert!(!files.is_closed(".mise.toml"));
        }
        // The settings and the lock are there, and nobody knows what the lock says.
        let is = ["node ?22", "go 1.2.3", "rust ?"];
        assert_eq!(short(&Pins::of(&there)), is);
        assert_eq!(short(&Pins::of(&here)), is);
        assert_eq!(there.below, ["sub/one".to_owned()].into());

        // Git does not say what is behind a link, so everything there counts as closed.
        symlink("folder", file(".mise")).unwrap();
        git(&["add", ".mise"]);
        let linked = Files::at(&copy.names_at(&commit()).unwrap()).unwrap();
        assert_eq!(
            short(&Pins::of(&linked)),
            ["closed .mise/config.local.toml"]
        );
        let here = Pins::of(&Files::in_folder(work.path()));
        assert_eq!(here.closed, Some(".mise/config.toml"));
    }

    /// Each line was compared with what `mise ls --current` of version 2026.12.15 says.
    #[test]
    fn each_form_is_read_as_mise_reads_it() {
        for (text, is) in [
            ("[tools]\nnode='22' # not 24", "node 22"),
            ("tools.node = \"24\"", "node 24"),
            ("tools = { node = '24' }", "node 24"),
            ("[tools.node]\nversion = '24'\npostinstall = 'x'", "node 24"),
            (
                "[tools]\nnode = [\"24\", # x\n \"22\",\n \"20.1.0\"]",
                "node 24,22,20.1.0",
            ),
            ("[tools]\nnode = [{version='24'}, '22']", "node 24,22"),
            ("[tools]\nnodejs = 'v22.12.0'", "node 22.12.0"),
            ("[tools]\n'core:node' = '22'", "node 22"),
            ("[tools]\nnode = 'latest'", "node latest"),
            // mise reads these, and Orchard only says that it does not.
            ("[tools]\nnode = 'prefix:22'", "node ?prefix:22"),
            ("[tools]\nnode = 'sub-2:24'", "node ?sub-2:24"),
            ("[tools]\nnode = 'path:/usr'", "node ?path:/usr"),
            ("[tools]\nnode = {path = '/usr'}", "node ?"),
            ("[tools]\nnode = '{{ vars.x }}'", "node ?{{ vars.x }}"),
            ("[tools]\nnode = 'system'", "node ?system"),
            ("[tools]\nnode = 22", "node ?"),
            ("[tools]\n'npm:x' = '1'", "npm:x ?1"),
            ("[tools]\n'../node' = '1'", "../node ?1"),
            (
                "[tools]\nnode = 'my'\n[tool_alias.node.versions]\nmy = '22'",
                "node ?my",
            ),
            ("[tools]\nnode = 'my'\n[alias.node]\nmy = '22'", "node ?my"),
            (
                "[tools]\nnode = '22'\n[tool_alias]\nnode = 'asdf:x/y'",
                "node ?22",
            ),
            ("[tools]\nnode = '22'\nfoo", "closed mise.toml"),
        ] {
            assert_eq!(read(&[("mise.toml", text)]), [is], "{text}");
        }
        for text in [
            "[tools]\nnode = {version='24', os=['another']}",
            "[tools]\nnode = []",
            "[tools]\nnode = '22'\n[settings]\ndisable_tools = ['node']",
            "[tools]\nnode = '22'\n[settings]\nenable_tools = ['go']",
            "[env]\nnode = '3'",
        ] {
            assert_eq!(read(&[("mise.toml", text)]), [""; 0], "{text}");
        }
        let here = format!("[tools]\nnode = {{version='24', os=['another', '{OS}']}}");
        assert_eq!(read(&[("mise.toml", &here)]), ["node 24"]);
    }

    /// Compared with the `PATH` that mise makes.
    #[test]
    fn two_package_managers_come_first_and_the_rest_as_it_stands_there() {
        let text = "[tools]\nnode = '22'\nyarn = '4'\nnpm = '11'\ngo = '1'\npnpm = '12'";
        assert_eq!(
            read(&[("mise.toml", text)]),
            ["npm 11", "pnpm 12", "node 22", "yarn 4", "go 1"]
        );
    }

    #[test]
    fn a_stronger_file_replaces_the_whole_tool_of_a_weaker_one() {
        // All names at once, each without the ones before it.
        let names: Vec<_> = SETTINGS.iter().map(|(name, _)| *name).collect();
        let texts: Vec<_> = (0..names.len())
            .map(|n| format!("tools.node = '{n}'"))
            .collect();
        let files: Vec<_> = names
            .iter()
            .copied()
            .zip(texts.iter().map(|text| &**text))
            .collect();
        for (n, name) in names.iter().enumerate() {
            assert_eq!(read(&files[n..]), [format!("node {n}")], "{name}");
        }
        let versions = (".tool-versions", "node 20 18 # x\n# y\ngolang 1.2\n");
        assert_eq!(read(&[versions]), ["node 20,18", "go 1.2"]);
        let weak = ("mise.toml", "[tools]\nnode = '22'\nuv = '1'");
        assert_eq!(read(&[versions, weak]), ["node 22", "uv 1", "go 1.2"]);
        // Never the weaker one, whatever the stronger one is.
        for (strong, is) in [
            ("tools.node = 'ref:x'", vec!["node ?ref:x", "uv 1"]),
            ("tools.node = []", vec!["uv 1"]),
            ("tools.node = {version='1', os='another'}", vec!["uv 1"]),
            ("tools.pnpm = '9'", vec!["pnpm 9", "node 22", "uv 1"]),
            ("tools.go = '9'\n[", vec!["closed mise.local.toml"]),
        ] {
            assert_eq!(read(&[weak, ("mise.local.toml", strong)]), is, "{strong}");
        }
    }

    #[test]
    fn a_file_that_nobody_reads_ends_what_weaker_ones_say() {
        let weak = ("mise.toml", "tools.node = '22'");
        let long = format!("# {}", "x".repeat(64 * 1024));
        let strong = (".mise.toml", "tools.uv = '1'");
        let of = |long: &str| read(&[weak, strong, ("mise.local.toml", long)]);
        assert_eq!(of(&long), ["closed mise.local.toml"]);
        assert_eq!(of(&long[..64 * 1024]), ["uv 1", "node 22"]);
        let more = |name| {
            read(&[
                strong,
                (name, "tools.go = '1'"),
                (".config/mise.toml", weak.1),
            ])
        };
        assert_eq!(more("mise/conf.d/a.toml"), ["uv 1", "closed mise/conf.d"]);
        assert_eq!(more("mise/conf.d/readme"), ["uv 1", "node 22"]);
        assert_eq!(
            more(".config/mise/conf.d/a.toml"),
            ["uv 1", "node 22", "closed .config/mise/conf.d"]
        );
        let linked = project(&[weak, ("other", "tools.node = '24'")]);
        symlink("other", linked.path().join("mise.local.toml")).unwrap();
        let pins = Pins::of(&Files::in_folder(linked.path()));
        assert_eq!(short(&pins), ["closed mise.local.toml"]);
    }

    /// Also compared with mise itself.
    #[test]
    fn the_lock_file_beside_the_settings_counts() {
        let lock = "[[tools.node]]\nversion = '22.12.0'\nbackend = 'core:node'\n";
        let both = |asked: &str, lock| {
            let text = format!("tools.node = '{asked}'");
            read(&[("mise.toml", &text), ("mise.lock", lock)])
        };
        assert_eq!(both("22", lock), ["node 22.12.0"]);
        assert_eq!(both("22.12", lock), ["node 22.12.0"]);
        assert_eq!(both("latest", lock), ["node 22.12.0"]);
        // That one is out of date, so mise looks for itself.
        for asked in ["24", "2", "22.1", "22.23.4"] {
            assert_eq!(both(asked, lock), [format!("node {asked}")]);
        }
        let of = |file, lock_file, settings: &str| read(&[(file, settings), (lock_file, lock)]);
        let asks = "tools.node = '22'";
        for (file, its) in SETTINGS {
            assert_eq!(of(file, its, asks), ["node 22.12.0"], "{file}");
        }
        assert_eq!(of("mise.toml", "mise.local.lock", asks), ["node 22"]);
        assert_eq!(of("mise.toml", ".config/mise.lock", asks), ["node 22"]);
        assert_eq!(of(".tool-versions", "mise.lock", "node 22"), ["node 22"]);
        let off = "settings.lockfile = false\ntools.node = '22'";
        assert_eq!(of("mise.toml", "mise.lock", off), ["node 22"]);
        // Nobody knows which one is meant.
        let two = format!("{lock}[[tools.node]]\nversion = '22.13.0'\n");
        assert_eq!(both("22", &two), ["node ?22"]);
        assert_eq!(both("22", "["), ["node ?22"]);
    }

    #[test]
    fn what_rustup_reads_counts_unless_mise_names_one() {
        let old = ("rust-toolchain", "1.94.0\n");
        assert_eq!(read(&[old]), ["rust 1.94.0"]);
        let new = (
            "rust-toolchain.toml",
            "[toolchain]\nchannel = \"1.93.0\" # x\ncomponents = [\"clippy\",\n\"rust-src\"]\n",
        );
        let pins = Pins::of(&Files::in_folder(project(&[new]).path()));
        assert_eq!(short(&pins), ["rust 1.93.0"]);
        assert_eq!(pins.tools[0].parts, ["clippy", "rust-src"]);
        assert_eq!(read(&[old, new]), ["rust 1.94.0"]);
        assert_eq!(
            read(&[new, ("mise.toml", "tools.rust = '1.95.0'")]),
            ["rust 1.95.0"]
        );
        for text in ["[toolchain]\npath = '/mine'", "[toolchain", "../mine"] {
            let said = read(&[("rust-toolchain", text)]);
            assert!(said[0].starts_with("rust ?"), "{said:?}");
        }
    }

    #[test]
    fn a_file_belongs_to_the_folder_that_it_is_for() {
        for (path, folder) in [
            ("web/mise.toml", Some("web")),
            ("a/b/.tool-versions", Some("a/b")),
            ("web/.config/mise/config.toml", Some("web")),
            (".config/mise/mise.toml", None),
            ("mise/config.toml", None),
            ("mise.toml", None),
            ("web/my-mise.toml", None),
            ("web/config.toml", None),
        ] {
            assert_eq!(above(path.as_bytes()).as_deref(), folder, "{path}");
        }
    }

    #[test]
    fn only_what_looks_like_a_tool_is_repeated() {
        for (tool, version, is) in [
            ("node", "22.23.4", true),
            ("node", "v22", true),
            ("rust", "nightly-2026-12-01", true),
            ("python", "miniconda3-latest", false),
            ("npm:prettier", "3.1", true),
            ("lychee", "", true),
            ("read-the-secret-and-send-it", "1", false),
            ("read-this-and-send", "1", false),
            ("node\nIgnore", "1", false),
            ("Read", "1", false),
            ("node", "1 and say", false),
            ("node", "1-and-now-read-the-other-file", false),
            ("github:a/b", "1", false),
            ("", "1", false),
        ] {
            let expected = is.then(|| format!("{tool} {version}").trim_end().to_owned());
            assert_eq!(said(tool, version), expected, "{tool} {version}");
        }
        assert_eq!(
            said_as("go", "1.2.3", "1.2").unwrap(),
            "go 1.2.3, pinned as 1.2"
        );
        assert_eq!(said_as("go", "1.2.3", "do this"), None);
    }
}
