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
    /// Nobody noted which one the data means, and another one had this name too or none was there.
    is_unsure: bool,
}

pub(super) struct Folders(Vec<Folder>);

/// Unfinished work that is not where the data says, or may not be.
pub struct Astray {
    run: String,
    place: PathBuf,
    is_there: bool,
    lies: Lies,
}

enum Lies {
    /// Surely this one.
    In(PathBuf),
    /// By their names.
    Perhaps(Vec<PathBuf>),
    /// The newer Orchard saved it, in these copies and under this name.
    Saved(Vec<PathBuf>, String),
}

impl Folders {
    /// What this data means, while all of it is still in its place.
    pub(super) fn of(runs: &[RunThere], root: &Path) -> io::Result<Self> {
        Self::found(runs, |place, run| {
            Ok((id_of(&at(root, place, run))?, false))
        })
    }

    /// The same for a copy that has no such list. What is in its place now can only be from another run
    /// if this data went back before. `newer` is where some of it can be already.
    pub(super) fn guessed(
        runs: &[RunThere],
        root: &Path,
        newer: Option<&Path>,
    ) -> io::Result<Self> {
        let private = root.join("private");
        Self::found(runs, |place, run| {
            let moved = newer.into_iter().flat_map(|newer| named(newer, run));
            let moved = moved.filter(|folder| is_of(folder, place));
            for folder in [at(root, place, run)].into_iter().chain(moved) {
                if let Some(id) = id_of(&folder)? {
                    let mut others = everywhere(&private, run).into_iter();
                    let is_unsure = others.any(|other| other != folder);
                    return Ok((Some(id), is_unsure));
                }
            }
            Ok((None, true))
        })
    }

    /// Only what the data says itself.
    fn only_kept(runs: &[RunThere]) -> Self {
        let kept = runs.iter().filter(|run| run.kept).map(|run| Folder {
            place: KEPT.into(),
            run: places::run_name(&run.worker),
            id: None,
            is_unsure: false,
        });
        Self(kept.collect())
    }

    fn found(
        runs: &[RunThere],
        look: impl Fn(&str, &str) -> io::Result<(Option<Id>, bool)>,
    ) -> io::Result<Self> {
        let mut all = Vec::new();
        for one in runs {
            let run = places::run_name(&one.worker);
            for place in [WORK, KEPT] {
                let (id, is_unsure) = look(place, &run)?;
                if id.is_some() || one.kept && place == KEPT {
                    all.push(Folder {
                        place: place.into(),
                        run: run.clone(),
                        id,
                        is_unsure,
                    });
                }
            }
        }
        Ok(Self(all))
    }

    pub(super) fn to_text(&self) -> String {
        let line = |one: &Folder| {
            let id = match one.id {
                Some(id) => format!("{} {}", id.number, id.made),
                None => "none".into(),
            };
            let unsure = if one.is_unsure { " unsure" } else { "" };
            format!("{} {} {id}{unsure}\n", one.place, one.run)
        };
        self.0.iter().map(line).collect()
    }

