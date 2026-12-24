use std::{
    fs, io,
    path::{Path, PathBuf},
};

use orchard_core::document::{PROTECTED, protected_name};
use serde::{Deserialize, Serialize};

use crate::{
    Checked, Invalid, Loaded, a_word, an_object, check_format, check_line, check_list, check_name,
    check_version, distinct, ensure,
    files::{Folder, MISSING},
    load_all, not_null, object, objects, quote, real, same_name, unopened, words,
};

/// Every design has these first ones of the protected sections.
const REQUIRED: usize = 3;

const MOST_SKILLS: usize = 64;
const MOST_WORKFLOWS: usize = 32;
const MOST_PHASES: usize = 12;

/// Text that is ready to hand out. Later changes on disk do not reach it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Pack {
    /// The real path.
    pub folder: PathBuf,
    pub name: String,
    pub version: String,
    pub description: String,
    pub skills: Vec<Skill>,
    pub workflows: Vec<Workflow>,
    lead_skill: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Skill {
    pub name: String,
    pub description: String,
    /// The whole `SKILL.md`.
    pub text: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Workflow {
    /// Pack and folder, such as `engineering/build-a-change`.
    pub id: String,
    pub version: String,
    pub name: String,
    pub description: String,
    pub design_template: String,
    /// Who should approve the design. Like [`Phase::accept`], only a suggestion.
    #[serde(
        default,
        deserialize_with = "an_object",
        skip_serializing_if = "Option::is_none"
    )]
    pub design: Option<Design>,
    pub phases: Vec<Phase>,
}

/// Who says yes or no where work waits for that. See decision 012.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Decides {
    Owner,
    /// The Lead, and the owner as soon as Orchard sees a reason for doubt.
    LeadWhenSure,
    Lead,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Design {
    #[serde(deserialize_with = "a_word")]
    pub decides: Decides,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Accept {
    #[serde(deserialize_with = "a_word")]
    pub decides: Decides,
    /// What has to hold before the Lead may accept. `None` only if the owner decides.
    #[serde(
        default,
        deserialize_with = "words",
        skip_serializing_if = "Option::is_none"
    )]
    pub needs: Option<Vec<Need>>,
}

/// Always for exactly the commit of the result.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Need {
    ChecksPassed,
    IndependentReview,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Phase {
    pub name: String,
    pub purpose: String,
    pub read_only: bool,
    pub skills: Vec<String>,
    /// What has to be shown before the phase can end.
    pub proof: String,
    /// The earlier phases whose results its worker gets. `None` means all of them.
    #[serde(
        default,
        deserialize_with = "not_null",
        skip_serializing_if = "Option::is_none"
    )]
    pub earlier_results: Option<Vec<String>>,
    /// Set to true for the independent review of what earlier phases changed.
    #[serde(
        default,
        deserialize_with = "not_null",
        skip_serializing_if = "Option::is_none"
    )]
    pub review: Option<bool>,
    /// Who should accept its result. Nothing acts on it yet, and it never counts by itself: the
    /// owner has to confirm it for a project.
    #[serde(
        default,
        deserialize_with = "an_object",
        skip_serializing_if = "Option::is_none"
    )]
    pub accept: Option<Accept>,
}

