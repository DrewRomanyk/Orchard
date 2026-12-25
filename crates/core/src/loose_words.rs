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
const SIGNS: [&str; 6] = ["commat;", "num;", "lsqb;", "lbrack;", "lowbar;", "sol;"];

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

/// Without each backslash that a page does not show, because a sign follows it: `GH\-12` is `GH-12`.
pub fn as_shown(text: &str) -> String {
    let mut after = text.chars().skip(1);
    let is_shown = |c: &char| {
        let next = after.next();
        *c != '\\' || !next.is_some_and(|c| c.is_ascii_punctuation())
    };
    text.chars().filter(is_shown).collect()
}

/// How long the name of a sign and its end are, right after the `&`, as in `&sol;`.
pub fn named_sign(rest: &str) -> Option<usize> {
    let long = rest.find(|c| !is_word(c))?;
    (long > 0 && rest[long..].starts_with(';')).then_some(long + 1)
}

/// A page can show the words around it without it, as in `GH-**12**`.
pub fn is_mark(c: char) -> bool {
    "*_~`".contains(c)
}

/// The same text, in which no word does anything on GitHub, and without the signs that [`seen`]
/// takes out. Ask it for the whole text at once, because a word at the end of one part does
/// something with the start of the next one.
pub fn apart(text: &str) -> String {
    until_none(text, has_plain_code)
}

/// The same for a text that programs may read as it stands. So a name in backticks calls too.
pub fn taken_apart(text: &str) -> String {
    until_none(text, |_| false)
}

