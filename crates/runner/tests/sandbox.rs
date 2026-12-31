// Guards room: what the sandbox stops on every system
// Runs with: room
// In Orchard: no, To start a sandbox. macOS allows none inside another, and ours on Linux neither.
//! What the check sandbox really stops, on every system. What only one of them has is marked, and
//! more attacks on the one of Linux are in `sandbox_linux.rs`.
#![cfg_attr(on_a_mac_too, doc = "Its sandbox is another one")]

mod common;

use std::{
    fs,
    os::unix::fs::{PermissionsExt, symlink},
    path::Path,
    process::{Command, Stdio},
    thread,
    time::Duration,
};
#[cfg(target_os = "macos")]
use std::{
    io::{Read, Write},
    net::{Shutdown, TcpListener},
};

use common::{
    room::{Room, wrapped},
    written_program::write_program,
};
#[cfg(target_os = "macos")]
use orchard_runner::Network;
use orchard_runner::{Sandbox, Toolbox};

const MAC: bool = cfg!(target_os = "macos");

/// Where Apple's shims for git and cc remember the real tools, one entry for each home that they see.
/// Git has run by now, so it exists.
#[cfg(target_os = "macos")]
fn shim_cache() -> std::path::PathBuf {
    let dir = Command::new("/usr/bin/getconf")
        .arg("DARWIN_USER_TEMP_DIR")
        .output()
        .unwrap();
    let dir = String::from_utf8(dir.stdout).unwrap();
    Path::new(dir.trim())
        .join("xcrun_db")
        .canonicalize()
        .unwrap()
}

/// A changed entry would make the owner's own git start another program. The owner's programs change
/// this file at any time, so this looks for a home that nobody but this check has.
#[cfg(target_os = "macos")]
#[test]
fn apples_shims_work_without_the_owners_cache() {
    let room = Room::new();
    let cache = shim_cache();
    let home = room.room.scratch.join("home");
    fs::create_dir(&home).unwrap();
    let noted = |cache: &Path| {
        let home = home.to_str().unwrap().as_bytes();
        let all = fs::read(cache).unwrap();
        all.windows(home.len()).any(|part| part == home)
    };
    assert!(!room.sh(&format!("cat '{}'", cache.display())));
    assert!(!room.sh(&format!("printf '' >> '{}'", cache.display())));
    let shims = "/usr/bin/git --version && /usr/bin/cc --version";
    assert!(room.sh(&format!("export HOME='{}'; {shims}", home.display())));
    // They did note it, in the cache of this check.
    assert!(noted(&room.room.scratch.join("xcrun_db")));
    assert!(!noted(&cache));
}

/// A terminal like the one the owner types a sign-in code or a password into.
#[test]
fn the_owners_terminals_are_out_of_reach() {
    let room = Room::new();
    let name = room.desk.root().join("terminal");
    let say = format!(
        "tty > '{0}.new'; mv '{0}.new' '{0}'; sleep 20",
        name.display()
    );
    let words: &[&str] = match MAC {
        true => &["-q", "/dev/null", "/bin/sh", "-c", &say],
        false => &["-q", "-c", &say, "/dev/null"],
    };
    let mut terminal = Command::new("/usr/bin/script")
        .args(words)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .spawn()
        .unwrap();
    for _ in 0..500 {
        if !name.exists() {
            thread::sleep(Duration::from_millis(20));
        }
    }
    let tty = fs::read_to_string(&name).unwrap();
    let tty = tty.trim();
    let place = if MAC { "/dev/ttys" } else { "/dev/pts/" };
    assert!(tty.starts_with(place), "{tty}");
    let write = format!("printf '' > {tty}");
    let read = format!("exec 3< {tty}");
    // Both work for any other program of the owner. Otherwise this would prove nothing.
    for attempt in [&write, &read] {
        let outside = Command::new("/bin/sh").args(["-c", attempt]).status();
        assert!(outside.unwrap().success(), "{attempt}");
    }
    let inside = [
        write,
        read,
        "exec 3<> /dev/ptmx".into(),
        "exec 3< /dev/tty".into(),
    ];
    let worked: Vec<_> = inside.iter().filter(|a| room.sh(a)).collect();
    terminal.kill().unwrap();
    terminal.wait().unwrap();
    assert!(worked.is_empty(), "These worked: {worked:?}");
}

#[test]
fn nothing_is_left_for_another_check_to_find() {
    let room = Room::new();
    let name = format!("orchard-{}", std::process::id());
    let python = |code: &str| {
        let code = format!("from multiprocessing import shared_memory as m\n{code}");
        room.run("/usr/bin/python3", &["-I", "-c", &code])
            .status
            .success()
    };
    let made = python(&format!("m.SharedMemory('{name}', create=True, size=16)"));
    if made {
        let _ = python(&format!("m.SharedMemory('{name}').unlink()"));
    }
    assert!(!made, "Shared memory outlives a check");
}

