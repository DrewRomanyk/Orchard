//! How a project looks and what its tasks are called: an icon, a color and a short key. None of them says
//! anything about the state of something.

use std::collections::BTreeSet;

/// The icons that Orchard draws for a project. The first ones are suggested first.
pub const ICONS: [&str; 20] = [
    "box", "rocket", "globe", "bolt", "shield", "mountain", "card", "flask", "leaf", "book",
    "wrench", "chart", "star", "compass", "terminal", "heart", "camera", "music", "home", "folder",
];

/// Far enough from the colors that mean waiting, working, done and gone wrong.
pub const COLORS: [&str; 8] = [
    "#4338ca", "#86198f", "#0e7490", "#4d7c0f", "#be185d", "#7a4a2b", "#52606d", "#7c3aed",
];

/// The longest number that a name can have. A longer one is no name.
const DIGITS: usize = 9;

/// 2 to 4 of A to Z and 0 to 9, starting with a letter. In capitals, however it was typed.
pub fn key(typed: &str) -> Option<String> {
    let key = typed.trim().to_ascii_uppercase();
    let starts = key.starts_with(|c: char| c.is_ascii_uppercase());
    let rest = key.bytes().all(|b| b.is_ascii_alphanumeric());
    (starts && rest && (2..=4).contains(&key.len())).then_some(key)
}

/// `#rrggbb`, in small letters.
pub fn color(typed: &str) -> Option<String> {
    let color = typed.trim().to_ascii_lowercase();
    let hex = color.strip_prefix('#')?;
    (hex.len() == 6 && hex.bytes().all(|b| b.is_ascii_hexdigit())).then_some(color)
}

/// `RGW-14`, in the two parts that it is made of.
pub fn task_name(name: &str) -> Option<(String, i64)> {
    let (of, number) = name.trim().split_once('-')?;
    let digits = !number.starts_with('0') && number.bytes().all(|b| b.is_ascii_digit());
    if !digits || number.len() > DIGITS {
        return None;
    }
    Some((key(of)?, number.parse().ok()?))
}

/// A key for a project with this name that is not in `taken`: the first letters of its words, or the first
/// ones of its only word.
pub fn suggest_key(name: &str, taken: &BTreeSet<String>) -> String {
    let words: Vec<String> = name
        .split(|c: char| !c.is_ascii_alphanumeric())
        .map(|word| word.trim_start_matches(|c: char| c.is_ascii_digit()))
        .filter(|word| !word.is_empty())
        .map(str::to_ascii_uppercase)
        .collect();
    let all = words.concat();
    let first: String = words.iter().map(|word| &word[..1]).collect();
    let cut = |text: &str, to: usize| text[..to.min(text.len())].to_owned();
    let whole = if all.is_empty() { "PRJ" } else { &all };
    let letter = &whole[..1];
    let likely = [cut(&first, 4), cut(&first, 3)]
        .into_iter()
        .chain([3, 4, 2].map(|to| cut(whole, to)))
        .chain((2..=9).map(|n| format!("{}{n}", cut(whole, 3))))
        .chain((2..=999).map(|n| format!("{letter}{n}")));
    let any = ('A'..='Z').flat_map(|a| (0..=999).map(move |n| format!("{a}{n}")));
    let mut free = likely
        .chain(any)
        .filter(|one| key(one).as_ref() == Some(one));
    free.find(|one| !taken.contains(one))
        .expect("nobody has 26,000 projects")
}

/// The one of `all` that the fewest of `used` have, and of these the first.
pub fn least_used<'a>(all: &[&'a str], used: &[String]) -> &'a str {
    let count = |one: &&&str| used.iter().filter(|other| other == *one).count();
    all.iter().min_by_key(count).expect("there are some")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_key_is_two_to_four_letters_and_digits_after_a_letter() {
        for (typed, is) in [
            ("RGW", "RGW"),
            (" rgw ", "RGW"),
            ("a1", "A1"),
            ("Ab12", "AB12"),
        ] {
            assert_eq!(key(typed).as_deref(), Some(is), "{typed}");
        }
        for no in [
            "", "A", "ABCDE", "1AB", "A-B", "Ä1", "ÄB", "A B", "A\u{0}", "ſa",
        ] {
            assert_eq!(key(no), None, "{no}");
        }
    }

    #[test]
    fn a_color_has_six_digits() {
        assert_eq!(color(" #A1b2C3 ").as_deref(), Some("#a1b2c3"));
        for no in ["", "red", "a1b2c3", "#abc", "#a1b2c3d4", "#a1b2cg", "#äb12"] {
            assert_eq!(color(no), None, "{no}");
        }
        assert!(COLORS.iter().all(|one| color(one).as_deref() == Some(one)));
    }

    #[test]
    fn a_task_is_named_by_its_key_and_number() {
        let named = |name| task_name(name).map(|(key, number)| format!("{key} {number}"));
        assert_eq!(named("RGW-14").as_deref(), Some("RGW 14"));
        assert_eq!(named(" rgw-14 ").as_deref(), Some("RGW 14"));
        for no in [
            "RGW",
            "RGW-",
            "RGW-0",
            "RGW-014",
            "RGW--1",
            "RGW-+1",
            "RGW-1-2",
            "-1",
            "R-1",
            "t14",
            "RGW-1234567890",
        ] {
            assert_eq!(named(no), None, "{no}");
        }
    }

    #[test]
    fn a_suggested_key_is_like_the_name_and_free() {
        let none = BTreeSet::new();
        for (name, is) in [
            ("Orchard", "ORC"),
            ("robot-gripper-warehouse", "RGW"),
            ("Tide timer", "TT"),
            ("One two three four five", "OTTF"),
            ("3d prints", "DP"),
            ("X", "X2"),
            ("Überzug", "BER"),
            ("木", "PRJ"),
            ("", "PRJ"),
        ] {
            assert_eq!(suggest_key(name, &none), is, "{name}");
        }
        let mut taken = BTreeSet::new();
        for _ in 0..1100 {
            let next = suggest_key("Orchard", &taken);
            assert_eq!(key(&next).as_ref(), Some(&next));
            assert!(taken.insert(next));
        }
        for early in ["ORC", "ORCH", "OR", "ORC2"] {
            assert!(taken.contains(early), "{early}");
        }
    }

    #[test]
    fn each_new_project_looks_different_as_long_as_that_is_possible() {
        let mut used = vec![];
        for _ in 0..COLORS.len() {
            used.push(least_used(&COLORS, &used).to_owned());
        }
        assert_eq!(used, COLORS);
        assert_eq!(least_used(&COLORS, &used), COLORS[0]);
    }
}
