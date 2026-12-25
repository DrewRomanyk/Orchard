//! The way back from an upgrade: a copy of the data as an older Orchard left it.
//!
//! The database alone is not enough. It says where each branch in Orchard's git copies stands, and
//! Orchard takes nothing over that the database does not know. So the copies belong to it, and so
//! do the accounts that are paid by use. Everything else stays: runs are over, and the keys and
//! the folders of plugins have no number.

use std::{
    fs, io,
    path::{Path, PathBuf},
};

use super::{blocking, places::Places, sentence};
use crate::{
    data::private_folder,
    desk::Reply,
    types::{Problem, Refusal},
};

/// What belongs to the database. `docs/start-on-linux.md` names the same for the way back.
const WITH_IT: [&str; 4] = ["accounts.json", "projects", "notes", "threads.git"];

/// How many copies stay.
const KEPT: usize = 3;

pub struct Copy {
    all: PathBuf,
    number: i64,
}

/// Copies older data before anything changes it. `None` if this data needs no upgrade.
pub async fn copy(places: &Places) -> Reply<Option<Copy>> {
    let database = places.database();
    let Some(number) = orchard_store::older_data(&database).await? else {
        return Ok(None);
    };
    let (private, all) = (places.private(), places.before_upgrades());
    match write(&database, private, &all, number).await {
        Ok(()) => Ok(Some(Copy { all, number })),
        Err(refusal) => Err(Refusal::new(
            Problem::Failed,
            format!(
                "An older Orchard left this data, and this one has to change it. It makes a copy \
                 in {} first, and that did not work, so nothing was changed. {}",
                all.display(),
                refusal.message
            ),
        )),
    }
}

async fn write(database: &Path, private: PathBuf, all: &Path, number: i64) -> Reply<()> {
    let (new, whole) = (all.join("new"), folder(all, number));
    let (all, making) = (all.to_owned(), new.clone());
    blocking(move || {
        private_folder(&all)?;
        // What a Host was still writing or removing when it died.
        for one in fs::read_dir(&all)? {
            let one = one?;
            if number_of(&one).is_none() {
                orchard_runner::remove(&one.path())?;
            }
        }
        private_folder(&making)?;
        Ok::<_, Refusal>(())
    })
    .await??;
    let copied = async {
        orchard_store::copy_data(database, &new.join("orchard.db")).await?;
        let (from, to, whole) = (private, new.clone(), whole);
        blocking(move || {
            for name in WITH_IT {
                if from.join(name).try_exists()? {
                    copy_all(&from.join(name), &to.join(name), false)?;
                }
            }
            // The upgrade must not reach the disk before this does.
            rustix::fs::sync();
            // An upgrade that broke off left one of the same data, or of older data.
            orchard_runner::remove(&whole)?;
            fs::rename(&to, &whole)?;
            rustix::fs::sync();
            Ok::<_, Refusal>(())
        })
        .await?
    };
    let copied = copied.await;
    if copied.is_err() {
        // It can fill the disk.
        let _ = blocking(move || orchard_runner::remove(&new)).await;
    }
    copied
}

/// Git writes an object once and never changes it, so another name for the same file is a copy that
/// needs no room. A disk that has no second names gets real ones.
fn copy_all(from: &Path, to: &Path, is_object: bool) -> io::Result<()> {
    let kind = fs::symlink_metadata(from)?.file_type();
    if kind.is_dir() {
        private_folder(to)?;
        for entry in fs::read_dir(from)? {
            let name = entry?.file_name();
            let is_object = is_object || name == "objects";
            copy_all(&from.join(&name), &to.join(&name), is_object)?;
        }
        return Ok(());
    }
    if !kind.is_file() {
        let why = format!("{} is neither a file nor a folder", from.display());
        return Err(io::Error::other(why));
    }
    if is_object && fs::hard_link(from, to).is_ok() {
        return Ok(());
    }
    fs::copy(from, to).map(|_| ())
}

fn folder(all: &Path, number: i64) -> PathBuf {
    all.join(format!("data-{number}"))
}

fn number_of(folder: &fs::DirEntry) -> Option<i64> {
    let name = folder.file_name();
    name.to_str()?.strip_prefix("data-")?.parse().ok()
}

impl Copy {
    /// Only after the upgrade. One that fails again and again must not cost an older copy.
    pub async fn tell_and_drop_older(self) -> Reply<()> {
        println!(
            "This Orchard brought your data up to date. How it was before is in {}. \
             docs/start-on-linux.md says how to go back, also on a Mac.",
            folder(&self.all, self.number).display()
        );
        blocking(move || {
            if let Err(why) = self.drop_older() {
                eprintln!("An old copy of the data is still there. {}", sentence(&why));
            }
        })
        .await
    }

    fn drop_older(&self) -> Result<(), String> {
        let entries = fs::read_dir(&self.all).map_err(|error| error.to_string())?;
        let numbers = entries.flatten().filter_map(|one| number_of(&one));
        let mut others: Vec<_> = numbers.filter(|number| *number != self.number).collect();
        others.sort_unstable_by(|a, b| b.cmp(a));
        for number in others.into_iter().skip(KEPT - 1) {
            orchard_runner::remove(&folder(&self.all, number)).map_err(|e| e.to_string())?;
        }
        Ok(())
    }
}
