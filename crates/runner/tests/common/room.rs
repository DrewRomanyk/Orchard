//! A room for a check, as the Host makes it.
#![allow(dead_code)]

use std::{
    env, fs,
    path::{Path, PathBuf},
    process::{Command, Output, Stdio},
};

use orchard_runner::{CheckRoom, Launch, Network, Result, Sandbox, Toolbox};

use super::Desk;

pub struct Room {
    pub desk: Desk,
    pub room: CheckRoom,
}

impl Room {
    pub fn new() -> Self {
        let desk = Desk::new();
        let make = |name: &str| {
            let path = desk.root().join(name);
            fs::create_dir_all(&path).unwrap();
            path
        };
        let toolbox = Toolbox::new(&env::var("PATH").unwrap(), &env::home_dir().unwrap());
        let room = CheckRoom {
            copy: desk.root().join("check/copy"),
            scratch: make("check/scratch"),
            output: make("check/output"),
            sandbox: Sandbox::try_out(&make("private")).unwrap(),
            readable: toolbox.readable,
            files: toolbox.files,
            network: Network::Closed,
            path: toolbox.path,
            env: toolbox.env,
        };
        desk.project.copy(&desk.base, &room.copy).unwrap();
        fs::write(desk.root().join("private/orchard.db"), "private").unwrap();
        fs::write(desk.root().join("outside.txt"), "outside").unwrap();
        Self { desk, room }
    }

    pub fn run(&self, program: &str, args: &[&str]) -> Output {
        let launch = wrapped(&self.room, program, args).unwrap();
        Command::new(launch.program)
            .args(launch.args)
            .env_clear()
            .envs(launch.env)
            .current_dir(launch.folder)
            .stdin(Stdio::null())
            .output()
            .unwrap()
    }

    pub fn sh(&self, script: &str) -> bool {
        let output = self.run("/bin/sh", &["-c", script]);
        // Shown only when a test fails.
        println!("{script}\n{}", String::from_utf8_lossy(&output.stderr));
        output.status.success()
    }

    pub fn private(&self) -> PathBuf {
        self.desk.root().join("private")
    }

    pub fn outside(&self) -> PathBuf {
        self.desk.root().join("outside.txt")
    }
}

pub fn wrapped(room: &CheckRoom, program: &str, args: &[&str]) -> Result<Launch> {
    let args: Vec<String> = args.iter().map(|arg| (*arg).into()).collect();
    room.wrap(Path::new(program), &args)
}
