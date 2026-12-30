//! What Orchard keeps on the disk, for the owner to see, and their tap that clears what can be made
//! again. Nothing else that is measured here can go by a tap. Decision 020 says what it is.

use std::{
    collections::BTreeMap,
    fs, io,
    path::{Path, PathBuf},
    sync::Mutex,
    time::Duration,
};

use orchard_runner::{Size, Tally, halves};
use tokio::time::Instant;

use super::{
    Orchard, Reply, SPACE, blocking, disk_room::Went, downloads, fault, lock, owner::outdated,
    owner::sent_before, places::Places,
};
use crate::types::{
    ClearStorage, ClearThis, Clearable, Cleared, Clears, DiskNow, Measured, Problem, Refusal,
    Storage, StorageOf, StorageUse,
};

/// Measuring reads the size of every file, so it is not done again before this.
const HOLDS: Duration = Duration::from_secs(5 * 60);

/// Older taps are forgotten.
const KEPT: usize = 32;

/// Nothing of it is stored.
#[derive(Default)]
pub struct Known {
    now: Mutex<Now>,
    /// Whoever compares what is on screen holds it.
    turn: tokio::sync::Mutex<()>,
    /// Whoever clears something holds it, by a tap or by age. So nobody goes on with a list from which
    /// somebody else is just clearing.
    clearing: tokio::sync::Mutex<()>,
    /// Whoever measures holds it until their result stands in `now`, so no older one comes after it.
    measures: tokio::sync::Mutex<()>,
}

#[derive(Default)]
struct Now {
    measured: Option<Measured>,
    /// When all of it was measured last, whatever came of it.
    tried: Option<Instant>,
    is_measuring: bool,
    /// The one that goes on now began before something changed.
    is_late: bool,
    /// The last taps that cleared, and what each was for. The newest first.
    taps: Vec<(String, Vec<ClearThis>)>,
    is_clearing: bool,
    cleared: Option<Cleared>,
    /// What of it the system did not remove yet, by where each is, and how much the disk has again once
    /// all of that is gone.
    left: Vec<(Vec<PathBuf>, i64)>,
}

impl Known {
    pub(super) async fn clears_alone(&self) -> tokio::sync::MutexGuard<'_, ()> {
        self.clearing.lock().await
    }
}

impl Now {
    /// True if some of what was left is gone now. Then it counts like the rest.
    fn look_for_what_was_left(&mut self) -> bool {
        let Some(cleared) = &mut self.cleared else {
            return false;
        };
        let before = self.left.len();
        self.left.retain(|(old, bytes)| {
            let is_there = old.iter().any(|old| old.try_exists().unwrap_or(true));
            if !is_there {
                went(cleared, *bytes);
            }
            is_there
        });
        cleared.later = self.left.len() as i64;
        self.left.len() < before
    }
}

impl Orchard {
    /// Something that removes it was at work.
    pub(super) fn look_for_what_was_left(&self) {
        let went = lock(&self.storage.now).look_for_what_was_left();
        if went {
            self.everything_changed();
        }
    }

    /// Answers at once with what was measured last. The page hears when there is something newer.
    pub(super) fn storage_now(&self) -> Storage {
        let mut now = lock(&self.storage.now);
        let holds = fault::limit("storage measured", HOLDS);
        let is_old = now.tried.is_none_or(|at| at.elapsed() >= holds);
        if is_old && !now.is_measuring && !now.is_clearing {
            now.is_measuring = true;
            self.spawn(|orchard| async move {
                orchard
                    .measure_storage(|now| now.is_measuring = false)
                    .await;
            });
        }
        Storage {
            folder: self.places.root().display().to_string(),
            is_measuring: now.is_measuring,
            is_clearing: now.is_clearing,
            disk: self.disk().map(|disk| DiskNow {
                free: number(disk.free),
                whole: number(disk.whole),
                reserve: number(disk.reserve()),
            }),
            could_not_measure: now.tried.is_some() && now.measured.is_none() && !now.is_measuring,
            measured: now.measured.clone(),
            cleared: now.cleared.clone(),
        }
    }

