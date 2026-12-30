//! Claude Code gives its commands the temporary folder that Orchard names only if the path to it is
//! short, as its documentation says of [`CLAUDE_CODE_TMPDIR`][doc]. A run's scratch folder lies deep in
//! the data folder. So on a Mac a short link leads there, and everything of the run stays in one place.
//! Its commands may read the link and never change it. This can go once Claude Code takes a long path.
//! On Linux it falls back to `TMPDIR`, which is the scratch folder already.
//!
//! [doc]: https://code.claude.com/docs/en/env-vars
#![cfg_attr(on_a_mac_too, doc = "Linux needs no short way")]

use std::{
    fs, io,
    os::unix::{
        ffi::OsStrExt,
        fs::{MetadataExt, symlink},
    },
    path::{Path, PathBuf},
};

use sha2::{Digest, Sha256};

use crate::error::{Result, refused};

/// So many bytes at most, with `/claude-` and the number of the user, which Claude Code adds. Tried
/// with 2.1.354 and numbers of 3, 4 and 10 digits.
const LONGEST: usize = 44;

/// The scratch folder itself if its path is short enough, or a link to it. Only its owner can change
/// what is in `/private/tmp`, and one that leads elsewhere is refused.
pub(crate) fn to(scratch: &Path) -> Result<PathBuf> {
    let added = format!("/claude-{}", me()).len();
    if cfg!(target_os = "linux") || scratch.as_os_str().len() + added <= LONGEST {
        return Ok(scratch.into());
    }
    let way = way(scratch);
    match symlink(scratch, &way) {
        Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {}
        made => {
            made?;
            return Ok(way);
        }
    }
    match leads_to(&way, scratch)? {
        true => Ok(way),
        false => refused(format!(
            "{} is not Orchard's link to this run's temporary files. Remove it, and start again",
            way.display()
        )),
    }
}

/// Once the run has ended. What Orchard did not put there stays.
pub fn remove_short_way(scratch: &Path) -> io::Result<()> {
    let way = way(scratch);
    match leads_to(&way, scratch)? {
        true => fs::remove_file(way),
        false => Ok(()),
    }
}

/// The same for each start of one run. Short enough for a user with a number of 10 digits.
fn way(scratch: &Path) -> PathBuf {
    let hash = Sha256::digest(scratch.as_os_str().as_bytes());
    let name: String = hash[..4].iter().map(|byte| format!("{byte:02x}")).collect();
    Path::new("/private/tmp").join(format!("orch-{name}"))
}

/// An error if nobody can tell, because whoever takes that for a no leaves the link for good.
fn leads_to(way: &Path, scratch: &Path) -> io::Result<bool> {
    let about = match fs::symlink_metadata(way) {
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(false),
        about => about?,
    };
    Ok(about.is_symlink() && about.uid() == me() && fs::read_link(way)? == scratch)
}

/// Every path by which a program of this run can have its scratch folder. Claude Code gives its
/// commands a folder in there, named after the user. The short way counts only while it leads there,
/// because its name alone does not say whose it is.
#[cfg(not(target_os = "linux"))]
pub(crate) fn all_ways(scratch: &Path) -> io::Result<Vec<PathBuf>> {
    let way = way(scratch);
    let mut ways = vec![scratch.to_owned()];
    if leads_to(&way, scratch)? {
        ways.push(way);
    }
    let own = format!("claude-{}", me());
    let below: Vec<_> = ways.iter().map(|way| way.join(&own)).collect();
    ways.extend(below);
    Ok(ways)
}

pub(crate) fn me() -> u32 {
    rustix::process::getuid().as_raw()
}

#[cfg(all(test, not(target_os = "linux")))]
mod tests {
    use super::*;

    fn made(scratch: &Path) -> PathBuf {
        fs::create_dir_all(scratch).unwrap();
        to(scratch).unwrap()
    }

    #[test]
    fn a_long_path_gets_a_short_way_and_a_short_one_stays() {
        let dir = tempfile::tempdir().unwrap();
        let scratch = dir.path().canonicalize().unwrap().join("scratch/p1-1");
        let way = made(&scratch);
        assert!(way.as_os_str().len() + "/claude-4294967295".len() <= LONGEST);
        assert_eq!(way.canonicalize().unwrap(), scratch);
        assert_eq!(to(&scratch).unwrap(), way, "a second start finds the same");
        let other = made(&scratch.with_file_name("p1-2"));
        assert_ne!(other, way, "each run has its own");
        for scratch in [&scratch, &scratch.with_file_name("p1-2")] {
            remove_short_way(scratch).unwrap();
            remove_short_way(scratch).unwrap();
        }
        assert!(fs::symlink_metadata(&way).is_err() && fs::symlink_metadata(other).is_err());
        assert_eq!(
            to(Path::new("/data/s/p1-1")).unwrap(),
            Path::new("/data/s/p1-1")
        );
    }

    #[test]
    fn a_way_that_nobody_can_look_at_is_an_error_and_a_missing_one_is_none() {
        let dir = tempfile::tempdir().unwrap();
        let at = dir.path().join("file");
        assert!(!leads_to(&at, dir.path()).unwrap());
        fs::write(&at, "").unwrap();
        assert!(!leads_to(&at, dir.path()).unwrap());
        assert!(leads_to(&at.join("below a file"), dir.path()).is_err());
    }

    #[test]
    fn what_stands_in_its_place_is_neither_taken_nor_removed() {
        let dir = tempfile::tempdir().unwrap();
        let scratch = dir.path().canonicalize().unwrap().join("scratch/p1-1");
        let way = made(&scratch);
        fs::remove_file(&way).unwrap();
        symlink(dir.path(), &way).unwrap();
        assert!(to(&scratch).is_err());
        remove_short_way(&scratch).unwrap();
        assert!(fs::symlink_metadata(&way).is_ok());
        fs::remove_file(&way).unwrap();
        fs::create_dir(&way).unwrap();
        assert!(to(&scratch).is_err());
        remove_short_way(&scratch).unwrap();
        assert!(way.is_dir());
        fs::remove_dir(&way).unwrap();
    }
}
