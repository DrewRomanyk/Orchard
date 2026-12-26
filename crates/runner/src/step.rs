//! What an agent's tool did, in the same few words for every tool. Each adapter turns the lines of
//! its own tool into these, and nobody after it has to know which tool it was.

use std::path::Path;

use serde::{Deserialize, Serialize};

use crate::{
    adapter::{LineKind, LogLine},
    text::plain,
};

/// The most of one text that is kept, in characters. No tool showed its agent that much at once.
const MOST_OF_ONE: usize = 1_000_000;
/// A text up to this length comes along with the list of lines. A longer one is read by itself.
const ALONG: usize = 2_000;
/// The same for all of a step together.
const ALL_ALONG: usize = 4 * ALONG;
/// So many files and lines of a plan one step keeps, and so many files come along with a list.
const MOST_FILES: usize = 1_000;
const FILES_ALONG: usize = 100;
const LONGEST_PATH: usize = 1_000;
const LONGEST_ID: usize = 200;
/// What a file or a line of a plan needs besides its text.
const ONE: usize = 50;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Does {
    Command,
    Read,
    Edit,
    Search,
    /// A tool of an MCP server, also Orchard's own.
    Call,
    Plan,
    /// Another agent that this one started.
    Helper,
    /// What it wrote down for itself.
    Thought,
    /// Nobody here knows this tool. `given` and `got` are all there is.
    #[default]
    Other,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum StepState {
    #[default]
    Running,
    Done,
    Failed,
}

/// Several lines can be about one step. The last one says how it stands, and what it leaves out
/// holds as an earlier one said it.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Step {
    /// The tool's own name for it, which counts within one run.
    pub id: String,
    pub does: Does,
    pub state: StepState,
    /// The helper that did it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub within: Option<String>,
    /// The agent goes on meanwhile.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub background: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub code: Option<i32>,
    /// All that the tool was given, as it came.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub given: Option<String>,
    /// All that came back, as it came.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub got: Option<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub edits: Vec<Edit>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub plan: Vec<Todo>,
    /// Some of it was too much to keep.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub cut: bool,
}

/// Without `was` and `now` the tool only named the file.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
pub struct Edit {
    pub path: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub was: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub now: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Todo {
    pub text: String,
    /// `None` if it has not begun.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub state: Option<StepState>,
}

impl Step {
    pub(crate) fn new(does: Does, id: impl Into<String>, state: StepState) -> Self {
        Self {
            id: id.into(),
            does,
            state,
            ..Self::default()
        }
    }

    /// `text` is what a closed line shows of it.
    pub(crate) fn line(self, text: impl Into<String>) -> LogLine {
        let kind = match self.does {
            Does::Edit => LineKind::Edited,
            _ => LineKind::Ran,
        };
        self.line_of(kind, text)
    }

    pub(crate) fn line_of(self, kind: LineKind, text: impl Into<String>) -> LogLine {
        LogLine {
            step: Some(Box::new(self)),
            ..LogLine::new(kind, text)
        }
    }

    fn texts(&mut self) -> impl Iterator<Item = &mut String> {
        let edits = (self.edits.iter_mut()).flat_map(|edit| [&mut edit.was, &mut edit.now]);
        let all = [&mut self.given, &mut self.got].into_iter().chain(edits);
        all.flatten()
            .chain(self.plan.iter_mut().map(|todo| &mut todo.text))
    }

    /// As it is kept: without signs that only a terminal understands, and with short paths.
    pub(crate) fn tidy(&mut self, short: impl Fn(&str) -> String) {
        let mut cut = false;
        for text in self.texts() {
            *text = plain(without_colors(text).as_bytes(), MOST_OF_ONE);
            cut |= text.chars().nth(MOST_OF_ONE).is_some();
        }
        cut |= self.edits.len() > MOST_FILES || self.plan.len() > MOST_FILES;
        self.cut |= cut;
        self.edits.truncate(MOST_FILES);
        self.plan.truncate(MOST_FILES);
        for edit in &mut self.edits {
            edit.path = plain(short(&edit.path).as_bytes(), LONGEST_PATH);
        }
        for id in [Some(&mut self.id), self.within.as_mut()]
            .into_iter()
            .flatten()
        {
            *id = plain(id.as_bytes(), LONGEST_ID);
        }
    }

