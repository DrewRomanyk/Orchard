//! Which sections of a design an edit touches. Protected ones always need the owner.

use std::collections::BTreeMap;

/// A heading that contains one of these is protected, with everything below it.
const PROTECTED: [&str; 6] = [
    "acceptance",
    "scope",
    "money",
    "permissions",
    "personal data",
    "release",
];

/// Named for text that comes before every heading. Nobody said what it is, so it is protected.
pub const BEFORE_HEADINGS: &str = "Before the first heading";

/// Headings of the sections that changed, in the order of the document.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Edit {
    pub protected: Vec<String>,
    pub other: Vec<String>,
}

/// Compare two Markdown texts. `cited` holds the headings that recorded answers rely on.
///
/// Only blank lines around a section and spaces at the end of a line are ignored. If the old
/// text marks no protected section, nobody said which parts matter, so every change is protected.
///
/// This is not a full Markdown parser. A changed section it cannot read for certain, because of
/// HTML or an unusual heading, is protected too.
pub fn compare(old: &str, new: &str, cited: &[String]) -> Edit {
    let (before, after) = (sections(old), sections(new));
    let cited: Vec<String> = cited.iter().map(|heading| plain(heading)).collect();
    let marked = before
        .iter()
        .any(|section| guard(&section.path, &[]).is_some());
    let (had, has) = (by_path(&before), by_path(&after));
    let mut edit = Edit::default();
    for section in after.iter().chain(&before) {
        if had.get(&section.key) == has.get(&section.key) {
            continue;
        }
        let own = section.path.last().map_or(BEFORE_HEADINGS, String::as_str);
        let (list, name) = match guard(&section.path, &cited) {
            Some(heading) => (&mut edit.protected, heading),
            None if !marked || unclear(&section.key, &had, &has) => (&mut edit.protected, own),
            None => (&mut edit.other, own),
        };
        if !list.iter().any(|known| known == name) {
            list.push(name.into());
        }
    }
    edit
}

/// Deeper than any level Markdown has.
const BELOW_ALL: usize = 7;

struct Section {
    /// Its heading and the ones above it, as written. Empty before the first heading.
    path: Vec<String>,
    /// The same without case and marks, so "**Scope**" and "Scope" are one section.
    key: Vec<String>,
    lines: Vec<String>,
}

/// What a section says. Its heading is part of that, because "Limit -5" is not "Limit 5".
#[derive(PartialEq, Eq)]
struct Content<'a> {
    heading: String,
    body: &'a [String],
}

impl Section {
    fn new(path: Vec<String>) -> Self {
        Self {
            key: path.iter().map(|heading| plain(heading)).collect(),
            path,
            lines: Vec::new(),
        }
    }

    fn content(&self) -> Content<'_> {
        let blank = |line: &&String| line.is_empty();
        let start = self.lines.iter().take_while(blank).count();
        let end = self.lines.iter().rev().take_while(blank).count();
        let heading = self.path.last().map_or("", String::as_str);
        Content {
            heading: heading.replace(['*', '_', '`'], "").to_lowercase(),
            body: self.lines.get(start..self.lines.len() - end).unwrap_or(&[]),
        }
    }
}

type Found<'a> = BTreeMap<&'a Vec<String>, Vec<Content<'a>>>;

/// Sections with the same path stay apart, in order, so none can hide behind another.
fn by_path(sections: &[Section]) -> Found<'_> {
    let mut found = Found::new();
    for section in sections {
        let content = section.content();
        // Text before the first heading counts only if there is any.
        if !(section.path.is_empty() && content.body.is_empty()) {
            found.entry(&section.key).or_default().push(content);
        }
    }
    found
}

/// True if a reader could see this section differently from how it was read here.
fn unclear(key: &Vec<String>, had: &Found<'_>, has: &Found<'_>) -> bool {
    let usual = |c: char| c.is_ascii_alphanumeric() || " .,:;'\"()/-+!?#".contains(c);
    let mut sections = [had, has].into_iter().filter_map(|found| found.get(key));
    key.is_empty()
        || sections.any(|sections| {
            sections.iter().any(|section| {
                !section.heading.chars().all(usual)
                    || section.body.iter().any(|line| has_html(line))
            })
        })
}

