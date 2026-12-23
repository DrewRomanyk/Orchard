//! A link to sign in for whoever asks in another terminal, as when Orchard runs as a service.
//!
//! The two sides meet in the private folder, which only the owner can open and which no sandbox
//! shows to a worker or a check. Nothing listens for this. The Host leaves its port there. The
//! command makes the code itself and leaves only its hash, so reading the folder helps nobody.

use std::{
    fs::{self, File, TryLockError},
    io,
    path::{Path, PathBuf},
    process,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use crate::{
    Limits,
    data::{open_file, read_private, refused, replace},
    secret::{hash, random},
};

fn serving(private: &Path) -> PathBuf {
    private.join("serving")
}

fn waiting(private: &Path) -> PathBuf {
    private.join("link")
}

/// Leaves word that this process answers at this port and accepts links from here.
pub(crate) fn announce(private: &Path, port: u16) -> io::Result<()> {
    replace(&serving(private), &format!("{} {port}\n", process::id()))
}

/// A new code for the Host that runs with this data folder, and its port. The code before stops
/// working. Every error is one sentence that says what to do.
pub fn ask(data: &Path) -> io::Result<(u16, String)> {
    let place = data.display();
    let not_there = || {
        io::Error::other(format!(
            "No Orchard runs with {place}. Start it first, or name its folder with --data."
        ))
    };
    let lock = match open_file(&data.join("host.lock")) {
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Err(not_there()),
        Err(error) if error.kind() == io::ErrorKind::PermissionDenied => {
            return Err(refused(format!(
                "You may not open {place}. Only the person who runs Orchard gets a link."
            )));
        }
        lock => lock?,
    };
    if !is_held(&lock)? {
        return Err(not_there());
    }
    let private = data.join("private");
    let port = match read_private(&serving(&private)) {
        Err(error) if error.kind() == io::ErrorKind::NotFound => None,
        word => from_word(&word?),
    };
    let port = port.ok_or_else(|| {
        io::Error::other(format!(
            "The Orchard that runs with {place} is just starting, or too old to give a link here. \
             Try again in a moment, or stop it and start this one."
        ))
    })?;
    let code = random::<16>();
    let until = now() + Limits::default().code_life;
    let word = format!("{} {}\n", hash(&code), until.as_secs());
    replace(&waiting(&private), &word)?;
    Ok((port, code))
}

/// Whether a Host has this folder now.
fn is_held(lock: &File) -> io::Result<bool> {
    match lock.try_lock_shared() {
        Ok(()) => Ok(false),
        Err(TryLockError::WouldBlock) => Ok(true),
        Err(TryLockError::Error(error)) => Err(error),
    }
}

/// `None` if the Host that wrote it is gone, because then another one runs that never writes it.
fn from_word(word: &str) -> Option<u16> {
    let (id, port) = word.trim_end().split_once(' ')?;
    is_running(id.parse().ok()?)
        .then(|| port.parse().ok())
        .flatten()
}

#[cfg(unix)]
fn is_running(id: i32) -> bool {
    use rustix::process::{Pid, test_kill_process};
    Pid::from_raw(id).is_some_and(|id| test_kill_process(id).is_ok())
}

#[cfg(not(unix))]
fn is_running(_: i32) -> bool {
    false
}

/// Whether this code is the one that waits there. It is gone afterwards, or it does not count.
/// The caller asks one at a time.
pub(crate) fn use_up(private: &Path, code: &str, life: Duration) -> bool {
    let path = waiting(private);
    let word = read_private(&path).unwrap_or_default();
    let Some((kept, until)) = word.trim_end().split_once(' ') else {
        return false;
    };
    if hash(code) != kept || fs::remove_file(path).is_err() {
        return false;
    }
    let until = until.parse().map(Duration::from_secs).unwrap_or_default();
    // Never longer than a code may live, also if somebody set the clock back.
    (now()..=now() + life).contains(&until)
}

fn now() -> Duration {
    let now = SystemTime::now().duration_since(UNIX_EPOCH);
    now.unwrap_or_default()
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use crate::data::DataFolder;

    const LIFE: Duration = Duration::from_secs(600);

    #[test]
    fn a_link_from_another_terminal_works_once_and_only_the_newest() {
        let dir = tempfile::tempdir().unwrap();
        let place = dir.path().join("orchard");
        let data = DataFolder::open(&place).unwrap();
        data.host_key().unwrap();
        let private = place.join("private");
        announce(&private, 4801).unwrap();
        let (port, first) = ask(&place).unwrap();
        assert_eq!(port, 4801);
        let kept = fs::read_to_string(waiting(&private)).unwrap();
        assert!(!kept.contains(&first), "only its hash");
        let (_, second) = ask(&place).unwrap();
        assert!(!use_up(&private, &first, LIFE));
        assert!(!use_up(&private, "", LIFE));
        assert!(use_up(&private, &second, LIFE));
        assert!(!use_up(&private, &second, LIFE));
    }

    #[test]
    fn an_old_link_and_one_that_lives_too_long_do_not_work() {
        let dir = tempfile::tempdir().unwrap();
        let private = dir.path().canonicalize().unwrap().join("private");
        crate::data::private_folder(&private).unwrap();
        for (until, works) in [
            (now() - Duration::from_secs(1), false),
            (now() + LIFE / 2, true),
            (now() + LIFE * 2, false),
        ] {
            let word = format!("{} {}\n", hash("code"), until.as_secs());
            replace(&waiting(&private), &word).unwrap();
            assert_eq!(use_up(&private, "code", LIFE), works, "{until:?}");
        }
    }

    #[test]
    fn whoever_cannot_get_a_link_is_told_why() {
        let dir = tempfile::tempdir().unwrap();
        let place = dir.path().join("orchard");
        let why = || ask(&place).unwrap_err().to_string();
        assert!(why().contains("No Orchard runs with"), "{}", why());
        let data = DataFolder::open(&place).unwrap();
        data.host_key().unwrap();
        assert!(why().contains("too old"), "{}", why());
        // Left behind by one that was killed. No process has this number.
        let private = place.join("private");
        replace(&serving(&private), &format!("{} 4801\n", i32::MAX)).unwrap();
        assert!(why().contains("too old"), "{}", why());
        announce(&private, 4801).unwrap();
        drop(data);
        assert!(why().contains("No Orchard runs with"), "{}", why());
        assert!(!waiting(&private).exists());
    }
}
