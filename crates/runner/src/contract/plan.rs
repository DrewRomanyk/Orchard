use std::{fs, os::unix::fs::MetadataExt, path::Path};

use serde::{Deserialize, Serialize};

use super::words::{Argument, Few, FullPath, Server, Set};

/// Besides the system's programs, the run's own folders and Orchard's tools. The owner confirms
/// exactly this. See [`RoomPlan::check`] for what is refused.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RoomPlan {
    /// All of the room ends with it.
    pub program: FullPath,
    pub args: Few<Argument, 0, 20>,
    pub readable: Set<FullPath, 0, 20>,
    /// Nothing else can be reached.
    pub servers: Set<Server, 0, 20>,
}

/// The system as it runs. A service behind a socket there would work for the agent outside its
/// room, and nobody could promise that nothing is left.
const RUNNING: [&str; 5] = ["/proc", "/sys", "/dev", "/run", "/var/run"];

/// What every room has of its own, or from the system. Something else there would cover it.
const OWN: [&str; 4] = ["/tmp", "/etc", "/etc/hosts", "/usr"];

/// What is wrong with it.
type Fits = Result<(), &'static str>;

fn ensure(fits: bool, why: &'static str) -> Fits {
    if fits { Ok(()) } else { Err(why) }
}

fn touches(one: &Path, other: &Path) -> bool {
    one.starts_with(other) || other.starts_with(one)
}

fn sorted<T: Ord>(all: &[T]) -> Vec<&T> {
    let mut all: Vec<_> = all.iter().collect();
    all.sort();
    all
}

const HOME: &str = "It is the home folder, or that is in it";
const CLOSED: &str = "It reaches into a folder of Orchard";

/// What nothing in a room may be, by its name, also not what Orchard itself puts there.
pub(crate) fn stays_out(path: &Path, home: &Path) -> Fits {
    ensure(!home.starts_with(path), HOME)?;
    ensure(
        !RUNNING.iter().any(|one| touches(path, Path::new(one))),
        "It reaches into the running system",
    )?;
    ensure(
        !OWN.iter().any(|one| Path::new(one).starts_with(path)),
        "Every room has its own there",
    )
}

/// The same folder can be mounted with another name, so this asks for the disk and the number on it.
pub(crate) fn is_not_home(path: &Path, home: &Path) -> Fits {
    ensure(!is_or_holds(path, home), HOME)
}

fn is_or_holds(path: &Path, other: &Path) -> bool {
    let id = |path: &Path| {
        fs::metadata(path)
            .ok()
            .map(|facts| (facts.dev(), facts.ino()))
    };
    let own = id(path);
    own.is_some() && other.ancestors().any(|above| id(above) == own)
}

impl RoomPlan {
    fn paths(&self) -> impl Iterator<Item = &FullPath> {
        std::iter::once(&self.program).chain(self.readable.iter())
    }

    /// By names alone, so [`RoomPlan::check_disk`] belongs to it. All of these are real paths.
    /// `closed` are Orchard's own folders. `confirmed` is what the owner agreed to, once they did.
    pub fn check(&self, home: &Path, closed: &[&Path], confirmed: Option<&Self>) -> Fits {
        for path in self.paths() {
            let path = Path::new(&**path);
            stays_out(path, home)?;
            ensure(!closed.iter().any(|one| touches(path, one)), CLOSED)?;
        }
        ensure(
            confirmed.is_none_or(|before| self.is_same(before)),
            "The owner confirmed another room",
        )
    }

    /// The arguments keep their order, because that has a meaning.
    fn is_same(&self, other: &Self) -> bool {
        self.program == other.program
            && self.args == other.args
            && sorted(&self.readable) == sorted(&other.readable)
            && sorted(&self.servers) == sorted(&other.servers)
    }