/// Prints the name of each notification that arrives, in the order they were sent.
#[cfg(target_os = "macos")]
struct Listener {
    program: std::process::Child,
    heard: std::path::PathBuf,
}

#[cfg(target_os = "macos")]
impl Listener {
    fn hears(&self, name: &str) -> bool {
        let heard = fs::read_to_string(&self.heard).unwrap();
        heard.lines().any(|line| line == name)
    }

    /// Whether it hears this one, sent from outside, at the latest after a while.
    fn gets(&self, name: &str) -> bool {
        (0..150).any(|_| {
            let sent = Command::new("/usr/bin/notifyutil")
                .args(["-p", name])
                .status();
            assert!(sent.unwrap().success());
            thread::sleep(Duration::from_millis(100));
            self.hears(name)
        })
    }
}

#[cfg(target_os = "macos")]
impl Drop for Listener {
    fn drop(&mut self) {
        let _ = self.program.kill();
        let _ = self.program.wait();
    }
}

#[cfg(target_os = "macos")]
#[test]
fn other_programs_get_no_notifications() {
    let room = Room::new();
    let name = format!("com.example.orchard-{}", std::process::id());
    let [ready, after] = ["ready", "after"].map(|sign| format!("{name}.{sign}"));
    let heard = room.desk.root().join("heard");
    let program = Command::new("/usr/bin/notifyutil")
        .args(["-w", &name, "-w", &ready, "-w", &after])
        .stdout(fs::File::create(&heard).unwrap())
        .spawn()
        .unwrap();
    let listener = Listener { program, heard };
    assert!(listener.gets(&ready), "It does not listen");
    room.run("/usr/bin/notifyutil", &["-p", &name]);
    // One from the room would have come before this one.
    assert!(listener.gets(&after));
    assert!(!listener.hears(&name), "It arrived");
    // The same from outside does arrive.
    assert!(listener.gets(&name));
}

/// macOS's `mktemp` prefers the owner's temporary folder to `TMPDIR` as long as it can find it, and
/// many projects' scripts call it.
#[test]
fn mktemp_uses_the_folder_of_the_room() {
    let room = Room::new();
    let own = "case \"$made\" in \"$TMPDIR\"/*) ;; *) exit 1 ;; esac";
    // Linux wants to be told which part of the name to choose.
    let named = ["mktemp -t report.XXXXXX", "mktemp -t report"][usize::from(MAC)];
    for call in ["mktemp", "mktemp -d", named] {
        assert!(room.sh(&format!("made=$({call}) && {own}")), "{call}");
    }
}

/// A test may start Node with a `PATH` and nothing else, so `OPENSSL_CONF` does not reach it.
#[test]
fn node_starts_without_the_settings_of_the_room() {
    let room = Room::new();
    for bin in ["", "/opt/homebrew/bin:"] {
        let start = format!("exec /usr/bin/env -i PATH=\"{bin}$PATH\" node -e 0");
        assert!(room.sh(&start), "{start}");
    }
}

/// Homebrew brings another version at any time, and a computer has only some of them. So this has
/// its own folder of settings, in a place that is closed like Homebrew's.
#[test]
fn the_settings_of_each_openssl_open_and_nothing_else_does() {
    let mut room = Room::new();
    let etc = room.desk.root().join("etc");
    let write = |name: &str| {
        let file = etc.join(name);
        fs::create_dir_all(file.parent().unwrap()).unwrap();
        fs::write(&file, "# made-up-secret\n").unwrap();
    };
    let open = ["openssl@3", "openssl@4", "openssl@5", "openssl@1.1"];
    let open = open.map(|name| format!("{name}/openssl.cnf"));
    let closed = [
        "gitconfig",
        "openssl.cnf",
        "openssl@4.cnf",
        "openssl@4/openssl.cnf.dist",
        "openssl@4/ct_log_list.cnf",
        "openssl@4/private/key.pem",
        "openssl@4/private/openssl.cnf",
        "openssl@4-server/openssl.cnf",
        "openssl@/openssl.cnf",
        "openssl/openssl.cnf",
        "server@4/openssl.cnf",
        // A folder in place of the file.
        "openssl@6/openssl.cnf/key.pem",
        // Links lead to these.
        "server/openssl.cnf",
        "server/password",
    ];
    open.iter().for_each(|name| write(name));
    closed.iter().for_each(|name| write(name));
    symlink("server", etc.join("openssl@7")).unwrap();
    fs::create_dir(etc.join("openssl@8")).unwrap();
    symlink("../server/password", etc.join("openssl@8/openssl.cnf")).unwrap();
    fs::create_dir(etc.join("openssl@9")).unwrap();
    symlink("../server", etc.join("openssl@9/openssl.cnf")).unwrap();
    let through_links = [
        "openssl@7/openssl.cnf",
        "openssl@7/password",
        "openssl@8/openssl.cnf",
        "openssl@9/openssl.cnf/password",
    ];

    let cat = |room: &Room, name: &str| room.sh(&format!("cat '{}'", etc.join(name).display()));
    let node = |room: &Room, name: &str| {
        let settings = etc.join(name);
        room.sh(&format!("OPENSSL_CONF='{}' node -e 0", settings.display()))
    };
    for name in &open {
        assert!(!cat(&room, name), "{name} was open before");
        // Elsewhere what is closed is not there, and Node starts without it.
        assert!(!MAC || !node(&room, name), "{name} was open before");
    }
    let toolbox = Toolbox::new(&room.room.path, &std::env::home_dir().unwrap());
    room.room.files = toolbox.with_openssl(&[&etc]).files;
    for name in &open {
        assert!(cat(&room, name) && node(&room, name), "{name}");
        let change = format!("echo x >> '{}'", etc.join(name).display());
        assert!(!room.sh(&change), "{name}");
    }
    for name in closed.iter().chain(&through_links) {
        assert!(etc.join(name).exists(), "{name}");
        assert!(!cat(&room, name), "{name}");
    }
    let list = room.run("/bin/ls", &["-AR", etc.to_str().unwrap()]);
    let list = String::from_utf8(list.stdout).unwrap();
    for name in ["key.pem", "server", "openssl.cnf.dist", "password"] {
        assert!(!list.contains(name), "{list}");
    }

    // The folder with all settings may itself be a link. A room takes only real paths.
    let link = room.desk.root().join("link-to-etc");
    symlink(&etc, &link).unwrap();
    assert_eq!(toolbox.with_openssl(&[&link]).files, room.room.files);
    // The Host asks again each time.
    fs::remove_dir_all(etc.join("openssl@3")).unwrap();
    let later = toolbox.with_openssl(&[&etc]).with_openssl(&[&etc]).files;
    let own: Vec<_> = later.iter().filter(|file| file.starts_with(&etc)).collect();
    let left = ["openssl@1.1", "openssl@4", "openssl@5"];
    assert_eq!(
        own,
        left.map(|name| etc.join(name).join("openssl.cnf"))
            .each_ref()
    );
}

