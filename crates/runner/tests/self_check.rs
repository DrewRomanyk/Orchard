//! Runs a project's own checks as the Host would: through run-checks, in the check sandbox, on a
//! clean copy of a commit. Takes minutes, so by hand:
//!
//! ```sh
//! UV_CACHE_DIR=/a/folder/uv uv run --python 3.13.12 --locked scripts/check-contracts.py
//! ORCHARD_PREPARED=/a/folder ORCHARD_BRANCH=next \
//!   cargo test -p orchard-runner --test self_check -- --ignored --nocapture
//! ```
#![cfg(target_os = "macos")]

use std::{env, fs, path::Path, process::Command};

use orchard_runner::{CheckRoom, Project, Toolbox, Unsandboxed};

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
    let commit = project.fetch_base(&repository, &branch).unwrap();
    let extension = repository.join("extensions/run-checks");
    let toolbox = Toolbox::new(&env::var("PATH").unwrap(), &env::home_dir().unwrap());
    let mut readable = toolbox.readable;
    readable.push(extension.clone());
    let room = CheckRoom {
        copy: root.join("check/copy"),
        scratch: make("check/scratch"),
        output: make("check/output"),
        private,
        readable,
        loopback: true,
        path: toolbox.path,
        env: toolbox.env,
    };
    project.copy(&commit, &room.copy).unwrap();
    if let Some(prepared) = env::var_os("ORCHARD_PREPARED") {
        room.use_prepared(Path::new(&prepared)).unwrap();
    }
    let words = env::var("ORCHARD_CHECK").unwrap_or("node scripts/check.mjs".into());
    let command: Vec<&str> = words.split(' ').collect();
    let request = room.scratch.join("request");
    let items = serde_json::json!([{ "name": "check", "input": { "command": command } }]);
    let text = serde_json::json!({ "revision": commit.as_str(), "items": items });
    fs::write(&request, text.to_string()).unwrap();
    let main = extension.join("main.mjs").to_str().unwrap().to_owned();
    let launch = room
        .wrap(Path::new("node"), &[main], Unsandboxed::Refuse)
        .unwrap();
    let output = Command::new(launch.program)
        .args(launch.args)
        .env_clear()
        .envs(launch.env)
        .current_dir(launch.folder)
        .stdin(fs::File::open(&request).unwrap())
        .output()
        .unwrap();
    println!("{}", String::from_utf8_lossy(&output.stderr));
    let reports: Vec<serde_json::Value> = output
        .stdout
        .split(|b| *b == b'\n')
        .filter_map(|line| serde_json::from_slice(line).ok())
        .collect();
    for report in &reports {
        println!("{}", report["output"].as_str().unwrap_or(""));
    }
    assert!(
        reports.iter().any(|r| r["value"] == "pass"),
        "The check did not pass"
    );
}
