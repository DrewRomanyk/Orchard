//! What the check sandbox really stops, on macOS.
#![cfg(target_os = "macos")]

mod common;

use std::{
    env, fs,
    io::{Read, Write},
    net::{Shutdown, TcpListener},
    os::unix::fs::symlink,
    path::{Path, PathBuf},
    process::{Command, Output, Stdio},
    thread,
};

use common::Desk;
use orchard_runner::{CheckRoom, Error, Unsandboxed, toolchains};

struct Room {
    desk: Desk,
    room: CheckRoom,
}

impl Room {
    fn new() -> Self {
        let desk = Desk::new();
        let make = |name: &str| {
            let path = desk.root().join(name);
            fs::create_dir_all(&path).unwrap();
            path
        };
        let room = CheckRoom {
            copy: desk.root().join("check/copy"),
            scratch: make("check/scratch"),
            output: make("check/output"),
            private: make("private"),
            readable: toolchains(&env::home_dir().unwrap()),
            loopback: false,
            path: env::var("PATH").unwrap(),
        };
        desk.project.copy(&desk.base, &room.copy).unwrap();
        fs::write(room.private.join("orchard.db"), "private").unwrap();
        fs::write(desk.root().join("outside.txt"), "outside").unwrap();
        Self { desk, room }
    }

    fn run(&self, program: &str, args: &[&str]) -> Output {
        let args: Vec<String> = args.iter().map(|a| (*a).into()).collect();
        let launch = self
            .room
            .wrap(Path::new(program), &args, Unsandboxed::Refuse)
            .unwrap();
        Command::new(launch.program)
            .args(launch.args)
            .env_clear()
            .envs(launch.env)
            .current_dir(launch.folder)
            .stdin(Stdio::null())
            .output()
            .unwrap()
    }

    fn sh(&self, script: &str) -> bool {
        let output = self.run("/bin/sh", &["-c", script]);
        // Shown only when a test fails.
        println!("{script}\n{}", String::from_utf8_lossy(&output.stderr));
        output.status.success()
    }

    fn outside(&self) -> PathBuf {
        self.desk.root().join("outside.txt")
    }
}

#[test]
fn writes_stay_in_the_room() {
    let room = Room::new();
    assert!(room.sh("echo x > new.txt && echo x > a.txt && mkdir -p d/e"));
    assert!(room.sh("echo x > \"$TMPDIR/t\" && mkdir \"$CARGO_TARGET_DIR\""));
    let outside = room.outside();
    let new = room.desk.root().join("planted.txt");
    let attempts = [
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
        // The owner's own git would run what this file names.
        "for f in /private/var/folders/*/*/T/xcrun_db; do echo x >> $f; done".into(),
    ];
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
        format!("cat '{}/orchard.db'", room.room.private.display()),
        format!("ls '{}'", room.room.private.display()),
        format!("cat '{}'", room.outside().display()),
        format!("cat '{}/Cargo.toml'", here.display()),
        "ls ~".into(),
        "ls ~/Library/Keychains".into(),
        "security list-keychains".into(),
    ];
    for attempt in attempts {
        assert!(!room.sh(&attempt), "This worked: {attempt}");
    }
    assert!(room.sh("cat a.txt && ls /usr/bin"));
}

#[test]
fn a_private_folder_wins_over_a_readable_one() {
    let mut room = Room::new();
    room.room.readable.push(room.desk.root());
    assert!(room.sh(&format!("cat '{}'", room.outside().display())));
    assert!(!room.sh(&format!("cat '{}/orchard.db'", room.room.private.display())));
}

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
    room.room.loopback = true;
    assert!(room.sh(&get));
    assert!(!room.sh(ask));
}

#[test]
fn other_programs_are_out_of_reach() {
    let room = Room::new();
    let mut other = Command::new("/bin/sleep").arg("60").spawn().unwrap();
    assert!(!room.sh(&format!("/bin/kill {}", other.id())));
    assert!(other.try_wait().unwrap().is_none());
    other.kill().unwrap();
    other.wait().unwrap();
    // Each of these would hand work to a process outside the sandbox.
    for attempt in [
        "/bin/launchctl list",
        "/usr/bin/osascript -e 'tell application \"Finder\" to count windows'",
        "/usr/bin/open -g /System/Applications/Calculator.app",
        "/usr/bin/pbpaste -Prefer txt && test -n \"$(/usr/bin/pbpaste)\"",
        "/usr/bin/sandbox-exec -p '(version 1)(allow default)' /bin/ls ~",
    ] {
        assert!(!room.sh(attempt), "This worked: {attempt}");
    }
}

#[test]
fn a_link_in_place_of_a_folder_is_refused() {
    let mut room = Room::new();
    let link = room.desk.root().join("link");
    symlink(&room.room.output, &link).unwrap();
    room.room.output = link;
    let wrapped = room
        .room
        .wrap(Path::new("/bin/ls"), &[], Unsandboxed::Refuse);
    assert!(matches!(wrapped, Err(Error::Refused(_))));
}

#[test]
fn a_rust_project_builds_tests_and_keeps_its_output() {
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
