//! Which sections of a design an edit touches. This informs the owner, who approves every edit.
//!
//! [`untouched`] tells them which sections nobody has written yet, and refuses nothing either.
//!
//! It must not authorize anything. Before a Lead may pass small edits because of what this says,
//! it needs a review of its own.

use std::collections::{BTreeMap, BTreeSet};

/// A heading that contains one of these is protected, with everything below it. Every design needs
/// the first three.
pub const PROTECTED: [&str; 7] = [
    "Outcome",
    "Acceptance",
    "Scope",
    "Money",
    "Permissions",
    "Personal data",
    "Release",
];

/// What Markdown skips around a line. Any other kind of space is text.
const BLANK: [char; 2] = [' ', '\t'];

/// Named for text that comes before every heading. Nobody said what it is, so it is protected.
pub const BEFORE_HEADINGS: &str = "Before the first heading";

/// Headings of the sections that changed or moved, in the order of the document.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Edit {
    pub protected: Vec<String>,
    pub other: Vec<String>,
}

/// Compare two Markdown texts. `cited` holds the headings that recorded answers rely on.
///
/// Only the kind of line end is ignored. If the old text marks no protected section, nobody said
/// which parts matter, so every change is protected.
///
/// This reads plain headings, text and code blocks, and is not a Markdown parser. A section with
/// anything else that could move a boundary is protected, and so is everything after it.
pub fn compare(old: &str, new: &str, cited: &[String]) -> Edit {
    let (before, after) = (sections(old), sections(new));
    let cited: BTreeSet<String> = cited.iter().map(|heading| plain(heading)).collect();
    let none = BTreeSet::new();
    let marked = before.iter().any(|s| guard(&s.path, &none).is_some());
    let (had, has) = (by_path(&before), by_path(&after));
    let hidden = before.iter().chain(&after).any(|section| section.unclear);
    let moved = moved(&before, &after, &had, &has);
    let mut named = BTreeSet::new();
    let mut edit = Edit::default();
    for section in after.iter().chain(&before) {
        let path = &section.path;
        let versions = [had.get(path), has.get(path)];
        if versions[0] == versions[1] && !moved.contains(path) {
            continue;
        }
        let own = path.last().map_or(BEFORE_HEADINGS, String::as_str);
        // The other text can have it too, in a place where it could not be found.
        let unclear = versions.into_iter().any(|version| match version {
            Some(sections) => sections.iter().any(|section| section.unclear),
            None => hidden,
        });
        let (protected, name) = match guard(path, &cited) {
            Some(heading) => (true, heading),
            None => (!marked || unclear || path.is_empty(), own),
        };
        // Another section of the same name can belong in the other list.
        if named.insert((protected, name)) {
            let list = match protected {
                true => &mut edit.protected,
                false => &mut edit.other,
            };
            list.push(name.into());
        }
    }
    edit
}

#[derive(Debug)]
struct Section {
    /// Its heading and the ones above it. Empty before the first heading.
    path: Vec<String>,
    body: Vec<String>,
    /// Something in it or before it could mean that a reader sees other sections than these.
    unclear: bool,
}

/// Two sections say the same if their text is the same. Their headings are in the path.
impl PartialEq for Section {
    fn eq(&self, other: &Self) -> bool {
        self.body == other.body
    }
}

type Found<'a> = BTreeMap<&'a Vec<String>, Vec<&'a Section>>;

/// Sections with the same path stay apart, in order, so none can hide behind another.
fn by_path(sections: &[Section]) -> Found<'_> {
    let mut found = Found::new();
    for section in sections {
        found.entry(&section.path).or_default().push(section);
    }
    found
}

/// Sections that are in both texts, but not in the same order.
fn moved<'a>(
    before: &'a [Section],
    after: &'a [Section],
    had: &Found<'_>,
    has: &Found<'_>,
) -> BTreeSet<&'a Vec<String>> {
    let paths = |sections: &'a [Section]| {
        let paths = sections.iter().map(|section| &section.path);
        paths.filter(|path| had.get(path).map(Vec::len) == has.get(path).map(Vec::len))
    };
    let places = paths(before).zip(paths(after));
    let differ = places.filter(|(old, new)| old != new);
    differ.flat_map(|(old, new)| [old, new]).collect()
}

/// The outermost heading that protects this section.
fn guard<'a>(path: &'a [String], cited: &BTreeSet<String>) -> Option<&'a str> {
    let protects = |heading: &&String| {
        let words = plain(heading);
        cited.contains(&words)
            || PROTECTED
                .iter()
                .any(|name| format!(" {words} ").contains(&format!(" {} ", plain(name))))
    };
    path.iter().find(protects).map(String::as_str)
}

