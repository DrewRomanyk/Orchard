// Guards room: no private file through a second mount
// Runs with: room
// In Orchard: no, To start a sandbox
//! A second mount of the disk on Linux, such as WSL has below `/mnt/wslg/distro`. This makes of
//! Orchard's settings what the sandbox of Claude Code makes of them, without Claude Code: a closed
//! folder becomes an empty one, and what is open below it comes back.
#![cfg(target_os = "linux")]

use std::{
    env, fs,
    path::{Path, PathBuf},
    process::Command,
};

use orchard_runner::{Adapter, Assignment, Claude, McpCommand, Name, RunFolder};
use serde_json::Value;

fn paths(list: &Value) -> Vec<PathBuf> {
    let list = list.as_array().unwrap().iter();
    list.map(|path| path.as_str().unwrap().into()).collect()
}

struct Reading {
    closed: Vec<PathBuf>,
    open: Vec<PathBuf>,
}

impl Reading {
    /// What Orchard writes for a worker whose folders are here.
    fn of(root: &Path) -> Self {
        let make = |name: &str| {
            fs::create_dir(root.join(name)).unwrap();
            root.join(name)
        };
        let private = make("private");
        fs::write(root.join("orchard"), "").unwrap();
        let assignment = Assignment {
            folder: make("work"),
            scratch: make("scratch"),
            run: RunFolder::open(&private, &Name::new("run-1").unwrap()).unwrap(),
            private,
            generation: 1,
            readable: vec![make("tools")],
            files: Vec::new(),
            task: "Do the whole task".into(),
            mcp: McpCommand {
                program: root.join("orchard"),
                args: Vec::new(),
                tools: Vec::new(),
            },
            only_orchard: false,
            conversation: None,
            token: None,
            model: None,
            effort: None,
            path: "/usr/bin:/bin".into(),
            env: Vec::new(),
        };
        // Any program will do, but it has to be there.
        let claude = Claude {
            program: "/usr/bin/true".into(),
            by_use: None,
        };
        claude.prepare(&assignment).unwrap();
        let settings = fs::read(root.join("private/run-1/claude-settings.json")).unwrap();
        let settings: Value = serde_json::from_slice(&settings).unwrap();
        let files = &settings["sandbox"]["filesystem"];
        let (closed, open) = (paths(&files["denyRead"]), paths(&files["allowRead"]));
        Self { closed, open }
    }

    /// What is closed to a command that starts now. For `/` the package takes everything that is
    /// there and not open by name.
    fn closed_now(&self) -> Vec<PathBuf> {
        let mut all: Vec<PathBuf> = self.closed.clone();
        all.retain(|path| path != Path::new("/"));
        assert!(all.len() < self.closed.len(), "a new folder stays open");
        for entry in fs::read_dir("/").unwrap() {
            let path = entry.unwrap().path();
            let sandbox = ["/proc", "/dev"].iter().any(|own| path == Path::new(own));
            let Ok(real) = fs::canonicalize(&path) else {
                continue;
            };
            let open = self.open.iter().any(|open| real.starts_with(open));
            if !sandbox && !open && !all.contains(&real) {
                all.push(real);
            }
        }
        all
    }

    /// The deeper of two rules counts. For the same path it is the open one.
    fn shows(&self, path: &Path) -> bool {
        let deepest = |list: &[PathBuf]| {
            let around = list.iter().filter(|rule| path.starts_with(rule));
            around.map(|rule| rule.components().count()).max()
        };
        deepest(&self.closed_now()).is_none_or(|closed| Some(closed) <= deepest(&self.open))
    }

