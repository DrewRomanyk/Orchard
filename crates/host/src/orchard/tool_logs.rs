//! What a tool wrote about a run for its own makers. It is kept for a while if the run ended
//! without a result or a question, because the run's log may not say why. It lies in the private
//! folder, so no command of a worker or a check reads it.

use std::{
    fs::{self, File, OpenOptions},
    io::{self, Read, Seek, SeekFrom, Write},
    os::unix::fs::OpenOptionsExt,
    path::{Path, PathBuf},
    time::{Duration, SystemTime},
};

use orchard_store::{LogKind, Worker};

use super::{Orchard, Reply, blocking, places};

const KEPT: Duration = Duration::from_secs(7 * 24 * 60 * 60);
/// How the tool was set up is at the start, and what went wrong at the end.
const START: usize = 128 * 1024;
const END: usize = 384 * 1024;

impl Orchard {
    /// Call it before the run's private folder goes. A log that cannot be kept stops nothing.
    pub(super) async fn keep_tool_log(&self, worker: &Worker) -> Reply<()> {
        let folder = self.places.tool_logs();
        if self.store.ended_well(worker).await? {
            let worker = worker.clone();
            return blocking(move || forget_older(&folder, &worker)).await;
        }
        let name = places::run_name(worker);
        let from = (self.places.runs().join(&name)).join(orchard_runner::TOOL_LOG);
        let to = folder.join(format!("{name}.log"));
        let kept = {
            let to = to.clone();
            blocking(move || keep(&from, &to)).await?
        };
        match kept {
            Ok(true) => {
                let line = format!(
                    "The tool's own log of this run is kept for 7 days in {}.",
                    to.display()
                );
                self.write_down(worker, &[(LogKind::Orchard, &line)]).await;
            }
            Ok(false) => {}
            Err(error) => eprintln!("The tool's own log of {name} is lost: {error}"),
        }
        Ok(())
    }

    pub(super) async fn forget_old_tool_logs(&self) {
        let folder = self.places.tool_logs();
        let _ = blocking(move || forget_since(&folder, SystemTime::now())).await;
    }
}

/// False if there is nothing new to keep.
fn keep(from: &Path, to: &Path) -> io::Result<bool> {
    match fs::symlink_metadata(from) {
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(false),
        Err(error) => return Err(error),
        Ok(about) if !about.is_file() || about.len() == 0 => return Ok(false),
        Ok(_) => {}
    }
    crate::data::private_folder(to.parent().unwrap_or(to))?;
    let text = without_addresses(&shortened(File::open(from)?)?);
    // A crash in between leaves the whole log for the next try.
    let half = to.with_extension("new");
    let mut file = OpenOptions::new()
        .write(true)
        .create(true)
        .truncate(true)
        .mode(0o600)
        .open(&half)?;
    file.write_all(text.as_bytes())?;
    let is_new = !to.exists();
    fs::rename(&half, to)?;
    Ok(is_new)
}

/// Only whole lines, so that no half of an address is left.
fn shortened(mut file: File) -> io::Result<String> {
    let length = file.metadata()?.len();
    let mut all = Vec::new();
    if length <= (START + END) as u64 {
        file.take((START + END) as u64).read_to_end(&mut all)?;
        return Ok(String::from_utf8_lossy(&all).into_owned());
    }
    all.resize(START, 0);
    file.read_exact(&mut all)?;
    all.truncate(all.iter().rposition(|b| *b == b'\n').map_or(0, |at| at + 1));
    all.extend(b"[Orchard left out the middle.]\n");
    file.seek(SeekFrom::Start(length - END as u64))?;
    let mut end = Vec::new();
    file.take(END as u64).read_to_end(&mut end)?;
    let whole = end
        .iter()
        .position(|b| *b == b'\n')
        .map_or(end.len(), |at| at + 1);
    all.extend(&end[whole..]);
    Ok(String::from_utf8_lossy(&all).into_owned())
}