/// A short plan needs the four answers, once each. The owner judges what the answers say.
pub fn missing_plan_parts(template: &str, text: &str) -> Vec<&'static str> {
    let hints = sections(template);
    let written = sections(text);
    let answer = |part: &Section| {
        words(part)
            .iter()
            .flat_map(|line| line.split_whitespace())
            .collect::<Vec<_>>()
            .join(" ")
    };
    let missing = |name: &&str| {
        let named = |part: &&Section| {
            part.path
                .last()
                .is_some_and(|h| h.trim().eq_ignore_ascii_case(name))
        };
        let mut found = written.iter().filter(named);
        let Some(part) = found.next() else {
            return true;
        };
        let body = answer(part);
        let plain = body.trim_matches(|c: char| !c.is_alphanumeric());
        found.next().is_some()
            || plain.is_empty()
            || ["todo", "tbd", "unknown"]
                .iter()
                .any(|word| plain.eq_ignore_ascii_case(word))
            || hints.iter().filter(named).any(|hint| answer(hint) == body)
    };
    ["Outcome", "Approach", "Scope", "Acceptance"]
        .into_iter()
        .filter(missing)
        .collect()
}

/// What still says exactly what the template says.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Untouched {
    /// The headings, in the order of the text.
    pub sections: Vec<String>,
    /// That is all there is: every section of the template that says something, and nothing else.
    pub all: bool,
}

/// Which sections of a design still have the words of the template that it began with. `None` without
/// any.
///
/// Empty lines around a section do not count. A section that was changed at all is not named, also if
/// one of its old lines is left, and neither is one whose borders nobody can tell for certain. A
/// remark that is missing does no harm, but nobody believes a wrong one twice.
#[must_use]
pub fn untouched(template: &str, text: &str) -> Option<Untouched> {
    let (hints, written) = (sections(template), sections(text));
    let says = |one: &&Section| !words(one).is_empty();
    let same = |one: &Section, other: &Section| {
        // The headings above it can differ, because a title belongs to one task only.
        !(one.unclear || other.unclear)
            && one.path.last() == other.path.last()
            && words(one) == words(other)
    };
    let is_hint = |one: &Section| hints.iter().any(|hint| same(hint, one));
    let is_new = |heading: Option<&String>| !hints.iter().any(|hint| hint.path.last() == heading);
    // Somebody wrote below its heading, in a part of its own or in another one of the same name.
    let goes_on = |one: &Section| {
        let mut below = written
            .iter()
            .filter(says)
            .filter(|other| other.path.starts_with(&one.path) && !is_hint(other));
        below.any(|other| other.path == one.path || is_new(other.path.last()))
    };
    let mut names: Vec<String> = Vec::new();
    for one in written.iter().filter(says) {
        let Some(name) = one.path.last() else {
            continue;
        };
        if is_hint(one) && !goes_on(one) && !names.contains(name) {
            names.push(name.clone());
        }
    }
    let all = written.iter().filter(says).all(is_hint)
        && (hints.iter().filter(says)).all(|hint| written.iter().any(|one| same(hint, one)));
    (!names.is_empty()).then_some(Untouched {
        sections: names,
        all,
    })
}

/// What a section says, without the empty lines around it.
fn words(section: &Section) -> &[String] {
    let says = |line: &String| !line.trim_matches(BLANK).is_empty();
    let first = section.body.iter().position(says).unwrap_or_default();
    let end = section
        .body
        .iter()
        .rposition(says)
        .map_or(0, |last| last + 1);
    &section.body[first.min(end)..end]
}

/// What only the owner decides about. The last of [`PROTECTED`].
pub const OWNERS: [&str; 4] = ["Money", "Permissions", "Personal data", "Release"];

/// What a text says about the [`OWNERS`].
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Mentions {
    /// Something stands under these headings.
    pub under: Vec<&'static str>,
    /// These words stand somewhere, in a text whose headings nobody can tell for certain.
    pub somewhere: Vec<&'static str>,
    /// Nobody can tell its headings for certain, so one can say something that is in neither list.
    pub unclear: bool,
    /// A heading itself could read as another one. Unlike `unclear`, nothing in the text below the
    /// headings can be the reason.
    pub odd_heading: bool,
}

impl Mentions {
    pub fn of(text: &str) -> Self {
        let sections = sections(text);
        let has = |words: &str, name: &str| {
            format!(" {} ", plain(words)).contains(&format!(" {} ", plain(name)))
        };
        let unclear = sections.iter().any(|section| section.unclear);
        let says = |name: &&str| {
            let mut under = sections.iter().filter(|section| {
                !section.unclear && section.path.iter().any(|heading| has(heading, name))
            });
            under.any(|section| !says_nothing(&section.body))
        };
        let (under, others): (Vec<_>, Vec<_>) = OWNERS.into_iter().partition(says);
        let others = others.into_iter();
        let somewhere = others.filter(|name| unclear && has(text, name));
        Self {
            under,
            somewhere: somewhere.collect(),
            unclear,
            odd_heading: has_odd_heading(text),
        }
    }
}

/// Empty, or only a word that says so.
fn says_nothing(body: &[String]) -> bool {
    let body = body.join("\n");
    let body = body.trim_matches(|c| c == '\n' || BLANK.contains(&c));
    let word = body.strip_suffix('.').unwrap_or(body).to_lowercase();
    ["", "none", "nothing", "no"].contains(&&*word)
}