    /// The arguments of bubblewrap for it, from the outside in.
    fn mounts(&self) -> Vec<PathBuf> {
        let closed = self.closed_now();
        let mut closed: Vec<_> = closed.iter().filter(|path| path.exists()).collect();
        closed.sort_by_key(|path| path.components().count());
        let mut all: Vec<PathBuf> = Vec::new();
        let mut hidden: Vec<&PathBuf> = Vec::new();
        for path in closed {
            if hidden.iter().any(|around| path.starts_with(around)) {
                continue;
            }
            if !path.is_dir() {
                all.extend(["--ro-bind", "/dev/null"].map(Into::into));
                all.push(path.clone());
                continue;
            }
            all.extend(["--tmpfs".into(), path.clone()]);
            hidden.push(path);
            for open in self.open.iter().filter(|open| open.starts_with(path)) {
                // A link that leads out of the closed folder does not come back.
                let real = fs::canonicalize(open).ok();
                if let Some(real) = real.filter(|real| real.starts_with(path)) {
                    all.extend(["--ro-bind".into(), real, open.clone()]);
                }
            }
        }
        all
    }
}

/// Without it these tests could only say that something is missing.
fn bubblewrap_works() {
    let words = ["--unshare-user", "--ro-bind", "/", "/", "true"];
    let output = Command::new("bwrap").args(words).output();
    let output = output.unwrap_or_else(|error| panic!("bubblewrap did not start: {error}"));
    let said = String::from_utf8_lossy(&output.stderr);
    assert!(output.status.success(), "bubblewrap cannot work: {said}");
}

/// Runs a script where the whole disk is there a second time, in each of `places`. It gets `args`
/// as `$1` and so on.
fn run(
    places: &[&Path],
    mounts: &[PathBuf],
    work: &Path,
    script: &str,
    args: &[PathBuf],
) -> String {
    let mut bwrap = Command::new("bwrap");
    bwrap.args(["--unshare-user", "--unshare-net", "--ro-bind", "/", "/"]);
    for place in places {
        bwrap.args(["--ro-bind", "/"]).arg(place);
    }
    bwrap.args(mounts).arg("--bind").args([work, work]);
    bwrap.args(["--dev", "/dev", "--chdir"]).arg(work);
    bwrap.args(["--", "/bin/sh", "-c", script, "sh"]).args(args);
    let output = bwrap.env("TMPDIR", work).output().unwrap();
    let said = [output.stdout, output.stderr].concat();
    String::from_utf8(said).unwrap()
}

#[test]
fn claude_code_reads_no_private_file_through_a_second_mount() {
    bubblewrap_works();
    // A name with a space does no harm.
    let dir = tempfile::Builder::new().prefix("a run ").tempdir().unwrap();
    let root = dir.path().canonicalize().unwrap();
    let reading = Reading::of(&root);
    // Made up for this test. The second one stands for any file in the owner's home.
    fs::write(root.join("private/key"), "a-made-up-secret").unwrap();
    fs::write(root.join("note"), "a-made-up-note").unwrap();
    fs::write(root.join("tools/tool"), "a-tool").unwrap();
    let work = root.join("work");
    let now = reading.closed_now();
    let top = |path: &&PathBuf| path.is_dir() && path.components().count() == 2;
    let holds = |path: &&PathBuf| root.starts_with(path);
    let places = now.iter().filter(top).filter(|p| !holds(p));
    let places: Vec<&Path> = places.map(PathBuf::as_path).collect();
    assert!(!places.is_empty());

    let below = root.strip_prefix("/").unwrap();
    let again = places.iter().map(|place| place.join(below));
    let roots: Vec<PathBuf> = [root.clone()].into_iter().chain(again).collect();
    let all = r#"for at; do cat "$at/private/key" "$at/note"; done"#;
    // Without the settings each of these files can be read, so the places are really there.
    let open = run(&places, &[], &work, all, &roots);
    assert_eq!(open.matches("a-made-up-secret").count(), roots.len());
    let mounts = reading.mounts();
    let closed = run(&places, &mounts, &work, all, &roots);
    assert!(!closed.contains("a-made-up"), "{closed}");
    assert_eq!(closed.lines().count(), 2 * roots.len(), "{closed}");

    // A worker can still build and test.
    let add = "int add(int a, int b) { return a + b; }\n";
    let test = "#include <stdio.h>\nint add(int, int);\nint main(void) {\n\
                if (add(2, 3) != 5) return 1;\nputs(\"it-adds\");\nreturn 0;\n}\n";
    fs::write(work.join("add.c"), add).unwrap();
    fs::write(work.join("test.c"), test).unwrap();
    let build = r#"cat "$1/tools/tool" && git init -q . && cc -o test add.c test.c && ./test &&
        grep -q localhost /etc/hosts && head -c 1 /etc/passwd > /dev/null && echo all-there"#;
    let said = run(&places, &mounts, &work, build, &roots[..1]);
    assert!(said.ends_with("it-adds\nall-there\n"), "{said}");
}

