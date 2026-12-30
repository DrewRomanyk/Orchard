#![cfg_attr(on_a_mac_too, doc = "Only a Mac has processes that hide")]

use std::{
    collections::{HashMap, HashSet},
    ffi::OsString,
    fs, io,
    mem::replace,
    path::{Path, PathBuf},
    time::{Duration, Instant},
};

use rustix::process::Signal;
use sysinfo::{Pid, ProcessRefreshKind, ProcessesToUpdate, System, UpdateKind};

use super::Traces;
use crate::{
    group::{Recorded, Seen, Stopped, Table, Tree, listed},
    short_way::all_ways,
};

const GRACE: Duration = Duration::from_secs(2);
const LIMIT: Duration = Duration::from_secs(10);
/// One that is ended can have started another one just before.
const ROUNDS: usize = 5;
/// So long it looks until nothing new comes. A Mac starts programs of its own all the time.
const UNTIL_QUIET: Duration = Duration::from_secs(6);

/// How often it asks about a program that `ps` did not show whole.
const TRIES: usize = 3;
/// Only these tell a program where its temporary files go. Others can have the same folder by chance:
/// a shell of the owner's that was there keeps it in `PWD` and `OLDPWD`.
const MARKS: [&str; 2] = [" TMPDIR=", " CLAUDE_CODE_TMPDIR="];
/// With another one, `ps` and `lsof` write a letter such as `é` in signs of their own.
const LETTERS: &str = "en_US.UTF-8";

type Told = HashMap<u32, String>;

impl Traces {
    /// After the group has ended. `tree` gets what surely belongs to the run, and `unsure` what only
    /// looks like it. That one can show nothing any more at the next look, so whoever tries again gives
    /// the same list. The line for the log is there however this ends.
    pub(crate) fn stop(
        &self,
        tree: &mut Tree,
        guard: &Recorded,
        unsure: &mut Vec<Seen>,
        meanwhile: &mut dyn FnMut(),
    ) -> (io::Result<Stopped>, Option<String>) {
        let mut near = None;
        let stopped = self.rounds(tree, guard, unsure, &mut near, meanwhile);
        if near.is_none() && !unsure.is_empty() {
            if let Ok(table) = Table::read() {
                *unsure = table.still(std::mem::take(unsure));
            }
            let said = working(unsure).ok().flatten().unwrap_or_default();
            near = self.near(Some(&said), &numbers(unsure));
        }
        (stopped, near)
    }

    fn rounds(
        &self,
        tree: &mut Tree,
        guard: &Recorded,
        unsure: &mut Vec<Seen>,
        near: &mut Option<String>,
        meanwhile: &mut dyn FnMut(),
    ) -> io::Result<Stopped> {
        for _ in 0..ROUNDS {
            let table = Table::read()?;
            let may = table.may_be_of(guard)?;
            let ours = self.marked(&may, told, variables, unsure)?.ours;
            if ours.is_empty() {
                let mut maybe = table.session_after(guard);
                maybe.retain(|id| may.iter().any(|one| one.id == *id));
                let said = working(&may)?;
                *unsure = Table::read()?.still(std::mem::take(unsure));
                maybe.extend(numbers(unsure));
                *near = self.near(said.as_deref(), &maybe);
                return Ok(Stopped::left(vec![]));
            }
            // This looks again shortly before each signal, and leaves a number alone that began at
            // another time than the program whose environment was read.
            tree.add(ours);
            let stopped = tree.stop(GRACE, meanwhile)?;
            if !stopped.confirmed {
                return Ok(stopped);
            }
        }
        Ok(Stopped {
            confirmed: false,
            ..Stopped::left(vec![])
        })
    }