/// Everything a task needs from a workflow. Save it with the task and never look at the pack
/// again, so a new version of the pack cannot change work that has begun.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub pack: String,
    pub pack_version: String,
    pub workflow: Workflow,
    /// The skills its phases name, with their text.
    pub skills: Vec<Skill>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct PackFile {
    format: u32,
    name: String,
    version: String,
    description: String,
    skills: Vec<String>,
    workflows: Vec<String>,
    #[serde(default, deserialize_with = "not_null")]
    lead_skill: Option<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct WorkflowFile {
    version: String,
    name: String,
    description: String,
    #[serde(default, deserialize_with = "an_object")]
    design: Option<Design>,
    #[serde(deserialize_with = "objects")]
    phases: Vec<Phase>,
}

pub fn load_packs(folders: &[PathBuf]) -> Loaded<Pack> {
    load_all(folders, Pack::load, |pack| &pack.name)
}

/// Each place is a pack, or a folder that holds packs. One without any is refused too, because
/// somebody expects something of it.
pub fn load_places(places: &[PathBuf]) -> Loaded<Pack> {
    let (mut folders, mut refused) = (Vec::new(), Vec::new());
    for place in distinct(places) {
        match packs_in(&place) {
            Ok(found) => folders.extend(found),
            Err(invalid) => refused.push(invalid),
        }
    }
    let mut loaded = load_packs(&folders);
    loaded.refused.splice(0..0, refused);
    loaded
}

fn packs_in(place: &Path) -> Result<Vec<PathBuf>, Invalid> {
    // One that cannot be read stays, so that it is refused.
    let is_pack = |folder: &PathBuf| match fs::symlink_metadata(folder.join("pack.json")) {
        Err(error) => !matches!(
            error.kind(),
            io::ErrorKind::NotFound | io::ErrorKind::NotADirectory
        ),
        Ok(_) => true,
    };
    if is_pack(&place.into()) {
        return Ok(vec![place.into()]);
    }
    let inside = fs::read_dir(place).map_err(|error| match error.kind() {
        io::ErrorKind::NotFound => unopened(place, MISSING),
        _ => unopened(place, &error.to_string()),
    })?;
    let inside = inside.map(|entry| entry.map(|entry| entry.path()));
    let inside = inside.collect::<Result<Vec<_>, _>>();
    let mut inside = inside.map_err(|error| unopened(place, &error.to_string()))?;
    inside.retain(is_pack);
    inside.sort();
    if inside.is_empty() {
        let why = "There is no pack.json in it, nor in a folder inside it. Give a pack, or the \
                   folder that holds your packs.";
        return Err(Invalid::new(&real(place), why));
    }
    Ok(inside)
}

impl Pack {
    pub fn load(folder: &Path) -> Result<Self, Invalid> {
        Self::read(&Folder::open(folder)?)
    }

    pub(crate) fn read(folder: &Folder) -> Result<Self, Invalid> {
        let text = folder.text("pack.json")?;
        let file: PackFile = object(&text)
            .and_then(|file| check_pack(&file).map(|()| file))
            .map_err(|why| folder.invalid("pack.json", why))?;
        let skills = file.skills.iter().map(|name| load_skill(folder, name));
        let skills = skills.collect::<Result<Vec<_>, _>>()?;
        let mut workflows: Vec<Workflow> = Vec::new();
        for id in &file.workflows {
            let new = load_workflow(folder, &file, id)?;
            if workflows.iter().any(|old| same_name(&old.name, &new.name)) {
                let why = "another workflow already has the same name";
                return Err(folder.invalid(&format!("workflows/{id}"), why));
            }
            workflows.push(new);
        }
        Ok(Self {
            folder: folder.path().into(),
            name: file.name,
            version: file.version,
            description: file.description,
            skills,
            workflows,
            lead_skill: file.lead_skill,
        })
    }

    /// `None` if this pack has no such workflow.
    pub fn snapshot(&self, workflow: &str) -> Option<Snapshot> {
        let workflow = self.workflows.iter().find(|w| w.id == workflow)?;
        let named = |skill: &&Skill| {
            let mut phases = workflow.phases.iter();
            phases.any(|phase| phase.skills.contains(&skill.name))
        };
        Some(Snapshot {
            pack: self.name.clone(),
            pack_version: self.version.clone(),
            workflow: workflow.clone(),
            skills: self.skills.iter().filter(named).cloned().collect(),
        })
    }

    /// The skill meant for a project's Lead. Naming one gives the Lead nothing but text.
    pub fn lead_skill(&self) -> Option<&Skill> {
        let name = self.lead_skill.as_ref()?;
        self.skills.iter().find(|skill| skill.name == *name)
    }
}

fn check_pack(file: &PackFile) -> Checked {
    check_format(file.format)?;
    check_name("name", &file.name)?;
    check_version(&file.version)?;
    check_line("description", &file.description, 1024)?;
    check_list("skills", &file.skills, MOST_SKILLS)?;
    check_list("workflows", &file.workflows, MOST_WORKFLOWS)?;
    for name in &file.skills {
        check_name("skill", name)?;
    }
    for name in &file.workflows {
        check_name("workflow", name)?;
    }
    match &file.lead_skill {
        Some(lead) => ensure(file.skills.contains(lead), || {
            format!(
                "leadSkill is {}, which is not one of this pack's skills",
                quote(lead, "")
            )
        }),
        None => Ok(()),
    }
}

fn load_skill(folder: &Folder, name: &str) -> Result<Skill, Invalid> {
    let path = format!("skills/{name}/SKILL.md");
    let text = folder.text(&path)?;
    folder.holds_only(&format!("skills/{name}"), &["SKILL.md"])?;
    let invalid = |why: String| folder.invalid(&path, why);
    let (found, description) = front_matter(&text).ok_or_else(|| {
        let why = "needs a name, a quoted one-line description and instructions";
        invalid(why.into())
    })?;
    ensure(found == name, || {
        format!("is named {} in a folder named '{name}'", quote(found, ""))
    })
    .and_then(|()| check_line("description", &description, 1024))
    .map_err(invalid)?;
    Ok(Skill {
        name: name.into(),
        description,
        text,
    })
}

fn front_matter(text: &str) -> Option<(&str, String)> {
    let (name, rest) = text
        .strip_prefix("---\nname: ")?
        .split_once("\ndescription: ")?;
    let (description, body) = rest.split_once("\n---\n")?;
    let description = serde_json::from_str(description).ok()?;
    (!body.trim().is_empty()).then_some((name, description))
}

fn load_workflow(folder: &Folder, pack: &PackFile, name: &str) -> Result<Workflow, Invalid> {
    let inside = format!("workflows/{name}");
    folder.holds_only(&inside, &["workflow.json", "design.md"])?;
    let (recipe, design) = (
        format!("{inside}/workflow.json"),
        format!("{inside}/design.md"),
    );
    let file: WorkflowFile = object(&folder.text(&recipe)?)
        .and_then(|file| check_workflow(&file, &pack.skills).map(|()| file))
        .map_err(|why| folder.invalid(&recipe, why))?;
    let design_template = folder.text(&design)?;
    check_design(&design_template).map_err(|why| folder.invalid(&design, why))?;
    Ok(Workflow {
        id: format!("{}/{name}", pack.name),
        version: file.version,
        name: file.name,
        description: file.description,
        design_template,
        design: file.design,
        phases: file.phases,
    })
}

fn check_workflow(file: &WorkflowFile, skills: &[String]) -> Checked {
    check_version(&file.version)?;
    check_line("name", &file.name, 60)?;
    check_line("description", &file.description, 1024)?;
    ensure(!file.phases.is_empty(), || "phases is empty".into())?;
    let names: Vec<_> = file.phases.iter().map(|phase| phase.name.clone()).collect();
    check_list("phases", &names, MOST_PHASES)?;
    for (position, phase) in file.phases.iter().enumerate() {
        check_line("phase name", &phase.name, 60)?;
        let field = |field| format!("{field} of phase {}", position + 1);
        check_line(&field("purpose"), &phase.purpose, 2000)?;
        check_line(&field("proof"), &phase.proof, 1000)?;
        check_list(&field("skills"), &phase.skills, MOST_SKILLS)?;
        if let Some(missing) = phase.skills.iter().find(|s| !skills.contains(s)) {
            let field = field("skills");
            return Err(format!(
                "{field} holds {}, which this pack does not list",
                quote(missing, "")
            ));
        }
        let earlier = field("earlierResults");
        let wanted = phase.earlier_results.as_deref().unwrap_or_default();
        check_list(&earlier, wanted, MOST_PHASES)?;
        if let Some(missing) = wanted.iter().find(|w| !names[..position].contains(w)) {
            return Err(format!(
                "{earlier} holds {}, which is not an earlier phase",
                quote(missing, "")
            ));
        }
        let changes = |phase: &Phase| !phase.read_only;
        let last_change = file.phases[..=position].iter().rposition(changes);
        ensure(phase.review != Some(false), || {
            format!("{} is false. Leave it out", field("review"))
        })?;
        ensure(
            phase.review.is_none() || last_change.is_some_and(|at| at < position),
            || {
                let review = field("review");
                format!("{review} needs a readOnly phase after one that may change files")
            },
        )?;
        if let Some(accept) = &phase.accept {
            let since = &file.phases[last_change.unwrap_or(0)..=position];
            check_accept(accept, since.iter().any(|phase| phase.review.is_some()))
                .map_err(|why| format!("accept of phase {} {why}", position + 1))?;
        }
    }
    Ok(())
}

/// `reviewed` is true if a phase that is marked as the review came after the last change.
fn check_accept(accept: &Accept, reviewed: bool) -> Checked {
    let needs = match (&accept.needs, accept.decides) {
        (None, Decides::Owner) => return Ok(()),
        (Some(_), Decides::Owner) => {
            return Err("has needs, which are only for the Lead".into());
        }
        (None, _) => return Err("lacks needs. Write [] if there are none".into()),
        (Some(needs), _) => needs,
    };
    let twice = (needs.iter().enumerate()).any(|(at, need)| needs[..at].contains(need));
    ensure(!twice, || "names one of its needs twice".into())?;
    ensure(
        reviewed || !needs.contains(&Need::IndependentReview),
        || "needs independent_review, but no phase after the last change has review".into(),
    )
}

/// Later edits are compared by section, so a protected heading must be written exactly one way, and
/// nothing may hide one from a reader.
fn check_design(text: &str) -> Checked {
    ensure(text.lines().next() != Some("---"), || {
        "starts with ---. Some readers hide what follows as settings, so start with text".into()
    })?;
    let mut seen = Vec::new();
    let mut above = "";
    for (line, at) in text.lines().zip(1..) {
        ensure(!could_be_title(above) || !is_underline(line), || {
            let above = at - 1;
            format!(
                "line {above} could be underlined by the next line. Leave an empty line between"
            )
        })?;
        above = line;
        ensure(!has_html(line), || {
            for comment in text.split("<!--").skip(1) {
                let body = comment.split("-->").next().unwrap_or_default();
                for line in body.lines() {
                    if let Some(name) = inside(line).strip_prefix('#').and_then(protected_name) {
                        return format!(
                            "move \"## {name}\" outside the HTML comment and remove the comment"
                        );
                    }
                }
            }
            format!("line {at} could start HTML or a comment, which could hide a heading")
        })?;
        let inner = inside(line);
        ensure(
            !inner.starts_with("```") && !inner.starts_with("~~~"),
            || "has a code block, which could hide a heading".into(),
        )?;
        let name = inner.strip_prefix('#').and_then(protected_name);
        let Some(name) = name else {
            continue;
        };
        ensure(line == format!("## {name}"), || {
            format!("line {at} must be written \"## {name}\"")
        })?;
        ensure(!seen.contains(&name), || {
            format!("has the section {name} twice")
        })?;
        seen.push(name);
    }
    let mut required = PROTECTED[..REQUIRED].iter();
    match required.find(|name| !seen.contains(name)) {
        Some(missing) => Err(format!("needs a section \"## {missing}\"")),
        None => Ok(()),
    }
}

/// What a line holds after the marks of quotes and lists.
fn inside(line: &str) -> &str {
    line.trim_start_matches(|c: char| {
        c.is_whitespace() || c.is_ascii_digit() || ">-*+.)".contains(c)
    })
}

/// A browser takes `<` for text only if a space, a digit or the like follows.
fn has_html(line: &str) -> bool {
    let mut after = line.split('<').skip(1);
    after.any(|rest| rest.starts_with(|c: char| c.is_ascii_alphabetic() || "!/?".contains(c)))
}

fn unquoted(line: &str) -> &str {
    line.trim_matches(|c: char| c.is_whitespace() || c == '>')
}

/// Below text, Markdown makes a heading of this. It joins all lines above it into the title, so
/// no single line has to show a protected name.
fn is_underline(line: &str) -> bool {
    let line = unquoted(line);
    let only = |c| line.chars().all(|found| found == c);
    !line.is_empty() && (only('-') || only('='))
}

/// Anything but an empty line and one that only separates.
fn could_be_title(line: &str) -> bool {
    let marks: Vec<char> = unquoted(line)
        .chars()
        .filter(|c| !c.is_whitespace())
        .collect();
    let separates = |mark| marks.len() >= 3 && marks.iter().all(|found| *found == mark);
    !marks.is_empty() && !['-', '*', '_'].into_iter().any(separates)
}

#[cfg(test)]
mod tests {
    use super::check_design;

    #[test]
    fn inline_comment_names_hidden_scope() {
        let why = check_design("## Outcome\n## Acceptance\n<!-- ## Scope -->").unwrap_err();
        assert!(why.contains("## Scope"), "{why}");
    }

    #[test]
    fn multiline_comment_names_hidden_acceptance() {
        let why = check_design("## Outcome\n<!--\n## Acceptance\n-->\n## Scope").unwrap_err();
        assert!(why.contains("## Acceptance"), "{why}");
    }

    #[test]
    fn quote_names_hidden_outcome() {
        let why = check_design("> ## Outcome\n## Acceptance\n## Scope").unwrap_err();
        assert!(why.contains("## Outcome"), "{why}");
    }
}
