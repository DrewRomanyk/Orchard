//! Runs the checks that `docs/first-tasks` gives to Orchard's own project, as the Host would: each
//! through run-checks, in the check sandbox without any port, in new folders with a clean copy of
//! the last commit. Before that it prepares the downloads with the commands from the same page.
//! Takes minutes and needs the network for the downloads, so by hand:
//!
//! ```sh
//! mise exec -- cargo test -p orchard-runner --test self_check -- --ignored --nocapture
//! ```
//!
//! `ORCHARD_CHECK="node scripts/check-repo.mjs"` runs that one command instead of the list.
#![cfg(target_os = "macos")]

use std::{
    env, fs,
    io::Write,
    os::unix::process::CommandExt,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    time::{Duration, Instant},
};

use orchard_runner::{
    Attempt, CheckRoom, Chosen, Commit, GuardCommand, Project, Repository, Toolbox, Unsandboxed,
};
use serde_json::Value;

const PAGE: &str = "docs/first-tasks/README.md";

struct Bench {
    project: Project,
    commit: Commit,
    root: PathBuf,
    private: PathBuf,
    prepared: PathBuf,
    extension: PathBuf,
}

/// The table's names and commands.
fn checks(page: &str) -> Vec<(String, String)> {
    let (_, table) = page.split_once("## Orchard's own checks").unwrap();
    let rows = table.lines().filter_map(|line| {
        let (name, command) = line.strip_prefix("| ")?.split_once(" | `")?;
        Some((name.to_owned(), command.strip_suffix("` |")?.to_owned()))
    });
    rows.collect()
}

/// The commands that prepare the downloads, without the line that names the owner's folder.
fn preparation(page: &str) -> String {
    let (_, rest) = page.split_once("### Prepare the downloads once").unwrap();
    let (_, rest) = rest.split_once("```sh\n").unwrap();
    let (block, _) = rest.split_once("\n```").unwrap();
    let (first, commands) = block.split_once('\n').unwrap();
    assert!(first.starts_with("prepared="), "{first}");
    commands.into()
}

impl Bench {
    fn new(root: &Path) -> Self {
        let repository = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
        let repository = repository.canonicalize().unwrap();
        let git = |args: &[&str]| {
            let output = Command::new("git")
                .args(args)
                .current_dir(&repository)
                .output()
                .unwrap();
            assert!(output.status.success(), "git {args:?}");
            String::from_utf8(output.stdout).unwrap().trim().to_owned()
        };
        let branch = git(&["symbolic-ref", "--short", "HEAD"]);
        let edits = git(&["status", "--porcelain"]);
        assert_eq!(
            edits, "",
            "Commit first. The checks see the last commit only."
        );
        let make = |name: &str| {
            let path = root.join(name);
            fs::create_dir_all(&path).unwrap();
            path
        };
        let private = make("private");
        let project = Project::open(&private.join("project.git")).unwrap();
        // This may be a worktree of a repository somewhere else, which the owner would confirm.
        let belongs = Repository::of(&repository).unwrap();
        let chosen = Chosen {
            folder: &repository,
            confirmed: Some(&belongs.git),
        };
        let commit = project.fetch_base(chosen, &branch).unwrap();
        println!("{branch} at {}", commit.as_str());
        Self {
            project,
            commit,
            prepared: make("prepared"),
            private,
            root: root.into(),
            extension: repository.join("extensions/run-checks"),
        }
    }

    /// Outside the sandbox, like the owner, but in a copy of its own.
    fn prepare(&self) -> String {
        let copy = self.root.join("prepare");
        self.project.copy(&self.commit, &copy).unwrap();
        let page = fs::read_to_string(copy.join(PAGE)).unwrap();
        let began = Instant::now();
        let status = Command::new("/bin/sh")
            .args(["-e", "-c", &preparation(&page)])
            .env("prepared", &self.prepared)
            .env("MISE_TRUSTED_CONFIG_PATHS", &copy)
            .current_dir(&copy)
            .status()
            .unwrap();
        assert!(status.success(), "The downloads could not be prepared");
        println!("Prepared in {:?}", began.elapsed());
        page
    }

