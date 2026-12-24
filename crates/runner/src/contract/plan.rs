//! What may be in a room that a plugin asks for. `scripts/runner_rules.py` has the same rules.
//!
//! They catch a plugin that names too much. They hold back no plugin that means harm, because its
//! program runs as the owner already.

use std::{fs, path::Path};

use super::{FullPath, NoAnswer, RoomPlan};

/// The system as it runs. A service behind a socket there would work for the agent outside its
/// room, and nobody could promise that nothing is left.
const RUNNING: [&str; 5] = ["/proc", "/sys", "/dev", "/run", "/var/run"];

type Fits = Result<(), NoAnswer>;

fn ensure(fits: bool, why: &'static str) -> Fits {
    if fits {
        Ok(())
    } else {
        Err(NoAnswer::Contradiction(why))
    }
}

/// One is in the other, or they are the same.
fn touches(one: &Path, other: &Path) -> bool {
    one.starts_with(other) || other.starts_with(one)
}

impl RoomPlan {
    fn files(&self) -> impl Iterator<Item = &FullPath> {
        std::iter::once(&self.program).chain(&self.writable)
    }

    /// By names alone, so [`RoomPlan::check_disk`] belongs to it. All of these are real paths.
    /// `closed` are Orchard's own folders, also the one of this plugin, and those of the other
    /// plugins. `confirmed` is what the owner agreed to, once they did.
    pub fn check(&self, home: &Path, closed: &[&Path], confirmed: Option<&Self>) -> Fits {
        for path in self.files().chain(self.readable.iter()) {
            let path = Path::new(&**path);
            ensure(
                !home.starts_with(path),
                "It is the home folder, or that is in it",
            )?;
            ensure(
                !closed.iter().any(|one| touches(path, one)),
                "It reaches into a folder of Orchard or of another plugin",
            )?;
            ensure(
                !RUNNING.iter().any(|one| touches(path, Path::new(one))),
                "It reaches into the running system",
            )?;
        }
        let mut to_read = std::iter::once(&self.program).chain(self.readable.iter());
        ensure(
            !self.writable.as_ref().is_some_and(|own| {
                to_read.any(|path| touches(Path::new(&**own), Path::new(&**path)))
            }),
            "It may change what it runs or only reads",
        )?;
        ensure(
            confirmed.is_none_or(|before| before == self),
            "The owner confirmed another room",
        )
    }

    /// Whether the same names lead there, and to something that a room can hold. Look again before
    /// each start.
    pub fn check_disk(&self) -> Fits {
        for path in self.files().chain(self.readable.iter()) {
            let place = Path::new(&**path);
            let real = fs::canonicalize(place);
            ensure(real.is_ok(), "Something of it is not there")?;
            ensure(
                real.is_ok_and(|real| real == place),
                "It goes through a link",
            )?;
            let only_a_file = self.files().any(|file| file == path);
            let holds = fs::metadata(place)
                .is_ok_and(|kind| kind.is_file() || kind.is_dir() && !only_a_file);
            ensure(holds, "It is another kind of file")?;
        }
        Ok(())
    }
}
