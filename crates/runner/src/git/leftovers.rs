//! What takes room on the disk and is needed by nobody any more, and how one finds that out.

use std::{
    collections::{HashMap, HashSet},
    fs,
    hash::{DefaultHasher, Hash, Hasher},
    io,
    os::unix::fs::MetadataExt,
    path::{Path, PathBuf},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

use super::{
    Chosen, Commit, Git, Project,
    folder::sweep_scratch,
    owner::{Repository, View},
};
use crate::error::Result;

/// What a folder holds. No link in it is followed.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Size {
    /// What it takes of the disk. Blocks that a copy shares count each time.
    pub bytes: u64,
    /// What the disk has again at most once it is gone. A file that has a name elsewhere too stays
    /// there, but nobody says which blocks a copy shares.
    pub freed: u64,
    /// When anything in it was last written, renamed or removed.
    pub touched: SystemTime,
    /// Another one once anything in it changed, whatever time a tool gave its files.
    pub state: u64,
}

impl Size {
    /// Fails if a part cannot be read, because then nobody knows how old it is.
    pub fn of(folder: &Path) -> io::Result<Self> {
        Self::of_while(folder, || true)
    }

    /// Fails also once it should not go on.
    pub fn of_while(folder: &Path, goes_on: impl Fn() -> bool) -> io::Result<Self> {
        let top = fs::symlink_metadata(folder)?;
        let mut size = Self {
            bytes: 0,
            freed: 0,
            touched: UNIX_EPOCH,
            state: 0,
        };
        // How many names of a file are still to be found.
        let mut names = HashMap::new();
        size.add(&top, &mut names);
        let mut open = Vec::from_iter(top.is_dir().then(|| folder.to_owned()));
        while let Some(folder) = open.pop() {
            if !goes_on() {
                return Err(io::ErrorKind::Interrupted.into());
            }
            let entries = match fs::read_dir(&folder) {
                Err(error) if error.kind() == io::ErrorKind::NotFound => continue,
                entries => entries?,
            };
            for entry in entries {
                let entry = entry?;
                // Of the link itself, not of what it leads to.
                let found = match entry.metadata() {
                    Err(error) if error.kind() == io::ErrorKind::NotFound => continue,
                    found => found?,
                };
                size.add(&found, &mut names);
                if found.is_dir() {
                    open.push(entry.path());
                }
            }
        }
        Ok(size)
    }

    fn add(&mut self, one: &fs::Metadata, names: &mut HashMap<(u64, u64), u64>) {
        let bytes = one.blocks().saturating_mul(512);
        self.bytes = self.bytes.saturating_add(bytes);
        let is_last = one.is_dir() || one.nlink() <= 1 || {
            let left = names.entry((one.dev(), one.ino())).or_insert(one.nlink());
            *left = left.saturating_sub(1);
            *left == 0
        };
        if is_last {
            self.freed = self.freed.saturating_add(bytes);
        }
        let mut state = DefaultHasher::new();
        (one.dev(), one.ino(), one.size()).hash(&mut state);
        (one.ctime(), one.ctime_nsec()).hash(&mut state);
        // The same in whatever order a folder is read.
        self.state = self.state.wrapping_add(state.finish());
        // Nobody can set this time, but the modified one can also be later than it.
        let changed = u64::try_from(one.ctime()).unwrap_or(0);
        let changed = UNIX_EPOCH + Duration::from_secs(changed);
        let written = one.modified().unwrap_or(changed);
        self.touched = self.touched.max(changed).max(written);
    }
}

/// What several places take of the disk together. A file with a second name in another one counts once.
#[derive(Default)]
pub struct Tally {
    seen: HashSet<(u64, u64)>,
    /// Something could not be read, so there is more than was counted.
    pub is_short: bool,
}

impl Tally {
    /// Only what no earlier call has counted. No link is followed. `None` if it should not go on.
    pub fn add(&mut self, place: &Path, goes_on: impl Fn() -> bool) -> Option<u64> {
        let mut bytes: u64 = 0;
        let mut open = vec![place.to_owned()];
        while let Some(one) = open.pop() {
            let found = match fs::symlink_metadata(&one) {
                Ok(found) => found,
                Err(error) => {
                    self.is_short |= error.kind() != io::ErrorKind::NotFound;
                    continue;
                }
            };
            let is_folder = found.is_dir();
            if !is_folder && found.nlink() > 1 && !self.seen.insert((found.dev(), found.ino())) {
                continue;
            }
            bytes = bytes.saturating_add(found.blocks().saturating_mul(512));
            if !is_folder {
                continue;
            }
            if !goes_on() {
                return None;
            }
            open.extend(self.inside(&one));
        }
        Some(bytes)
    }

