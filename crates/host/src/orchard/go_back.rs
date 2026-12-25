//! `orchard go-back`: the data as it was before an upgrade, for the older Orchard.
//!
//! The copy is first laid ready in a folder of its own. Until that folder has its name, nothing is
//! changed. From then on going back is decided: no Orchard of this version starts, and the next
//! `orchard go-back` ends what is left. Nothing of the newer data is deleted.

use std::{
    fs, io,
    path::{Path, PathBuf},
    time::UNIX_EPOCH,
};

use super::{
    before_upgrade::{self, DATABASE, WITH_IT},
    blocking, fault,
    places::Places,
};
use crate::{
    data::{DataFolder, private_folder, read_private, write_private},
    desk::Reply,
    types::{Problem, Refusal},
};

/// Beside `private`. The older Orchard gives its next run the same name as the newer one did, and
/// would go on in what lies there.
const OF_RUNS: [&str; 4] = ["work", "scratch", "readable", "kept"];

/// What SQLite can keep beside the database. The database goes first, because without it these
/// change nothing.
const OF_DATABASE: [&str; 4] = [
    DATABASE,
    "orchard.db-wal",
    "orchard.db-shm",
    "orchard.db-journal",
];

/// The data of an Orchard that does not run, held for as long as this value lives.
pub struct GoBack {
    places: Places,
    _held: DataFolder,
}

/// A copy from before an upgrade.
pub struct Kept {
    pub number: i64,
    /// When it was made, on the owner's clock.
    pub made: String,
}

impl GoBack {
    pub fn open(data: &Path) -> Reply<Self> {
        let private = data.join("private");
        if !private.join(DATABASE).exists() && !going(&private).exists() {
            return Err(refused(format!(
                "There is no data of Orchard in {}.",
                data.display()
            )));
        }
        let held = DataFolder::open(data)?;
        let places = Places::open(held.path())?;
        Ok(Self {
            places,
            _held: held,
        })
    }

    /// An earlier one broke off after it was decided.
    pub fn is_half_done(&self) -> bool {
        broke_off(&self.places)
    }

    /// Every copy that is older than the data, the newest first.
    pub async fn copies(&self) -> Reply<Vec<Kept>> {
        // Data that nobody can read any more is a reason to go back.
        let now = orchard_store::data_number(&self.places.database()).await;
        let now = now.ok().flatten().unwrap_or(i64::MAX);
        if now > orchard_store::VERSION && now != i64::MAX {
            return Err(refused(
                "A newer Orchard has used this data. Run `orchard go-back` of that one.".into(),
            ));
        }
        let all = self.places.before_upgrades();
        let mut copies = Vec::new();
        for number in before_upgrade::numbers(&all)? {
            let database = before_upgrade::folder(&all, number).join(DATABASE);
            if number < now && database.exists() {
                let made = fs::metadata(database)?.modified()?;
                let made = made.duration_since(UNIX_EPOCH).unwrap_or_default();
                let made = orchard_store::on_the_clock(made.as_secs().cast_signed()).await?;
                copies.push(Kept { number, made });
            }
        }
        Ok(copies)
    }

    /// Says where everything of the newer data is now.
    pub async fn to(&self, number: i64) -> Reply<PathBuf> {
        let copy = before_upgrade::folder(&self.places.before_upgrades(), number);
        let found = orchard_store::data_number(&copy.join(DATABASE)).await;
        if found.ok().flatten() != Some(number) {
            return Err(refused(format!(
                "What is in {} is no whole copy of the data {number}, so nothing was changed.",
                copy.display()
            )));
        }
        let now = orchard_store::now_on_the_clock().await?;
        let newer = format!("newer-{}", now.replace(' ', "-").replace(':', ""));
        let going = going(&self.places.private());
        let new = going.with_extension("new");
        let made = lay_ready(&copy, &new, newer).await;
        if let Err(refusal) = made {
            // It can fill the disk.
            let _ = blocking(move || orchard_runner::remove(&new)).await;
            return Err(refused(format!(
                "The copy cannot be used, so nothing was changed. {}",
                refusal.message
            )));
        }
        blocking(move || {
            fs::rename(&new, &going)?;
            rustix::fs::sync();
            Ok::<_, Refusal>(())
        })
        .await??;
        fault::point("going back");
        self.finish().await
    }

    /// Ends one that was decided. Every step is a new name for something, so it can break off after
    /// any of them.
    pub async fn finish(&self) -> Reply<PathBuf> {
        let (root, private) = (self.places.root().to_owned(), self.places.private());
        blocking(move || {
            let going = going(&private);
            // Closed to every worker and check, as all of this was before.
            let newer = private.join(read_private(&going.join("newer"))?);
            let of_private = newer.join("private");
            private_folder(&newer)?;
            private_folder(&of_private)?;
            let (copy, rest) = (going.join("copy"), going.join("rest"));
            if copy.exists() {
                for name in OF_RUNS {
                    move_away(&root, &newer, name)?;
                }
                for name in ["runs"].iter().chain(&WITH_IT).chain(&OF_DATABASE) {
                    move_away(&private, &of_private, name)?;
                }
                rustix::fs::sync();
                // From now on, what is in its place can be the copy.
                fs::rename(&copy, &rest)?;
                rustix::fs::sync();
                fault::point("going back");
            }
            // The database is last. Another Orchard may have made an empty one meanwhile.
            for name in WITH_IT.iter().chain(&[DATABASE]) {
                if !rest.join(name).exists() {
                    continue;
                }
                match *name == DATABASE {
                    true => {
                        for name in OF_DATABASE {
                            move_away(&private, &of_private, name)?;
                        }
                    }
                    false => move_away(&private, &of_private, name)?,
                }
                fs::rename(rest.join(name), private.join(name))?;
                fault::point("going back");
            }
            rustix::fs::sync();
            orchard_runner::remove(&going)?;
            Ok(newer)
        })
        .await?
    }
}

/// Whether somebody has to end it before an Orchard can start.
pub(super) fn broke_off(places: &Places) -> bool {
    going(&places.private()).exists()
}

fn going(private: &Path) -> PathBuf {
    private.join("going-back")
}

/// `newer` is the name of the folder for everything that goes away.
async fn lay_ready(copy: &Path, new: &Path, newer: String) -> Reply<()> {
    let folder = new.to_owned();
    blocking(move || {
        orchard_runner::remove(&folder)?;
        private_folder(&folder)?;
        private_folder(&folder.join("copy"))?;
        write_private(&folder.join("newer"), &newer)?;
        Ok::<_, Refusal>(())
    })
    .await??;
    before_upgrade::copy_whole(copy, &new.join("copy")).await?;
    blocking(rustix::fs::sync).await
}

/// Never replaces anything there.
fn move_away(from: &Path, to: &Path, name: &str) -> io::Result<()> {
    let is_there = |path: &Path| fs::symlink_metadata(path).is_ok();
    if !is_there(&from.join(name)) {
        return Ok(());
    }
    let mut place = to.join(name);
    for n in 2.. {
        if !is_there(&place) {
            break;
        }
        place = to.join(format!("{name}-{n}"));
    }
    fs::rename(from.join(name), place)?;
    fault::point("going back");
    Ok(())
}

fn refused(why: String) -> Refusal {
    Refusal::new(Problem::Blocked, why)
}
