// Guards room: a stranger with the same port gets nothing
// Runs with: room
// In Orchard: no, To start a sandbox, and `nettop`. On Linux it is empty.
//! A server with a port of its own, on a leash in the sandbox, and who else has that number. Each
//! row about ports in decision 015 is a test here.
#![cfg(target_os = "macos")]
#![cfg_attr(on_a_mac_too, doc = "Only a Mac shares its ports with the sandbox")]

mod common;

use std::{
    fs,
    io::{BufRead, BufReader, ErrorKind},
    net::{TcpListener, TcpStream},
    os::unix::process::CommandExt,
    path::Path,
    process::{Child, Command, Stdio},
    thread::sleep,
    time::Duration,
};

use common::{own_program::own, room::Room};
use orchard_runner::{Attempt, GuardCommand, Listening, Network};

/// Says how listening went, and stays.
const LISTEN: &str = "require('node:net').createServer().on('error',e=>console.log(e.code))\
    .listen(+process.argv[1],process.argv[2],()=>console.log('listens'));\
    setInterval(()=>{},1000)";

/// A server on a leash. It ends with this value.
struct Server {
    attempt: Attempt,
    leash: Child,
    /// The first line it wrote.
    said: String,
    _room: Room,
}

impl Server {
    /// With a port that nobody uses. Between finding one and listening, any program of this computer can take it, and
    /// then that says nothing about ours.
    fn on_free(script: &str, address: &str) -> (u16, Self) {
        for _ in 0..5 {
            let port = free();
            let server = Self::start(script, port, address);
            if server.said != "EADDRINUSE" {
                return (port, server);
            }
        }
        panic!("each of five free ports was taken")
    }

    /// `script` gets the port and the address.
    fn start(script: &str, port: u16, address: &str) -> Self {
        let mut room = Room::new();
        let attempt = Attempt::make(&room.desk.root().join("tries")).unwrap();
        let (project, base) = (&room.desk.project, &room.desk.base);
        project.copy(base, &attempt.copy()).unwrap();
        room.room.copy = attempt.copy();
        room.room.scratch = attempt.scratch();
        room.room.output = attempt.output();
        room.room.network = Network::Port(port);
        let leash = GuardCommand {
            program: own(env!("CARGO_BIN_EXE_orchard-leash")),
            args: Vec::new(),
        };
        let args = ["-e", script, &port.to_string(), address].map(String::from);
        let launch = room
            .room
            .leashed(&attempt, &leash, Path::new("node"), &args);
        let launch = launch.unwrap();
        let mut leash = Command::new(launch.program)
            .args(launch.args)
            .env_clear()
            .envs(launch.env)
            .current_dir(launch.folder)
            .process_group(0)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            // Node ends at once if this is a file that the sandbox closes, as in a log of this test.
            .stderr(Stdio::null())
            .spawn()
            .unwrap();
        let mut said = String::new();
        let mut out = BufReader::new(leash.stdout.take().unwrap());
        out.read_line(&mut said).unwrap();
        Self {
            attempt,
            leash,
            said: said.trim().into(),
            _room: room,
        }
    }

    fn who(&self, port: u16) -> Listening {
        self.attempt.who_listens(port).unwrap()
    }
}

impl Drop for Server {
    fn drop(&mut self) {
        let _ = self.attempt.stop(Duration::from_secs(5));
        let _ = self.leash.wait();
    }
}

/// A port that nobody uses now.
fn free() -> u16 {
    let any = TcpListener::bind("127.0.0.1:0").unwrap();
    any.local_addr().unwrap().port()
}

/// Whether a connection to `address` ends up at `listener`.
fn reaches(address: &str, port: u16, listener: &TcpListener) -> bool {
    let _connection = TcpStream::connect((address, port)).unwrap();
    listener.set_nonblocking(true).unwrap();
    sleep(Duration::from_millis(100));
    match listener.accept() {
        Ok(_) => true,
        Err(error) if error.kind() == ErrorKind::WouldBlock => false,
        Err(error) => panic!("{error}"),
    }
}

#[test]
fn its_own_server_is_known() {
    for address in ["127.0.0.1", "::1"] {
        let (port, server) = Server::on_free(LISTEN, address);
        assert_eq!(server.said, "listens");
        assert_eq!(server.who(port), Listening::Ours, "{address}");
        assert_eq!(server.who(free()), Listening::Nobody);
    }
}