    /// Those with the run's own folder for temporary files in their environment. Only a whole variable
    /// is sure. `ps` puts only a space between two, and the name of a folder can have one too.
    fn marked(
        &self,
        may: &[Seen],
        told: impl Fn(&[Seen], &[&str]) -> io::Result<Told>,
        variables: impl Fn(u32) -> io::Result<Vec<OsString>>,
        unsure: &mut Vec<Seen>,
    ) -> io::Result<Found> {
        let Some(scratch) = self.scratch.as_deref() else {
            return Ok(Found::default());
        };
        let ways = all_ways(scratch)?;
        let ways: Vec<_> = ways.iter().filter_map(|way| way.to_str()).collect();
        let may_be = |line: &str| ways.iter().any(|way| has(line, &MARKS, way));
        let is_mark = |entry: &OsString| {
            let mut all = MARKS
                .iter()
                .flat_map(|mark| ways.iter().map(move |way| (mark, way)));
            all.any(|(mark, way)| *entry == *format!("{}{way}", mark.trim_start()))
        };
        let is_sure = |id: u32| Ok(variables(id)?.iter().any(is_mark));
        search(may, may_be, is_sure, told, unsure)
    }

    /// What the log says about those that only may be the run's: they work in its folders, or
    /// something else speaks for these numbers. `said` is the list of `lsof`, if there is one.
    fn near(&self, said: Option<&str>, maybe: &[u32]) -> Option<String> {
        let folders = [Some(&self.folder), self.scratch.as_ref()];
        // The system tells where a folder really is, without the links that lead to it.
        let folders: Vec<PathBuf> = folders
            .into_iter()
            .flatten()
            .map(|folder| fs::canonicalize(folder).unwrap_or_else(|_| folder.clone()))
            .collect();
        let mut near = working_in(said.unwrap_or_default(), |id, place| {
            maybe.contains(&id) || folders.iter().any(|folder| place.starts_with(folder))
        });
        for id in maybe {
            if !near.iter().any(|(one, _)| one == id) {
                near.push((*id, "a program".into()));
            }
        }
        let mut lines = vec![];
        if !near.is_empty() {
            let near: Vec<_> = near
                .iter()
                .map(|(id, name)| format!("{name} ({id})"))
                .collect();
            lines.push(format!(
                "These programs may be left from this run: {}. They began when it did or later, and \
                 work in its folder, belong to its session or seem to have its folder for temporary \
                 files. They can be yours, so Orchard did not end them.",
                near.join(", ")
            ));
        }
        if said.is_none() {
            lines.push("Orchard could not look which programs work in this run's folder.".into());
        }
        (!lines.is_empty()).then(|| lines.join(" "))
    }
}

/// Ends what has this variable in its environment, wherever it is and whenever it began. `variable` is as
/// `ps` writes it, with a space before it and `=` behind it. Nobody else ever has this `value`, which has
/// no signs that `ps` writes in its own way. An error if something of it can be left, also if a program works
/// in `folder` that hides what it has, as all above it do. A program that only changes its title does that.
pub(crate) fn stop_with(
    tree: &mut Tree,
    variable: &str,
    value: &str,
    folder: &Path,
) -> io::Result<()> {
    let is_ours = |line: &str| has(line, &[variable], value);
    let (mut asked, mut hiding, mut quiet) = (HashSet::new(), vec![], false);
    let mut unread: Vec<Seen> = vec![];
    let began = Instant::now();
    while began.elapsed() < UNTIL_QUIET {
        let table = Table::read()?;
        let mut new = table.others();
        // One can start another one and end before it was asked. That one has no parent then.
        let first = asked.is_empty();
        new.retain(|one| {
            !asked.contains(&(one.id, one.started.clone()))
                && (first || table.is_orphan(one.id) || unread.contains(one))
        });
        // One look can fall right into the moment in which one becomes the next.
        if new.is_empty() && !replace(&mut quiet, true) {
            continue;
        }
        if new.is_empty() {
            let hiding = table.still(hiding);
            let hides = |id: u32| hiding.iter().any(|one| one.id == id);
            // One that shows its own, such as an agent or its product, says whose the ones below it are.
            let is_lost = |one: &&Seen| {
                let mut above = std::iter::successors(Some(one.id), |id| table.parent(*id));
                let first = above.find(|id| table.is_orphan(*id) || !hides(*id));
                first.is_some_and(hides)
            };
            let lost: Vec<_> = hiding.iter().filter(is_lost).cloned().collect();
            return works_in(&lost, folder);
        }
        quiet = false;
        let found = search(&new, is_ours, |_| Ok(true), told, &mut vec![])?;
        hiding.extend(found.hiding);
        unread = found.unread;
        new.retain(|one| !unread.contains(one));
        asked.extend(new.into_iter().map(|one| (one.id, one.started)));
        if found.ours.is_empty() {
            continue;
        }
        tree.add(found.ours);
        // Leaves a number alone that somebody else has by now.
        tree.look()?;
        tree.signal_outside(Signal::KILL);
        if !tree.stop_others(&mut || {})?.is_empty() {
            break;
        }
    }
    Err(io::Error::other("something of it can still run"))
}

