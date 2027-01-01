use std::{
    io::{BufRead, BufReader},
    process::Stdio,
};

use super::{Commit, Project, files::shown};
use crate::{
    error::{Result, failed},
    group::spawning,
};

/// Of all others only the names are listed.
const FILES: usize = 500;
const PATCH: usize = 64 * 1024;
const PATCHES: usize = 2 * 1024 * 1024;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FileChange {
    pub path: String,
    pub added: usize,
    pub removed: usize,
    /// Unified. `None` when the file is binary, or too large to show.
    pub patch: Option<String>,
    /// Set if that is news. A binary file has no other place that says it.
    pub becomes: Option<Becomes>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Becomes {
    Program,
    Ordinary,
    Link,
}

impl Becomes {
    /// Git lists a change as `:100644 100755 …`, with zeros for a file that is not there.
    fn of(kind: &[u8]) -> Option<Self> {
        let kind = String::from_utf8_lossy(kind);
        let (old, rest) = kind.strip_prefix(':')?.split_once(' ')?;
        let new = rest.split(' ').next()?;
        match new {
            _ if new == old => None,
            "100755" => Some(Self::Program),
            "120000" => Some(Self::Link),
            "100644" if old != "000000" => Some(Self::Ordinary),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Special {
    Program,
    Link,
    Submodule,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Changes {
    /// Executable files, links and submodules on either side of the change.
    pub special: Vec<(String, Special)>,
    /// At most 500, in path order.
    pub files: Vec<FileChange>,
    /// Without what changed in them.
    pub more: Vec<ChangedName>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ChangedName {
    pub path: String,
    pub added: usize,
    pub removed: usize,
    pub becomes: Option<Becomes>,
}

struct Listed {
    path: String,
    /// `None` for a binary file.
    counts: Option<(usize, usize)>,
    parts: usize,
    becomes: Option<Becomes>,
}

impl From<Listed> for ChangedName {
    fn from(file: Listed) -> Self {
        let (added, removed) = file.counts.unwrap_or((0, 0));
        Self {
            path: file.path,
            added,
            removed,
            becomes: file.becomes,
        }
    }
}

impl Project {
    /// All paths as bytes, modes and full object IDs on both sides. The
    /// preview can omit binary files or clip patches, so it cannot identify
    /// the difference that the owner approved.
    pub fn own_difference(&self, from: &Commit, to: &Commit) -> Result<String> {
        use sha2::{Digest, Sha256};
        if !self.is_ancestor(from, to)? {
            return failed("The comparison does not start in the history of this change");
        }
        let files = self
            .diff(
                &["--raw", "-z", "--no-abbrev", "--ignore-submodules=none"],
                from,
                to,
            )
            .run(b"")?;
        Ok(format!("{:x}", Sha256::digest(files)))
    }

    /// A renamed file shows as one removed and one added.
    pub fn changes(&self, from: &Commit, to: &Commit) -> Result<Changes> {
        let counted = self.diff(&["--numstat", "-z"], from, to).run(b"")?;
        let kinds = self.diff(&["--raw", "-z"], from, to).run(b"")?;
        let counted: Vec<&[u8]> = split(&counted).collect();
        let kinds: Vec<&[u8]> = split(&kinds).collect();
        if kinds.len() != counted.len() * 2 {
            return failed("Git listed changes in an unknown form");
        }
        let mut files = Vec::new();
        let mut special = Vec::new();
        for (record, kind) in counted.iter().zip(kinds.chunks(2)) {
            let mut fields = record.splitn(3, |b| *b == b'\t');
            let (Some(added), Some(removed), Some(path)) =
                (fields.next(), fields.next(), fields.next())
            else {
                return failed("Git listed changes in an unknown form");
            };
            if path != kind[1] {
                return failed("Git listed changes in two different orders");
            }
            let mut modes = kind[0].split(|c| *c == b' ');
            let old = modes.next().and_then(|m| m.strip_prefix(b":"));
            let new = modes.next();
            let (Some(old), Some(new)) = (old, new) else {
                return failed("Git left out a file mode");
            };
            for mode in std::iter::once(old).chain((new != old).then_some(new)) {
                let which = match mode {
                    b"100755" => Special::Program,
                    b"120000" => Special::Link,
                    b"160000" => Special::Submodule,
                    b"100644" | b"000000" => continue,
                    _ => return failed("Git listed an unknown file mode"),
                };
                special.push((shown(path), which));
            }
            files.push(Listed {
                path: shown(path),
                counts: count(added).zip(count(removed)),
                // A file that became a link, or the reverse, is shown as removed and added.
                parts: if kind[0].ends_with(b" T") { 2 } else { 1 },
                becomes: Becomes::of(kind[0]),
            });
        }
        let more = files.split_off(files.len().min(FILES));
        let parts = files.iter().map(|f| f.parts).sum();
        let mut patches = self.patches(from, to, parts, !more.is_empty())?.into_iter();
        let files = files.into_iter().map(|file| {
            let parts: Option<Vec<String>> = patches.by_ref().take(file.parts).collect();
            let (added, removed) = file.counts.unwrap_or((0, 0));
            FileChange {
                path: file.path,
                added,
                removed,
                patch: parts.filter(|_| file.counts.is_some()).map(|p| p.concat()),
                becomes: file.becomes,
            }
        });
        Ok(Changes {
            special,
            files: files.collect(),
            more: more.into_iter().map(ChangedName::from).collect(),
        })
    }

    fn diff(&self, how: &[&str], from: &Commit, to: &Commit) -> super::Git {
        self.git()
            .args(["diff", "--no-ext-diff", "--no-textconv"])
            .args(["--no-renames", "--no-color"])
            .args(how)
            .args([from.as_str(), to.as_str(), "--"])
    }

    /// Exactly this many patches, in the order git lists them. `None` for one that is too long.
    /// A wrong number would put a patch under another file's name, so that is an error.
    fn patches(
        &self,
        from: &Commit,
        to: &Commit,
        expected: usize,
        more: bool,
    ) -> Result<Vec<Option<String>>> {
        let mut command = self.diff(&["--patch", "--unified=3"], from, to).command();
        command
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());
        let mut child = spawning(&mut command)?;
        let mut patches: Vec<Option<Vec<u8>>> = Vec::new();
        let mut room = PATCHES;
        let mut line = Vec::new();
        let mut out = child.stdout.take().map(BufReader::new);
        let mut early = false;
        while let Some(out) = &mut out
            && out.read_until(b'\n', &mut line)? > 0
        {
            // Lines from a file always start with a space, + or -, so this is a new file.
            if line.starts_with(b"diff --git ") {
                if patches.len() == expected {
                    early = true;
                    break;
                }
                patches.push(Some(Vec::new()));
            }
            if let Some(slot) = patches.last_mut()
                && let Some(patch) = slot
            {
                if patch.len() + line.len() <= PATCH && line.len() <= room {
                    patch.extend_from_slice(&line);
                    room -= line.len();
                } else {
                    room += patch.len();
                    *slot = None;
                }
            }
            line.clear();
        }
        if early {
            crate::guard::own::force(&child);
        }
        let complete = child.wait()?.success();
        if early != more || (!early && !complete) || patches.len() != expected {
            return failed("Git showed other changes than it listed");
        }
        let text = |patch: Vec<u8>| String::from_utf8_lossy(&patch).into_owned();
        Ok(patches.into_iter().map(|p| p.map(text)).collect())
    }
}

fn split(listed: &[u8]) -> impl Iterator<Item = &[u8]> {
    listed.split(|b| *b == 0).filter(|r| !r.is_empty())
}

/// Git prints `-` for a binary file.
fn count(field: &[u8]) -> Option<usize> {
    std::str::from_utf8(field).ok()?.parse().ok()
}
