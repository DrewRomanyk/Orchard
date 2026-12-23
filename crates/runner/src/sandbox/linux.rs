//! Bubblewrap, a separate program that builds a place from nothing: only what is named here exists
//! in it. It needs no rights, but the system must let it make namespaces.

use std::{
    collections::BTreeSet,
    env,
    ffi::OsStr,
    fs, io,
    os::unix::fs::{MetadataExt, PermissionsExt},
    path::{Path, PathBuf},
    process::{Command, Stdio},
};

use super::{CheckRoom, Sandbox, filter::filter};
use crate::{
    error::{Result, refused},
    group::spawning,
};

const SHELL: &str = "/bin/sh";

/// Bubblewrap reads the filter from an open file. The shell opens it and becomes bubblewrap.
const OPEN_FILTER: &str = r#"filter=$1; shift; exec "$@" 9<"$filter""#;
/// The same for the leash. When its whole group is asked to stop, bubblewrap must stay until the
/// inner half has ended by itself. That one listens again.
const OPEN_FILTER_AND_STAY: &str =
    r#"trap '' TERM INT HUP; filter=$1; shift; exec "$@" 9<"$filter""#;

/// Programs and libraries. Often links into the first.
const SYSTEM: [&str; 7] = [
    "/usr", "/bin", "/sbin", "/lib", "/lib32", "/lib64", "/libx32",
];
/// What programs need to start, of a folder that can also hold keys, logins and other settings.
const SETTINGS: [&str; 21] = [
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
const SERVERS: [&str; 2] = ["/usr/local/etc", "/usr/local/var"];
const DEVICES: [&str; 5] = [
    "/dev/null",
    "/dev/zero",
    "/dev/full",
    "/dev/random",
    "/dev/urandom",
];

/// What this system allows. Every promise but the one in [`OTHERS_SHOW`] holds in all of them.
#[derive(Clone, Copy, PartialEq, Eq)]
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
    any password in them. It could not stop them or read their memory, variables or files. To \
    close this, start the container with --security-opt unmask=ALL, and where that is not enough \
    also with --security-opt label=disable.";

pub(super) fn try_out(private: &Path) -> Result<Sandbox> {
    let (program, way) = found(private)?;
    let notice = (way != Way::Whole).then_some(OTHERS_SHOW);
    Ok(Sandbox { program, notice })
}

/// The bubblewrap to use and what it can do here. Each one builds an empty room and starts a
/// program in it, because no setting and no file says whether that works.
fn found(private: &Path) -> Result<(PathBuf, Way)> {
    let written = Written::to(private)?;
    let path = env::var_os("PATH").unwrap_or_default();
    let all = candidates(&path, private);
    let Some(first) = all.first() else {
        return refused(NO_BWRAP);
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
                .current_dir("/")
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::piped());
            let output = spawning(&mut command)?.wait_with_output()?;
            if output.status.success() {
                return Ok((bwrap.clone(), way));
            }
            said.get_or_insert(output.stderr);
        }
    }
    let said = String::from_utf8_lossy(&said.unwrap_or_default()).into_owned();
    refused(why(first, &said, &|name| {
        fs::read_to_string(Path::new("/proc/sys").join(name)).ok()
    }))
}

/// Every bubblewrap on the owner's path, and the one of the system. None that a worker or a check
/// could have put there: not in Orchard's own folders, in a repository, or where anyone may write.
fn candidates(path: &OsStr, private: &Path) -> Vec<PathBuf> {
    let home = env::home_dir().and_then(|home| fs::canonicalize(home).ok());
    let safe = |program: &PathBuf| {
        let ours = private.parent().unwrap_or(private);
        let anyone = |path: &Path| {
            fs::metadata(path).map_or(true, |facts| facts.permissions().mode() & 0o002 != 0)
        };
        let above = || program.ancestors().skip(1);
        let project = |folder: &Path| folder.join(".git").exists();
        program.is_file()
            && !program.starts_with(ours)
            && !program.ancestors().any(anyone)
            // The home folder itself may be a repository of the owner's settings.
            && !above().filter(|at| Some(*at) != home.as_deref()).any(project)
    };
    let folders = env::split_paths(path).filter(|folder| folder.is_absolute());
    let mut all: Vec<PathBuf> = Vec::new();
    for folder in folders.chain(["/usr/bin".into()]) {
        if let Ok(program) = fs::canonicalize(folder.join("bwrap"))
            && !all.contains(&program)
            && safe(&program)
        {
            all.push(program);
        }
    }
    all
}

