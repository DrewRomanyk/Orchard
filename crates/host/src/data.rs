//! The private folder that holds everything Orchard keeps.

use std::{
    env,
    fs::{self, File},
    io::{self, Read},
    path::{Path, PathBuf},
};

use crate::HostKey;

/// The data folder, held by this process alone for as long as this value lives.
#[derive(Debug)]
pub struct DataFolder {
    path: PathBuf,
    _lock: File,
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
        let lock = private::open_lock(&path.join("host.lock"))?;
        private::check(&path, &fs::metadata(&path)?, &lock.metadata()?)?;
        lock.try_lock().map_err(|error| match error {
            fs::TryLockError::WouldBlock => refused(format!(
                "Another Orchard already runs with {}.",
                path.display()
            )),
            fs::TryLockError::Error(error) => error,
        })?;
        Ok(Self { path, _lock: lock })
    }

    /// The Host's secret from earlier, or a new one. A broken file is replaced: only runs that
    /// are over could still ask for it.
    ///
    /// It lies where no sandbox lets a worker or a check read.
    pub fn host_key(&self) -> io::Result<HostKey> {
        let folder = self.path.join("private");
        private::make_folder(&folder)?;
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

    pub fn path(&self) -> &Path {
        &self.path
    }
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

fn refused(why: String) -> io::Error {
    io::Error::new(io::ErrorKind::PermissionDenied, why)
}

/// Read a small file that only its owner can open, in a folder only its owner can open.
pub(crate) fn read_private(path: &Path) -> io::Result<String> {
    let folder = path.canonicalize()?;
    let folder = folder.parent().unwrap_or(Path::new("/"));
    let file = File::open(path)?;
    let about = file.metadata()?;
    if !about.is_file() {
        return Err(refused("it is not a file".into()));
    }
    private::check(path, &about, &about)?;
    private::check(folder, &fs::metadata(folder)?, &about)?;
    let mut text = String::new();
    file.take(64 * 1024).read_to_string(&mut text)?;
    Ok(text)
}

#[cfg(unix)]
mod private {
    use std::{
        fs::{DirBuilder, File, Metadata, OpenOptions},
        io::{self, Write},
        os::unix::fs::{DirBuilderExt, MetadataExt, OpenOptionsExt},
        path::Path,
    };

    pub fn make_folder(path: &Path) -> io::Result<()> {
        match DirBuilder::new().mode(0o700).create(path) {
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => Ok(()),
            made => made,
        }
    }

    pub fn replace(path: &Path, text: &str) -> io::Result<()> {
        let mut options = OpenOptions::new();
        options.write(true).create(true).truncate(true).mode(0o600);
        options.open(path)?.write_all(text.as_bytes())
    }

    pub fn open_lock(path: &Path) -> io::Result<File> {
        let mut options = OpenOptions::new();
        options.write(true).create(true).truncate(false).mode(0o600);
        options.open(path)
    }

    /// Nobody else may open it, and it belongs to whoever owns `own`.
    pub fn check(path: &Path, about: &Metadata, own: &Metadata) -> io::Result<()> {
        if about.mode() & 0o077 != 0 || about.uid() != own.uid() {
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

    pub fn replace(_: &Path, _: &str) -> io::Result<()> {
        make_folder(Path::new(""))
    }

    pub fn open_lock(path: &Path) -> io::Result<File> {
        File::create(path)
    }

    pub fn check(_: &Path, _: &Metadata, _: &Metadata) -> io::Result<()> {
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
    fn a_new_folder_is_private_and_has_one_host() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("deep/orchard");
        let held = DataFolder::open(&path).unwrap();
        let bits = fs::metadata(held.path()).unwrap().permissions().mode();
        assert_eq!(bits & 0o777, 0o700);
        let second = DataFolder::open(&path).unwrap_err().to_string();
        assert!(second.contains("already runs"), "{second}");
        drop(held);
        DataFolder::open(&path).unwrap();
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
