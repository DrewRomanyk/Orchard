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

pub use super::unsaved::Astray;
use super::{
    attached::quoted,
    before_upgrade::{self, DATABASE, PARTS, WITH_IT},
    blocking, fault,
    places::{self, Places},
    unsaved::{self, FOLDERS, Folders},
};
use crate::{
    data::{DataFolder, private_folder, read_private, write_private},
    desk::Reply,
    types::{Problem, Refusal},
};

/// Beside `private`. The older Orchard gives its next run the same name as the newer one did, and
/// would go on in what lies there. What the older data means itself comes back, see [`Folders`].
const OF_RUNS: [&str; 4] = ["work", "scratch", "readable", "kept"];

/// In `private`, and the older Orchard looks after what is there of a run that it knows. What it does not
/// know would stay for good, and a later run with the same name would take it for its own. The folders
/// themselves stay, see [`Places::plugin_notes`].
const ONE_OF_EACH_RUN: [&str; 2] = ["plugin-notes", "tool-logs"];

/// What SQLite can keep beside the database. The database goes first, because without it these
/// change nothing.
const OF_DATABASE: [&str; 4] = [
    DATABASE,
    "orchard.db-wal",
    "orchard.db-shm",
    "orchard.db-journal",
];

/// Says in a folder of newer data which unfinished work of the older data was not in its place.
const UNFINISHED: &str = "unfinished-work.txt";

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

