//! Bubblewrap builds a place from nothing: only what is named here exists in it. It needs no
//! rights, but the system must let it make namespaces.

use std::{
    collections::{BTreeMap, BTreeSet},
    env,
    ffi::OsStr,
    fs,
    os::{
        fd::AsRawFd,
        unix::fs::{MetadataExt, OpenOptionsExt, PermissionsExt},
    },
    path::{Path, PathBuf},
    process::{Command, Output},
    time::Duration,
};

use super::{
    CheckRoom, Sandbox,
    filter::{Whose, filter},
    leads_elsewhere,
};
use crate::{
    error::{Error, Result, refused},
    git::{command::output_within, remove, unique},
    in_room::Inside,
    leash::lifeline,
    limits::InRoom,
    run::GuardCommand,
    way_out::{DOOR, Secret, WayOut},
};

const SHELL: &str = "/bin/sh";

/// Bubblewrap reads the filter from an open file. The shell opens it and becomes bubblewrap.
const OPEN_FILTER: &str = r#"filter=$1; shift; exec "$@" 9<"$filter""#;
/// When its whole group is asked to stop, bubblewrap must stay until the inner half has ended by
/// itself. That one listens again.
const OPEN_FILTER_AND_STAY: &str =
    r#"trap '' TERM INT HUP; filter=$1; shift; exec "$@" 9<"$filter""#;

/// Programs and libraries. Often links into the first.
pub(crate) const SYSTEM: [&str; 7] = [
    "/usr", "/bin", "/sbin", "/lib", "/lib32", "/lib64", "/libx32",
];
/// What programs need to start, of a folder that can also hold keys, logins and other settings.
pub(crate) const SETTINGS: [&str; 21] = [
    "/etc/alternatives",
    "/etc/ca-certificates",
    "/etc/crypto-policies",
    "/etc/debian_version",
    "/etc/group",
    "/etc/ld.so.cache",
    "/etc/ld.so.conf",
    "/etc/ld.so.conf.d",
    "/etc/localtime",
    "/etc/mime.types",
    "/etc/nsswitch.conf",
    "/etc/os-release",
    "/etc/passwd",
    "/etc/pki/ca-trust/extracted",
    "/etc/pki/tls/certs",
    "/etc/pki/tls/openssl.cnf",
    "/etc/protocols",
    "/etc/services",
    "/etc/ssl/certs",
    "/etc/ssl/openssl.cnf",
    "/etc/timezone",
];
/// Settings and data of servers that the owner installed by hand.
pub(crate) const SERVERS: [&str; 2] = ["/usr/local/etc", "/usr/local/var"];
const DEVICES: [&str; 5] = [
    "/dev/null",
    "/dev/zero",
    "/dev/full",
    "/dev/random",
    "/dev/urandom",
];

/// What this system allows. Every promise but the one in [`OTHERS_SHOW`] holds in all of them.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Way {
    /// As on a real computer.
    Whole,
    /// Many containers refuse a process list of its own, so the check sees the container's.
    TheirList,
    /// Some also refuse to make the places in memory read-only that hold the folders together, so
    /// a check could open them again. What it writes there nobody else sees, and it is gone with it.
    TheirListAndOpenMemory,
}

const OTHERS_SHOW: &str = "This container does not let a check have a process list of its own. So \
    this check could read the names and the command lines of all programs in the container, with \
    any password in them. It could also list the container's network connections, sockets and \
    mounted folders. It could not stop the programs, connect to them or read their memory, \
    variables or files. To close this, start the container with --security-opt unmask=ALL, and \
    where that is not enough also with --security-opt label=disable.";

/// How long one try may take, also on a busy computer.
const TRY: Duration = Duration::from_secs(10);

#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct How {
    way: Way,
    written: Written,
}