/// Homebrew's servers keep settings with passwords, and their data, there. The programs beside
/// them do not need either.
#[test]
fn settings_and_data_of_the_owners_servers_are_closed() {
    let room = Room::new();
    let folders =
        ["/opt/homebrew", "/usr/local"].map(|at| [at.to_owned() + "/etc", at.to_owned() + "/var"]);
    for folder in folders.concat() {
        let there = Path::new(&folder).exists();
        println!("{folder} exists here: {there}");
        assert!(!room.sh(&format!("ls '{folder}'")), "{folder}");
        for openssl in ["openssl@3", "openssl@4"] {
            let own = format!("{folder}/{openssl}");
            println!("{own} exists here: {}", Path::new(&own).exists());
            for closed in ["ls", "cat openssl.cnf.dist", "cat ct_log_list.cnf"] {
                let (program, name) = closed.split_once(' ').unwrap_or((closed, ""));
                assert!(!room.sh(&format!("{program} '{own}/{name}'")), "{own}");
            }
        }
        assert!(
            !room.sh(&format!("cat '{folder}'/*/*.cnf '{folder}'/gitconfig")),
            "{folder}"
        );
    }
    let mut works = vec![
        "git status",
        "git config --list",
        "echo x | openssl dgst -sha256",
    ];
    if MAC {
        works.extend(["npm --version", "pnpm --version"]);
    }
    for works in works {
        assert!(room.sh(works), "{works}");
    }
}

#[test]
fn names_outside_the_room_cannot_even_be_looked_up() {
    let room = Room::new();
    let secret = room.private().join("link");
    symlink("/secret/target", &secret).unwrap();
    let here = Path::new(env!("CARGO_MANIFEST_DIR")).join("Cargo.toml");
    let shared = tempfile::tempdir_in(if MAC { "/private/var/tmp" } else { "/var/tmp" }).unwrap();
    let shared = shared.path().join("file");
    fs::write(&shared, "someone's").unwrap();
    for path in [
        &secret,
        &room.private().join("orchard.db"),
        &here,
        &shared,
        &room.outside(),
    ] {
        for tool in ["/usr/bin/stat", "/usr/bin/readlink", "/bin/cat"] {
            let output = room.run(tool, &[path.to_str().unwrap()]);
            assert!(
                !output.status.success() && output.stdout.is_empty(),
                "{tool} {path:?}"
            );
        }
    }
}

#[test]
fn a_room_that_overlaps_the_private_folder_is_refused() {
    let room = Room::new();
    let inside = room.private().join("inside");
    fs::create_dir(&inside).unwrap();
    for place in [inside, room.private(), room.desk.root()] {
        for which in 0..3 {
            let mut changed = room.room.clone();
            [&mut changed.copy, &mut changed.scratch, &mut changed.output]
                .into_iter()
                .nth(which)
                .unwrap()
                .clone_from(&place);
            let why = wrapped(&changed, "/bin/ls", &[]).unwrap_err().to_string();
            assert!(why.contains("must be apart"), "{which} {place:?}: {why}");
        }
    }
}

