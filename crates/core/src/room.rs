//! How much of the owner's disk Orchard uses, with the reason for each number. Decision 020 has the
//! tradeoff. What a save leaves free is `SAVES_LEAVE` in the runner, which knows nothing of this.

use std::time::Duration;

pub const MB: u64 = 1_000_000;
pub const GB: u64 = 1000 * MB;
const HOUR: Duration = Duration::from_secs(60 * 60);
const DAY: Duration = Duration::from_secs(24 * 60 * 60);

/// Nothing starts if less than this part of the disk would stay free. One twentieth is what file
/// systems and backups need to stay quick.
const PART_FREE: u64 = 20;
/// Twice what a save leaves, so that an agent that started can still save after the disk lost some
/// more. On a small disk this counts.
const LEAST_FREE: u64 = 4 * GB;
/// One build seldom writes more. An owner of a large disk need not keep a twentieth of it free.
const MOST_FREE: u64 = 10 * GB;

/// A folder for a run or a check holds the history of the project once more, and its files, which
/// are about as large.
const TIMES_ITS_COPY: u64 = 2;

/// Below this a check or a page that is tried ends, because it can run again. The database and the
/// edits that a run left need the rest.
pub const CROWDED: u64 = GB;

/// The disk that has the data folder.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Disk {
    pub free: u64,
    pub whole: u64,
}

/// What is missing for a start, in bytes.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Lack {
    pub free: u64,
    pub needs: u64,
}

impl Disk {
    /// What stays free when something starts.
    pub fn reserve(self) -> u64 {
        (self.whole / PART_FREE).clamp(LEAST_FREE, MOST_FREE)
    }

    /// `taken` is for others that began to start and have not written all of theirs yet.
    pub fn has_room(self, own: u64, taken: u64) -> Result<(), Lack> {
        let needs = self.reserve().saturating_add(own).saturating_add(taken);
        match self.free >= needs {
            true => Ok(()),
            false => Err(Lack {
                free: self.free,
                needs,
            }),
        }
    }
}

/// What a folder with the files of a project takes, whose private copy is so large.
pub fn for_a_folder(copy: u64) -> u64 {
    copy.saturating_mul(TIMES_ITS_COPY)
}

impl Lack {
    /// One sentence without its end, for whoever waits and for whoever was refused.
    pub fn words(self) -> String {
        let (free, needs) = (in_gb(self.free, false), in_gb(self.needs, true));
        format!("The disk has {free} GB free, and this needs {needs} GB")
    }
}

/// Rounded so that what is there never looks like enough.
pub fn in_gb(bytes: u64, up: bool) -> String {
    let tenth = GB / 10;
    let tenths = match up {
        true => bytes.div_ceil(tenth),
        false => bytes / tenth,
    };
    match tenths % 10 {
        0 => (tenths / 10).to_string(),
        rest => format!("{}.{rest}", tenths / 10),
    }
}

/// How long and how much is kept of something that only makes Orchard faster or explains a failure.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Limit {
    /// Unused for so long, it goes.
    pub age: Duration,
    /// Together they take no more. The one that was unused for the longest time goes first.
    pub bytes: u64,
    /// Used since, it stays whatever the size is.
    pub fresh: Duration,
}

/// What tools wrote about runs that ended badly. Whoever looks into one does it in the days after.
/// One is 512 KB at most, so these are a hundred.
pub const TOOL_LOGS: Limit = Limit {
    age: DAY.saturating_mul(7),
    bytes: 50 * MB,
    fresh: Duration::ZERO,
};

/// Looks at pull requests that somebody else wrote. One is 200 MB at most. A page that is an hour
/// old should look again in any case.
pub const LOOKS: Limit = Limit {
    age: HOUR,
    bytes: GB,
    fresh: Duration::ZERO,
};

/// What one of them may take, and so what has to be free for it.
pub const A_LOOK: u64 = 200 * MB;

/// Copies of folders that threads read. One that comes back is made again from the owner's folder,
/// which takes a minute and no network.
pub fn read_copies(disk: Disk) -> Limit {
    Limit {
        age: DAY.saturating_mul(30),
        bytes: (disk.whole / 50).clamp(GB, 10 * GB),
        // Longer than any run may take.
        fresh: DAY,
    }
}