const NO_BWRAP: &str = "Checks cannot run: Orchard found no bubblewrap, which keeps them away from \
    your files and the network. Ask an administrator to install it. On Ubuntu and Debian: sudo \
    apt install bubblewrap. On Fedora: sudo dnf install bubblewrap.";

const NO_PROFILE: &str = "An administrator has to switch on its profile once, which is for \
    /usr/bin/bwrap only: sudo apt install bubblewrap apparmor-profiles && sudo install -m 644 \
    /usr/share/apparmor/extra-profiles/bwrap-userns-restrict /etc/apparmor.d/ && sudo \
    apparmor_parser -r /etc/apparmor.d/bwrap-userns-restrict";

/// One reason and the next step, for something that was tried and failed. `setting` reads one of
/// the kernel's.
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
    if is("kernel/apparmor_restrict_unprivileged_userns", "1") {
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

/// The program that builds the sandbox, and its arguments. With a leash, the program is the first
/// process of the room, and the kernel ends all others with it.
pub(super) fn command(
    room: &CheckRoom,
    program: &Path,
    args: &[String],
    leashed: bool,
) -> Result<(PathBuf, Vec<String>)> {
    let (bwrap, way) = found(&room.private)?;
    let script = if leashed {
        OPEN_FILTER_AND_STAY
    } else {
        OPEN_FILTER
    };
    let mut all: Vec<PathBuf> = ["-c", script, "sh"].map(Into::into).into();
    let written = Written::to(&room.private)?;
    all.extend([written.filter, bwrap]);
    all.extend(flags().map(Into::into));
    if leashed {
        all.push("--as-pid-1".into());
    }
    all.extend(system(way, &written.hosts));
    all.extend(room.folders(way)?);
    all.extend(ending(way).map(Into::into));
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
    "--unshare-user --unshare-all --cap-drop ALL --die-with-parent --new-session --seccomp 9"
        .split(' ')
}

/// What is the same for every check.
fn system(way: Way, hosts: &Path) -> Vec<PathBuf> {
    let mut all: Vec<PathBuf> = Vec::new();
    let mut add = |words: &[&str]| all.extend(words.iter().map(PathBuf::from));
    for folder in SYSTEM {
        match fs::read_link(folder) {
            Ok(to) => add(&["--symlink", &to.to_string_lossy(), folder]),
            Err(_) => add(&["--ro-bind-try", folder, folder]),
        }
    }
    for path in SETTINGS {
        add(&["--ro-bind-try", path, path]);
    }
    add(&["--ro-bind", &hosts.to_string_lossy(), "/etc/hosts"]);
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

/// Which folders the room was made of. The inner half looks again once they are in place, because
/// something could have put a link there in between.
pub(super) fn facts(room: &CheckRoom) -> Result<Vec<String>> {
    let own = [&room.copy, &room.scratch, &room.output];
    let ids: io::Result<Vec<_>> = own.into_iter().map(|path| Ok((path, id(path)?))).collect();
    let text = serde_json::to_string(&ids?);
    text.map(|text| vec![text])
        .or_else(|_| refused("Every path must be plain text"))
}

pub(crate) fn id(path: &Path) -> io::Result<(u64, u64)> {
    let facts = fs::symlink_metadata(path)?;
    Ok((facts.dev(), facts.ino()))
}

/// What a room is made of besides the system's own files. They lie beside Orchard's, where no check
/// can change them.
struct Written {
    filter: PathBuf,
    /// The owner's own list can name servers of a company.
    hosts: PathBuf,
}

const HOSTS: &str = "127.0.0.1 localhost\n::1 localhost\n";

impl Written {
    fn to(private: &Path) -> Result<Self> {
        let Some(filter) = filter() else {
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
            hosts: write("check-hosts", HOSTS.as_bytes())?,
        })
    }
}

impl CheckRoom {
    /// The folders of this room, from the outside in, so that none covers one inside it. The
    /// check's own come after what it may read.
    fn folders(&self, way: Way) -> Result<Vec<PathBuf>> {
        let own: BTreeSet<&Path> = [&self.copy, &self.scratch, &self.output]
            .map(PathBuf::as_path)
            .into();
        let readable: BTreeSet<&Path> = self.readable.iter().map(PathBuf::as_path).collect();
        for path in own.iter().chain(&readable) {
            super::real(path)?;
        }
        let readable = readable.iter().filter(|p| !p.starts_with(&self.private));
        let shown: Vec<_> = readable
            .map(|path| ("--ro-bind", *path))
            .chain(own.iter().map(|path| ("--bind", *path)))
            .collect();
        let mut all: Vec<PathBuf> = Vec::new();
        let mut empty: Vec<PathBuf> = Vec::new();
        // Closed although the folder around them is part of the system.
        let home = env::home_dir().and_then(|home| fs::canonicalize(home).ok());
        let cargo = env::var_os("CARGO_HOME").and_then(|path| fs::canonicalize(path).ok());
        for closed in SERVERS
            .map(PathBuf::from)
            .into_iter()
            .chain(home)
            .chain(cargo)
        {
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
        for (how, path) in &shown {
            all.extend([PathBuf::from(how), path.into(), path.into()]);
        }
        if shown.iter().any(|(_, path)| self.private.starts_with(path))
            || self.private.starts_with("/usr")
        {
            all.extend(["--perms", "0000", "--tmpfs"].map(Into::into));
            all.push(self.private.clone());
            empty.push(self.private.clone());
        }
        if way != Way::TheirListAndOpenMemory {
            let empty = empty.into_iter();
            all.extend(empty.flat_map(|path| ["--remount-ro".into(), path]));
        }
        Ok(all)
    }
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

    /// The script that a person runs on a real computer has to try the same room.
    #[test]
    fn the_script_for_a_real_computer_builds_the_same_room() {
        let script = include_str!("../../../../scripts/try-linux-sandbox.sh");
        let words: Vec<&str> = script
            .split(|c: char| c.is_whitespace() || c == '"')
            .collect();
        let same = SYSTEM.iter().chain(&SETTINGS).chain(&DEVICES).copied();
        for word in same.chain(flags().filter(|word| *word != "9")) {
            assert!(words.contains(&word), "{word} is missing");
        }
        let paths =
            |word: &&&str| word.starts_with("/etc/") && !word.ends_with("bwrap-userns-restrict");
        let all: BTreeSet<_> = words.iter().filter(paths).collect();
        // Two more: the list of hosts that Orchard writes, and one that must stay closed.
        assert_eq!(all.len(), SETTINGS.len() + 2, "{all:?}");
        // The part that makes the filter, without the rest.
        let from = script.find("arch, keyctl").unwrap();
        let to = script.find("SYSTEM = ").unwrap();
        let code = format!(
            "import os, struct, sys\n{}print(filter.hex())",
            &script[from..to]
        );
        let output = Command::new("/usr/bin/python3")
            .args(["-I", "-c", &code])
            .output();
        let theirs = String::from_utf8(output.unwrap().stdout).unwrap();
        let ours: String = filter()
            .unwrap()
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect();
        assert_eq!(theirs.trim(), ours);
    }
}