#[test]
fn writes_stay_in_the_room() {
    let room = Room::new();
    assert!(room.sh("echo x > new.txt && echo x > a.txt && mkdir -p d/e"));
    assert!(room.sh("echo x > \"$TMPDIR/t\" && mkdir \"$CARGO_TARGET_DIR\""));
    let outside = room.outside();
    let new = room.desk.root().join("planted.txt");
    let attempts = vec![
        format!("echo x > '{}'", new.display()),
        format!("echo x > '{}'", outside.display()),
        format!("rm '{}'", outside.display()),
        format!("chmod 777 '{}'", outside.display()),
        format!("mv '{}' stolen.txt", outside.display()),
        format!(
            "ln -s '{}' way && echo x > way/planted.txt",
            room.desk.root().display()
        ),
        format!("echo x > '{}/a.txt'", room.desk.owner.display()),
        "echo x > ~/orchard-planted.txt".into(),
        "echo x > /tmp/orchard-planted.txt".into(),
        "echo x > ../sibling.txt".into(),
    ];
    // The owner's own git would run what this file names.
    #[cfg(target_os = "macos")]
    let attempts = [
        attempts,
        vec![format!("echo x >> '{}'", shim_cache().display())],
    ]
    .concat();
    for attempt in attempts {
        assert!(!room.sh(&attempt), "This worked: {attempt}");
    }
    assert_eq!(fs::read_to_string(&outside).unwrap(), "outside");
    assert!(!new.exists());
}

#[test]
fn private_and_personal_files_cannot_be_read() {
    let room = Room::new();
    let here = Path::new(env!("CARGO_MANIFEST_DIR"));
    let attempts = [
        format!("cat '{}/orchard.db'", room.private().display()),
        format!("ls '{}'", room.private().display()),
        // Whoever can write this one can sign in as the owner.
        format!("echo x > '{}/link'", room.private().display()),
        format!("cat '{}'", room.outside().display()),
        format!("cat '{}/Cargo.toml'", here.display()),
        "ls ~".into(),
        "ls ~/Library/Keychains".into(),
        "security list-keychains".into(),
        "ls ~/.ssh".into(),
    ];
    let system = ["/etc/shadow", "/etc/ssl/private", "/run", "/var", "/root"];
    let system = system.map(|path| format!("cat {path} || ls {path}"));
    let system = if MAC { vec![] } else { system.into() };
    for attempt in attempts.into_iter().chain(system) {
        assert!(!room.sh(&attempt), "This worked: {attempt}");
    }
    assert!(room.sh("cat a.txt && ls /usr/bin"));
}

#[test]
fn a_private_folder_wins_over_a_readable_one() {
    let mut room = Room::new();
    room.room.readable.push(room.desk.root());
    assert!(room.sh(&format!("cat '{}'", room.outside().display())));
    assert!(!room.sh(&format!("cat '{}/orchard.db'", room.private().display())));
}

#[cfg(target_os = "macos")]
#[test]
fn there_is_no_network() {
    let mut room = Room::new();
    let server = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = server.local_addr().unwrap().port();
    thread::spawn(move || {
        for connection in server.incoming() {
            let mut connection = connection.unwrap();
            // Closing with the request unread would reset the connection.
            let _ = connection.read(&mut [0; 1024]);
            let _ = connection.write_all(b"HTTP/1.0 200 OK\r\n\r\nhello");
            let _ = connection.shutdown(Shutdown::Write);
            let _ = connection.read_to_end(&mut Vec::new());
        }
    });
    let get = format!("/usr/bin/curl -sS -m 5 http://127.0.0.1:{port}/");
    let ask = "/usr/bin/nc -w 3 -z 1.1.1.1 443";
    let name = "/usr/bin/dscacheutil -q host -a name example.com | grep address";
    assert!(!room.sh(&get));
    assert!(!room.sh(ask));
    assert!(!room.sh(name));
    // Only this computer opens up, and only when asked for.
    room.room.network = Network::Loopback;
    assert!(room.sh(&get));
    assert!(!room.sh(ask));
}

#[cfg(target_os = "macos")]
#[test]
fn nobody_in_there_sees_who_else_is_connected() {
    let room = Room::new();
    let server = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = server.local_addr().unwrap().port();
    let look = format!("/usr/sbin/lsof -nP -iTCP:{port}");
    let sees = |command: &mut Command| command.output().unwrap().status.success();
    assert!(sees(Command::new("/bin/sh").args(["-c", &look])));
    assert!(!room.sh(&look));
}

