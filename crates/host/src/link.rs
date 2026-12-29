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
    data::{only_ours, open_file, open_lock, read_private, refused, replace, temporary_around},
    secret::{hash, random},
};

fn serving(private: &Path) -> PathBuf {
    private.join("serving")
}

fn waiting(private: &Path) -> PathBuf {
    private.join("link")
}

/// Held while a code is left or taken, so nobody removes one that is newer than the one it read.
fn turn(private: &Path) -> io::Result<File> {
    open_lock(&private.join("link-lock"))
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
        let Ok(turn) = turn(&self.private) else {
            return false;
        };
        // Whoever has it leaves a newer code just now, so this one does not count any more.
        if turn.try_lock().is_err() {
            return false;
        }
        let right = self.take(code, life);
        // Closing it is not enough. A program that this Host just starts has a copy for a moment.
        let _ = turn.unlock();
        right
    }

    fn take(&self, code: &str, life: Duration) -> bool {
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
    for file in [serving(private), waiting(private)] {
        let _ = fs::remove_file(file.with_extension("new"));
        let _ = fs::remove_file(file);
    }
}

/// A new code for the Host that runs with this data folder, and its port. The code before stops
/// working. Every error is one sentence that says what to do.
///
/// Print it at once: that the Host still has its port is only known for this moment.
pub fn ask(data: &Path) -> io::Result<(u16, String)> {
    if let Some(temporary) = temporary_around(data) {
        return Err(refused(format!(
            "{} is in the temporary folder {}, where the worker of another Orchard may write, so \
             only the terminal of this Orchard shows links.",
            data.display(),
            temporary.display()
        )));
    }
    Running::find(data)?.new_code()
}

/// The Host that has a data folder now.
struct Running {
    data: PathBuf,
    lock: File,
    port: u16,
    host: String,
}

impl Running {
    fn find(data: &Path) -> io::Result<Self> {
        let explained = |error: io::Error| match error.kind() {
            io::ErrorKind::NotFound => nothing_runs(data),
            io::ErrorKind::PermissionDenied => refused(format!(
                "You may not open {}. Only the person who runs Orchard gets a link.",
                data.display()
            )),
            _ => error,
        };
        let data = data.canonicalize().map_err(explained)?;
        let lock = open_file(&data.join("host.lock")).map_err(explained)?;
        let (port, host) = announced(&data, &lock)?;
        Ok(Self {
            data,
            lock,
            port,
            host,
        })
    }

    fn new_code(&self) -> io::Result<(u16, String)> {
        let private = self.data.join("private");
        let code = random::<16>();
        let until = now() + Limits::default().code_life;
        let word = format!("{} {}\n", for_host(&self.host, &code), until.as_secs());
        let turn = turn(&private)?;
        turn.lock()?;
        let left = replace(&waiting(&private), &word).map_err(|error| match error.kind() {
            // A Host that just stops takes back what is on the way there.
            io::ErrorKind::NotFound => just_changing(&self.data),
            _ => error,
        });
        let done = left.and_then(|()| self.confirm());
        if done.is_err() {
            // Nobody else leaves one now, so this is ours.
            let _ = fs::remove_file(waiting(&private));
        }
        let _ = turn.unlock();
        done.map(|()| (self.port, code))
    }

    /// Another program can have the port as soon as the Host is gone, and would get the code.
    fn confirm(&self) -> io::Result<()> {
        let (port, host) = announced(&self.data, &self.lock)?;
        let same = (port, &host) == (self.port, &self.host);
        same.then_some(()).ok_or_else(|| just_changing(&self.data))
    }
}

fn nothing_runs(data: &Path) -> io::Error {
    io::Error::other(format!(
        "No Orchard runs with {}. Start it first, or name its folder with --data.",
        data.display()
    ))
}

fn just_changing(data: &Path) -> io::Error {
    io::Error::other(format!(
        "The Orchard that runs with {} is just starting or stopping, or too old to give a link \
         here. Try again in a moment, or stop it and start this one.",
        data.display()
    ))
}

