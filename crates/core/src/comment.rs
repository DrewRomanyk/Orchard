//! Makes words of an agent ready for the owner to put at a pull request in their own name. The agent
//! read what a stranger wrote, so its words can carry anything that does something there: call a
//! person or a bot, leave a line at another issue, or show a picture from elsewhere. See decision 016.

use crate::loose_words::{seen, taken_apart};

const MOST_ROUNDS: usize = 8;
/// A page can show the words around these without them. Whether it does is not asked, because a
/// space too many harms nothing.
const MARKS: &str = "\\*_~`";

/// The same words, and nothing in them does anything on GitHub. Only a block of code that is closed
/// stays as it is. Two results with an empty line between them are as harmless as each alone.
pub fn harmless(text: &str) -> String {
    // Some programs take these for the end of a line, and a command begins at the start of one.
    let text = seen(
        &text
            .replace("\r\n", "\n")
            .replace(['\r', '\u{2028}', '\u{2029}'], "\n"),
    );
    let lines: Vec<_> = text.split('\n').collect();
    let (mut done, mut words) = (Vec::new(), Vec::new());
    let mut at = 0;
    while at < lines.len() {
        let block = opens(lines[at]).and_then(|fence| {
            let rest = &lines[at + 1..];
            let end = rest.iter().position(|line| closes(line, fence))?;
            Some(&rest[..end])
        });
        let Some(block) = block else {
            words.push(lines[at]);
            at += 1;
            continue;
        };
        done.push(quiet(&words.join("\n")));
        words.clear();
        done.push(fenced(block));
        at += block.len() + 2;
    }
    done.push(quiet(&words.join("\n")));
    done.retain(|part| !part.is_empty());
    done.join("\n\n")
}

/// Paths of this computer say who the owner is. `own` is where the agent worked, so what follows it
/// is a path in the project. Everything else in `others` stays here.
pub fn without_folders(text: &str, own: &str, others: &[&str]) -> String {
    let mut text = seen(text).replace(&format!("{own}/"), "").replace(own, ".");
    for folder in others.iter().filter(|folder| folder.len() > 1) {
        while let Some(at) = text.find(folder) {
            let rest = &text[at + folder.len()..];
            let end = rest.find(|c: char| c.is_whitespace() || "`'\"()<>[]".contains(c));
            let end = at + folder.len() + end.unwrap_or(rest.len());
            text.replace_range(at..end, "a folder on my computer");
        }
    }
    text
}

/// The sign and how often it stands there, if a block of code begins with this line.
fn opens(line: &str) -> Option<(char, usize)> {
    let text = line.trim_start_matches(' ');
    let sign = text.chars().next().filter(|c| "`~".contains(*c))?;
    let after = text.trim_start_matches(sign);
    let long = text.len() - after.len();
    let is_one = line.len() - text.len() <= 3 && long >= 3 && !(sign == '`' && after.contains('`'));
    is_one.then_some((sign, long))
}

fn closes(line: &str, (sign, long): (char, usize)) -> bool {
    let ends = opens(line).is_some_and(|(other, times)| other == sign && times >= long);
    ends && line.trim().chars().all(|c| c == sign)
}

/// Its ends are ours, so nothing inside can close it. It gets no label, because GitHub draws some of
/// them and offers `suggestion` to be taken in with one tap.
fn fenced(block: &[&str]) -> String {
    let text = block.join("\n");
    let runs = text.split(|c| c != '`').map(str::len);
    let fence = "`".repeat(runs.max().unwrap_or(0).max(2) + 1);
    format!("{fence}\n{text}\n{fence}")
}

fn quiet(text: &str) -> String {
    let mut text = text.trim_matches('\n').to_owned();
    // What breaks one word can free another one.
    for _ in 0..MOST_ROUNDS {
        let next = spaced(&taken_apart(&text));
        if next == text {
            break;
        }
        text = next;
    }
    text
}

/// Puts a space into whatever begins a link, a picture, HTML, a command or a block of code. A space
/// is enough for each, and the owner sees what the agent wrote. A piece of code never goes on after an
/// empty line.
fn spaced(text: &str) -> String {
    let parts: Vec<_> = text.split("\n\n").map(spaced_part).collect();
    parts.join("\n\n")
}

