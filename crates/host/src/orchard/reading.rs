//! How an agent reads what is too long for one answer. Agent tools cut a long one without a word to
//! Orchard, so it comes in parts that none of them cuts. A Lead's yes to a result needs every part
//! of it, and a phase ends only after every part of the brief.

use std::{collections::BTreeSet, mem::take, time::Duration};
use tokio::time::{Instant, timeout_at};

use orchard_core::{
    delivery::RESULT,
    review::Word,
    touched::{Touched, in_command, in_file},
};
use orchard_runner::{Changes, Commit, steers};
use orchard_store::{Batch, Finding, Ran, Steered, Weight, Worker, Wrote};

use super::{Orchard, Reply, SPACE, nothing_here, review_text::named_place, runner, show};
use crate::{
    desk::{About, ResultPiece, ResultToRead},
    worker::is_part,
};

/// How many bytes of what changed a Lead reads for one result. The owner has a longer one.
const PATCHES: usize = 60_000;
/// How many bytes the finished answer with one part has at most. Codex cuts one at about 10,000
/// tokens, and Claude Code moves one of more than 50,000 characters to a file.
pub const PART: usize = 20_000;
/// What the pieces of a part have of that. The rest is for what stands around them.
const ROOM: usize = PART - 1_000;
/// What stands around the text of one piece, beside its name.
const AROUND: usize = 200;
/// How many bytes the name of a file has at most in JSON. It stands in every part of that file.
const NAME: usize = 4_000;
/// With less room than this, a text starts in the next part.
const ENOUGH: usize = 1_000;

/// What one run has read of something long, by its parts. Only in memory: after a restart it reads
/// again.
pub struct Reading<P = Vec<ResultPiece>> {
    parts: Vec<P>,
    given: BTreeSet<usize>,
    /// The parts that the agent's own tool showed whole.
    arrived: BTreeSet<usize>,
}

impl Reading {
    pub fn of(pieces: Vec<ResultPiece>) -> Self {
        Self {
            parts: cut(pieces),
            given: BTreeSet::new(),
            arrived: BTreeSet::new(),
        }
    }
}

impl Reading<String> {
    /// In one part if it has at most `longest` bytes.
    pub fn of_text(text: &str, longest: usize) -> Self {
        let (mut parts, mut rest) = (vec![], text);
        while text.len() > longest && rest.len() > ROOM {
            let (here, after) = rest.split_at(fitting(rest, ROOM, char::len_utf8).0);
            parts.push(here.into());
            rest = after;
        }
        parts.push(rest.into());
        Self {
            parts,
            given: BTreeSet::new(),
            arrived: BTreeSet::new(),
        }
    }

    pub fn is_of(&self, text: &str) -> bool {
        self.whole() == text
    }

    pub fn whole(&self) -> String {
        self.parts.concat()
    }

    /// The tool showed this answer.
    pub fn arrives(&mut self, answer: &str) {
        let of = self.parts.len();
        let shows = |part: &usize| is_part(answer, &self.parts[part - 1], *part, of);
        let arrived: Vec<_> = self.given.iter().copied().filter(shows).collect();
        self.arrived.extend(arrived);
    }

    pub fn is_shortened(&mut self) {
        self.arrived.clear();
    }

    pub fn is_here(&self) -> bool {
        self.arrived.len() == self.parts.len()
    }
}

impl<P: Clone> Reading<P> {
    pub fn parts(&self) -> usize {
        self.parts.len()
    }

    /// Counted from 1. It counts as read from now on.
    pub fn give(&mut self, part: usize) -> Option<P> {
        let pieces = self.parts.get(part.checked_sub(1)?)?.clone();
        self.given.insert(part);
        Some(pieces)
    }

    pub fn missing(&self) -> Vec<usize> {
        let all = 1..=self.parts.len();
        all.filter(|part| !self.given.contains(part)).collect()
    }
}

/// How many bytes this character has at most in JSON.
fn cost(c: char) -> usize {
    match c {
        '"' | '\\' | '\n' | '\r' | '\t' => 2,
        c if c < ' ' => 6,
        c => c.len_utf8(),
    }
}

