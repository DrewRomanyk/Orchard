//! The text that the owner can copy from an accepted review to its pull request. Nothing here asks or
//! tells GitHub anything. See decision 016.

use std::{env, fmt::Write as _};

use orchard_core::{
    comment::{harmless, without_folders},
    review::Word,
};
use orchard_store::{Finding, ReviewView, TaskView, Weight, Worker};

use super::{Orchard, Reply, SPACE};
use crate::types::{Problem, Refusal, ReviewPart, ReviewText};

const END: &str = "A model wrote this review with Orchard. I read it before I sent it.";

impl Orchard {
    pub(super) async fn text_of_review(&self, task: &str) -> Reply<ReviewText> {
        let view = self.task_view(task).await?;
        let Some((review, phase, result)) = accepted(&view) else {
            return Err(Refusal::new(
                Problem::Blocked,
                "Only an accepted review of a pull request has a text to copy.",
            ));
        };
        let worker = Worker {
            space: SPACE.into(),
            phase: phase.into(),
            generation: result.generation,
        };
        let own = self.places.work(&worker).display().to_string();
        let data = self.places.root().display().to_string();
        let home = env::home_dir().unwrap_or_default().display().to_string();
        let clean = |text: &str| harmless(&without_folders(text, &own, &[&data, &home]));

        let says = match result.review {
            Some(Word::Clear) => "It found nothing that has to be repaired. This is no approval.",
            _ => "It found something that has to be repaired or could not be checked.",
        };
        let same = |text: String| ReviewPart {
            read: text.clone(),
            text,
        };
        let mut parts = vec![same(clean(&result.summary))];
        for one in &result.findings {
            let weight = match one.weight {
                Weight::Blocks => "Blocks",
                Weight::Matters => "Should be repaired",
                Weight::Small => "Small",
            };
            let text = clean(&format!("{}\n\nEvidence:\n{}", one.text, one.evidence));
            let (read, link) = place(review, one);
            parts.push(ReviewPart {
                read: format!("**{weight}**{read}\n\n{text}"),
                text: format!("**{weight}**{link}\n\n{text}"),
            });
        }
        if !result.gaps.is_empty() {
            let gaps = result
                .gaps
                .iter()
                .map(|gap| gap.trim().replace('\n', "\n  "));
            let gaps: Vec<_> = gaps.map(|gap| format!("- {gap}")).collect();
            let gaps = clean(&gaps.join("\n"));
            parts.push(same(format!("**Not checked**\n\n{gaps}")));
        }
        let commit: String = review.version.chars().take(7).collect();
        Ok(ReviewText {
            start: format!("**Review of commit {commit}.** {says}"),
            parts,
            end: END.into(),
        })
    }
}

fn accepted(view: &TaskView) -> Option<(&ReviewView, &str, &orchard_store::ResultView)> {
    let phase = view.summary.phases.last()?;
    let result = phase.result.as_ref()?;
    let is = result.decision.as_ref().is_some_and(|one| one.accepted);
    is.then_some((view.review.as_ref()?, &phase.id, result))
}

/// The place to read, and the same as a link to the line at the reviewed commit. A stranger can have
/// chosen the name, so it is cleaned too, and stands in backticks that nothing in it can end.
fn place(review: &ReviewView, one: &Finding) -> (String, String) {
    let Some((file, line)) = &one.place else {
        return Default::default();
    };
    let at = line.map(|line| format!("#L{line}")).unwrap_or_default();
    let (host, scope, commit) = (&review.host, &review.scope, &review.version);
    let path = in_address(file);
    let read = named_place(file, *line);
    let link = format!(" [{read}](https://{host}/{scope}/blob/{commit}/{path}{at})");
    (format!(" {read}"), link)
}

/// Nothing in the name can end the line, or the code in which it stands.
pub(super) fn named_place(file: &str, line: Option<u64>) -> String {
    let name = harmless(&file.replace(|c: char| c == '`' || c.is_whitespace(), " "));
    match line {
        Some(line) => format!("`{name}`, line {line}"),
        None => format!("`{name}`"),
    }
}

fn in_address(path: &str) -> String {
    let mut done = String::new();
    for byte in path.bytes() {
        if byte.is_ascii_alphanumeric() || b"-._~/".contains(&byte) {
            done.push(byte.into());
        } else {
            let _ = write!(done, "%{byte:02X}");
        }
    }
    done
}

#[cfg(test)]
mod tests {
    use super::*;
    use orchard_store::CopyOf;

    #[test]
    fn a_place_is_one_link_whatever_a_stranger_called_the_file() {
        let review = ReviewView {
            host: "github.com".into(),
            scope: "tide/timer".into(),
            name: "12".into(),
            version: "abc".into(),
            base: "base".into(),
            read_at: 1,
            author: None,
            whose: CopyOf::Place,
            checks: vec![],
            follows: None,
        };
        let at = |file: &str, line| {
            let (text, evidence) = Default::default();
            let place = Some((file.into(), line));
            let weight = Weight::Small;
            super::place(
                &review,
                &Finding {
                    weight,
                    place,
                    text,
                    evidence,
                },
            )
        };
        let there = "https://github.com/tide/timer/blob/abc";
        for (file, line, read, link) in [
            (
                "src/a.rs",
                Some(4),
                " `src/a.rs`, line 4",
                format!(" [`src/a.rs`, line 4]({there}/src/a.rs#L4)"),
            ),
            (
                "grüße.txt",
                None,
                " `grüße.txt`",
                format!(" [`grüße.txt`]({there}/gr%C3%BC%C3%9Fe.txt)"),
            ),
            (
                "@bot`](//x)\n#12",
                None,
                " `@ bot ] (//x) # 12`",
                format!(" [`@ bot ] (//x) # 12`]({there}/%40bot%60%5D%28//x%29%0A%2312)"),
            ),
            (
                "a\u{2028}\u{2029}# Yes\u{2028}b",
                None,
                " `a  # Yes b`",
                format!(" [`a  # Yes b`]({there}/a%E2%80%A8%E2%80%A9%23%20Yes%E2%80%A8b)"),
            ),
        ] {
            assert_eq!(at(file, line), (read.into(), link));
        }
    }
}