    /// `done` changes the rest at the same moment. Nothing changes if Orchard closes.
    async fn measure_storage(&self, done: impl FnOnce(&mut Now) + Send) {
        let one_at_a_time = self.storage.measures.lock().await;
        let measured = self.storage_measured().await;
        fault::point("storage measured");
        let measured = match measured {
            Ok(None) => return,
            Ok(measured) => measured,
            // An older one would still name what is gone.
            Err(why) => {
                eprintln!("What Orchard keeps was not measured: {}", why.message);
                None
            }
        };
        {
            let mut now = lock(&self.storage.now);
            done(&mut now);
            let is_late = std::mem::take(&mut now.is_late);
            now.measured = measured.filter(|_| !is_late);
            now.tried = (!is_late).then(Instant::now);
        }
        drop(one_at_a_time);
        self.everything_changed();
    }

    async fn storage_measured(&self) -> Reply<Option<Measured>> {
        if fault::fails("measure storage") {
            return Err(Refusal::new(Problem::Failed, "It was to fail."));
        }
        let orchard = self.clone();
        let sizes = blocking(move || {
            let goes_on = || !orchard.is_closing();
            sizes(&orchard.places, goes_on)
        });
        let Some((uses, is_short)) = sizes.await? else {
            return Ok(None);
        };
        let mut clearable = self.clearable().await?;
        if self.is_closing() {
            return Ok(None);
        }
        clearable.sort_by_key(|one| std::cmp::Reverse(one.bytes));
        Ok(Some(Measured {
            at: self.store.now().await?,
            uses,
            is_short,
            clearable,
        }))
    }

    /// What nobody uses and what can be had again. Whether a copy may be the only one is compared only
    /// once it is to go, because that reads all of it. Not all of it if Orchard closes.
    async fn clearable(&self) -> Reply<Vec<Clearable>> {
        let orchard = self.clone();
        let downloads = blocking(move || orchard.clearable_downloads()).await?;
        let projects = self.store.projects(SPACE).await?.into_iter();
        let archived = self.store.archived_projects(SPACE).await?.into_iter();
        let mut names: BTreeMap<_, _> = projects.map(|one| (one.id, one.name)).collect();
        names.extend(archived.map(|one| (one.id, one.name)));
        let downloads = downloads.into_iter().map(|(id, size)| Clearable {
            is: Clears::Downloads,
            of: names.remove(&id).unwrap_or_else(|| id.clone()),
            bytes: number(size.freed),
            version: version(size),
            id,
        });
        let mut clearable: Vec<_> = downloads.collect();
        for one in self.read_copies().await? {
            if let Some(size) = one.size.filter(|_| !one.kept.stays) {
                clearable.push(Clearable {
                    is: Clears::Copy,
                    id: id_of(&one.copy),
                    of: one.folder.path,
                    bytes: number(size.freed),
                    version: version(size),
                });
            }
        }
        Ok(clearable)
    }

    /// Nothing goes unless all of it is as it was on screen. The answer comes before it is done.
    pub(super) async fn begin_to_clear(&self, clear: ClearStorage) -> Reply<()> {
        let tap = clear.request_id.as_str().to_owned();
        // The same tap once more waits here for what the first one came to.
        let _turn = self.storage.turn.lock().await;
        {
            let now = lock(&self.storage.now);
            if let Some((_, of)) = now.taps.iter().find(|(id, _)| *id == tap) {
                return (*of == clear.of).then_some(()).ok_or_else(sent_before);
            }
            if now.is_clearing {
                let why = "Orchard is still clearing up. Look at it again in a moment.";
                return Err(Refusal::new(Problem::Busy, why));
            }
        }
        // First, so that nothing goes of which nobody could say when.
        let at = self.store.now().await?;
        let is_there = self.clearable().await?;
        fault::point("tap compared");
        let same = |it: &Clearable, one: &ClearThis| {
            (it.is, &it.id, it.version) == (one.is, &one.id, one.version)
        };
        let is_as_it_was = |one: &ClearThis| is_there.iter().any(|it| same(it, one));
        if clear.of.is_empty() || !clear.of.iter().all(is_as_it_was) {
            // The page needs the present list to decide again.
            {
                let mut now = lock(&self.storage.now);
                (now.measured, now.tried) = (None, None);
                now.is_late = now.is_measuring;
            }
            self.everything_changed();
            return Err(outdated(
                "What can be cleared has changed. Nothing was cleared.",
            ));
        }
        let mut all = is_there;
        all.retain(|it| clear.of.iter().any(|one| same(it, one)));
        {
            let mut now = lock(&self.storage.now);
            now.taps.truncate(KEPT - 1);
            now.taps.insert(0, (tap, clear.of));
            now.is_clearing = true;
        }
        self.spawn(|orchard| async move { orchard.clear(all, at).await });
        Ok(())
    }

