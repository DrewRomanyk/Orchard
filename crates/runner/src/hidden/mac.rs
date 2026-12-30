use std::{
    collections::{HashMap, HashSet},
    ffi::OsString,
    fs, io,
    mem::replace,
    path::{Path, PathBuf},
    slice,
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

/// What the system itself keeps of a program, each entry by itself.
///
/// `sysinfo` skips an argument that is empty and takes the next entry for it. So the first variables
/// can stand behind the arguments in their list. An argument never stands among the variables.
struct Kept {
    arguments: Vec<OsString>,
    variables: Vec<OsString>,
}

impl Traces {
    /// After the group has ended. `tree` gets what surely belongs to the run.
    pub(crate) fn stop(
        &self,
        tree: &mut Tree,
        guard: &Recorded,
        meanwhile: &mut dyn FnMut(),
    ) -> io::Result<(Stopped, Option<String>)> {
        for _ in 0..ROUNDS {
            let table = Table::read()?;
            let may = table.may_be_of(guard)?;
            let ours = self.marked(&may, told, kept)?;
            if ours.is_empty() {
                let mut session = table.session_after(guard);
                session.retain(|id| may.iter().any(|one| one.id == *id));
                let said = working(&may)?;
                return Ok((Stopped::left(vec![]), self.near(said.as_deref(), &session)));
            }
            // This looks again shortly before each signal, and leaves a number alone that began at
            // another time than the program whose environment was read.
            tree.add(ours);
            let stopped = tree.stop(GRACE, meanwhile)?;
            if !stopped.confirmed {
                return Ok((stopped, None));
            }
        }
        let nobody_knows = Stopped {
            confirmed: false,
            ..Stopped::left(vec![])
        };
        Ok((nobody_knows, None))
    }

    /// Those with the run's own folder for temporary files in their environment.
    fn marked(
        &self,
        may: &[Seen],
        told: impl Fn(&[Seen], &[&str]) -> io::Result<Told>,
        kept: impl Fn(u32) -> io::Result<Kept>,
    ) -> io::Result<Vec<Seen>> {
        let Some(scratch) = self.scratch.as_deref() else {
            return Ok(vec![]);
        };
        let ways = all_ways(scratch)?;
        let ways: Vec<_> = ways.iter().filter_map(|way| way.to_str()).collect();
        let may_be = |line: &str| ways.iter().any(|way| has(line, &MARKS, way));
        let marks: Vec<_> = MARKS.iter().map(|mark| mark.trim_start()).collect();
        let is_mark = |entry: &OsString| {
            let mut all = marks
                .iter()
                .flat_map(|mark| ways.iter().map(move |way| (mark, way)));
            all.any(|(mark, way)| *entry == *format!("{mark}{way}"))
        };
        // `ps` puts only a space between two variables, and a folder's name can have one too.
        let is_sure = |one: &Seen, command: &str| {
            let kept = kept(one.id)?;
            if kept.variables.iter().any(is_mark) {
                return Ok(Some(true));
            }
            // The rest holds only for the same program.
            let again = told(slice::from_ref(one), &[])?;
            if kept.arguments.is_empty() || again.get(&one.id).is_none_or(|now| now != command) {
                return Ok(None);
            }
            // Were the last mark an argument, all before it would be some too, and the command would
            // name each. So if it names fewer, that mark is a variable. `TMPDIR=` ends both names, and
            // has nothing that `ps` writes in its own way.
            let named = |text: &str| text.matches(marks[0]).count();
            let last = kept.arguments.iter().rposition(is_mark);
            Ok(Some(last.is_some_and(|last| {
                let until = kept.arguments[..=last].iter();
                named(command) < until.map(|one| named(&one.to_string_lossy())).sum()
            })))
        };
        Ok(search(may, may_be, is_sure, &told)?.ours)
    }

    /// What the log says about those that only may be the run's: they work in its folders, or are in
    /// this `session`. `said` is the list of `lsof`, if there is one.
    fn near(&self, said: Option<&str>, session: &[u32]) -> Option<String> {
        let folders = [Some(&self.folder), self.scratch.as_ref()];
        // The system tells where a folder really is, without the links that lead to it.
        let folders: Vec<PathBuf> = folders
            .into_iter()
            .flatten()
            .map(|folder| fs::canonicalize(folder).unwrap_or_else(|_| folder.clone()))
            .collect();
        let mut near = working_in(said.unwrap_or_default(), |id, place| {
            session.contains(&id) || folders.iter().any(|folder| place.starts_with(folder))
        });
        for id in session {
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
                "These programs may be left from this run: {}. They began after it started, and \
                 work in its folder or belong to its session. They can be yours, so Orchard did not \
                 end them.",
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
        let found = search(&new, is_ours, |_, _| Ok(Some(true)), told)?;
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

struct Found {
    /// With what `is_ours` looks for in their environment.
    ours: Vec<Seen>,
    /// They show nothing of their environment.
    hiding: Vec<Seen>,
    /// They still run, and `ps` left them out.
    unread: Vec<Seen>,
}

/// `is_sure` gets one that `is_ours` found and its command, and says `None` if nobody can
/// tell. An error if none is ours, but one was left out.
fn search(
    may: &[Seen],
    is_ours: impl Fn(&str) -> bool,
    is_sure: impl Fn(&Seen, &str) -> io::Result<Option<bool>>,
    told: impl Fn(&[Seen], &[&str]) -> io::Result<Told>,
) -> io::Result<Found> {
    let (mut ask, mut ours, mut hiding) = (may.to_vec(), vec![], vec![]);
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
                    hiding.push(one);
                }
                continue;
            }
            // What somebody only wrote behind a command is no variable. If the command changed
            // between the two looks, nobody can tell which it is.
            let split = command.and_then(|command| Some((command, line.strip_prefix(&**command)?)));
            match split {
                Some((command, variables)) if is_ours(variables) => match is_sure(&one, command)? {
                    Some(true) => ours.push(one),
                    Some(false) => {}
                    None => left_out.push(one),
                },
                // Without a title of its own, its variables stand where its command does.
                Some(_) => hiding.push(one),
                None => left_out.push(one),
            }
        }
        ask = match left_out.is_empty() {
            true => left_out,
            false => Table::read()?.still(left_out),
        };
    }
    match ours.is_empty() && !ask.is_empty() {
        true => Err(io::Error::other("ps left out a program that runs")),
        false => Ok(Found {
            ours,
            hiding,
            unread: ask,
        }),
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

/// Without any entry if the system shows none, or if it has ended.
fn kept(id: u32) -> io::Result<Kept> {
    let id = Pid::from_u32(id);
    let mut system = System::new().map_err(io::Error::other)?;
    let what = ProcessRefreshKind::nothing()
        .with_cmd(UpdateKind::Always)
        .with_environ(UpdateKind::Always);
    system.refresh_processes_specifics(ProcessesToUpdate::Some(&[id]), true, what);
    let one = system.process(id);
    Ok(Kept {
        arguments: one.map(|one| one.cmd().to_vec()).unwrap_or_default(),
        variables: one.map(|one| one.environ().to_vec()).unwrap_or_default(),
    })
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

    fn keeps(arguments: &[&str], variables: &[&str]) -> io::Result<Kept> {
        let [arguments, variables] =
            [arguments, variables].map(|all| all.iter().map(OsString::from).collect());
        Ok(Kept {
            arguments,
            variables,
        })
    }

    fn sure(_: &Seen, _: &str) -> io::Result<Option<bool>> {
        Ok(Some(true))
    }

    /// With the mark of `SCRATCH`.
    fn marked(_: u32) -> io::Result<Kept> {
        keeps(&["sh"], &["TMPDIR=/data/scratch/p1-1"])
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
                let kept = |_| keeps(&["sh"], &["A=1", &format!("{}{value}", &mark[1..]), "B=2"]);
                let found = traces.marked(slice::from_ref(&own), look, kept);
                !found.unwrap().is_empty()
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

    /// `ps` writes many of these the same way.
    #[test]
    fn only_a_variable_of_its_own_is_sure() {
        let own = own();
        let found_if = |after: Option<&str>, arguments: &[&str], variables: &[&str]| {
            let command = arguments.join(" ");
            let looks = std::cell::Cell::new(0);
            let look = |_: &[Seen], with: &[&str]| {
                looks.set(looks.get() + 1);
                let said = match (with.is_empty(), after) {
                    (false, _) => format!("{command} {}", variables.join(" ")),
                    // Two looks come before the system is asked, and then one more.
                    (true, Some(after)) if looks.get() % 3 == 0 => after.to_owned(),
                    (true, _) => command.clone(),
                };
                Ok(Told::from([(own.id, said)]))
            };
            // As `sysinfo` does it.
            let kept = |_| {
                let all = arguments.iter().chain(variables);
                let all: Vec<_> = all.copied().filter(|one| !one.is_empty()).collect();
                let (first, rest) = all.split_at(arguments.len().min(all.len()));
                keeps(first, rest)
            };
            let found = traces().marked(slice::from_ref(&own), look, kept);
            found.map(|found| !found.is_empty())
        };
        let found =
            |arguments: &[&str], variables: &[&str]| found_if(None, arguments, variables).unwrap();
        let mark = "TMPDIR=/data/scratch/p1-1";
        let other = "CLAUDE_CODE_TMPDIR=/data/scratch/p1-1";
        let (longer, inside) = (format!("{mark} B=2"), format!("SAYS=now {mark}"));
        let script = format!("{mark} run");
        for arguments in [
            &["sh"][..],
            &["sh", ""],
            &["sh", "", "", "", ""],
            &["sh", mark],
            &["sh", mark, ""],
            &["sh", "", mark],
            &[mark, ""],
            &["sh", "-c", &script, ""],
            &["sh", &inside, other, "", ""],
        ] {
            for variables in [&[mark][..], &[other, "B=2"], &["A=1", mark, "B=2"]] {
                assert!(found(arguments, variables), "{arguments:?} {variables:?}");
            }
            for variables in [&[&*longer][..], &[&inside], &["A=1", &inside, "B=2"]] {
                assert!(!found(arguments, variables), "{arguments:?} {variables:?}");
            }
        }
        // It became another one just then, or shows nothing any more.
        assert!(found_if(Some("sh"), &["sh", mark], &[&inside]).is_err());
        let look = |_: &[Seen], with: &[&str]| {
            let said = if with.is_empty() {
                "sh"
            } else {
                "sh TMPDIR=/data/scratch/p1-1"
            };
            Ok(Told::from([(own.id, said.to_owned())]))
        };
        let nothing = |_| keeps(&[], &[]);
        assert!(
            traces()
                .marked(slice::from_ref(&own), look, nothing)
                .is_err()
        );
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
            traces().marked(slice::from_ref(&own), look, marked)
        };
        let mark = "sh TMPDIR=/data/scratch/p1-1";
        assert_eq!(with("sh", mark).unwrap(), slice::from_ref(&own));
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
                .marked(slice::from_ref(&ended), nothing, marked)
                .unwrap(),
            []
        );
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
        let first = search(&[found.clone(), own.clone()], is_ours, sure, one).unwrap();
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
            let found = search(slice::from_ref(&own), |_| false, sure, look).unwrap();
            assert_eq!(!found.hiding.is_empty(), hides, "{more:?}");
        }
        // With an empty title, `ps` writes the variables as if they were the command.
        let line = |_: &[Seen], _: &[&str]| Ok(Told::from([(own.id, "B=2 A=1".to_owned())]));
        let found = search(
            slice::from_ref(&own),
            |line| line.contains(" A=1"),
            sure,
            line,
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
                .marked(slice::from_ref(&own), look, marked)
                .unwrap()
        };
        assert_eq!(shown_at(1), slice::from_ref(&own));
        assert_eq!(shown_at(TRIES - 1), slice::from_ref(&own));
        assert_eq!(shown_at(TRIES), []);
    }

    #[test]
    fn without_the_guards_start_nobody_knows() {
        let guard = Recorded {
            group: 1,
            started: "some time".into(),
        };
        let mut tree = Tree::with(&guard, &[]);
        assert!(traces().stop(&mut tree, &guard, &mut || {}).is_err());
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