/// An error if one of them works in this folder, or if nobody can tell.
fn works_in(may: &[Seen], folder: &Path) -> io::Result<()> {
    let real = fs::canonicalize(folder).unwrap_or_else(|_| folder.into());
    let said = working(may)?;
    let is_there =
        said.map(|said| !working_in(&said, |_, place| place.starts_with(&real)).is_empty());
    match is_there {
        Some(false) => Ok(()),
        _ => Err(io::Error::other("a program that hides can be of it")),
    }
}

#[derive(Default)]
struct Found {
    /// With what `is_ours` looks for in their environment.
    ours: Vec<Seen>,
    /// They show nothing of their environment.
    hiding: Vec<Seen>,
    /// They still run, and `ps` left them out.
    unread: Vec<Seen>,
}

/// `is_sure` gets the number of each that `is_ours` found. Those that it denies join `unsure`, also beside
/// an error. An error if none is ours, but one was left out.
fn search(
    may: &[Seen],
    is_ours: impl Fn(&str) -> bool,
    is_sure: impl Fn(u32) -> io::Result<bool>,
    told: impl Fn(&[Seen], &[&str]) -> io::Result<Told>,
    unsure: &mut Vec<Seen>,
) -> io::Result<Found> {
    let (mut ask, mut found) = (may.to_vec(), Found::default());
    for left in (0..TRIES).rev() {
        if ask.is_empty() {
            break;
        }
        let (commands, more) = (told(&ask, &[])?, told(&ask, &["-E"])?);
        let mut left_out = vec![];
        for one in ask {
            let Some(line) = more.get(&one.id) else {
                left_out.push(one);
                continue;
            };
            let command = commands.get(&one.id);
            if !is_ours(line) {
                let more = command.and_then(|command| line.strip_prefix(command.trim_end()));
                if is_only_a_name(line) && left > 0 {
                    left_out.push(one);
                } else if more.is_none_or(|more| more.trim().is_empty()) {
                    found.hiding.push(one);
                }
                continue;
            }
            // What somebody only wrote behind a command is no variable. If the command changed
            // between the two looks, nobody can tell which it is.
            match command.and_then(|command| line.strip_prefix(command.as_str())) {
                Some(variables) if is_ours(variables) => match is_sure(one.id)? {
                    true => found.ours.push(one),
                    // One that just becomes another shows nothing for a moment. If it shows nothing
                    // later either, what it showed here still counts.
                    false => {
                        if !unsure.contains(&one) {
                            unsure.push(one.clone());
                        }
                        if left > 0 {
                            left_out.push(one);
                        }
                    }
                },
                // Without a title of its own, its variables stand where its command does.
                Some(_) => found.hiding.push(one),
                None => left_out.push(one),
            }
        }
        ask = match left_out.is_empty() {
            true => left_out,
            false => Table::read()?.still(left_out),
        };
    }
    found.unread = ask;
    unsure.retain(|one| !found.ours.contains(one));
    match found.ours.is_empty() && !found.unread.is_empty() {
        true => Err(io::Error::other("ps left out a program that runs")),
        false => Ok(found),
    }
}