    async fn clear(&self, all: Vec<Clearable>, at: String) {
        fault::point("clearing began");
        let alone = self.storage.clears_alone().await;
        let mut left = vec![];
        let mut cleared = Cleared {
            at,
            gone: 0,
            bytes: 0,
            later: 0,
            stayed: 0,
        };
        for one in all {
            let came = match self.is_closing() {
                true => return,
                false => match one.is {
                    Clears::Downloads => self.clear_downloads(&one.id, one.version).await,
                    Clears::Copy => self.clear_copy(&one.id, one.version).await,
                },
            };
            let came = came.unwrap_or_else(|why| {
                eprintln!("Something could not be cleared: {}", why.message);
                Went::No
            });
            let came = match came {
                Went::No => self.what_became_of(&one).await,
                came => came,
            };
            match came {
                Went::Yes => went(&mut cleared, one.bytes),
                Went::Later(old) => left.push((old, one.bytes)),
                Went::No => cleared.stayed += 1,
            }
        }
        drop(alone);
        // Something can have waited for exactly this room.
        self.start_what_waits_for_room();
        let done = |now: &mut Now| {
            (now.is_clearing, now.cleared, now.left) = (false, Some(cleared), left);
            now.look_for_what_was_left();
        };
        self.measure_storage(done).await;
    }

    fn clearable_downloads(&self) -> Vec<(String, Size)> {
        downloads::clearable(&self.places, || !self.is_closing())
    }

    /// The clean-up can have cleared it since the tap, or only moved it away.
    async fn what_became_of(&self, one: &Clearable) -> Went {
        let folder = match one.is {
            Clears::Downloads => self.places.prepared(&one.id),
            Clears::Copy => self.places.read_copy(&one.id),
        };
        let places = self.places.clone();
        let became = blocking(move || became(&places, &folder)).await;
        became.unwrap_or(Went::No)
    }

    async fn clear_downloads(&self, id: &str, was: i64) -> Reply<Went> {
        let (orchard, id) = (self.clone(), id.to_owned());
        blocking(move || {
            let all = orchard.clearable_downloads().into_iter();
            let mut found = all.filter(|(its, size)| *its == id && version(*size) == was);
            let folder = orchard.places.prepared(&id);
            found.next().map_or(Went::No, |(_, size)| {
                let held = &orchard.disk_room.downloads;
                downloads::clear_one(&orchard.places, &folder, &size, held)
            })
        })
        .await
    }

    async fn clear_copy(&self, id: &str, was: i64) -> Reply<Went> {
        let all = self.read_copies().await?.into_iter();
        let mut found = all.filter(|one| !one.kept.stays && id_of(&one.copy) == id);
        let Some(one) = found.next() else {
            return Ok(Went::No);
        };
        if one.size.is_none_or(|size| version(size) != was) {
            return Ok(Went::No);
        }
        self.forget_read_copy(&one.folder, &one.copy).await
    }
}

/// Of something that was there at the tap and was not cleared by it. Blocks.
fn became(places: &Places, folder: &Path) -> Went {
    // Only what is not found is gone. The owner can have put a link there, or nobody may look.
    let is_there = match fs::symlink_metadata(folder) {
        Ok(found) => !found.is_dir() || !downloads::is_only_the_note(folder),
        Err(error) => error.kind() != io::ErrorKind::NotFound,
    };
    let beside = folder.parent().unwrap_or(folder);
    // Set aside, it comes back.
    let is_aside = |one: &PathBuf| one != folder && downloads::own_place(one) == folder;
    if is_there || !places.is_inside(folder) || places.inside(beside).iter().any(is_aside) {
        return Went::No;
    }
    // One from an earlier time can be there too, and nobody knows which is which.
    let halves = halves(beside).into_iter().filter(|half| half.removed);
    let old = halves.filter(|half| downloads::own_place(&beside.join(&half.of)) == folder);
    let old: Vec<_> = old.map(|half| half.place).collect();
    match old.is_empty() {
        true => Went::Yes,
        false => Went::Later(old),
    }
}

