//! What Orchard keeps on the disk, for the owner to see, and their tap that clears what can be made
//! again. Nothing else that is measured here can go by a tap. Decision 020 says what it is.

use std::{
    collections::BTreeMap,
    fs,
    path::{Path, PathBuf},
    sync::Mutex,
    time::{Duration, UNIX_EPOCH},
};

use orchard_runner::{Size, Tally};
use tokio::time::Instant;

use super::{Orchard, Reply, SPACE, blocking, downloads, lock, owner::outdated, places::Places};
use crate::types::{
    ClearStorage, ClearThis, Clearable, Cleared, Clears, DiskNow, Measured, Problem, Refusal,
    Storage, StorageOf, StorageUse,
};

/// Measuring reads the size of every file, so it is not done again before this.
const HOLDS: Duration = Duration::from_secs(5 * 60);

/// Nothing of it is stored.
#[derive(Default)]
pub struct Known {
    now: Mutex<Now>,
    /// Whoever compares what is on screen holds it.
    turn: tokio::sync::Mutex<()>,
}

#[derive(Default)]
struct Now {
    measured: Option<(Measured, Instant)>,
    is_measuring: bool,
    /// The tap whose clearing goes on, or was the last.
    clears: Option<String>,
    is_clearing: bool,
    cleared: Option<Cleared>,
}

impl Orchard {
    /// Answers at once with what was measured last. The page hears when there is something newer.
    pub(super) fn storage_now(&self) -> Storage {
        let mut now = lock(&self.storage.now);
        let is_old = (now.measured.as_ref()).is_none_or(|(_, at)| at.elapsed() >= HOLDS);
        if is_old && !now.is_measuring && !now.is_clearing {
            now.is_measuring = true;
            self.spawn(|orchard| async move { orchard.measure_storage().await });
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
            measured: now.measured.as_ref().map(|(measured, _)| measured.clone()),
            cleared: now.cleared.clone(),
        }
    }

    async fn measure_storage(&self) {
        let measured = self.storage_measured().await;
        {
            let mut now = lock(&self.storage.now);
            now.is_measuring = false;
            match measured {
                Ok(Some(measured)) => now.measured = Some((measured, Instant::now())),
                // Orchard closes.
                Ok(None) => return,
                Err(why) => eprintln!("What Orchard keeps was not measured: {}", why.message),
            }
        }
        self.everything_changed();
    }

    async fn storage_measured(&self) -> Reply<Option<Measured>> {
        let orchard = self.clone();
        let sizes = blocking(move || {
            let goes_on = || !orchard.is_closing();
            sizes(&orchard.places, goes_on)
        });
        let Some((uses, is_short)) = sizes.await? else {
            return Ok(None);
        };
        let mut clearable = self.clearable().await?;
        clearable.sort_by_key(|one| std::cmp::Reverse(one.bytes));
        Ok(Some(Measured {
            at: self.store.now().await?,
            uses,
            is_short,
            clearable,
        }))
    }