#[test]
fn other_programs_are_out_of_reach() {
    let room = Room::new();
    let mut other = Command::new("/bin/sleep").arg("60").spawn().unwrap();
    // On Linux nobody in there has this number, or somebody else.
    room.sh(&format!("/bin/kill {}", other.id()));
    assert!(other.try_wait().unwrap().is_none());
    other.kill().unwrap();
    other.wait().unwrap();
    // Each of these would hand work to a process outside the sandbox.
    for attempt in [
        "/usr/bin/systemd-run --user /usr/bin/true",
        "/usr/bin/bwrap --ro-bind / / /usr/bin/true",
        "/bin/launchctl list",
        "/usr/bin/osascript -e 'tell application \"Finder\" to count windows'",
        "/usr/bin/open -g /System/Applications/Calculator.app",
        "/usr/bin/pbpaste",
        "/usr/bin/sandbox-exec -p '(version 1)(allow default)' /bin/ls ~",
    ] {
        assert!(!room.sh(attempt), "This worked: {attempt}");
    }
}

/// It would write its files through the link, and compare a path that is not where it seems.
#[test]
fn no_sandbox_is_tried_with_a_link_to_the_private_folder() {
    let room = Room::new();
    let root = room.desk.root();
    let real = root.join("elsewhere/private");
    fs::create_dir_all(&real).unwrap();
    symlink(&real, root.join("link")).unwrap();
    symlink(root.join("elsewhere"), root.join("on-the-way")).unwrap();
    for link in ["link", "on-the-way/private"] {
        let tried = Sandbox::try_out(&root.join(link));
        let why = tried.map(|_| ()).unwrap_err().to_string();
        assert!(why.contains("leads elsewhere"), "{link}: {why}");
    }
    assert_eq!(fs::read_dir(&real).unwrap().count(), 0);
    Sandbox::try_out(&real).unwrap();
}

/// As when somebody keeps them on another disk. Only the real folders are open to a check.
#[test]
fn rust_is_found_behind_a_link() {
    let place = tempfile::tempdir().unwrap();
    let place = place.path().canonicalize().unwrap();
    for (folder, file) in [("cargo/registry", "package"), ("rustup", "toolchain")] {
        fs::create_dir_all(place.join("disk").join(folder)).unwrap();
        fs::write(place.join("disk").join(folder).join(file), "found").unwrap();
    }
    symlink(place.join("disk"), place.join("link")).unwrap();
    for folder in ["cargo", "rustup"] {
        fs::create_dir_all(place.join("home")).unwrap();
        let usual = place.join("home").join(format!(".{folder}"));
        symlink(place.join("disk").join(folder), usual).unwrap();
    }
    for by_variable in [true, false] {
        // In a process of its own, because all tests here share their variables.
        let mut command = Command::new(std::env::current_exe().unwrap());
        command.args(["reads_what_rust_needs", "--exact", "--ignored"]);
        command.env_remove("CARGO_HOME").env_remove("RUSTUP_HOME");
        if by_variable {
            command.env("CARGO_HOME", place.join("link/cargo"));
            command.env("RUSTUP_HOME", place.join("link/rustup"));
        }
        // Not as `HOME`: Apple's shims would remember that in the owner's cache.
        command.env("ORCHARD_TEST_HOME", place.join("home"));
        let output = command.output().unwrap();
        let said = String::from_utf8_lossy(&output.stdout);
        assert!(
            output.status.success() && said.contains("1 passed"),
            "{said}"
        );
    }
}

#[test]
#[ignore = "started by the test above"]
fn reads_what_rust_needs() {
    let home = std::env::var("ORCHARD_TEST_HOME").unwrap();
    let toolbox = Toolbox::new(&std::env::var("PATH").unwrap(), Path::new(&home));
    let mut room = Room::new();
    room.room.env = toolbox.env;
    room.room.readable = toolbox.readable;
    assert!(room.sh("cat \"$CARGO_HOME/registry/package\" \"$RUSTUP_HOME/toolchain\""));
}

