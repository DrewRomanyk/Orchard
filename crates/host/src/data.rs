//! The private folder that holds everything Orchard keeps.
#![cfg_attr(on_a_mac_too, doc = "The data has another place, and a lock")]

use std::{
    env,
    fs::{self, File},
    io::{self, Read},
    path::{Path, PathBuf},
    time::{Duration, Instant},
};

use orchard_runner::guard::own;

use crate::{
    Door, HostKey,
    link::{self, Links},
    orchard::fault,
};
pub(crate) use private::{open_file, open_lock, replace};

/// A program that a Host was just starting when it died is still a copy of it for a moment, and
/// holds the lock too. That is not another Orchard.
const LEFT_BEHIND: Duration = Duration::from_secs(5);

/// How long this Host waits at its end for what it started. Usually that takes no time at all. Together
/// with all that comes before it, it has to be over within `TimeoutStopSec` of `docs/orchard.service`.
const LAST_PROGRAMS: Duration = Duration::from_secs(10);

/// How long the next Host waits for the same. Nobody looks at a service that starts, and one that
/// fails this slowly is started again as often as it takes.
const OLD_PROGRAMS: Duration = Duration::from_secs(60);

/// When it says that it waits.
const SOON: Duration = Duration::from_secs(2);

/// The data folder, held by this process alone for as long as this value lives.
#[derive(Debug)]
pub struct DataFolder {
    path: PathBuf,
    lock: File,
    /// Each guard of the Host's own short commands shares it until all of its command has ended.
    programs: File,
    /// What this Host wrote into it.
    word: String,
}

impl DataFolder {
    /// `~/Library/Application Support/Orchard` on a Mac. Elsewhere the folder for user data.
    pub fn standard() -> Option<PathBuf> {
        let home = env::home_dir()?;
        if cfg!(target_os = "macos") {
            return Some(home.join("Library/Application Support/Orchard"));
        }
        let data = env::var_os("XDG_DATA_HOME").map(PathBuf::from);
        let data = data.filter(|path| path.is_absolute());
        Some(data.unwrap_or(home.join(".local/share")).join("orchard"))
    }

    /// Opens or creates the folder. It is never made private quietly: if others could read it
    /// before, the owner should know.
    pub fn open(path: &Path) -> io::Result<Self> {
        let path = Self::prepare(path)?;
        let lock = private::open_lock(&path.join("host.lock"))?;
        only_ours(&path, &lock)?;
        let patience = Instant::now() + LEFT_BEHIND;
        while let Err(error) = lock.try_lock() {
            match error {
                fs::TryLockError::WouldBlock if Instant::now() < patience => {
                    std::thread::sleep(Duration::from_millis(20));
                }
                fs::TryLockError::WouldBlock => {
                    let place = path.display();
                    return Err(refused(format!(
                        "Another Orchard already runs with {place}."
                    )));
                }
                fs::TryLockError::Error(error) => return Err(error),
            }
        }
        // Guards open this themselves. No lock of the Host passes to their programs.
        let programs = path.join("programs.lock");
        let old = private::open_lock(&programs)?;
        private::check(&programs, &old.metadata()?)?;
        private::has_one_name(&programs, &old.metadata()?)?;
        let limit = fault::limit("old programs", OLD_PROGRAMS);
        let ended = have_ended(&old, limit, || {
            let who = who(&old);
            eprintln!(
                "What an earlier Orchard started has not ended yet ({who}). Waiting for it for up to \
                 {} seconds.",
                limit.as_secs()
            );
        })?;
        if !ended {
            let who = who(&old);
            let end = match &*who {
                UNKNOWN => {
                    "Wait a few minutes and start again. If that does not help, restart your \
                     computer, which ends it, and"
                }
                _ => {
                    "Look at what that process runs. End that first and then the process, if need be \
                     with kill -9, and"
                }
            };
            return Err(refused(format!(
                "What an earlier Orchard started has still not ended ({who}). Orchard uses {} only \
                 after that, because both could change the same files. Orchard never ends what it \
                 did not start itself, so only you can. {end} start again.",
                path.display()
            )));
        }
        let word = own::begin(&old)?;
        old.unlock()?;
        Ok(Self {
            path,
            lock,
            programs: old,
            word,
        })
    }