/// Starts a program in an empty room, because no setting and no file says whether that works.
///
/// It ends by itself or after [`TRY`], also if Orchard dies meanwhile. So it is not told to die
/// with Orchard: the inner half of bubblewrap waits for a sign from the outer one, and would wait
/// for ever if that one died right before it. In a group of its own, because Ctrl-C would do the
/// same.
pub(super) fn try_out(private: &Path) -> Result<Sandbox> {
    let written = Written::to(private)?;
    let path = env::var_os("PATH").unwrap_or_default();
    let all = candidates(&path, private);
    let Some(first) = all.first() else {
        return refused(none_found(&setting));
    };
    let mut said = None;
    for way in [Way::Whole, Way::TheirList, Way::TheirListAndOpenMemory] {
        for bwrap in &all {
            let mut command = Command::new(SHELL);
            command
                .args(["-c", OPEN_FILTER, "sh"])
                .args([&written.filter, bwrap])
                .args(flags())
                .args(system(way, &written.hosts))
                .args(ending(way))
                .args(["--", "/usr/bin/true"])
                .env_clear()
                .current_dir("/");
            let output = output_within("Bubblewrap", command, TRY, &[])
                .map_err(|error| Error::Refused(format!("Checks cannot run: {error}")))?;
            if output.status.success() {
                return Ok(Sandbox {
                    program: bwrap.clone(),
                    notice: (way != Way::Whole).then_some(OTHERS_SHOW),
                    private: private.into(),
                    how: How { way, written },
                });
            }
            said.get_or_insert(output.stderr);
        }
    }
    let said = String::from_utf8_lossy(&said.unwrap_or_default()).into_owned();
    refused(why(first, &said, &setting))
}

fn setting(name: &str) -> Option<String> {
    fs::read_to_string(Path::new("/proc/sys").join(name)).ok()
}

/// The system's own, and every other one on the owner's path that is not in danger.
fn candidates(path: &OsStr, private: &Path) -> Vec<PathBuf> {
    let folders = env::split_paths(path).filter(|folder| folder.is_absolute());
    let mut all: Vec<PathBuf> = Vec::new();
    for folder in ["/usr/bin".into()].into_iter().chain(folders) {
        if let Ok(program) = fs::canonicalize(folder.join("bwrap"))
            && program.is_file()
            && !all.contains(&program)
            && !dangers(&program, private).contains(&true)
        {
            all.push(program);
        }
    }
    all
}

/// Whether a worker or a check could have put a program there: into Orchard's own folders, into a
/// repository, or where anyone may write.
fn dangers(program: &Path, private: &Path) -> [bool; 3] {
    let home = env::home_dir().and_then(|home| fs::canonicalize(home).ok());
    let ours = private.parent().unwrap_or(private);
    // The home folder itself may be a repository of the owner's settings.
    let mut above = program.ancestors().skip(1);
    let project = above.any(|folder| {
        Some(folder) != home.as_deref() && fs::symlink_metadata(folder.join(".git")).is_ok()
    });
    let anyone = program.ancestors().any(|path| {
        fs::metadata(path).map_or(true, |facts| facts.permissions().mode() & 0o002 != 0)
    });
    [program.starts_with(ours), project, anyone]
}

const NO_BWRAP: &str = "Checks cannot run: Orchard found no bubblewrap, which keeps them away from \
    your files and the network. Ask an administrator to install it. On Ubuntu and Debian: sudo \
    apt install bubblewrap. On Fedora: sudo dnf install bubblewrap.";

/// Says at once what else Ubuntu needs, so that nobody installs it only to be sent back.
fn none_found(setting: &dyn Fn(&str) -> Option<String>) -> String {
    match setting(APPARMOR).is_some_and(|text| text.trim() == "1") {
        true => format!(
            "Checks cannot run: Orchard found no bubblewrap, which keeps them away from your files \
             and the network. {NO_PROFILE}"
        ),
        false => NO_BWRAP.into(),
    }
}

const APPARMOR: &str = "kernel/apparmor_restrict_unprivileged_userns";

const NO_PROFILE: &str = "An administrator has to install it if it is missing, and switch on its \
    profile once, which is for /usr/bin/bwrap only: sudo apt install bubblewrap apparmor-profiles && sudo install -m 644 \
    /usr/share/apparmor/extra-profiles/bwrap-userns-restrict /etc/apparmor.d/ && sudo \
    apparmor_parser -r /etc/apparmor.d/bwrap-userns-restrict";