/// The protected name a reader sees in this heading, if it says nothing else.
#[must_use]
pub fn protected_name(heading: &str) -> Option<&'static str> {
    let words = plain(heading);
    PROTECTED.into_iter().find(|name| plain(name) == words)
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
    let mut current = Section {
        path: Vec::new(),
        body: Vec::new(),
        unclear: false,
    };
    let mut found = Vec::new();
    let mut above: Vec<(usize, String)> = Vec::new();
    let mut fence: Option<&str> = None;
    let mut after_text = false;
    // A carriage return alone also ends a line in Markdown.
    let text = text.replace("\r\n", "\n").replace('\r', "\n");
    for line in text.lines() {
        if let Some(open) = fence {
            let end = line.trim();
            if end.starts_with(open) && end.chars().all(|c| open.starts_with(c)) {
                fence = None;
                // One that is indented or beside another kind of space may or may not close it.
                current.unclear |= line.trim_end_matches(BLANK) != end;
            }
        } else if let Some((level, heading)) = heading(line) {
            above.retain(|(outer, _)| *outer < level);
            above.push((level, heading.into()));
            let next = Section {
                path: above.iter().map(|(_, heading)| heading.clone()).collect(),
                body: Vec::new(),
                unclear: current.unclear || !is_usual(heading),
            };
            found.push(std::mem::replace(&mut current, next));
            after_text = false;
            continue;
        } else if let Some(open) = code(line) {
            fence = Some(open);
        } else {
            current.unclear |= is_unusual(line, after_text);
        }
        after_text = fence.is_none() && !line.trim_matches(BLANK).is_empty();
        current.body.push(line.into());
    }
    current.unclear |= fence.is_some();
    found.push(current);
    let empty = |s: &Section| {
        s.path.is_empty()
            && s.body
                .iter()
                .all(|line| line.trim_matches(BLANK).is_empty())
    };
    found.retain(|section| !empty(section));
    found
}

/// The level and text of a heading in its plainest form, `## Like this`.
fn heading(line: &str) -> Option<(usize, &str)> {
    let rest = line.trim_start_matches('#');
    let level = line.len() - rest.len();
    let text = rest.strip_prefix(' ')?;
    (1..=6).contains(&level).then_some((level, text))
}

/// Whether [`is_odd`] holds for a heading, in any form in which a reader could see one. This is no
/// Markdown parser. Where one would be needed to tell what is code, everything after it counts.
fn has_odd_heading(text: &str) -> bool {
    let mut fence: Option<&str> = None;
    let mut knows_code = true;
    // The lines right above. An underline makes one heading of all of them.
    let mut above = String::new();
    // What stands after a heading tag, until its end.
    let mut tagged: Option<String> = None;
    let text = text.replace("\r\n", "\n").replace('\r', "\n");
    for line in text.lines() {
        if let Some(open) = fence {
            let end = line.trim();
            if end.starts_with(open) && end.chars().all(|c| open.starts_with(c)) {
                fence = None;
                knows_code = line.trim_end_matches(BLANK) == end;
            }
            continue;
        }
        let opens = last_heading_tag(line);
        if tagged.is_some() || opens.is_some() {
            knows_code = false;
            let heading = tagged.get_or_insert_default();
            *heading += line;
            heading.push('\n');
            if opens != Some(false) {
                continue;
            }
            if tagged.take().is_some_and(|heading| is_odd(&heading)) {
                return true;
            }
        }
        if knows_code {
            fence = code(line);
            if fence.is_some() {
                above.clear();
                continue;
            }
        }
        let inner = line.trim_start_matches(is_before_text);
        // Whether a block of code or of HTML begins here depends on what is around it.
        knows_code &= !["```", "~~~", "<"]
            .iter()
            .any(|mark| inner.starts_with(mark));
        let marked = inner.trim_start_matches('#');
        if marked.len() < inner.len() && marked.starts_with(char::is_whitespace) {
            if is_odd(marked) {
                return true;
            }
            above.clear();
        } else if !above.is_empty() && is_underline(line) {
            if is_odd(&above) {
                return true;
            }
            above.clear();
        } else if line.trim().is_empty() {
            above.clear();
        } else {
            above += line;
            above.push('\n');
        }
    }
    tagged.is_some_and(|heading| is_odd(&heading))
}

/// Whether the last heading tag in this line opens a heading. `None` without any.
fn last_heading_tag(line: &str) -> Option<bool> {
    let tags = line.split('<').skip(1).filter_map(|rest| {
        let name = rest.strip_prefix('/').unwrap_or(rest);
        let mut first = name.chars();
        let is_heading = matches!(
            (first.next(), first.next()),
            (Some('h' | 'H'), Some('1'..='6'))
        );
        is_heading.then_some(name.len() == rest.len())
    });
    tags.last()
}