    /// Ends every short command of this Host that still runs, with all that it started, and lets none
    /// begin any more. Returns what has not ended in time, or says which step failed.
    pub fn end_programs(&self) -> Result<Option<String>, String> {
        own::close(&self.programs, &self.word).map_err(|error| {
            format!(
                "Orchard could not tell what it started to end ({error}). It ends by itself once Orchard \
                 is gone, and the next start waits for it."
            )
        })?;
        let limit = fault::limit("last programs", LAST_PROGRAMS);
        let ended = if fault::fails("check last programs") {
            Err(io::Error::other("could not take the lock"))
        } else {
            have_ended(&self.programs, limit, || {})
        };
        let ended = ended.map_err(|error| {
            format!("Orchard asked its commands to end but could not check whether they ended ({error}).")
        })?;
        if !ended {
            return Ok(Some(who(&self.programs)));
        }
        // What still comes, such as the end of a demo, may try to start one. That is refused and must not
        // wait for us.
        self.programs.unlock().map_err(|error| {
            format!("Orchard could not release the lock of its commands ({error}).")
        })?;
        Ok(None)
    }

    /// Keep the Host lock until the system ends every remaining thread. Drop the programs file now
    /// so that even a failed unlock cannot leave a demo waiting for itself during cleanup.
    pub fn keep_until_exit(self) {
        std::mem::forget(self.lock);
    }

    /// Before anything that Orchard starts by itself. Only once in a process.
    pub fn guards_programs(&self) -> io::Result<()> {
        own::in_folder(&self.path.join("programs.lock"), &self.word)
    }

    /// The folder itself, for what a command changes there while a Host may run.
    pub(crate) fn prepare(path: &Path) -> io::Result<PathBuf> {
        let path = std::path::absolute(path)?;
        // Before anything is created, and again on the real path afterwards.
        if let Some(existing) = path.ancestors().find(|p| p.exists()) {
            outside_repositories(existing)?;
        }
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)?;
        }
        private::make_folder(&path)?;
        outside_repositories(&path)?;
        let path = path.canonicalize()?;
        private::check(&path, &fs::metadata(&path)?)?;
        Ok(path)
    }

    /// The Host's secret from earlier, or a new one. A broken file is replaced: only runs that
    /// are over could still ask for it.
    ///
    /// It lies where no sandbox lets a worker or a check read.
    pub fn host_key(&self) -> io::Result<HostKey> {
        let folder = self.path.join("private");
        private_folder(&folder)?;
        let path = folder.join("host.key");
        let kept = match read_private(&path) {
            Err(error) if error.kind() == io::ErrorKind::PermissionDenied => return Err(error),
            kept => kept.ok().and_then(|text| HostKey::from_text(&text)),
        };
        if let Some(key) = kept {
            return Ok(key);
        }
        let key = HostKey::new();
        private::replace(&path, key.as_text())?;
        Ok(key)
    }

    /// Lets links in from other terminals of the same person, and says whether it does. See
    /// [`crate::link`]. Not in a temporary folder, where the worker of another Orchard could leave
    /// a code of its own.
    pub fn accept_links(&self, door: &Door, port: u16) -> io::Result<bool> {
        if temporary_around(&self.path).is_some() {
            return Ok(false);
        }
        door.also_accept(Links::announce(&self.path.join("private"), port)?);
        Ok(true)
    }

    /// Before the Host has its port and before it gives the port up. Only after
    /// [`DataFolder::host_key`], which looks whether the private folder is one.
    pub fn forget_links(&self) {
        link::forget(&self.path.join("private"));
    }

    pub fn path(&self) -> &Path {
        &self.path
    }
}

/// Whether every guard let go of this lock in time. Then this process has it alone.
fn have_ended(programs: &File, limit: Duration, still_waits: impl FnOnce()) -> io::Result<bool> {
    let began = Instant::now();
    let mut still_waits = Some(still_waits);
    loop {
        match programs.try_lock() {
            Ok(()) => return Ok(true),
            Err(fs::TryLockError::Error(error)) => return Err(error),
            Err(fs::TryLockError::WouldBlock) => {}
        }
        if began.elapsed() >= limit {
            return Ok(false);
        }
        if began.elapsed() >= SOON
            && let Some(say) = still_waits.take()
        {
            say();
        }
        std::thread::sleep(Duration::from_millis(20));
    }
}

const UNKNOWN: &str = "nobody can tell which process it is";