/// For something that was tried and failed. `setting` reads one of the kernel's.
fn why(bwrap: &Path, said: &str, setting: &dyn Fn(&str) -> Option<String>) -> String {
    let is = |name: &str, value: &str| setting(name).is_some_and(|text| text.trim() == value);
    for (name, value, better) in [
        ("user/max_user_namespaces", "0", "10000"),
        ("kernel/unprivileged_userns_clone", "0", "1"),
    ] {
        if is(name, value) {
            let name = name.replace('/', ".");
            return format!(
                "Checks cannot run: user namespaces are switched off on this computer, and \
                 bubblewrap needs them. An administrator can switch them on: echo \
                 {name}={better} | sudo tee /etc/sysctl.d/60-orchard.conf && sudo sysctl --system"
            );
        }
    }
    if is(APPARMOR, "1") {
        return format!(
            "Checks cannot run: AppArmor does not let {} build a sandbox. {NO_PROFILE}",
            bwrap.display()
        );
    }
    let said = said.lines().next().unwrap_or("nothing").trim();
    format!(
        "Checks cannot run: this system does not let {} build a sandbox. In a container, whoever \
         starts it has to allow user namespaces. For Docker that is --security-opt \
         seccomp=unconfined --security-opt apparmor=unconfined. Bubblewrap said: {said}",
        bwrap.display()
    )
}

/// With a leash, the program is the first process of the room, and the kernel ends all others with
/// it.
pub(super) fn command(
    room: &CheckRoom,
    program: &Path,
    args: &[String],
    leashed: bool,
) -> Result<(PathBuf, Vec<String>)> {
    let Sandbox {
        program: bwrap,
        how,
        ..
    } = &room.sandbox;
    let How { way, written } = how;
    let script = if leashed {
        OPEN_FILTER_AND_STAY
    } else {
        OPEN_FILTER
    };
    let mut all: Vec<PathBuf> = ["-c", script, "sh"].map(Into::into).into();
    all.extend([written.filter.clone(), bwrap.clone()]);
    all.extend(flags().map(Into::into));
    all.push(WITH_PARENT.into());
    if leashed {
        all.push("--as-pid-1".into());
    }
    all.extend(system(*way, &written.hosts));
    all.extend(folders(&room.shown(), &room.sandbox.private, *way));
    all.extend(ending(*way).map(Into::into));
    all.extend(["--chdir".into(), room.copy.clone()]);
    all.extend(["--".into(), program.into()]);
    let text = |path: PathBuf| path.into_os_string().into_string();
    let Ok(mut all) = all
        .into_iter()
        .map(text)
        .collect::<std::result::Result<Vec<_>, _>>()
    else {
        return refused("Every path must be plain text");
    };
    all.extend_from_slice(args);
    Ok((SHELL.into(), all))
}

fn flags() -> impl Iterator<Item = &'static str> {
    // The first is also part of the second, but there it is skipped where it does not work.
    "--unshare-user --unshare-all --cap-drop ALL --new-session --seccomp 9".split(' ')
}

/// For everything that does not end by itself at once.
const WITH_PARENT: &str = "--die-with-parent";

/// The system's programs and settings, for every room.
fn programs(hosts: &Path) -> Vec<PathBuf> {
    let mut all: Vec<PathBuf> = Vec::new();
    for folder in SYSTEM {
        all.extend(match fs::read_link(folder) {
            Ok(to) => ["--symlink".into(), to, folder.into()],
            Err(_) => ["--ro-bind-try", folder, folder].map(Into::into),
        });
    }
    all.extend(["--ro-bind".into(), hosts.into(), "/etc/hosts".into()]);
    for path in SETTINGS {
        all.extend(["--ro-bind-try", path, path].map(PathBuf::from));
    }
    all
}