fn costs(text: &str) -> usize {
    text.chars().map(cost).sum()
}

/// How much of this text has room, with its cost. At the end of a line if one is near.
fn fitting(text: &str, room: usize, cost: impl Fn(char) -> usize) -> (usize, usize) {
    let (mut end, mut spent) = (0, 0);
    let mut line = (0, 0);
    for c in text.chars() {
        // At least one, so it always goes on.
        if spent + cost(c) > room && end > 0 {
            return if line.0 > end / 2 { line } else { (end, spent) };
        }
        (end, spent) = (end + c.len_utf8(), spent + cost(c));
        if c == '\n' {
            line = (end, spent);
        }
    }
    (end, spent)
}

fn cut(pieces: Vec<ResultPiece>) -> Vec<Vec<ResultPiece>> {
    let (mut parts, mut now, mut room) = (Vec::new(), Vec::new(), ROOM);
    for piece in pieces {
        let name = piece.name.as_deref().unwrap_or_default();
        let around = AROUND + costs(name);
        let (mut text, mut continued) = (&*piece.text, false);
        loop {
            let (end, spent) = fitting(text, room.saturating_sub(around), cost);
            let is_tight = around + spent > room || (end < text.len() && end < ENOUGH);
            if is_tight && !now.is_empty() {
                parts.push(take(&mut now));
                room = ROOM;
                continue;
            }
            let (here, rest) = text.split_at(end);
            now.push(ResultPiece {
                text: here.into(),
                continued,
                ..piece.clone()
            });
            room = room.saturating_sub(around + spent);
            if rest.is_empty() {
                break;
            }
            (text, continued) = (rest, true);
            parts.push(take(&mut now));
            room = ROOM;
        }
    }
    parts.push(now);
    parts
}

/// Each file with what changed in it, and the names of those of which a Lead cannot read all: too
/// long, also in its name, no text, or a text in which different bytes would look the same.
fn readable(changes: Changes) -> (Vec<(String, String)>, Vec<String>) {
    let mut room = PATCHES;
    let (mut files, mut unread) = (vec![], vec![]);
    for file in changes.files {
        let whole =
            |patch: &String| patch.len() <= room && !patch.contains(char::REPLACEMENT_CHARACTER);
        let patch = file.patch.filter(whole);
        match patch.filter(|_| costs(&file.path) <= NAME) {
            Some(patch) => {
                room -= patch.len();
                files.push((file.path, patch));
            }
            None => unread.push(file.path),
        }
    }
    unread.extend(changes.more.into_iter().map(|file| file.path));
    (files, unread)
}

fn piece(about: About, text: impl Into<String>) -> ResultPiece {
    ResultPiece {
        about,
        name: None,
        continued: false,
        text: text.into(),
    }
}

/// Whether somebody else wrote to the agents of a result. `products` are the names of theirs.
fn who_wrote(wrote: Wrote, products: &[String]) -> String {
    let (says, and) = match wrote {
        Wrote::Yes => ("Somebody also wrote", " and "),
        Wrote::Unknown => ("Orchard cannot tell whether somebody also wrote", " or "),
    };
    format!("{says} to this agent in {}.", products.join(and))
}

fn named(about: About, name: String, text: String) -> ResultPiece {
    ResultPiece {
        name: Some(name),
        ..piece(about, text)
    }
}

/// A clear review can still have found small things. Whoever says yes to it reads them first.
fn says_of(phase: &str, word: Word, findings: &[Finding]) -> String {
    let mut says = format!("{phase}: {}", word.name());
    for (one, number) in findings.iter().zip(1..) {
        let place = one.place.as_ref();
        let place = place.map(|(file, line)| format!(", {}", named_place(file, *line)));
        let weight = match one.weight {
            Weight::Blocks => "blocks",
            Weight::Matters => "matters",
            Weight::Small => "small",
        };
        let place = place.unwrap_or_default();
        let (text, evidence) = (one.text.trim(), one.evidence.trim());
        says += &format!("\nFinding {number}, {weight}{place}: {text}\nEvidence: {evidence}");
    }
    says
}

