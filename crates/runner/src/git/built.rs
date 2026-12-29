//! What a project ignores in the folder of a run that is over, such as what was built there.

use std::{ffi::OsStr, os::unix::ffi::OsStrExt, path::Path};

use rustix::{
    fs::{AtFlags, Mode, fchmod, unlinkat},
    io::Errno,
};

use super::{
    Commit, Project,
    files::{Root, entries, prefixes, split},
};
use crate::error::Result;

/// No save holds it, but the project does not ignore it either.
const TO_SHOW: &[u8] = b".orchard-proof/";

impl Project {
    /// Removes the files that the `.gitignore` files in there keep out of every save. Only once nothing
    /// of the run is left, and before its edits are kept: these files can have all the room that the
    /// edits need. A repository inside is not this project's, so all of it stays. Writes nothing, so a
    /// full disk does not hinder it, and repeating it after a crash is harmless.
    pub fn drop_ignored(&self, folder: &Path, last: &Commit) -> Result<()> {
        let mut root = Root::open(folder)?;
        let saved = self.entries(last)?;
        // Nobody makes this index, because that would need room. So git lists saved files here too.
        let index = self.scratch("index");
        let (listed, _) = self.list(folder, &index, &["--others", "--ignored"])?;
        for path in split(&listed) {
            let is_saved = prefixes(path).any(|part| saved.contains_key(part));
            if !is_saved && !path.starts_with(TO_SHOW) && !path.ends_with(b"/") {
                // One that cannot go is in the way of nobody but the room that it takes.
                let _ = root.drop_file(Path::new(OsStr::from_bytes(path)));
            }
        }
        Ok(())
    }
}

impl Root {
    fn drop_file(&mut self, path: &Path) -> std::result::Result<(), Errno> {
        for folder in path.ancestors().skip(1) {
            if !folder.as_os_str().is_empty() && self.holds_git(folder)? {
                return Ok(());
            }
        }
        let name = path.file_name().ok_or(Errno::NOENT)?;
        let parent = self.parent(path)?;
        match unlinkat(parent, name, AtFlags::empty()) {
            // Such as in a cache of Go, which closes its folders.
            Err(Errno::ACCESS) => {
                fchmod(parent, Mode::RWXU)?;
                unlinkat(parent, name, AtFlags::empty())
            }
            gone => gone,
        }
    }

    /// Whatever git thinks of it: one that is damaged can still have the only copy of something.
    fn holds_git(&mut self, folder: &Path) -> std::result::Result<bool, Errno> {
        if let Some(known) = self.holds_git.get(folder) {
            return Ok(*known);
        }
        let names = entries(self.parent(&folder.join(".git"))?)?;
        // Linux tells `.GIT` from it, and a Mac takes both for the same.
        let holds = names.iter().any(|name| name.eq_ignore_ascii_case(b".git"));
        self.holds_git.insert(folder.into(), holds);
        Ok(holds)
    }
}