fn system(way: Way, hosts: &Path) -> Vec<PathBuf> {
    let mut all = programs(hosts);
    let mut add = |words: &[&str]| all.extend(words.iter().map(PathBuf::from));
    match way {
        Way::Whole => add(&["--proc", "/proc", "--remount-ro", "/proc"]),
        _ => add(&["--ro-bind", "/proc", "/proc"]),
    }
    // No terminals: one of them may be where the owner types a password.
    add(&["--tmpfs", "/dev"]);
    for device in DEVICES {
        add(&["--dev-bind", device, device]);
    }
    for (name, to) in [
        ("fd", ""),
        ("stdin", "/0"),
        ("stdout", "/1"),
        ("stderr", "/2"),
    ] {
        let to = format!("/proc/self/fd{to}");
        add(&["--symlink", &to, &format!("/dev/{name}")]);
    }
    add(closed(way));
    add(&["/dev"]);
    all
}

/// An agent brings a sandbox of its own for its commands, so it needs what a check does not get:
/// it may make namespaces, and its process list is not closed to changes. It has terminals, all of
/// them its own.
const AGENT: &str = "--unshare-user --unshare-all --cap-drop ALL --new-session";

const AGENT_OWN: &str = "--proc /proc --dev /dev --perms 1777 --tmpfs /tmp";
/// What an agent does for its commands, to see whether that works.
const SECOND_ROOM: &str = "--unshare-all --ro-bind / / --proc /proc --dev /dev -- /usr/bin/true";

