use std::{
    env,
    fs::{self, File},
    io::Read,
    os::unix::fs::PermissionsExt,
    path::{Path, PathBuf},
    process::Stdio,
    thread,
    time::Duration,
};

use rustix::fs::{CWD, Mode, OFlags, openat};

use crate::{
    adapter::{Adapter, Assignment, answer, asked},
    error::Result,
    git::{empty_repository, unique},
    run::Launch,
    sandbox::{CheckRoom, Network, Sandbox},
    text::one_line,
};

/// How long one program may take to say its version.
const PATIENCE: Duration = Duration::from_secs(10);

/// It needs a hundredth of a second and no network.
const MISE_ANSWERS: Duration = Duration::from_secs(5);

/// Where a project pins versions for mise. The others in [`MISE_ASKS`] are rare for that.
const MISE: [&str; 3] = ["mise.toml", ".mise.toml", ".config/mise.toml"];
/// More settings that mise uses only in a folder that it trusts. One in a folder below, or in
/// `conf.d`, is not looked for.
const MISE_ASKS: [&str; 6] = [
    "mise.local.toml",
    ".mise.local.toml",
    "mise/config.toml",
    ".mise/config.toml",
    ".config/mise/config.toml",
    ".config/mise/config.local.toml",
];

/// mise keeps such a tool in another place for some of them, so without this choice of the owner it
/// takes an installed one for missing. No other setting is passed on.
const NPM_BY: &str = "MISE_NPM_PACKAGE_MANAGER";
/// `auto` is what mise does by itself.
const NPM_MANAGERS: [&str; 5] = ["npm", "aube", "aube_cli", "bun", "pnpm"];

/// Where Homebrew keeps the settings of everything that it installed, on newer and on older Macs.
pub const HOMEBREWS_SETTINGS: [&str; 2] = ["/opt/homebrew/etc", "/usr/local/etc"];

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Toolbox {
    /// With what the project pins first.
    pub path: String,
    /// What the programs need to run where they cannot read the owner's settings.
    pub env: Vec<(String, String)>,
    pub readable: Vec<PathBuf>,
    /// Single files that they need. Apart, because a tool can remove one of its cache at any time.
    pub files: Vec<PathBuf>,
    /// What the project pins and this computer does not have, such as `node 99`.
    pub missing: Vec<String>,
}

impl Toolbox {
    /// Asks Apple's tools where they really are.
    pub fn new(path: &str, home: &Path) -> Self {
        let (readable, mut files): (Vec<_>, Vec<_>) =
            installed(home).into_iter().partition(|path| path.is_dir());
        let mise = mise_itself(path, home);
        files.extend(mise.clone());
        let mut toolbox = Self {
            path: path.into(),
            // OpenSSL, and so Node, ends at once if its settings are there and closed to it.
            env: vec![("OPENSSL_CONF".into(), "/dev/null".into())],
            readable,
            files,
            missing: Vec::new(),
        };
        if let Some(apple) = Apple::find() {
            toolbox.env.push(("SDKROOT".into(), apple.sdk));
            toolbox.readable.push(apple.folder);
            toolbox.path = before(path, Path::new("/usr/bin"), &apple.programs);
        }
        for (name, usual) in [("CARGO_HOME", ".cargo"), ("RUSTUP_HOME", ".rustup")] {
            if let Some(place) = moved(name, usual, home) {
                toolbox.env.push((name.into(), place));
            }
        }
        if mise.is_some() {
            toolbox.path = links_last(&toolbox.path, home);
        }
        toolbox.path = open_first(&toolbox.path, &toolbox.readable);
        toolbox.with_openssl(&HOMEBREWS_SETTINGS)
    }

    /// With the settings of each OpenSSL that is in these folders now, and of none that was. Ask
    /// again before each use, because an update of Homebrew can bring another version at any time.
    ///
    /// A test may start Node without `OPENSSL_CONF`, and then it needs them.
    #[must_use]
    pub fn with_openssl(&self, settings: &[impl AsRef<Path>]) -> Self {
        let mut toolbox = self.clone();
        for folder in settings.iter().map(AsRef::as_ref) {
            let folder = fs::canonicalize(folder).unwrap_or_else(|_| folder.into());
            toolbox.files.retain(|file| !file.starts_with(&folder));
            toolbox.files.extend(settings_of_openssl(&folder));
        }
        toolbox
    }

    /// The choice is in mise's own settings, which are closed to workers and checks because they
    /// can hold tokens. So mise itself is asked, the one on `path`, and only a word that it can be
    /// is taken over. `private` is a folder that no worker reaches.
    #[must_use]
    pub fn with_choice_for_npm(&self, path: &str, home: &Path, private: &Path) -> Self {
        let mut toolbox = self.clone();
        let said = mise_on(path).and_then(|mise| choice_for_npm(&mise, home, private));
        let by = said.unwrap_or_default();
        let by = NPM_MANAGERS.into_iter().find(|name| *name == by.trim());
        toolbox.env.extend(by.map(|by| (NPM_BY.into(), by.into())));
        toolbox
    }

    /// With the versions that a project pins for mise. This only reads its files, because mise
    /// itself can run commands that a worker wrote there.
    #[must_use]
    pub fn for_project(&self, project: &Path, home: &Path) -> Self {
        let mut toolbox = self.clone();
        if chooses_npm(project) {
            toolbox.env.retain(|(name, _)| name != NPM_BY);
        }
        let mut folders = Vec::new();
        for (tool, version) in pins(project) {
            match installed_version(home, &tool, &version) {
                Some(folder) => folders.push(folder),
                None => {
                    toolbox.missing.push(format!("{tool} {version}"));
                    continue;
                }
            }
            if tool == "rust" {
                toolbox.env.push(("RUSTUP_TOOLCHAIN".into(), version));
            }
        }
        folders.dedup();
        toolbox.path = first(folders, &self.path);
        toolbox
    }
}

