//! What a worker reads first.

use orchard_packs::{Pack, Skill, Snapshot, Workflow, load_packs};
use orchard_store::{TaskView, Worker};

use super::{Orchard, Reply, SPACE, nothing_here, show};
use crate::{
    desk::{ApprovedDesign, Brief, BriefTask, EarlierResult, SkillToRead},
    secret::hash,
    types::{Problem, Refusal, Save},
};

/// The pack skill about Orchard's tools. Every worker gets it.
pub const FOR_WORKERS: &str = "work-on-orchard";

const LEAD_PURPOSE: &str = "Workers' questions reach you before the owner. Settle a routine one \
    from what is already decided, and pass every other one up in a form that is easy to answer.";
const LEAD_PROOF: &str = "Every question you took is answered with its basis, or passed up.";

/// The headings of a Markdown text with the lines below each, up to the next heading.
fn sections(text: &str) -> Vec<(&str, Vec<&str>)> {
    let mut sections: Vec<(&str, Vec<&str>)> = Vec::new();
    let mut fence = None;
    for line in text.lines() {
        let start = line.trim_start();
        let mark = ["```", "~~~"].into_iter().find(|m| start.starts_with(m));
        match (fence, mark) {
            (None, Some(mark)) => fence = Some(mark),
            (Some(open), Some(mark)) if open == mark => fence = None,
            _ => {}
        }
        let words = line.trim_start_matches('#');
        let level = line.len() - words.len();
        if fence.is_none() && (1..=6).contains(&level) && words.starts_with(' ') {
            sections.push((words.trim(), vec![]));
        } else if let Some((_, lines)) = sections.last_mut() {
            lines.push(line);
        }
    }
    sections
}

/// The heading that a reference such as `quiet-hours` names.
pub fn section(text: &str, reference: &str) -> Option<String> {
    let wanted = show::slug(reference, 128);
    let mut headings = sections(text).into_iter().map(|(heading, _)| heading);
    let found = headings.find(|heading| show::slug(heading, 128) == wanted);
    found.map(str::to_owned)
}

/// The cases of every section about acceptance: its list items, or its paragraphs if it has no
/// list.
fn acceptance(text: &str) -> Vec<String> {
    let sections = sections(text).into_iter();
    let about = sections.filter(|(heading, _)| heading.to_lowercase().contains("acceptance"));
    about.flat_map(|(_, lines)| cases(&lines)).collect()
}

fn cases(lines: &[&str]) -> Vec<String> {
    let item = |line: &str| {
        let line = line.trim_start();
        let digits = line.trim_start_matches(|c: char| c.is_ascii_digit());
        let numbered = (digits.len() < line.len()).then_some(digits);
        let rest = ["- ", "* ", "+ "].iter().find_map(|m| line.strip_prefix(m));
        let numbered = numbered.and_then(|l| l.strip_prefix(". ").or(l.strip_prefix(") ")));
        rest.or(numbered).map(str::to_owned)
    };
    let is_list = lines.iter().any(|line| item(line).is_some());
    let mut cases: Vec<String> = Vec::new();
    let mut open = false;
    for line in lines {
        if line.trim().is_empty() {
            open = false;
        } else if let Some(text) = item(line) {
            cases.push(text);
            open = true;
        } else if open && let Some(case) = cases.last_mut() {
            case.push(' ');
            case.push_str(line.trim());
        } else if !is_list {
            cases.push(line.trim().into());
            open = true;
        }
    }
    cases
}

fn to_read(skill: &Skill) -> SkillToRead {
    SkillToRead {
        name: skill.name.clone(),
        description: skill.description.clone(),
        text: skill.text.clone(),
    }
}

/// What a task keeps of its workflow. `fingerprint` differs as soon as anything in `text` does.
pub struct Kept {
    pub workflow: Workflow,
    pub text: String,
    pub fingerprint: String,
}

/// `None` if the pack has no such workflow. The skill for workers is always Orchard's `own`.
pub fn kept(pack: &Pack, workflow: &str, own: &Pack) -> Option<Kept> {
    let mut snapshot = pack.snapshot(workflow)?;
    let for_workers = own.skills.iter().filter(|skill| skill.name == FOR_WORKERS);
    snapshot.skills.retain(|skill| skill.name != FOR_WORKERS);
    snapshot.skills.extend(for_workers.cloned());
    let text = serde_json::to_string(&snapshot).expect("a workflow is JSON");
    Some(Kept {
        fingerprint: hash(&text),
        workflow: snapshot.workflow,
        text,
    })
}

impl Orchard {
    /// Read again every time, so an edited pack counts for the next task. One that is broken is
    /// left out, and the terminal says why.
    pub(super) fn packs(&self) -> Vec<Pack> {
        let folders = self.options.packs.iter().flat_map(|place| {
            if place.join("pack.json").is_file() {
                return vec![place.clone()];
            }
            let inside = std::fs::read_dir(place).into_iter().flatten().flatten();
            let mut inside: Vec<_> = inside
                .map(|entry| entry.path())
                .filter(|folder| folder.join("pack.json").is_file())
                .collect();
            inside.sort();
            inside
        });
        let loaded = load_packs(&folders.collect::<Vec<_>>());
        for refused in loaded.refused {
            eprintln!("A pack was left out. {refused}");
        }
        loaded.ready
    }