    /// What stands right in there, as far as it can be read.
    pub fn inside(&mut self, folder: &Path) -> Vec<PathBuf> {
        let entries = match fs::read_dir(folder) {
            Ok(entries) => entries,
            Err(error) => {
                self.is_short |= error.kind() != io::ErrorKind::NotFound;
                return vec![];
            }
        };
        let read = entries.filter_map(|entry| {
            self.is_short |= entry.is_err();
            entry.ok()
        });
        read.map(|entry| entry.path()).collect()
    }
}

/// Folders right in here that a crash left half made or half removed, by exactly the names that
/// [`Project::copy`] and [`super::remove`] give. Nothing, if `parent` is a link.
pub fn halves(parent: &Path) -> Vec<Half> {
    if !is_folder(parent) {
        return vec![];
    }
    let entries = fs::read_dir(parent).into_iter().flatten().flatten();
    let halves = entries.filter_map(|entry| {
        let name = entry.file_name();
        let (of, removed) = half_of(name.to_str()?)?;
        Some(Half {
            of: of.into(),
            place: entry.path(),
            removed,
        })
    });
    halves.collect()
}

/// What a folder with this name is a half of, and whether that was moved away.
pub(super) fn half_of(name: &str) -> Option<(&str, bool)> {
    let (rest, end) = name.strip_prefix('.')?.rsplit_once('.')?;
    let removed = match end {
        "old" => true,
        "new" => false,
        _ => return None,
    };
    let (of, number) = rest.rsplit_once('.')?;
    let (maker, count) = number.split_once('-')?;
    let is_number = |text: &str| !text.is_empty() && text.bytes().all(|one| one.is_ascii_digit());
    (!of.is_empty() && is_number(maker) && is_number(count)).then_some((of, removed))
}

pub struct Half {
    /// The name of what this is a half of.
    pub of: String,
    pub place: PathBuf,
    /// It was moved away to be removed, so nobody uses it, whoever did that. The others may still be
    /// in the making.
    pub removed: bool,
}

fn is_folder(path: &Path) -> bool {
    fs::symlink_metadata(path).is_ok_and(|found| found.is_dir())
}

/// Removes what a crash left in a folder of git that is Orchard's own: what an Orchard that ended was
/// making there, such as a look at a pull request, and files for objects that never got their names. No
/// object of the project is in those, or git would have named it. `older` has to be longer than any git
/// works. Returns how many of the files went.
pub fn sweep_copy(bare: &Path, older: Duration) -> usize {
    sweep_scratch(bare);
    let objects = bare.join("objects");
    if !is_folder(&objects) {
        return 0;
    }
    let entries = fs::read_dir(&objects).into_iter().flatten().flatten();
    let folders = entries.filter(|entry| {
        let name = entry.file_name();
        let name = name.to_string_lossy();
        let is_part = name.len() == 2 && name.bytes().all(|one| one.is_ascii_hexdigit());
        (name == "pack" || is_part) && is_folder(&entry.path())
    });
    let files = folders.flat_map(|folder| fs::read_dir(folder.path()).into_iter().flatten());
    let unnamed = files.flatten().filter(|entry| {
        let is_unnamed = entry.file_name().to_string_lossy().starts_with("tmp_");
        let is_old = |found: fs::Metadata| {
            let written = found.modified().ok().and_then(|at| at.elapsed().ok());
            found.is_file() && written.is_some_and(|ago| ago >= older)
        };
        is_unnamed && entry.metadata().is_ok_and(is_old)
    });
    unnamed
        .filter(|entry| fs::remove_file(entry.path()).is_ok())
        .count()
}

