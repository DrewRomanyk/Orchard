//! Makes words of an agent ready for the owner to put at a pull request in their own name. The agent
//! read what a stranger wrote, so its words can carry anything that does something there: call a
//! person or a bot, leave a line at another issue, or show a picture from elsewhere. It is best
//! effort, and the owner reads the text before it goes anywhere. See decision 016.

use crate::loose_words::{seen, taken_apart};

const MOST_ROUNDS: usize = 8;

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
            Some((&rest[..end], fence.2))
        });
        let Some((block, left)) = block else {
            words.push(lines[at]);
            at += 1;
            continue;
        };
        done.push(quiet(&words.join("\n")));
        words.clear();
        done.push(fenced(block, left));
        at += block.len() + 2;
    }
    done.push(quiet(&words.join("\n")));
    done.retain(|part| !part.is_empty());
    done.join("\n\n")
}

/// Paths of this computer say who the owner is. `own` is where the agent worked, so what follows it
/// is a path in the project. Everything else in `others` stays here, in the spellings that a path
/// usually has. No list knows all of them.
pub fn without_folders(text: &str, own: &str, others: &[&str]) -> String {
    let inside = |_: &str, rest: &str| match rest.starts_with('/') {
        true => (1, ""),
        false => (0, "."),
    };
    let elsewhere = |before: &str, rest: &str| {
        let quoted = before.ends_with(['`', '\'', '"']);
        (rest_of_path(rest, quoted), "a folder on my computer")
    };
    let text = replaced(&seen(text), own, inside);
    let each = others.iter();
    each.fold(text, |text, folder| replaced(&text, folder, elsewhere))
}