/// The port of the Host that runs with this private folder, if it says one.
pub(crate) fn port_in(private: &Path) -> Option<u16> {
    let word = read_private(&serving(private)).ok()?;
    from_word(&word).map(|(port, _)| port)
}

/// The port and the value of the Host that has this folder at this moment.
fn announced(data: &Path, lock: &File) -> io::Result<(u16, String)> {
    only_ours(data, lock)?;
    if !is_held(lock)? {
        return Err(nothing_runs(data));
    }
    let word = match read_private(&serving(&data.join("private"))) {
        Err(error) if error.kind() == io::ErrorKind::NotFound => None,
        word => from_word(&word?),
    };
    word.ok_or_else(|| just_changing(data))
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
    use std::{thread, time::Instant};

    use super::*;
    use crate::data::DataFolder;

    const LIFE: Duration = Duration::from_secs(600);

    fn opened(place: &Path) -> (DataFolder, PathBuf) {
        let data = DataFolder::open(place).unwrap();
        data.host_key().unwrap();
        (data, place.join("private"))
    }

    /// Another test may start a program just now. Until that program runs, it is a copy of this
    /// process and holds the lock too. A Host that ended has no process any more, but this one has.
    fn end(data: DataFolder) {
        let lock = open_file(&data.path().join("host.lock")).unwrap();
        drop(data);
        let patience = Instant::now() + Duration::from_secs(10);
        while is_held(&lock).unwrap() {
            assert!(Instant::now() < patience, "the lock is still held");
            thread::sleep(Duration::from_millis(5));
        }
    }

    /// `ask` itself refuses here, because tests use temporary folders.
    fn asked(place: &Path) -> io::Result<(u16, String)> {
        Running::find(place)?.new_code()
    }

    #[test]
    fn a_link_from_another_terminal_works_once_and_only_the_newest() {
        let dir = tempfile::tempdir().unwrap();
        let place = dir.path().join("orchard");
        let (_data, private) = opened(&place);
        let links = Links::announce(&private, 4801).unwrap();
        let (port, first) = asked(&place).unwrap();
        assert_eq!(port, 4801);
        let kept = fs::read_to_string(waiting(&private)).unwrap();
        assert!(!kept.contains(&first), "only its hash");
        let (_, second) = asked(&place).unwrap();
        assert!(!links.use_up(&first, LIFE));
        assert!(!links.use_up("", LIFE));
        assert!(links.use_up(&second, LIFE));
        assert!(!links.use_up(&second, LIFE));
    }

    /// Another program can have had the port in between, and with it the code.
    #[cfg_attr(on_a_mac_too, doc = "Files with locks and rights")]
    #[test]
    fn a_link_does_not_outlive_its_host_even_if_its_file_does() {
        let dir = tempfile::tempdir().unwrap();
        let place = dir.path().join("orchard");
        let (_data, private) = opened(&place);
        Links::announce(&private, 4801).unwrap();
        let (_, code) = asked(&place).unwrap();
        let next = Links::announce(&private, 4801).unwrap();
        assert!(waiting(&private).exists());
        assert!(!next.use_up(&code, LIFE));
        fs::write(private.join("link.new"), "").unwrap();
        forget(&private);
        let left = fs::read_dir(&private).unwrap();
        let mut left: Vec<_> = left.map(|entry| entry.unwrap().file_name()).collect();
        left.sort();
        assert_eq!(left, ["host.key", "link-lock"]);
    }

    #[cfg_attr(on_a_mac_too, doc = "Files with locks and rights")]
    #[test]
    fn two_who_ask_at_once_both_get_a_link_and_one_of_them_works() {
        let dir = tempfile::tempdir().unwrap();
        let place = dir.path().join("orchard");
        let (_data, private) = opened(&place);
        let links = Links::announce(&private, 4801).unwrap();
        for _ in 0..20 {
            let all: Vec<_> = std::thread::scope(|scope| {
                let asking: Vec<_> = (0..4).map(|_| scope.spawn(|| asked(&place))).collect();
                asking.into_iter().map(|a| a.join().unwrap()).collect()
            });
            let codes = all.into_iter().map(|one| one.unwrap().1);
            assert_eq!(codes.filter(|code| links.use_up(code, LIFE)).count(), 1);
        }
    }

    #[cfg_attr(on_a_mac_too, doc = "Two wait for one lock")]
    #[test]
    fn using_an_old_link_never_costs_a_newer_one() {
        let dir = tempfile::tempdir().unwrap();
        let place = dir.path().join("orchard");
        let (_data, private) = opened(&place);
        let links = Links::announce(&private, 4801).unwrap();
        for _ in 0..200 {
            let (_, old) = asked(&place).unwrap();
            let new = std::thread::scope(|scope| {
                let new = scope.spawn(|| asked(&place));
                while !new.is_finished() && !links.use_up(&old, LIFE) {}
                new.join().unwrap().unwrap().1
            });
            assert!(links.use_up(&new, LIFE));
        }
    }

    /// Another program can have the port by then.
    #[cfg_attr(on_a_mac_too, doc = "Files with locks and rights")]
    #[test]
    fn nobody_is_shown_a_link_to_a_host_that_ended_meanwhile() {
        let dir = tempfile::tempdir().unwrap();
        let place = dir.path().join("orchard");
        let (data, private) = opened(&place);
        Links::announce(&private, 4801).unwrap();
        let running = Running::find(&place).unwrap();
        running.new_code().unwrap();
        let refused = |running: &Running| {
            let why = running.new_code().unwrap_err().to_string();
            assert!(!waiting(&private).exists(), "nothing stays behind");
            why
        };
        // The next one, even at the same port.
        Links::announce(&private, 4801).unwrap();
        assert!(refused(&running).contains("just starting or stopping"));
        let running = Running::find(&place).unwrap();
        // It stops in order, and still has the folder.
        fs::remove_file(serving(&private)).unwrap();
        assert!(refused(&running).contains("just starting or stopping"));
        Links::announce(&private, 4801).unwrap();
        let running = Running::find(&place).unwrap();
        // Killed, so its file is still there.
        end(data);
        assert!(refused(&running).contains("No Orchard runs with"));
    }

    #[cfg_attr(on_a_mac_too, doc = "Files with locks and rights")]
    #[test]
    fn a_folder_that_others_can_open_or_write_gives_no_link() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        let place = dir.path().join("orchard");
        let (_data, private) = opened(&place);
        Links::announce(&private, 4801).unwrap();
        let why = ask(&place).unwrap_err().to_string();
        assert!(why.contains("temporary folder"), "{why}");
        for (path, open, closed) in [
            (&place, 0o755, 0o700),
            (&place.join("host.lock"), 0o644, 0o600),
            (&private, 0o755, 0o700),
        ] {
            let mode = |mode| fs::set_permissions(path, fs::Permissions::from_mode(mode)).unwrap();
            mode(open);
            let why = asked(&place).unwrap_err().to_string();
            assert!(why.contains("Other people"), "{why}");
            mode(closed);
            asked(&place).unwrap();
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

    #[cfg_attr(on_a_mac_too, doc = "Files with locks and rights")]
    #[test]
    fn whoever_cannot_get_a_link_is_told_why() {
        let dir = tempfile::tempdir().unwrap();
        let place = dir.path().join("orchard");
        let why = || asked(&place).unwrap_err().to_string();
        assert!(why().contains("No Orchard runs with"), "{}", why());
        let (data, private) = opened(&place);
        assert!(why().contains("too old"), "{}", why());
        // Left behind by one that was killed. No process has this number.
        replace(&serving(&private), format!("{} 4801 x\n", i32::MAX)).unwrap();
        assert!(why().contains("too old"), "{}", why());
        Links::announce(&private, 4801).unwrap();
        end(data);
        assert!(why().contains("No Orchard runs with"), "{}", why());
        assert!(!waiting(&private).exists());
    }
}
