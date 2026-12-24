//! Words that make GitHub do something wherever they stand: close an issue, call a person, name
//! somebody as an author, or turn checks off. A squash can copy a pull request's text into a
//! commit, which is not Markdown. So backticks help only against calling, which a commit does not
//! do. See decision 014.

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
const MOST_ROUNDS: usize = 8;
/// Written for one of the signs that matter here. Every other one, such as `&lt;`, stays.
const SIGNS: [&str; 5] = ["commat;", "num;", "lsqb;", "lbrack;", "lowbar;"];

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Does {
    Closes,
    Calls,
    /// `Co-authored-by:` and every other line of this kind.
    Names,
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

/// The first word in a title that does something, and what. The owner has to take it out. A title
/// is no Markdown, so backticks are not code there.
pub fn in_title(title: &str) -> Option<(&str, Does)> {
    let found = find(title, false);
    let first = found.into_iter().find(|one| one.does != Does::Hides)?;
    Some((&title[first.word], first.does))
}

/// The same text without the signs that nobody can see, the same ones that `inert.ts` of the page
/// marks. A word can hide behind one from everybody here and do something once it is taken out.
/// Joiners (U+200C, U+200D) stay, because emoji and several scripts need them.
pub fn seen(text: &str) -> String {
    let hidden = |c: char| {
        matches!(c, '\u{0}'..='\u{8}' | '\u{B}'..='\u{1F}' | '\u{7F}'..='\u{9F}'
            | '\u{AD}' | '\u{34F}' | '\u{61C}' | '\u{115F}' | '\u{1160}' | '\u{17B4}' | '\u{17B5}'
            | '\u{180E}' | '\u{200B}' | '\u{200E}' | '\u{200F}' | '\u{202A}'..='\u{202E}'
            | '\u{2060}'..='\u{206F}' | '\u{3164}' | '\u{FEFF}' | '\u{FFA0}'
            | '\u{FFF9}'..='\u{FFFB}' | '\u{E0000}'..='\u{E0FFF}')
    };
    text.chars().filter(|c| !hidden(*c)).collect()
}

/// The same text, in which no word does anything on GitHub, and without the signs that [`seen`]
/// takes out. Ask it for the whole text at once, because a word at the end of one part does
/// something with the start of the next one.
pub fn apart(text: &str) -> String {
    let mut text = seen(text);
    // A space that breaks one word can end an address, and with it what the address hid.
    for _ in 0..MOST_ROUNDS {
        let found = find(&text, has_plain_code(&text));
        if found.is_empty() {
            break;
        }
        text = replaced(&text, found);
    }
    text
}

fn replaced(text: &str, found: Vec<Found>) -> String {
    let mut done = String::new();
    let mut from = 0;
    for one in found {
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

fn find(text: &str, code: bool) -> Vec<Found> {
    // As many bytes as before, so a place in one is a place in the other.
    let low = text.to_ascii_lowercase();
    let mut found = Vec::new();
    let (mut line, mut in_code) = (0, false);
    for (at, c) in low.char_indices() {
        let (before, rest) = low.split_at(at);
        let one = match c {
            '@' if !(code && in_code) => calls(before, rest, at),
            '[' => skips(text, rest, at),
            's' => trailer(rest, at),
            '<' if rest.starts_with("<!--") => Some(hides(at, 4, "<! --")),
            '&' => entity(rest, at),
            '-' => names(&before[line..], rest, line, at),
            '`' => {
                in_code = !in_code;
                None
            }
            '\n' => {
                (line, in_code) = (at + 1, false);
                None
            }
            _ => None,
        };
        found.extend(one);
        if !before.ends_with(is_word) {
            found.extend(closes(rest, at));
        }
    }
    found.sort_by_key(|one| one.place.start);
    found
}

/// Whether each two backticks of a line certainly are one piece of code. Everything that could mean
/// something else counts as no code, so this never needs to know all of Markdown.
fn has_plain_code(text: &str) -> bool {
    let tag = |(at, _): (usize, &str)| {
        let next = text[at + 1..].chars().next();
        next.is_some_and(|c| c.is_ascii_alphabetic() || "/!?".contains(c))
    };
    let pairs = |line: &str| line.matches('`').count().is_multiple_of(2);
    !(text.contains("``") || text.contains("\\`") || text.match_indices('<').any(tag))
        && text.split('\n').all(pairs)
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

/// An address of a mail has a letter before the sign, and one of a page has it in its path.
fn calls(before: &str, rest: &str, at: usize) -> Option<Found> {
    let name = &rest[1..];
    let is_name = name.starts_with(is_word) && !before.ends_with(is_word) && !in_address(before);
    let end = name.find(|c| !(is_word(c) || "-_/".contains(c)));
    is_name.then(|| Found {
        does: Does::Calls,
        word: at..at + 1 + end.unwrap_or(name.len()),
        place: at..at + 1,
        instead: "@ ".into(),
    })
}

/// Whether the address of a page began and goes on until here.
fn in_address(before: &str) -> bool {
    let from = before.rfind(|c: char| c.is_whitespace() || c == '(');
    let word = &before[from.map_or(0, |at| at + 1)..];
    let page = word
        .strip_prefix("https://")
        .or(word.strip_prefix("http://"));
    let host = page
        .and_then(|page| page.split_once('/'))
        .map(|(host, _)| host);
    let is_host = |host: &str| {
        let part = |part: &str| !part.is_empty() && part.chars().all(|c| is_word(c) || c == '-');
        host.contains('.') && host.split('.').all(part)
    };
    host.is_some_and(is_host) && !word.contains(['<', '>', '`'])
}

/// `at` is the sign before `by`, and `line` where this line begins.
fn names(before: &str, rest: &str, line: usize, at: usize) -> Option<Found> {
    let after = rest.strip_prefix("-by")?;
    let long = before
        .chars()
        .rev()
        .take_while(|c| is_word(*c) || *c == '-');
    let who = before.len() - long.count();
    let is_one = !before[who..].is_empty() && after.trim_start().starts_with(':');
    is_one.then(|| Found {
        does: Does::Names,
        word: line + who..at + "-by".len(),
        place: at..at + 1,
        instead: " ".into(),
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
    let name = &rest[1..];
    let hidden = name.starts_with('#') || SIGNS.iter().any(|sign| name.starts_with(sign));
    hidden.then(|| hides(at, 1, "& "))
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
    // `#12` or `owner/name#12`, but not `C#8`.
    let number = named.match_indices('#').any(|(i, _)| {
        let whose = named[..i].trim_start_matches('@');
        (whose.is_empty() || whose.contains('/') || whose.ends_with('#')) && digit(&named[i + 1..])
    });
    let page = ["/issues/", "/pull/"].iter().any(|part| {
        let mut all = named.match_indices(part);
        all.any(|(i, _)| digit(&named[i + part.len()..]))
    });
    let is_issue = number || page || named.strip_prefix("gh-").is_some_and(digit);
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
        use Does::{Calls, Closes, Names, SkipsChecks};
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
            ("`` ` `@tide/all`", "@tide/all", Calls, "`` ` `@ tide/all`"),
            ("<b>`@kim`", "@kim", Calls, "<b>`@ kim`"),
            ("https://@kim", "@kim", Calls, "https://@ kim"),
            ("é@kim", "@kim", Calls, "é@ kim"),
            ("_@kim_", "@kim_", Calls, "_@ kim_"),
            (
                "## Fix\n\n#12 rings",
                "Fix\n\n#12",
                Closes,
                "## Fix\n\nissue #12 rings",
            ),
            (
                "Co-authored-by: Kim <k@x.y>",
                "Co-authored-by",
                Names,
                "Co-authored by: Kim <k@x.y>",
            ),
            (
                "- é Signed-off-by : Kim",
                "Signed-off-by",
                Names,
                "- é Signed-off by : Kim",
            ),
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
    fn no_word_hides_behind_a_sign_that_nobody_can_see() {
        for hidden in ['\u{200B}', '\u{202E}', '\u{AD}', '\u{FEFF}', '\u{E0020}'] {
            let text = format!("Fix{hidden}es{hidden} #12");
            assert_eq!(apart(&text), "Fixes issue #12", "{hidden:?}");
        }
        assert_eq!(apart("a\u{200D}b\nc\td"), "a\u{200D}b\nc\td");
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
            "See https://example.com/@kim/bells",
            "Fix https://example.com/#top",
            "Fix C#8 and close it",
            "Go by: foot",
            "",
        ] {
            assert_eq!(in_title(text), None, "{text}");
        }
        let kept = "Fix `a &lt; b`, see #12, `@tide/bells` 2 and `@kim`";
        assert_eq!(apart(kept), kept);
        assert_eq!(in_title(kept), Some(("@tide/bells", Does::Calls)));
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
            "`",
            "<b>",
            "Co-authored",
            "-by:",
        ];
        for a in parts {
            for b in parts {
                for c in parts {
                    for between in ["", " "] {
                        let without = apart(&[a, b, c].join(between));
                        let left = find(&without, has_plain_code(&without));
                        assert!(left.is_empty(), "{a:?} {b:?} {c:?} → {without:?}: {left:?}");
                    }
                }
            }
        }
    }
}
