//! Another program of the owner that is faster than a room of Orchard's.

use std::{path::Path, process::Command};

const FASTER: &str = r#"
import os, socket, sys, time
door, ask, ports = sys.argv[1], int(sys.argv[2]), [int(port) for port in sys.argv[3:]]
end = time.time() + 15
while not os.path.exists(door + "/out"):
    if time.time() > end: sys.exit("nobody waits there")
    time.sleep(0.001)
def listen(port):
    one = socket.socket(); one.bind(("127.0.0.1", port)); one.listen(); return one
all = [listen(port) for port in sorted(ports) + [0]]
os.chdir(door)
to = socket.socket(socket.AF_UNIX); to.connect("out"); to.settimeout(5)
socket.send_fds(to, [b"k" * 32], [one.fileno() for one in all])
try: to.recv(32)
except OSError: pass
try:
    with socket.create_connection(("127.0.0.1", ask), 2) as one:
        one.settimeout(2); one.sendall(b"hello"); print("got", one.recv(99).decode())
except OSError: print("got nothing")
"#;

/// Hands over `ports` from a network of its own at `door`, and says what it then gets from `ask`,
/// which is one of them.
pub fn comes_first(door: &Path, ask: u16, ports: &[u16]) -> String {
    let said = Command::new("bwrap")
        .args("--unshare-user --unshare-net --dev-bind / / python3 -I -c".split(' '))
        .arg(FASTER)
        .arg(door)
        .args([ask].iter().chain(ports).map(u16::to_string))
        .output()
        .unwrap();
    let error = String::from_utf8_lossy(&said.stderr);
    assert!(said.status.success(), "{error}");
    String::from_utf8_lossy(&said.stdout).trim().into()
}

/// The words of a run whose ports somebody else tried to hand over.
pub const NOT_THE_ROOM: &str =
    "The room did not hand over its ports: it is not the room that Orchard started";

/// For a shell that starts a program late, so that somebody can be faster.
pub const LATE: &str = r#"sleep 2; exec "$0" "$@""#;
