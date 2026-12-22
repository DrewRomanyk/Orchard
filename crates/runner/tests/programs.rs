//! Which programs really run in a worker's sandbox, on macOS. No test asks a model.
#![cfg(target_os = "macos")]

mod common;

use std::{env, fs, os::unix::fs::PermissionsExt, path::PathBuf};

use common::Desk;
use orchard_runner::{
    Adapter, Assignment, Codex, McpCommand, Name, Outcome, RunFolder, StandIn, Toolbox, Tried,
    Where, try_programs,
};

fn assignment(desk: &Desk) -> Assignment {
    let make = |name: &str| {
        let path = desk.root().join(name);
        fs::create_dir_all(&path).unwrap();
        path
    };
    let folder = desk.folder.clone();
    let home = env::home_dir().unwrap();
    let tools = Toolbox::new(&env::var("PATH").unwrap(), &home).for_project(&folder, &home);
    let private = make("private");
    Assignment {
        scratch: make("scratch"),
        run: RunFolder::open(&private, &Name::new("run-1").unwrap()).unwrap(),
        private,
        folder,
        generation: 1,
        readable: tools.readable,
        task: String::new(),
        mcp: McpCommand {
            program: "/usr/bin/true".into(),
            args: vec![],
            tools: vec![],
        },
        model: None,
        effort: None,
        path: tools.path,
        env: tools.env,
    }
}

fn tried(adapter: &dyn Adapter, assignment: &Assignment, names: &[&str]) -> (Where, Vec<Tried>) {
    let names: Vec<String> = names.iter().map(|name| (*name).into()).collect();
    let tried = try_programs(adapter, assignment, &names).unwrap().unwrap();
    println!("{tried:?}");
    tried
}

fn stand_in() -> StandIn {
    StandIn {
        program: PathBuf::from("/usr/bin/true"),
        args: vec![],
        script: "/script".into(),
    }
}

#[test]
fn a_program_that_starts_is_told_from_one_that_does_not() {
    let desk = Desk::new();
    let mut assignment = assignment(&desk);
    let bin = desk.root().join("bin");
    fs::create_dir(&bin).unwrap();
    let write = |name: &str, script: &str| {
        fs::write(bin.join(name), format!("#!/bin/sh\n{script}\n")).unwrap();
        fs::set_permissions(bin.join(name), fs::Permissions::from_mode(0o755)).unwrap();
    };
    write("odd", "exit 3");
    write("npm", "echo 'no settings' >&2; exit 1");
    write(
        "outside",
        &format!("echo 7 > '{}/planted'", desk.root().display()),
    );
    write("cargo", "printf 'cargo 1.2.3 (abc)\\n'");
    assignment.readable.push(bin.clone());
    assignment.path = format!("{}:/usr/bin:/bin", bin.display());
    let names = ["cargo", "npm", "odd", "none", "sh; true"];
    let (place, tried) = tried(&stand_in(), &assignment, &names);
    assert_eq!(place, Where::CheckSandbox);
    let outcomes: Vec<_> = tried.into_iter().map(|one| one.outcome).collect();
    let expected = [
        Outcome::Runs(Some("1.2.3".into())),
        Outcome::Fails("no settings".into()),
        Outcome::Runs(None),
        Outcome::Missing,
        Outcome::Missing,
    ];
    assert_eq!(outcomes, expected);
    let outside = ["outside".to_owned()];
    try_programs(&stand_in(), &assignment, &outside).unwrap();
    assert!(!desk.root().join("planted").exists(), "it is in a sandbox");
}

fn all_run(tried: Vec<Tried>) {
    for one in tried {
        assert!(matches!(one.outcome, Outcome::Runs(Some(_))), "{one:?}");
    }
}

#[test]
fn git_and_node_run_in_the_sandbox_for_checks() {
    let desk = Desk::new();
    all_run(tried(&stand_in(), &assignment(&desk), &["git", "node"]).1);
}

/// By hand, because it needs Codex: `cargo test -p orchard-runner --test programs -- --ignored`.
/// `codex sandbox` runs a command without a model and without signing in.
#[test]
#[ignore = "needs Codex"]
fn the_usual_programs_run_in_the_sandbox_of_codex() {
    let desk = Desk::new();
    let codex = Codex::installed(&env::var("PATH").unwrap());
    let assignment = assignment(&desk);
    let names = ["node", "npm", "cargo", "git", "python3", "cc"];
    let (place, tried) = tried(&codex, &assignment, &names);
    assert_eq!(place, Where::OwnSandbox);
    all_run(tried);
    // Complaints of Apple's shims and of git would come here.
    let args = ["-c".into(), "git status --short >&2".into()];
    let launch = codex.inside(&assignment, "/bin/sh".as_ref(), &args);
    let launch = launch.unwrap().unwrap();
    let output = std::process::Command::new(launch.program)
        .args(launch.args)
        .env_clear()
        .envs(launch.env)
        .current_dir(launch.folder)
        .output()
        .unwrap();
    assert_eq!(String::from_utf8_lossy(&output.stderr), "");
}
