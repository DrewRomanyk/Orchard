//! Reads small files from a folder that somebody else may have written.

use std::{
    fs::{self, File},
    io::Read,
    path::{Component, Path, PathBuf},
};

use crate::Invalid;

/// Large enough for a long skill, small enough to hand to a worker.
const LONGEST: u64 = 64 * 1024;

/// The folder itself may be reached through a link, because the caller chose it. Nothing
/// inside it may be one.
#[derive(Clone, Debug)]
pub(crate) struct Folder(PathBuf);

impl Folder {
    pub fn open(path: &Path) -> Result<Self, Invalid> {
        let real = fs::canonicalize(path).map_err(|error| invalid(path, error.to_string()))?;
        if real.is_dir() {
            Ok(Self(real))
        } else {
            Err(invalid(path, "is not a folder"))
        }
    }

    pub fn path(&self) -> &Path {
        &self.0
    }

    pub fn invalid(&self, inside: &str, why: impl Into<String>) -> Invalid {
        invalid(&self.0.join(inside), why)
    }

    /// The full path of a regular file, checked one step at a time.
    pub fn file(&self, inside: &str) -> Result<PathBuf, Invalid> {
        let path = self.walk(inside)?;
        if path.is_file() {
            Ok(path)
        } else {
            Err(invalid(&path, "is not a regular file"))
        }
    }

    pub fn text(&self, inside: &str) -> Result<String, Invalid> {
        let path = self.file(inside)?;
        let failed = |error: std::io::Error| invalid(&path, error.to_string());
        let mut text = String::new();
        let file = File::open(&path).map_err(failed)?;
        file.take(LONGEST + 1)
            .read_to_string(&mut text)
            .map_err(failed)?;
        if text.len() as u64 > LONGEST {
            return Err(invalid(&path, format!("is larger than {LONGEST} bytes")));
        }
        let text = text.replace("\r\n", "\n");
        if text.contains(|c: char| c.is_control() && c != '\n' && c != '\t') {
            return Err(invalid(&path, "has a control character"));
        }
        Ok(text)
    }

    /// Refuse a file the caller would otherwise drop without a word. Hidden files are ignored.
    pub fn holds_only(&self, inside: &str, names: &[&str]) -> Result<(), Invalid> {
        let folder = self.walk(inside)?;
        let failed = |error: std::io::Error| invalid(&folder, error.to_string());
        for entry in fs::read_dir(&folder).map_err(failed)? {
            let name = entry.map_err(failed)?.file_name();
            let name = name.to_string_lossy();
            if !name.starts_with('.') && !names.contains(&&*name) {
                let why = format!("may hold only {}, not {name:?}", names.join(" and "));
                return Err(invalid(&folder, why));
            }
        }
        Ok(())
    }

    fn walk(&self, inside: &str) -> Result<PathBuf, Invalid> {
        let mut path = self.0.clone();
        for step in Path::new(inside).components() {
            let Component::Normal(step) = step else {
                return Err(self.invalid("", format!("{inside:?} must stay inside the folder")));
            };
            path.push(step);
            let found = fs::symlink_metadata(&path);
            let found = found.map_err(|error| invalid(&path, error.to_string()))?;
            if found.file_type().is_symlink() {
                return Err(invalid(&path, "is a link, which is not allowed here"));
            }
        }
        Ok(path)
    }
}

fn invalid(path: &Path, why: impl Into<String>) -> Invalid {
    Invalid {
        path: path.into(),
        why: why.into(),
    }
}