/// Its name in Orchard's folder, which nobody can make another path of.
fn id_of(copy: &Path) -> String {
    let name = copy.file_stem().unwrap_or_default();
    name.to_string_lossy().into_owned()
}

/// Another one whenever something in there changed, in as many bits as the page holds exactly.
fn version(size: Size) -> i64 {
    number(size.state >> 11)
}

/// The page holds whole numbers exactly up to this one.
const EXACT: u64 = (1 << 53) - 1;

fn number(bytes: u64) -> i64 {
    bytes.min(EXACT).cast_signed()
}

/// One more of them, with what the disk has again without it.
fn went(cleared: &mut Cleared, bytes: i64) {
    cleared.gone += 1;
    cleared.bytes = cleared.bytes.saturating_add(bytes).min(number(EXACT));
}

/// By its name in the data folder, or in `private` there. The projects come first, because a copy from
/// before an update has second names for their files and then counts only what it alone has.
fn use_of(name: &str, is_private: bool) -> StorageOf {
    match (is_private, name) {
        (true, "projects" | "notes" | "threads.git") => StorageOf::Projects,
        (false, "work" | "scratch" | "readable" | "checks")
        | (true, "runs" | "plugin-notes" | "waits" | "tool-logs" | "conversations") => {
            StorageOf::Working
        }
        (true, "evidence") => StorageOf::Record,
        (true, name) if name.starts_with("orchard.db") => StorageOf::Record,
        (false, "kept") => StorageOf::Kept,
        (false, "prepared") => StorageOf::Downloads,
        (true, "folders") => StorageOf::Copies,
        (true, "before") => StorageOf::Before,
        (true, name) if name.starts_with("newer-") => StorageOf::Before,
        _ => StorageOf::Other,
    }
}

/// Every one of them, and whether more is there than could be read. `None` if it should not go on.
fn sizes(places: &Places, goes_on: impl Fn() -> bool) -> Option<(Vec<StorageUse>, bool)> {
    let private = places.private();
    let mut tally = Tally::default();
    let named = |path: PathBuf, is_private| {
        let name = path.file_name().unwrap_or_default();
        (use_of(&name.to_string_lossy(), is_private), path)
    };
    let root = tally.inside(places.root()).into_iter();
    let root = root.filter(|path| *path != private);
    let mut all: Vec<_> = root.map(|path| named(path, false)).collect();
    // What a link leads to is not in the data folder, and then it is said that something is missing.
    match places.is_inside(&private.join("any")) {
        true => all.extend((tally.inside(&private).into_iter()).map(|path| named(path, true))),
        false => tally.is_short = true,
    }
    let is_ours = |is: &StorageOf| *is != StorageOf::Other;
    tally.is_short |= (all.iter()).any(|(is, path)| is_ours(is) && path.is_symlink());
    let mut uses = Vec::new();
    for is in StorageOf::ALL {
        let mut bytes: u64 = 0;
        for (_, path) in all.iter().filter(|(its, _)| its == is) {
            bytes = bytes.saturating_add(tally.add(path, &goes_on)?);
        }
        uses.push(StorageUse {
            is: *is,
            bytes: number(bytes),
        });
    }
    Some((uses, tally.is_short))
}

#[cfg(test)]
mod tests {
    use std::os::unix::fs::{PermissionsExt, symlink};

    use super::*;