/// As `lsof` lists it. `None` if it could not look.
fn working(may: &[Seen]) -> io::Result<Option<String>> {
    if may.is_empty() {
        return Ok(Some(String::new()));
    }
    let output = listed(
        crate::guard::own::command("/usr/sbin/lsof")
            // With its whole name, one fact in a line.
            .args(["-w", "-a", "-d", "cwd", "+c", "0", "-F", "cn"])
            .args(["-p", &ids(may)])
            .env_clear()
            .env("LC_ALL", LETTERS),
        LIMIT,
    );
    // It also fails if only one of them has ended meanwhile, and says the rest all the same.
    let said = output.map(|output| String::from_utf8_lossy(&output.stdout).into_owned());
    match said {
        Ok(said) if !said.is_empty() => Ok(Some(said)),
        Ok(said) => {
            let still = Table::read()?.still(may.to_vec());
            Ok(still.is_empty().then_some(said))
        }
        Err(_) => Ok(None),
    }
}

fn numbers(of: &[Seen]) -> Vec<u32> {
    of.iter().map(|one| one.id).collect()
}

fn ids(of: &[Seen]) -> String {
    let ids: Vec<_> = of.iter().map(|one| one.id.to_string()).collect();
    ids.join(",")
}

/// The command of each, and with `-E` its environment after that.
fn told(of: &[Seen], more: &[&str]) -> io::Result<Told> {
    let output = listed(
        crate::guard::own::command("/bin/ps")
            .args(more)
            .args(["-ww", "-o", "pid=,command=", "-p", &ids(of)])
            .env_clear()
            .env("LC_ALL", LETTERS),
        LIMIT,
    )?;
    // It leaves out who has ended. A line break in a variable is written as `\012`.
    let text = String::from_utf8_lossy(&output.stdout);
    let lines = text.lines().filter_map(|line| {
        let (id, rest) = line.trim_start().split_once(' ')?;
        Some((id.parse().ok()?, rest.to_owned()))
    });
    Ok(lines.collect())
}

/// Each whole variable of one program, as the system keeps them. Empty if it shows none, or if the program
/// has ended.
///
/// Known limit: `sysinfo` stops at a variable with the name of one that the system itself adds behind
/// them, such as `main_stack`. And it takes the first variable for an argument if the program's own name
/// is empty, as `ps` does.
fn variables(id: u32) -> io::Result<Vec<OsString>> {
    let id = Pid::from_u32(id);
    let mut system = System::new().map_err(io::Error::other)?;
    let what = ProcessRefreshKind::nothing().with_environ(UpdateKind::Always);
    system.refresh_processes_specifics(ProcessesToUpdate::Some(&[id]), true, what);
    let one = system.process(id);
    Ok(one.map(|one| one.environ().to_vec()).unwrap_or_default())
}

/// What `ps` writes while one program becomes another. Some never show more, so in the end that is
/// all there is to know about them.
fn is_only_a_name(line: &str) -> bool {
    let line = line.trim_end();
    line.starts_with('(') && line.ends_with(')')
}

/// Whether one of these variables may be exactly this folder.
///
/// Known limit: `ps` puts only a space between two variables. So a value that goes on with a space looks
/// the same, and so does another variable whose value has a space and then such a mark.
fn has(variables: &str, marks: &[&str], folder: &str) -> bool {
    let ends = |rest: &str| rest.is_empty() || rest.starts_with(' ');
    marks.iter().any(|mark| {
        let mut found = variables.match_indices(mark);
        found.any(|(at, _)| {
            let value = &variables[at + mark.len()..];
            value.strip_prefix(folder).is_some_and(ends)
        })
    })
}