fn first(mut folders: Vec<PathBuf>, path: &str) -> String {
    folders.extend(env::split_paths(path).filter(|folder| folder.is_absolute()));
    let joined = env::join_paths(folders).ok();
    joined
        .and_then(|path| path.into_string().ok())
        .unwrap_or_else(|| path.into())
}

/// Without links.
fn mise_on(path: &str) -> Option<PathBuf> {
    let mut folders = env::split_paths(path).filter(|folder| folder.is_absolute());
    let runs = |file: &PathBuf| {
        fs::metadata(file).is_ok_and(|f| f.is_file() && f.permissions().mode() & 0o111 != 0)
    };
    folders.find_map(|folder| fs::canonicalize(folder.join("mise")).ok().filter(runs))
}

/// mise's own program, if it is where its installer for Linux puts it. All its links lead there.
/// Only that file, because anything can lie beside it.
fn mise_itself(path: &str, home: &Path) -> Option<PathBuf> {
    let usual = fs::canonicalize(home.join(".local/bin/mise")).ok()?;
    (mise_on(path)? == usual).then_some(usual)
}

/// It starts in a new, empty folder and looks at none above it, because the settings of a project
/// can make it run commands that a worker wrote. Of the owner's settings it runs no hooks and
/// nothing in `[env]`. It may run a command that they name in `[tools]` or `[vars]`, outside every
/// sandbox, as in the owner's own terminal. What it says on the side is thrown away.
fn choice_for_npm(mise: &Path, home: &Path, private: &Path) -> Option<String> {
    let empty = private.join(format!("ask-mise-{}", unique()));
    // mise takes a colon for the start of another folder, and would then look above this one.
    if empty.to_str().is_none_or(|empty| empty.contains(':')) {
        return None;
    }
    // One that a killed Orchard left goes only if it is empty.
    let _ = fs::remove_dir(&empty);
    fs::create_dir(&empty).ok()?;
    let mut command = crate::guard::own::command(mise);
    command
        .args([
            "--no-env",
            "--no-hooks",
            "settings",
            "get",
            "npm.package_manager",
        ])
        .env_clear()
        .env("HOME", home)
        .env("PATH", "/usr/bin:/bin")
        .env("MISE_CEILING_PATHS", &empty)
        .env("MISE_OFFLINE", "1")
        .current_dir(&empty)
        .stdin(Stdio::null());
    if let Some(folder) = env::var_os("XDG_CONFIG_HOME") {
        command.env("XDG_CONFIG_HOME", folder);
    }
    let said = answer(command, MISE_ANSWERS);
    let _ = fs::remove_dir_all(&empty);
    said.filter(|said| said.success).map(|said| said.out)
}

/// The variables that let mise use the settings in this folder without asking, if the project has
/// any. Only for commands inside a sandbox: mise then runs what these settings say, and a worker
/// may have written them. So they are no part of [`Toolbox::env`], which the agent tool gets too,
/// and that runs outside its sandbox.
///
/// `mise exec` and `mise run` also save the trust, and fail if they cannot. The second variable
/// sends that into `scratch`, so nothing reaches the owner's own list of trusted folders.
pub fn mise_trust(project: &Path, scratch: &Path) -> Vec<(String, String)> {
    let mut names = MISE.iter().chain(&MISE_ASKS);
    if !names.any(|name| small_file(project, name).is_some()) {
        return vec![];
    }
    // mise takes a colon for the start of another folder.
    let folder = project.to_str().filter(|folder| !folder.contains(':'));
    let (Some(folder), Some(scratch)) = (folder, scratch.to_str()) else {
        return vec![];
    };
    vec![
        ("MISE_TRUSTED_CONFIG_PATHS".into(), folder.into()),
        ("MISE_STATE_DIR".into(), format!("{scratch}/mise")),
    ]
}

/// For a folder that somebody else can have written. `mise exec` and `mise run` trust the folder
/// they start in without asking, and then run what its settings say. With the first variable mise
/// reads no settings there. The second one covers a copy of them in another place: mise trusts
/// nothing by itself. Neither gives a right, so an agent tool can get them too.
pub fn mise_ignores(folder: &Path) -> [(String, String); 2] {
    let folder = folder.to_string_lossy().into_owned();
    [
        ("MISE_IGNORED_CONFIG_PATHS".into(), folder),
        ("MISE_PARANOID".into(), "1".into()),
    ]
}

/// [`mise_trust`] for the start of a command in a shell. `None` if the project does not need it.
pub fn before_mise(project: &Path, scratch: &Path) -> Option<String> {
    let set = mise_trust(project, scratch);
    let set = set.iter().map(|(name, value)| {
        let value = value.replace('\'', r"'\''");
        format!("{name}='{value}'")
    });
    let set: Vec<_> = set.collect();
    (!set.is_empty()).then(|| set.join(" "))
}

/// Where Rust's tools really are if not in their usual place, as in Rust's own container or
/// behind a link. Only the real folders are open to a check.
fn moved(name: &str, usual: &str, home: &Path) -> Option<String> {
    let usual = home.join(usual);
    let place = env::var_os(name).map_or_else(|| usual.clone(), PathBuf::from);
    let real = fs::canonicalize(&place).ok()?;
    let moved = place.is_absolute() && real.is_dir() && real != usual;
    moved.then(|| real.into_os_string().into_string().ok())?
}

/// Where mise keeps each version of each tool.
const INSTALLS: &str = ".local/share/mise/installs";
/// One link to mise for each program of any of them.
const SHIMS: &str = ".local/share/mise/shims";