#[test]
fn another_program_that_had_the_port_first_is_a_stranger() {
    let stranger = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = stranger.local_addr().unwrap().port();
    let server = Server::start(LISTEN, port, "127.0.0.1");
    assert_eq!(server.said, "EADDRINUSE");
    assert!(reaches("127.0.0.1", port, &stranger));
    assert_eq!(server.who(port), Listening::Stranger);
}

#[test]
fn another_program_with_the_same_number_at_the_other_address_is_a_stranger() {
    let (port, server) = Server::on_free(LISTEN, "127.0.0.1");
    assert_eq!(server.who(port), Listening::Ours);
    let stranger = TcpListener::bind(("::1", port)).unwrap();
    assert!(reaches("::1", port, &stranger));
    assert_eq!(server.who(port), Listening::Stranger);
    drop(stranger);
    assert_eq!(server.who(port), Listening::Ours);
}

#[test]
fn a_server_on_all_addresses_is_told_apart_and_can_be_covered_by_a_stranger() {
    for address in ["0.0.0.0", "::"] {
        let (port, server) = Server::on_free(LISTEN, address);
        assert_eq!(server.said, "listens");
        assert_eq!(server.who(port), Listening::OursForEveryone, "{address}");
        let stranger = TcpListener::bind(("127.0.0.1", port)).unwrap();
        assert!(reaches("127.0.0.1", port, &stranger), "{address}");
        assert_eq!(server.who(port), Listening::Stranger, "{address}");
    }
}

#[test]
fn without_a_running_leash_nobody_knows_whose_it_is() {
    let (port, mut server) = Server::on_free(LISTEN, "127.0.0.1");
    let stranger = TcpListener::bind(("::1", port)).unwrap();
    server.attempt.stop(Duration::from_secs(5)).unwrap();
    server.leash.wait().unwrap();
    // It wrote down that it finished.
    assert!(server.attempt.who_listens(port).is_err());
    fs::remove_file(server.attempt.copy().with_file_name("processes")).unwrap();
    assert!(server.attempt.who_listens(port).is_err());
    drop(stranger);
}

/// Its record stays as it was, and the numbers in it can belong to others by now.
#[test]
fn a_leash_that_was_ended_by_force_vouches_for_nobody() {
    let (port, mut server) = Server::on_free(LISTEN, "127.0.0.1");
    let stranger = TcpListener::bind(("::1", port)).unwrap();
    server.leash.kill().unwrap();
    server.leash.wait().unwrap();
    let why = server.attempt.who_listens(port).unwrap_err().to_string();
    assert!(why.contains("does not run"), "{why}");
    drop(stranger);
}

/// Starts the server in a group of its own, and goes on with `then`.
fn detached(then: &str) -> String {
    format!(
        "require('node:child_process').spawn(process.execPath,['-e',`{LISTEN}`,\
         ...process.argv.slice(1)],{{detached:true,stdio:'inherit'}}).unref();{then}"
    )
}

/// Asked right away, before the leash looked again.
#[test]
fn a_server_in_a_group_of_its_own_is_known_at_once() {
    let (port, server) = Server::on_free(&detached("setInterval(()=>{},1000)"), "127.0.0.1");
    assert_eq!(server.said, "listens");
    assert_eq!(server.who(port), Listening::Ours);
}

#[test]
fn a_room_with_one_port_reaches_no_other() {
    let mut room = Room::new();
    let other = TcpListener::bind("127.0.0.1:0").unwrap();
    let other = other.local_addr().unwrap().port();
    let own = free();
    room.room.network = Network::Port(own);
    let listen = |port: u16| {
        format!(
            "node -e \"require('node:net').createServer().on('error',()=>process.exit(1))\
             .listen({port},'127.0.0.1',()=>process.exit(0))\""
        )
    };
    let connect = |port: u16| format!("/usr/bin/nc -w 3 -z 127.0.0.1 {port}");
    assert!(room.sh(&listen(own)));
    // Nobody looks at those.
    let udp = format!(
        "node -e \"require('node:dgram').createSocket('udp4').on('error',()=>process.exit(1))\
         .bind({own},'127.0.0.1',()=>process.exit(0))\""
    );
    assert!(!room.sh(&udp));
    assert!(!room.sh(&listen(free())));
    assert!(!room.sh(&connect(other)));
    assert!(!room.sh("/usr/bin/nc -w 3 -z 1.1.1.1 443"));
    let taken = TcpListener::bind(("127.0.0.1", own)).unwrap();
    assert!(room.sh(&connect(own)));
    drop(taken);
}