/// The tools write the address of the account that is signed in.
fn without_addresses(text: &str) -> String {
    let named = |c: char| c.is_alphanumeric() || "._+-".contains(c);
    let (mut clean, mut rest) = (String::with_capacity(text.len()), text);
    loop {
        let at = [("@", 1), ("%40", 3)].into_iter();
        let at = at.filter_map(|(sign, long)| Some((rest.find(sign)?, long)));
        let Some((at, long)) = at.min() else {
            clean.push_str(rest);
            return clean;
        };
        let (before, after) = (&rest[..at], &rest[at + long..]);
        let host = &after[..after.find(|c| !named(c)).unwrap_or(after.len())];
        let ends = |part: &str| part.len() > 1 && part.chars().all(char::is_alphabetic);
        let is_host = host
            .trim_end_matches('.')
            .rsplit_once('.')
            .is_some_and(|(_, end)| ends(end));
        let name = before.trim_end_matches(named);
        if is_host && name.len() < before.len() {
            clean.push_str(name);
            clean.push_str("[address]");
            rest = &after[host.len()..];
        } else {
            clean.push_str(&rest[..at + long]);
            rest = after;
        }
    }
}

fn logs(folder: &Path) -> impl Iterator<Item = PathBuf> {
    let entries = fs::read_dir(folder).into_iter().flatten().flatten();
    entries.map(|entry| entry.path())
}

/// A later worker of the phase ended well, so nobody needs to know why these did not.
fn forget_older(folder: &Path, worker: &Worker) {
    for log in logs(folder) {
        let name = log.file_stem().unwrap_or_default().to_string_lossy();
        let run = name.rsplit_once('-');
        let run = run.and_then(|(phase, number)| Some((phase, number.parse::<i64>().ok()?)));
        if run.is_some_and(|(phase, number)| phase == worker.phase && number < worker.generation) {
            forget(&log);
        }
    }
}

fn forget_since(folder: &Path, now: SystemTime) {
    for log in logs(folder) {
        let written = fs::symlink_metadata(&log).and_then(|about| about.modified());
        let age = written.ok().and_then(|at| now.duration_since(at).ok());
        if age.is_some_and(|age| age >= KEPT) {
            forget(&log);
        }
    }
}

fn forget(log: &Path) {
    if let Err(error) = fs::remove_file(log) {
        eprintln!("{} is still there: {error}", log.display());
    }
}

#[cfg(test)]
mod tests {
    use std::os::unix::fs::PermissionsExt;

    use super::*;

    #[test]
    fn a_kept_log_is_short_and_private_and_names_no_account() {
        let dir = tempfile::tempdir().unwrap();
        let (from, to) = (
            dir.path().join("tool.log"),
            dir.path().join("logs/p1-1.log"),
        );
        assert!(!keep(&from, &to).unwrap(), "the tool wrote none");
        let line =
            "email=kim.lee+orchard@mail.example.com, a=1 kim%40example.com openssl@3/x @a.bc\n";
        fs::write(&from, line).unwrap();
        assert!(keep(&from, &to).unwrap());
        let clean = "email=[address], a=1 [address] openssl@3/x @a.bc\n";
        assert_eq!(fs::read_to_string(&to).unwrap(), clean);
        assert_eq!(
            fs::metadata(&to).unwrap().permissions().mode() & 0o777,
            0o600
        );
        assert!(!keep(&from, &to).unwrap(), "said once");

        fs::write(&from, format!("first\n{}last\n", line.repeat(20_000))).unwrap();
        keep(&from, &to).unwrap();
        let kept = fs::read_to_string(&to).unwrap();
        assert!(kept.len() <= START + END + 100, "{}", kept.len());
        assert!(kept.starts_with("first\n") && kept.ends_with("last\n"));
        assert!(!kept.contains("example.com"));
    }

    #[test]
    fn a_log_goes_after_a_week_or_when_a_later_worker_ends_well() {
        let dir = tempfile::tempdir().unwrap();
        let there = || {
            let names = logs(dir.path()).map(|log| log.file_stem().unwrap().to_owned());
            let mut names: Vec<_> = names.map(|name| name.into_string().unwrap()).collect();
            names.sort();
            names
        };
        for name in ["p1-1", "p1-2", "p1-4", "p11-1"] {
            fs::write(dir.path().join(format!("{name}.log")), "x").unwrap();
        }
        let worker = Worker {
            space: "home".into(),
            phase: "p1".into(),
            generation: 3,
        };
        forget_older(dir.path(), &worker);
        assert_eq!(there(), ["p1-4", "p11-1"]);
        let day = Duration::from_secs(24 * 60 * 60);
        forget_since(dir.path(), SystemTime::now() + 6 * day);
        assert_eq!(there().len(), 2);
        forget_since(dir.path(), SystemTime::now() + 7 * day);
        assert!(there().is_empty());
    }
}
