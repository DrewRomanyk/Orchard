//! Folders with unfinished work, each of them the only copy. The data says by the name of the run where
//! one is, and data that went back gives the same name again to another run. So a copy of the data notes
//! which folders it means.

use std::{
    ffi::OsStr,
    fmt, fs, io,
    path::{Path, PathBuf},
    time::UNIX_EPOCH,
};

use orchard_store::RunThere;

use super::{attached::quoted, fault, places};

/// The name of that list in a copy.
pub(super) const FOLDERS: &str = "folders";

const WORK: &str = "work";
const KEPT: &str = "kept";

/// Which folder it is, also once it has another place on the same disk. A number is used again after its
/// folder is gone, so when that was made belongs to it, as far as the disk says so.
#[derive(Clone, Copy, PartialEq, Eq)]
struct Id {
    number: u64,
    made: u128,
}

/// A folder that the data means.
struct Folder {
    /// [`WORK`] or [`KEPT`].
    place: String,
    run: String,
    /// `None` if it was not there.
    id: Option<Id>,
    /// Nobody noted which one the data means, and this one can be another.
    is_unsure: bool,
    /// The data itself says that this folder was kept.
    is_said: bool,
    /// The data says that Git has the edits of this run.
    is_saved: bool,
}

/// What one looked for a folder finds, and whether that is unsure.
type Found = (Option<Id>, bool);

pub(super) struct Folders(Vec<Folder>);

/// Unfinished work that is not where the data says, or may not be.
pub struct Astray {
    run: String,
    place: PathBuf,
    is_said: bool,
    is_there: bool,
    /// It is surely the first of `folders`.
    is_sure: bool,
    /// One of these can be put in its place.
    fits: bool,
    folders: Vec<PathBuf>,
    /// Orchard's Git copies that have edits of such a run, under `name`.
    saved: Vec<PathBuf>,
    name: String,
}

impl Folders {
    /// What this data means, while all of it is still in its place.
    pub(super) fn of(runs: &[RunThere], root: &Path) -> io::Result<Self> {
        Self::found(runs, |place, one| {
            let run = places::run_name(&one.worker);
            Ok((id_of(&at(root, place, &run))?, false))
        })
    }

    /// The same for a copy that has no such list. What is in its place now can be from another run if
    /// this data went back before. `newer` is where some of it can be already.
    pub(super) fn guessed(
        runs: &[RunThere],
        root: &Path,
        newer: Option<&Path>,
    ) -> io::Result<Self> {
        let private = root.join("private");
        Self::found(runs, |place, one| {
            let run = places::run_name(&one.worker);
            let moved = newer.into_iter().flat_map(|newer| named(newer, &run));
            let moved = moved.filter(|folder| is_of(folder, place));
            for folder in [at(root, place, &run)].into_iter().chain(moved) {
                if let Some(id) = id_of(&folder)? {
                    let is_expected = match place == KEPT {
                        true => one.kept,
                        false => !one.settled,
                    };
                    let mut others = everywhere(&private, &run).into_iter();
                    let is_unsure = !is_expected
                        || others.any(|other| other != folder)
                        || !saved_in_git(&private, &reference(&run), one.saved).is_empty();
                    return Ok((Some(id), is_unsure));
                }
            }
            Ok((None, true))
        })
    }

    /// What the data says itself, wherever that is now.
    fn said(runs: &[RunThere]) -> Self {
        let all = Self::found(runs, |place, one| Ok((None, place == WORK && !one.settled)));
        Self(all.map_or(vec![], |all| all.0))
    }

    fn found(
        runs: &[RunThere],
        look: impl Fn(&str, &RunThere) -> io::Result<Found>,
    ) -> io::Result<Self> {
        let mut all = Vec::new();
        for one in runs {
            for place in [WORK, KEPT] {
                let (id, is_unsure) = look(place, one)?;
                let is_said = one.kept && place == KEPT;
                // The edits can be somewhere else if nobody had looked at them, and also if an Orchard
                // looked only after they had gone away, and so found nothing.
                let is_open =
                    place == WORK && !(one.kept || one.saved) && (is_unsure || one.settled);
                if id.is_some() || is_said || is_open {
                    all.push(Folder {
                        place: place.into(),
                        run: places::run_name(&one.worker),
                        id,
                        is_unsure,
                        is_said,
                        is_saved: one.saved,
                    });
                }
            }
        }
        Ok(Self(all))
    }

    pub(super) fn to_text(&self) -> String {
        let line = |one: &Folder| {
            let (number, made) = one.id.map_or((0, 0), |id| (id.number, id.made));
            let mut line = format!("{} {} {number} {made}", one.place, one.run);
            for (word, holds) in [
                ("gone", one.id.is_none()),
                ("unsure", one.is_unsure),
                ("said", one.is_said),
                ("saved", one.is_saved),
            ] {
                if holds {
                    line = format!("{line} {word}");
                }
            }
            line + "\n"
        };
        self.0.iter().map(line).collect()
    }