    /// Whether it passed, and what it printed at the end. The same steps as in the Host.
    fn run(&self, name: &str, command: &str) -> (bool, String) {
        assert!(!command.contains(['"', '\'', '\\']), "Only plain words");
        let attempt = Attempt::make(&self.root.join("checks")).unwrap();
        self.project.copy(&self.commit, &attempt.copy()).unwrap();
        let home = env::home_dir().unwrap();
        let tools = Toolbox::new(&env::var("PATH").unwrap(), &home);
        let mut tools = tools.for_project(&attempt.copy(), &home);
        assert_eq!(tools.missing, [""; 0], "Pinned and not installed");
        tools.readable.push(self.extension.clone());
        let room = CheckRoom {
            copy: attempt.copy(),
            scratch: attempt.scratch(),
            output: attempt.output(),
            private: self.private.clone(),
            readable: tools.readable,
            loopback: false,
            path: tools.path,
            env: tools.env,
        };
        room.use_prepared(&self.prepared).unwrap();
        let result = self.in_room(&room, &attempt, name, command);
        assert!(attempt.stop(Duration::from_secs(5)).unwrap().confirmed);
        attempt.remove().unwrap();
        result
    }

    fn in_room(
        &self,
        room: &CheckRoom,
        attempt: &Attempt,
        name: &str,
        command: &str,
    ) -> (bool, String) {
        let leash = GuardCommand {
            program: env!("CARGO_BIN_EXE_orchard-leash").into(),
            args: Vec::new(),
        };
        let main = self.extension.join("main.mjs");
        let args = ["node".to_owned(), main.to_str().unwrap().to_owned()];
        let env = Path::new("/usr/bin/env");
        let held = room
            .leashed(attempt, &leash, env, &args, Unsandboxed::Refuse)
            .unwrap();
        let mut running = Command::new(held.program)
            .args(held.args)
            .env_clear()
            .envs(held.env)
            .current_dir(held.folder)
            .process_group(0)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .unwrap();
        let words: Vec<&str> = command.split_whitespace().collect();
        let items = serde_json::json!([{ "name": name, "input": { "command": words } }]);
        let request = serde_json::json!({ "revision": self.commit.as_str(), "items": items });
        let mut stdin = running.stdin.take().unwrap();
        stdin.write_all(request.to_string().as_bytes()).unwrap();
        drop(stdin);
        let output = running.wait_with_output().unwrap();
        println!("{}", String::from_utf8_lossy(&output.stderr));
        let lines = output.stdout.split(|b| *b == b'\n');
        let reports: Vec<Value> = lines
            .filter_map(|line| serde_json::from_slice(line).ok())
            .collect();
        let said = reports
            .iter()
            .filter_map(|r| r["output"].as_str())
            .collect();
        let passed = reports.iter().any(|r| r["value"] == "pass");
        let done = reports.iter().any(|r| r["done"] == true);
        (output.status.success() && passed && done, said)
    }

    /// What the Host allows one check at most.
    fn limit(&self) -> Duration {
        let manifest = fs::read(self.extension.join("extension.json")).unwrap();
        let manifest: Value = serde_json::from_slice(&manifest).unwrap();
        Duration::from_secs(manifest["timeLimitSeconds"].as_u64().unwrap())
    }
}

#[test]
#[ignore = "takes minutes and needs the network"]
fn orchard_passes_its_own_checks() {
    let dir = tempfile::tempdir().unwrap();
    // As long as the usual path, and with a space like it.
    let root = dir.path().canonicalize().unwrap();
    let bench = Bench::new(&root.join("Library/Application Support/Orchard"));
    let page = bench.prepare();
    let list = match env::var("ORCHARD_CHECK") {
        Ok(command) => vec![("Only this".to_owned(), command)],
        Err(_) => checks(&page),
    };
    assert!(!list.is_empty(), "{PAGE} names no checks");
    let mut results = Vec::new();
    for (name, command) in &list {
        println!("\n== {name}: {command}");
        let began = Instant::now();
        let (passed, said) = bench.run(name, command);
        let in_time = began.elapsed() < bench.limit();
        println!("{said}");
        results.push((passed && in_time, name, began.elapsed()));
    }
    println!("\n== {PAGE} in the sandbox");
    for (passed, name, took) in &results {
        let result = if *passed { "pass" } else { "FAIL" };
        println!("{result} {name} ({:.1} s)", took.as_secs_f32());
    }
    assert!(results.iter().all(|(passed, ..)| *passed), "Not all passed");
}