/// What the owner types to go back, as one line for a shell.
pub fn command(program: &Path, data: &Path) -> String {
    let (program, data) = (quoted(program.as_os_str()), quoted(data.as_os_str()));
    format!("{program} go-back --data {data}")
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

    /// Where this data really is.
    pub fn data(&self) -> &Path {
        self.places.root()
    }

    /// Every run whose agent may still work, one line each. The older Orchard knows none of them and
    /// would start another agent beside it. `None` if nobody can read that in this data.
    pub async fn may_go_on(&self) -> Option<Vec<String>> {
        let runs = orchard_store::not_stopped(&self.places.database()).await;
        let line = |run: orchard_store::NotStopped| {
            let what = match (&*run.phase, run.of) {
                ("", _) => "A thread".into(),
                (phase, None) => phase.into(),
                (phase, Some(of)) => format!("{phase} of \"{of}\""),
            };
            let through = run.plugin.map(|plugin| format!(", through {plugin}"));
            let through = through.unwrap_or_default();
            let line = format!("{what}, run {}{through}", places::run_name(&run.worker));
            let line = line.split_whitespace().collect::<Vec<_>>().join(" ");
            orchard_runner::plain(line.as_bytes(), 200)
        };
        Some(runs.ok()?.into_iter().map(line).collect())
    }

    /// Every copy that is older than the data, the newest first.
    pub async fn copies(&self) -> Reply<Vec<Kept>> {
        // Data that nobody can read any more is a reason to go back.
        let now = orchard_store::data_number(&self.places.database()).await;
        let now = now.ok().flatten().unwrap_or(i64::MAX);
        if now > orchard_store::VERSION && now != i64::MAX {
            return Err(refused(format!(
                "A newer Orchard has used this data, so only the program of that one can go back. \
                 Run it like this: {}",
                command(Path::new("<its folder>/orchard"), self.data())
            )));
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

    /// Lays the copy ready. Unless this fails, going back is decided, and [`GoBack::finish`] has to
    /// follow.
    pub async fn decide(&self, number: i64) -> Reply<()> {
        let copy = before_upgrade::folder(&self.places.before_upgrades(), number);
        let found = orchard_store::data_number(&copy.join(DATABASE)).await;
        let is_whole = || {
            let parts = read_private(&copy.join(PARTS)).ok()?;
            let mut parts = parts.lines();
            Some(parts.all(|name| copy.join(name).exists()))
        };
        if found.ok().flatten() != Some(number) || is_whole() != Some(true) {
            return Err(refused(format!(
                "What is in {} is no whole copy of the data {number}, so nothing was changed.",
                copy.display()
            )));
        }
        let now = orchard_store::now_on_the_clock().await?;
        let newer = format!("newer-{}", now.replace(' ', "-").replace(':', ""));
        let going = going(&self.places.private());
        let new = going.with_extension("new");
        let made = lay_ready(&copy, &new, newer, &self.places).await;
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
        Ok(())
    }

    /// Unfinished work that this data says it has, and that is not there. An Orchard from before
    /// 2026-12-27 left it with the newer data when it went back.
    pub async fn missing(&self) -> Vec<Astray> {
        // Nobody may be able to read this data, and that is a reason to go back.
        let runs = orchard_store::runs_there(&self.places.database()).await;
        unsaved::missing(&runs.unwrap_or_default(), self.places.root())
    }

    /// Ends one that was decided, and says where everything of the newer data is now, and which
    /// unfinished work is not where the older data says. Every step is a new name for something, so it
    /// can break off after any of them. [`GoBack::end`] has to follow once the owner has heard that.
    pub async fn finish(&self) -> Reply<(PathBuf, Vec<Astray>)> {
        let (root, private) = (self.places.root().to_owned(), self.places.private());
        let list = going(&private).join(FOLDERS);
        let runs = orchard_store::runs_there(&database_of(&private)).await?;
        blocking(move || {
            let going = going(&private);
            // Closed to every worker and check, as all of this was before.
            let newer = private.join(at(&going.join("newer"), read_private)?);
            let of_private = newer.join("private");
            at(&newer, private_folder)?;
            at(&of_private, private_folder)?;
            // The program that decided it may not have known of this yet.
            if !list.exists() {
                let folders = Folders::guessed(&runs, &root, Some(&newer))?;
                write_private(&list, &folders.to_text())?;
            }
            let folders = folders_in(&list)?;
            let (copy, rest) = (going.join("copy"), going.join("rest"));
            if copy.exists() {
                // A run can wait for its end. Its way would lead nowhere then.
                let scratch = match at(&root.join("scratch"), |all| fs::read_dir(all)) {
                    Err(error) if error.kind() == io::ErrorKind::NotFound => None,
                    all => Some(all?),
                };
                for run in scratch.into_iter().flatten() {
                    at(&run?.path(), orchard_runner::remove_short_way)?;
                }
                for name in OF_RUNS {
                    move_away(&root, &newer, name)?;
                }
                for name in ["runs", "waits", "conversations"]
                    .iter()
                    .chain(&WITH_IT)
                    .chain(&OF_DATABASE)
                {
                    move_away(&private, &of_private, name)?;
                }
                let known: Vec<_> = runs
                    .iter()
                    .map(|run| places::run_name(&run.worker))
                    .collect();
                for name in ONE_OF_EACH_RUN {
                    move_unknown(&private.join(name), &of_private.join(name), &known)?;
                }
                rustix::fs::sync();
                // From now on, what is in its place can be the copy.
                at(&copy, |copy| fs::rename(copy, &rest))?;
                rustix::fs::sync();
                fault::point("going back");
            }
            if rest.join(DATABASE).exists() {
                folders.bring_back(&root);
                rustix::fs::sync();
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
                at(&rest.join(name), |part| {
                    fs::rename(part, private.join(name))
                })?;
                fault::point("going back");
            }
            rustix::fs::sync();
            let astray = folders.astray(&root);
            // For whoever wants to clean up later.
            if !astray.is_empty() {
                let words = astray.iter().map(|one| format!("{one}\n"));
                write_private(&newer.join(UNFINISHED), &words.collect::<String>())?;
            }
            Ok((newer, astray))
        })
        .await?
    }

    /// Until this is done, running it again says once more what [`GoBack::finish`] found.
    pub async fn end(&self) -> Reply<()> {
        fault::point("going back told");
        let going = going(&self.places.private());
        blocking(move || orchard_runner::remove(&going)).await??;
        Ok(())
    }
}

/// Whether somebody has to end it before an Orchard can start.
pub(super) fn broke_off(places: &Places) -> bool {
    going(&places.private()).exists()
}

fn going(private: &Path) -> PathBuf {
    private.join("going-back")
}

/// The database of one that broke off, wherever it is by now.
fn database_of(private: &Path) -> PathBuf {
    let going = going(private);
    let places = [going.join("copy"), going.join("rest")].map(|part| part.join(DATABASE));
    let found = places.into_iter().find(|place| place.exists());
    found.unwrap_or_else(|| private.join(DATABASE))
}

fn folders_in(list: &Path) -> io::Result<Folders> {
    let text = at(list, |list| fs::read_to_string(list))?;
    let why = || io::Error::other(format!("{} is no list of folders", list.display()));
    Folders::from_text(&text).ok_or_else(why)
}

/// `newer` is the name of the folder for everything that goes away.
async fn lay_ready(copy: &Path, new: &Path, newer: String, places: &Places) -> Reply<()> {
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
    // The copy that stays is untouched. Only what goes in its place starts nothing by itself.
    let database = new.join("copy").join(DATABASE);
    orchard_store::end_what_was_allowed(&database, &places.database()).await?;
    let runs = orchard_store::runs_there(&database).await?;
    let (noted, list) = (copy.join(FOLDERS), new.join(FOLDERS));
    let root = places.root().to_owned();
    blocking(move || {
        let folders = match noted.exists() {
            true => folders_in(&noted)?,
            false => Folders::guessed(&runs, &root, None)?,
        };
        write_private(&list, &folders.to_text())?;
        Ok::<_, Refusal>(())
    })
    .await??;
    blocking(rustix::fs::sync).await
}

/// The system does not say itself which file it means.
fn at<T>(path: &Path, act: impl FnOnce(&Path) -> io::Result<T>) -> io::Result<T> {
    act(path).map_err(|why| io::Error::new(why.kind(), format!("{}: {why}", path.display())))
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
    at(&from.join(name), |part| fs::rename(part, place))?;
    fault::point("going back");
    Ok(())
}

/// What is there of every run that is not one of these.
fn move_unknown(from: &Path, to: &Path, known: &[String]) -> io::Result<()> {
    if !fs::symlink_metadata(from).is_ok_and(|found| found.is_dir()) {
        return Ok(());
    }
    for one in fs::read_dir(from)? {
        let path = one?.path();
        let name = places::name_of(&path);
        let ends = [".log", ".new"].iter();
        let run = ends.fold(name, |name, end| name.strip_suffix(end).unwrap_or(name));
        if places::run_named(run).is_some() && !known.iter().any(|known| known == run) {
            at(to, private_folder)?;
            move_away(from, to, name)?;
        }
    }
    Ok(())
}

fn refused(why: String) -> Refusal {
    Refusal::new(Problem::Blocked, why)
}