/// `by` gets what stands before and after a folder, and says how much of the latter goes with it and
/// what comes instead. It is found also as `/users//Kim`, `%2FUsers%2Fkim` or `\/Users\/kim`.
fn replaced(text: &str, folder: &str, by: fn(&str, &str) -> (usize, &'static str)) -> String {
    let name: Vec<_> = plain(folder).into_iter().map(|one| one.0).collect();
    if name.len() < 2 || name[0] != '/' {
        return text.to_owned();
    }
    let (mut done, mut from) = (String::new(), 0);
    for some in plain(text).windows(name.len()) {
        let (at, end) = (some[0].1, some[name.len() - 1].2);
        if at >= from && some.iter().map(|one| &one.0).eq(&name) {
            let (more, instead) = by(&text[from..at], &text[end..]);
            done += &text[from..at];
            done += instead;
            from = end + more;
        }
    }
    done + &text[from..]
}

/// Each sign of a path as a program takes it, and from where to where it is written.
fn plain(text: &str) -> Vec<(char, usize, usize)> {
    let mut done: Vec<(char, usize, usize)> = Vec::new();
    let mut from = 0;
    while let Some(c) = text[from..].chars().next() {
        let code = text.get(from + 1..from + 3).filter(|_| c == '%');
        let code = code.and_then(|code| u8::from_str_radix(code, 16).ok());
        let (c, end) = match code.filter(u8::is_ascii) {
            Some(code) => (code.into(), from + 3),
            None => (c, from + c.len_utf8()),
        };
        let again = done.last().is_some_and(|last| last.0 == '/')
            && (c == '/' || c == '.' && text[end..].starts_with(['/', '%', '\\']));
        if !(again || "\\\u{200C}\u{200D}".contains(c)) {
            done.push((c.to_ascii_lowercase(), from, end));
        }
        from = end;
    }
    done
}

/// Names of folders can have spaces, so all goes that a later `/` could belong to, and in quotes all
/// up to their end.
fn rest_of_path(rest: &str, quoted: bool) -> usize {
    let end = rest.find(|c| "`'\"()<>[],;:\n\r\u{2028}\u{2029}".contains(c));
    let end = end.unwrap_or(rest.len());
    if quoted {
        return end;
    }
    if rest.starts_with(char::is_whitespace) {
        return 0;
    }
    let last = rest[..end].rfind('/').unwrap_or(0);
    let word = rest[last..end].find(char::is_whitespace);
    word.map_or(end, |long| last + long)
}

/// The sign, how often it stands there and after how many spaces, if a block of code begins with
/// this line. In a list one stands far to the right.
fn opens(line: &str) -> Option<(char, usize, usize)> {
    let text = line.trim_start_matches(' ');
    let sign = text.chars().next().filter(|c| "`~".contains(*c))?;
    let after = text.trim_start_matches(sign);
    let long = text.len() - after.len();
    let is_one = long >= 3 && !(sign == '`' && after.contains('`'));
    is_one.then_some((sign, long, line.len() - text.len()))
}

fn closes(line: &str, (sign, long, _): (char, usize, usize)) -> bool {
    let ends = opens(line).is_some_and(|(other, times, _)| other == sign && times >= long);
    ends && line.trim().chars().all(|c| c == sign)
}

/// Its ends are ours, so nothing inside can close it. It gets no label, because GitHub draws some of
/// them and offers `suggestion` to be taken in with one tap.
fn fenced(block: &[&str], left: usize) -> String {
    let moved = block.iter().map(|line| {
        let spaces = line.len() - line.trim_start_matches(' ').len();
        &line[spaces.min(left)..]
    });
    let text = moved.collect::<Vec<_>>().join("\n");
    let runs = text.split(|c| c != '`').map(str::len);
    let fence = "`".repeat(runs.max().unwrap_or(0).max(2) + 1);
    format!("{fence}\n{text}\n{fence}")
}

fn quiet(text: &str) -> String {
    let mut text = text.trim_matches('\n').to_owned();
    // What breaks one word can free another one.
    for _ in 0..MOST_ROUNDS {
        let next = spaced(&taken_apart(&as_read(&text)));
        if next == text {
            break;
        }
        text = next;
    }
    text
}

/// Without each backslash that a page does not show, because a sign follows it.
fn as_read(text: &str) -> String {
    let mut after = text.chars().skip(1);
    let is_shown = |c: &char| {
        let next = after.next();
        *c != '\\' || !next.is_some_and(|c| c.is_ascii_punctuation())
    };
    text.chars().filter(is_shown).collect()
}

/// Puts a space into whatever begins a link, a picture, HTML, a sign by its name, a command or a
/// block of code. A space is enough for each, and the owner sees what the agent wrote. Code within a
/// sentence is no exception: Markdown reads some of these before it looks for code.
fn spaced(text: &str) -> String {
    let is_mark = |c: char| "*_~`".contains(c);
    let mut done = String::with_capacity(text.len());
    for (at, c) in text.char_indices() {
        let rest = &text[at + c.len_utf8()..];
        let next = rest.chars().next().unwrap_or(' ');
        let ends = |word: &str| {
            let end = done.len().checked_sub(word.len());
            end.is_some_and(|at| done.as_bytes()[at..].eq_ignore_ascii_case(word.as_bytes()))
        };
        // Before the sign: `www.` alone is a link, and three signs of code may not be side by side.
        let space_before = match c {
            '.' => ends("www"),
            '`' => ends("``"),
            '~' => ends("~~"),
            _ => false,
        };
        let number = next.is_ascii_digit() || is_mark(next);
        let space = !next.is_whitespace()
            && match c {
                // `taken_apart` has done it if a name follows.
                '@' => is_mark(next),
                '#' => number,
                '-' => number && (ends("gh") || done.ends_with(is_mark)),
                '/' => ends(":/") || begins_line(&done),
                '&' => is_named(rest),
                '<' => next.is_ascii_alphabetic() || "/!?".contains(next),
                ']' => "(:".contains(next),
                _ => false,
            };
        if space_before {
            done.push(' ');
        }
        done.push(c);
        if space {
            done.push(' ');
        }
    }
    done
}

fn begins_line(before: &str) -> bool {
    let line = before.rsplit('\n').next().unwrap_or_default();
    line.chars()
        .all(|c| c.is_whitespace() || ">*_~`".contains(c))
}

/// A sign by its name, such as `&sol;`. It is shown as that sign.
fn is_named(rest: &str) -> bool {
    let after = rest.trim_start_matches(|c: char| c.is_ascii_alphanumeric());
    after.len() < rest.len() && after.starts_with(';')
}

#[cfg(test)]
mod tests {
    use super::*;

    /// All that the text of a review has to hold back, and what has to stay as it is.
    const CASES: [(&str, &str); 51] = [
        // Calls a person or a bot, also from inside of a sentence's code.
        ("Ask @kim", "Ask @ kim"),
        ("`@bot merge`", "`@ bot merge`"),
        ("https://x.y/@kim", "https:// x.y/@ kim"),
        ("kim@example.com", "kim@example.com"),
        // Leaves a line at another issue, or closes it.
        ("See #12", "See # 12"),
        ("tide/timer#12", "tide/timer# 12"),
        ("GH-12 and patch-12", "GH- 12 and patch-12"),
        ("Fixes #12", "Fixes issue # 12"),
        (
            "https://github.com/tide/timer/pull/3",
            "https:// github.com/tide/timer/pull/3",
        ),
        ("www.github.com/a/b/pull/3", "www .github.com/a/b/pull/3"),
        // The same, written so that only the page shows it.
        ("GH\\-12", "GH- 12"),
        ("a\\GH-12", "a\\GH- 12"),
        ("a*GH-12*", "a*GH- 12*"),
        ("G**H**-12", "G**H**- 12"),
        ("GH-**12**", "GH- **12**"),
        ("_GH-12_", "_GH- 12_"),
        ("#**12**", "# **12**"),
        ("@**kim**", "@ **kim**"),
        ("**/merge**", "**/ merge**"),
        ("> /merge", "> / merge"),
        ("a * b, 2 * 3 and x_y-1", "a * b, 2 * 3 and x_y-1"),
        ("www\\.a.b", "www .a.b"),
        ("https:\\/\\/a.b", "https:// a.b"),
        ("https:&sol;/a.b, `&lt;`", "https:& sol;/a.b, `& lt;`"),
        ("\\/merge", "/ merge"),
        ("\\\\\\#12 and C:\\dir", "# 12 and C:\\dir"),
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
        ("a < b, R&D, `Vec<u8>`", "a < b, R&D, `Vec< u8>`"),
        (
            "[the fix`]\n\n[the fix`]: https:\\/\\/a.b/c '`'",
            "[the fix`]\n\n[the fix`] : https:// a.b/c '`'",
        ),
        (
            "![x`]\n\n[x`]: //a.b/c.png '`'",
            "![x`]\n\n[x`] : //a.b/c.png '`'",
        ),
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
        // In a list it stands far to the right.
        (
            "1. So\n\n     ```sh\n     a\n       @kim\n     ```",
            "1. So\n\n```\na\n  @kim\n```",
        ),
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
                let line = line.to_ascii_lowercase();
                let hidden = |sign| line.contains(&format!("\\{sign}"));
                assert!(!signs.chars().any(hidden), "{text:?} → {clean:?}");
                let bare = line.replace(['*', '_', '~', '`'], "");
                for bad in [
                    "://a", "://w", "://x", "://@", "://h", "://g", "#12", "&sol;", "```", "~~~",
                    "](", "]:", "<b", "<!", "www.",
                ] {
                    assert!(!line.contains(bad), "{bad}: {text:?} → {clean:?}");
                }
                for (name, read) in [("gh-1", &line), ("@kim", &line), ("gh-1", &bare)] {
                    for (at, _) in read.match_indices(name) {
                        let inside = read[..at].ends_with(|c: char| c.is_ascii_alphanumeric());
                        assert!(inside, "{text:?} → {clean:?}");
                    }
                }
                let command = (bare.trim_start().strip_prefix('/'))
                    .is_some_and(|rest| rest.starts_with(|c: char| !c.is_whitespace()));
                assert!(!command, "{text:?} → {clean:?}");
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
                "a folder on my computer, and",
            ),
            (
                "See (/Users/k\u{200B}im/.ssh/id) there".into(),
                "See (a folder on my computer) there",
            ),
            ("/etc/hosts".into(), "/etc/hosts"),
            (
                "/Users/kim and src/a.rs".into(),
                "a folder on my computer and src/a.rs",
            ),
            // The other spellings, and names with a space.
            ("/users/Kim/x".into(), "a folder on my computer"),
            (
                "/Users//kim/x, /Users/./kim".into(),
                "a folder on my computer, a folder on my computer",
            ),
            ("%2FUsers%2Fkim%2Fx".into(), "a folder on my computer"),
            (
                "\\/Users\\/k\u{200D}im\\/x".into(),
                "\\a folder on my computer",
            ),
            (
                "In /Users/kim/My Secret Client/x now".into(),
                "In a folder on my computer now",
            ),
            (
                "`/Users/kim/My Client` now".into(),
                "`a folder on my computer` now",
            ),
        ] {
            assert_eq!(clean(&text), says);
        }
        assert_eq!(without_folders("a/b", "x", &["", "/"]), "a/b");
    }
}