/// Removes the locks that a git which was ended by force left in a copy of Orchard's. Each says that a git is
/// at work there, and nobody else takes it away, so that git would refuse the same step for good. Call this
/// only while no git can be at work there, and never for a repository of the owner, whose own git may be.
///
/// No work is lost. What a git had not finished counts as not done, and Orchard does it again. No reference
/// can have such a name. Returns how many went.
pub fn sweep_locks(bare: &Path) -> usize {
    let mut open = Vec::from_iter(is_folder(bare).then(|| bare.to_owned()));
    let mut went = 0;
    while let Some(folder) = open.pop() {
        for entry in fs::read_dir(&folder).into_iter().flatten().flatten() {
            let (place, kind) = (entry.path(), entry.file_type());
            let is_in_refs = folder != bare || entry.file_name() == "refs";
            match kind {
                Ok(kind) if kind.is_dir() && is_in_refs => open.push(place),
                Ok(kind)
                    if kind.is_file() && place.extension().is_some_and(|end| end == "lock") =>
                {
                    went += usize::from(fs::remove_file(place).is_ok());
                }
                _ => {}
            }
        }
    }
    went
}

impl Project {
    /// Whether the owner's branches and tags hold the cached commits and Git can still read their
    /// contents. A loose commit can disappear with the next gc, and a remote branch with the next fetch.
    pub fn is_all_in<'a>(&self, owner: impl Into<Chosen<'a>>) -> Result<bool> {
        self.is_all_in_within(owner, Duration::from_secs(60))
    }

    /// All Git calls share the time available to check one copy. Only Ok(true) permits removal.
    pub fn is_all_in_within<'a>(
        &self,
        owner: impl Into<Chosen<'a>>,
        time: Duration,
    ) -> Result<bool> {
        let until = Instant::now() + time;
        let owner = Repository::chosen(owner.into(), "refs/heads/orchard-")?;
        let result = self.check_history(&owner, until);
        if Instant::now() >= until {
            return crate::error::refused(format!(
                "Checking the copy took longer than {} seconds",
                time.as_secs()
            ));
        }
        result
    }

    fn check_history(&self, owner: &Repository, until: Instant) -> Result<bool> {
        let Some(commit) = self.compared(owner, until)? else {
            return Ok(false);
        };
        if !self.is_whole(until)? {
            return Ok(false);
        }
        // An intact index can name a blob whose bytes are damaged. Read and verify the objects
        // through our own Git directory, without the owner's settings or a fetch to repair them.
        // Git 2.50 also checks refs and rejects our links. Keep this view's own empty refs
        // and name a known commit, so an obsolete remote HEAD cannot prevent cleanup either.
        let whole = self.beside_within(owner, View::ObjectsOnly, left(until), |window| {
            let read = Git::at(window)
                .args([
                    "fsck",
                    "--full",
                    "--no-dangling",
                    "--no-reflogs",
                    "--no-progress",
                    commit.as_str(),
                ])
                .output_within(left(until), b"")?;
            Ok(read.status.success() && read.stdout.is_empty())
        })?;
        // The owner could have removed a branch during verification.
        Ok(whole && self.compared(owner, until)?.is_some())
    }

    fn compared(&self, owner: &Repository, until: Instant) -> Result<Option<Commit>> {
        let format = "--batch-check=%(objecttype) %(objectname)";
        let all = self
            .git()
            .args(["cat-file", "--batch-all-objects", "--unordered", format])
            .run_within(left(until), b"")?;
        let mut commits = String::new();
        let mut objects = String::new();
        for line in String::from_utf8_lossy(&all).lines() {
            let Some((kind, id)) = line.split_once(' ') else {
                return Ok(None);
            };
            match kind {
                "commit" => {
                    Commit::parse(id)?;
                    commits.push_str(id);
                    commits.push('\n');
                }
                "tree" | "blob" | "tag" => {}
                _ => return Ok(None),
            }
            objects.push_str(id);
            objects.push('\n');
        }
        let Some(first) = commits.lines().next() else {
            return Ok(None);
        };
        self.beside_within(owner, View::WithRefs, left(until), |window| {
            if window.join("shallow").try_exists()? && !self.is_cut_off() {
                return Ok(None);
            }
            // Git can exit successfully with missing objects or a short answer.
            let there = Git::at(window)
                .args(["cat-file", format])
                .run_within(left(until), objects.as_bytes())?;
            if there != all {
                return Ok(None);
            }
            // The second `--not` ends the first, for every version of git.
            let loose = Git::at(window)
                .args(["rev-list", "--max-count=1", "--not", "--branches", "--tags"])
                .args(["--not", "--stdin"])
                .run_within(left(until), commits.as_bytes())?;
            if loose.is_empty() {
                Commit::parse(first).map(Some)
            } else {
                Ok(None)
            }
        })
    }

    /// Whether git can read all that is here. It leaves out a pack whose index is damaged, gone or
    /// closed, and a folder that it cannot open, and still says that all went well.
    fn is_whole(&self, until: Instant) -> Result<bool> {
        let objects = self.dir.join("objects");
        let mut packs = vec![];
        for folder in fs::read_dir(&objects)? {
            let folder = folder?.path();
            if !folder.is_dir() {
                continue;
            }
            for file in fs::read_dir(&folder)? {
                let file = file?.path();
                if file.extension().is_some_and(|end| end == "pack") {
                    packs.push(file.with_extension("idx"));
                }
            }
        }
        // So few that they fit into one command.
        for some in packs.chunks(100) {
            let read = self.git().arg("verify-pack").arg("--").args(some);
            if !read.output_within(left(until), b"")?.status.success() {
                return Ok(false);
            }
        }
        Ok(true)
    }
}