/// Number and name of each program in a list of `lsof` that is one of these.
fn working_in(said: &str, is_one: impl Fn(u32, &Path) -> bool) -> Vec<(u32, String)> {
    let (mut id, mut name, mut found) = (0, "", vec![]);
    for line in said.lines() {
        match (line.get(..1), line.get(1..)) {
            (Some("p"), Some(rest)) => id = rest.parse().unwrap_or(0),
            (Some("c"), Some(rest)) => name = rest,
            (Some("n"), Some(rest)) if is_one(id, Path::new(rest)) => {
                found.push((id, name.to_owned()));
            }
            _ => {}
        }
    }
    found
}

#[cfg(test)]
mod tests {
    use super::*;

    const SCRATCH: &str = "/data/scratch/p1-1";

    fn traces() -> Traces {
        Traces {
            folder: "/data/work/p1-1".into(),
            scratch: Some(SCRATCH.into()),
        }
    }

    fn sure(_: u32) -> io::Result<bool> {
        Ok(true)
    }

    /// With the mark of `SCRATCH`.
    fn marked(_: u32) -> io::Result<Vec<OsString>> {
        Ok(vec!["TMPDIR=/data/scratch/p1-1".into()])
    }

    /// This process, as `ps` lists it.
    fn own() -> Seen {
        let id = std::process::id();
        let started = Table::read().unwrap().started(id).unwrap().to_owned();
        Seen { id, started }
    }

    #[test]
    fn only_the_folder_for_temporary_files_is_a_mark() {
        for ours in [
            " A=1 TMPDIR=/data/scratch/p1-1 B=2",
            " TMPDIR=/data/scratch/p1-1",
            " CLAUDE_CODE_TMPDIR=/data/scratch/p1-1",
            " TMPDIR=/tmp CLAUDE_CODE_TMPDIR=/data/scratch/p1-1",
            // The next one is named `A B`.
            " TMPDIR=/data/scratch/p1-1 A B=2",
        ] {
            assert!(has(ours, &MARKS, SCRATCH), "{ours}");
        }
        for other in [
            "",
            " PWD=/data/scratch/p1-1",
            " OLDPWD=/data/scratch/p1-1 TMPDIR=/tmp",
            " OTHER=/data/scratch/p1-1",
            " MY_TMPDIR=/data/scratch/p1-1",
            " TMPDIR=/data/scratch/p1-10",
            " TMPDIR=/data/scratch/p1-1/mise",
            " TMPDIR=/tmp:/data/scratch/p1-1",
        ] {
            assert!(!has(other, &MARKS, SCRATCH), "{other}");
        }
    }