fn until_none(text: &str, has_code: fn(&str) -> bool) -> String {
    let mut text = seen(text);
    // A space that breaks one word can end an address, and with it what the address hid.
    for _ in 0..MOST_ROUNDS {
        let found = find(&text, has_code(&text));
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

/// Whether the address of a page began and certainly goes on until here. Many signs end one, in
/// Markdown and in other scripts, so only those that never do may stand in it.
fn in_address(before: &str) -> bool {
    let word = before
        .rsplit(|c: char| c.is_whitespace() || c == '(')
        .next();
    let word = word.unwrap_or_default();
    let page = word
        .strip_prefix("https://")
        .or(word.strip_prefix("http://"));
    let Some((host, path)) = page.and_then(|page| page.split_once('/')) else {
        return false;
    };
    let part = |part: &str| !part.is_empty() && part.chars().all(|c| is_word(c) || c == '-');
    let goes_on = |c| is_word(c) || "-._~/?=&%+#@".contains(c);
    host.contains('.')
        && host.split('.').all(part)
        && path.chars().all(goes_on)
        && word.ends_with(['/', '='])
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
    let gap = next_word(&rest[long..])?;
    let named = &rest[long + gap..];
    let named = &named[..named.find(char::is_whitespace).unwrap_or(named.len())];
    let read = as_shown(named).replace(is_mark, "");
    let digit = |text: &str| text.starts_with(|c: char| c.is_ascii_digit());
    // `#12` or `owner/name#12`, but not `C#8`.
    let number = read.match_indices('#').any(|(i, _)| {
        let whose = read[..i].trim_start_matches('@');
        (whose.is_empty() || whose.contains('/') || whose.ends_with('#')) && digit(&read[i + 1..])
    });
    let page = ["/issues/", "/pull/"].iter().any(|part| {
        let mut all = read.match_indices(part);
        all.any(|(i, _)| digit(&read[i + part.len()..]))
    });
    let is_issue = number || page || read.strip_prefix("gh-").is_some_and(digit);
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

/// Where the next word begins that one can read. A sign by its name, such as `&nbsp;`, is none, and
/// neither is a tag. `<https://…>` and `< #12 >` are no tags.
fn next_word(text: &str) -> Option<usize> {
    let mut at = 0;
    loop {
        at += text[at..].find(|c| is_word(c) || "#@&<".contains(c))?;
        let sign = text.as_bytes()[at];
        if !b"&<".contains(&sign) {
            return Some(at);
        }
        at += 1;
        let rest = &text[at..];
        let name = rest.strip_prefix('/').unwrap_or(rest);
        let after = name.trim_start_matches(is_word);
        let is_tag = after.len() < name.len()
            && (after.starts_with(['>', ' ', '\t', '\n']) || after.starts_with("/>"));
        if sign == b'&' {
            at += named_sign(rest).unwrap_or(0);
        } else if is_tag {
            at += rest.find('>').map_or(0, |end| end + 1);
        }
    }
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
            // The same, written so that only the page shows it.
            (
                "Fixes GH\\-12",
                "Fixes GH\\-12",
                Closes,
                "Fixes issue GH\\-12",
            ),
            ("Fixes \\#12", "Fixes \\#12", Closes, "Fixes \\issue #12"),
            (
                "Fixes tide/timer\\#12",
                "Fixes tide/timer\\#12",
                Closes,
                "Fixes issue tide/timer\\#12",
            ),
            (
                "Fixes https://a.b/c/d/issues\\/12",
                "Fixes https://a.b/c/d/issues\\/12",
                Closes,
                "Fixes issue https://a.b/c/d/issues\\/12",
            ),
            (
                "Fixes &nbsp;#12",
                "Fixes &nbsp;#12",
                Closes,
                "Fixes &nbsp;issue #12",
            ),
            (
                "Fixes <b title=x>GH-12",
                "Fixes <b title=x>GH-12",
                Closes,
                "Fixes <b title=x>issue GH-12",
            ),
            (
                "Fixes <tide/timer#12>",
                "Fixes <tide/timer#12>",
                Closes,
                "Fixes <issue tide/timer#12>",
            ),
            (
                "Fixes < #12 >",
                "Fixes < #12",
                Closes,
                "Fixes < issue #12 >",
            ),
            (
                "Fixes GH-**12**",
                "Fixes GH-**12**",
                Closes,
                "Fixes issue GH-**12**",
            ),
            ("\\@kim", "@kim", Calls, "\\@ kim"),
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
    fn a_sign_by_its_name_hides_nothing() {
        for (text, says) in [
            ("Fixes &num;12", "Fixes & num;12"),
            ("Fixes tide/timer&num;12", "Fixes tide/timer& num;12"),
            ("Fixes tide&sol;timer#12", "Fixes tide& sol;timer#12"),
            ("Fixes //a.b/issues&sol;12", "Fixes //a.b/issues& sol;12"),
            ("&commat;kim", "& commat;kim"),
        ] {
            assert_eq!(apart(text), says);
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
            "See https://example.com/@kim/bells",
            "Fix https://example.com/#top",
            "Fix C#8 and close it",
            "Fix C\\#8",
            "Fix <b>the</b> bell, see GH\\-12 and tide/timer\\#12",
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
            "&nbsp;",
            "GH\\-1",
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

    /// The whole of an address is written in these. Everything else can end it, and then what
    /// follows is no longer a part of it.
    #[test]
    fn a_name_is_kept_only_where_it_certainly_is_in_an_address() {
        for end in [
            ")", ">", "]", "\"", "'", "”", "»", "。", "،", "\u{A0}", "\u{3000}", ".", ",", ";", "|",
        ] {
            for text in [
                format!("[link](https://example.org/path{end}@kim"),
                format!("https://example.org/{end}@kim"),
                format!("Hello{end}@kim"),
            ] {
                assert_eq!(in_title(&text), Some(("@kim", Does::Calls)), "{text}");
                assert!(apart(&text).ends_with(&format!("{end}@ kim")), "{text}");
            }
        }
        let kept = "(https://example.org/@kim/@lee?by=1) and http://a.b/~c/@kim";
        assert_eq!(apart(kept), kept);
    }

    /// Made of signs of one to four bytes. Asked in another way than `find` does it, so that both
    /// would have to be wrong.
    #[test]
    fn no_made_up_text_breaks_it_or_calls_anybody() {
        let parts = [
            "@",
            "@kim",
            "#12",
            "fixes",
            "Closes",
            "[skip ci]",
            "[",
            "]",
            "(",
            ")",
            "<",
            ">",
            "`",
            "&",
            "-by:",
            "co-authored",
            "skip-checks:",
            "https://",
            "example.org/",
            "a.b/",
            "/",
            "\u{A0}",
            "\u{3000}",
            "\u{2028}",
            "é",
            "ß",
            "漢",
            "。",
            "”",
            "🙂",
            "\u{200D}",
            "\u{200B}",
            "\u{301}",
            "İ",
            " ",
            "\n",
            "\r\n",
            "\t",
            "x",
            ".",
            ":",
            "_",
            "#",
        ];
        let mut seed = 1_u64;
        let mut any = |below: usize| {
            // From Knuth. What comes only has to be the same each time.
            seed = seed.wrapping_mul(6_364_136_223_846_793_005).wrapping_add(1);
            usize::try_from(seed >> 33).unwrap() % below
        };
        for _ in 0..20_000 {
            let long = 1 + any(12);
            let text: String = (0..long).map(|_| parts[any(parts.len())]).collect();
            let _ = in_title(&text);
            let without = apart(&text);
            let left = find(&without, has_plain_code(&without));
            assert!(left.is_empty(), "{text:?} → {without:?}: {left:?}");
            if has_plain_code(&without) {
                continue;
            }
            for (at, _) in without.match_indices('@') {
                let (before, after) = (&without[..at], &without[at + 1..]);
                let calls = after.starts_with(is_word) && !before.ends_with(is_word);
                let word = before.split_whitespace().next_back().unwrap_or_default();
                let in_page = before.ends_with('/') && word.contains("://");
                assert!(!calls || in_page, "{text:?} → {without:?}");
            }
        }
    }
}