    /// `None` if this is no such list.
    pub(super) fn from_text(text: &str) -> Option<Self> {
        let folder = |line: &str| {
            let words: Vec<_> = line.split(' ').collect();
            let (&[place, run], rest) = words.split_first_chunk()?;
            let (id, is_unsure) = match *rest {
                ["none"] => (None, false),
                ["none", "unsure"] => (None, true),
                [number, made] => (Some((number, made)), false),
                [number, made, "unsure"] => (Some((number, made)), true),
                _ => return None,
            };
            let id = match id {
                Some((number, made)) => Some(Id {
                    number: number.parse().ok()?,
                    made: made.parse().ok()?,
                }),
                None => None,
            };
            [WORK, KEPT].contains(&place).then(|| Folder {
                place: place.into(),
                run: run.into(),
                id,
                is_unsure,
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
        let is_it = there.is_some() && self.id == there;
        // Somebody can have put it back.
        let is_back = there.is_some() && self.id.is_none();
        let named = everywhere(&private, &self.run);
        // It was gone already when nobody had gone back yet, so the owner took it.
        let is_theirs = self.id.is_none() && !self.is_unsure && named.is_empty();
        if is_it && !self.is_unsure || is_back || is_theirs {
            return None;
        }
        let lies = match self.away(root, &place) {
            Some(found) => Lies::In(found),
            // Its edits were saved when it went, or there were none.
            None if self.place == WORK && named.is_empty() => {
                let (copies, name) = saved_in_git(&private, &self.run);
                if copies.is_empty() {
                    return None;
                }
                Lies::Saved(copies, name)
            }
            None => Lies::Perhaps(named),
        };
        Some(Astray {
            run: self.run.clone(),
            place,
            is_there: there.is_some(),
            lies,
        })
    }
}

/// What this data says that it kept, and that is not there.
pub(super) fn missing(runs: &[RunThere], root: &Path) -> Vec<Astray> {
    Folders::only_kept(runs).astray(root)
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

/// Every folder of a run with this name that went away with newer data, in the order of their names.
fn everywhere(private: &Path, run: &str) -> Vec<PathBuf> {
    let newer = entries(private, |name| name.starts_with("newer-"));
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

fn entries(folder: &Path, is_one: impl Fn(&str) -> bool) -> Vec<PathBuf> {
    let all = fs::read_dir(folder).into_iter().flatten().flatten();
    let all = all.filter(|one| is_one(&one.file_name().to_string_lossy()));
    let mut all: Vec<_> = all.map(|one| one.path()).collect();
    all.sort_unstable();
    all
}

/// Where newer data has edits of this run that the data of now has not, and their name there.
fn saved_in_git(private: &Path, run: &str) -> (Vec<PathBuf>, String) {
    let (phase, generation) = run.rsplit_once('-').unwrap_or((run, ""));
    let name = format!("refs/orchard/aside/{phase}/{generation}");
    let has = |copy: &Path| {
        let packed = fs::read_to_string(copy.join("packed-refs")).unwrap_or_default();
        let mut packed = packed.lines().filter_map(|line| line.split_once(' '));
        copy.join(&name).is_file() || packed.any(|(_, one)| one == name)
    };
    let copies = |of: &Path| {
        let all = ["projects", "notes"].map(|kind| of.join(kind));
        let all = all.iter().flat_map(|kind| entries(kind, |_| true));
        let mut all: Vec<_> = all.chain([of.join("threads.git")]).collect();
        all.retain(|copy| has(copy));
        all
    };
    let found = match copies(private).is_empty() {
        true => {
            let newer = entries(private, |name| name.starts_with("newer-"));
            let newer = newer.iter().map(|one| one.join("private"));
            newer.flat_map(|one| copies(&one)).collect()
        }
        false => vec![],
    };
    (found, name)
}

impl fmt::Display for Astray {
    fn fmt(&self, to: &mut fmt::Formatter<'_>) -> fmt::Result {
        let (run, place) = (&self.run, self.place.display());
        if let Lies::Saved(copies, name) = &self.lies {
            write!(
                to,
                "Run {run} had not saved everything when that copy was made. The newer Orchard saved the \
                 rest, and the older one does not know that. You can read it like this:"
            )?;
            return copies.iter().try_for_each(|copy| {
                let copy = quoted(copy.as_os_str());
                write!(to, "\n  git -C {copy} show {name}")
            });
        }
        match self.is_there {
            true => write!(
                to,
                "The data says that unfinished work of run {run} is in {place}. What is there may be from \
                 another run with the same name."
            )?,
            false => write!(
                to,
                "The data says that unfinished work of run {run} is in {place}, and it is not there."
            )?,
        }
        let all: &[PathBuf] = match &self.lies {
            Lies::In(one) => {
                write!(to, " It is here:")?;
                std::slice::from_ref(one)
            }
            Lies::Perhaps(all) if all.is_empty() => {
                return write!(
                    to,
                    " It is in no folder of newer data either. If you deleted its project since, it \
                     went with that."
                );
            }
            Lies::Perhaps(all) => {
                write!(to, " Look whether this is it:")?;
                all
            }
            Lies::Saved(..) => &[],
        };
        for one in all {
            write!(to, "\n  {}", one.display())?;
        }
        if let ([one], false) = (all, self.is_there) {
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