    /// Claude Code gives its commands a folder of its own in there, by the short way.
    #[test]
    fn only_the_run_itself_has_one_of_its_ways() {
        use crate::short_way::{me, remove_short_way, to};

        let (own, me) = (own(), me());
        let dir = tempfile::Builder::new()
            .prefix("too-long-for-claude-code-as-in-the-data-folder-")
            .tempdir()
            .unwrap();
        let scratch = |name: &str| {
            let path = dir.path().canonicalize().unwrap().join(name);
            fs::create_dir(&path).unwrap();
            path
        };
        let (mine, next) = (scratch("p1-1"), scratch("p1-10"));
        let [short, others] = [&mine, &next].map(|scratch| to(scratch).unwrap());
        assert!(short != mine && others != next);
        let traces = Traces {
            folder: "/data/work/p1-1".into(),
            scratch: Some(mine.clone()),
        };
        let is_ours = |value: &str| {
            MARKS.map(|mark| {
                let more = format!("sh A=1{mark}{value} B=2");
                let look = |_: &[Seen], with: &[&str]| {
                    let said = if with.is_empty() { "sh" } else { &more };
                    Ok(Told::from([(own.id, said.to_owned())]))
                };
                let kept = |_| {
                    Ok(["A=1", &*format!("{}{value}", &mark[1..]), "B=2"]
                        .map(OsString::from)
                        .to_vec())
                };
                let found = traces.marked(std::slice::from_ref(&own), look, kept, &mut vec![]);
                !found.unwrap().ours.is_empty()
            })
        };
        let [long, short, next, others] =
            [&mine, &short, &next, &others].map(|path| path.to_str().unwrap().to_owned());
        for ours in [&long, &short] {
            assert_eq!(is_ours(ours), [true; 2], "{ours}");
            let below = format!("{ours}/claude-{me}");
            assert_eq!(is_ours(&below), [true; 2], "{below}");
        }
        for other in [
            // A run whose name begins the same, and one with another short way.
            next.clone(),
            format!("{next}/claude-{me}"),
            others.clone(),
            format!("{others}/claude-{me}"),
            format!("{short}0/claude-{me}"),
            // A session of the owner's.
            format!("/tmp/claude-{me}"),
            format!("/private/tmp/claude-{me}"),
            // Another user, and what else is in there.
            format!("{long}/claude-{}", me + 1),
            format!("{long}/claude-{me}0"),
            format!("{long}/claude-"),
            format!("{long}/claude-{me}/more"),
            format!("{long}/claude-{me} of mine"),
            format!("{short}/claude-{}", me + 1),
            format!("{short}/claude-{me} of mine"),
            format!("{short}/more"),
            // A name can go on like the next variable.
            format!("{long} "),
            format!("{long}  "),
            format!("{long} B=2"),
            format!("{short}/claude-{me} "),
            format!("{short}/claude-{me} B=2"),
        ] {
            assert_eq!(is_ours(&other), [false; 2], "{other}");
        }

        // Another run can have the same name for its way.
        fs::remove_file(&short).unwrap();
        std::os::unix::fs::symlink(&next, &short).unwrap();
        assert_eq!(is_ours(&short), [false; 2]);
        assert_eq!(is_ours(&format!("{short}/claude-{me}")), [false; 2]);
        assert_eq!(is_ours(&format!("{long}/claude-{me}")), [true; 2]);
        fs::remove_file(&short).unwrap();
        assert_eq!(is_ours(&short), [false; 2], "it leads nowhere");
        remove_short_way(Path::new(&next)).unwrap();
    }

    /// `ps` writes most of these the same way.
    #[test]
    fn only_a_whole_variable_is_sure() {
        let own = own();
        let found = |variables: &[&str]| {
            let look = |_: &[Seen], with: &[&str]| {
                let mark = "sh A=1 TMPDIR=/data/scratch/p1-1 B=2";
                let said = if with.is_empty() { "sh" } else { mark };
                Ok(Told::from([(own.id, said.to_owned())]))
            };
            let all = |_| Ok(variables.iter().map(OsString::from).collect());
            let mut unsure = vec![];
            let found = traces().marked(std::slice::from_ref(&own), look, all, &mut unsure);
            let ours = found.unwrap().ours;
            assert_eq!(ours.len() + unsure.len(), 1, "it is not forgotten");
            !ours.is_empty()
        };
        assert!(found(&["A=1", "TMPDIR=/data/scratch/p1-1", "B=2"]));
        assert!(!found(&["A=1", "TMPDIR=/data/scratch/p1-1 B=2"]));
        assert!(!found(&["A=1 TMPDIR=/data/scratch/p1-1", "B=2"]));
        // The list ended too early, or the system shows none.
        assert!(!found(&["A=1"]));
        assert!(!found(&[]));
    }

