//! Words that make GitHub do something wherever they stand: close an issue, call a person, or turn
//! checks off. A commit is not Markdown, and a squash can copy a pull request's text into one, so
//! backticks do not help. See decision 014.

use std::ops::Range;

const CLOSE: [&str; 9] = [
    "close", "closes", "closed", "fix", "fixes", "fixed", "resolve", "resolves", "resolved",
];
/// `[skip ci]`, `[no ci]`, `[actions skip]` and their like of other services.
const SKIP: [&str; 2] = ["skip", "no"];
const SKIPPED: [&str; 9] = [
    "ci", "cd", "actions", "action", "checks", "build", "deploy", "netlify", "vercel",
];
const LONGEST_SKIP: usize = 40;
const LONGEST_ENTITY: usize = 32;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Does {
    Closes,
    Calls,
    SkipsChecks,
    /// It does nothing by itself, but one of the others can hide in it.
    Hides,
}

#[derive(Debug)]
struct Found {
    does: Does,
    /// All of it, for people.
    word: Range<usize>,
    /// What to put in place of what.
    place: Range<usize>,
    instead: String,
}

/// The first word in a title that does something, and what. The owner has to take it out.
pub fn in_title(title: &str) -> Option<(&str, Does)> {
    let found = find(title);
    let first = found.into_iter().find(|one| one.does != Does::Hides)?;
    Some((&title[first.word], first.does))
}

/// The same text, in which no word does anything on GitHub. For what an agent wrote.
pub fn apart(text: &str) -> String {
    let mut done = String::new();
    let mut from = 0;
    for one in find(text) {
        // Of two in one place the first is enough, because the second is broken with it.
        if one.place.start < from {
            continue;
        }
        done += &text[from..one.place.start];
        done += &one.instead;
        from = one.place.end;
    }
    done + &text[from..]
}

fn find(text: &str) -> Vec<Found> {
    // As many bytes as before, so a place in one is a place in the other.
    let low = text.to_ascii_lowercase();
    let mut found = Vec::new();
    for (at, c) in low.char_indices() {
        let (before, rest) = low.split_at(at);
        let one = match c {
            '@' => calls(before, rest, at),
            '[' => skips(text, rest, at),
            's' => trailer(rest, at),
            '<' if rest.starts_with("<!--") => Some(hides(at, 4, "<! --")),
            '&' => entity(rest, at),
            _ => None,
        };
        found.extend(one);
        if !before.ends_with(|c: char| c.is_ascii_alphanumeric()) {
            found.extend(closes(rest, at));
        }
    }
    found.sort_by_key(|one| one.place.start);
    found
}

fn is_word(c: char) -> bool {
    c.is_ascii_alphanumeric()
}

fn hides(at: usize, long: usize, instead: &str) -> Found {
    Found {
        does: Does::Hides,
        word: at..at + long,
        place: at..at + long,
        instead: instead.into(),
    }
}

/// An address of a mail has a letter before the sign.
fn calls(before: &str, rest: &str, at: usize) -> Option<Found> {
    let name = &rest[1..];
    let is_name = name.starts_with(is_word) && !before.ends_with(|c| is_word(c) || c == '_');
    let end = name.find(|c| !(is_word(c) || "-_/".contains(c)));
    is_name.then(|| Found {
        does: Does::Calls,
        word: at..at + 1 + end.unwrap_or(name.len()),
        place: at..at + 1,
        instead: "@ ".into(),
    })
}

fn skips(text: &str, rest: &str, at: usize) -> Option<Found> {
    // Of two brackets in each other, only the inner one can be one.
    let long = 1 + rest[1..].find(|c| !(is_word(c) || " -_".contains(c)))?;
    if long > LONGEST_SKIP || !rest[long..].starts_with(']') {
        return None;
    }
    let words = rest[1..long].split(|c| !is_word(c));
    let words: Vec<_> = words.filter(|word| !word.is_empty()).collect();
    let one_of = |all: &[&str]| words.iter().any(|word| all.contains(word));
    let only = (words.iter()).all(|word| SKIP.contains(word) || SKIPPED.contains(word));
    let word = at..at + long + 1;
    (only && one_of(&SKIP) && one_of(&SKIPPED)).then(|| Found {
        does: Does::SkipsChecks,
        instead: format!("({})", &text[at + 1..at + long]),
        place: word.clone(),
        word,
    })
}

fn trailer(rest: &str, at: usize) -> Option<Found> {
    let after = rest.strip_prefix("skip-checks")?;
    after.trim_start().starts_with(':').then(|| Found {
        does: Does::SkipsChecks,
        word: at..at + "skip-checks".len(),
        place: at..at + "skip-checks".len(),
        instead: "skip checks".into(),
    })
}

