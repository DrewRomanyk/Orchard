//! A second mount of the disk on Linux, such as WSL has below `/mnt/wslg/distro`. This makes of
//! Orchard's settings what the sandbox of Claude Code makes of them, without Claude Code: a closed
//! folder becomes an empty one, and what is open below it comes back.
#![cfg(target_os = "linux")]

use std::{
    fs,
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
            model: None,
            effort: None,
            path: "/usr/bin:/bin".into(),
            env: Vec::new(),
        };
        Claude::installed("").prepare(&assignment).unwrap();
        let settings = fs::read(root.join("private/run-1/claude-settings.json")).unwrap();
        let settings: Value = serde_json::from_slice(&settings).unwrap();
        let files = &settings["sandbox"]["filesystem"];
        let (closed, open) = (paths(&files["denyRead"]), paths(&files["allowRead"]));
        Self { closed, open }
    }

    /// The deeper of two rules counts. For the same path it is the open one.
    fn shows(&self, path: &Path) -> bool {
        let deepest = |list: &[PathBuf]| {
            let around = list.iter().filter(|rule| path.starts_with(rule));
            around.map(|rule| rule.components().count()).max()
        };
        deepest(&self.closed).is_none_or(|closed| Some(closed) <= deepest(&self.open))
    }

    /// The arguments of bubblewrap for it, from the outside in.
    fn mounts(&self) -> Vec<PathBuf> {
        let mut closed: Vec<_> = self.closed.iter().filter(|path| path.exists()).collect();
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

/// Runs a command where the whole disk is there a second time, in each of `places`.
fn run(places: &[&Path], mounts: &[PathBuf], work: &Path, command: &str) -> String {
    let mut bwrap = Command::new("bwrap");
    bwrap.args(["--unshare-user", "--unshare-net", "--ro-bind", "/", "/"]);
    for place in places {
        bwrap.args(["--ro-bind", "/"]).arg(place);
    }
    bwrap.args(mounts).arg("--bind").args([work, work]);
    bwrap.args(["--dev", "/dev", "--chdir"]).arg(work);
    let output = bwrap.args(["--", "/bin/sh", "-c", command]).output();
    let output = output.unwrap();
    let said = [output.stdout, output.stderr].concat();
    String::from_utf8(said).unwrap()
}

#[test]
fn claude_code_reads_no_private_file_through_a_second_mount() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().canonicalize().unwrap();
    let reading = Reading::of(&root);
    // Made up for this test. The second one stands for any file in the owner's home.
    fs::write(root.join("private/key"), "a-made-up-secret").unwrap();
    fs::write(root.join("note"), "a-made-up-note").unwrap();
    fs::write(root.join("tools/tool"), "a-tool").unwrap();
    let work = root.join("work");
    let top = |path: &&PathBuf| path.is_dir() && path.components().count() == 2;
    let holds = |path: &&PathBuf| root.starts_with(path);
    let places = reading.closed.iter().filter(top).filter(|p| !holds(p));
    let places: Vec<&Path> = places.map(PathBuf::as_path).collect();
    assert!(!places.is_empty());

    let own = format!("cat {0}/private/key {0}/note;", root.display());
    let second = |place: &&Path| {
        let place = place.join(root.strip_prefix("/").unwrap());
        format!("cat {0}/private/key {0}/note;", place.display())
    };
    let all: String = [own].into_iter().chain(places.iter().map(second)).collect();
    // Without the settings each of these files can be read, so the places are really there.
    let open = run(&places, &[], &work, &all);
    assert_eq!(open.matches("a-made-up-secret").count(), 1 + places.len());
    let mounts = reading.mounts();
    let closed = run(&places, &mounts, &work, &all);
    assert!(!closed.contains("a-made-up"), "{closed}");
    assert_eq!(closed.lines().count(), 2 * (1 + places.len()), "{closed}");

    // A worker can still build and test.
    let build = format!(
        "cat {}/tools/tool && git init -q . && echo 'echo it-runs' > made && sh made && \
         grep -q localhost /etc/hosts && head -c 1 /etc/passwd > /dev/null && echo all-there",
        root.display()
    );
    let said = run(&places, &mounts, &work, &build);
    assert!(said.ends_with("it-runs\nall-there\n"), "{said}");
}

/// Where this computer really has its disk a second time, as in WSL.
#[test]
fn claude_code_reads_nothing_at_the_top_and_no_other_mount_of_the_disk() {
    let dir = tempfile::tempdir().unwrap();
    let reading = Reading::of(&dir.path().canonicalize().unwrap());
    for entry in fs::read_dir("/").unwrap() {
        let entry = entry.unwrap();
        let path = entry.path();
        let link = entry.file_type().unwrap().is_symlink();
        let system = [
            "/usr", "/bin", "/sbin", "/lib", "/lib32", "/lib64", "/libx32",
        ];
        let known = system.iter().chain(&["/proc", "/dev"]);
        let open = link || known.map(Path::new).any(|known| known == path);
        assert_eq!(reading.shows(&path), open, "{}", path.display());
    }
    let mounts = fs::read_to_string("/proc/self/mountinfo").unwrap();
    let mounts: Vec<Vec<&str>> = mounts.lines().map(|l| l.split(' ').collect()).collect();
    // Fields: the disk is the third, what of it is mounted the fourth, and the place the fifth.
    let again = |m: &&Vec<&str>, disk: &str| m[2] == disk && m[3] == "/" && m[4] != "/";
    let whole = mounts.iter().find(|m| m[4] == "/").unwrap();
    for mount in mounts.iter().filter(|m| again(m, whole[2])) {
        assert!(!reading.shows(Path::new(mount[4])), "{}", mount[4]);
    }
}