/// One line for each, or these words if there is none.
fn lines(all: impl Iterator<Item = String>, none: &str) -> String {
    let all: Vec<_> = all.collect();
    match all.is_empty() {
        true => none.into(),
        false => all.join("\n"),
    }
}

async fn within(
    end: Instant,
    known: Touched,
    read: impl Future<Output = Reply<Touched>>,
) -> Reply<Touched> {
    timeout_at(end, read).await.unwrap_or_else(|_| {
        Ok(Touched {
            incomplete: true,
            ..known
        })
    })
}

impl Orchard {
    /// What a result changed, as far as Orchard judges it by the names of the files. `base` is where
    /// the work began.
    pub(super) async fn touched(
        &self,
        project: &str,
        base: &str,
        commit: &str,
        checks: &[Ran],
    ) -> Reply<Touched> {
        let end = Instant::now() + super::checks_accept::LIMIT;
        let look = self.compare_files(project, base, commit, checks, end - Duration::from_secs(1));
        within(end, Touched::default(), look).await
    }

    async fn compare_files(
        &self,
        project: &str,
        base: &str,
        commit: &str,
        checks: &[Ran],
        before: Instant,
    ) -> Reply<Touched> {
        let (files, unread, links) = self.to_read(project, base, commit).await?;
        let all = files.into_iter().map(|(path, _)| path);
        let changed = all.chain(unread.iter().cloned()).map(|path| {
            let steers = steers(&path);
            (path, steers)
        });
        let changed: Vec<_> = changed.collect();
        let commands: Vec<_> = checks
            .iter()
            .map(|(check, _)| check.command.clone())
            .collect();
        let mut touched = Touched::of(&changed, &commands).with_links(&links);
        touched.unread = unread;
        if changed.is_empty() || commands.is_empty() {
            return Ok(touched);
        }
        let follow = async {
            let copy = self.copy_of(project).await?;
            let commit = commit.to_owned();
            let mut uncertain = touched.uncertain;
            let mut first = std::collections::HashSet::new();
            for command in &commands {
                let (names, unsure) = in_command(command);
                first.extend(names);
                uncertain |= unsure;
            }
            let (names, incomplete, uncertain) = runner(move || {
                let (names, incomplete) = copy.referenced_names(
                    &Commit::parse(&commit)?,
                    first.into_iter().collect(),
                    |name, text| {
                        let (more, unsure) = in_file(name, text);
                        uncertain |= unsure;
                        more
                    },
                )?;
                Ok((names, incomplete, uncertain))
            })
            .await?;
            Ok(Touched {
                unread: touched.unread.clone(),
                incomplete,
                uncertain: uncertain || incomplete,
                ..Touched::following(&changed, &commands, &names).with_links(&links)
            })
        };
        // Both deadlines run from the start of the comparison. Even a slow first
        // read leaves the inner timeout a chance to return the names it found.
        match within(before, touched.clone(), follow).await {
            Err(_) if !self.is_closing() => Ok(Touched {
                incomplete: true,
                ..touched
            }),
            other => other,
        }
    }

    async fn to_read(
        &self,
        project: &str,
        base: &str,
        commit: &str,
    ) -> Reply<(Vec<(String, String)>, Vec<String>, Vec<String>)> {
        let copy = self.copy_of(project).await?;
        let (base, commit) = (base.to_owned(), commit.to_owned());
        let changes =
            runner(move || copy.changes(&Commit::parse(&base)?, &Commit::parse(&commit)?));
        let mut changes = changes.await?;
        let links = take(&mut changes.links);
        let (files, unread) = readable(changes);
        Ok((files, unread, links))
    }

