//! The way back from an upgrade: a copy of the data as an older Orchard left it.
//!
//! The database alone is not enough. It says where each branch in Orchard's git copies stands, and
//! Orchard takes nothing over that the database does not know. So the copies belong to it, and so
//! do the accounts that are paid by use. Everything else stays: runs are over, and the keys and
//! the folders of plugins have no number. Of folders with unfinished work it only notes which ones the
//! data means, because they can be large.

use std::{
    fs, io,
    path::{Path, PathBuf},
};

use super::{
    blocking, go_back,
    places::Places,
    sentence,
    unsaved::{FOLDERS, Folders},
};
use crate::{
    data::{private_folder, write_private},
    desk::Reply,
    types::{Problem, Refusal},
};

pub(super) const DATABASE: &str = "orchard.db";

/// What belongs to the database.
pub(super) const WITH_IT: [&str; 4] = ["accounts.json", "projects", "notes", "threads.git"];

/// The list of what a copy has beside the database. Without it, nobody would see that a part is gone.
pub(super) const PARTS: &str = "parts";

/// How many copies stay.
const KEPT: usize = 3;

pub struct Copy {
    all: PathBuf,
    number: i64,
}

/// Copies older data before anything changes it. `None` if this data needs no upgrade. `program` is
/// this one, for the owner who wants to go back.
pub async fn copy(places: &Places, program: &Path) -> Reply<Option<Copy>> {
    let number = orchard_store::data_number(&places.database()).await?;
    let Some(number) = number.filter(|number| *number < orchard_store::VERSION) else {
        return Ok(None);
    };
    let all = places.before_upgrades();
    match write(places, &all, number).await {
        Ok(()) => {
            println!(
                "An older Orchard left this data, and this one has to change it. How it was before \
                 is in {}. To go back to that, stop Orchard and run this: {}",
                folder(&all, number).display(),
                go_back::command(program, places.root())
            );
            Ok(Some(Copy { all, number }))
        }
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

async fn write(places: &Places, all: &Path, number: i64) -> Reply<()> {
    let (new, whole) = (all.join("new"), folder(all, number));
    let (all, making) = (all.to_owned(), new.clone());
    blocking(move || {
        private_folder(&all)?;
        // What a Host was still writing or removing when it died.
        for one in fs::read_dir(&all)? {
            let one = one?;
            if is_half(&one.file_name().to_string_lossy()) {
                orchard_runner::remove(&one.path())?;
            }
        }
        private_folder(&making)?;
        Ok::<_, Refusal>(())
    })
    .await??;
    let copied = async {
        copy_whole(&places.private(), &new).await?;
        let runs = orchard_store::runs_there(&new.join(DATABASE)).await?;
        let (from, root) = (new.clone(), places.root().to_owned());
        blocking(move || {
            write_private(&from.join(FOLDERS), &Folders::of(&runs, &root)?.to_text())?;
            let parts = fs::read_to_string(from.join(PARTS))?;
            write_private(&from.join(PARTS), &format!("{parts}{FOLDERS}\n"))?;
            // The upgrade must not reach the disk before this does.
            rustix::fs::sync();
            // An upgrade that broke off left one of the same data, or of older data.
            orchard_runner::remove(&whole)?;
            fs::rename(&from, &whole)?;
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

/// Copies the database, reads all of it once, and copies what belongs to it.
pub(super) async fn copy_whole(from: &Path, to: &Path) -> Reply<()> {
    orchard_store::copy_data(&from.join(DATABASE), &to.join(DATABASE)).await?;
    let (from, to) = (from.to_owned(), to.to_owned());
    blocking(move || {
        let mut parts = String::new();
        for name in WITH_IT {
            if from.join(name).try_exists()? {
                copy_all(&from.join(name), &to.join(name), false)?;
                parts.push_str(name);
                parts.push('\n');
            }
        }
        write_private(&to.join(PARTS), &parts)?;
        Ok::<_, Refusal>(())
    })
    .await?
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

pub(super) fn folder(all: &Path, number: i64) -> PathBuf {
    all.join(format!("data-{number}"))
}

/// Of all copies there, the newest first. Anything else in there belongs to the owner.
pub(super) fn numbers(all: &Path) -> io::Result<Vec<i64>> {
    let entries = match fs::read_dir(all) {
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(vec![]),
        entries => entries?,
    };
    let number = |one: fs::DirEntry| {
        let number = one.file_name().to_str()?.strip_prefix("data-")?.parse();
        number
            .ok()
            .filter(|number| folder(all, *number) == one.path())
    };
    let mut numbers: Vec<_> = entries.flatten().filter_map(number).collect();
    numbers.sort_unstable_by(|a, b| b.cmp(a));
    Ok(numbers)
}

/// A copy that Orchard did not finish, or one that it did not finish removing.
fn is_half(name: &str) -> bool {
    let removed = [".new.", ".data-"].iter().any(|own| name.starts_with(own));
    name == "new" || removed && name.ends_with(".old")
}

impl Copy {
    /// Only after the upgrade. One that fails again and again must not cost an older copy.
    pub async fn drop_older(self) -> Reply<()> {
        blocking(move || {
            let older = numbers(&self.all).map_err(orchard_runner::Error::from);
            let dropped = older.and_then(|all| {
                let others = all.into_iter().filter(|number| *number != self.number);
                let mut older = others.skip(KEPT - 1);
                older.try_for_each(|number| orchard_runner::remove(&folder(&self.all, number)))
            });
            if let Err(why) = dropped {
                eprintln!(
                    "An old copy of the data is still there. {}",
                    sentence(&why.to_string())
                );
            }
        })
        .await
    }
}