    /// Whether the same names lead there, to something that a room can hold, and not to a closed
    /// folder with another name. Look again before each start.
    pub fn check_disk(&self, home: &Path, closed: &[&Path]) -> Fits {
        for path in self.paths() {
            let place = Path::new(&**path);
            let real = fs::canonicalize(place);
            ensure(real.is_ok(), "Something of it is not there")?;
            ensure(
                real.is_ok_and(|real| real == place),
                "It goes through a link",
            )?;
            let holds = fs::metadata(place)
                .is_ok_and(|kind| kind.is_file() || kind.is_dir() && *path != self.program);
            ensure(holds, "It is another kind of file")?;
            is_not_home(place, home)?;
            let reaches = |one: &&Path| is_or_holds(place, one) || is_or_holds(one, place);
            ensure(!closed.iter().any(reaches), CLOSED)?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use std::os::unix::{fs::symlink, net::UnixListener};

    use serde_json::{Value, json};

    use super::{CLOSED, HOME, Path, RoomPlan, fs};

    fn plan(line: Value) -> RoomPlan {
        serde_json::from_value(line).unwrap()
    }

    #[test]
    fn a_room_that_holds_too_much_is_refused() {
        let home = Path::new("/people/owner");
        let closed = [Path::new("/data/private"), Path::new("/data/work")];
        let line = json!({
            "program": "/opt/tool/run", "args": ["--in", "--quiet"],
            "readable": ["/opt/tool", "/data/private-key"],
            "servers": ["one.example.com:443", "two.example.com:443"],
        });
        let fits = plan(line.clone());
        let mut same = line.clone();
        for key in ["readable", "servers"] {
            same[key].as_array_mut().unwrap().reverse();
        }
        assert_eq!(plan(same).check(home, &closed, Some(&fits)), Ok(()));
        for (why, paths) in [
            (HOME, &["/people", "/people/owner"][..]),
            (CLOSED, &["/data", "/data/private", "/data/work/p1-1"]),
            (
                "It reaches into the running system",
                &["/run", "/run/service", "/dev/fuse", "/proc"],
            ),
            (
                "Every room has its own there",
                &["/tmp", "/etc", "/etc/hosts", "/usr"],
            ),
        ] {
            for path in paths {
                for (key, value) in [("program", json!(path)), ("readable", json!([path]))] {
                    let mut changed = line.clone();
                    changed[key] = value;
                    assert_eq!(plan(changed).check(home, &closed, None), Err(why), "{path}");
                }
            }
        }
        for (key, value) in [
            ("program", json!("/opt/tool/other")),
            ("args", json!(["--quiet", "--in"])),
            ("readable", json!(["/opt/tool"])),
            ("servers", json!(["one.example.com:443"])),
        ] {
            let mut changed = line.clone();
            changed[key] = value;
            let other = plan(changed);
            assert_eq!(other.check(home, &closed, None), Ok(()));
            assert_eq!(
                other.check(home, &closed, Some(&fits)),
                Err("The owner confirmed another room"),
                "{key}"
            );
        }
        for (key, bad) in [
            ("readable", &["/", "/opt/tool/../../data"][..]),
            (
                "servers",
                &[
                    "*:443",
                    "one.example.com",
                    "one.example.com:65536",
                    "One.example.com:443",
                ],
            ),
        ] {
            for value in bad {
                let mut changed = line.clone();
                changed[key] = json!([value]);
                assert!(
                    serde_json::from_value::<RoomPlan>(changed).is_err(),
                    "{value}"
                );
            }
        }
    }

    #[test]
    fn a_room_holds_only_what_is_really_there() {
        let place = tempfile::tempdir().unwrap();
        let root = place.path().canonicalize().unwrap();
        let at = |name: &str| root.join(name);
        fs::create_dir(at("tool")).unwrap();
        for name in ["tool/host", "sign-in", "home", "closed"] {
            fs::write(at(name), "").unwrap();
        }
        symlink("tool", at("link")).unwrap();
        let _socket = UnixListener::bind(at("socket")).unwrap();
        // A hard link stands in for a second mount, which needs rights.
        fs::hard_link(at("home"), at("the-home")).unwrap();
        fs::hard_link(at("closed"), at("the-closed")).unwrap();
        let line = json!({
            "program": at("tool/host"), "args": [], "servers": [],
            "readable": [at("tool"), at("sign-in")],
        });
        let look = |room: RoomPlan| room.check_disk(&at("home"), &[&at("closed")]);
        assert_eq!(look(plan(line.clone())), Ok(()));
        for (key, value, why) in [
            ("readable", json!([at("link")]), "It goes through a link"),
            ("program", json!(at("link/host")), "It goes through a link"),
            (
                "readable",
                json!([at("gone")]),
                "Something of it is not there",
            ),
            (
                "readable",
                json!([at("socket")]),
                "It is another kind of file",
            ),
            ("program", json!(at("tool")), "It is another kind of file"),
            ("readable", json!([at("the-home")]), HOME),
            ("readable", json!([at("the-closed")]), CLOSED),
        ] {
            let mut changed = line.clone();
            changed[key] = value;
            assert_eq!(look(plan(changed)), Err(why));
        }
    }
}
