//! Whether the limit of a plan is used faster than its time goes by.

/// What a tool says about one limit. Times are in seconds since 1970.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Limit {
    /// In whole percent, rounded down.
    pub left: u8,
    /// How many seconds it lasts from one start to the next. `None` if nobody said so for certain.
    pub lasts: Option<i64>,
    pub resets: Option<i64>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Is {
    Under,
    On,
    Over,
}

/// At the moment of the reading.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Pace {
    pub is: Is,
    /// What would be left with even use until it starts again. In whole percent, rounded down.
    pub even: u8,
    /// When nothing is left at the speed so far. Only for [`Is::Over`], so it is before the reset.
    pub runs_out: Option<i64>,
}

/// "On pace" is this many points of a hundred to each side of even use. A tool rounds, and says 10,
/// 11 and 10 again within minutes. One run took 2 to 5 points of a week (issue 16). So neither that
/// nor a single run turns even use into another word.
const WIDTH: i64 = 5;

/// From then on, in seconds, a reading says nothing about now.
const OLD: i64 = 10 * 60;

/// `None` wherever it would be a guess. In the first [`WIDTH`] hundredths of the time nothing could be
/// under pace, and any use would soon look like over.
pub fn pace(limit: Limit, read: i64, now: i64) -> Option<Pace> {
    let (lasts, resets) = (limit.lasts?, limit.resets?);
    let used = 100 - i64::from(limit.left);
    let is_new = (0..OLD).contains(&now.checked_sub(read)?);
    let rest = resets.checked_sub(read)?;
    if lasts <= 0 || used < 0 || !is_new || rest <= 0 || resets <= now {
        return None;
    }
    // Nobody has a limit of a thousand years. More would not fit into the sums below.
    let hundredth = |time: i64| time.checked_mul(100);
    // Below zero if a clock is wrong, because then more is to come than it lasts.
    let gone = lasts.checked_sub(rest)?;
    let (gone_100, width) = (hundredth(gone)?, lasts.checked_mul(WIDTH)?);
    if gone <= 0 || gone_100 < width {
        return None;
    }
    let ahead = used.checked_mul(lasts)? - gone_100;
    let is = match ahead {
        _ if ahead > width => Is::Over,
        _ if ahead < -width => Is::Under,
        _ => Is::On,
    };
    let runs_out = || Some(read + gone.checked_mul(i64::from(limit.left))? / used);
    Some(Pace {
        is,
        even: u8::try_from(hundredth(rest)? / lasts).ok()?,
        runs_out: (is == Is::Over).then(runs_out).flatten(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const HOUR: i64 = 3600;
    const WEEK: i64 = 7 * 24 * HOUR;
    const NOW: i64 = 1_800_000_000;

    /// This many hundredths of a limit's time are gone.
    fn after(gone: i64, left: u8, lasts: i64) -> Option<Pace> {
        let resets = Some(NOW + lasts - lasts * gone / 100);
        let lasts = Some(lasts);
        #[rustfmt::skip]
        let limit = Limit { left, lasts, resets };
        pace(limit, NOW, NOW)
    }

    fn word(gone: i64, left: u8) -> Option<Is> {
        let found = after(gone, left, WEEK).map(|pace| pace.is);
        assert_eq!(found, after(gone, left, 5 * HOUR).map(|pace| pace.is));
        found
    }

    #[test]
    fn use_is_compared_with_the_time_that_is_gone() {
        for (gone, left, expected) in [
            (50, 50, Is::On),
            (50, 100, Is::Under),
            (50, 0, Is::Over),
            (20, 60, Is::Over),
            (80, 60, Is::Under),
        ] {
            assert_eq!(word(gone, left), Some(expected), "{gone} {left}");
        }
        assert_eq!(after(36, 10, WEEK).unwrap().even, 64);
    }

    #[test]
    fn a_few_percent_to_each_side_are_still_on_pace() {
        let words = |lefts: [u8; 4]| lefts.map(|left| word(50, left).unwrap());
        assert_eq!(
            words([44, 45, 55, 56]),
            [Is::Over, Is::On, Is::On, Is::Under]
        );
    }

    #[test]
    fn the_first_moments_say_nothing() {
        for left in [0, 97, 100] {
            for gone in [0, 1, 4] {
                assert_eq!(word(gone, left), None, "{gone} {left}");
            }
        }
        assert_eq!(word(5, 89), Some(Is::Over));
        assert_eq!(word(5, 100), Some(Is::On));
    }

    #[test]
    fn right_at_the_end_it_still_compares() {
        assert_eq!(word(100, 50), None, "it starts again now");
        assert_eq!(
            [0, 100].map(|left| word(99, left)),
            [Some(Is::On), Some(Is::Under)]
        );
        let limit = Limit {
            left: 40,
            lasts: Some(WEEK),
            resets: Some(NOW + 1),
        };
        let last = pace(limit, NOW, NOW).unwrap();
        assert_eq!((last.is, last.even), (Is::Under, 0));
        assert_eq!(pace(limit, NOW, NOW + 1), None, "it started again since");
    }

    #[test]
    fn over_pace_says_when_nothing_is_left() {
        let found = after(50, 20, WEEK).unwrap();
        assert_eq!(found.runs_out, Some(NOW + WEEK / 8));
        assert_eq!(
            after(50, 0, WEEK).unwrap().runs_out,
            Some(NOW),
            "it is used up"
        );
        for lasts in [5 * HOUR, WEEK] {
            for gone in 0..=100 {
                for left in 0..=100 {
                    let Some(found) = after(gone, left, lasts) else {
                        continue;
                    };
                    let resets = NOW + lasts - lasts * gone / 100;
                    assert_eq!(found.runs_out.is_some(), found.is == Is::Over);
                    assert!(found.runs_out.is_none_or(|at| (NOW..resets).contains(&at)));
                }
            }
        }
    }

    #[test]
    fn what_nobody_knows_is_no_pace() {
        let good = Limit {
            left: 20,
            lasts: Some(WEEK),
            resets: Some(NOW + WEEK / 2),
        };
        assert!(pace(good, NOW, NOW).is_some());
        let lasts = |lasts| Limit { lasts, ..good };
        let resets = |resets| Limit { resets, ..good };
        for unknown in [
            lasts(None),
            lasts(Some(0)),
            lasts(Some(-WEEK)),
            lasts(Some(i64::MAX)),
            // More is to come than it lasts: somebody's clock is wrong.
            lasts(Some(HOUR)),
            resets(None),
            resets(Some(NOW)),
            resets(Some(NOW - 1)),
            resets(Some(i64::MIN)),
            resets(Some(i64::MAX)),
            Limit { left: 101, ..good },
        ] {
            assert_eq!(pace(unknown, NOW, NOW), None, "{unknown:?}");
        }
    }

    #[test]
    fn neither_an_old_reading_nor_one_from_the_future_counts() {
        let good = Limit {
            left: 20,
            lasts: Some(WEEK),
            resets: Some(NOW + WEEK / 2),
        };
        let at = |now| pace(good, NOW, now).map(|pace| pace.is);
        assert_eq!(at(NOW + OLD - 1), Some(Is::Over));
        assert_eq!(at(NOW + OLD), None);
        assert_eq!(at(NOW - 1), None, "the clock went back");
        assert_eq!(pace(good, i64::MIN, NOW), None);
    }
}