/// Downloads that the owner prepared for checks. To have them again the owner has to run a command,
/// so these stay longest.
pub fn downloads(disk: Disk) -> Limit {
    Limit {
        age: DAY.saturating_mul(60),
        bytes: (disk.whole / 20).clamp(3 * GB, 30 * GB),
        fresh: DAY.saturating_mul(14),
    }
}

/// What an interrupted git left in its folder. Git itself takes it for that after two weeks, but no
/// git of Orchard's works for a day.
pub const HALF_PACKS: Duration = DAY;

/// How often to look for all this. Looking reads the sizes of many files.
pub const LOOK: Duration = HOUR;

/// One thing that such a limit is about.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Kept {
    pub bytes: u64,
    /// For how long nobody has used it. Nothing, if its time lies ahead.
    pub unused: Duration,
    /// Somebody uses it now, or it is not certain that it can go. It counts, and stays.
    pub stays: bool,
}

impl Limit {
    /// The positions of those that go, the longest unused first.
    pub fn over(&self, all: &[Kept]) -> Vec<usize> {
        let mut order: Vec<_> = (0..all.len()).collect();
        order.sort_by_key(|at| std::cmp::Reverse(all[*at].unused));
        let mut together: u64 = all.iter().fold(0, |sum, one| sum.saturating_add(one.bytes));
        order.retain(|at| {
            let one = all[*at];
            let too_old = one.unused >= self.age;
            let too_much = together > self.bytes && one.unused >= self.fresh;
            let goes = !one.stays && (too_old || too_much);
            if goes {
                together = together.saturating_sub(one.bytes);
            }
            goes
        });
        order
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn disk(free: u64, whole: u64) -> Disk {
        Disk { free, whole }
    }

    #[test]
    fn a_small_disk_and_a_large_one_both_leave_what_they_can() {
        for (whole, stays) in [(16, 4), (64, 4), (120, 6), (250, 10), (4000, 10)] {
            assert_eq!(disk(0, whole * GB).reserve(), stays * GB, "{whole}");
        }
    }

    #[test]
    fn a_start_needs_its_own_room_beside_what_stays_and_what_others_take() {
        let disk = disk(11 * GB, 500 * GB);
        assert_eq!(disk.has_room(GB, 0), Ok(()));
        let lack = |needs| {
            Err(Lack {
                free: disk.free,
                needs,
            })
        };
        assert_eq!(disk.has_room(GB + 1, 0), lack(11 * GB + 1));
        assert_eq!(disk.has_room(GB, 1), lack(11 * GB + 1));
        assert!(disk.has_room(u64::MAX, u64::MAX).is_err());
    }

    #[test]
    fn the_numbers_never_look_like_enough() {
        let words = |free, needs| Lack { free, needs }.words();
        assert_eq!(
            words(3_190_000_000, 10 * GB),
            "The disk has 3.1 GB free, and this needs 10 GB"
        );
        assert_eq!(
            words(10 * GB - 1, 10 * GB + 1),
            "The disk has 9.9 GB free, and this needs 10.1 GB"
        );
        assert_eq!(in_gb(0, false), "0");
    }

    const LIMIT: Limit = Limit {
        age: Duration::from_secs(100),
        bytes: 10,
        fresh: Duration::from_secs(5),
    };

    fn kept(bytes: u64, unused: u64) -> Kept {
        Kept {
            bytes,
            unused: Duration::from_secs(unused),
            stays: false,
        }
    }

    #[test]
    fn the_oldest_goes_first_and_only_until_the_rest_fits() {
        let all = [kept(4, 10), kept(4, 30), kept(4, 20), kept(4, 6)];
        assert_eq!(LIMIT.over(&all), [1, 2]);
        assert_eq!(LIMIT.over(&all[..2]), [0; 0]);
    }

    #[test]
    fn what_is_too_old_goes_however_small_it_is() {
        assert_eq!(LIMIT.over(&[kept(0, 99), kept(0, 100)]), [1]);
    }

    #[test]
    fn what_is_in_use_or_fresh_stays_however_large_it_is() {
        let used = Kept {
            stays: true,
            ..kept(50, 1000)
        };
        assert_eq!(LIMIT.over(&[used, kept(50, 4)]), [0; 0]);
        // It counts, so others make room for it.
        assert_eq!(LIMIT.over(&[used, kept(1, 5)]), [1]);
    }
}
