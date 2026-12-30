//! An answer on a port says nothing: another program can have the same number at another address,
//! or take it later.

use std::{
    fs, io,
    ops::RangeInclusive,
    process::Output,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use crate::{
    Attempt,
    error::{Result, failed},
    group::{State, Tree, listed},
    leash::Record,
    text::plain,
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
    /// reaches its ports, and `WayIn` is the way to one.
    pub fn who_listens(&self, port: u16) -> Result<Listening> {
        if cfg!(target_os = "linux") {
            return failed("On Linux nobody outside of the room reaches its ports");
        }
        // First the port and then the processes. The other way round, a new one of ours would
        // look like a stranger.
        let mut listeners = listeners()?;
        listeners.retain(|one| one.port == port);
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
        let mut tree = Tree::with(&record.leash, &record.seen);
        Ok(tree.look()?.into_iter().map(|one| one.id).collect())
    }
}

/// One of these on which nobody listens now. `None` if all are taken. Not always the first one, so
/// that a browser seldom finds anything there that it knows from before.
pub fn free_port(among: RangeInclusive<u16>) -> Result<Option<u16>> {
    let taken: Vec<u16> = listeners()?.into_iter().map(|one| one.port).collect();
    let mut free: Vec<u16> = among.filter(|port| !taken.contains(port)).collect();
    if free.is_empty() {
        return Ok(None);
    }
    let now = SystemTime::now().duration_since(UNIX_EPOCH);
    let any = now.unwrap_or_default().subsec_micros() as usize % free.len();
    Ok(Some(free.swap_remove(any)))
}

#[derive(Debug, PartialEq, Eq)]
struct Listener {
    process: u32,
    port: u16,
    only_here: bool,
}

/// Not `lsof`, which leaves out the programs of other users. And not `netstat`: macOS 27.2 shows
/// it nothing, without an error, below a program without a developer's signature, as Cargo makes it.
fn listeners() -> Result<Vec<Listener>> {
    let output = listed(
        crate::guard::own::command("/usr/bin/nettop")
            // One look, addresses as numbers, and only the state beside them.
            .args(["-m", "tcp", "-L", "1", "-n", "-J", "state"])
            .env_clear()
            .env("LC_ALL", "C"),
        Duration::from_secs(5),
    )?;
    told(&output)
}

/// Only an answer that can be read as a whole says that nobody listens.
fn told(output: &Output) -> Result<Vec<Listener>> {
    if !output.status.success() {
        return failed("nettop could not list the ports");
    }
    parse(&String::from_utf8_lossy(&output.stdout)).or_else(|line| {
        let line = plain(line.as_bytes(), 100);
        failed(format!(
            "Orchard cannot read what nettop says about the ports: \"{line}\""
        ))
    })
}

/// Each program stands above its connections. The error is the first unknown line, because the next
/// ones could then be taken for another program's. A line break in a program's name makes one.
fn parse(text: &str) -> std::result::Result<Vec<Listener>, &str> {
    let mut lines = text.lines();
    let title = lines.next().unwrap_or_default();
    if title != ",state," {
        return Err(title);
    }
    let mut process = None;
    let mut found = Vec::new();
    for line in lines {
        match read(line).ok_or(line)? {
            Line::Process(id) => process = Some(id),
            Line::Listens(address, port) => found.push(Listener {
                process: process.ok_or(line)?,
                port,
                only_here: ["127.0.0.1", "::1"].contains(&address),
            }),
            Line::Connected => {}
        }
    }
    Ok(found)
}

enum Line<'a> {
    Process(u32),
    Listens(&'a str, u16),
    Connected,
}

fn read(line: &str) -> Option<Line<'_>> {
    let (name, state) = line.strip_suffix(',')?.rsplit_once(',')?;
    if state.is_empty() {
        // A program can call itself anything, but one that looks like a connection is unclear.
        let id = name.rsplit_once('.')?.1.parse().ok()?;
        return (!name.contains("<->")).then_some(Line::Process(id));
    }
    let (address, number) = match name.split_once("<->")?.0.split_once(' ')? {
        ("tcp4", local) => local.rsplit_once(':')?,
        ("tcp6", local) => local.rsplit_once('.')?,
        _ => return None,
    };
    Some(match state {
        "Listen" => Line::Listens(address, number.parse().ok()?),
        _ => Line::Connected,
    })
}

#[cfg(test)]
mod tests {
    use std::{os::unix::process::ExitStatusExt, process::ExitStatus, time::Instant};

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

    #[cfg_attr(on_a_mac_too, doc = "Who has a port is asked of nettop")]
    #[test]
    fn each_listener_is_read_whatever_its_program_is_called() {
        let one = |process, port, only_here| Listener {
            process,
            port,
            only_here,
        };
        let all = vec![
            one(127, 4000, true),
            one(128, 4000, false),
            one(128, 4001, true),
        ];
        assert_eq!(parse(SAID), Ok(all));
    }

    /// Its real number comes last, whatever it writes before that.
    #[cfg_attr(on_a_mac_too, doc = "Who has a port is asked of nettop")]
    #[test]
    fn a_name_that_pretends_to_be_another_program_changes_nothing() {
        let named = SAID.replace("a.1,b.128,,", "a.1,,\nb.127,,.128,,");
        assert_eq!(parse(&named), parse(SAID));
    }

    #[cfg_attr(on_a_mac_too, doc = "Who has a port is asked of nettop")]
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
            let said = output(0, &SAID.replace(from, to));
            assert!(told(&said).is_err(), "{to}");
        }
        let why = told(&output(0, &SAID.replace("a.1,b.128,,", "x\ny.128,,")));
        assert!(why.unwrap_err().to_string().ends_with("ports: \"x\""));
        assert!(told(&output(0, SAID)).unwrap().len() == 3);
        assert!(told(&output(1, SAID)).is_err(), "it failed");
    }

    fn output(code: i32, said: &str) -> Output {
        Output {
            status: ExitStatus::from_raw(code << 8),
            stdout: said.into(),
            stderr: vec![],
        }
    }

    #[cfg_attr(on_a_mac_too, doc = "Who has a port is asked of nettop")]
    #[test]
    fn a_program_that_hangs_is_an_error() {
        let began = Instant::now();
        let limit = Duration::from_millis(100);
        let hangs = listed(std::process::Command::new("/bin/sleep").arg("60"), limit);
        assert_eq!(hangs.unwrap_err().kind(), io::ErrorKind::TimedOut);
        assert!(began.elapsed() < Duration::from_secs(30));
    }
}