/// The outer half stays when everything is asked to stop, so that the agent has its time to end.
fn agent(
    shown: &[(&'static str, &Path)],
    emptied: &[PathBuf],
    door: &Path,
    sandbox: &Sandbox,
    folder: &Path,
    with_parent: Option<&str>,
) -> Vec<PathBuf> {
    let mut all: Vec<PathBuf> = ["-c", OPEN_FILTER_AND_STAY, "sh"].map(Into::into).into();
    let filter = &sandbox.how.written.agents_filter;
    all.extend([filter.clone(), sandbox.program.clone()]);
    all.extend(AGENT.split(' ').map(PathBuf::from));
    all.extend(
        ["--seccomp", "9"]
            .into_iter()
            .chain(with_parent)
            .map(PathBuf::from),
    );
    all.extend(programs(&sandbox.how.written.hosts));
    // Before the folders, because one of them can lie in there.
    all.extend(AGENT_OWN.split(' ').map(PathBuf::from));
    all.extend(folders(shown, &sandbox.private, Way::Whole));
    // No device: the agent's own sandbox opens none, and a program can end over a file that it sees
    // and may not read.
    let Written {
        nothing, settings, ..
    } = &sandbox.how.written;
    for path in emptied {
        let (is_xml, path) = (
            path.extension().is_some_and(|end| end == "xml"),
            path.clone(),
        );
        all.extend(match (path.is_dir(), is_xml) {
            (true, _) => ["--tmpfs".into(), path.clone(), "--remount-ro".into(), path].to_vec(),
            (false, true) => vec!["--ro-bind".into(), settings.clone(), path],
            (false, false) => vec!["--ro-bind".into(), nothing.clone(), path],
        });
    }
    all.extend(["--ro-bind".into(), door.into(), DOOR.into()]);
    all.extend(ending(Way::Whole).map(PathBuf::from));
    all.extend(["--chdir".into(), folder.into(), "--".into()]);
    all
}

/// The program that builds the room, its arguments, and what each path in it was made of.
pub(super) fn agent_command(
    shown: &[(&'static str, &Path)],
    emptied: &[PathBuf],
    door: &Path,
    sandbox: &Sandbox,
    folder: &Path,
) -> Result<(PathBuf, Vec<PathBuf>, Ids)> {
    let ids: Result<_> = shown
        .iter()
        .map(|(_, path)| Ok(((*path).into(), at(path)?)))
        .collect();
    let args = agent(shown, emptied, door, sandbox, folder, Some(WITH_PARENT));
    Ok((SHELL.into(), args, ids?))
}

/// For a tool that Orchard runs with its own sandbox, only another network. It keeps the process
/// list, so the guard goes on seeing everything below it.
/// In a session of its own, or it could write a command into the terminal that Orchard runs in.
const TOOL: &str =
    "--unshare-user --unshare-net --cap-drop ALL --new-session --seccomp 9 --dev-bind / /";
/// Services that look up a name for whoever asks, so a name could leave the computer with something
/// in it. They are files, so another network does not close them.
const LOOK_UP: [&str; 2] = [
    "/run/systemd/resolve/io.systemd.Resolve",
    "/run/nscd/socket",
];
const SECOND_NETWORK: &str =
    "--unshare-user --unshare-pid --unshare-net --ro-bind / / --dev /dev -- /usr/bin/true";

/// The program that builds that network, and its arguments up to the program in it.
pub(super) fn tool_command(sandbox: &Sandbox, folder: &Path) -> (PathBuf, Vec<PathBuf>) {
    let mut all: Vec<PathBuf> = ["-c", OPEN_FILTER_AND_STAY, "sh"].map(Into::into).into();
    let filter = &sandbox.how.written.agents_filter;
    all.extend([filter.clone(), sandbox.program.clone()]);
    all.extend(TOOL.split(' ').map(PathBuf::from));
    for service in LOOK_UP.iter().filter(|path| Path::new(path).exists()) {
        all.extend(["--ro-bind", "/dev/null", service].map(PathBuf::from));
    }
    all.extend(["--chdir".into(), folder.into(), "--".into()]);
    (SHELL.into(), all)
}

/// Builds such a room and a second one in it, as an agent does. `helper` starts the program in every
/// room, once somebody has taken over its ports. Here they lead nowhere. It ends by itself, like
/// [`try_out`].
pub(super) fn try_agent(sandbox: &Sandbox, helper: &GuardCommand) -> Result<()> {
    if sandbox.how.way != Way::Whole {
        return refused("this container does not let it have a process list of its own.");
    }
    let program = helper.program.canonicalize()?;
    let shown = [sandbox.program.as_path(), &program].map(|path| ("--ro-bind", path));
    let around = |door: &Path| agent(&shown, &[], door, sandbox, Path::new("/"), None);
    let processes = Some(InRoom::now()?);
    try_inside(sandbox, helper, around, Some(DOOR), processes, SECOND_ROOM)
}

/// For the network of [`tool_command`].
pub(super) fn try_tool(sandbox: &Sandbox, helper: &GuardCommand) -> Result<()> {
    let around = |_: &Path| tool_command(sandbox, Path::new("/")).1;
    try_inside(sandbox, helper, around, None, None, SECOND_NETWORK)
}

/// `door` is where the folder with the socket is in there, if not at its own path.
fn try_inside(
    sandbox: &Sandbox,
    helper: &GuardCommand,
    around: impl Fn(&Path) -> Vec<PathBuf>,
    door_inside: Option<&str>,
    processes: Option<InRoom>,
    second: &str,
) -> Result<()> {
    let door = sandbox.private.join(format!("door-{}", unique()));
    fs::create_dir(&door)?;
    let inside = Inside {
        made_of: vec![],
        door: door_inside.map_or(&*door, Path::new).into(),
        ports: vec![],
        reads: false,
        processes,
    };
    let output = ask_inside(sandbox, helper, around(&door), &door, &inside, second);
    remove(&door)?;
    let output = output?;
    if output.status.success() {
        return Ok(());
    }
    refused(no_second(
        &String::from_utf8_lossy(&output.stderr),
        &setting,
    ))
}

/// Why there is no sandbox inside the first one, which was built before.
fn no_second(said: &str, setting: &dyn Fn(&str) -> Option<String>) -> String {
    let said = said.lines().next().unwrap_or("nothing").trim();
    let hint = match setting(APPARMOR).is_some_and(|text| text.trim() == "1") {
        true => {
            " Ubuntu's profile for bubblewrap allows one sandbox and none inside of it. An \
             administrator can allow that too, but it opens something: see `One sandbox inside \
             another` in docs/start-on-linux.md."
        }
        false => "",
    };
    format!(
        "it has to hand over its ports, and an agent has to close in its own commands there. This \
         system does not let it.{hint} It said: {said}"
    )
}

fn ask_inside(
    sandbox: &Sandbox,
    helper: &GuardCommand,
    around: Vec<PathBuf>,
    door: &Path,
    inside: &Inside,
    second: &str,
) -> Result<Output> {
    let secret = Secret::new()?;
    let (name, value) = secret.variable();
    let mut command = Command::new(SHELL);
    command
        .args(around)
        .arg(helper.program.canonicalize()?)
        .args(&helper.args)
        .arg(serde_json::to_string(inside).unwrap_or_default())
        .arg(&sandbox.program)
        .args(second.split(' '))
        .env_clear()
        .env(name, value)
        .current_dir("/");
    let files = WayOut::files(&BTreeMap::new(), None)?;
    let _way_out = WayOut::open(door, BTreeMap::new(), None, None, files, secret)?;
    // If it takes too long, dropping this ends the inner half with all that is in there.
    let _held = lifeline(&mut command)?;
    output_within("Bubblewrap", command, TRY, &[])
}

/// How to close a folder in memory once it is filled.
fn closed(way: Way) -> &'static [&'static str] {
    match way {
        Way::TheirListAndOpenMemory => &["--chmod", "0555"],
        _ => &["--remount-ro"],
    }
}

/// Comes last, when everything has its place.
fn ending(way: Way) -> impl Iterator<Item = &'static str> {
    closed(way).iter().copied().chain(["/"])
}

/// The inner half looks again once they are in place, because something could have put a link there
/// in between.
pub(super) fn facts(room: &CheckRoom) -> Result<Vec<String>> {
    let shown = room.shown().into_iter();
    let ids: Result<Vec<_>> = shown.map(|(_, path)| Ok((path, at(path)?))).collect();
    let text = serde_json::to_string(&ids?);
    text.map(|text| vec![text])
        .or_else(|_| refused("Every path must be plain text"))
}

/// With no link on the way. Holds it while it asks for its place, so that both answers are about
/// the same thing.
fn at(path: &Path) -> Result<Id> {
    let held = fs::OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_PATH)
        .open(path)?;
    let place = fs::read_link(format!("/proc/self/fd/{}", held.as_raw_fd()))?;
    if place != path {
        return leads_elsewhere(path);
    }
    Ok(id(&held.metadata()?))
}

/// The disk and the number on it.
pub(crate) type Id = (u64, u64);
pub(crate) type Ids = Vec<(PathBuf, Id)>;

pub(crate) fn id(facts: &fs::Metadata) -> Id {
    (facts.dev(), facts.ino())
}

/// Besides the system's own files. They lie beside Orchard's, where no check can change them.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Written {
    filter: PathBuf,
    agents_filter: PathBuf,
    /// The owner's own list can name servers of a company.
    hosts: PathBuf,
    /// An empty file.
    nothing: PathBuf,
    /// Settings that say nothing, for Maven, which ends over an empty file.
    settings: PathBuf,
}

