use std::{
    fs::{self, OpenOptions, Permissions},
    io::{self, Write},
    os::unix::fs::{DirBuilderExt, OpenOptionsExt, PermissionsExt},
    path::{Path, PathBuf},
};

use crate::{
    error::{Result, refused},
    git::{Name, unique},
};

/// In the run's private folder.
pub const TOOL_LOG: &str = "tool.log";

/// The Host's private files for one run. Only the owner's account can open it, and every tool's
/// sandbox is told to keep its commands out.
#[derive(Debug, Clone)]
pub struct RunFolder {
    dir: PathBuf,
}

impl RunFolder {
    /// `root` is Orchard's private folder. Opening the same run again gives the same folder.
    pub fn open(root: &Path, run: &Name) -> Result<Self> {
        if !root.is_absolute() {
            return refused("The private folder needs an absolute path");
        }
        fs::create_dir_all(root)?;
        only_owner(root)?;
        let dir = root.canonicalize()?.join(run.as_str());
        folder(&dir)?;
        folder(&dir.join("secret"))?;
        Ok(Self { dir })
    }

    pub fn path(&self) -> &Path {
        &self.dir
    }

    /// Where the guard writes down that something may still run. Give it to
    /// [`crate::Waiting::start`], and after a restart to [`crate::stop_guarded`].
    pub fn guard_record(&self) -> PathBuf {
        self.dir.join("guard")
    }

    /// Give `orchard mcp` the path only.
    pub fn write_token(&self, token: &str) -> Result<PathBuf> {
        self.write("secret/token", token.as_bytes())
    }

    /// For a run in a closed room, which sees the whole folder. So nothing else is in there.
    pub fn write_token_for_room(&self, token: &str) -> Result<PathBuf> {
        self.folder("for-room")?;
        self.write("for-room/token", token.as_bytes())
    }

    pub(crate) fn has_token_for_room(&self) -> Result<bool> {
        Ok(self.dir.join("for-room/token").try_exists()?)
    }

    /// Token included. Call it once the worker is confirmed stopped.
    pub fn remove(self) -> Result<()> {
        Ok(fs::remove_dir_all(self.dir)?)
    }

    pub(crate) fn folder(&self, name: &str) -> Result<PathBuf> {
        let path = self.dir.join(name);
        folder(&path)?;
        Ok(path)
    }

    /// Replaces the file whole, readable by the owner's account only from its first byte.
    pub(crate) fn write(&self, name: &str, bytes: &[u8]) -> Result<PathBuf> {
        let path = self.dir.join(name);
        let new = path.with_extension("new");
        match fs::remove_file(&new) {
            Err(error) if error.kind() != io::ErrorKind::NotFound => return Err(error.into()),
            _ => {}
        }
        OpenOptions::new()
            .write(true)
            .create_new(true)
            .mode(0o600)
            .open(&new)?
            .write_all(bytes)?;
        fs::rename(&new, &path)?;
        Ok(path)
    }

    /// A pipe for what the Host says to the tool while that works. The one of an earlier try goes.
    pub(crate) fn pipe(&self) -> Result<PathBuf> {
        let path = self.dir.join("words");
        match fs::remove_file(&path) {
            Err(error) if error.kind() != io::ErrorKind::NotFound => return Err(error.into()),
            _ => {}
        }
        let only_owner = rustix::fs::Mode::RUSR | rustix::fs::Mode::WUSR;
        rustix::fs::mkfifoat(rustix::fs::CWD, &path, only_owner).map_err(io::Error::from)?;
        Ok(path)
    }

    /// Makes the file whole, also for after a power failure. `false` if there is one already, which
    /// stays as it is, also if two try this at once.
    pub(crate) fn create(&self, name: &str, bytes: &[u8]) -> Result<bool> {
        let path = self.dir.join(name);
        let new = path.with_extension(unique());
        let mut file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .mode(0o600)
            .open(&new)?;
        let made = file
            .write_all(bytes)
            .and_then(|()| file.sync_all())
            .and_then(|()| fs::hard_link(&new, &path));
        fs::remove_file(&new)?;
        match made {
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => Ok(false),
            made => {
                made?;
                sync_folder_of(&path)?;
                Ok(true)
            }
        }
    }
}

/// Without this a power failure can take back the name of a new file.
pub(crate) fn sync_folder_of(path: &Path) -> io::Result<()> {
    match path.parent() {
        Some(folder) => fs::File::open(folder)?.sync_all(),
        None => Ok(()),
    }
}

fn folder(path: &Path) -> io::Result<()> {
    match fs::DirBuilder::new().mode(0o700).create(path) {
        Err(error) if error.kind() == io::ErrorKind::AlreadyExists => only_owner(path),
        made => made,
    }
}

pub(crate) fn only_owner(path: &Path) -> io::Result<()> {
    fs::set_permissions(path, Permissions::from_mode(0o700))
}