    /// `None` if this is no such list.
    pub(super) fn from_text(text: &str) -> Option<Self> {
        let folder = |line: &str| {
            let words: Vec<_> = line.split(' ').collect();
            let (&[place, run, number, made], rest) = words.split_first_chunk()?;
            let id = Id {
                number: number.parse().ok()?,
                made: made.parse().ok()?,
            };
            let known = ["gone", "unsure", "said", "saved"];
            let is_list = [WORK, KEPT].contains(&place) && rest.iter().all(|w| known.contains(w));
            let has = |word| rest.contains(&word);
            is_list.then(|| Folder {
                place: place.into(),
                run: run.into(),
                id: (!has("gone")).then_some(id),
                is_unsure: has("unsure"),
                is_said: has("said"),
                is_saved: has("saved"),
            })
        };
        text.lines().map(folder).collect::<Option<_>>().map(Self)
    }

    /// Moves every one of them that went away with newer data back to its place, and nothing over what is
    /// there. One that cannot go back is told by [`Folders::astray`].
    pub(super) fn bring_back(&self, root: &Path) {
        for one in &self.0 {
            let place = at(root, &one.place, &one.run);
            let Some(found) = one.away(root, &place) else {
                continue;
            };
            if let Err(why) = orchard_runner::park(&found, &place) {
                eprintln!("{} stays where it is: {why}", found.display());
            }
            fault::point("going back");
        }
    }

    /// What is not where this data says.
    pub(super) fn astray(&self, root: &Path) -> Vec<Astray> {
        self.0.iter().filter_map(|one| one.astray(root)).collect()
    }
}

impl Folder {
    /// Where it is, if that is not its place and somebody can tell.
    fn away(&self, root: &Path, place: &Path) -> Option<PathBuf> {
        let is_it = |path: &PathBuf| self.id.is_some() && id_of(path).ok().flatten() == self.id;
        if is_it(&place.to_owned()) {
            return None;
        }
        let mut all = everywhere(&root.join("private"), &self.run).into_iter();
        all.find(is_it)
    }

    fn astray(&self, root: &Path) -> Option<Astray> {
        let (place, private) = (at(root, &self.place, &self.run), root.join("private"));
        // What nobody can look at counts as gone.
        let there = id_of(&place).ok().flatten();
        // Without a number, somebody put it back or it never went.
        let is_it = there.is_some() && (self.id.is_none() || self.id == there);
        if is_it && (self.id.is_none() || !self.is_unsure) {
            return None;
        }
        let away = self.away(root, &place);
        let is_sure = away.is_some();
        let folders = match away {
            Some(folder) => vec![folder],
            None => everywhere(&private, &self.run),
        };
        let name = reference(&self.run);
        let saved = match is_sure {
            true => vec![],
            false => saved_in_git(&private, &name, self.is_saved),
        };
        // It can be right that nothing is left: its edits were saved in time, or there were none. Of one
        // that was kept that is only sure if it was gone before anybody went back.
        let may_be_over = !self.is_said || self.id.is_none() && !self.is_unsure;
        if there.is_none() && folders.is_empty() && saved.is_empty() && may_be_over {
            return None;
        }
        let is_only = folders.len() == 1 && saved.is_empty();
        Some(Astray {
            run: self.run.clone(),
            place,
            is_said: self.is_said,
            is_there: there.is_some(),
            is_sure,
            // The number tells that any other one is not it.
            fits: there.is_none() && (is_sure || self.is_said && self.id.is_none() && is_only),
            folders,
            saved,
            name,
        })
    }
}

/// What this data says that it has, and that is not there.
pub(super) fn missing(runs: &[RunThere], root: &Path) -> Vec<Astray> {
    Folders::said(runs).astray(root)
}

fn at(root: &Path, place: &str, run: &str) -> PathBuf {
    root.join(place).join(run)
}

fn id_of(folder: &Path) -> io::Result<Option<Id>> {
    use std::os::unix::fs::MetadataExt;
    let about = match fs::symlink_metadata(folder) {
        Ok(about) => about,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(why) => {
            let words = format!("{}: {why}", folder.display());
            return Err(io::Error::new(why.kind(), words));
        }
    };
    // Not every disk says that.
    let made = about.created().ok();
    let made = made.and_then(|made| made.duration_since(UNIX_EPOCH).ok());
    Ok(Some(Id {
        number: about.ino(),
        made: made.map_or(0, |made| made.as_nanos()),
    }))
}

/// Every folder of newer data, in the order of their names.
fn all_newer(private: &Path) -> Vec<PathBuf> {
    entries(private, |name| name.starts_with("newer-"))
}

/// Every folder of a run with this name that went away with newer data.
fn everywhere(private: &Path, run: &str) -> Vec<PathBuf> {
    let newer = all_newer(private);
    newer.iter().flat_map(|one| named(one, run)).collect()
}

/// The same in one folder of newer data. Going back gives a second one of a kind the name `kept-2`.
fn named(newer: &Path, run: &str) -> Vec<PathBuf> {
    let kinds = entries(newer, |name| {
        [WORK, KEPT].iter().any(|place| is_kind(name, place))
    });
    let folders = kinds.into_iter().map(|kind| kind.join(run));
    folders
        .filter(|folder| fs::symlink_metadata(folder).is_ok())
        .collect()
}