fn spaced_part(text: &str) -> String {
    let code = has_certain_code(text);
    let mut done = String::with_capacity(text.len());
    let mut in_code = false;
    for (at, c) in text.char_indices() {
        // Before the sign, so that three of them are no longer beside each other.
        if "`~".contains(c) && done.ends_with(&c.to_string().repeat(2)) {
            done.push(' ');
        }
        let rest = &text[at + c.len_utf8()..];
        let next = rest.chars().next().unwrap_or(' ');
        let number = || {
            let shown = rest.chars().find(|c| !MARKS.contains(*c));
            shown.is_some_and(|c| c.is_ascii_digit())
        };
        let is_one = |word| before(&done, word).is_some_and(|c| !c.is_ascii_alphanumeric());
        let begins = || {
            let line = &done[done.rfind('\n').map_or(0, |end| end + 1)..];
            line.chars()
                .all(|c| c.is_whitespace() || c == '>' || MARKS.contains(c))
        };
        match c {
            '`' => in_code = !in_code,
            '\n' => in_code = false,
            _ => {}
        }
        let is_code = code && in_code;
        let space = !next.is_whitespace()
            && match c {
                // A name right after it is broken apart already, if it is no address of a mail.
                '@' => MARKS.contains(next),
                '#' => number(),
                '-' => is_one("gh") && number(),
                '.' => is_one("www"),
                '/' => before(&done, ":/").is_some() || begins(),
                '&' => !is_code && is_named(rest),
                '<' => !is_code && (next.is_ascii_alphabetic() || "/!?".contains(next)),
                ']' => !is_code && "(:".contains(next),
                _ => false,
            };
        done.push(c);
        if space {
            done.push(' ');
        }
    }
    done
}

/// The sign right before `word`, if the page can show that `text` ends with it. A mark in between
/// counts as such a sign: in `a\GH` no letter stands before the word.
fn before(text: &str, word: &str) -> Option<char> {
    let mut back = text.chars().rev();
    let is_there = word.chars().rev().all(|one| {
        let shown = back.find(|c| !MARKS.contains(*c));
        shown.is_some_and(|c| c.eq_ignore_ascii_case(&one))
    });
    is_there.then(|| back.next().unwrap_or(' '))
}

/// A sign by its name, such as `&sol;`. It is shown as that sign.
fn is_named(rest: &str) -> bool {
    let name = rest.split(';').next().unwrap_or_default();
    name.len() < rest.len() && !name.is_empty() && name.chars().all(|c| c.is_ascii_alphanumeric())
}