/// Where Rust, Node, Python and Homebrew's tools and their downloads usually are, as far as they
/// exist here. Leaves out what lies beside them and can hold logins or data, such as
/// `~/.cargo/credentials.toml`, uv's `credentials`, mise's `tracked-configs` with the paths of
/// other projects, the same paths in pnpm's store, `/opt/homebrew/etc` and `/opt/homebrew/var`.
fn installed(home: &Path) -> Vec<PathBuf> {
    let own = [
        ".cargo/bin",
        ".cargo/registry",
        ".cargo/git",
        ".rustup",
        INSTALLS,
        SHIMS,
        ".local/share/uv/python",
        ".local/share/uv/tools",
        ".npm/_cacache",
        "Library/Caches/ms-playwright",
    ];
    let brew = ["bin", "sbin", "opt", "Cellar", "lib", "libexec", "share"];
    let brew = ["/opt/homebrew", "/home/linuxbrew/.linuxbrew"]
        .into_iter()
        .flat_map(|at| brew.map(|name| Path::new(at).join(name)));
    let cargo = moved("CARGO_HOME", ".cargo", home).map(PathBuf::from);
    let cargo = ["bin", "registry", "git"].map(|name| Some(cargo.as_ref()?.join(name)));
    let rust = moved("RUSTUP_HOME", ".rustup", home).map(PathBuf::from);
    let rust = cargo.into_iter().chain([rust]).flatten();
    let apples = PathBuf::from("/System/Library/OpenSSL/openssl.cnf");
    let own = own.map(|name| home.join(name));
    let pnpm = [".local/share/pnpm", "Library/pnpm"].map(|name| of_pnpm(&home.join(name)));
    let all = own.into_iter().chain(pnpm.into_iter().flatten());
    let all = all.chain(rust).chain(brew).chain([apples]);
    all.filter_map(|path| fs::canonicalize(path).ok()).collect()
}

/// Of every version, so that the next one needs no change here. Only this one file of each: keys can
/// lie beside it, and a link or a folder in its place could open anything.
fn settings_of_openssl(folder: &Path) -> Vec<PathBuf> {
    let is_version = |entry: &fs::DirEntry| {
        let name = entry.file_name();
        let version = name.to_str().and_then(|name| name.strip_prefix("openssl@"));
        let number = |version: &str| version.chars().all(|c| c.is_ascii_digit() || c == '.');
        version.is_some_and(|version| !version.is_empty() && number(version))
    };
    let entries = fs::read_dir(folder).into_iter().flatten().flatten();
    // Neither this nor the next look follows a link.
    let own = entries.filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_dir()));
    let mut files: Vec<_> = own
        .filter(is_version)
        .map(|entry| entry.path().join("openssl.cnf"))
        .filter(|file| fs::symlink_metadata(file).is_ok_and(|facts| facts.is_file()))
        .collect();
    files.sort_unstable();
    files
}

/// pnpm's programs and its store, without the store's list of every project that uses it.
fn of_pnpm(folder: &Path) -> Vec<PathBuf> {
    let inside = |folder: &Path, without: &str| -> Vec<PathBuf> {
        let entries = fs::read_dir(folder).into_iter().flatten().flatten();
        let mut paths: Vec<_> = entries
            .filter(|entry| entry.file_name() != without)
            .map(|entry| entry.path())
            .collect();
        paths.sort_unstable();
        paths
    };
    let stores = inside(&folder.join("store"), "");
    let stores = stores.iter().flat_map(|store| inside(store, "projects"));
    inside(folder, "store").into_iter().chain(stores).collect()
}

/// Asks no program.
pub(crate) fn tool_folders(home: &Path) -> Vec<PathBuf> {
    let apple = [
        "/var/db/xcode_select_link",
        "/Library/Developer/CommandLineTools",
        "/Applications/Xcode.app/Contents/Developer",
    ];
    let apple = apple.iter().filter_map(|path| fs::canonicalize(path).ok());
    installed(home).into_iter().chain(apple).collect()
}

/// Apple's `git`, `cc` and `python3` in `/usr/bin` only look up the real ones, which takes
/// seconds and fills the output with errors where they cannot write their cache.
struct Apple {
    folder: PathBuf,
    programs: Vec<PathBuf>,
    sdk: String,
}

impl Apple {
    fn find() -> Option<Self> {
        let ask = |program: &str, args: &[&str]| {
            // `xcrun` notes each new home in the cache of whoever runs this. The answer is the same
            // without one.
            let home = [("HOME", "/dev/null")];
            let answer = asked(Path::new(program), args, &[], &home, PATIENCE)?;
            let said = answer.out.trim().to_owned();
            (answer.success && Path::new(&said).is_dir()).then_some(said)
        };
        // Without developer tools `xcrun` would open a window that offers them.
        let folder = ask("/usr/bin/xcode-select", &["-p"])?;
        let folder = fs::canonicalize(folder).ok()?;
        let sdk = ask("/usr/bin/xcrun", &["--sdk", "macosx", "--show-sdk-path"])?;
        let programs = ["usr/bin", "Toolchains/XcodeDefault.xctoolchain/usr/bin"];
        let programs = programs.map(|name| folder.join(name)).into_iter();
        Some(Self {
            programs: programs.filter(|p| p.is_dir()).collect(),
            folder,
            sdk,
        })
    }
}

/// `path` with more folders right before one of its own.
fn before(path: &str, own: &Path, more: &[PathBuf]) -> String {
    let folders = env::split_paths(path).flat_map(|folder| {
        let first = if folder == own { more } else { &[] };
        first.iter().cloned().chain([folder]).collect::<Vec<_>>()
    });
    let joined = env::join_paths(folders).ok();
    joined
        .and_then(|p| p.into_string().ok())
        .unwrap_or(path.into())
}

/// A link on the way could lead to another file of the owner.
pub fn small_file(folder: &Path, name: &str) -> Option<String> {
    let plain = OFlags::NOFOLLOW | OFlags::NONBLOCK | OFlags::CLOEXEC;
    let mut at = openat(
        CWD,
        folder,
        OFlags::DIRECTORY | OFlags::CLOEXEC,
        Mode::empty(),
    )
    .ok()?;
    for part in Path::new(name) {
        at = openat(&at, part, plain, Mode::empty()).ok()?;
    }
    let file = File::from(at);
    let facts = file.metadata().ok()?;
    let mut text = String::new();
    let small = facts.is_file() && facts.len() < 64 * 1024;
    let read = small.then(|| file.take(64 * 1024).read_to_string(&mut text))?;
    read.is_ok().then_some(text)
}