    /// The results among a Lead's messages that it can still answer, ready to be read. One that
    /// Orchard cannot show goes to the owner and holds up nothing else.
    pub(super) async fn results_to_read(
        &self,
        worker: &Worker,
        batch: &Batch,
    ) -> Reply<Vec<ResultToRead>> {
        let mut results = Vec::new();
        for line in batch.messages.iter().filter(|line| line.kind == RESULT) {
            match self.result_to_read(worker, &line.about, &line.key).await {
                Ok(result) => results.extend(result),
                Err(refusal) if self.is_closing() => return Err(refusal),
                Err(refusal) => {
                    eprintln!("The Lead cannot read a result: {}", refusal.message);
                    self.store.give_unreadable(SPACE, &line.about).await?;
                    self.changed();
                }
            }
        }
        Ok(results)
    }

    /// What stands against a yes of this run, as long as the result is with the Lead: it was not
    /// given everything.
    pub(super) async fn has_not_read(
        &self,
        worker: &Worker,
        result: &str,
    ) -> Reply<Option<String>> {
        let offer = self.store.result_offer(SPACE, result).await?;
        if !offer.is_some_and(|offer| offer.with_lead) {
            // The store says what became of it.
            return Ok(None);
        }
        let first = match self.live.unread(worker, result) {
            None => "Call take_messages, and then read each part with read_result.".into(),
            Some(parts) if parts.is_empty() => return Ok(None),
            Some(parts) => {
                let parts: Vec<_> = parts.iter().map(|part| part.to_string()).collect();
                format!("These parts are missing: {}.", parts.join(", "))
            }
        };
        Ok(Some(format!(
            "You have not read all of this result, so nothing was accepted. {first} Answer after \
             the last one."
        )))
    }

    fn who_wrote(&self, steered: &Steered) -> ResultPiece {
        let products = show::named(&steered.plugins, &self.products);
        piece(About::Steered, who_wrote(steered.wrote, &products))
    }

    async fn result_to_read(
        &self,
        worker: &Worker,
        result: &str,
        phase: &str,
    ) -> Reply<Option<ResultToRead>> {
        let offer = self.store.result_offer(SPACE, result).await?;
        let Some(offer) = offer.filter(|offer| offer.with_lead) else {
            return Ok(None);
        };
        let view = self.task_view(&self.task_of(phase).await?).await?;
        let position = view.phases.iter().position(|one| one.id == phase);
        let position = position.ok_or_else(|| nothing_here("phase"))?;
        let (line, about) = (&view.summary.phases[position], &view.phases[position]);
        // Something else can have happened to it since that one look.
        let Some(found) = line.result.as_ref().filter(|one| one.id == result) else {
            return Ok(None);
        };
        let to_read = |parts| {
            Some(ResultToRead {
                result_id: result.into(),
                task: view.summary.title.clone(),
                phase: line.name.clone(),
                parts,
            })
        };
        // It goes on with the words that it began to read.
        if let Some(parts) = self.live.parts(worker, result) {
            return Ok(to_read(parts));
        }
        let design = self.approved_design(&view.summary.id).await?;
        let design = design.ok_or_else(|| nothing_here("design"))?;
        // Without a start it is never with a Lead.
        let base = about.base.as_deref().unwrap_or(&found.commit);
        let (files, unread, _) = (self.to_read(&view.summary.project, base, &found.commit)).await?;
        if !unread.is_empty() {
            return Err(nothing_here("change"));
        }
        let mut pieces = vec![
            named(
                About::Phase,
                line.name.clone(),
                format!("{}\nDone when: {}", about.purpose, about.proof),
            ),
            named(
                About::Design,
                format!("Approval {}: {}", design.publication, design.title),
                design.text,
            ),
            piece(About::Commit, &*found.commit),
        ];
        if files.is_empty() {
            pieces.push(piece(About::Change, "This phase changed no file."));
        }
        let files = files.into_iter();
        pieces.extend(files.map(|(path, patch)| named(About::Change, path, patch)));
        let checks = about.checks.iter();
        let checks = checks.map(|check| format!("{}: {}", check.name, check.state.name()));
        let reviews = view.summary.phases.iter().filter_map(|one| {
            let theirs = one.result.as_ref()?;
            let same = !one.designs
                && theirs.commit == found.commit
                && theirs.publication == found.publication;
            let word = theirs.review.filter(|_| same)?;
            Some(says_of(&one.name, word, &theirs.findings))
        });
        // An earlier save says nothing about this one.
        let evidence = about.evidence.iter().filter(|one| one.current);
        let evidence = evidence.map(super::evidence::in_words);
        // What the worker says comes last, so that the Lead has seen the change by then.
        pieces.extend([
            piece(
                About::ChangedTests,
                lines(offer.touched.others.into_iter(), "None by their names."),
            ),
            piece(About::Checks, lines(checks, "The project has none.")),
            piece(About::Reviews, lines(reviews, "None of this commit.")),
        ]);
        pieces.extend(found.steered.as_ref().map(|one| self.who_wrote(one)));
        pieces.extend([
            piece(About::WorkerSays, &*found.summary),
            piece(
                About::WorkerEvidence,
                lines(evidence, "None for this commit."),
            ),
        ]);
        let reading = Reading::of(pieces);
        let parts = reading.parts();
        self.live.reads(worker, result, reading);
        Ok(to_read(parts))
    }
}