fn who(programs: &File) -> String {
    let ids = own::left(programs).unwrap_or_default();
    let ids: Vec<_> = ids.iter().map(ToString::to_string).collect();
    match &*ids {
        [] => UNKNOWN.into(),
        [one] => format!("process {one}"),
        more => format!("processes {}", more.join(", ")),
    }
}

/// The temporary folder that this place is in, if any. Some tools leave those open to the commands
/// of their workers, whichever Orchard started them.
pub(crate) fn temporary_around(place: &Path) -> Option<PathBuf> {
    let mut all = vec!["/tmp".into(), "/var/tmp".into(), env::temp_dir()];
    if cfg!(target_os = "macos") {
        // Everyone's own one is in here, also if `TMPDIR` names another.
        all.push("/private/var/folders".into());
    }
    let place = place.canonicalize().unwrap_or_else(|_| place.into());
    let around: Vec<_> = place.ancestors().flat_map(fs::metadata).collect();
    // Not by name, because a Mac has more than one real path to the same folder.
    let is_around = |folder: &PathBuf| {
        fs::metadata(folder).is_ok_and(|one| around.iter().any(|a| private::is_same(a, &one)))
    };
    all.into_iter().find(is_around)
}

fn outside_repositories(path: &Path) -> io::Result<()> {
    let path = path.canonicalize()?;
    match path.ancestors().find(|p| p.join(".git").exists()) {
        None => Ok(()),
        Some(repository) => Err(refused(format!(
            "The data folder would be inside the repository {}. Choose one outside every \
             repository.",
            repository.display()
        ))),
    }
}

/// What a Host demands of its folder and lock when it starts, and `orchard link` of both before it
/// leaves a code there.
pub(crate) fn only_ours(path: &Path, lock: &File) -> io::Result<()> {
    private::check(path, &fs::metadata(path)?)?;
    private::check(&path.join("host.lock"), &lock.metadata()?)
}

/// The lock of a Host that had its data in `folder/data`, if surely none has it any more. Only a
/// running one holds it. Each writes its key once it holds that, so a folder without a key may
/// belong to one that only starts. No Host starts there while the caller keeps this.
pub(crate) fn hold_left_behind(folder: &Path) -> Option<File> {
    let look = || -> io::Result<Option<File>> {
        let data = folder.join("data");
        for place in [folder, &data] {
            let about = fs::symlink_metadata(place)?;
            private::check(place, &about)?;
            if !about.is_dir() {
                return Ok(None);
            }
        }
        read_private(&data.join("private/host.key"))?;
        let lock = private::open_file(&data.join("host.lock"))?;
        only_ours(&data, &lock)?;
        Ok(lock.try_lock().is_ok().then_some(lock))
    };
    look().ok().flatten()
}

pub(crate) fn refused(why: String) -> io::Error {
    io::Error::new(io::ErrorKind::PermissionDenied, why)
}

/// Makes a folder that only this person can open. One that others can open is refused and left as
/// it is, because the owner should know.
pub(crate) fn private_folder(path: &Path) -> io::Result<()> {
    private::make_folder(path)?;
    let about = fs::symlink_metadata(path)?;
    if !about.is_dir() {
        return Err(refused(format!("{} is not a folder.", path.display())));
    }
    private::check(path, &about)
}

/// Write a small file that only its owner can open, as a whole or not at all.
pub(crate) fn write_private(path: &Path, text: &str) -> io::Result<()> {
    private::replace(path, text)
}

/// Read a small file that only its owner can open, in a folder only its owner can open.
pub(crate) fn read_private(path: &Path) -> io::Result<String> {
    let folder = path.canonicalize()?;
    let folder = folder.parent().unwrap_or(Path::new("/"));
    let file = private::open_file(path)?;
    let about = file.metadata()?;
    if !about.is_file() {
        return Err(refused("it is not a file".into()));
    }
    private::check(path, &about)?;
    private::check(folder, &fs::metadata(folder)?)?;
    let mut text = String::new();
    file.take(64 * 1024).read_to_string(&mut text)?;
    Ok(text)
}

#[cfg(unix)]
mod private {
    use std::{
        fs::{self, DirBuilder, File, Metadata, OpenOptions},
        io::{self, Write},
        os::unix::fs::{DirBuilderExt, MetadataExt, OpenOptionsExt},
        path::Path,
    };

    use rustix::{fs::OFlags, process::geteuid};

    /// A link is not followed, and a pipe that nobody writes to does not keep anyone waiting.
    fn plainly(options: &mut OpenOptions) -> &mut OpenOptions {
        let flags = OFlags::NOFOLLOW | OFlags::NONBLOCK;
        options.custom_flags(flags.bits().cast_signed())
    }