    /// What nobody uses and what can be had again. Whether a copy may be the only one is compared only
    /// once it is to go, because that reads all of it.
    async fn clearable(&self) -> Reply<Vec<Clearable>> {
        let places = self.places.clone();
        let downloads = blocking(move || downloads::clearable(&places)).await?;
        let projects = self.store.projects(SPACE).await?.into_iter();
        let archived = self.store.archived_projects(SPACE).await?.into_iter();
        let mut names: BTreeMap<_, _> = projects.map(|one| (one.id, one.name)).collect();
        names.extend(archived.map(|one| (one.id, one.name)));
        let downloads = downloads.into_iter().map(|(id, size)| Clearable {
            is: Clears::Downloads,
            of: names.remove(&id).unwrap_or_else(|| id.clone()),
            bytes: number(size.bytes),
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
                    bytes: number(size.bytes),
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
            if now.clears.as_ref() == Some(&tap) {
                return Ok(());
            }
            if now.is_clearing {
                let why = "Orchard is still clearing up. Look at it again in a moment.";
                return Err(Refusal::new(Problem::Busy, why));
            }
        }
        let is_there = self.clearable().await?;
        let same = |one: &ClearThis| {
            let mut there = is_there.iter();
            there.any(|it| (it.is, &it.id, it.version) == (one.is, &one.id, one.version))
        };
        if clear.of.is_empty() || !clear.of.iter().all(same) {
            // The page needs the present list to decide again.
            lock(&self.storage.now).measured = None;
            self.everything_changed();
            return Err(outdated(
                "What can be cleared has changed. Nothing was cleared.",
            ));
        }
        {
            let mut now = lock(&self.storage.now);
            now.clears = Some(tap);
            now.is_clearing = true;
        }
        self.spawn(|orchard| async move { orchard.clear(clear.of).await });
        Ok(())
    }

    async fn clear(&self, all: Vec<ClearThis>) {
        let (mut bytes, mut stayed) = (0, 0);
        for one in all {
            let gone = match self.is_closing() {
                true => return,
                false => match one.is {
                    Clears::Downloads => self.clear_downloads(&one.id, one.version).await,
                    Clears::Copy => self.clear_copy(&one.id, one.version).await,
                },
            };
            match gone {
                Ok(Some(gone)) => bytes += number(gone),
                Ok(None) => stayed += 1,
                Err(why) => {
                    eprintln!("Something could not be cleared: {}", why.message);
                    stayed += 1;
                }
            }
        }
        let measured = self.storage_measured().await;
        let at = self.store.now().await;
        {
            let mut now = lock(&self.storage.now);
            now.is_clearing = false;
            now.cleared = at.ok().map(|at| Cleared { at, bytes, stayed });
            // Else the list would still have what is gone.
            now.measured = (measured.ok().flatten()).map(|measured| (measured, Instant::now()));
        }
        self.everything_changed();
        // Something can have waited for exactly this room.
        self.start_what_waits_for_room();
    }

    /// How much went. `None` if it stays.
    async fn clear_downloads(&self, id: &str, was: i64) -> Reply<Option<u64>> {
        let (orchard, id) = (self.clone(), id.to_owned());
        blocking(move || {
            let all = downloads::clearable(&orchard.places).into_iter();
            let mut found = all.filter(|(its, size)| *its == id && version(*size) == was);
            let (id, size) = found.next()?;
            let folder = orchard.places.prepared(&id);
            downloads::clear_one(&folder, &size, &orchard.disk_room.downloads).then_some(size.bytes)
        })
        .await
    }

    async fn clear_copy(&self, id: &str, was: i64) -> Reply<Option<u64>> {
        let all = self.read_copies().await?.into_iter();
        let mut found = all.filter(|one| !one.kept.stays && id_of(&one.copy) == id);
        let Some(one) = found.next() else {
            return Ok(None);
        };
        let Some(size) = one.size.filter(|size| version(*size) == was) else {
            return Ok(None);
        };
        let gone = self.forget_read_copy(&one.folder, &one.copy).await?;
        Ok(gone.then_some(size.bytes))
    }
}

/// Its name in Orchard's folder, which nobody can make another path of.
fn id_of(copy: &Path) -> String {
    let name = copy.file_stem().unwrap_or_default();
    name.to_string_lossy().into_owned()
}

/// Changes whenever something in there does.
fn version(size: Size) -> i64 {
    let since = size.touched.duration_since(UNIX_EPOCH);
    number(since.map_or(0, |since| since.as_millis() as u64))
}

fn number(bytes: u64) -> i64 {
    i64::try_from(bytes).unwrap_or(i64::MAX)
}

/// By its name in the data folder, or in `private` there. The projects come first, because a copy from
/// before an update has second names for their files and then counts only what it alone has.
fn use_of(name: &str, is_private: bool) -> StorageOf {
    match (is_private, name) {
        (true, "projects" | "notes" | "threads.git") => StorageOf::Projects,
        (false, "work" | "scratch" | "readable" | "checks")
        | (true, "runs" | "plugin-notes" | "waits") => StorageOf::Working,
        (true, "evidence" | "tool-logs" | "conversations") => StorageOf::Record,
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
    let inside = |folder: &Path| -> Vec<PathBuf> {
        let entries = fs::read_dir(folder).into_iter().flatten().flatten();
        entries.map(|entry| entry.path()).collect()
    };
    let named = |path: PathBuf, is_private| {
        let name = path.file_name().unwrap_or_default();
        (use_of(&name.to_string_lossy(), is_private), path)
    };
    let root = inside(places.root()).into_iter();
    let root = root.filter(|path| *path != private);
    let mut all: Vec<_> = root.map(|path| named(path, false)).collect();
    all.extend(inside(&private).into_iter().map(|path| named(path, true)));
    let mut tally = Tally::default();
    let mut uses = Vec::new();
    for is in StorageOf::ALL {
        let mut bytes = 0;
        for (_, path) in all.iter().filter(|(its, _)| its == is) {
            bytes += tally.add(path, &goes_on)?;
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
    use super::*;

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
    }
}