fn entity(rest: &str, at: usize) -> Option<Found> {
    let name = rest[1..].strip_prefix('#').unwrap_or(&rest[1..]);
    let end = name.find(|c| !is_word(c))?;
    let whole = (1..=LONGEST_ENTITY).contains(&end) && name[end..].starts_with(';');
    whole.then(|| hides(at, 1, "& "))
}

/// GitHub closes an issue that is named right after one of these words. How much may stand between
/// them is not written down, so nothing but another word counts as enough.
fn closes(rest: &str, at: usize) -> Option<Found> {
    let long = rest.find(|c| !is_word(c))?;
    if !CLOSE.contains(&&rest[..long]) {
        return None;
    }
    let gap = rest[long..].find(|c| is_word(c) || "#@".contains(c))?;
    let named = &rest[long + gap..];
    let named = &named[..named.find(char::is_whitespace).unwrap_or(named.len())];
    let digit = |text: &str| text.starts_with(|c: char| c.is_ascii_digit());
    let number = named
        .match_indices('#')
        .any(|(i, _)| digit(&named[i + 1..]));
    let is_issue = number || named.contains("://") || named.strip_prefix("gh-").is_some_and(digit);
    let issue = at + long + gap;
    // The word in between must not free a name that had a letter before it.
    let (over, instead) = match named.starts_with('@') {
        true => (1, "issue @ "),
        false => (0, "issue "),
    };
    is_issue.then(|| Found {
        does: Does::Closes,
        word: at..issue + named.len(),
        place: issue..issue + over,
        instead: instead.into(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn what_does_something_is_named_and_broken_apart() {
        use Does::{Calls, Closes, SkipsChecks};
        for (text, word, does, without) in [
            ("Fixes #12", "Fixes #12", Closes, "Fixes issue #12"),
            (
                "so it FIXED: #12.",
                "FIXED: #12.",
                Closes,
                "so it FIXED: issue #12.",
            ),
            (
                "close\n\n- **#12**",
                "close\n\n- **#12**",
                Closes,
                "close\n\n- **issue #12**",
            ),
            (
                "Resolves tide/timer#12",
                "Resolves tide/timer#12",
                Closes,
                "Resolves issue tide/timer#12",
            ),
            ("_fix_ GH-12", "fix_ GH-12", Closes, "_fix_ issue GH-12"),
            (
                "closes https://github.com/tide/timer/issues/1",
                "closes https://github.com/tide/timer/issues/1",
                Closes,
                "closes issue https://github.com/tide/timer/issues/1",
            ),
            ("Ask @kim-2 now", "@kim-2", Calls, "Ask @ kim-2 now"),
            ("`@tide/all`", "@tide/all", Calls, "`@ tide/all`"),
            ("é@kim", "@kim", Calls, "é@ kim"),
            ("Docs [skip ci]", "[skip ci]", SkipsChecks, "Docs (skip ci)"),
            ("[CI-Skip] docs", "[CI-Skip]", SkipsChecks, "(CI-Skip) docs"),
            ("[no ci]", "[no ci]", SkipsChecks, "(no ci)"),
            (
                "x\nSkip-Checks: true",
                "Skip-Checks",
                SkipsChecks,
                "x\nskip checks: true",
            ),
        ] {
            assert_eq!(in_title(text), Some((word, does)), "{text}");
            assert_eq!(apart(text), without);
        }
    }

    #[test]
    fn ordinary_words_stay() {
        for text in [
            "Fix the header",
            "Everything is fixed",
            "prefixes #12",
            "See #12, which others closed before",
            "kim@example.com",
            "a @ b",
            "A [skip link] and [no build tools here]",
            "Skip-checks are a trailer",
            "R&D; and a && b;",
            "",
        ] {
            assert_eq!(in_title(text), None, "{text}");
        }
        assert_eq!(apart("Fix the header, see #12"), "Fix the header, see #12");
    }

    /// Whatever stands beside what, nothing is left that does something.
    #[test]
    fn nothing_is_left_in_any_order() {
        let parts = [
            "Fixes",
            "closed",
            " ",
            "\n",
            ":",
            "#12",
            "GH-1",
            "@kim",
            "a/b#1",
            "https://x.y/1",
            "[skip ci]",
            "[",
            "]",
            "no ci",
            "skip-checks: true",
            "<!--",
            "&#35;12",
            "&commat;kim",
            "é",
            "_",
            "*",
        ];
        for a in parts {
            for b in parts {
                for c in parts {
                    for d in parts {
                        let text = [a, b, c, d].concat();
                        let without = apart(&text);
                        let left = find(&without);
                        assert!(left.is_empty(), "{text:?} → {without:?}: {left:?}");
                    }
                }
            }
        }
    }
}