    #[test]
    fn what_ps_leaves_out_is_not_taken_for_nothing() {
        let own = own();
        let with = |command: &'static str, more: &'static str| {
            let id = own.id;
            let look = move |_: &[Seen], with: &[&str]| {
                let said = if with.is_empty() { command } else { more };
                let line = (!said.is_empty()).then(|| (id, said.to_owned()));
                Ok(line.into_iter().collect())
            };
            let found = traces().marked(std::slice::from_ref(&own), look, marked, &mut vec![]);
            found.map(|found| found.ours)
        };
        let mark = "sh TMPDIR=/data/scratch/p1-1";
        assert_eq!(with("sh", mark).unwrap(), std::slice::from_ref(&own));
        assert_eq!(with("sh", "sh A=1").unwrap(), []);
        // The owner looks for it in a terminal.
        assert_eq!(with(mark, mark).unwrap(), []);
        // Nothing about it, or a mark that may belong to another command.
        for (command, more) in [("", ""), ("sh", ""), ("", mark), ("node", mark)] {
            assert!(with(command, more).is_err(), "{command} {more}");
        }
        // A program can change its title all the time. Without a mark that does not matter.
        assert_eq!(with("node: 1", "node: 2 A=1").unwrap(), []);
        // One that has ended may be left out, also if something else has its number now.
        let ended = Seen {
            started: "Thu Jan  1 00:00:00 2026".into(),
            ..own.clone()
        };
        let nothing = |_: &[Seen], _: &[&str]| Ok(Told::new());
        assert_eq!(
            traces()
                .marked(std::slice::from_ref(&ended), nothing, marked, &mut vec![])
                .unwrap()
                .ours,
            []
        );
        // What only looks like the run's is not forgotten if nobody can tell about another one.
        let shown = |_: &[Seen], more: &[&str]| {
            let said = if more.is_empty() { "sh" } else { mark };
            Ok(Told::from([(ended.id + 1, said.to_owned())]))
        };
        let looks_like_it = Seen {
            id: ended.id + 1,
            ..ended.clone()
        };
        let mut unsure = vec![];
        let both = [looks_like_it.clone(), own.clone()];
        let found = traces().marked(&both, shown, |_| Ok(vec![]), &mut unsure);
        assert!(found.is_err());
        assert_eq!(unsure, [looks_like_it]);
        // What was found is ended first. The next look then says that one is missing.
        let one = |_: &[Seen], more: &[&str]| {
            let said = if more.is_empty() { "sh" } else { mark };
            Ok(Told::from([(ended.id + 1, said.to_owned())]))
        };
        let found = Seen {
            id: ended.id + 1,
            ..ended.clone()
        };
        let is_ours = |line: &str| has(line, &MARKS, SCRATCH);
        let first = search(
            &[found.clone(), own.clone()],
            is_ours,
            sure,
            one,
            &mut vec![],
        )
        .unwrap();
        assert_eq!((first.ours, first.unread), (vec![found], vec![own]));
    }

    #[test]
    fn who_shows_nothing_of_its_own_is_told_from_who_has_no_mark() {
        let own = own();
        for (more, hides) in [("agent   ", true), ("agent", true), ("agent   A=1", false)] {
            let look = |_: &[Seen], with: &[&str]| {
                let line = if with.is_empty() { "agent   " } else { more };
                Ok(Told::from([(own.id, line.to_owned())]))
            };
            let found = search(
                std::slice::from_ref(&own),
                |_| false,
                sure,
                look,
                &mut vec![],
            )
            .unwrap();
            assert_eq!(!found.hiding.is_empty(), hides, "{more:?}");
        }
        // With an empty title, `ps` writes the variables as if they were the command.
        let line = |_: &[Seen], _: &[&str]| Ok(Told::from([(own.id, "B=2 A=1".to_owned())]));
        let found = search(
            std::slice::from_ref(&own),
            |line| line.contains(" A=1"),
            sure,
            line,
            &mut vec![],
        )
        .unwrap();
        assert!(found.ours.is_empty() && found.hiding.len() == 1);
    }