    /// All that is kept of it.
    pub(crate) fn size(&mut self) -> usize {
        let names = self.id.len() + self.within.as_ref().map_or(0, String::len);
        let paths: usize = self.edits.iter().map(|edit| edit.path.len() + ONE).sum();
        let texts: usize = self.texts().map(|text| text.len()).sum();
        names + paths + self.plan.len() * ONE + texts
    }

    /// Only that it happened and how it went. The line still names the files.
    pub(crate) fn emptied(&mut self) {
        (self.given, self.got, self.cut) = (None, None, true);
        self.plan.clear();
        self.edits.clear();
    }

    /// Without its long texts, for a list of many. `None` if it has none.
    pub fn in_short(&self) -> Option<Self> {
        let is_long = |text: &Option<String>| {
            (text.as_ref()).is_some_and(|text| text.chars().nth(ALONG).is_some())
        };
        let mut short = self.clone();
        let edits = (short.edits.iter_mut()).flat_map(|edit| [&mut edit.was, &mut edit.now]);
        let mut left_out = false;
        for text in edits.chain([&mut short.given, &mut short.got]) {
            if is_long(text) {
                (*text, left_out) = (None, true);
            }
        }
        // Many short ones are long too.
        if short.size() > ALL_ALONG {
            (short.given, short.got, left_out) = (None, None, true);
            short.edits.truncate(FILES_ALONG);
            for edit in &mut short.edits {
                (edit.was, edit.now) = (None, None);
            }
            let plan: usize = short.plan.iter().map(|todo| todo.text.len() + ONE).sum();
            if plan > ALL_ALONG {
                short.plan.clear();
            }
        }
        left_out.then_some(short)
    }
}

/// Paths in the worker's own folder are short.
pub(crate) fn short(path: &str, folder: &Path) -> String {
    match Path::new(path).strip_prefix(folder) {
        Ok(own) if own.as_os_str().is_empty() => ".".into(),
        Ok(own) => own.to_string_lossy().into_owned(),
        Err(_) => path.to_owned(),
    }
}

/// A program writes `ESC [ 31 m` for red. Without its first character the rest would be left.
fn without_colors(text: &str) -> String {
    let mut parts = text.split('\u{1b}');
    let mut kept = parts.next().unwrap_or("").to_owned();
    for part in parts {
        let rest = if let Some(code) = part.strip_prefix('[') {
            let end = code.find(|c: char| ('@'..='~').contains(&c));
            end.map_or("", |end| &code[end + 1..])
        } else if let Some(title) = part.strip_prefix(']') {
            // It ends with a bell, or with the next escape and a backslash.
            title.split_once('\u{7}').map_or("", |(_, rest)| rest)
        } else {
            let mut rest = part.chars();
            rest.next();
            rest.as_str()
        };
        kept.push_str(rest);
    }
    kept
}

/// The agent's words while it still writes them. They become lines at the end of a paragraph or of a
/// word, so that the owner reads along and the log does not get a line for each syllable.
#[derive(Default)]
pub(crate) struct Words {
    told: String,
    waits: String,
}

/// So much has to wait before a piece goes out, at the end of a line or else of a word.
const PIECE: usize = 120;

impl Words {
    pub fn add(&mut self, text: &str) -> Vec<LogLine> {
        self.waits.push_str(text);
        // What stands between two pieces begins the second one, because a line loses the blanks at its end.
        let last = |blank| {
            let end = self.waits[..self.waits.rfind(blank)?].trim_end().len();
            (end > 0).then_some(end)
        };
        let end = match self.waits.len() {
            ..PIECE => None,
            PIECE.. => last('\n').or_else(|| {
                let is_long = self.waits.len() >= 2 * PIECE;
                is_long.then(|| last(' ')).flatten()
            }),
        };
        match end {
            Some(end) => {
                let rest = self.waits.split_off(end);
                let piece = std::mem::replace(&mut self.waits, rest);
                self.give(piece)
            }
            None => vec![],
        }
    }

    /// The tool says that this is all.
    pub fn end(&mut self) -> Vec<LogLine> {
        let rest = std::mem::take(&mut self.waits);
        let last = self.give(rest);
        self.told.clear();
        last
    }

