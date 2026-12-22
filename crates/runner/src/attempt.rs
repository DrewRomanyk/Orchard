use std::{
    fs,
    os::unix::fs::DirBuilderExt,
    path::{Path, PathBuf},
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use crate::{
    error::{Result, failed, refused},
    git::{remove, unique},
    group::{Stopped, Table, stop_recorded},
    leash::{Record, boot},
};

/// The folders of one try of one check. No other try ever gets the same ones, so nothing that an
/// earlier check left behind, on disk or running, can reach them.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Attempt {
    folder: PathBuf,
}

impl Attempt {
    /// `root` holds all tries, and is not in Orchard's private folder.
    pub fn make(root: &Path) -> Result<Self> {
        if !root.is_absolute() {
            return refused("The folder for checks needs an absolute path");
        }
        let private = |path: &Path| fs::DirBuilder::new().mode(0o700).create(path);
        fs::create_dir_all(root)?;
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default();
        let name = format!("{:x}-{}", now.as_nanos(), unique());
        let folder = root.canonicalize()?.join(name);
        private(&folder)?;
        let attempt = Self { folder };
        private(&attempt.scratch())?;
        private(&attempt.output())?;
        Ok(attempt)
    }

    /// Every try whose folder is still there. After a restart, call [`Attempt::stop`] and then
    /// [`Attempt::remove`] on each before any check starts.
    pub fn left(root: &Path) -> Result<Vec<Self>> {
        if fs::symlink_metadata(root).is_err() {
            return Ok(Vec::new());
        }
        let root = root.canonicalize()?;
        let mut left = Vec::new();
        for entry in fs::read_dir(root)? {
            left.push(Self {
                folder: entry?.path(),
            });
        }
        Ok(left)
    }

    /// Where [`crate::Project::copy`] puts the commit. Not made yet.
    pub fn copy(&self) -> PathBuf {
        self.folder.join("copy")
    }

    pub fn scratch(&self) -> PathBuf {
        self.folder.join("scratch")
    }

    pub fn output(&self) -> PathBuf {
        self.folder.join("output")
    }

    /// Stops what the record names, after a restart or when the leash was ended by force. Confirmed
    /// means that the leash finished its work, or that the computer started again since. Without
    /// that, `left` can be empty and still something hidden may run. It then has no folder left
    /// to write to once this one is removed, and no network. Only its result is worth nothing.
    pub fn stop(&self, grace: Duration) -> Result<Stopped> {
        let gone = Stopped {
            confirmed: true,
            left: Vec::new(),
            known: Vec::new(),
        };
        let bytes = match fs::read(self.record()) {
            Ok(bytes) => bytes,
            // The leash writes it before it starts anything.
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                return Ok(gone);
            }
            Err(error) => return Err(error.into()),
        };
        match serde_json::from_slice::<Record>(&bytes) {
            Ok(record) if record.boot != boot(&Table::read()?) => Ok(gone),
            Ok(record) => {
                let stopped = stop_recorded(&record.leash, &record.seen, grace)?;
                // The leash may have finished while we asked it to stop.
                let clean = fs::read(self.record())
                    .ok()
                    .and_then(|bytes| serde_json::from_slice::<Record>(&bytes).ok())
                    .is_some_and(|record| record.clean);
                Ok(Stopped {
                    confirmed: stopped.confirmed && clean,
                    ..stopped
                })
            }
            Err(_) => failed("The record of a check's processes cannot be read"),
        }
    }

    /// Removes the folders, whatever a check left in them. No link in them is followed.
    pub fn remove(self) -> Result<()> {
        remove(&self.folder)
    }

    /// Beside the folders a check may write to, so it cannot change it.
    pub(crate) fn record(&self) -> PathBuf {
        self.folder.join("processes")
    }
}
