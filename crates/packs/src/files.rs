//! Reads small files from a folder that somebody else may have written.

use std::{
    ffi::OsStr,
    fs,
    io::{self, Read},
    path::{Component, Path, PathBuf},
    sync::Arc,
};

use crate::{
    Invalid, is_unsafe, named,
    open::{self, Handle},
    quote,
};

/// Large enough for a long skill, small enough to hand to a worker.
const LONGEST: usize = 64 * 1024;

pub(crate) const MISSING: &str = "is missing";

/// What Git keeps for itself.
pub(crate) const GIT: &str = ".git";
/// Where the Finder of macOS writes how it shows a folder, whenever somebody opens one.
pub(crate) const FINDER: &str = ".DS_Store";

/// Whether it could name something that [`Folder::all`] leaves out, wherever that stands.
pub(crate) fn names_left_out(part: &str) -> bool {
    let part = part.to_ascii_lowercase();
    [GIT, FINDER]
        .iter()
        .any(|out| part.contains(&out.to_ascii_lowercase()))
}

/// The folder itself may be reached through a link, because the caller chose it. Nothing
/// read inside it may be one. It stays open, so everything comes from the same folder.
#[derive(Clone, Debug)]
pub(crate) struct Folder {
    path: PathBuf,
    root: Arc<Handle>,
}

impl Folder {
    pub fn open(path: &Path) -> Result<Self, Invalid> {
        let opened = fs::canonicalize(path).and_then(|path| {
            let root = Arc::new(open::root(&path)?);
            Ok(Self { path, root })
        });
        opened.map_err(|error| invalid(path, told(&error)))
    }