/// A hidden character, an entity or a letter that is not plain, a link, a picture or a tag inside of
/// a word, or marks that hide one of the [`OWNERS`]. Other marks, such as those around `code`, are
/// no reason, because a sign that always comes is soon ignored.
fn is_odd(heading: &str) -> bool {
    // Everybody sees these, and none looks like a letter.
    const SIGNS: &str = "\t\n·•–—‘’“”«»…→←≤≥§";
    let odd = |c: char| (!c.is_ascii() || c.is_ascii_control()) && !SIGNS.contains(c);
    let is_entity = |rest: &str| {
        let name = rest
            .split(';')
            .next()
            .filter(|name| name.len() < rest.len());
        name.is_some_and(|name| {
            let name = name.strip_prefix('#').unwrap_or(name);
            !name.is_empty() && name.chars().all(|c| c.is_ascii_alphanumeric())
        })
    };
    heading.chars().any(odd)
        // Orchard writes a hidden character like this in the draft of a connected tool.
        || heading.contains("\\u{")
        || heading.contains("<!--")
        || heading.split('&').skip(1).any(is_entity)
        || is_cut(heading)
        || is_disguised(heading)
}

/// What a reader does not see as a sign, where it makes a style, a picture or an escape.
fn is_mark(c: char) -> bool {
    "*_~`\\!".contains(c)
}

/// Whether a link, a picture or a tag touches a letter inside of a word, so that a reader sees
/// another word than the one that stands here. A tag has to touch one on both sides, because of
/// `Vec<T>`.
fn is_cut(heading: &str) -> bool {
    // Between two single marks in a line everything is code, if nothing before could take one.
    let in_text: String = heading.split('`').step_by(2).collect();
    let is_paired = heading.matches('`').count().is_multiple_of(2) && !heading.contains("``");
    if is_paired && !heading.trim_end().contains('\n') && !in_text.contains(['<', '[', '\\']) {
        return false;
    }
    let after = |at: usize| heading[at + 1..].chars().find(|c| !is_mark(*c));
    let before = |at: usize| heading[..at].chars().rfind(|c| !is_mark(*c));
    let is_letter = |c: Option<char>| c.is_some_and(char::is_alphanumeric);
    let (mut in_link, mut in_tag) = (false, false);
    for (at, c) in heading.char_indices() {
        let is_inside = match c {
            '[' => {
                in_link = true;
                is_letter(before(at))
            }
            ']' | ')' => in_link && is_letter(after(at)),
            '<' => {
                let ends_link = in_link && matches!(before(at), Some(']' | ')'));
                in_tag |= ends_link || is_letter(before(at));
                false
            }
            '>' => in_tag && is_letter(after(at)),
            _ => false,
        };
        if is_inside {
            return true;
        }
    }
    false
}

/// Whether one of the [`OWNERS`] stands here for a reader, and not in plain letters at that place.
/// Another place where it does is no excuse.
fn is_disguised(heading: &str) -> bool {
    let words = words_without_marks(heading);
    let is_plain = |from: usize, to: usize, name: &str| plain(&heading[from..to]) == name;
    OWNERS.iter().any(|name| {
        let name = plain(name);
        let Some((first, second)) = name.split_once(' ') else {
            return words
                .iter()
                .any(|(word, from, to)| *word == name && !is_plain(*from, *to, &name));
        };
        words.iter().enumerate().any(|(at, (word, from, to))| {
            let rest = &words[at + 1..];
            // A tag or the target of a link can stand between the two, and nobody sees it.
            let next = |c: &char| c.is_alphanumeric() || "<[]".contains(*c);
            let next = heading[*to..].chars().find(next);
            word == first
                && match next {
                    Some('<' | '[' | ']') => rest.iter().any(|(word, ..)| word == second),
                    _ => (rest.first()).is_some_and(|(word, _, to)| {
                        word == second && !is_plain(*from, *to, &name)
                    }),
                }
        })
    })
}

/// Each word in lowercase, with where it begins and ends. A mark inside of one does not end it.
fn words_without_marks(heading: &str) -> Vec<(String, usize, usize)> {
    let mut words: Vec<(String, usize, usize)> = Vec::new();
    let mut goes_on = false;
    for (at, c) in heading.char_indices().filter(|(_, c)| !is_mark(*c)) {
        if !c.is_alphanumeric() {
            goes_on = false;
            continue;
        }
        if !goes_on {
            words.push((String::new(), at, at));
        }
        goes_on = true;
        if let Some((word, _, end)) = words.last_mut() {
            word.extend(c.to_lowercase());
            *end = at + c.len_utf8();
        }
    }
    words
}

/// Letters that look alike, styles, links and entities can all make a heading read as another.
fn is_usual(heading: &str) -> bool {
    let usual = |c: char| c.is_ascii_alphanumeric() || " .,:;'\"()/-+!?".contains(c);
    heading.chars().all(usual)
}

