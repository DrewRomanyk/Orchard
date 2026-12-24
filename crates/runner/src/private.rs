use std::{
    fs::{self, OpenOptions, Permissions},
    io::{self, Write},
    os::unix::fs::{DirBuilderExt, OpenOptionsExt, PermissionsExt},
    path::{Path, PathBuf},
};

use crate::{
    error::{Result, refused},
    git::Name,
};

/// Where a tool that writes a log of its own puts it, in the run's private folder.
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

    /// Writes the run's token where `orchard mcp` reads it. Give that program the path only.
    pub fn write_token(&self, token: &str) -> Result<PathBuf> {
        self.write("secret/token", token.as_bytes())
    }

    /// Everything about the run, token included. Call it once the worker is confirmed stopped.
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
        let mut file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .mode(0o600)
            .open(&new)?;
        file.write_all(bytes)?;
        // Or a power failure could leave the name with nothing in it.
        file.sync_all()?;
        fs::rename(&new, &path)?;
        Ok(path)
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