fn left(until: Instant) -> Duration {
    until.saturating_duration_since(Instant::now())
}

#[cfg(test)]
mod tests {
    use std::os::unix::fs::{PermissionsExt, symlink};

    use super::*;

    #[test]
    fn only_exact_names_are_halves_and_no_link_is_one_place_further() {
        let dir = tempfile::tempdir().unwrap();
        let at = |name: &str| dir.path().join("work").join(name);
        for name in [
            ".p1-1.12-0.old",
            ".p1-2.12-3.new",
            "p1-1",
            ".p1-1.old",
            ".notes.new",
            ".p1-1.x-3.old",
            "..12-3.old",
            ".p1-1.12-3.older",
        ] {
            fs::create_dir_all(at(name)).unwrap();
        }
        let mut found = halves(&dir.path().join("work"));
        found.sort_by(|a, b| a.place.cmp(&b.place));
        let found: Vec<_> = found.iter().map(|one| (&*one.place, one.removed)).collect();
        assert_eq!(
            found,
            [
                (&*at(".p1-1.12-0.old"), true),
                (&*at(".p1-2.12-3.new"), false)
            ]
        );
        symlink(dir.path().join("work"), dir.path().join("linked")).unwrap();
        assert!(halves(&dir.path().join("linked")).is_empty());

        // Neither does the last removal of a folder take anything else that begins like one.
        super::super::remove_what_moved(&at("p1-1")).unwrap();
        assert!(!at(".p1-1.12-0.old").exists());
        for stays in ["p1-1", ".p1-1.old", ".p1-1.x-3.old", ".p1-2.12-3.new"] {
            assert!(at(stays).exists(), "{stays}");
        }
    }

    #[cfg_attr(on_a_mac_too, doc = "Links, and what a file takes on its disk")]
    #[test]
    fn a_size_follows_no_link() {
        let dir = tempfile::tempdir().unwrap();
        let (own, other) = (dir.path().join("own"), dir.path().join("other"));
        fs::create_dir_all(own.join("deep")).unwrap();
        fs::create_dir(&other).unwrap();
        fs::write(other.join("large"), vec![1; 1024 * 1024]).unwrap();
        fs::write(own.join("deep/small"), vec![1; 10_000]).unwrap();
        symlink(&other, own.join("link")).unwrap();
        let size = Size::of(&own).unwrap();
        assert!((10_000..200_000).contains(&size.bytes), "{size:?}");
        assert!(size.touched.elapsed().unwrap_or_default() < Duration::from_secs(60));
        assert!(Size::of(&dir.path().join("gone")).is_err());
    }