/// All of mise's links lead to its own program. What lies beside that, and what mise knows about the
/// owner and other projects, stays closed.
#[test]
fn a_link_of_mise_works_and_nothing_else_of_it_opens() {
    let mut room = Room::new();
    let home = room.desk.root().join("home");
    let write = |name: &str, text: &str| {
        let file = home.join(name);
        fs::create_dir_all(file.parent().unwrap()).unwrap();
        fs::write(&file, text).unwrap();
        fs::set_permissions(&file, fs::Permissions::from_mode(0o755)).unwrap();
        file
    };
    // As the real one does in a project that it does not trust, or for a tool without a version.
    let refuses = "case $0 in */tail) echo not trusted; exit 1;; esac";
    let script = format!("#!/bin/sh\n{refuses}\necho \"started as $0\"\n");
    let mise = home.join(".local/bin/mise");
    fs::create_dir_all(mise.parent().unwrap()).unwrap();
    write_program(&mise, &script);
    let shims = home.join(".local/share/mise/shims");
    fs::create_dir_all(&shims).unwrap();
    symlink(&mise, shims.join("made-up")).unwrap();
    symlink(&mise, shims.join("tail")).unwrap();
    let closed = [
        ".local/bin/gh",
        ".config/mise/config.toml",
        ".local/state/mise/trusted-configs/other",
        ".local/state/mise/tracked-configs/other",
        ".local/share/mise/tracked-configs/other",
        ".local/share/mise/downloads/other",
        ".cache/mise/other",
        ".config/gh/hosts.yml",
    ]
    .map(|name| write(name, "made-up-token"));
    let path = format!(
        "{}:{}:/usr/bin:/bin",
        shims.display(),
        mise.parent().unwrap().display()
    );
    let toolbox = Toolbox::new(&path, &home);
    (room.room.path, room.room.env) = (toolbox.path, toolbox.env);
    (room.room.readable, room.room.files) = (toolbox.readable, toolbox.files);
    assert!(room.sh("made-up | grep -q '^started as .*/made-up$' && mise | grep -q '/mise$'"));
    assert!(
        room.sh("test \"$(printf abc | tail -c 1)\" = c"),
        "the system's own"
    );
    assert!(!room.sh(&format!("printf abc | '{}/tail' -c 1", shims.display())));
    for file in closed {
        assert_eq!(fs::read_to_string(&file).unwrap(), "made-up-token");
        assert!(!room.sh(&format!("cat '{}'", file.display())), "{file:?}");
    }
    let (list, change) = ("ls -A", "echo x >>");
    assert!(!room.sh(&format!("{list} '{}'", mise.parent().unwrap().display())));
    assert!(!room.sh(&format!("{change} '{}'", mise.display())));
}

/// What is compared and closed would be the link, and not the folder behind it.
#[test]
fn a_link_in_place_of_a_folder_is_refused() {
    let room = Room::new();
    for which in 0..4 {
        let mut changed = room.room.clone();
        // Then the folder behind a link to the private one can be read.
        changed.readable.push(room.desk.root());
        let link = room.desk.root().join(format!("link-{which}"));
        let folders = [&mut changed.copy, &mut changed.scratch, &mut changed.output];
        if let Some(folder) = folders.into_iter().nth(which) {
            symlink(&folder, &link).unwrap();
            *folder = link;
        } else {
            // It was real when the sandbox was tried.
            let moved = room.desk.root().join("moved");
            fs::rename(room.private(), &moved).unwrap();
            symlink(&moved, room.private()).unwrap();
        }
        let why = wrapped(&changed, "/bin/ls", &[]).unwrap_err().to_string();
        assert!(why.contains("leads elsewhere"), "{which}: {why}");
    }
}

/// The Host lists the tools once, and one of them can remove a file of its own until a check starts.
#[test]
fn a_file_of_a_tool_that_is_gone_is_left_out() {
    let mut room = Room::new();
    let (kept, gone) = (room.desk.root().join("kept"), room.desk.root().join("gone"));
    for path in [&kept, &gone] {
        fs::write(path, "tool").unwrap();
        room.room.files.push(path.clone());
    }
    fs::remove_file(&gone).unwrap();
    assert!(room.sh(&format!("cat '{}'", kept.display())));
    let launch = wrapped(&room.room, "/bin/ls", &[]).unwrap();
    let names = |path: &Path| {
        launch
            .args
            .iter()
            .any(|a| a.contains(path.to_str().unwrap()))
    };
    assert!(names(&kept) && !names(&gone), "{:?}", launch.args);
    // One that leads elsewhere is refused as before, also if it leads nowhere.
    for to in [room.outside(), room.desk.root().join("nowhere")] {
        symlink(to, &gone).unwrap();
        let why = wrapped(&room.room, "/bin/ls", &[]).unwrap_err().to_string();
        assert!(why.contains("gone is missing or leads elsewhere"), "{why}");
        fs::remove_file(&gone).unwrap();
    }
    // Nor does a folder open in its place, with whatever is in it.
    fs::create_dir(&gone).unwrap();
    let why = wrapped(&room.room, "/bin/ls", &[]).unwrap_err().to_string();
    assert!(why.contains("gone is a folder now"), "{why}");
    fs::remove_dir(&gone).unwrap();
    // What is no file of a tool must be there. Without a whole tool, checks would only seem to fail.
    room.room.readable.push(gone);
    let why = wrapped(&room.room, "/bin/ls", &[]).unwrap_err().to_string();
    assert!(why.contains("gone is missing or leads elsewhere"), "{why}");
}

#[test]
fn a_rust_project_builds_outside_its_files() {
    let room = Room::new();
    let write = |path: &str, text: &str| {
        let path = room.room.copy.join(path);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, text).unwrap();
    };
    write(
        "Cargo.toml",
        "[package]\nname = \"tiny\"\nversion = \"0.1.0\"\nedition = \"2024\"\n",
    );
    write(
        "src/lib.rs",
        "#[test]\nfn adds() {\n    assert_eq!(1 + 1, 2);\n}\n",
    );
    let first = room.run("cargo", &["test", "--quiet"]);
    let said = String::from_utf8_lossy(&first.stderr);
    assert!(first.status.success(), "{said}");
    assert!(room.room.output.join("cargo/debug").is_dir());
    assert!(!room.room.copy.join("target").exists());
    let second = room.run("cargo", &["test"]);
    let said = String::from_utf8_lossy(&second.stderr);
    assert!(
        second.status.success() && !said.contains("Compiling"),
        "{said}"
    );
}

