//! A time as the contracts write it.

/// Unix milliseconds as the contract writes a time.
pub fn moment(at: i64) -> String {
    const DAY: i64 = 24 * 60 * 60 * 1000;
    let (days, rest) = (at.div_euclid(DAY), at.rem_euclid(DAY));
    // Counted from a March 1, so the leap day is the last one of its year.
    let days = days + 719_468;
    let (era, day) = (days.div_euclid(146_097), days.rem_euclid(146_097));
    let year = (day - day / 1460 + day / 36_524 - day / 146_096) / 365;
    let day = day - (365 * year + year / 4 - year / 100);
    let month = (5 * day + 2) / 153;
    let day = day - (153 * month + 2) / 5 + 1;
    let month = if month < 10 { month + 3 } else { month - 9 };
    let year = year + era * 400 + i64::from(month <= 2);
    let (seconds, thousandths) = (rest / 1000, rest % 1000);
    let (hour, minute, second) = (seconds / 3600, seconds / 60 % 60, seconds % 60);
    format!("{year:04}-{month:02}-{day:02}T{hour:02}:{minute:02}:{second:02}.{thousandths:03}Z")
}

/// The other way around than [`moment`]. `None` if there is no such day or hour.
pub fn moment_of(text: &str) -> Option<i64> {
    let part = |range: std::ops::Range<usize>| text.get(range)?.parse::<i64>().ok();
    let (year, month, day) = (part(0..4)?, part(5..7)?, part(8..10)?);
    let (hour, minute, second) = (part(11..13)?, part(14..16)?, part(17..19)?);
    // Counted from a March 1, as in `moment`.
    let from_march = (month + 9).rem_euclid(12);
    let year = year - i64::from(month <= 2);
    let (era, of_era) = (year.div_euclid(400), year.rem_euclid(400));
    let of_year = (153 * from_march + 2) / 5 + day - 1;
    let days = era * 146_097 + of_era * 365 + of_era / 4 - of_era / 100 + of_year - 719_468;
    // Finer than a thousandth is cut off.
    let part = text.get(20..).unwrap_or_default().trim_end_matches('Z');
    let part = format!("{part:0<3}").get(..3)?.parse::<i64>().ok()?;
    let at = (((days * 24 + hour) * 60 + minute) * 60 + second) * 1000 + part;
    // A day that is not there comes back as another one.
    (moment(at).get(..19) == text.get(..19)).then_some(at)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_time_of_a_source_is_the_moment_that_it_names() {
        for at in [0, 951_782_400_000, 1_709_251_199_007, 4_107_542_400_120] {
            assert_eq!(moment_of(&moment(at)), Some(at));
        }
        for (text, at) in [
            ("2026-12-25T08:00:00Z", 0),
            ("2026-12-25T08:00:00.5Z", 500),
            ("2026-12-25T08:00:00.123456789Z", 123),
        ] {
            assert_eq!(moment_of(text), Some(1_798_185_600_000 + at), "{text}");
        }
        for wrong in ["2026-02-30T00:00:00Z", "2026-12-25T25:00:00Z", "2026", ""] {
            assert_eq!(moment_of(wrong), None, "{wrong}");
        }
    }
}
