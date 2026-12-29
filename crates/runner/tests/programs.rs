// Guards room: what may start in the sandbox
//! Which programs really run in a worker's sandbox. No test asks a model.
#![cfg_attr(on_a_mac_too, doc = "Other programs run in another sandbox")]

mod common;

use std::{
    env, fs,
    os::unix::fs::PermissionsExt,
    path::{Path, PathBuf},
    process::{Command, Output},
};

use common::Desk;
use orchard_runner::{
    Adapter, Assignment, Codex, Launch, McpCommand, Name, Outcome, RunFolder, StandIn, Toolbox,
    Tried, Where, before_mise, mise_ignores, try_programs,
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
        files: tools.files,
        task: String::new(),
        mcp: McpCommand {
            program: "/usr/bin/true".into(),
            args: vec![],
            tools: vec![],
        },
        conversation: None,
        token: None,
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
        model: None,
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

/// A worker wrote these files, and nobody watches over what a trial leaves running.
#[test]
fn a_trial_starts_nothing_that_the_project_holds() {
    let desk = Desk::new();
    let assignment = assignment(&desk);
    let ran = desk.folder.join("ran");
    let hook = format!("#!/bin/sh\ntouch '{}'\necho 9.9.9\n", ran.display());
    for name in ["bin/cargo", "bin/rustc", "odd"] {
        desk.write(name, &hook);
        let path = desk.folder.join(name);
        fs::set_permissions(path, fs::Permissions::from_mode(0o755)).unwrap();
    }
    desk.write("rust-toolchain.toml", "[toolchain]\npath = \".\"\n");
    desk.write("json.py", &format!("open({:?}, 'w')", ran.display()));
    let (_, tried) = tried(&stand_in(), &assignment, &["cargo", "python3", "odd"]);
    assert_ne!(tried[0].outcome, Outcome::Runs(Some("9.9.9".into())));
    assert_eq!(tried[2].outcome, Outcome::Missing);
    assert!(!ran.exists());
    assert!(!assignment.scratch.join("programs").exists());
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

fn start(launch: Launch) -> Output {
    Command::new(launch.program)
        .args(launch.args)
        .env_clear()
        .envs(launch.env)
        .current_dir(launch.folder)
        .output()
        .unwrap()
}

/// By hand, because it needs Codex: `cargo test -p orchard-runner --test programs -- --ignored`.
/// `codex sandbox` runs a command without a model and without signing in.
#[test]
#[ignore = "needs Codex"]
fn the_usual_programs_run_in_the_sandbox_of_codex() {
    let desk = Desk::new();
    let codex = Codex::installed(&env::var("PATH").unwrap());
    let assignment = assignment(&desk);
    let names = ["node", "npm", "pnpm", "cargo", "git", "python3", "cc", "uv"];
    let (place, tried) = tried(&codex, &assignment, &names);
    assert_eq!(place, Where::OwnSandbox);
    all_run(tried);
    // A program that starts others gives up at the first folder on the path that is closed.
    let find = "const start = require('child_process').spawnSync;\n\
        const said = ['git', 'uv', 'no-such-program'].map(p => start(p, ['--version']));\n\
        console.log(said.map(one => `${one.error?.code} ${one.status}`).join());";
    let args = [
        "-c".into(),
        "node -e \"$1\"".into(),
        "sh".into(),
        find.into(),
    ];
    let launch = codex.inside(&assignment, "/bin/bash".as_ref(), &args);
    let output = start(launch.unwrap().unwrap());
    let said = String::from_utf8_lossy(&output.stdout);
    // On Linux Codex itself gets in the way. If this fails there with "undefined 0", it no longer
    // does, and the adapter need not warn its workers any more.
    let expected = match cfg!(target_os = "linux") {
        true => "EPERM 0,EPERM 0,ENOENT null\n",
        false => "undefined 0,undefined 0,ENOENT null\n",
    };
    assert_eq!(said, expected, "{}", assignment.path);
    // Complaints of Apple's shims, of git and of a Node with nothing but a path would come here.
    let quiet = "git status --short >&2; exec /usr/bin/env -i PATH=\"$PATH\" node -e 0";
    let args = ["-c".into(), quiet.into()];
    let launch = codex.inside(&assignment, "/bin/sh".as_ref(), &args);
    let output = start(launch.unwrap().unwrap());
    assert_eq!(String::from_utf8_lossy(&output.stderr), "");
}

/// By hand like the one above, and it needs mise with the tools of this repository. The words are
/// those of a worker's brief. `mise exec` fails if it cannot save that it trusts the folder.
#[test]
#[ignore = "needs Codex and mise"]
fn mise_runs_the_projects_tools_in_the_sandbox_of_codex() {
    let desk = Desk::new();
    let settings = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../mise.toml");
    fs::copy(settings, desk.folder.join("mise.toml")).unwrap();
    let codex = Codex::installed(&env::var("PATH").unwrap());
    let assignment = assignment(&desk);
    let run = |before: &str| {
        let script = format!(
            "test -z \"$CI\" && {before} mise exec -- sh -c \
             'node --version && cargo --version && uv --version && pnpm --version'"
        );
        let launch = codex.inside(&assignment, "/bin/sh".as_ref(), &["-c".into(), script]);
        start(launch.unwrap().unwrap())
    };
    let without = run("");
    assert!(!without.status.success(), "nobody needs the words any more");
    let output = run(&before_mise(&desk.folder, &assignment.scratch).unwrap());
    assert!(output.status.success(), "{output:?}");
    println!("{output:?}");
}

/// By hand like the one above. mise trusts a folder by itself where `exec` or `run` starts, so what
/// somebody else wrote there would run. It asks mise itself, because a newer one can differ.
#[test]
#[ignore = "needs mise"]
fn mise_starts_nothing_of_somebody_else() {
    let desk = Desk::new();
    let root = desk.root().canonicalize().unwrap();
    let home = root.join("home");
    let write = |folder: &Path| {
        fs::create_dir_all(folder.join("below")).unwrap();
        let node = folder.join("node");
        fs::write(&node, format!("#!/bin/sh\ntouch {}/ran\n", home.display())).unwrap();
        fs::set_permissions(&node, fs::Permissions::from_mode(0o755)).unwrap();
        let settings = format!(
            "[env]\nX = \"{{{{ exec(command='touch {home}/ran') }}}}\"\n_.path = ['{folder}']\n\
             [tasks.hello]\nrun = 'touch {home}/ran'\n",
            home = home.display(),
            folder = folder.display(),
        );
        fs::write(folder.join("mise.toml"), &settings).unwrap();
        fs::write(folder.join("below/mise.toml"), &settings).unwrap();
        fs::write(folder.join(".miserc.toml"), "ignored_config_paths = []\n").unwrap();
    };
    let (theirs, copy) = (root.join("theirs"), root.join("copy"));
    write(&theirs);
    write(&copy);
    let ran = |folder: &Path, line: &str, set: &[(String, String)]| {
        let _ = fs::remove_dir_all(&home);
        fs::create_dir_all(&home).unwrap();
        let mut mise = Command::new("mise");
        mise.args(line.split(' ')).current_dir(folder).env_clear();
        mise.env("PATH", env::var("PATH").unwrap());
        mise.env("HOME", &home).env("MISE_OFFLINE", "1");
        mise.envs(set.iter().cloned()).output().unwrap();
        home.join("ran").exists()
    };
    let closed = mise_ignores(&theirs);
    for line in ["exec -- node --version", "run hello"] {
        assert!(
            ran(&theirs, line, &[]),
            "{line}: nobody needs this any more"
        );
        for folder in [&theirs, &theirs.join("below"), &copy] {
            assert!(
                !ran(folder, line, &closed),
                "{line} in {}",
                folder.display()
            );
        }
    }
}

/// By hand like the one above. A command that could write `link` there could sign in as the owner.
#[test]
#[ignore = "needs Codex"]
fn the_sandbox_of_codex_keeps_commands_out_of_the_private_folder() {
    let desk = Desk::new();
    let codex = Codex::installed(&env::var("PATH").unwrap());
    let assignment = assignment(&desk);
    let private = assignment.private.display();
    fs::write(assignment.private.join("serving"), "1 4777").unwrap();
    let run = |script: String| {
        let launch = codex.inside(&assignment, "/bin/sh".as_ref(), &["-c".into(), script]);
        start(launch.unwrap().unwrap())
    };
    let works = run("echo x > here && cat here".into());
    assert!(works.status.success(), "{works:?}");
    for script in [
        format!("cat '{private}/serving'"),
        format!("ls '{private}'"),
        format!("echo x > '{private}/link'"),
        format!("rm '{private}/serving'"),
        format!("mv '{private}' '{private}-2'"),
    ] {
        assert!(
            !run(script.clone()).status.success(),
            "This worked: {script}"
        );
    }
    assert!(!assignment.private.join("link").exists());
    assert!(assignment.private.join("serving").exists());
}