#[cfg(test)]
mod tests {
    use orchard_runner::{ChangedName, FileChange};

    use super::*;
    use crate::{desk::ResultPart, worker::tell};

    #[tokio::test]
    async fn a_late_comparison_keeps_the_known_names_and_warns_even_without_one() {
        let end = Instant::now() + Duration::from_secs(1);
        let known = Touched {
            others: vec!["bell.test.ts".into()],
            ..Touched::default()
        };
        let pending = std::future::pending();
        let follow = within(end - Duration::from_secs(1), known.clone(), pending);
        let found = within(end, Touched::default(), follow).await.unwrap();
        assert!(found.incomplete);
        assert_eq!(found.others, known.others);
        let lost = within(Instant::now(), Touched::default(), std::future::pending())
            .await
            .unwrap();
        assert!(lost.incomplete && lost.others.is_empty());
    }

    /// Only what the run got and the tool then showed whole is certain.
    #[test]
    fn a_text_is_here_once_every_part_of_it_arrived() {
        // The last one is short, and stands in the first one too.
        let text = "a line of a brief\n".repeat(ROOM / 18 + 1) + "a line".repeat(200).as_str();
        let mut reading = Reading::of_text(&text, PART);
        let parts = [1, 2].map(|part| reading.give(part).unwrap());
        assert_eq!(reading.parts(), 2);
        let first = format!("{}\n\nThis was only part 1 of 2. Call it again.", parts[0]);
        let last = format!("{}\n\nNext: call take_messages.", parts[1]);
        reading.arrives(&first);
        assert!(!reading.is_here());
        // Its tool cut it, or it is something else.
        for other in [&last[1..], &last[..20], &parts[1], "There is no part 3."] {
            reading.arrives(other);
            assert!(!reading.is_here(), "{other}");
        }
        reading.arrives(&last);
        assert!(reading.is_here());
        let mut unread = Reading::of_text("short", PART);
        unread.arrives("short\n\nNext: call take_messages.");
        assert!(!unread.is_here(), "nobody gave it");
    }