/// The mark that opens a code block at the start of a line.
fn code(line: &str) -> Option<&str> {
    let mark = line.chars().next().filter(|c| ['`', '~'].contains(c))?;
    let rest = line.trim_start_matches(mark);
    let open = &line[..line.len() - rest.len()];
    (open.len() >= 3 && !rest.contains('`')).then_some(open)
}

/// A line that could start, end or hide a section for a reader: HTML, a reference, an underlined
/// heading, or a heading or code block that is indented or in a list or quote.
fn is_unusual(line: &str, after_text: bool) -> bool {
    let inner = line.trim_start_matches(is_before_text);
    line.contains('<')
        || line.contains("]:")
        || ["#", "```", "~~~"]
            .iter()
            .any(|mark| inner.starts_with(mark))
        || (after_text && is_underline(line))
}

/// The marks of a list or a quote, and any space.
fn is_before_text(c: char) -> bool {
    c.is_whitespace() || c.is_ascii_digit() || ">-*+.)".contains(c)
}

/// It makes a heading of the text right above.
fn is_underline(line: &str) -> bool {
    let rule = line.trim_matches(|c: char| c.is_whitespace() || c == '>');
    let only = |mark: char| !rule.is_empty() && rule.chars().all(|c| c == mark);
    only('=') || only('-')
}

#[cfg(test)]
mod tests {
    use super::*;

    const DESIGN: &str = "# Quiet hours\n\nWhy.\n\n## Scope\n\nInbox only.\n\n## Approach\n\nA timer.\n\n\
        ## Acceptance\n\n- Snoozed stays snoozed.\n\n### Later\n\nNothing.\n";

    #[test]
    fn a_short_plan_needs_four_answers() {
        let template =
            "## Outcome\nWhat?\n## Approach\nHow?\n## Scope\nWhere?\n## Acceptance\n- Check?";
        let plan = "## Outcome\nQuiet nights.\n## Approach\nCheck the clock.\n## Scope\nBells.\n## Acceptance\n- No ring at midnight.";
        let missing = |text: &str| missing_plan_parts(template, text);
        assert!(missing(plan).is_empty());
        for (answer, hint, name) in [
            ("Quiet nights.", "What?", "Outcome"),
            ("Check the clock.", "How?", "Approach"),
            ("Bells.", "Where?", "Scope"),
            ("- No ring at midnight.", "- Check?", "Acceptance"),
        ] {
            for empty in ["", "  -  ", "TBD", hint] {
                assert_eq!(missing(&plan.replace(answer, empty)), [name]);
            }
            assert_eq!(missing(&plan.replace(name, "Other")), [name]);
            assert_eq!(missing(&format!("{plan}\n## {name}\nOther.")), [name]);
        }
        assert_eq!(missing(&format!("~~~\n{plan}\n~~~")).len(), 4);
    }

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
    fn an_empty_heading_says_nothing_and_a_hidden_one_counts() {
        assert_eq!(PROTECTED[3..], OWNERS);
        for (text, expected) in [
            (DESIGN, &[][..]),
            ("# A\n\n## Money\n\n \n## Release\n", &[]),
            ("# A\n\n## Money\n\nNone.\n\n## Release\n\nno\n", &[]),
            ("# A\n\n## Money\n\nNothing\n", &[]),
            ("# A\n\n## Release\n\nNothing changes.\n", &["Release"]),
            ("# A\n\n## Money\n\nNo\n\nlimit.\n", &["Money"]),
            ("# A\n\n## Money\n\n???\n", &["Money"]),
            ("# A\n\nThis costs no money.\n", &[]),
            ("# A\n\n## Money\n\nA new plan.\n", &["Money"]),
            ("# A\n\n## Release\n\n### When\n\nMonday.\n", &["Release"]),
            ("## What permissions it needs\n\nOne.\n", &["Permissions"]),
        ] {
            let mentions = Mentions::of(text);
            assert_eq!(mentions.under, expected, "{text}");
            assert!(mentions.somewhere.is_empty(), "{text}");
            assert!(!mentions.unclear, "{text}");
        }
        // A reader sees a heading here that the lines alone do not show, or none at all.
        for (text, expected) in [
            ("# A\n\nPersonal data\n---\n\nNames.\n", "Personal data"),
            ("# A\n\nUnder <5 ms. No release needed.\n", "Release"),
            ("# A\n\nUnder <5 ms.\n\n## Release\n\nMonday.\n", "Release"),
        ] {
            let mentions = Mentions::of(text);
            assert_eq!(
                (mentions.under, mentions.somewhere, mentions.unclear),
                (vec![], vec![expected], true)
            );
        }
        // No word of it can be found, so it must not look as if there were nothing.
        for heading in [
            "Mon\u{200d}ey",
            "Mon\\u{200d}ey",
            "M\u{43e}ney",
            "Mon&#101;y",
        ] {
            let mentions = Mentions::of(&format!("# A\n\n## {heading}\n\nA new plan.\n"));
            let expected = Mentions {
                unclear: true,
                odd_heading: true,
                ..Mentions::default()
            };
            assert_eq!(mentions, expected, "{heading}");
        }
    }

