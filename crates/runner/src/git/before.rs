//! The folder for a review of somebody else's commit. A coding tool follows some files by itself, so
//! the reviewer gets those as they were before that commit, and never its author's.

use std::collections::{BTreeMap, HashMap, VecDeque};

use super::{
    Commit, Project,
    files::{Entry, line, prefixes, shown},
};
use crate::{adapter::steers, error::Result};

const LINK: &str = "120000";
const SUBMODULE: &str = "160000";

/// So many links git itself follows on the way to one file at most.
const MOST_LINKS: usize = 40;

type Entries = HashMap<Vec<u8>, Entry>;

impl Project {
    /// The commit with every file that steers a tool as `base` has it, and none where that has none.
    /// It is a commit of its own on top of the reviewed one, always the same for the same two, and
    /// nothing may be saved from it. The reviewed one itself if nothing had to change.
    ///
    /// Call it only for a commit that [`Project::read_pull_request`] looked at, because it lists all
    /// files.
    pub fn as_before(&self, commit: &Commit, base: &Commit) -> Result<Commit> {
        let (now, then) = (self.entries(commit)?, self.entries(base)?);
        let steering = |path: &&Vec<u8>| steers(&shown(path));
        let mut lines = Vec::new();
        let none = "0".repeat(commit.as_str().len());
        for path in now.keys().filter(steering) {
            line(&mut lines, "0", &none, path);
        }
        let mut old = Old {
            project: self,
            entries: &then,
            links: HashMap::new(),
        };
        let mut placed = BTreeMap::new();
        for path in then.keys().filter(steering) {
            old.place(path, &mut placed)?;
        }
        for (path, entry) in placed {
            // The commit made a file or a link of a folder on the way. That stays, or the reviewer
            // would miss it.
            let taken = |above: &[u8]| above != path && now.contains_key(above);
            let above = prefixes(&path).any(|above| taken(above) && !steers(&shown(above)));
            if !above {
                line(&mut lines, &entry.mode, &entry.id, &path);
            }
        }
        let index = self.scratch("index");
        let made = self.with_lines(&index, commit, &lines);
        let _ = std::fs::remove_file(&index);
        let tree = made?;
        if tree == self.tree(commit)? {
            return Ok(commit.clone());
        }
        let id = self
            .dated("@0 +0000")
            .args(["commit-tree", &tree, "-p", commit.as_str()])
            .word(
                b"Not part of the pull request: files that steer a tool, as they were before\n",
            )?;
        Commit::parse(&id)
    }

    fn with_lines(&self, index: &std::path::Path, commit: &Commit, lines: &[u8]) -> Result<String> {
        self.indexed(index)
            .args(["read-tree", commit.as_str()])
            .run(b"")?;
        self.indexed(index)
            .args(["update-index", "-z", "--index-info"])
            .run(lines)?;
        self.indexed(index).args(["write-tree"]).word(b"")
    }
}

/// All files before the reviewed commit.
struct Old<'a> {
    project: &'a Project,
    entries: &'a Entries,
    /// What each link says that was read so far.
    links: HashMap<String, Vec<u8>>,
}

impl<'a> Old<'a> {
    /// Puts what is at this path into `placed`. A link would lead to what the reviewed commit made
    /// of its target, so the old content of the target takes its place.
    fn place(&mut self, path: &[u8], placed: &mut BTreeMap<Vec<u8>, &'a Entry>) -> Result<()> {
        let entries = self.entries;
        let Some(entry) = entries.get(path) else {
            return Ok(());
        };
        if entry.mode == SUBMODULE {
            return Ok(());
        }
        if entry.mode != LINK {
            placed.insert(path.to_vec(), entry);
            return Ok(());
        }
        let Some(target) = self.follow(path)? else {
            return Ok(());
        };
        if let Some(entry) = entries.get(&target) {
            if entry.mode != SUBMODULE {
                placed.insert(path.to_vec(), entry);
            }
            return Ok(());
        }
        let folder = [&target[..], b"/"].concat();
        for (below, entry) in entries {
            let Some(rest) = below.strip_prefix(&folder[..]) else {
                continue;
            };
            let entry = match &*entry.mode {
                SUBMODULE => None,
                // Only one that leads to a file, or a link to a folder above would never end.
                LINK => self.follow(below)?.and_then(|at| entries.get(&at)),
                _ => Some(entry),
            };
            if let Some(entry) = entry.filter(|entry| entry.mode != SUBMODULE) {
                placed.insert([path, b"/", rest].concat(), entry);
            }
        }
        Ok(())
    }

    /// Where a path leads without any link on the way. `None` if that is outside of the project, all
    /// of the project, or goes round in circles.
    fn follow(&mut self, path: &[u8]) -> Result<Option<Vec<u8>>> {
        let parts = |path: &[u8]| -> Vec<Vec<u8>> {
            path.split(|b| *b == b'/').map(<[u8]>::to_vec).collect()
        };
        let mut left = VecDeque::from(parts(path));
        let mut at: Vec<Vec<u8>> = Vec::new();
        let mut links = 0;
        while let Some(part) = left.pop_front() {
            match &part[..] {
                b"" | b"." => continue,
                b".." => {
                    if at.pop().is_none() {
                        return Ok(None);
                    }
                    continue;
                }
                _ => at.push(part),
            }
            let entry = self.entries.get(&at.join(&b'/'));
            let Some(entry) = entry.filter(|entry| entry.mode == LINK) else {
                continue;
            };
            links += 1;
            let says = self.says(&entry.id)?;
            if links > MOST_LINKS || says.starts_with(b"/") {
                return Ok(None);
            }
            at.pop();
            for part in parts(&says).into_iter().rev() {
                left.push_front(part);
            }
        }
        Ok((!at.is_empty()).then(|| at.join(&b'/')))
    }

    fn says(&mut self, link: &str) -> Result<Vec<u8>> {
        if let Some(says) = self.links.get(link) {
            return Ok(says.clone());
        }
        let blob = self.project.git().args(["cat-file", "blob", link]);
        let says = blob.run(b"")?;
        self.links.insert(link.into(), says.clone());
        Ok(says)
    }
}
