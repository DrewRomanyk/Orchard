//! What a tool keeps of what its agent and the model said, so that a later run can go on with it.
//! See "Going on with a conversation" in the README.

use std::{
    ffi::OsStr,
    fs,
    io::{self, ErrorKind},
    os::unix::fs::DirBuilderExt,
    path::{Path, PathBuf},
};

use crate::{
    error::{Result, refused},
    private::only_owner,
};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Conversation {
    /// The tool's own ID for it. For one that begins, the ID that it gets if the tool takes one.
    pub id: Option<String>,
    /// This run goes on with it. Otherwise it begins here.
    pub goes_on: bool,
    /// Orchard's private folder for it. A tool that runs without the owner's sign-in has all of its own
    /// there. With that sign-in the tool keeps it where it keeps the owner's, because it looks for both
    /// in one place.
    pub home: PathBuf,
}

impl Conversation {
    /// Closed to everybody but the owner's account, also if it was there. `private` is the real path of
    /// Orchard's private folder, which every tool's sandbox keeps closed.
    pub(super) fn open_home(&self, private: &Path) -> Result<PathBuf> {
        let made = fs::DirBuilder::new()
            .recursive(true)
            .mode(0o700)
            .create(&self.home);
        made?;
        only_owner(&self.home)?;
        let home = self.home.canonicalize()?;
        if !home.starts_with(private) || home == private {
            return refused("A conversation is kept in Orchard's private folder only");
        }
        Ok(home)
    }

    /// `None` if it begins, or the ID with which it goes on.
    pub(super) fn earlier(&self) -> Result<Option<&str>> {
        match (self.goes_on, self.id.as_deref()) {
            (false, _) => Ok(None),
            (true, Some(id)) if is_an_id(id) => Ok(Some(id)),
            (true, _) => refused("Orchard does not know which conversation to go on with"),
        }
    }
}

/// Claude Code and Codex use UUIDs. The ID stands in arguments and in names of files that are removed,
/// so nothing else is taken for one.
pub fn is_an_id(text: &str) -> bool {
    let groups: Vec<_> = text.split('-').map(str::len).collect();
    let digits = |b: u8| b.is_ascii_digit() || (b'a'..=b'f').contains(&b) || b == b'-';
    groups == [8, 4, 4, 4, 12] && text.bytes().all(digits)
}

/// Removes whatever carries this ID in its name, directly in one of the `folders` below `root` or in
/// a folder of theirs. What is gone already counts as removed.
pub(super) fn remove_named(root: &Path, folders: &[&str], id: &str) -> Result<()> {
    if !is_an_id(id) {
        return refused("That is not the ID of a conversation");
    }
    for folder in folders {
        for entry in entries(&root.join(folder))? {
            if names_it(entry.file_name().as_os_str(), id) {
                remove(&entry.path())?;
            } else if entry.file_type()?.is_dir() {
                for inner in entries(&entry.path())? {
                    if names_it(inner.file_name().as_os_str(), id) {
                        remove(&inner.path())?;
                    }
                }
            }
        }
    }
    Ok(())
}

fn names_it(name: &OsStr, id: &str) -> bool {
    let rest = name.to_str().and_then(|name| name.strip_prefix(id));
    rest.is_some_and(|rest| !rest.starts_with(|c: char| c.is_ascii_alphanumeric()))
}

fn entries(folder: &Path) -> io::Result<Vec<fs::DirEntry>> {
    match fs::read_dir(folder) {
        Err(error) if matches!(error.kind(), ErrorKind::NotFound | ErrorKind::NotADirectory) => {
            Ok(Vec::new())
        }
        entries => entries?.collect(),
    }
}

fn remove(path: &Path) -> io::Result<()> {
    let is_folder = fs::symlink_metadata(path).is_ok_and(|it| it.is_dir());
    let gone = match is_folder {
        true => fs::remove_dir_all(path),
        false => fs::remove_file(path),
    };
    match gone {
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(()),
        gone => gone,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const ONE: &str = "01a2b649-3cbd-7de3-a7c6-85fb93b15862";
    const OTHER: &str = "01a2b649-3cbd-7de3-a7c6-85fb93b15863";

    #[test]
    fn only_a_uuid_is_an_id() {
        assert!(is_an_id(ONE));
        for other in [
            "",
            "--last",
            "../../etc",
            "01A2B649-3CBD-7DE3-A7C6-85FB93B15862",
            "01a2b649-3cbd-7de3-a7c6-85fb93b1586",
            "01a2b649-3cbd-7de3-a7c6-85fb93b15862\n",
            "01a2b6493cbd7de3a7c685fb93b15862",
        ] {
            assert!(!is_an_id(other), "{other:?}");
        }
    }

    #[test]
    fn everything_of_one_conversation_goes_and_nothing_of_another() {
        let dir = tempfile::tempdir().unwrap();
        let make = |path: String| {
            let path = dir.path().join(path);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(&path, "x").unwrap();
            path
        };
        let own = [
            make(format!("projects/a/{ONE}.jsonl")),
            make(format!("projects/a/{ONE}/tool-results/1.txt")),
            make(format!("todos/{ONE}-agent.json")),
        ];
        let others = [
            make(format!("projects/a/{OTHER}.jsonl")),
            make(format!("projects/b/x-{ONE}.jsonl")),
            make(format!("todos/{ONE}2.json")),
            make(format!("elsewhere/{ONE}.jsonl")),
        ];
        let folders = ["projects", "todos", "missing"];
        // The second time there is nothing left of it.
        for _ in 0..2 {
            remove_named(dir.path(), &folders, ONE).unwrap();
            assert!(own.iter().all(|path| !path.exists()));
            assert!(others.iter().all(|path| path.exists()));
        }
        assert!(remove_named(dir.path(), &folders, "").is_err());
        assert!(others.iter().all(|path| path.exists()));
    }
}