const HOSTS: &str = "127.0.0.1 localhost\n::1 localhost\n";

impl Written {
    fn to(private: &Path) -> Result<Self> {
        let filters = filter(Whose::Check).zip(filter(Whose::Agent));
        let Some((filter, agents_filter)) = filters else {
            return refused("Checks cannot run: Orchard does not know this kind of processor yet.");
        };
        let write = |name: &str, content: &[u8]| -> Result<PathBuf> {
            let path = private.join(name);
            if fs::read(&path).ok().as_deref() != Some(content) {
                let new = path.with_extension(crate::git::unique());
                fs::write(&new, content)?;
                fs::rename(new, &path)?;
            }
            Ok(path)
        };
        Ok(Self {
            filter: write("check-filter", &filter)?,
            agents_filter: write("agent-filter", &agents_filter)?,
            hosts: write("check-hosts", HOSTS.as_bytes())?,
            nothing: write("nothing", b"")?,
            settings: write("no-settings.xml", b"<settings/>\n")?,
        })
    }
}

impl CheckRoom {
    /// From the outside in, so that none covers one inside it. The check's own come after what it
    /// may read.
    fn shown(&self) -> Vec<(&'static str, &Path)> {
        let own: BTreeSet<&Path> = [&self.copy, &self.scratch, &self.output]
            .map(PathBuf::as_path)
            .into();
        let readable: BTreeSet<&Path> = self.readable.iter().map(PathBuf::as_path).collect();
        readable
            .into_iter()
            .filter(|path| !path.starts_with(&self.sandbox.private))
            .map(|path| ("--ro-bind", path))
            .chain(own.into_iter().map(|path| ("--bind", path)))
            .collect()
    }
}