/// Whether each two backticks of a line certainly are one piece of code. In a table a line can end
/// one in between.
fn has_certain_code(text: &str) -> bool {
    let pairs = |line: &str| line.matches('`').count().is_multiple_of(2);
    !(text.contains("``") || text.contains("\\`") || text.contains('|'))
        && text.split('\n').all(pairs)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// All that the text of a review has to hold back, and what has to stay as it is.
    const CASES: [(&str, &str); 50] = [
        // Calls a person or a bot, also from inside of a sentence's code.
        ("Ask @kim", "Ask @ kim"),
        ("`@bot merge`", "`@ bot merge`"),
        ("https://x.y/@kim", "https:// x.y/@ kim"),
        ("kim@example.com", "kim@example.com"),
        // Leaves a line at another issue, or closes it.
        ("See #12", "See # 12"),
        ("tide/timer#12", "tide/timer# 12"),
        ("GH-12 and high-12", "GH- 12 and high-12"),
        ("Fixes #12", "Fixes issue # 12"),
        (
            "https://github.com/tide/timer/pull/3",
            "https:// github.com/tide/timer/pull/3",
        ),
        ("www.github.com/a/b/pull/3", "www. github.com/a/b/pull/3"),
        // The same, written so that only the page shows it.
        ("GH\\-12", "GH\\- 12"),
        ("a\\GH-12", "a\\GH- 12"),
        ("a*GH-12*", "a*GH- 12*"),
        ("G**H**-12", "G**H**- 12"),
        ("GH-**12**", "GH- **12**"),
        ("_GH-12_", "_GH- 12_"),
        ("#**12**", "# **12**"),
        ("@**kim**", "@ **kim**"),
        ("w*w*w.a.b", "w*w*w. a.b"),
        ("https:/**/a.b**", "https:/**/ a.b**"),
        ("**/merge**", "**/ merge**"),
        ("> /merge", "> / merge"),
        ("a * b, 2 * 3 and x_y-1", "a * b, 2 * 3 and x_y-1"),
        ("www\\.a.b", "www\\. a.b"),
        ("https:\\/\\/a.b", "https:\\/\\/ a.b"),
        ("https:&sol;/a.b, `&lt;`", "https:& sol;/a.b, `&lt;`"),
        ("\\/merge", "\\/ merge"),
        // Commands of bots begin a line.
        ("/merge", "/ merge"),
        ("Good.\n  /merge now", "Good.\n  / merge now"),
        ("Good.\r/merge", "Good.\n/ merge"),
        ("Good.\u{2028}/merge", "Good.\n/ merge"),
        ("src/main.rs and /etc", "src/main.rs and /etc"),
        // Pictures, links and HTML.
        ("![x](//a.b/c.png)", "![x] (//a.b/c.png)"),
        ("[safe](https://a.b)", "[safe] (https:// a.b)"),
        ("[safe]\n\n[safe]: //a.b", "[safe]\n\n[safe] : //a.b"),
        ("<img src=x>", "< img src=x>"),
        ("a </details> b", "a < /details> b"),
        ("<https://a.b>", "< https:// a.b>"),
        ("a <!-- hidden -->", "a < ! -- hidden -->"),
        ("a < b, `Vec<u8>`, `a[0](1)`", "a < b, `Vec<u8>`, `a[0](1)`"),
        ("| ` | <b> ` |", "| ` | < b> ` |"),
        // Nobody sees these.
        ("a\u{200B}b\u{202E}c", "abc"),
        // A closed block stays, with ends of our own and without its label.
        (
            "So:\n```sh\n@kim #12\n/merge <b>\n```\nDone",
            "So:\n\n```\n@kim #12\n/merge <b>\n```\n\nDone",
        ),
        ("```suggestion\nx\n```", "```\nx\n```"),
        ("~~~\n```\n@kim\n~~~", "````\n```\n@kim\n````"),
        ("````\n```\n````", "````\n```\n````"),
        // One that is not closed is no block.
        ("```\n@kim", "`` `\n@ kim"),
        ("```\n@kim\n~~~", "`` `\n@ kim\n~~ ~"),
        ("- ```\n  /merge\n  ```", "- `` `\n  / merge\n  `` `"),
        ("", ""),
    ];

    #[test]
    fn nothing_in_it_does_anything_and_code_stays() {
        for (text, says) in CASES {
            assert_eq!(harmless(text), says, "{text:?}");
        }
    }

    /// Cleaned once more nothing changes, so nothing is left. That holds for each two cases beside
    /// each other, and also for two that were cleaned alone, as the owner puts them together.
    #[test]
    fn two_of_them_free_nothing() {
        for (a, _) in CASES {
            for (b, _) in CASES {
                for between in ["", " ", "\n", "\n\n"] {
                    let once = harmless(&format!("{a}{between}{b}"));
                    assert_eq!(harmless(&once), once, "{a:?} {between:?} {b:?}");
                }
                let both = [harmless(a), harmless(b)].join("\n\n");
                assert_eq!(harmless(&both), both.trim_matches('\n'), "{a:?} {b:?}");
            }
        }
    }

    /// Asked in another way than the code does it, so that both would have to be wrong.
    #[test]
    fn no_made_up_text_leaves_anything_behind() {
        let parts = [
            "GH", "\\-", "-", "12", "www", "\\.", "https:", "\\/", "&sol;", "@", "@kim", "#12",
            "a/b#1", "GH-1", "fixes", "/merge", "/", "<", "<b>", "<!--", "![x]", "[x]", "]",
            "(//a.b)", ": //a.b", "https://", "www.", "a.b/", "`", "``", "```", "~~~", "~", "|",
            "\\", "*", "**", "_", "~~", "&#35;", " ", "    ", "\n", "\n\n", "\r", "\t", "\u{2028}",
            "\u{200B}", "é", "- ", "> ", "x",
        ];
        let mut seed = 1_u64;
        let mut any = |below: usize| {
            // From Knuth. What comes only has to be the same each time.
            seed = seed.wrapping_mul(6_364_136_223_846_793_005).wrapping_add(1);
            usize::try_from(seed >> 33).unwrap() % below
        };
        for _ in 0..20_000 {
            let long = 1 + any(14);
            let text: String = (0..long).map(|_| parts[any(parts.len())]).collect();
            let clean = harmless(&text);
            assert_eq!(harmless(&clean), clean, "{text:?}");
            // Outside of blocks, whose ends are the only three backticks beside each other.
            let mut fence = None;
            for line in clean.split('\n') {
                if line.starts_with("```") && line.chars().all(|c| c == '`') {
                    match fence {
                        None => fence = Some(line),
                        Some(begin) if begin == line => fence = None,
                        Some(_) => {}
                    }
                    continue;
                }
                if fence.is_some() {
                    continue;
                }
                let signs = "!\"#$%&'()*+,-./:;<=>?@[\\]^_`{|}~";
                // As a page shows it: a backslash goes only where a sign follows.
                let mut shown = line.to_ascii_lowercase();
                for sign in signs.chars().filter(|c| *c != '\\') {
                    shown = shown.replace(&format!("\\{sign}"), &sign.to_string());
                }
                let bare = line
                    .to_ascii_lowercase()
                    .replace(['\\', '*', '_', '~', '`'], "");
                for read in [&shown, &bare] {
                    for (at, _) in read.match_indices("gh-1") {
                        let inside = read[..at].ends_with(|c: char| c.is_ascii_alphanumeric());
                        assert!(inside, "{text:?} → {clean:?}");
                    }
                    for bad in ["://a", "://w", "://x", "://@", "://h", "://g", "#12"] {
                        assert!(!read.contains(bad), "{bad}: {text:?} → {clean:?}");
                    }
                }
                let command = (bare.trim_start().strip_prefix('/'))
                    .is_some_and(|rest| rest.starts_with(|c: char| !c.is_whitespace()));
                let mut calls = line.match_indices("@kim");
                let mail = |at| line[..at].ends_with(|c: char| c.is_ascii_alphanumeric());
                assert!(calls.all(|(at, _)| mail(at)), "{text:?} → {clean:?}");
                assert!(!command, "{text:?} → {clean:?}");
                for bad in ["://a", "://w", "://x", "://@", "#12", "```", "~~~"] {
                    assert!(!line.contains(bad), "{bad}: {text:?} → {clean:?}");
                }
                if !line.contains('`') {
                    for bad in ["](", "<b", "<!", "]:"] {
                        assert!(!line.contains(bad), "{bad}: {text:?} → {clean:?}");
                    }
                }
            }
            assert_eq!(fence, None, "{text:?} → {clean:?}");
        }
    }

    #[test]
    fn folders_of_the_owner_stay_here() {
        let own = "/Users/kim/Library/Application Support/Orchard/work/p1-1";
        let data = "/Users/kim/Library/Application Support/Orchard";
        let clean = |text: &str| without_folders(text, own, &[data, "/Users/kim"]);
        for (text, says) in [
            (format!("In `{own}/src/a.rs`:3"), "In `src/a.rs`:3"),
            (format!("cd {own}"), "cd ."),
            (
                format!("{data}/private/x, and"),
                "a folder on my computer and",
            ),
            (
                "See (/Users/k\u{200B}im/.ssh/id) there".into(),
                "See (a folder on my computer) there",
            ),
            ("/etc/hosts".into(), "/etc/hosts"),
        ] {
            assert_eq!(clean(&text), says);
        }
        assert_eq!(without_folders("a/b", "x", &["", "/"]), "a/b");
    }
}