    pub fn open_file(path: &Path) -> io::Result<File> {
        plainly(OpenOptions::new().read(true)).open(path)
    }

    pub fn make_folder(path: &Path) -> io::Result<()> {
        match DirBuilder::new().mode(0o700).create(path) {
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => Ok(()),
            made => made,
        }
    }

    /// In one step, so a Host that dies here leaves the old file or the new one. Only for a file
    /// that one process writes at a time.
    pub fn replace(path: &Path, content: impl AsRef<[u8]>) -> io::Result<()> {
        let new = path.with_extension("new");
        match fs::remove_file(&new) {
            Err(error) if error.kind() != io::ErrorKind::NotFound => return Err(error),
            _ => {}
        }
        let mut options = OpenOptions::new();
        let mut file = options
            .write(true)
            .create_new(true)
            .mode(0o600)
            .open(&new)?;
        let written = (file.write_all(content.as_ref()))
            .and_then(|()| file.sync_all())
            .and_then(|()| fs::rename(&new, path));
        if written.is_err() {
            // On a full disk what was written so far would only take more of it.
            _ = fs::remove_file(new);
        }
        written
    }

    pub fn open_lock(path: &Path) -> io::Result<File> {
        let mut options = OpenOptions::new();
        options.read(true).write(true).create(true);
        options.truncate(false).mode(0o600);
        plainly(&mut options).open(path)
    }

    pub fn is_same(one: &Metadata, other: &Metadata) -> bool {
        (one.dev(), one.ino()) == (other.dev(), other.ino())
    }

    /// Nobody else may open it, and it belongs to whoever runs this program.
    pub fn check(path: &Path, about: &Metadata) -> io::Result<()> {
        if about.uid() != geteuid().as_raw() {
            return Err(super::refused(format!(
                "{} belongs to another person on this computer.",
                path.display()
            )));
        }
        if about.mode() & 0o077 != 0 {
            return Err(super::refused(format!(
                "Other people on this computer can open {}. Only you may. Look at who could \
                 have read it, then run: chmod {} {:?}",
                path.display(),
                if about.is_dir() { "700" } else { "600" },
                path
            )));
        }
        Ok(())
    }

    /// Orchard writes into it, so it must not be the file of somebody else too.
    pub fn has_one_name(path: &Path, about: &Metadata) -> io::Result<()> {
        if about.is_file() && about.nlink() == 1 {
            return Ok(());
        }
        Err(super::refused(format!(
            "{} is a file with another name too, or no file at all. Orchard writes into it, and that \
             would change the other one. Move it away once nothing of Orchard runs any more, and start \
             again.",
            path.display()
        )))
    }
}

/// Windows has another kind of permissions. Until Orchard can check those, it refuses to run.
#[cfg(not(unix))]
mod private {
    use std::{
        fs::{File, Metadata},
        io,
        path::Path,
    };

    pub fn make_folder(_: &Path) -> io::Result<()> {
        Err(super::refused(
            "Orchard cannot keep files private on this system yet.".into(),
        ))
    }

    pub fn replace(_: &Path, _: impl AsRef<[u8]>) -> io::Result<()> {
        make_folder(Path::new(""))
    }

    pub fn open_lock(path: &Path) -> io::Result<File> {
        File::create(path)
    }

    pub fn open_file(path: &Path) -> io::Result<File> {
        File::open(path)
    }

    pub fn is_same(_: &Metadata, _: &Metadata) -> bool {
        false
    }

    pub fn check(_: &Path, _: &Metadata) -> io::Result<()> {
        make_folder(Path::new(""))
    }

    pub fn has_one_name(_: &Path, _: &Metadata) -> io::Result<()> {
        make_folder(Path::new(""))
    }
}

#[cfg(all(test, unix))]
mod tests {
    use std::os::unix::fs::PermissionsExt;

    use super::*;

    fn mode(path: &Path, mode: u32) {
        fs::set_permissions(path, fs::Permissions::from_mode(mode)).unwrap();
    }