    #[test]
    fn no_size_and_no_version_is_larger_than_the_page_can_hold() {
        let most = Size {
            bytes: u64::MAX,
            freed: u64::MAX,
            touched: std::time::SystemTime::now(),
            state: u64::MAX,
        };
        assert_eq!(number(most.bytes), (1 << 53) - 1);
        assert_eq!(version(most), (1 << 53) - 1);
        let other = Size {
            state: u64::MAX - (1 << 11),
            ..most
        };
        assert_ne!(version(other), version(most));
        let mut cleared = Cleared {
            at: String::new(),
            gone: 0,
            bytes: 0,
            later: 0,
            stayed: 0,
        };
        for _ in 0..2 {
            went(&mut cleared, number(u64::MAX));
        }
        assert_eq!((cleared.gone, cleared.bytes), (2, (1 << 53) - 1));
    }

    #[cfg_attr(on_a_mac_too, doc = "Rights, links, and what a file takes on its disk")]
    #[test]
    fn everything_in_the_data_folder_counts_once_and_under_its_name() {
        let dir = tempfile::tempdir().unwrap();
        let places = Places::open(&dir.path().canonicalize().unwrap()).unwrap();
        let write = |name: &str, thousands: usize| {
            let file = places.root().join(name);
            fs::create_dir_all(file.parent().unwrap()).unwrap();
            fs::write(file, vec![1; thousands * 1000]).unwrap();
        };
        write("private/projects/p1.git/objects/pack/a.pack", 8000);
        write("private/orchard.db", 7000);
        write("work/p1-1/target/built", 6000);
        write("kept/p2-1/file", 5000);
        write("prepared/p1/pnpm/file", 4000);
        write("private/folders/abc.git/pack", 3000);
        write("private/before/data-60/orchard.db", 2000);
        write("of-the-owner/file", 1000);
        fs::hard_link(
            places.private().join("projects/p1.git/objects/pack/a.pack"),
            places.private().join("before/data-60/a.pack"),
        )
        .unwrap();
        let (found, is_short) = sizes(&places, || true).unwrap();
        assert!(!is_short);
        let found: Vec<_> = (found.iter())
            .map(|one| (one.is, one.bytes / 1_000_000))
            .collect();
        let expected = StorageOf::ALL.iter().copied();
        let expected = expected.zip([8, 6, 7, 5, 4, 3, 2, 1]);
        assert_eq!(found, expected.collect::<Vec<_>>());
        assert_eq!(sizes(&places, || false).map(|_| ()), None);

        // And none of the other half goes on when Orchard closes.
        write("prepared/j2/orchard/bun.lock", 1);
        write("prepared/j2/bun/file", 1);
        assert_eq!(downloads::clearable(&places, || true).len(), 1);
        assert!(downloads::clearable(&places, || false).is_empty());

        // The owner's own link is all that they put there. One in the place of a folder of Orchard's hides it.
        let is_short = || sizes(&places, || true).unwrap().1;
        let at = |name: &str| places.root().join(name);
        symlink(at("of-the-owner"), at("link-of-the-owner")).unwrap();
        assert!(!is_short());
        for ours in ["prepared", "private/folders"] {
            fs::rename(at(ours), at("moved")).unwrap();
            symlink(at("moved"), at(ours)).unwrap();
            assert!(is_short(), "{ours}");
            fs::remove_file(at(ours)).unwrap();
            fs::rename(at("moved"), at(ours)).unwrap();
        }

        // The other half cannot be read, and then it is not Orchard's own any more.
        let private = places.private();
        let of_projects = || {
            let (uses, is_short) = sizes(&places, || true).unwrap();
            let uses = uses.iter().find(|one| one.is == StorageOf::Projects);
            (uses.unwrap().bytes, is_short)
        };
        let set = |mode| fs::set_permissions(&private, fs::Permissions::from_mode(mode)).unwrap();
        set(0o000);
        let closed = of_projects();
        set(0o700);
        assert_eq!(closed, (0, true));
        let elsewhere = tempfile::tempdir().unwrap();
        fs::rename(&private, elsewhere.path().join("private")).unwrap();
        symlink(elsewhere.path().join("private"), &private).unwrap();
        assert_eq!(of_projects(), (0, true));
    }

