//! A link to sign in for whoever asks in another terminal, as when Orchard runs as a service.
//!
//! The two sides meet in the private folder, which only the owner can open and which no sandbox
//! shows to a worker or a check. Nothing listens for this. The Host leaves its port and a random
//! value there. The command makes the code itself and leaves only the hash of both, so reading the
//! folder helps nobody.
//!
//! A code belongs to the Host that ran when it was made. Once that one is gone, another program can
//! take its port, and whoever opens the link then shows it the code. The next Host has another
//! value, so the code is worth nothing there.

use std::{
    fs::{self, File, TryLockError},
    io,
    path::{Path, PathBuf},
    process,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use crate::{
    Limits,
    data::{open_file, read_private, refused, replace, replace_by},
    secret::{hash, random},
};

fn serving(private: &Path) -> PathBuf {
    private.join("serving")
}

fn waiting(private: &Path) -> PathBuf {
    private.join("link")
}

/// What a running Host knows about links from here.
pub(crate) struct Links {
    private: PathBuf,
    /// Made for this Host alone.
    host: String,
}

impl Links {
    /// Leaves word that this process answers at this port and accepts links from here.
    pub fn announce(private: &Path, port: u16) -> io::Result<Self> {
        let host = random::<16>();
        let word = format!("{} {port} {host}\n", process::id());
        replace(&serving(private), &word)?;
        let private = private.into();
        Ok(Self { private, host })
    }

    /// Whether this code is the one that waits there. It is gone afterwards, or it does not count.
    /// The caller asks one at a time.
    pub fn use_up(&self, code: &str, life: Duration) -> bool {
        let path = waiting(&self.private);
        let word = read_private(&path).unwrap_or_default();
        let Some((kept, until)) = word.trim_end().split_once(' ') else {
            return false;
        };
        if for_host(&self.host, code) != kept || fs::remove_file(path).is_err() {
            return false;
        }
        let until = until.parse().map(Duration::from_secs).unwrap_or_default();
        // Never longer than a code may live, also if somebody set the clock back.
        (now()..=now() + life).contains(&until)
    }
}

fn for_host(host: &str, code: &str) -> String {
    hash(&format!("{host} {code}"))
}

/// Takes back what a Host left here, so nobody gets a link to a port that it does not hold. Also
/// what a command left that was killed.
pub(crate) fn forget(private: &Path) {
    let _ = fs::remove_file(serving(private));
    for entry in fs::read_dir(private).into_iter().flatten().flatten() {
        let name = entry.file_name();
        if name == "link" || name.to_string_lossy().starts_with("link.") {
            let _ = fs::remove_file(entry.path());
        }
    }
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
    let word = match read_private(&serving(&private)) {
        Err(error) if error.kind() == io::ErrorKind::NotFound => None,
        word => from_word(&word?),
    };
    let (port, host) = word.ok_or_else(|| {
        io::Error::other(format!(
            "The Orchard that runs with {place} is just starting or stopping, or too old to give a \
             link here. Try again in a moment, or stop it and start this one."
        ))
    })?;
    let code = random::<16>();
    let until = now() + Limits::default().code_life;
    let word = format!("{} {}\n", for_host(&host, &code), until.as_secs());
    // Two can ask at once. Both get a link, and the newer one works.
    let new = private.join(format!("link.{}", random::<8>()));
    replace_by(&new, &waiting(&private), &word)?;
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

/// The port and the value of the Host. `None` if the one that wrote it is gone, because then
/// another one runs that never writes it.
fn from_word(word: &str) -> Option<(u16, String)> {
    let mut words = word.split_whitespace();
    let running = is_running(words.next()?.parse().ok()?);
    let (port, host) = (words.next()?.parse().ok()?, words.next()?.to_owned());
    running.then_some((port, host))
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

fn now() -> Duration {
    let now = SystemTime::now().duration_since(UNIX_EPOCH);
    now.unwrap_or_default()
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use crate::data::DataFolder;

    const LIFE: Duration = Duration::from_secs(600);

    fn opened(place: &Path) -> (DataFolder, PathBuf) {
        let data = DataFolder::open(place).unwrap();
        data.host_key().unwrap();
        (data, place.join("private"))
    }

    #[test]
    fn a_link_from_another_terminal_works_once_and_only_the_newest() {
        let dir = tempfile::tempdir().unwrap();
        let place = dir.path().join("orchard");
        let (_data, private) = opened(&place);
        let links = Links::announce(&private, 4801).unwrap();
        let (port, first) = ask(&place).unwrap();
        assert_eq!(port, 4801);
        let kept = fs::read_to_string(waiting(&private)).unwrap();
        assert!(!kept.contains(&first), "only its hash");
        let (_, second) = ask(&place).unwrap();
        assert!(!links.use_up(&first, LIFE));
        assert!(!links.use_up("", LIFE));
        assert!(links.use_up(&second, LIFE));
        assert!(!links.use_up(&second, LIFE));
    }

    /// Another program can have had the port in between, and with it the code.
    #[test]
    fn a_link_does_not_outlive_its_host_even_if_its_file_does() {
        let dir = tempfile::tempdir().unwrap();
        let place = dir.path().join("orchard");
        let (_data, private) = opened(&place);
        Links::announce(&private, 4801).unwrap();
        let (_, code) = ask(&place).unwrap();
        let next = Links::announce(&private, 4801).unwrap();
        assert!(waiting(&private).exists());
        assert!(!next.use_up(&code, LIFE));
        fs::write(private.join("link.killed"), "").unwrap();
        forget(&private);
        let left = fs::read_dir(&private).unwrap();
        let left: Vec<_> = left.map(|entry| entry.unwrap().file_name()).collect();
        assert_eq!(left, ["host.key"]);
    }

    #[test]
    fn two_who_ask_at_once_both_get_a_link_and_one_of_them_works() {
        let dir = tempfile::tempdir().unwrap();
        let place = dir.path().join("orchard");
        let (_data, private) = opened(&place);
        let links = Links::announce(&private, 4801).unwrap();
        for _ in 0..20 {
            let asked: Vec<_> = std::thread::scope(|scope| {
                let asking: Vec<_> = (0..4).map(|_| scope.spawn(|| ask(&place))).collect();
                asking.into_iter().map(|a| a.join().unwrap()).collect()
            });
            let codes = asked.into_iter().map(|asked| asked.unwrap().1);
            assert_eq!(codes.filter(|code| links.use_up(code, LIFE)).count(), 1);
        }
    }

    #[test]
    fn an_old_link_and_one_that_lives_too_long_do_not_work() {
        let dir = tempfile::tempdir().unwrap();
        let (_data, private) = opened(&dir.path().join("orchard"));
        let links = Links::announce(&private, 4801).unwrap();
        for (until, works) in [
            (now() - Duration::from_secs(1), false),
            (now() + LIFE / 2, true),
            (now() + LIFE * 2, false),
        ] {
            let word = format!("{} {}\n", for_host(&links.host, "code"), until.as_secs());
            replace(&waiting(&private), &word).unwrap();
            assert_eq!(links.use_up("code", LIFE), works, "{until:?}");
        }
    }

    #[test]
    fn whoever_cannot_get_a_link_is_told_why() {
        let dir = tempfile::tempdir().unwrap();
        let place = dir.path().join("orchard");
        let why = || ask(&place).unwrap_err().to_string();
        assert!(why().contains("No Orchard runs with"), "{}", why());
        let (data, private) = opened(&place);
        assert!(why().contains("too old"), "{}", why());
        // Left behind by one that was killed. No process has this number.
        replace(&serving(&private), &format!("{} 4801 x\n", i32::MAX)).unwrap();
        assert!(why().contains("too old"), "{}", why());
        Links::announce(&private, 4801).unwrap();
        drop(data);
        assert!(why().contains("No Orchard runs with"), "{}", why());
        assert!(!waiting(&private).exists());
    }
}