fn is_of(folder: &Path, place: &str) -> bool {
    let kind = folder.parent().and_then(Path::file_name);
    is_kind(&kind.unwrap_or_default().to_string_lossy(), place)
}

fn is_kind(name: &str, place: &str) -> bool {
    let rest = name.strip_prefix(place);
    rest.is_some_and(|rest| rest.is_empty() || rest.starts_with('-'))
}

/// Of two ways back in one second, the later one leaves its Git copies in `projects-2`. Something like
/// `projects-old` is not from Orchard, and must not stand in for a copy that is.
fn is_moved(name: &str, kind: &str) -> bool {
    let number = name
        .strip_prefix(kind)
        .and_then(|rest| rest.strip_prefix('-'));
    let number = number.and_then(|number| number.parse::<u32>().ok());
    name == kind || number.is_some_and(|n| n > 1 && name == format!("{kind}-{n}"))
}

fn entries(folder: &Path, is_one: impl Fn(&str) -> bool) -> Vec<PathBuf> {
    let all = fs::read_dir(folder).into_iter().flatten().flatten();
    let all = all.filter(|one| is_one(&one.file_name().to_string_lossy()));
    let mut all: Vec<_> = all.map(|one| one.path()).collect();
    all.sort_unstable();
    all
}

/// Where Orchard's Git copies have what this run had not saved.
fn reference(run: &str) -> String {
    let (phase, generation) = run.rsplit_once('-').unwrap_or((run, ""));
    format!("refs/orchard/aside/{phase}/{generation}")
}

/// The Git copies with such edits that the data of now does not know. A task shows those that it knows.
fn saved_in_git(private: &Path, name: &str, is_known: bool) -> Vec<PathBuf> {
    let now = saved_there(private, name, |one, kind| one == kind);
    let mut newer: Vec<_> = all_newer(private)
        .iter()
        .flat_map(|one| saved_there(&one.join("private"), name, is_moved))
        .collect();
    newer.retain(|(_, commit)| !now.iter().any(|(_, known)| known == commit));
    let now = now.into_iter().filter(|_| !is_known);
    now.chain(newer).map(|(copy, _)| copy).collect()
}

/// Each Git copy in this private folder that has the name, and its commit there.
fn saved_there(
    private: &Path,
    name: &str,
    is_kind: fn(&str, &str) -> bool,
) -> Vec<(PathBuf, String)> {
    let of = |kind: &'static str| entries(private, move |name| is_kind(name, kind));
    let all = ["projects", "notes"].into_iter().flat_map(of);
    let all = all.flat_map(|kind| entries(&kind, |_| true));
    let all = all.chain(of("threads.git"));
    let commit = |copy: &Path| {
        // Git writes the newest one here, and may later move it into the list.
        if let Ok(commit) = fs::read_to_string(copy.join(name)) {
            return Some(commit.trim().to_owned());
        }
        let packed = fs::read_to_string(copy.join("packed-refs")).ok()?;
        let mut packed = packed.lines().filter_map(|line| line.split_once(' '));
        packed.find_map(|(commit, one)| (one == name).then(|| commit.to_owned()))
    };
    all.filter_map(|copy| commit(&copy).map(|commit| (copy, commit)))
        .collect()
}

impl fmt::Display for Astray {
    fn fmt(&self, to: &mut fmt::Formatter<'_>) -> fmt::Result {
        let (run, place) = (&self.run, self.place.display());
        match (self.is_there, self.is_said) {
            (true, _) => write!(
                to,
                "In {place} is unfinished work of run {run}, or of another run with the same name."
            )?,
            (false, true) => write!(
                to,
                "The data says that unfinished work of run {run} is in {place}, and it is not there."
            )?,
            (false, false) => write!(
                to,
                "Run {run} can have left unfinished work that no task shows."
            )?,
        }
        if self.folders.is_empty() && self.saved.is_empty() {
            return match self.is_there {
                true => Ok(()),
                false => write!(
                    to,
                    " It is in no folder of newer data either. If you deleted its project since, it \
                     went with that."
                ),
            };
        }
        match (self.is_sure, self.is_there) {
            (true, _) => write!(to, " It is here:")?,
            (false, true) => write!(to, " This has that name too:")?,
            (false, false) => write!(to, " Look whether this is it:")?,
        }
        for one in &self.folders {
            write!(to, "\n  {}", one.display())?;
        }
        for copy in &self.saved {
            let copy = quoted(copy.as_os_str());
            write!(to, "\n  git -C {copy} show {}", self.name)?;
        }
        if let ([one], true) = (&*self.folders, self.fits) {
            let above = self.place.parent().map_or(OsStr::new("."), Path::as_os_str);
            write!(
                to,
                "\nThis puts it back while Orchard is stopped: mkdir -p {} && mv {} {}",
                quoted(above),
                quoted(one.as_os_str()),
                quoted(self.place.as_os_str())
            )?;
        }
        Ok(())
    }
}