    /// The tool repeats the whole text at its end. That one counts.
    pub fn whole(&mut self, text: &str) -> Vec<LogLine> {
        match text.strip_prefix(&*self.told) {
            Some(rest) => self.waits = rest.into(),
            None => {
                *self = Self {
                    told: String::new(),
                    waits: text.into(),
                }
            }
        }
        self.end()
    }

    fn give(&mut self, piece: String) -> Vec<LogLine> {
        let goes_on = !self.told.is_empty();
        if piece.is_empty() || !goes_on && piece.trim().is_empty() {
            return vec![];
        }
        self.told.push_str(&piece);
        vec![LogLine {
            goes_on,
            ..LogLine::new(LineKind::Said, piece)
        }]
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn colors_go_and_the_text_stays() {
        let red = "\u{1b}[1;31merror\u{1b}[0m: \u{1b}]0;title\u{7}no \u{1b}(Bsuch file";
        assert_eq!(without_colors(red), "error: no Bsuch file");
        assert_eq!(without_colors("a [31m b"), "a [31m b");
    }

    #[test]
    fn words_come_in_pieces_that_make_the_whole_again() {
        let text = format!("# One\n\n{}\n\n{}", "word ".repeat(80), "x".repeat(300));
        let mut words = Words::default();
        let mut lines = Vec::new();
        for part in text.as_bytes().chunks(7) {
            lines.extend(words.add(std::str::from_utf8(part).unwrap()));
        }
        assert!(lines.len() > 2, "It has to come while it writes");
        lines.extend(words.whole(&text));
        assert_eq!(lines.iter().map(|l| &*l.text).collect::<String>(), text);
        assert!(lines.iter().all(|line| line.text.trim_end() == line.text));
        let goes_on: Vec<_> = lines.iter().map(|line| line.goes_on).collect();
        assert!(!goes_on[0] && goes_on[1..].iter().all(|goes_on| *goes_on));
        // The next ones stand for themselves, also if the tool then says something else.
        words.add(&"a ".repeat(200));
        let other = words.whole("Other words");
        assert_eq!((other.len(), other[0].goes_on), (1, false));
        assert_eq!(words.whole("Done.")[0].text, "Done.");
    }

    #[test]
    fn a_list_gets_no_long_text_and_says_so() {
        let mut step = Step::new(Does::Command, "a", StepState::Done);
        step.got = Some("short".into());
        assert_eq!(step.in_short(), None);
        step.given = Some("x".repeat(ALONG + 1));
        let short = step.in_short().unwrap();
        assert_eq!((short.given, short.got.as_deref()), (None, Some("short")));
        let edit = |n: usize| Edit {
            path: n.to_string(),
            now: Some("y".repeat(ALONG)),
            was: None,
        };
        let step = Step {
            edits: (0..5).map(edit).collect(),
            ..Step::default()
        };
        let short = step.in_short().unwrap();
        assert_eq!(short.edits.len(), 5, "The files are still named");
        assert!(short.edits.iter().all(|edit| edit.now.is_none()) && !short.cut);
        let todo = Todo {
            text: "z".repeat(ALL_ALONG),
            state: None,
        };
        let step = Step {
            plan: vec![todo],
            ..Step::default()
        };
        assert!(step.in_short().unwrap().plan.is_empty());
    }

    #[test]
    fn everything_that_a_step_keeps_has_an_end_and_counts() {
        let edit = |_| Edit {
            path: "p".repeat(5_000),
            ..Edit::default()
        };
        let todo = |_| Todo {
            text: String::new(),
            state: None,
        };
        let mut step = Step {
            id: "i".repeat(5_000),
            within: Some("w".repeat(5_000)),
            edits: (0..5_000).map(edit).collect(),
            plan: (0..5_000).map(todo).collect(),
            ..Step::default()
        };
        step.tidy(str::to_owned);
        assert!(step.cut);
        assert_eq!((step.edits.len(), step.plan.len()), (1_000, 1_000));
        let kept = serde_json::to_string(&step).unwrap().len();
        assert!(kept < 1_100_000 && step.size() >= kept, "{kept}");
        assert_eq!(step.in_short().unwrap().edits.len(), FILES_ALONG);
        step.emptied();
        let left = serde_json::to_string(&step).unwrap().len();
        assert!(left < 600, "{left} do not count any more");
    }
}