/// Puts each in its place, and closes what lies inside the system's folders.
fn folders(shown: &[(&'static str, &Path)], private: &Path, way: Way) -> Vec<PathBuf> {
    let mut all: Vec<PathBuf> = Vec::new();
    let mut empty: Vec<PathBuf> = Vec::new();
    // Closed although the folder around them is part of the system.
    let servers = SERVERS.map(PathBuf::from).into_iter();
    let closed = servers.chain(env::home_dir());
    let closed = closed.chain(env::var_os("CARGO_HOME").map(Into::into));
    for closed in closed.filter_map(|path| fs::canonicalize(path).ok()) {
        if closed.starts_with("/usr") && closed.is_dir() {
            all.extend(["--perms", "0111", "--tmpfs"].map(Into::into));
            all.push(closed.clone());
            empty.push(closed);
        }
    }
    // Tools look up every folder on the way to a file. They can enter these and list nothing.
    let above: BTreeSet<&Path> = shown
        .iter()
        .flat_map(|(_, p)| p.ancestors().skip(1))
        .collect();
    for path in above.into_iter().skip(1).filter(|p| !p.starts_with("/usr")) {
        all.extend(["--perms", "0111", "--dir"].map(Into::into));
        all.push(path.into());
    }
    for (how, path) in shown {
        all.extend([PathBuf::from(how), path.into(), path.into()]);
    }
    if shown.iter().any(|(_, path)| private.starts_with(path)) || private.starts_with("/usr") {
        all.extend(["--perms", "0000", "--tmpfs"].map(Into::into));
        all.push(private.into());
        empty.push(private.into());
    }
    if way != Way::TheirListAndOpenMemory {
        let empty = empty.into_iter();
        all.extend(empty.flat_map(|path| ["--remount-ro".into(), path]));
    }
    all
}

#[cfg(test)]
mod tests {
    use super::*;

    fn reason(settings: &[(&str, &str)]) -> String {
        why(Path::new("/some/bwrap"), "bwrap: No\nmore", &|name| {
            let found = settings.iter().find(|(known, _)| *known == name)?;
            Some(format!("{}\n", found.1))
        })
    }

    /// Never by its name alone: a check could not be trusted to a program that a worker wrote.
    #[test]
    fn a_planted_bubblewrap_is_not_used() {
        let place = tempfile::tempdir().unwrap();
        let place = place.path().canonicalize().unwrap();
        let orchard = place.join("orchard");
        for folder in ["orchard/private", "orchard/work", "project/deep", "open"] {
            fs::create_dir_all(place.join(folder)).unwrap();
        }
        std::os::unix::fs::symlink("nowhere", place.join("project/.git")).unwrap();
        // Temporary folders are often open to everyone themselves.
        let open = dangers(&place.join("orchard"), Path::new("/x/y"))[2];
        fs::set_permissions(place.join("open"), fs::Permissions::from_mode(0o777)).unwrap();
        let mut path = std::ffi::OsString::from("work:.:");
        for (folder, danger) in [
            ("orchard/work", [true, false, open]),
            ("project/deep", [false, true, open]),
            ("open", [false, false, true]),
        ] {
            let program = place.join(folder).join("bwrap");
            fs::copy("/usr/bin/true", &program).unwrap();
            assert_eq!(dangers(&program, &orchard.join("private")), danger);
            path.push(place.join(folder));
            path.push(":");
        }
        let all = candidates(&path, &orchard.join("private"));
        assert_eq!(all, [fs::canonicalize("/usr/bin/bwrap").unwrap()]);
    }

    #[test]
    fn each_cause_has_its_own_next_step() {
        let ubuntu = ("kernel/apparmor_restrict_unprivileged_userns", "1");
        let none = ("user/max_user_namespaces", "0");
        let debian = ("kernel/unprivileged_userns_clone", "0");
        for (settings, step) in [
            (vec![ubuntu], "sudo apparmor_parser -r"),
            (vec![none, ubuntu], "user.max_user_namespaces=10000"),
            (vec![debian], "kernel.unprivileged_userns_clone=1"),
            (vec![], "/some/bwrap build a sandbox. In a container"),
            (vec![(ubuntu.0, "0")], "Bubblewrap said: bwrap: No"),
        ] {
            let said = reason(&settings);
            assert!(said.starts_with("Checks cannot run: "), "{said}");
            assert!(said.contains(step), "{settings:?}: {said}");
            assert!(!said.contains('\n'), "{said}");
        }
    }

    #[test]
    fn ubuntu_has_a_next_step_for_a_second_sandbox_too() {
        let said = no_second("bwrap: No\nmore", &|name| {
            (name == APPARMOR).then(|| "1\n".into())
        });
        let next = "see `One sandbox inside another` in docs/start-on-linux.md.";
        assert!(
            said.contains(next) && said.ends_with(" It said: bwrap: No"),
            "{said}"
        );
        assert!(!no_second("", &|_| None).contains("Ubuntu"));
    }

    #[test]
    fn a_missing_bubblewrap_names_everything_that_ubuntu_needs() {
        let said = none_found(&|name| (name == APPARMOR).then(|| "1\n".into()));
        for step in ["found no bubblewrap", "apparmor-profiles", "_parser -r"] {
            assert!(said.contains(step), "{said}");
        }
        assert_eq!(none_found(&|_| None), NO_BWRAP);
    }

    /// The script that a person runs on a real computer has to try the same room.
    #[test]
    fn the_script_for_a_real_computer_builds_the_same_room() {
        let script = include_str!("../../../../scripts/try-linux-sandbox.sh");
        let words: Vec<&str> = script
            .split(|c: char| c.is_whitespace() || c == '"')
            .collect();
        let same = SYSTEM.iter().chain(&SETTINGS).chain(&SERVERS);
        let same = same.chain(&DEVICES).copied();
        for line in [AGENT, AGENT_OWN, SECOND_ROOM] {
            assert!(script.contains(line), "{line} is missing");
        }
        for word in same
            .chain([WITH_PARENT])
            .chain(flags().filter(|word| *word != "9"))
        {
            assert!(words.contains(&word), "{word} is missing");
        }
        let paths =
            |word: &&&str| word.starts_with("/etc/") && !word.ends_with("bwrap-userns-restrict");
        let all: BTreeSet<_> = words.iter().filter(paths).collect();
        // One more: the list of hosts that Orchard writes.
        assert_eq!(all.len(), SETTINGS.len() + 1, "{all:?}");
        let made = system(Way::Whole, Path::new("/hosts"));
        let made: Vec<_> = made
            .windows(3)
            .filter(|words| words[0] == Path::new("--symlink") && words[2].starts_with("/dev"))
            .map(|words| words[2].to_str().unwrap())
            .collect();
        let links = script.lines().find(|line| line.starts_with("LINKS = "));
        let links = links.unwrap().split('"');
        let links: Vec<_> = links.filter(|word| word.starts_with("/dev/")).collect();
        assert_eq!(links, made);
        // The part that makes the filter, without the rest.
        let from = script.find("arch, keyctl").unwrap();
        let to = script.find("SYSTEM = ").unwrap();
        let code = format!(
            "import os, struct, sys\n{}print(filter.hex(), agents_filter.hex())",
            &script[from..to]
        );
        let output = Command::new("/usr/bin/python3")
            .args(["-I", "-c", &code])
            .output();
        let theirs = String::from_utf8(output.unwrap().stdout).unwrap();
        let ours = [Whose::Check, Whose::Agent].map(|whose| {
            let bytes = filter(whose).unwrap();
            bytes
                .iter()
                .fold(String::new(), |all, byte| all + &format!("{byte:02x}"))
        });
        assert_eq!(theirs.split_whitespace().collect::<Vec<_>>(), ours);
    }
}