/// A tag or comment can hide text or start a section of its own.
fn has_html(line: &str) -> bool {
    let after = line.split('<').skip(1);
    after
        .filter_map(|rest| rest.chars().next())
        .any(|c| c.is_ascii_alphabetic() || "/!?".contains(c))
}

/// The outermost heading that protects this section.
fn guard<'a>(path: &'a [String], cited: &[String]) -> Option<&'a str> {
    let protects = |heading: &&String| {
        let words = plain(heading);
        cited.contains(&words)
            || PROTECTED
                .iter()
                .any(|name| format!(" {words} ").contains(&format!(" {name} ")))
    };
    path.iter().find(protects).map(String::as_str)
}

/// Lowercase words with single spaces, and no Markdown or punctuation.
fn plain(heading: &str) -> String {
    let words = heading.split(|c: char| !c.is_alphanumeric());
    let words: Vec<String> = words
        .filter(|word| !word.is_empty())
        .map(str::to_lowercase)
        .collect();
    words.join(" ")
}

fn sections(text: &str) -> Vec<Section> {
    let mut found = vec![Section::new(Vec::new())];
    let mut above: Vec<(usize, String)> = Vec::new();
    let mut fence: Option<(char, usize)> = None;
    // A carriage return alone also ends a line in Markdown.
    for line in text.replace('\r', "\n").lines() {
        let line = line.trim_end();
        let current = found.last_mut().expect("starts with one");
        if let Some((mark, length)) = fence {
            let end = fence_of(line)
                .is_some_and(|(m, n, rest)| m == mark && n >= length && rest.is_empty());
            if end {
                fence = None;
            }
            current.lines.push(line.into());
            continue;
        }
        if let Some((mark, length, _)) = fence_of(line) {
            fence = Some((mark, length));
            current.lines.push(line.into());
            continue;
        }
        let heading = match underline(line) {
            Some(level) => take_underlined(&mut current.lines, level),
            None => hashes(line),
        };
        let Some((level, heading)) = heading else {
            current.lines.push(line.into());
            continue;
        };
        above.retain(|(outer, _)| *outer < level);
        above.push((level, heading.trim().into()));
        let path = above.iter().map(|(_, heading)| heading.clone()).collect();
        found.push(Section::new(path));
    }
    found
}

/// Up to three spaces may come before a block mark. More make it code.
fn unindented(line: &str) -> Option<&str> {
    let text = line.trim_start_matches(' ');
    (line.len() - text.len() <= 3).then_some(text)
}

/// The mark and length of a code fence, and what follows it.
fn fence_of(line: &str) -> Option<(char, usize, &str)> {
    let text = unindented(line)?;
    let mark = text.chars().next().filter(|c| ['`', '~'].contains(c))?;
    let rest = text.trim_start_matches(mark);
    let length = text.len() - rest.len();
    let opens = length >= 3 && !(mark == '`' && rest.contains('`'));
    opens.then_some((mark, length, rest.trim()))
}

fn hashes(line: &str) -> Option<(usize, String)> {
    let text = unindented(line)?;
    let rest = text.trim_start_matches('#');
    let level = text.len() - rest.len();
    let is_heading = (1..=6).contains(&level) && (rest.is_empty() || rest.starts_with([' ', '\t']));
    is_heading.then(|| (level, rest.trim().trim_end_matches('#').trim().into()))
}

/// Turn the line above an underline into a heading, unless there is no text there.
///
/// After a list or in the middle of a paragraph, the same line can be a rule instead. Then the
/// heading goes below the current one, so whatever protects this place still does.
fn take_underlined(lines: &mut Vec<String>, level: usize) -> Option<(usize, String)> {
    let text = lines.pop_if(|text| !text.is_empty())?;
    let starts_block = lines.last().is_none_or(String::is_empty);
    let is_plain =
        text.starts_with(|c: char| c.is_alphabetic() || c == '*' && !text[1..].starts_with(' '));
    let level = if starts_block && is_plain {
        level
    } else {
        BELOW_ALL
    };
    Some((level, text))
}

