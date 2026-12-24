//! Whose program listens on a port. An answer there says nothing: another program can have the same
//! number at another address, or take it later.

use std::{fs, io, process::Command, process::Stdio};

use crate::{
    Attempt,
    error::{Result, failed},
    group::{State, Tree, spawning},
    leash::Record,
};

/// What one look found. It is true for that moment only, so look again while anybody uses the port.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Listening {
    Nobody,
    /// Only processes of this try, and only for this computer.
    Ours,
    /// Only processes of this try, but other computers can reach one of them.
    OursForEveryone,
    /// Something else has this number too, at whatever address. A browser may reach that one.
    Stranger,
}

impl Attempt {
    /// Asks the system. An error means that nobody knows, so treat it like a stranger. A server
    /// that detached itself and whose parent ended before anyone looked counts as one too.
    ///
    /// Only for a room with [`crate::Network::Port`] on a Mac. On Linux nothing outside of a room
    /// reaches its ports.
    pub fn who_listens(&self, port: u16) -> Result<Listening> {
        if cfg!(target_os = "linux") {
            return failed("On Linux nobody outside of the room reaches its ports");
        }
        // First the port and then the processes. The other way round, a new one of ours would
        // look like a stranger.
        let listeners = listeners(port)?;
        if listeners.is_empty() {
            return Ok(Listening::Nobody);
        }
        let ours = self.processes()?;
        Ok(
            if listeners.iter().any(|one| !ours.contains(&one.process)) {
                Listening::Stranger
            } else if listeners.iter().any(|one| !one.only_here) {
                Listening::OursForEveryone
            } else {
                Listening::Ours
            },
        )
    }

    /// What runs below the leash now, and what it saw there before that moved away.
    fn processes(&self) -> Result<Vec<u32>> {
        let bytes = fs::read(self.record())?;
        let record: Record = serde_json::from_slice(&bytes).map_err(io::Error::other)?;
        // Otherwise its numbers may belong to others by now.
        if record.clean || record.leash.state()? != State::Running {
            return failed("The leash of this try does not run");
        }
        let mut tree = Tree::with(record.leash.group, &record.seen);
        Ok(tree.look()?.into_iter().map(|one| one.id).collect())
    }
}

#[derive(Debug, PartialEq, Eq)]
struct Listener {
    process: u32,
    only_here: bool,
}

/// Not `lsof`, which leaves out the programs of other users. And not `netstat`: macOS 27.2 shows
/// it nothing, without an error, below a program without a developer's signature, as Cargo makes it.
fn listeners(port: u16) -> Result<Vec<Listener>> {
    let output = spawning(
        Command::new("/usr/bin/nettop")
            // One look, addresses as numbers, and only the state beside them.
            .args(["-m", "tcp", "-L", "1", "-n", "-J", "state"])
            .env_clear()
            .env("LC_ALL", "C")
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null()),
    )?
    .wait_with_output()?;
    if !output.status.success() {
        return failed("nettop could not list the ports");
    }
    match parse(&String::from_utf8_lossy(&output.stdout), port) {
        Some(listeners) => Ok(listeners),
        None => failed("Orchard cannot read what nettop says about the ports"),
    }
}

/// Each program stands above its connections. `None` if any line is unknown, because the next ones
/// could then be taken for another program's.
fn parse(text: &str, port: u16) -> Option<Vec<Listener>> {
    let mut lines = text.lines();
    if lines.next() != Some(",state,") {
        return None;
    }
    let mut process = None;
    let mut found = Vec::new();
    for line in lines {
        let (name, state) = line.strip_suffix(',')?.rsplit_once(',')?;
        if state.is_empty() {
            // A program can call itself anything, but one that looks like a connection is unclear.
            if name.contains("<->") {
                return None;
            }
            process = Some(name.rsplit_once('.')?.1.parse().ok()?);
            continue;
        }
        let (local, _) = name.split_once("<->")?;
        let (address, number) = match local.split_once(' ')? {
            ("tcp4", local) => local.rsplit_once(':')?,
            ("tcp6", local) => local.rsplit_once('.')?,
            _ => return None,
        };
        if state == "Listen" && number.parse::<u16>().ok()? == port {
            found.push(Listener {
                process: process?,
                only_here: ["127.0.0.1", "::1"].contains(&address),
            });
        }
    }
    Some(found)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// From macOS 27.2.
    const SAID: &str = "\
,state,
T3 Code (Beta).127,,
tcp4 127.0.0.1:4000<->*:*,Listen,
tcp4 127.0.0.1:4001<->127.0.0.1:50000,Established,
a.1,b.128,,
tcp6 *.4000<->*.*,Listen,
tcp6 ::1.4001<->*.*,Listen,
";

    #[test]
    fn each_listener_is_read_whatever_its_program_is_called() {
        let one = |process, only_here| Listener { process, only_here };
        let both = vec![one(127, true), one(128, false)];
        assert_eq!(parse(SAID, 4000), Some(both));
        assert_eq!(parse(SAID, 4001), Some(vec![one(128, true)]));
        assert_eq!(parse(SAID, 4002), Some(vec![]));
    }

    /// Its real number comes last, whatever it writes before that.
    #[test]
    fn a_name_that_pretends_to_be_another_program_changes_nothing() {
        let named = SAID.replace("a.1,b.128,,", "a.1,,\nb.127,,.128,,");
        assert_eq!(parse(&named, 4001), parse(SAID, 4001));
    }

    #[test]
    fn what_cannot_be_read_is_not_nobody() {
        for (from, to) in [
            (SAID, ""),
            (",state,", ",something,"),
            ("a.1,b.128,,", "a"),
            ("a.1,b.128,,", "tcp6 *.4000<->*.128,,"),
            // The system prints a line break in a name as it is.
            ("a.1,b.128,,", "x\ny.128,,"),
            ("a.1,b.128,,", "x.1,,\ntcp4 1:2<->*:*.128,,"),
            ("tcp6 ", "tcp8 "),
            ("::1.4001<->*.*", "::1"),
        ] {
            assert_eq!(parse(&SAID.replace(from, to), 4000), None, "{to}");
        }
    }
}