    /// A folder in this one, which stays open too. It must not be a link.
    pub fn inside(&self, name: &str) -> Result<Self, Invalid> {
        let root = Arc::new(self.reach(name, open::folder)?);
        let path = self.path.join(name);
        Ok(Self { path, root })
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    pub fn invalid(&self, inside: &str, why: impl Into<String>) -> Invalid {
        invalid(&self.path.join(inside), why)
    }

    /// The full path of a file that is regular and not behind a link right now. Whoever opens
    /// the path later has to trust the folder.
    pub fn file(&self, inside: &str) -> Result<PathBuf, Invalid> {
        self.reach(inside, open::file)?;
        Ok(self.path.join(inside))
    }

    /// Whether its owner may run this file.
    pub fn runs(&self, inside: &str) -> Result<bool, Invalid> {
        let about = self.reach(inside, open::file)?.metadata();
        let about = about.map_err(|error| self.invalid(inside, error.to_string()))?;
        #[cfg(unix)]
        return Ok(std::os::unix::fs::PermissionsExt::mode(&about.permissions()) & 0o100 != 0);
        #[cfg(not(unix))]
        Ok(about.is_file())
    }

    pub fn text(&self, inside: &str) -> Result<String, Invalid> {
        let file = self.reach(inside, open::file)?;
        let mut bytes = Vec::new();
        file.take(LONGEST as u64 + 1)
            .read_to_end(&mut bytes)
            .map_err(|error| self.invalid(inside, error.to_string()))?;
        if bytes.len() > LONGEST {
            return Err(self.invalid(inside, format!("is larger than {LONGEST} bytes")));
        }
        let text = String::from_utf8(bytes).map_err(|_| self.invalid(inside, "is not UTF-8"))?;
        let text = text.replace("\r\n", "\n");
        if text.contains(|c: char| is_unsafe(c) && c != '\n' && c != '\t') {
            return Err(self.invalid(
                inside,
                "has a control character, a hidden character or a direction mark",
            ));
        }
        Ok(text)
    }

    /// Whether something with this name is at the top, whatever it is.
    pub fn holds(&self, name: &str) -> Result<bool, Invalid> {
        let names = open::names(&self.root).map_err(|error| self.invalid("", told(&error)))?;
        Ok(names.iter().any(|one| one == name))
    }

    /// Every file with its place in here, in one order, as long as they are not too many or too
    /// large. A link is refused. Only [`GIT`] at the top and files called [`FINDER`] are left out.
    pub fn all(&self, most: usize, mut bytes: usize) -> Result<Vec<(PathBuf, Vec<u8>)>, Invalid> {
        let mut files = vec![];
        let mut folders = vec![(PathBuf::new(), self.root.clone())];
        while let Some((inside, folder)) = folders.pop() {
            let wrong =
                |place: &Path, error: io::Error| invalid(&self.path.join(place), told(&error));
            let mut names = open::names(&folder).map_err(|error| wrong(&inside, error))?;
            names.retain(|name| !inside.as_os_str().is_empty() || name != GIT);
            // Opening one looks through all names beside it, so too many would take long.
            let too_many = |more: usize| files.len() + folders.len() + more > most;
            if too_many(names.len()) {
                return Err(self.invalid("", format!("holds more than {most} files")));
            }
            for name in names {
                let place = inside.join(&name);
                if let Ok(next) = open::folder(&folder, &name) {
                    folders.push((place, Arc::new(next)));
                } else {
                    let mut found = vec![];
                    let file = open::file(&folder, &name).map_err(|error| wrong(&place, error))?;
                    if name == FINDER {
                        continue;
                    }
                    let read = file.take(bytes as u64 + 1).read_to_end(&mut found);
                    read.map_err(|error| wrong(&place, error))?;
                    let left = bytes.checked_sub(found.len());
                    bytes =
                        left.ok_or_else(|| self.invalid("", "holds too much to look through"))?;
                    files.push((place, found));
                }
            }
        }
        files.sort();
        Ok(files)
    }

    /// Refuse a file the caller would otherwise drop without a word. Hidden files are ignored.
    pub fn holds_only(&self, inside: &str, names: &[&str]) -> Result<(), Invalid> {
        let folder = self.reach(inside, open::folder)?;
        let found = open::names(&folder).map_err(|e| self.invalid(inside, e.to_string()))?;
        for name in found {
            let name = name.to_string_lossy();
            if !name.starts_with('.') && !names.contains(&&*name) {
                let why = {
                    let name = named(&name, ".");
                    format!(
                        "may hold only {}, and there is also something else{name}",
                        names.join(" and ")
                    )
                };
                return Err(self.invalid(inside, why));
            }
        }
        Ok(())
    }

    /// Go down one folder at a time and open the last name with `last`.
    fn reach<T>(
        &self,
        inside: &str,
        last: impl Fn(&Handle, &OsStr) -> io::Result<T>,
    ) -> Result<T, Invalid> {
        let outside = || {
            self.invalid(
                "",
                format!("{} must stay inside the folder", quote(inside, "./")),
            )
        };
        let steps = Path::new(inside).components().map(|step| match step {
            Component::Normal(name) => Ok(name),
            _ => Err(outside()),
        });
        let steps = steps.collect::<Result<Vec<_>, _>>()?;
        let (name, folders) = steps.split_last().ok_or_else(outside)?;
        let mut parent = self.root.clone();
        let mut path = self.path.clone();
        for folder in folders {
            path.push(folder);
            let next = open::folder(&parent, folder).map_err(|error| match error.kind() {
                // What was wanted helps more than the name of a folder above it.
                io::ErrorKind::NotFound => self.invalid(inside, MISSING),
                _ => invalid(&path, told(&error)),
            });
            parent = Arc::new(next?);
        }
        path.push(name);
        last(&parent, name).map_err(|error| invalid(&path, told(&error)))
    }
}

/// The system's own words name a number, which helps nobody who forgot a file.
fn told(error: &io::Error) -> String {
    match error.kind() {
        io::ErrorKind::NotFound => MISSING.into(),
        _ => error.to_string(),
    }
}

fn invalid(path: &Path, why: impl Into<String>) -> Invalid {
    Invalid::new(path, &why.into())
}