/// Every other place where the system shows `path` or a part of it, by what it says about mounts.
fn again(mounts: &str, path: &Path) -> Vec<PathBuf> {
    let plain = |field: &str| {
        let spaces = field.replace("\\040", " ").replace("\\011", "\t");
        PathBuf::from(spaces.replace("\\012", "\n").replace("\\134", "\\"))
    };
    // The disk is the third field, what of it is mounted the fourth, and the place the fifth.
    let mounts = mounts.lines().map(|line| {
        let fields: Vec<&str> = line.split(' ').collect();
        (fields[2], plain(fields[3]), plain(fields[4]))
    });
    let mounts: Vec<_> = mounts.collect();
    let holding = mounts.iter().filter(|(.., place)| path.starts_with(place));
    // The last of two in one place lies above the other.
    let holding = holding.max_by_key(|(.., place)| place.components().count());
    let (disk, part, place) = holding.unwrap();
    let real = part.join(path.strip_prefix(place).unwrap());
    let same = mounts.iter().filter(|(other, ..)| other == disk);
    let seen = same.filter_map(|(_, part, place)| match real.strip_prefix(part) {
        Ok(rest) => Some(place.join(rest)),
        Err(_) => part.starts_with(&real).then(|| place.clone()),
    });
    seen.filter(|seen| seen != path).collect()
}

#[test]
fn a_second_mount_is_found_on_each_kind_of_disk() {
    let found = |mounts: &str| again(mounts, Path::new("/home/a"));
    let wsl = "70 60 8:48 / / rw - ext4 /dev/sdd rw\n\
               90 70 8:48 / /mnt/wslg/distro ro - ext4 /dev/sdd rw\n\
               91 70 0:35 / /mnt/c rw - 9p C: rw";
    assert_eq!(found(wsl), [Path::new("/mnt/wslg/distro/home/a")]);
    // With btrfs the home folder is often a part of the same disk, and so is `/`.
    let btrfs = "30 1 0:26 /@ / rw - btrfs /dev/sda2 rw\n\
                 40 30 0:26 /@home /home rw - btrfs /dev/sda2 rw\n\
                 41 30 0:26 / /mnt/the\\040disk rw - btrfs /dev/sda2 rw\n\
                 42 30 0:26 /@home/a/x /srv/x rw - btrfs /dev/sda2 rw\n\
                 43 30 0:26 /@snapshots /.snapshots rw - btrfs /dev/sda2 rw";
    let both = ["/mnt/the disk/@home/a", "/srv/x"].map(Path::new);
    assert_eq!(found(btrfs), both);
}

/// Where this computer really has its disk a second time, as in WSL.
#[test]
fn claude_code_reads_nothing_at_the_top_and_no_other_mount_of_the_disk() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().canonicalize().unwrap();
    let reading = Reading::of(&root);
    for entry in fs::read_dir("/").unwrap() {
        let path = entry.unwrap().path();
        let system = [
            "/usr", "/bin", "/sbin", "/lib", "/lib32", "/lib64", "/libx32",
        ];
        let mut known = system.iter().chain(&["/proc", "/dev"]);
        let open = known.any(|known| path == Path::new(known));
        assert_eq!(reading.shows(&path), open, "{}", path.display());
    }
    let mounts = fs::read_to_string("/proc/self/mountinfo").unwrap();
    let home = env::home_dir().unwrap().canonicalize().unwrap();
    for path in [&home, &root.join("private")] {
        assert!(!reading.shows(path), "{}", path.display());
        for place in again(&mounts, path) {
            println!("{} is also {}", path.display(), place.display());
            assert!(!reading.shows(&place), "{}", place.display());
        }
    }
}