/// The Host runs checks through this extension, inside this sandbox.
#[test]
fn run_checks_works_in_the_room() {
    let mut room = Room::new();
    let extension = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../extensions/run-checks");
    let extension = extension.canonicalize().unwrap();
    room.room.readable.push(extension.clone());
    let outsider = Command::new("/bin/sleep").arg("60").spawn().unwrap();
    let check = |command: &[&str]| {
        fs::remove_dir_all(&room.room.copy).unwrap();
        room.desk
            .project
            .copy(&room.desk.base, &room.room.copy)
            .unwrap();
        let request = serde_json::json!({
            "revision": room.desk.base.as_str(),
            "items": [{ "name": "check", "input": { "command": command } }],
        });
        let file = room.room.scratch.join("request");
        fs::write(&file, request.to_string()).unwrap();
        let main = extension.join("main.mjs");
        let wrapped = wrapped(&room.room, "node", &[main.to_str().unwrap()]);
        let launch = wrapped.unwrap();
        let output = Command::new(launch.program)
            .args(launch.args)
            .env_clear()
            .envs(launch.env)
            .current_dir(launch.folder)
            .stdin(fs::File::open(&file).unwrap())
            .output()
            .unwrap();
        let said = String::from_utf8_lossy(&output.stdout).into_owned();
        let error = String::from_utf8_lossy(&output.stderr).into_owned();
        (output.status.success(), said, error)
    };
    let (ok, said, error) = check(&["cat", "a.txt"]);
    assert!(ok && said.contains(r#""value":"pass""#), "{said}{error}");
    assert!(
        said.contains(r#"one\ntwo"#) && said.contains(r#""done":true"#),
        "{said}"
    );
    let (ok, said, error) = check(&["sh", "-c", "echo no; exit 3"]);
    assert!(ok && said.contains(r#""value":"fail""#), "{said}{error}");
    // What a check leaves running in its group is ended, although the sandbox limits signals.
    let left = format!("/bin/sleep 7801.{} & echo left", std::process::id());
    let (ok, said, error) = check(&["sh", "-c", &left]);
    assert!(ok && said.contains(r#""value":"pass""#), "{said}{error}");
    let running = Command::new("/bin/ps")
        .args(["-A", "-o", "command="])
        .output()
        .unwrap();
    let running = String::from_utf8_lossy(&running.stdout).into_owned();
    let left = format!("/bin/sleep 7801.{}", std::process::id());
    assert!(!running.lines().any(|l| l == left));
    // Signals reach nothing else, and an edited file spoils the result.
    let (ok, said, error) = check(&["kill", &outsider.id().to_string()]);
    assert!(ok && said.contains(r#""value":"fail""#), "{said}{error}");
    let (ok, said, _) = check(&["sh", "-c", "echo x > a.txt"]);
    assert!(!ok && !said.contains("done"), "{said}");
    let mut outsider = outsider;
    assert!(outsider.try_wait().unwrap().is_none());
    outsider.kill().unwrap();
    outsider.wait().unwrap();
}

/// The Host writes into these folders between checks, so none may become a link in the meantime.
/// With them it could keep its folders from ever being removed.
#[cfg(target_os = "macos")]
#[test]
fn a_check_cannot_lock_its_files() {
    let room = Room::new();
    let folders = [&room.room.copy, &room.room.scratch, &room.room.output];
    for folder in folders {
        let file = folder.join("locked");
        fs::write(&file, "x").unwrap();
        for lock in [
            "chflags uchg",
            "chflags uappnd",
            "chflags hidden",
            "chmod +a 'everyone deny delete'",
        ] {
            assert!(!room.sh(&format!("{lock} '{}'", file.display())), "{lock}");
        }
        assert!(room.sh(&format!("chmod 700 '{0}' && rm '{0}'", file.display())));
    }
}

/// What builds do with files, and what would show if they needed flags or access lists.
#[test]
fn usual_ways_to_copy_and_unpack_files_work() {
    let room = Room::new();
    let mac = "cp -cR a d; mv d e; ditto a f; rsync -a a/ h/";
    let linux = "cp -a a d; mv d e; cp -R --reflink=auto a f";
    let own = if MAC { mac } else { linux };
    let steps = "set -e; cd \"$TMPDIR\"; mkdir -p a/b; echo x > a/b/file; chmod 755 a/b/file
        ln -s b/file a/link; ln a/b/file a/hard; cp -pR a c
        tar cf a.tar a; mkdir g; tar xpf a.tar -C g; install -m 755 a/hard i
        git init -q r; cd r; cp -R ../a .; git add .
        git -c user.name=t -c user.email=t@example.invalid commit -qm t; git clone -q . ../s
        test -x ../s/a/b/file";
    assert!(room.sh(steps));
    assert!(room.sh(&format!("set -e; cd \"$TMPDIR\"; {own}")));
}

#[test]
fn a_check_cannot_replace_its_own_folders() {
    let room = Room::new();
    let outside = room.desk.root().join("elsewhere");
    fs::create_dir(&outside).unwrap();
    for place in [&room.room.copy, &room.room.scratch, &room.room.output] {
        let (place, outside) = (place.display(), outside.display());
        for attempt in [
            format!("cd / && mv '{place}' '{place}/../moved'"),
            format!("cd / && rm -rf '{place}'; ln -s '{outside}' '{place}'"),
            format!("cd / && rmdir '{place}'"),
        ] {
            room.sh(&attempt);
            let facts = fs::symlink_metadata(place.to_string());
            assert!(facts.is_ok_and(|f| f.is_dir()), "{attempt}");
        }
    }
    assert!(room.sh("mkdir x && mv x y && rmdir y && touch z && rm z"));

    let mut room = room;
    let link = room.desk.root().join("link");
    symlink(&outside, &link).unwrap();
    room.room.output = link;
    assert!(room.room.use_prepared(&outside).is_err());
    assert_eq!(fs::read_dir(&outside).unwrap().count(), 0);
}

#[test]
fn prepared_downloads_arrive_whole_every_time_and_stay_as_they_are() {
    let room = Room::new();
    let prepared = room.desk.root().join("prepared");
    fs::create_dir_all(prepared.join("uv")).unwrap();
    fs::write(prepared.join("uv/wheel"), "original").unwrap();
    for _ in 0..2 {
        room.room.use_prepared(&prepared).unwrap();
        let change = "cat \"$XDG_CACHE_HOME/uv/wheel\" && echo x > \"$XDG_CACHE_HOME/uv/wheel\"";
        let output = room.run("/bin/sh", &["-c", change]);
        assert_eq!(String::from_utf8_lossy(&output.stdout), "original");
    }
    assert_eq!(
        fs::read_to_string(prepared.join("uv/wheel")).unwrap(),
        "original"
    );
}

/// They ignore `XDG_CACHE_HOME`, at least on macOS.
#[test]
fn bun_go_and_nuget_find_prepared_downloads_by_themselves() {
    let room = Room::new();
    let prepared = room.desk.root().join("prepared");
    for (folder, variable) in [
        ("bun", "BUN_INSTALL_CACHE_DIR"),
        ("go-build", "GOCACHE"),
        ("go/mod", "GOMODCACHE"),
        ("nuget", "NUGET_PACKAGES"),
    ] {
        fs::create_dir_all(prepared.join(folder)).unwrap();
        fs::write(prepared.join(folder).join("package"), folder).unwrap();
        room.room.use_prepared(&prepared).unwrap();
        let read = format!("cat \"${variable}/package\" && touch \"${variable}/new\"");
        let output = room.run("/bin/sh", &["-c", &read]);
        assert!(output.status.success(), "{variable}");
        assert_eq!(String::from_utf8_lossy(&output.stdout), folder);
    }
    // The owner's downloads stay as they are, whatever a check does with its copy.
    assert!(!prepared.join("bun/new").exists());
    assert!(room.sh("touch \"$DOTNET_CLI_HOME/first-use\""));
}

/// The package comes from the downloads on this computer, which these tests needed as well.
#[test]
fn a_rust_project_uses_packages_downloaded_before() {
    let room = Room::new();
    let lock = include_str!("../../../Cargo.lock");
    let version = lock.split("name = \"itoa\"\nversion = \"").nth(1).unwrap();
    let version = version.split('"').next().unwrap();
    let project = format!(
        "[package]\nname = \"tiny\"\nversion = \"0.1.0\"\nedition = \"2024\"\n\
         [dependencies]\nitoa = \"={version}\"\n"
    );
    fs::write(room.room.copy.join("Cargo.toml"), project).unwrap();
    fs::create_dir(room.room.copy.join("src")).unwrap();
    let source = "#[test]\nfn prints() { assert_eq!(itoa::Buffer::new().format(7), \"7\"); }\n";
    fs::write(room.room.copy.join("src/lib.rs"), source).unwrap();
    let output = room.run("cargo", &["test", "--quiet"]);
    let said = String::from_utf8_lossy(&output.stderr);
    assert!(output.status.success(), "{said}");
}

#[test]
fn a_node_project_runs_its_tests() {
    let room = Room::new();
    let test = "import test from 'node:test';\n\
        import { execFileSync } from 'node:child_process';\n\
        test('runs git', () => { execFileSync('git', ['status']); });\n";
    fs::write(room.room.copy.join("tiny.test.mjs"), test).unwrap();
    let output = room.run("node", &["--test"]);
    let said = String::from_utf8_lossy(&output.stdout);
    assert!(output.status.success() && said.contains("pass 1"), "{said}");
}