    #[test]
    fn nothing_behind_a_link_and_nothing_half_removed_is_offered() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        let data = root.join("data");
        fs::create_dir(&data).unwrap();
        let places = Places::open(&data).unwrap();
        let fill = |folder: &Path| {
            fs::create_dir_all(folder.join("orchard")).unwrap();
            fs::create_dir_all(folder.join("bun")).unwrap();
            fs::write(folder.join("orchard/bun.lock"), "1").unwrap();
            fs::write(folder.join("bun/file"), "1").unwrap();
        };
        let offered = || {
            let all = downloads::clearable(&places, || true).into_iter();
            all.map(|(id, _)| id).collect::<Vec<_>>()
        };
        let prepared = places.root().join("prepared");
        let elsewhere = root.join("elsewhere");
        fill(&prepared.join("j1"));
        fill(&prepared.join("p1"));
        fill(&prepared.join(".j2.12-0.old"));
        fill(&prepared.join("j4.12.aside"));
        fill(&elsewhere.join("j3"));
        symlink(elsewhere.join("j3"), prepared.join("j3")).unwrap();
        assert_eq!(offered(), ["j1"]);

        fs::remove_dir_all(&prepared).unwrap();
        symlink(&elsewhere, &prepared).unwrap();
        assert!(offered().is_empty());
    }

    /// Whoever clears finds something gone that was there at the tap.
    #[test]
    fn what_is_still_there_under_any_name_does_not_count_as_cleared() {
        let dir = tempfile::tempdir().unwrap();
        let places = Places::open(&dir.path().canonicalize().unwrap()).unwrap();
        let (own, copy) = (places.prepared("j1"), places.read_copy("abc"));
        let beside = |of: &Path, name: &str| of.with_file_name(name);
        for (of, name, is_later) in [
            (&own, "j1", false),
            (&own, "j1.5.aside", false),
            (&own, ".j1.5.aside.12-0.old", true),
            (&copy, "abc.git", false),
            (&copy, ".abc.git.12-0.old", true),
        ] {
            assert!(became(&places, of) == Went::Yes, "{name}");
            let place = beside(of, name);
            fs::create_dir_all(&place).unwrap();
            let expected = match is_later {
                true => Went::Later(vec![place.clone()]),
                false => Went::No,
            };
            assert!(became(&places, of) == expected, "{name}");
            fs::remove_dir(&place).unwrap();
        }
        // The owner put them on another disk.
        symlink(dir.path(), &own).unwrap();
        assert!(became(&places, &own) == Went::No);
        fs::remove_file(&own).unwrap();

        // Two of the same: both have to go.
        let both = [".j1.5.aside.12-0.old", ".j1.6.aside.12-1.old"].map(|name| beside(&own, name));
        both.iter().for_each(|one| fs::create_dir(one).unwrap());
        let Went::Later(mut left) = became(&places, &own) else {
            panic!("they are still there");
        };
        left.sort();
        assert_eq!(left, both);
        let cleared = Cleared {
            at: String::new(),
            gone: 1,
            bytes: 1,
            later: 0,
            stayed: 0,
        };
        let mut now = Now {
            cleared: Some(cleared),
            left: vec![(left, 5)],
            ..Now::default()
        };
        for (one, expected) in both.iter().zip([(1, 1, 1), (2, 6, 0)]) {
            fs::remove_dir(one).unwrap();
            assert_eq!(now.look_for_what_was_left(), expected.2 == 0);
            let cleared = now.cleared.as_ref().unwrap();
            assert_eq!((cleared.gone, cleared.bytes, cleared.later), expected);
        }

        // Of another one, and only the note that these were cleared.
        fs::create_dir_all(beside(&own, "j2.5.aside")).unwrap();
        fs::create_dir_all(beside(&own, ".j2.5.aside.12-0.old")).unwrap();
        fs::create_dir_all(own.join("orchard")).unwrap();
        fs::write(own.join("orchard/cleared"), "").unwrap();
        assert!(became(&places, &own) == Went::Yes);

        // Prepared again since, and then the owner took the notes away, or some of them.
        for more in ["bun", "orchard/bun.lock"] {
            fs::create_dir(own.join(more)).unwrap();
            assert!(became(&places, &own) == Went::No, "{more}");
            fs::remove_dir(own.join(more)).unwrap();
        }
        fs::remove_file(own.join("orchard/cleared")).unwrap();
        assert!(became(&places, &own) == Went::No);
    }
}