    #[test]
    fn a_write_that_fails_leaves_nothing() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("kept");
        fs::create_dir(&path).unwrap();
        assert!(replace(&path, "Words").is_err());
        assert_eq!(fs::read_dir(folder.path()).unwrap().count(), 1);
    }

    #[test]
    fn what_was_left_behind_is_held_until_it_is_let_go() {
        let folder = tempfile::tempdir().unwrap();
        mode(folder.path(), 0o700);
        let data = folder.path().join("data");
        let running = DataFolder::open(&data).unwrap();
        running.host_key().unwrap();
        assert!(hold_left_behind(folder.path()).is_none());
        drop(running);
        // A program that another test starts can have the lock for a moment.
        let until = Instant::now() + LEFT_BEHIND;
        let held = loop {
            match hold_left_behind(folder.path()) {
                None if Instant::now() < until => std::thread::sleep(Duration::from_millis(20)),
                held => break held,
            }
        };
        assert!(held.is_some());
        assert!(hold_left_behind(folder.path()).is_none());
        drop(held);
        DataFolder::open(&data).unwrap();
    }

    /// A copy made of links has the same files as the folder that it was made from.
    #[test]
    fn a_lock_that_is_another_file_too_is_left_as_it_is() {
        let dir = tempfile::tempdir().unwrap();
        let data = dir.path().join("data");
        drop(DataFolder::open(&data).unwrap());
        let (lock, other) = (data.join("programs.lock"), dir.path().join("other"));
        fs::write(&other, "Words").unwrap();
        mode(&other, 0o600);
        fs::remove_file(&lock).unwrap();
        fs::hard_link(&other, &lock).unwrap();
        let why = DataFolder::open(&data).unwrap_err().to_string();
        assert!(why.contains("another name too"), "{why}");
        assert_eq!(fs::read_to_string(other).unwrap(), "Words");
    }

    /// Otherwise it looks like an end after which nothing is left.
    #[test]
    fn a_folder_says_if_it_could_not_tell_its_programs_to_end() {
        let dir = tempfile::tempdir().unwrap();
        let mut data = DataFolder::open(&dir.path().join("data")).unwrap();
        data.programs = File::open(data.path().join("programs.lock")).unwrap();
        assert!(data.end_programs().is_err());
    }

    #[test]
    fn a_new_folder_is_private_and_has_one_host() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("deep/orchard");
        let held = DataFolder::open(&path).unwrap();
        let bits = fs::metadata(held.path()).unwrap().permissions().mode();
        assert_eq!(bits & 0o777, 0o700);
        let second = DataFolder::open(&path).unwrap_err().to_string();
        assert!(second.contains("already runs"), "{second}");
        drop(held);
        // Another test may start a program just now. Until that program runs, it is a copy of this
        // process and holds the lock too.
        let patience = Instant::now() + Duration::from_secs(10);
        while let Err(error) = DataFolder::open(&path) {
            assert!(Instant::now() < patience, "{error}");
            std::thread::sleep(Duration::from_millis(5));
        }
    }

    #[test]
    fn what_a_dead_host_left_for_a_moment_is_not_another_orchard() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("orchard");
        let held = DataFolder::open(&path).unwrap();
        std::thread::scope(|scope| {
            let next = scope.spawn(|| DataFolder::open(&path).map(drop));
            std::thread::sleep(Duration::from_millis(200));
            assert!(!next.is_finished(), "it gave up while the lock was held");
            drop(held);
            next.join().unwrap().unwrap();
        });
    }

    #[test]
    fn the_host_keeps_its_key_and_replaces_only_a_broken_one() {
        let dir = tempfile::tempdir().unwrap();
        let data = DataFolder::open(&dir.path().join("orchard")).unwrap();
        let first = data.host_key().unwrap();
        assert_eq!(data.host_key().unwrap().as_text(), first.as_text());
        let path = data.path().join("private/host.key");
        fs::write(&path, &first.as_text()[1..]).unwrap();
        let second = data.host_key().unwrap();
        assert_ne!(second.as_text(), first.as_text());
        assert_eq!(data.host_key().unwrap().as_text(), second.as_text());
        mode(&path, 0o644);
        assert!(data.host_key().is_err());
    }

    #[test]
    fn a_folder_others_can_open_is_refused_and_left_alone() {
        let dir = tempfile::tempdir().unwrap();
        for bits in [0o750, 0o705, 0o701] {
            mode(dir.path(), bits);
            let error = DataFolder::open(dir.path()).unwrap_err().to_string();
            assert!(error.contains("Other people"), "{error}");
            let now = fs::metadata(dir.path()).unwrap().permissions().mode();
            assert_eq!(now & 0o777, bits);
        }
    }

    #[test]
    fn a_folder_inside_a_repository_is_refused_even_through_a_link() {
        let dir = tempfile::tempdir().unwrap();
        let repository = dir.path().join("repository");
        fs::create_dir_all(repository.join(".git")).unwrap();
        fs::create_dir(repository.join("deep")).unwrap();
        let link = dir.path().join("link");
        std::os::unix::fs::symlink(repository.join("deep"), &link).unwrap();
        for path in [repository.join("deep/data"), link.join("data")] {
            let error = DataFolder::open(&path).unwrap_err().to_string();
            assert!(error.contains("inside the repository"), "{error}");
            assert!(!path.exists());
        }
    }

    #[test]
    fn a_new_key_never_goes_through_a_link_and_leaves_nothing_behind() {
        let dir = tempfile::tempdir().unwrap();
        let data = DataFolder::open(&dir.path().join("orchard")).unwrap();
        let folder = data.path().join("private");
        private_folder(&folder).unwrap();
        let elsewhere = dir.path().join("elsewhere");
        fs::write(&elsewhere, "mine").unwrap();
        for name in ["host.key", "host.new"] {
            std::os::unix::fs::symlink(&elsewhere, folder.join(name)).unwrap();
        }
        let key = data.host_key().unwrap();
        assert_eq!(fs::read_to_string(&elsewhere).unwrap(), "mine");
        assert_eq!(data.host_key().unwrap().as_text(), key.as_text());
        assert_eq!(fs::read_dir(&folder).unwrap().count(), 1);
    }

    #[test]
    fn a_temporary_folder_is_known_by_every_name() {
        let own = tempfile::tempdir().unwrap();
        let shared = tempfile::tempdir_in("/tmp").unwrap();
        assert!(temporary_around(own.path()).is_some());
        let shared = shared.path().canonicalize().unwrap();
        for place in [&*shared, &shared.join("not/there"), Path::new("/var/tmp")] {
            assert!(temporary_around(place).is_some(), "{place:?}");
        }
        for place in ["/", "/usr/bin", "/nowhere"] {
            assert_eq!(temporary_around(place.as_ref()), None, "{place}");
        }
        if cfg!(target_os = "macos") {
            let long = Path::new("/System/Volumes/Data").join(shared.strip_prefix("/").unwrap());
            assert_eq!(temporary_around(&long), Some("/tmp".into()));
            let folders = Path::new("/private/var/folders");
            assert!(temporary_around(folders).is_some());
        }
    }

    #[test]
    fn a_pipe_or_a_link_in_place_of_a_private_file_is_refused_at_once() {
        let dir = tempfile::tempdir().unwrap();
        mode(dir.path(), 0o700);
        let pipe = dir.path().join("pipe");
        let made = std::process::Command::new("mkfifo").arg(&pipe).status();
        assert!(made.unwrap().success());
        mode(&pipe, 0o600);
        let (tell, told) = std::sync::mpsc::channel();
        std::thread::spawn(move || tell.send(read_private(&pipe).is_err()));
        let refused = told.recv_timeout(std::time::Duration::from_secs(10));
        assert_eq!(refused, Ok(true));

        let (file, link) = (dir.path().join("file"), dir.path().join("link"));
        fs::write(&file, "secret").unwrap();
        mode(&file, 0o600);
        std::os::unix::fs::symlink(&file, &link).unwrap();
        assert!(read_private(&file).is_ok());
        assert!(read_private(&link).is_err());
    }

    #[test]
    fn a_folder_of_someone_else_is_not_ours() {
        let dir = tempfile::tempdir().unwrap();
        private_folder(&dir.path().join("mine")).unwrap();
        // The root folder belongs to the system.
        let why = private_folder(Path::new("/")).unwrap_err().to_string();
        assert!(why.contains("another person"), "{why}");
        mode(&dir.path().join("mine"), 0o755);
        assert!(private_folder(&dir.path().join("mine")).is_err());
    }

    #[test]
    fn a_private_file_needs_a_private_folder_too() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("run");
        fs::write(&path, "secret").unwrap();
        for (file, folder, ok) in [
            (0o600, 0o700, true),
            (0o644, 0o700, false),
            (0o600, 0o755, false),
        ] {
            mode(&path, file);
            mode(dir.path(), folder);
            assert_eq!(read_private(&path).is_ok(), ok, "{file:o} {folder:o}");
        }
    }
}