    /// Orchard's own pack. Skills of the same name in other packs say nothing about Orchard.
    pub(super) fn own_pack(&self) -> Reply<Pack> {
        let loaded = load_packs(std::slice::from_ref(&self.options.own_pack));
        loaded.ready.into_iter().next().ok_or_else(|| {
            let message = format!(
                "Orchard's own pack in {} cannot be read. Nothing starts without it.",
                self.options.own_pack.display()
            );
            Refusal::new(Problem::Failed, message)
        })
    }

    pub(super) async fn task_view(&self, task: &str) -> Reply<TaskView> {
        let task = self.store.task(SPACE, task).await?;
        task.ok_or_else(|| nothing_here("task"))
    }

    pub(super) async fn approved_design(&self, task: &str) -> Reply<Option<ApprovedDesign>> {
        let view = self.task_view(task).await?;
        self.design_of(&view).await
    }

    async fn design_of(&self, view: &TaskView) -> Reply<Option<ApprovedDesign>> {
        let task = &view.summary;
        let Some(approved) = &task.publication else {
            return Ok(None);
        };
        let text = self.store.revision(SPACE, &task.id, approved.revision);
        let text = text.await?.unwrap_or_default();
        Ok(Some(ApprovedDesign {
            title: task.title.clone(),
            publication: approved.number,
            revision: approved.revision,
            acceptance: acceptance(&text),
            text,
        }))
    }

    pub(super) async fn write_brief(&self, worker: &Worker) -> Reply<Brief> {
        let standing = self.standing(worker).await?;
        let project = self.project_view(&standing.project).await?;
        let last_save = self.store.save_view(SPACE, &worker.phase).await?;
        let last_save = last_save.map(|save| Save {
            number: save.number,
            commit: save.commit,
            note: save.note,
            at: save.at,
        });
        let Some(task) = &standing.task else {
            let skill = self.own_pack()?.lead_skill().map(to_read);
            let files = self.places.readable(worker);
            return Ok(Brief {
                project: project.name,
                task: None,
                phase: "Lead".into(),
                purpose: LEAD_PURPOSE.into(),
                proof: LEAD_PROOF.into(),
                read_only: false,
                design: None,
                last_save,
                earlier: vec![],
                commands: None,
                project_files: Some(files.to_string_lossy().into()),
                skills: skill.into_iter().collect(),
            });
        };
        let view = self.task_view(task).await?;
        let position = view.phases.iter().position(|p| p.id == worker.phase);
        let position = position.ok_or_else(|| nothing_here("phase"))?;
        let phase = &view.phases[position];
        let snapshot: Option<Snapshot> = serde_json::from_str(&view.snapshot).ok();
        let skills = snapshot.iter().flat_map(|snapshot| &snapshot.skills);
        let skills = skills
            .filter(|skill| skill.name == FOR_WORKERS || phase.skills.contains(&skill.name))
            .map(to_read);
        let earlier = view.summary.phases[..position].iter().filter_map(|before| {
            let result = before.result.as_ref()?;
            Some(EarlierResult {
                phase: before.name.clone(),
                commit: result.commit.clone(),
                summary: result.summary.clone(),
                gaps: result.gaps.clone(),
            })
        });
        Ok(Brief {
            project: project.name,
            task: Some(BriefTask {
                title: view.summary.title.clone(),
                outcome: view.outcome.clone(),
            }),
            phase: view.summary.phases[position].name.clone(),
            purpose: phase.purpose.clone(),
            proof: phase.proof.clone(),
            read_only: phase.read_only,
            design: self.design_of(&view).await?,
            last_save: last_save.filter(|_| phase.save.is_some()),
            earlier: earlier.collect(),
            commands: self.programs.told(worker),
            project_files: None,
            skills: skills.collect(),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const DESIGN: &str = "# Quiet hours\n\nIntro.\n\n## Acceptance\n\n- At night nothing \
        rings,\n  not even once.\n- In the morning it does.\n1. Even on Sunday.\n\n```sh\n# Not a \
        heading\n```\n\n## Out of **scope**\n\n- The weekend.\n";

    #[test]
    fn the_acceptance_cases_are_read_from_their_section_only() {
        let expected = [
            "At night nothing rings, not even once.",
            "In the morning it does.",
            "Even on Sunday.",
        ];
        assert_eq!(acceptance(DESIGN), expected);
        let plain = acceptance("## Acceptance cases\n\nIt rings\nonce.\n\nNever twice.\n");
        assert_eq!(plain, ["It rings once.", "Never twice."]);
        assert!(acceptance("## Outcome\n\n- It rings.\n").is_empty());
    }

    #[test]
    fn a_reference_names_a_heading_by_its_words() {
        let found = |reference| section(DESIGN, reference);
        assert_eq!(found("out-of-scope").as_deref(), Some("Out of **scope**"));
        assert_eq!(found("Quiet-hours").as_deref(), Some("Quiet hours"));
        assert_eq!(found("not-a-heading"), None);
    }
}