    #[cfg_attr(
        on_a_mac_too,
        doc = "What a file takes on its disk, and when it says that one changed"
    )]
    #[test]
    fn a_folder_frees_only_what_has_no_name_elsewhere_and_every_change_shows() {
        let dir = tempfile::tempdir().unwrap();
        let (own, other) = (dir.path().join("own"), dir.path().join("other"));
        fs::create_dir_all(own.join("deep")).unwrap();
        fs::create_dir(&other).unwrap();
        fs::write(own.join("inside"), vec![1; 1024 * 1024]).unwrap();
        fs::hard_link(own.join("inside"), own.join("deep/inside")).unwrap();
        fs::write(other.join("shared"), vec![1; 4 * 1024 * 1024]).unwrap();
        fs::hard_link(other.join("shared"), own.join("shared")).unwrap();
        let before = Size::of(&own).unwrap();
        assert!((1_000_000..2_000_000).contains(&before.freed), "{before:?}");
        assert!(before.bytes > 6_000_000, "{before:?}");
        assert_eq!(Size::of(&own).unwrap().state, before.state);
        assert!(Size::of_while(&own, || false).is_err());

        // One time in the future hides that of every other file.
        let far = SystemTime::now() + Duration::from_secs(1_000_000_000);
        let set = |name: &str| fs::File::open(own.join(name)).unwrap().set_modified(far);
        set("shared").unwrap();
        let before = Size::of(&own).unwrap();
        // As large as before. A kernel can move its clock in steps of some milliseconds.
        std::thread::sleep(Duration::from_millis(50));
        fs::write(own.join("inside"), vec![2; 1024 * 1024]).unwrap();
        let after = Size::of(&own).unwrap();
        assert_eq!(after.touched, before.touched);
        assert_ne!(after.state, before.state);
    }

    #[cfg_attr(on_a_mac_too, doc = "Rights, and what a file takes on its disk")]
    #[test]
    fn a_file_with_two_names_counts_once_and_what_nobody_can_read_is_said() {
        let dir = tempfile::tempdir().unwrap();
        let (own, copy) = (dir.path().join("own"), dir.path().join("copy"));
        fs::create_dir_all(own.join("deep")).unwrap();
        fs::create_dir(&copy).unwrap();
        fs::write(own.join("deep/large"), vec![1; 1024 * 1024]).unwrap();
        fs::hard_link(own.join("deep/large"), copy.join("large")).unwrap();
        symlink(&own, copy.join("link")).unwrap();
        let mut tally = Tally::default();
        let mut add = |place: &Path| tally.add(place, || true).unwrap();
        assert!(add(&own) >= 1024 * 1024);
        assert!(add(&copy) < 100_000);
        assert_eq!(add(&dir.path().join("gone")), 0);
        assert!(!tally.is_short);
        assert_eq!(tally.add(&own, || false), None);
        let closed = own.join("deep");
        fs::set_permissions(&closed, fs::Permissions::from_mode(0o000)).unwrap();
        let _ = tally.add(&own, || true);
        fs::set_permissions(&closed, fs::Permissions::from_mode(0o700)).unwrap();
        assert!(tally.is_short);
    }

    #[test]
    fn only_old_files_that_git_never_named_go() {
        let dir = tempfile::tempdir().unwrap();
        let objects = dir.path().join("objects");
        fs::create_dir_all(objects.join("pack")).unwrap();
        fs::create_dir_all(objects.join("ab")).unwrap();
        let long_ago = SystemTime::now() - Duration::from_secs(1000);
        let write = |name: &str, old: bool| {
            let file = fs::File::create(objects.join(name)).unwrap();
            if old {
                file.set_modified(long_ago).unwrap();
            }
        };
        write("pack/tmp_pack_a", true);
        write("ab/tmp_obj_b", true);
        write("pack/tmp_pack_new", false);
        write("pack/pack-1.pack", true);
        write("ab/cdef", true);
        // One that is linked is not in here.
        let other = dir.path().join("other");
        fs::create_dir(&other).unwrap();
        fs::rename(objects.join("ab/tmp_obj_b"), other.join("tmp_obj_b")).unwrap();
        symlink(&other, objects.join("cd")).unwrap();
        assert_eq!(sweep_copy(dir.path(), Duration::from_secs(500)), 1);
        assert!(!objects.join("pack/tmp_pack_a").exists());
        for stays in ["pack/tmp_pack_new", "pack/pack-1.pack", "ab/cdef"] {
            assert!(objects.join(stays).exists(), "{stays}");
        }
        assert!(other.join("tmp_obj_b").exists());
    }
}
