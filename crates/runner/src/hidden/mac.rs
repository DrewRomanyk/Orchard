use std::{collections::HashMap, io, path::Path, process::Command, time::Duration};

use super::Traces;
use crate::group::{Recorded, Seen, Stopped, Table, Tree, listed};

/// What it gets to end by itself.
const GRACE: Duration = Duration::from_secs(2);
const LIMIT: Duration = Duration::from_secs(10);
/// One that is ended can have started another one just before.
const ROUNDS: usize = 5;

impl Traces {
    /// After the group has ended. `tree` gets what surely belongs to the run.
    pub(crate) fn stop(
        &self,
        tree: &mut Tree,
        guard: &Recorded,
        meanwhile: &mut dyn FnMut(),
    ) -> io::Result<(Stopped, Option<String>)> {
        for _ in 0..ROUNDS {
            let may = Table::read()?.may_be_of(guard);
            let ours = self.marked(&may)?;
            if ours.is_empty() {
                return Ok((Stopped::left(vec![]), self.near(&may)));
            }
            // This looks again right before each signal, and leaves a number alone that began at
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
    fn marked(&self, may: &[Seen]) -> io::Result<Vec<Seen>> {
        let Some(scratch) = self.scratch.as_deref().and_then(Path::to_str) else {
            return Ok(vec![]);
        };
        if may.is_empty() {
            return Ok(vec![]);
        }
        let commands = told(may, &[])?;
        let more = told(may, &["-E"])?;
        let is_ours = |one: &&Seen| {
            let both = (commands.get(&one.id), more.get(&one.id));
            matches!(both, (Some(command), Some(more)) if has(command, more, scratch))
        };
        Ok(may.iter().filter(is_ours).cloned().collect())
    }

    /// Those that work in the run's folders. They can be the owner's.
    fn near(&self, may: &[Seen]) -> Option<String> {
        let output = listed(
            Command::new("/usr/sbin/lsof")
                // The folder that each works in, with its whole name, one fact in a line.
                .args([
                    "-w",
                    "-a",
                    "-d",
                    "cwd",
                    "+c",
                    "0",
                    "-F",
                    "cn",
                    "-p",
                    &ids(may),
                ])
                .env_clear()
                .env("LC_ALL", "C"),
            LIMIT,
        );
        // It also fails if only one of them has ended meanwhile, and says the rest all the same.
        let said = String::from_utf8_lossy(&output.ok()?.stdout).into_owned();
        let folders = [Some(&self.folder), self.scratch.as_ref()];
        let near = working_in(&said, |place| {
            folders
                .iter()
                .flatten()
                .any(|folder| place.starts_with(folder))
        });
        (!near.is_empty()).then(|| {
            format!(
                "These programs began during this run and work in its folder: {}. They can be \
                 yours, so Orchard did not end them.",
                near.join(", ")
            )
        })
    }
}

fn ids(of: &[Seen]) -> String {
    let ids: Vec<_> = of.iter().map(|one| one.id.to_string()).collect();
    ids.join(",")
}

/// The command of each, and with `-E` its environment after that.
fn told(of: &[Seen], more: &[&str]) -> io::Result<HashMap<u32, String>> {
    let output = listed(
        Command::new("/bin/ps")
            .args(more)
            .args(["-ww", "-o", "pid=,command=", "-p", &ids(of)])
            .env_clear()
            .env("LC_ALL", "C"),
        LIMIT,
    )?;
    // Without a line and with an error if none of them is left.
    let text = String::from_utf8_lossy(&output.stdout);
    let lines = text.lines().filter_map(|line| {
        let (id, rest) = line.trim_start().split_once(' ')?;
        Some((id.parse().ok()?, rest.to_owned()))
    });
    Ok(lines.collect())
}

/// Whether a variable is exactly this. What somebody only wrote behind a command is none.
fn has(command: &str, with_variables: &str, value: &str) -> bool {
    let Some(variables) = with_variables.strip_prefix(command) else {
        return false;
    };
    let ends = |rest: &str| rest.is_empty() || rest.starts_with(' ');
    let mut found = variables.match_indices(value);
    found.any(|(at, _)| variables[..at].ends_with('=') && ends(&variables[at + value.len()..]))
}

/// Name and number of each program in a list of `lsof` whose folder is one of these.
fn working_in(said: &str, is_one: impl Fn(&Path) -> bool) -> Vec<String> {
    let (mut id, mut name, mut found) = ("", "", vec![]);
    for line in said.lines() {
        match (line.get(..1), line.get(1..)) {
            (Some("p"), Some(rest)) => id = rest,
            (Some("c"), Some(rest)) => name = rest,
            (Some("n"), Some(rest)) if is_one(Path::new(rest)) => {
                found.push(format!("{name} ({id})"));
            }
            _ => {}
        }
    }
    found
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_variable_with_exactly_this_folder_is_a_mark() {
        let scratch = "/data/scratch/p1-1";
        let is = |variables: &str| has("node a.js", &format!("node a.js{variables}"), scratch);
        assert!(is(" A=1 TMPDIR=/data/scratch/p1-1 B=2"));
        assert!(is(" TMPDIR=/data/scratch/p1-1"));
        for other in [
            "",
            " TMPDIR=/data/scratch/p1-10",
            " TMPDIR=/data/scratch/p1-1/mise",
            " PATH=/bin:/data/scratch/p1-1",
        ] {
            assert!(!is(other), "{other}");
        }
        // The owner looks for it in a terminal.
        let search = "grep TMPDIR=/data/scratch/p1-1 notes";
        assert!(!has(search, &format!("{search} HOME=/x"), scratch));
        // It became another program between the two looks.
        assert!(!has("sh", "node TMPDIR=/data/scratch/p1-1", scratch));
    }

    #[test]
    fn whoever_works_in_the_folder_is_named() {
        let said = "p12\ncnode\nfcwd\nn/data/work/p1-1/web\np13\ncTerm inal\nfcwd\nn/\n\
                    p14\nczsh\nfcwd\nn/data/work/p1-10\n";
        let near = working_in(said, |place| place.starts_with("/data/work/p1-1"));
        assert_eq!(near, ["node (12)"]);
    }
}