    #[test]
    fn only_a_heading_itself_can_be_odd() {
        for odd in [
            "## Mon\u{200d}ey",
            "## Mon\\u{200d}ey",
            "## M\u{43e}ney",
            "## Mon&#101;y",
            "## Mon&#x65;y",
            "## Mon&shy;ey",
            "## Größe",
            "## Mon**e**y",
            "## Mon<b></b>ey",
            "## Mon<!-- a > b -->ey",
            "## Mon[e](https://example.com)y",
            "## `Mon`ey",
            "## Personal\u{a0}data",
            "##\tM\u{43e}ney",
            "  ## M\u{43e}ney",
            "> ## M\u{43e}ney",
            "- # M\u{43e}ney",
            "M\u{43e}ney\n---",
            "M\u{43e}ney\nand more\n===",
            "Mon**e**y\n---",
            "<h2>M\u{43e}ney</h2>",
            "<h2>\nM\u{43e}ney\n</h2>",
            "<h2>\n\nMon**e**y\n\n</H2>",
            "<h2>\nM\u{43e}ney",
            "<h1>A</h1><h2\nid=\"a\">M\u{43e}ney</h2>",
            "```\ncode\n    ```\n```\n\n## M\u{43e}ney",
            "```\ncode\n```\u{a0}\n```\n\n## M\u{43e}ney",
            " ```\ncode\n```\n\n## M\u{43e}ney",
            "- ```\n  code\n  ```\n\n```\ncode\n```\n\n## M\u{43e}ney",
            "~~~ a`\ncode\n~~~\n\n## M\u{43e}ney",
            "<div>\n```\n</div>\n\n## M\u{43e}ney",
            "## Mon[e][x]y\n\n[x]: https://example.com",
            "## Mon[e]y\n\n[e]: https://example.com",
            "## [Mon](https://example.com)ey",
            "## [Mon][x]ey\n\n[x]: https://example.com",
            "## Mon![](x.png)ey",
            "## Mon**![](x.png)**ey",
            "## Mon<wbr>ey",
            "## [Mon](https://example.com)<b></b>ey",
            "## a <b Mon**e**y > c",
            "## Pers**on**al data",
            "## Personal **![](x.png)** data",
            "<h2>x\n\nMoney is fine.\n\n## Mon**e**y",
            "Money is fine,\nand Mon**e**y\nis too\n---",
            "## <b>Mon</b>ey",
            "## Personal<br>data",
            "## Personal <b title=\">x<\"></b>data",
            "## [Personal][x] data\n\n[x]: https://example.com",
            "Mon<b\ntitle=\"\"></b>ey\n---",
            "x `\n`Mon[e](x)y`\n` y\n---",
            "## \\`Mon[e](x)y\\`",
            "## ``` `` Mon[e](x)y `",
            // What begins here never ends, so a reader sees what follows.
            "## Under <5 Mon**e**y",
            "## a](b Mon**e**y",
            "## a][b Mon**e**y",
            "## a <b title=\"x> Mon**e**y",
            "## a <b title='x> Mon**e**y",
            "## a <!-- Mon**e**y",
            "## Under <5, a](b Mon**e**y",
            "## a <b title=\"x](y Mon**e**y",
            "## Under <5 Personal da**t**a",
        ] {
            let text = format!("# A\n\nText.\n\n{odd}\n\nA new plan.\n");
            assert!(Mentions::of(&text).odd_heading, "{odd}");
            assert!(Mentions::of(&text.replace('\n', "\r")).odd_heading, "{odd}");
            // The same word in plain letters beside it is no excuse.
            let usual = "Money, personal data and permissions";
            let mut beside = vec![
                format!("<h2>{usual}\n\n{odd}\n\n{usual}\n</h2>\n"),
                format!("<h2>\n{usual}, a `b` and `\n\n{odd}\n\n`"),
                format!("## {usual}\n\n{odd}\n\n## {usual}\n"),
            ];
            if let Some(words) = odd.strip_prefix("## ") {
                let (words, rest) = words.split_once('\n').unwrap_or((words, ""));
                beside.extend([
                    format!("## {usual} {words} {usual}\n{rest}"),
                    format!("## a < b, {usual} {words}\n{rest}"),
                    format!("## [{usual}](money) {words}\n{rest}"),
                    format!("{usual}\n{words}\n{usual}\n---\n{rest}"),
                    format!("{usual} `\n{words} ` {usual}\n---\n{rest}"),
                ]);
            }
            for text in beside {
                assert!(Mentions::of(&text).odd_heading, "{text}");
            }
        }
        for usual in [
            DESIGN,
            "## What `Vec<T>` holds",
            "## Vec<T>",
            "## **Approach** & more",
            "## The `draft_task` tool",
            "## [Link](https://example.com)",
            "# 017 · What’s left – a “plan”…",
            "## **Money**",
            "## Money, _Personal_ **data** and `Release`",
            "Personal\ndata, money\n---",
            "> Personal\n> data\n> ---",
            "<h2>Money</h2>\n\n<h2>Personal data\n</h2>",
            "## Q&A, and more; notes",
            "A `Vec<T>` under <5 ms, for Größe &amp; M\u{43e}ney.",
            "<b>Größe</b>\n\n---",
            "| Größe |\n|---|\n| 5 |",
            "```sh\n# Größe\n```",
            "#Größe",
            "## [Link][x] and [another](https://example.com), more",
            "## What `a[0]`, `f(x)y` and `Vec<T>s` hold",
            "## ![](x.png) Picture",
            "## <b>Bold</b> words",
            "<h2>\nMoney\n</h2>\n\nGröße and M\u{43e}ney.",
            "```\ncode\n```\n\n~~~\n# Größe\n~~~",
            "```\n# Größe\n\n## M\u{43e}ney",
        ] {
            let text = format!("# A\n\n{usual}\n\nA new plan.\n");
            assert!(!Mentions::of(&text).odd_heading, "{usual}");
        }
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
    fn only_the_kind_of_line_end_is_ignored() {
        for same in [
            DESIGN.replace('\n', "\r\n"),
            DESIGN.replace('\n', "\r"),
            format!("\n{DESIGN}"),
        ] {
            assert_eq!(edit(DESIGN, &same), (vec![], vec![]), "{same:?}");
        }
        for (from, to) in [
            ("only.", "only.  "),
            ("only.", "only.\n"),
            ("Inbox only.", "    Inbox only."),
            ("## Scope", "## SCOPE"),
        ] {
            assert_eq!(change(from, to).1, names(&[]), "{to:?}");
            assert!(!change(from, to).0.is_empty(), "{to:?}");
        }
    }

    const TEMPLATE: &str = "# Build a change\n\n## Outcome\n\nWho can do what.\n\n## Acceptance\n\n\
        - Each case.\n- One that goes wrong.\n\n## Scope\n\nWhat may change.\n\n## Approach\n\n\
        How it should work.\n";

    /// The sections that are named, and whether that is all.
    fn left(text: &str) -> (Vec<String>, bool) {
        let left = untouched(TEMPLATE, text);
        left.map_or_else(Default::default, |left| (left.sections, left.all))
    }

    #[test]
    fn a_section_with_the_words_of_the_template_is_named_until_somebody_writes_it() {
        let every = names(&["Outcome", "Acceptance", "Scope", "Approach"]);
        assert_eq!(left(TEMPLATE), (every.clone(), true));
        for same in [
            TEMPLATE.replace('\n', "\r\n"),
            TEMPLATE.replace("\n\n", "\n"),
            TEMPLATE.trim_end().into(),
            TEMPLATE.replace("# Build a change\n", ""),
            TEMPLATE.replace("# Build a change", "# Ring at noon"),
        ] {
            assert_eq!(left(&same), (every.clone(), true), "{same:?}");
        }
        let begun = TEMPLATE.replace("Who can do what.", "The bell rings at noon.");
        assert_eq!(
            left(&begun),
            (names(&["Acceptance", "Scope", "Approach"]), false)
        );
        let cases = "- It rings at noon.\n- It rings once after a restart.";
        let cases = begun.replace("- Each case.\n- One that goes wrong.", cases);
        assert_eq!(left(&cases), (names(&["Scope", "Approach"]), false));
        let rest = cases.replace("What may change.", "The bell only.");
        let rest = rest.replace("## Approach\n\nHow it should work.\n", "");
        assert_eq!(left(&rest), (vec![], false));
        assert_eq!(untouched(TEMPLATE, &rest), None);
        assert_eq!(
            untouched("## Outcome\n\n## Scope\n", "## Outcome\n\n## Scope\n"),
            None
        );
    }

    #[test]
    fn a_remark_about_the_template_is_missing_rather_than_wrong() {
        for (from, to, name) in [
            ("- Each case.", "- It rings at noon.", "Acceptance"),
            (
                "What may change.",
                "What may change. Only the bell.",
                "Scope",
            ),
            (
                "What may change.",
                "What may change.\n\n### Bells\n\nBoth.",
                "Scope",
            ),
            (
                "What may change.",
                "What may change.\n\n## Scope\n\nThe bell.",
                "Scope",
            ),
            (
                "What may change.",
                "What may change.\n<!-- the bell -->",
                "Scope",
            ),
            ("How it should work.", "", "Approach"),
            ("## Approach", "## How", "How"),
        ] {
            let (named, all) = left(&TEMPLATE.replace(from, to));
            assert!(!named.contains(&name.to_owned()), "{to:?}: {named:?}");
            assert!(named.contains(&"Outcome".to_owned()), "{to:?}: {named:?}");
            assert!(!all, "{to:?}");
        }
        for more in ["\n## Notes\n\nThe bell is old.\n", "\n# Bells\n\nTwo.\n"] {
            let (named, all) = left(&format!("{TEMPLATE}{more}"));
            assert!(named.len() == 4 && !all, "{more:?}: {named:?}");
        }
        assert!(!left(&format!("The bell is old.\n\n{TEMPLATE}")).1);
    }

    #[test]
    fn a_section_that_moved_is_named() {
        let (scope, release) = ("# Scope\nA\n", "# Release\nB\n");
        let (one, two) = (
            format!("{scope}{release}# Notes\nC\n"),
            format!("{release}{scope}# Notes\nC\n"),
        );
        assert_eq!(edit(&one, &two), (names(&["Release", "Scope"]), names(&[])));
        let twice = format!("{scope}# One\nA\n# Two\nB\n");
        let turned = format!("{scope}# Two\nB\n# One\nA\n");
        assert_eq!(edit(&twice, &turned), (names(&[]), names(&["Two", "One"])));
        let added = format!("# New\nN\n{twice}");
        assert_eq!(edit(&twice, &added), (names(&[]), names(&["New"])));
        let again = format!("# One\nA\n{twice}");
        assert_eq!(edit(&twice, &again), (names(&[]), names(&["One"])));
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
            ("## Approach", "## Outcome", "Outcome"),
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
    fn a_changed_outcome_is_protected() {
        let design = format!("{DESIGN}## Outcome\n\nNobody is woken.\n");
        let changed = design.replace("Nobody is", "Few are");
        assert_eq!(edit(&design, &changed), (names(&["Outcome"]), names(&[])));
    }

    #[test]
    fn a_second_section_of_the_same_name_cannot_hide_a_change() {
        let twice = format!("{DESIGN}## Scope\n\nEverything.\n");
        assert_eq!(edit(DESIGN, &twice), (names(&["Scope"]), names(&[])));
        let changed = twice.replace("Everything.", "Everything and more.");
        assert_eq!(edit(&twice, &changed), (names(&["Scope"]), names(&[])));
    }

    #[test]
    fn a_heading_inside_code_is_not_one() {
        for (open, close) in [("```", "```"), ("~~~~ text", "~~~~~")] {
            let code = format!("{open}\n## Approach\n~~~\n{close}\n\nInbox only.");
            let fenced = DESIGN.replace("Inbox only.", &code);
            let changed = fenced.replace("Inbox only.", "All.");
            assert_eq!(edit(&fenced, &changed), (names(&["Scope"]), names(&[])));
            let changed = fenced.replace("A timer.", "A job.");
            assert_eq!(edit(&fenced, &changed), (names(&[]), names(&["Approach"])));
        }
        let ruled = DESIGN.replace("Inbox only.", "Inbox only.\n\n---\n\n- One\n- Two");
        let changed = ruled.replace("A timer.", "A job.");
        assert_eq!(edit(&ruled, &changed), (names(&[]), names(&["Approach"])));
    }

    #[test]
    fn everything_after_what_it_cannot_read_is_protected() {
        for strange in [
            "Text <!-- hidden",
            "<details>",
            "[link]: https://example.com",
            "- item\n  # Heading",
            "> # Heading",
            "1. # Heading",
            " # Heading",
            "    # Heading",
            "#Heading",
            "####### Heading",
            "Heading\n---",
            "Heading\n===",
            "> Heading\n> ---",
            "> Heading\n> ===",
            "- > Heading\n  > ---",
            "\u{a0}\n---",
            "- ```\n  ```",
            "```\n```\u{a0}\n```\n```",
            "```\n\u{a0}```\n```\n```",
            "```",
            "```\n  ```",
            "``` a ` b",
            "``` a ` b\n```",
            "## S\u{200b}cope",
            "## S\u{441}ope",
            "## Acc**ept**ance",
            "## Scop&#101;",
            "## Notes ##",
            "##\tNotes",
        ] {
            let old = format!("# Scope\nOK\n# One\nA\n# Two\n{strange}\n# Three\nB\n");
            let (before, after) = (old.replace("\nA", "\nC"), old.replace("\nB", "\nC"));
            assert_eq!(edit(&old, &before), (names(&[]), names(&["One"])));
            assert_eq!(edit(&old, &after).1, names(&[]), "{strange:?}");
            assert_eq!(edit(&old, &after).0.len(), 1, "{strange:?}");
            let without = old.replace(strange, "Plain");
            for (one, other) in [(&old, &without), (&without, &old)] {
                // Without a heading its place is known: the text goes to the readable part above it.
                let known: &[&str] = match strange.starts_with("## ") {
                    true => &["Two"],
                    false => &[],
                };
                let (protected, others) = edit(one, other);
                assert!(!protected.is_empty(), "{strange:?}");
                assert_eq!(others, known, "{strange:?}");
            }
        }
    }

    #[test]
    fn a_readable_section_does_not_hide_an_unreadable_one_of_the_same_name() {
        let old = "# Scope\nOK\n# One\n## Risks\nA\n# Two\n<br>\n## Risks\nB\n";
        let new = old.replace("\nA", "\nC").replace("\nB", "\nC");
        assert_eq!(edit(old, &new), (names(&["Risks"]), names(&["Risks"])));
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