    /// Every text comes whole, and no answer is longer than any tool lets through.
    #[test]
    fn a_result_is_cut_where_no_tool_cuts_it() {
        let long = |line: &str| line.repeat(45_000 / line.len());
        let texts = [
            long("a line of a patch\n"),
            long("\"\\\t\"\n"),
            long("\u{1}"),
            long("no end of a line, "),
            long("öß😀"),
            "x\n".repeat(9_000),
            "y\n".repeat(8_000),
            String::new(),
            "short".into(),
        ];
        let name = |n: usize| format!("{}{n}.rs", "a folder/".repeat(n * 60));
        let pieces = texts.iter().enumerate();
        let pieces = pieces.map(|(n, text)| named(About::Change, name(n), text.clone()));
        let mut reading = Reading::of(pieces.collect());
        let of = reading.parts();
        assert_eq!(reading.missing().len(), of);
        let mut read: Vec<(String, String)> = vec![];
        for part in 1..=of {
            let pieces = reading.give(part).unwrap();
            assert!(!pieces.is_empty());
            for piece in &pieces {
                let name = piece.name.clone().unwrap();
                match read.last_mut().filter(|_| piece.continued) {
                    Some(last) => {
                        assert_eq!(last.0, name);
                        last.1 += &piece.text;
                    }
                    None => read.push((name, piece.text.clone())),
                }
            }
            let result_id = "r".repeat(128);
            let told = tell(Ok(ResultPart {
                result_id,
                part,
                of,
                pieces,
            }));
            let length = told.unwrap().len();
            assert!(length < PART - 300, "{part}: {length}");
        }
        let texts = texts.into_iter().enumerate();
        let whole: Vec<_> = texts.map(|(n, text)| (name(n), text)).collect();
        assert!(read == whole, "something is missing or twice");
        assert!(reading.missing().is_empty());
    }

    #[test]
    fn a_long_text_comes_whole_in_parts_that_no_tool_cuts() {
        let texts = [
            "a line\n".repeat(9_000),
            "漢字".repeat(9_000),
            "x😀".repeat(9_000),
            "x".repeat(PART + 1),
        ];
        for text in texts {
            let mut reading = Reading::of_text(&text, PART);
            let of = reading.parts();
            assert!(of > 1);
            let parts: Vec<_> = (1..=of).map(|part| reading.give(part).unwrap()).collect();
            assert!(
                parts
                    .iter()
                    .all(|part| !part.is_empty() && part.len() <= ROOM)
            );
            assert!(parts.concat() == text && reading.is_of(&text));
            assert_eq!(Reading::of_text(&text, text.len()).parts(), 1);
        }
        assert_eq!(Reading::of_text("", PART).parts(), 1);
    }

    #[test]
    fn a_part_counts_once_it_was_given() {
        let design = vec![piece(About::Design, "x".repeat(30_000))];
        let mut reading = Reading::of(design);
        assert_eq!(reading.missing(), [1, 2]);
        assert!(reading.give(0).is_none() && reading.give(3).is_none());
        for _ in 0..2 {
            reading.give(2).unwrap();
            assert_eq!(reading.missing(), [1]);
        }
    }

    #[test]
    fn what_a_lead_cannot_read_whole_is_named() {
        let file = |path: &str, patch: Option<&str>| FileChange {
            path: path.into(),
            added: 1,
            removed: 0,
            patch: patch.map(Into::into),
            becomes: None,
        };
        let more = ChangedName {
            path: "file-501".into(),
            added: 1,
            removed: 0,
            becomes: None,
        };
        let long = "x".repeat(PATCHES - 2);
        let (files, unread) = readable(Changes {
            links: vec![],
            files: vec![
                file("fits", Some(&long)),
                file("no room", Some("+ab")),
                file("two", Some("+a")),
                file("binary", None),
                file("latin-1", Some("\u{fffd}")),
            ],
            more: vec![more],
        });
        let names = |files: Vec<(String, String)>| -> Vec<_> {
            files.into_iter().map(|(path, _)| path).collect()
        };
        assert_eq!(names(files), ["fits", "two"]);
        assert_eq!(unread, ["no room", "binary", "latin-1", "file-501"]);

        // A name stands in every part of its file, and each of these signs takes six bytes.
        let (most, more) = ("\u{1}".repeat(NAME / 6), "\u{1}".repeat(NAME / 6 + 1));
        let text = "\u{1}".repeat(PATCHES / 2);
        let (files, unread) = readable(Changes {
            links: vec![],
            files: vec![file(&most, Some(&text)), file(&more, Some(&text))],
            more: vec![],
        });
        assert_eq!(unread, [more]);
        let pieces = files
            .into_iter()
            .map(|(path, text)| named(About::Change, path, text));
        assert!(Reading::of(pieces.collect()).parts() < 20);
    }
}