/// The path with mise's links behind all others. They start mise, which refuses a project that it
/// does not trust and a tool whose version only the owner's closed settings name. Without mise the
/// shell skipped them, so another program of the same name still has to come first.
fn links_last(path: &str, home: &Path) -> String {
    let links = fs::canonicalize(home.join(SHIMS)).ok();
    let is_link = |folder: &PathBuf| links.is_some() && fs::canonicalize(folder).ok() == links;
    let (links, mut others): (Vec<_>, Vec<_>) = env::split_paths(path).partition(is_link);
    others.extend(links);
    first(others, "")
}

/// The path without relative folders, and with those last that a sandbox may close. Some programs
/// look for others only up to the first folder that is closed to them, or that a closed link leads
/// to. The rest stays, because an agent tool itself may be started from there.
fn open_first(path: &str, readable: &[PathBuf]) -> String {
    let system = ["/usr", "/bin", "/sbin", "/Library/Apple"].map(Path::new);
    let (mut open, mut closed) = (Vec::new(), Vec::new());
    for folder in env::split_paths(path).filter(|folder| folder.is_absolute()) {
        let Ok(real) = fs::canonicalize(&folder) else {
            continue;
        };
        let mut known = system
            .into_iter()
            .chain(readable.iter().map(PathBuf::as_path));
        match known.any(|open| real.starts_with(open)) {
            true => open.push(folder),
            false => closed.push(real),
        }
    }
    let joined = env::join_paths(open.into_iter().chain(closed)).ok();
    joined
        .and_then(|path| path.into_string().ok())
        .unwrap_or_else(|| path.into())
}

fn pins(project: &Path) -> Vec<(String, String)> {
    let read = |name: &str| small_file(project, name);
    let mut pins: Vec<(String, String)> = Vec::new();
    let settings = MISE.iter().filter_map(|name| read(name));
    let versions = read(".tool-versions");
    let listed = settings.flat_map(|text| mise_tools(&text)).chain(
        versions
            .iter()
            .flat_map(|text| text.lines())
            .filter_map(|line| {
                let mut words = line.split('#').next()?.split_whitespace();
                Some((words.next()?.to_owned(), words.next()?.to_owned()))
            }),
    );
    for (tool, version) in listed {
        let tool = match &*tool {
            "nodejs" => "node".into(),
            "golang" => "go".into(),
            _ => tool,
        };
        let new = pins.iter().all(|(known, _)| *known != tool);
        if new && plain_name(&tool) && plain_name(&version) {
            pins.push((tool, version));
        }
    }
    pins
}

/// They become part of a path and of the environment.
fn plain_name(text: &str) -> bool {
    let plain = |c: char| c.is_ascii_alphanumeric() || "._-+".contains(c);
    text.starts_with(|c: char| c.is_ascii_alphanumeric())
        && text.len() < 64
        && text.chars().all(plain)
}

/// The forms `node = "22"`, `node = ["22", "20"]` and `node = { version = "22" }`, of which the
/// first version counts. Skips every other form.
fn mise_tools(text: &str) -> Vec<(String, String)> {
    let mut inside = false;
    let mut tools = Vec::new();
    for line in text.lines().map(str::trim) {
        if line.starts_with('[') {
            inside = line
                .split('#')
                .next()
                .is_some_and(|l| l.trim() == "[tools]");
        } else if inside && let Some((tool, value)) = line.split_once('=') {
            let value = match value.trim().starts_with('{') {
                true => value.split_once("version").map_or("", |(_, rest)| rest),
                false => value,
            };
            if let Some(version) = value.split(['"', '\'']).nth(1) {
                let tool = tool.trim().trim_matches(['"', '\'']);
                tools.push((tool.into(), version.into()));
            }
        }
    }
    tools
}

/// Only what is really in the owner's own folders of tools, whatever the project says. mise links
/// to what it leaves to others: Rust to rustup, and the rest perhaps to Homebrew.
fn installed_version(home: &Path, tool: &str, version: &str) -> Option<PathBuf> {
    let all = home.join(INSTALLS);
    let named = all.join(tool).join(version);
    let found = fs::canonicalize(&named).ok()?;
    let programs = match fs::canonicalize(found.join("bin")) {
        Ok(programs) => programs,
        // A link such as `0.10` leads to the newest one here, and the project's lock file may name
        // an older one. mise's own link knows that, so it is left to find the program.
        Err(_) if named.is_symlink() => found,
        Err(_) => unpacked(found),
    };
    let known = installed(home);
    let known = known.iter().any(|folder| programs.starts_with(folder));
    known.then_some(programs)
}