/// A line of `=` or `-`, and the level it gives the line above it.
fn underline(line: &str) -> Option<usize> {
    let text = unindented(line)?;
    let only = |mark: char| !text.is_empty() && text.chars().all(|c| c == mark);
    if only('=') {
        Some(1)
    } else {
        only('-').then_some(2)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const DESIGN: &str = "# Quiet hours\n\nWhy.\n\n## Scope\n\nInbox only.\n\n## Approach\n\nA timer.\n\n\
        ## Acceptance\n\n- Snoozed stays snoozed.\n\n### Later\n\nNothing.\n";

    fn edit(old: &str, new: &str) -> (Vec<String>, Vec<String>) {
        let Edit { protected, other } = compare(old, new, &[]);
        (protected, other)
    }

    fn change(from: &str, to: &str) -> (Vec<String>, Vec<String>) {
        assert_eq!(DESIGN.matches(from).count(), 1, "{from}");
        edit(DESIGN, &DESIGN.replace(from, to))
    }

    fn names(names: &[&str]) -> Vec<String> {
        names.iter().map(|name| (*name).into()).collect()
    }

    #[test]
    fn an_edit_is_placed_in_the_section_it_touches() {
        assert_eq!(
            change("A timer.", "A cron job."),
            (names(&[]), names(&["Approach"]))
        );
        assert_eq!(
            change("Inbox only.", "All."),
            (names(&["Scope"]), names(&[]))
        );
        assert_eq!(
            change("Why.", "Because."),
            (names(&[]), names(&["Quiet hours"]))
        );
        assert_eq!(
            change("Nothing.", "Pay for it."),
            (names(&["Acceptance"]), names(&[])),
            "a protected section covers what is below it"
        );
        let both = DESIGN.replace("timer", "job").replace("only", "too");
        assert_eq!(
            edit(DESIGN, &both),
            (names(&["Scope"]), names(&["Approach"]))
        );
    }

    #[test]
    fn only_layout_is_ignored() {
        for same in [
            DESIGN.replace("\n\n", "\n\n\n"),
            DESIGN.replace("only.", "only.  "),
            DESIGN.replace("\n", "\r\n"),
            DESIGN.replace("## Scope", "## **SCOPE** ##"),
        ] {
            assert_eq!(edit(DESIGN, &same), (vec![], vec![]), "{same}");
        }
        let (protected, _) = change("- Snoozed stays", "    - Snoozed stays");
        assert_eq!(
            protected,
            ["Acceptance"],
            "an indent can change the meaning"
        );
    }

    #[test]
    fn removing_renaming_or_adding_a_protected_section_is_protected() {
        for (from, to, protected) in [
            ("## Scope\n\nInbox only.\n\n", "", "Scope"),
            ("## Scope", "## Ideas", "Scope"),
            ("## Approach\n\nA timer.", "## Money\n\nA timer.", "Money"),
            ("## Approach", "## Personal data", "Personal data"),
            ("## Approach", "## Out of scope", "Out of scope"),
            ("## Approach", "## Release plan", "Release plan"),
            ("## Approach", "## Permissions", "Permissions"),
        ] {
            let (found, _) = change(from, to);
            assert_eq!(found, [protected], "{to}");
        }
        let (protected, other) = change("## Approach", "## Telescopes");
        assert_eq!(
            (protected.len(), other.len()),
            (0, 2),
            "a word, not a part of one"
        );
    }

    #[test]
    fn a_second_section_of_the_same_name_cannot_hide_a_change() {
        let twice = format!("{DESIGN}\n## Scope\n\nEverything.\n");
        assert_eq!(edit(DESIGN, &twice), (names(&["Scope"]), names(&[])));
        let changed = twice.replace("Everything.", "Everything and more.");
        assert_eq!(edit(&twice, &changed), (names(&["Scope"]), names(&[])));
    }

    #[test]
    fn a_heading_in_any_form_is_a_heading_and_code_is_not() {
        let underlined = DESIGN.replace("## Scope", "Scope\n---");
        assert_eq!(edit(DESIGN, &underlined), (vec![], vec![]));
        let changed = underlined.replace("Inbox only.", "All.");
        assert_eq!(edit(&underlined, &changed), (names(&["Scope"]), names(&[])));

        for (open, close) in [("```", "```"), ("~~~~ text", "~~~~~")] {
            let code = format!("{open}\n## Approach\n~~~\n{close}\n\nInbox only.");
            let fenced = DESIGN.replace("Inbox only.", &code);
            let changed = fenced.replace("Inbox only.", "All.");
            let (protected, other) = edit(&fenced, &changed);
            assert_eq!(
                (protected, other),
                (names(&["Scope"]), names(&[])),
                "{open}"
            );
        }
        let ruled = DESIGN.replace("Inbox only.", "\n---\nInbox only.");
        let changed = ruled.replace("Inbox only.", "All.");
        assert_eq!(
            edit(&ruled, &changed).0,
            ["Scope"],
            "a rule is not a heading"
        );
    }

    #[test]
    fn text_it_cannot_place_is_protected() {
        let unplaced = format!("Costs nothing.\n\n{DESIGN}");
        assert_eq!(
            edit(DESIGN, &unplaced),
            (names(&[BEFORE_HEADINGS]), names(&[]))
        );
        let unmarked = "# Notes\n\nOne.\n";
        let changed = unmarked.replace("One", "Two");
        assert_eq!(edit(unmarked, &changed), (names(&["Notes"]), names(&[])));
        assert_eq!(edit("", "x"), (names(&[BEFORE_HEADINGS]), names(&[])));
        assert_eq!(edit("", ""), (vec![], vec![]));
    }

    #[test]
    fn a_section_that_may_look_different_to_a_reader_is_protected() {
        // Everything between the marks would disappear, although only two sections change.
        let hidden = DESIGN.replace("A timer.", "A timer. <!--") + "\n## After\n\n-->\n";
        assert_eq!(edit(DESIGN, &hidden).0, ["Approach"]);
        for heading in [
            "Scop&#101;",
            "S\u{200b}cope",
            "Sсope",
            "<b>Sco</b>pe",
            "Sco\\pe",
        ] {
            let disguised = DESIGN.replace("## Approach", &format!("## {heading}"));
            let changed = disguised.replace("A timer.", "A cron job.");
            assert_eq!(edit(&disguised, &changed), (names(&[heading]), names(&[])));
        }
        let returned = DESIGN.replace("A timer.", "A timer.\r\r## Money\r\r5");
        assert_eq!(edit(DESIGN, &returned), (names(&["Money"]), names(&[])));
    }

    #[test]
    fn a_heading_is_part_of_what_a_section_says() {
        let limit = DESIGN.replace("## Approach", "## Limit: -5");
        let changed = limit.replace("Limit: -5", "Limit: 5");
        assert_eq!(
            edit(&limit, &changed),
            (names(&[]), names(&["Limit: 5", "Limit: -5"]))
        );
        let scope = DESIGN.replace("## Scope", "## Scope: 5");
        let changed = scope.replace("Scope: 5", "Scope: -5");
        assert_eq!(
            edit(&scope, &changed),
            (names(&["Scope: -5", "Scope: 5"]), names(&[]))
        );
    }

    #[test]
    fn what_an_answer_relies_on_is_protected_too() {
        let new = DESIGN.replace("A timer.", "A cron job.");
        let edit = compare(DESIGN, &new, &names(&["approach"]));
        assert_eq!(
            (edit.protected, edit.other),
            (names(&["Approach"]), names(&[]))
        );
        let unmarked = "# Notes\n\nOne.\n\n# Limits\n\nTwo.\n";
        let edit = compare(unmarked, &unmarked.replace("One", "1"), &names(&["Limits"]));
        assert_eq!(edit.protected, ["Notes"], "a citation only adds protection");
    }
}
