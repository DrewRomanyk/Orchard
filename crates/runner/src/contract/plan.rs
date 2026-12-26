//! `scripts/runner_rules.py` has the same rules.
//!
//! They catch a plugin that names too much. They hold back no plugin that means harm, because its
//! program runs as the owner already.

use std::{fs, os::unix::fs::MetadataExt, path::Path};

use super::{FullPath, NoAnswer, RoomPlan};

/// The system as it runs. A service behind a socket there would work for the agent outside its
/// room, and nobody could promise that nothing is left.
const RUNNING: [&str; 5] = ["/proc", "/sys", "/dev", "/run", "/var/run"];

/// What every room has of its own, or from the system. Something else there would cover it.
const OWN: [&str; 4] = ["/tmp", "/etc", "/etc/hosts", "/usr"];

type Fits = Result<(), NoAnswer>;

fn ensure(fits: bool, why: &'static str) -> Fits {
    if fits {
        Ok(())
    } else {
        Err(NoAnswer::Contradiction(why))
    }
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
const CLOSED: &str = "It reaches into a folder of Orchard or of another plugin";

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

/// The same as for a path that a plugin names, for one that Orchard found by itself.
pub(crate) fn may_be_shown(path: &Path, home: &Path, closed: &[&Path]) -> Fits {
    stays_out(path, home)?;
    is_not_home(path, home)?;
    let reaches =
        |one: &&Path| touches(path, one) || is_or_holds(path, one) || is_or_holds(one, path);
    ensure(!closed.iter().any(reaches), CLOSED)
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
    /// `closed` are Orchard's own folders, also the one of this plugin, and those of the other
    /// plugins. `confirmed` is what the owner agreed to, once they did.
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
            && self.pinned.unwrap_or(false) == other.pinned.unwrap_or(false)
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