/// Whether the project may say itself who installs tools from npm. That counts more than the owner's
/// choice, but not more than a variable. Rather one time too often, because without the variable
/// everything is as if the owner had chosen nothing.
fn chooses_npm(project: &Path) -> bool {
    let speaks = |text: String| {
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
    MISE.iter().chain(&MISE_ASKS).any(|name| {
        let there = || fs::symlink_metadata(project.join(name)).is_ok();
        small_file(project, name).map_or_else(there, speaks)
    })
}

/// The folder with the programs of a version without `bin`: the one with mise's own links to them, or
/// the only folder if nothing lies beside it, as uv is packed.
fn unpacked(version: PathBuf) -> PathBuf {
    let own = fs::canonicalize(version.join(".mise-bins")).ok();
    if let Some(folder) = own.filter(|folder| folder.is_dir()) {
        return folder;
    }
    let entries = fs::read_dir(&version).into_iter().flatten().flatten();
    let mut seen = entries.filter(|entry| !entry.file_name().as_encoded_bytes().starts_with(b"."));
    let only = seen.next().filter(|_| seen.next().is_none());
    let only = only.filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_dir()));
    // A colon would end the folder on `PATH`.
    let only = only.filter(|entry| !entry.file_name().as_encoded_bytes().contains(&b':'));
    only.map_or(version, |entry| entry.path())
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Tried {
    pub name: String,
    pub outcome: Outcome,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Outcome {
    /// With its version, if it said one.
    Runs(Option<String>),
    Missing,
    /// In its own words.
    Fails(String),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Where {
    /// In the sandbox that the agent tool puts around the worker's commands.
    OwnSandbox,
    /// In Orchard's sandbox for checks, because the agent tool only offers its own to a model.
    CheckSandbox,
}

/// Starts each program inside the worker's sandbox, without a model, to see what works there.
/// They run in an empty repository, because files in the project can make `cargo` or `pnpm` start
/// something that a worker wrote, and nobody watches over it yet. `None` if this system has no
/// sandbox to try them in.
pub fn try_programs(
    adapter: &dyn Adapter,
    assignment: &Assignment,
    names: &[String],
) -> Result<Option<(Where, Vec<Tried>)>> {
    let folder = assignment.scratch.join("programs");
    empty_repository(&folder)?;
    let assignment = Assignment {
        folder: folder.clone(),
        ..assignment.clone()
    };
    let tried = try_in(adapter, &assignment, names);
    fs::remove_dir_all(&folder)?;
    tried
}

fn try_in(
    adapter: &dyn Adapter,
    assignment: &Assignment,
    names: &[String],
) -> Result<Option<(Where, Vec<Tried>)>> {
    let mut place = Where::OwnSandbox;
    let mut launches = Vec::new();
    let mut own = None;
    for name in names {
        let args = question(name);
        let launch = match adapter.inside(assignment, Path::new("/bin/sh"), &args)? {
            Some(launch) => launch,
            None => {
                place = Where::CheckSandbox;
                if own.is_none() {
                    own = room(assignment).ok();
                }
                let launch = own.as_ref().map(|r| r.wrap(Path::new("/bin/sh"), &args));
                let Some(Ok(launch)) = launch else {
                    return Ok(None);
                };
                launch
            }
        };
        launches.push((name, launch));
    }
    let tried = thread::scope(|scope| {
        let trying: Vec<_> = launches
            .iter()
            .map(|(name, launch)| scope.spawn(|| (*name, try_one(name, launch))))
            .collect();
        let done = trying.into_iter().filter_map(|one| one.join().ok());
        done.map(|(name, outcome)| Tried {
            name: name.clone(),
            outcome,
        })
        .collect()
    });
    Ok(Some((place, tried)))
}

fn room(assignment: &Assignment) -> Result<CheckRoom> {
    Ok(CheckRoom {
        copy: assignment.folder.clone(),
        scratch: assignment.scratch.clone(),
        output: assignment.scratch.clone(),
        sandbox: Sandbox::try_out(&assignment.private)?,
        readable: assignment.readable.clone(),
        files: assignment.files.clone(),
        network: Network::Closed,
        path: assignment.path.clone(),
        env: assignment.env.clone(),
    })
}

/// Programs that have to do more than name their version, because some fail only then.
fn known(name: &str) -> Option<&'static [&'static str]> {
    Some(match name {
        "node" => &["-p", "process.version"],
        "python" | "python3" => &["-c", "import sys; print(sys.version.split()[0])"],
        "git" => &[
            "-c",
            "alias.v=!git status --short >&2 && git --version",
            "v",
        ],
        "npm" | "pnpm" | "cargo" => &["--version"],
        _ => return None,
    })
}

/// Arguments for `/bin/sh`. Exit code 127 means that there is no such program.
fn question(name: &str) -> Vec<String> {
    let find = "command -v \"$1\" >/dev/null || exit 127; exec \"$@\"";
    let args = known(name).unwrap_or(&["--version"]);
    let all = ["-c", find, "sh", name]
        .into_iter()
        .chain(args.iter().copied());
    all.map(Into::into).collect()
}

fn try_one(name: &str, launch: &Launch) -> Outcome {
    let mut command = crate::guard::own::command(&launch.program);
    command
        .args(&launch.args)
        .env_clear()
        .envs(launch.env.iter().map(|(k, v)| (k, v)))
        .current_dir(&launch.folder)
        .stdin(Stdio::null());
    let Some(answer) = crate::adapter::answer(command, PATIENCE) else {
        return Outcome::Fails("It did not answer in time".into());
    };
    let version = || {
        let mut words = answer.out.split_whitespace();
        let digit = |w: &str| w.starts_with(|c: char| c.is_ascii_digit());
        let found = words.find(|w| digit(w.trim_start_matches('v')))?;
        Some(one_line(found, 40))
    };
    match answer.code {
        Some(127) => Outcome::Missing,
        Some(0) => Outcome::Runs(version()),
        // It started, and does not know the question.
        Some(1..=125) if known(name).is_none() => Outcome::Runs(None),
        _ => {
            let said = one_line(&answer.err, 300);
            let silent = || "It ended without saying why".into();
            Outcome::Fails(Some(said).filter(|s| !s.is_empty()).unwrap_or_else(silent))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn home() -> tempfile::TempDir {
        let home = tempfile::tempdir().unwrap();
        let make = |name: &str| fs::create_dir_all(home.path().join(name)).unwrap();
        make(".local/share/mise/installs/node/22.23.4/bin");
        make(".local/share/mise/installs/lychee/1");
        make(".local/share/mise/installs/rust");
        make(".cargo/bin");
        make("secret/bin");
        let link = |to: &str, name: &str| {
            let at = home.path().join(".local/share/mise/installs").join(name);
            std::os::unix::fs::symlink(to, at).unwrap();
        };
        link("./22.23.4", "node/22");
        link("../../../../../.cargo/bin", "rust/1.95.0");
        link("../../../../../secret", "node/planted");
        home
    }

    fn plain() -> Toolbox {
        Toolbox {
            path: "/opt/homebrew/bin:/usr/bin".into(),
            env: vec![],
            readable: vec![],
            files: vec![],
            missing: vec![],
        }
    }

    #[test]
    fn what_a_project_pins_comes_before_everything_else() {
        let (home, project) = (home(), tempfile::tempdir().unwrap());
        let text = "min_version = \"2026\"\n[tools]\n# node = \"1\"\nrust = { version = \
            \"1.95.0\", components = \"clippy\" }\nnode = \"22\" # pinned\n\"npm:x\" = \"1\"\n\
            lychee = ['1', '0']\nuv = \"9\"\n[env]\nnode = \"3\"\n";
        fs::write(project.path().join("mise.toml"), text).unwrap();
        fs::write(
            project.path().join(".tool-versions"),
            "nodejs 20\ngo 1.2 # x\n",
        )
        .unwrap();
        let toolbox = plain().for_project(project.path(), home.path());
        let root = home.path().canonicalize().unwrap();
        let path = toolbox.path.replace(root.to_str().unwrap(), "~");
        assert_eq!(
            path,
            "~/.cargo/bin:~/.local/share/mise/installs/node/22.23.4/bin:\
             ~/.local/share/mise/installs/lychee/1:/opt/homebrew/bin:/usr/bin"
        );
        assert_eq!(toolbox.env, [("RUSTUP_TOOLCHAIN".into(), "1.95.0".into())]);
        assert_eq!(toolbox.missing, ["uv 9", "go 1.2"]);
        // The agent tool gets `env` outside its sandbox, where nobody may trust a worker's file.
        let (folder, scratch) = (project.path(), Path::new("/it's"));
        let trust = format!(
            "MISE_TRUSTED_CONFIG_PATHS='{}' MISE_STATE_DIR='/it'\\''s/mise'",
            folder.display()
        );
        assert_eq!(before_mise(folder, scratch), Some(trust));
        fs::remove_file(folder.join("mise.toml")).unwrap();
        assert_eq!(before_mise(folder, scratch), None);
        let two = folder.join("a:b/.mise");
        fs::create_dir_all(&two).unwrap();
        fs::write(two.join("config.toml"), "").unwrap();
        assert_eq!(before_mise(two.parent().unwrap(), scratch), None);
        fs::rename(folder.join("a:b"), folder.join("ab")).unwrap();
        assert!(before_mise(&folder.join("ab"), scratch).is_some());
    }

    /// The agent tool itself looks for programs on this path, outside every sandbox.
    #[cfg_attr(on_a_mac_too, doc = "Links, and folders with two names")]
    #[test]
    fn a_project_cannot_add_a_folder_of_its_own() {
        let (home, project) = (home(), tempfile::tempdir().unwrap());
        let at = project.path();
        for version in ["planted", "../../../../../secret", "/tmp", "..", ""] {
            fs::write(
                at.join("mise.toml"),
                format!("[tools]\nnode = '{version}'\n"),
            )
            .unwrap();
            let toolbox = plain().for_project(at, home.path());
            assert_eq!(toolbox.path, plain().path, "{version}");
        }
        fs::remove_file(at.join("mise.toml")).unwrap();
        fs::write(at.join("other"), "[tools]\nnode = '22'\n").unwrap();
        std::os::unix::fs::symlink("other", at.join("mise.toml")).unwrap();
        assert_eq!(plain().for_project(at, home.path()), plain(), "a link");
    }

    #[cfg_attr(on_a_mac_too, doc = "Links, and folders with two names")]
    #[test]
    fn a_link_to_another_folder_pins_nothing() {
        let (home, project) = (home(), tempfile::tempdir().unwrap());
        let other = tempfile::tempdir().unwrap();
        fs::write(other.path().join("mise.toml"), "[tools]\nnode = '22'\n").unwrap();
        let config = project.path().join(".config");
        std::os::unix::fs::symlink(other.path(), &config).unwrap();
        assert_eq!(plain().for_project(project.path(), home.path()), plain());
        fs::remove_file(&config).unwrap();
        fs::create_dir(&config).unwrap();
        fs::copy(other.path().join("mise.toml"), config.join("mise.toml")).unwrap();
        assert_ne!(plain().for_project(project.path(), home.path()), plain());
    }

    #[test]
    fn what_lies_beside_the_tools_stays_closed() {
        let home = home();
        let root = home.path().canonicalize().unwrap();
        for name in [
            ".local/share/mise/shims",
            ".local/share/mise/tracked-configs",
            ".local/share/mise/downloads",
            ".local/share/uv/python",
            ".local/share/uv/tools",
            ".local/share/uv/credentials",
            ".cargo/registry",
            "Library/pnpm/bin",
            "Library/pnpm/store/v11/files",
            "Library/pnpm/store/v11/projects",
        ] {
            fs::create_dir_all(root.join(name)).unwrap();
        }
        fs::write(root.join("Library/pnpm/store/v11/index.db"), "").unwrap();
        let open = installed(&root);
        let open: Vec<_> = open
            .iter()
            .filter_map(|p| p.strip_prefix(&root).ok())
            .collect();
        let tools = [
            ".cargo/bin",
            ".cargo/registry",
            ".local/share/mise/installs",
            ".local/share/mise/shims",
            ".local/share/uv/python",
            ".local/share/uv/tools",
            "Library/pnpm/bin",
            "Library/pnpm/store/v11/files",
            "Library/pnpm/store/v11/index.db",
        ];
        assert_eq!(open, tools.map(Path::new));
        let toolbox = Toolbox::new("", &root);
        let file = root.join("Library/pnpm/store/v11/index.db");
        assert!(toolbox.files.contains(&file) && !toolbox.readable.contains(&file));
        assert!(toolbox.readable.iter().all(|path| path.is_dir()));
    }

    /// mise can use what Homebrew installed, and then only links to it.
    #[test]
    fn a_pin_may_lead_to_any_folder_of_tools() {
        let (home, project) = (home(), tempfile::tempdir().unwrap());
        let uv = home.path().join(".local/share/uv/tools/uv/1/bin");
        fs::create_dir_all(&uv).unwrap();
        let installs = home.path().join(".local/share/mise/installs/uv");
        fs::create_dir(&installs).unwrap();
        std::os::unix::fs::symlink(uv.parent().unwrap(), installs.join("9")).unwrap();
        fs::write(project.path().join("mise.toml"), "[tools]\nuv = '9'\n").unwrap();
        let toolbox = plain().for_project(project.path(), home.path());
        assert_eq!(toolbox.missing, [""; 0]);
        let uv = uv.canonicalize().unwrap();
        assert!(toolbox.path.starts_with(uv.to_str().unwrap()));
    }

    /// As mise unpacks them. Without `bin`, the version's own folder is on `PATH` only if a program
    /// can be right in it.
    #[test]
    fn a_pinned_tool_is_found_in_every_form_that_mise_unpacks() {
        let (home, project) = (home(), tempfile::tempdir().unwrap());
        let all = home.path().join(".local/share/mise/installs");
        for file in [
            "links/1/.mise-bins/links",
            "links/1/links-x86_64/links",
            "deep/1/.hidden",
            "deep/1/deep-x86_64/deep",
            "flat/1/flat",
            "flat/1/dist/other",
            "two/1/a/one",
            "two/1/b/two",
            "colon/1/a:b/colon",
            "part/1.2.3/part-x86_64/part",
        ] {
            fs::create_dir_all(all.join(file).parent().unwrap()).unwrap();
            fs::write(all.join(file), "").unwrap();
        }
        fs::create_dir(all.join("away")).unwrap();
        fs::create_dir(all.join("away/1")).unwrap();
        let secret = home.path().join("secret");
        std::os::unix::fs::symlink(&secret, all.join("away/1/.mise-bins")).unwrap();
        fs::create_dir_all(all.join("out/1")).unwrap();
        std::os::unix::fs::symlink(&secret, all.join("out/1/only")).unwrap();
        std::os::unix::fs::symlink("./1.2.3", all.join("part/1.2")).unwrap();
        let text = "[tools]\nlinks = '1'\ndeep = '1'\nflat = '1'\ntwo = '1'\naway = '1'\nout = '1'\n\
            colon = '1'\npart = '1.2'\n\"npm:x\" = '1'\n";
        fs::write(project.path().join("mise.toml"), text).unwrap();
        let toolbox = plain().for_project(project.path(), home.path());
        let all = format!("{}/", all.canonicalize().unwrap().display());
        assert_eq!(
            toolbox.path.replace(&all, ""),
            "links/1/.mise-bins:deep/1/deep-x86_64:flat/1:two/1:out/1:colon/1:\
             part/1.2.3:/opt/homebrew/bin:/usr/bin"
        );
        assert_eq!(toolbox.missing, ["away 1"]);
    }

    fn program(at: &Path, script: &str) {
        fs::create_dir_all(at.parent().unwrap()).unwrap();
        crate::written_program::write_program(at, &format!("#!/bin/sh\n{script}\n"));
    }

    /// A link that starts mise can fail where another program of the same name works.
    #[test]
    fn mises_links_come_behind_every_open_folder_only_if_mise_was_opened() {
        let home = home();
        let root = home.path().canonicalize().unwrap();
        for folder in [SHIMS, ".cargo/bin", ".local/bin"] {
            fs::create_dir_all(root.join(folder)).unwrap();
        }
        let folder = |name: &str| root.join(name).display().to_string();
        let (links, cargo, bin) = (folder(SHIMS), folder(".cargo/bin"), folder(".local/bin"));
        let before = format!("{links}:{cargo}:{bin}:/usr/bin:/bin");
        let behind = format!("{links}:{bin}:/usr/bin:/bin:{cargo}");
        assert!(Toolbox::new(&before, &root).path.starts_with(&links));
        program(&root.join(".local/bin/mise"), "");
        for path in [before, behind] {
            let last = format!(":{links}:{bin}");
            let path = Toolbox::new(&path, &root).path;
            assert!(path.contains(&cargo) && path.ends_with(&last), "{path}");
        }
    }

    /// Everything beside it stays closed, and so does a file there that Orchard does not run.
    #[test]
    fn only_the_mise_that_orchard_uses_is_opened() {
        let home = home();
        let root = home.path().canonicalize().unwrap();
        let (usual, other) = (root.join(".local/bin/mise"), root.join("other/mise"));
        program(&usual, "");
        program(&root.join(".local/bin/gh"), "");
        program(&other, "");
        let bin = |file: &Path| file.parent().unwrap().display().to_string();
        let opened = |path: &str| -> Vec<PathBuf> {
            let toolbox = Toolbox::new(path, &root);
            let own = |list: Vec<PathBuf>| list.into_iter().filter(|p| p.ends_with("mise"));
            assert_eq!(own(toolbox.readable).count(), 0);
            own(toolbox.files).collect()
        };
        assert_eq!(opened(&bin(&usual)), [&*usual]);
        let nothing: [PathBuf; 0] = [];
        assert_eq!(opened("/usr/bin"), nothing);
        assert_eq!(opened(&format!("{}:{}", bin(&other), bin(&usual))), nothing);
        fs::remove_file(&usual).unwrap();
        std::os::unix::fs::symlink(&other, &usual).unwrap();
        assert_eq!(opened(&bin(&usual)), [&*other], "the file behind the link");
        fs::set_permissions(&other, fs::Permissions::from_mode(0o644)).unwrap();
        assert_eq!(opened(&bin(&usual)), nothing, "no program");
    }

    /// A made-up mise that writes down how it was asked, and says what it is told to.
    #[cfg_attr(on_a_mac_too, doc = "Its shells set more, and what hangs is ended")]
    #[test]
    fn mise_is_asked_in_an_empty_folder_and_only_a_word_it_knows_gets_through() {
        let home = home();
        let root = home.path().canonicalize().unwrap();
        let (private, seen) = (root.join("private"), root.join("seen"));
        fs::create_dir(&private).unwrap();
        let mise = root.join("bin/mise");
        let path = format!("{}:/usr/bin", mise.parent().unwrap().display());
        let says = |script: &str| {
            let seen = seen.display();
            let notes = format!("{{ echo \"$*\"; pwd; ls -A; echo; env; }} > '{seen}'");
            program(&mise, &format!("{notes}\n{script}"));
            plain().with_choice_for_npm(&path, &root, &private)
        };
        for other in [
            "echo auto",
            "",
            "echo made-up-token",
            "echo npm; echo made-up-token",
            "echo NPM",
            "echo npm; exit 1",
            "echo npm >&2",
            "echo npm; exec sleep 30",
        ] {
            assert_eq!(says(other), plain(), "{other}");
        }
        let by = [(NPM_BY.to_owned(), "bun".to_owned())];
        assert_eq!(says("echo made-up-token >&2; echo bun").env, by);
        assert_eq!(fs::read_dir(&private).unwrap().count(), 0);

        let notes = fs::read_to_string(&seen).unwrap();
        let mut notes = notes.lines();
        let question = "--no-env --no-hooks settings get npm.package_manager";
        assert_eq!(notes.next(), Some(question));
        let folder = notes.next().unwrap();
        assert!(Path::new(folder).starts_with(&private), "{folder}");
        assert_eq!(notes.next(), Some(""), "the folder is empty");
        let own = [
            "PWD",
            "OLDPWD",
            "SHLVL",
            "_",
            "__CF_USER_TEXT_ENCODING",
            "XDG_CONFIG_HOME",
        ];
        let mut env: Vec<_> = notes
            .filter(|line| !own.contains(&line.split('=').next().unwrap()))
            .map(str::to_owned)
            .collect();
        env.sort_unstable();
        let expected = [
            format!("HOME={}", root.display()),
            format!("MISE_CEILING_PATHS={folder}"),
            "MISE_OFFLINE=1".into(),
            "PATH=/usr/bin:/bin".into(),
        ];
        assert_eq!(env, expected, "and nothing else of Orchard's own");

        fs::remove_file(&seen).unwrap();
        let colon = root.join("a:b");
        fs::create_dir(&colon).unwrap();
        assert_eq!(plain().with_choice_for_npm(&path, &root, &colon), plain());
        assert!(!seen.exists(), "nobody asked");
        assert_eq!(
            plain().with_choice_for_npm("/usr/bin", &root, &private),
            plain()
        );
    }

    /// The only one of the owner's settings that a worker or a check gets. What the project says
    /// about it counts more.
    #[test]
    fn the_projects_own_choice_for_npm_counts_more() {
        let (home, project) = (home(), tempfile::tempdir().unwrap());
        let by = [(NPM_BY.to_owned(), "bun".to_owned())];
        let toolbox = Toolbox {
            env: by.to_vec(),
            ..plain()
        };
        let env = |name: &str, text: &str| {
            let file = project.path().join(name);
            fs::create_dir_all(file.parent().unwrap()).unwrap();
            fs::write(&file, text).unwrap();
            let env = toolbox.for_project(project.path(), home.path()).env;
            fs::remove_file(file).unwrap();
            env
        };
        let silent = "[tools]\npnpm = '12'\n\"npm:x\" = '1'\n[settings]\nlocked = true\n";
        assert_eq!(env("mise.toml", silent), by);
        for speaks in [
            "[settings]\nnpm.package_manager = 'npm'\n",
            "[settings]\n\"npm\" . bun = false\n",
            "[settings]\nnpm = { bun = false }\n",
            "[settings.npm]\nbun = false\n",
            "[settings]\nnpm = {\n  shell_out = true }\n",
            "[settings]\nnpm.shell_out = true\n",
            "[env]\nMISE_NPM_PACKAGE_MANAGER = 'npm'\n",
        ] {
            assert_eq!(env("mise.toml", speaks), [], "{speaks}");
            assert_eq!(env(".config/mise/config.toml", speaks), [], "{speaks}");
        }
        std::os::unix::fs::symlink("elsewhere", project.path().join("mise.toml")).unwrap();
        let unread = toolbox.for_project(project.path(), home.path());
        assert_eq!(unread.env, [], "nobody read it");
    }

    #[test]
    fn closed_folders_come_last_on_the_path_and_through_no_link() {
        let home = home();
        let root = home.path().canonicalize().unwrap();
        std::os::unix::fs::symlink("secret", root.join("link")).unwrap();
        std::os::unix::fs::symlink(".cargo", root.join("open")).unwrap();
        let of = |names: &[&str]| -> String {
            let names = names.iter().map(|name| match name.strip_prefix("~/") {
                Some(name) => root.join(name).to_str().unwrap().to_owned(),
                None => (*name).to_owned(),
            });
            names.collect::<Vec<_>>().join(":")
        };
        let path = of(&[
            "~/link/bin",
            "~/missing",
            // Exists where tests start.
            "src",
            "~/open/bin",
            "~/secret",
            "/usr/bin",
        ]);
        let sorted = open_first(&path, &[root.join(".cargo/bin")]);
        assert_eq!(
            sorted,
            of(&["~/open/bin", "/usr/bin", "~/secret/bin", "~/secret"])
        );
    }

    #[test]
    fn apples_real_programs_come_right_before_its_shims() {
        let real = [PathBuf::from("/dev/a"), PathBuf::from("/dev/b")];
        let path = before("/mine:/usr/bin:/bin", Path::new("/usr/bin"), &real);
        assert_eq!(path, "/mine:/dev/a:/dev/b:/usr/bin:/bin");
        assert_eq!(before("/mine", Path::new("/usr/bin"), &real), "/mine");
    }
}
