//! Runs a project's own checks as the Host would: through run-checks, in the check sandbox, on a
//! clean copy of a commit. Takes minutes, so by hand:
//!
//! ```sh
//! UV_CACHE_DIR=/a/folder/uv uv run --python 3.13.12 --locked scripts/check-contracts.py
//! ORCHARD_PREPARED=/a/folder ORCHARD_BRANCH=next \
//!   cargo test -p orchard-runner --test self_check -- --ignored --nocapture
//! ```
#![cfg(target_os = "macos")]

use std::{
    env, fs,
    os::unix::process::CommandExt,
    path::Path,
    process::Command,
    time::{Duration, Instant},
};

use orchard_runner::{
    Attempt, CheckRoom, Chosen, GuardCommand, Project, Repository, Toolbox, Unsandboxed, remove,
};

#[test]
#[ignore = "takes minutes and needs prepared downloads"]
fn orchard_checks_itself() {
    let repository = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../..")
        .canonicalize()
        .unwrap();
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().canonicalize().unwrap();
    let make = |name: &str| {
        let path = root.join(name);
        fs::create_dir_all(&path).unwrap();
        path
    };
    let private = make("private");
    let project = Project::open(&private.join("project.git")).unwrap();
    let branch = env::var("ORCHARD_BRANCH").expect("Set ORCHARD_BRANCH");
    // This may be a worktree of a repository somewhere else, which the owner would confirm.
    let belongs = Repository::of(&repository).unwrap();
    println!("Reading {}", belongs.git.display());
    let chosen = Chosen {
        folder: &repository,
        confirmed: Some(&belongs.git),
    };
    let commit = project.fetch_base(chosen, &branch).unwrap();
    let extension = repository.join("extensions/run-checks");
    let toolbox = Toolbox::new(&env::var("PATH").unwrap(), &env::home_dir().unwrap());
    let mut readable = toolbox.readable;
    readable.push(extension.clone());
    let leash = GuardCommand {
        program: env!("CARGO_BIN_EXE_orchard-leash").into(),
        args: Vec::new(),
    };
    let words = env::var("ORCHARD_CHECK").unwrap_or("node scripts/check.mjs".into());
    let command: Vec<&str> = words.split(' ').collect();
    let attempt = Attempt::make(&root.join("checks")).unwrap();
    // The Host gives every check new folders. The second time here is only for comparison: how
    // long it would take with the build output of the first.
    let rounds = if env::var_os("ORCHARD_COMPARE").is_some() {
        2
    } else {
        1
    };
    for round in 0..rounds {
        remove(&attempt.copy()).unwrap();
        project.copy(&commit, &attempt.copy()).unwrap();
        let room = CheckRoom {
            copy: attempt.copy(),
            scratch: attempt.scratch(),
            output: attempt.output(),
            private: private.clone(),
            readable: readable.clone(),
            loopback: true,
            path: toolbox.path.clone(),
            env: toolbox.env.clone(),
        };
        let began = Instant::now();
        if let Some(prepared) = env::var_os("ORCHARD_PREPARED") {
            room.use_prepared(Path::new(&prepared)).unwrap();
        }
        println!("Prepared downloads copied in {:?}", began.elapsed());
        let request = room.scratch.join("request");
        let items = serde_json::json!([{ "name": "check", "input": { "command": command } }]);
        let text = serde_json::json!({ "revision": commit.as_str(), "items": items });
        fs::write(&request, text.to_string()).unwrap();
        let args = [extension.join("main.mjs").to_str().unwrap().to_owned()];
        let program = Path::new("node");
        let launch = room.leashed(&attempt, &leash, program, &args, Unsandboxed::Refuse);
        let launch = launch.unwrap();
        let began = Instant::now();
        let output = Command::new(launch.program)
            .args(launch.args)
            .env_clear()
            .envs(launch.env)
            .current_dir(launch.folder)
            .process_group(0)
            .stdin(fs::File::open(&request).unwrap())
            .output()
            .unwrap();
        let took = began.elapsed();
        println!("{}", String::from_utf8_lossy(&output.stderr));
        let lines = output.stdout.split(|b| *b == b'\n');
        let reports: Vec<serde_json::Value> = lines
            .filter_map(|line| serde_json::from_slice(line).ok())
            .collect();
        for report in &reports {
            println!("{}", report["output"].as_str().unwrap_or(""));
        }
        let passed = output.status.success() && reports.iter().any(|r| r["value"] == "pass");
        println!(
            "Round {round}: {took:?}, passed: {passed}, {}",
            output.status
        );
        assert!(passed || rounds > 1, "The check did not pass");
    }
    assert!(attempt.stop(Duration::from_secs(1)).unwrap().confirmed);
    attempt.remove().unwrap();
}