    #[test]
    fn a_program_that_just_becomes_another_one_is_asked_again() {
        let own = own();
        let looks = std::cell::Cell::new(0);
        let shown_at = |try_: usize| {
            looks.set(0);
            let look = |_: &[Seen], more: &[&str]| {
                let said = match (looks.get() / 2 >= try_, more.is_empty()) {
                    (false, _) => "(node)",
                    (true, true) => "node",
                    (true, false) => "node TMPDIR=/data/scratch/p1-1",
                };
                looks.set(looks.get() + 1);
                Ok(Told::from([(own.id, said.to_owned())]))
            };
            traces()
                .marked(std::slice::from_ref(&own), look, marked, &mut vec![])
                .unwrap()
                .ours
        };
        assert_eq!(shown_at(1), std::slice::from_ref(&own));
        assert_eq!(shown_at(TRIES - 1), std::slice::from_ref(&own));
        assert_eq!(shown_at(TRIES), []);
        // The same if `ps` still saw it whole, and the list of the system is empty then.
        let listed_at = |try_: usize| {
            looks.set(0);
            let look = |_: &[Seen], more: &[&str]| {
                let mark = "node TMPDIR=/data/scratch/p1-1";
                let said = if more.is_empty() { "node" } else { mark };
                Ok(Told::from([(own.id, said.to_owned())]))
            };
            let listed = |id| {
                looks.set(looks.get() + 1);
                if looks.get() > try_ {
                    marked(id)
                } else {
                    Ok(vec![])
                }
            };
            let mut unsure = vec![];
            let found = traces().marked(std::slice::from_ref(&own), look, listed, &mut unsure);
            (found.unwrap().ours.len(), unsure.len())
        };
        assert_eq!(listed_at(1), (1, 0));
        assert_eq!(listed_at(TRIES - 1), (1, 0));
        assert_eq!(listed_at(TRIES), (0, 1));
        // It became one that shows nothing of its own at all.
        looks.set(0);
        let look = |_: &[Seen], _: &[&str]| {
            looks.set(looks.get() + 1);
            let shown = looks.get() == 2;
            let said = if shown {
                "node TMPDIR=/data/scratch/p1-1"
            } else {
                "node"
            };
            Ok(Told::from([(own.id, said.to_owned())]))
        };
        let mut unsure = vec![];
        let found = traces().marked(
            std::slice::from_ref(&own),
            look,
            |_| Ok(vec![]),
            &mut unsure,
        );
        assert!(found.is_ok());
        assert_eq!(unsure, std::slice::from_ref(&own));
    }

    #[test]
    fn without_the_guards_start_nobody_knows() {
        let guard = Recorded {
            group: 1,
            started: "some time".into(),
        };
        let mut tree = Tree::with(&guard, &[]);
        // What an earlier try saw is named all the same, if it still runs.
        let ended = Seen {
            started: "Thu Jan  1 00:00:00 2026".into(),
            ..own()
        };
        let mut unsure = vec![ended, own()];
        let (stopped, near) = traces().stop(&mut tree, &guard, &mut unsure, &mut || {});
        assert!(stopped.is_err());
        let near = near.unwrap();
        assert_eq!(
            near.matches(&format!("({})", own().id)).count(),
            1,
            "{near}"
        );
        assert!(!near.contains("could not look"), "{near}");
        assert_eq!(unsure, [own()]);
    }

    #[test]
    fn whoever_works_in_the_folder_or_is_in_the_session_is_named() {
        let said = "p12\ncnode\nfcwd\nn/data/work/p1-1/web\np13\ncTerm inal\nfcwd\nn/\n\
                    p14\nczsh\nfcwd\nn/data/work/p1-10\n";
        let near = |said, session: &[u32]| traces().near(said, session);
        let first = near(Some(said), &[]).unwrap();
        assert!(first.contains("from this run: node (12). They"), "{first}");
        let both = near(Some(said), &[13, 15]).unwrap();
        let names = ": node (12), Term inal (13), a program (15). They";
        assert!(both.contains(names), "{both}");
        assert_eq!(near(Some(""), &[]), None);
        // It says so if it could not look, and still names the others.
        let blind = "Orchard could not look which programs work in this run's folder.";
        assert_eq!(near(None, &[]).unwrap(), blind);
        let some = near(None, &[15]).unwrap();
        assert!(some.contains(": a program (15). They") && some.ends_with(blind));
    }
}
