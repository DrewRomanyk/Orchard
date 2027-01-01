//! What a workflow leaves to the owner: a phase or a step that is off until they switch it on in the
//! approval of a design. The database itself refuses a worker for a step that is off.

use std::collections::{BTreeMap, BTreeSet};

use serde::{Deserialize, Serialize};
use sqlx::{Error, Result, Row, SqliteConnection};

use crate::{artifact_links::ends_waits, results::starts_anew, values::json};

/// Why an agent of a step that was off waits for nothing any more.
pub(crate) const SWITCHED_OFF: &str = "You approved the brief without this phase meanwhile.";

/// The kind of what is optional. The two can have the same name.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Part {
    /// All steps of one phase of the workflow.
    Phase,
    Step,
}

impl Part {
    fn name(self) -> &'static str {
        match self {
            Self::Phase => "phase",
            Self::Step => "step",
        }
    }

    fn named(name: &str) -> Result<Self> {
        match name {
            "phase" => Ok(Self::Phase),
            "step" => Ok(Self::Step),
            _ => Err(Error::Decode(format!("no part is called {name}").into())),
        }
    }
}

/// One that a workflow has.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Optional {
    pub part: Part,
    pub name: String,
    /// When it is worth having, in the words of the workflow.
    pub worth: String,
}

/// What a design recommends for one. It switches nothing on.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Advice {
    pub part: Part,
    pub name: String,
    pub on: bool,
    pub why: String,
}

/// What the owner chose for one in an approval.
#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize)]
pub struct Choice {
    pub part: Part,
    pub name: String,
    pub on: bool,
}

/// Why the next approval cannot choose otherwise.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Fixed {
    /// It is on, and its result was accepted.
    Done,
    /// It is off, and work that comes after it has begun.
    Passed,
    /// The same, and nothing that is on comes before it. So there is no result to reopen for it.
    PassedFirst,
    /// It is off, and the task was sent without it.
    Sent,
    /// Nor if it is merged.
    Merged,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct OptionalView {
    pub part: Part,
    pub name: String,
    pub advice: Option<Advice>,
    /// What the newest approval chose. `None` before the first one, when it is off too.
    pub on: Option<bool>,
    pub fixed: Option<Fixed>,
}

/// A step that no list of the task shows, because it is off.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct OffStep {
    pub shares_agent: bool,
    pub id: String,
    pub name: String,
    pub part_of: Option<String>,
    /// Its place among all steps of the workflow, from 1.
    pub number: u32,
    /// The newest worker that it had while it was on, or 0.
    pub generation: i64,
    pub read_only: bool,
    /// The change that it would build. `None` if an agent designs in it.
    pub line: Option<String>,
}

/// Whether `choices` leave a step on.
pub fn is_on(choices: &[Choice], name: &str, part_of: Option<&str>) -> bool {
    let of = |choice: &&Choice| match choice.part {
        Part::Phase => Some(&*choice.name) == part_of,
        Part::Step => choice.name == name,
    };
    choices.iter().filter(of).all(|choice| choice.on)
}

/// What a tap says about them. Empty without any, as it was before there were some.
pub(crate) fn chosen(choices: &[Choice]) -> String {
    let all: BTreeSet<_> = choices.iter().collect();
    match all.is_empty() {
        true => String::new(),
        false => json(&("optional", all)),
    }
}

/// Of a new task.
pub(crate) async fn insert(
    tx: &mut SqliteConnection,
    space: &str,
    task: &str,
    parts: &[Optional],
    advice: &[Advice],
) -> Result<()> {
    for one in parts {
        let advice = (advice.iter()).find(|says| (says.part, &says.name) == (one.part, &one.name));
        sqlx::query(
            "INSERT INTO optional_parts(space,task,part,name,advice,why) VALUES (?,?,?,?,?,?)",
        )
        .bind(space)
        .bind(task)
        .bind(one.part.name())
        .bind(&one.name)
        .bind(advice.map(|says| says.on))
        .bind(advice.map(|says| &says.why))
        .execute(&mut *tx)
        .await?;
    }
    Ok(())
}

/// What the newest design recommends takes the place of what one before it did.
pub(crate) async fn advise(
    tx: &mut SqliteConnection,
    space: &str,
    task: &str,
    advice: &[Advice],
) -> Result<()> {
    for one in advice {
        sqlx::query(
            "UPDATE optional_parts SET advice=?, why=? WHERE space=? AND task=? AND part=? AND name=?",
        )
        .bind(one.on)
        .bind(&one.why)
        .bind(space)
        .bind(task)
        .bind(one.part.name())
        .bind(&one.name)
        .execute(&mut *tx)
        .await?;
    }
    Ok(())
}

/// The owner wrote a design themselves, and what an agent recommended with an older one says nothing about it.
pub(crate) async fn advise_nothing(
    tx: &mut SqliteConnection,
    space: &str,
    task: &str,
) -> Result<()> {
    sqlx::query("UPDATE optional_parts SET advice=NULL, why=NULL WHERE space=? AND task=?")
        .bind(space)
        .bind(task)
        .execute(tx)
        .await?;
    Ok(())
}

/// Whether this is what the newest design recommends already.
pub(crate) async fn is_advised(
    tx: &mut SqliteConnection,
    space: &str,
    task: &str,
    advice: &[Advice],
) -> Result<bool> {
    for one in advice {
        let same: bool = sqlx::query_scalar(
            "SELECT EXISTS (SELECT 1 FROM optional_parts
            WHERE space=? AND task=? AND part=? AND name=? AND advice=? AND why=?)",
        )
        .bind(space)
        .bind(task)
        .bind(one.part.name())
        .bind(&one.name)
        .bind(one.on)
        .bind(&one.why)
        .fetch_one(&mut *tx)
        .await?;
        if !same {
            return Ok(false);
        }
    }
    Ok(true)
}

/// With an approval. It has to be one choice for each, see [`fits`].
pub(crate) async fn choose(
    tx: &mut SqliteConnection,
    space: &str,
    task: &str,
    publication: i64,
    choices: &[Choice],
) -> Result<()> {
    for choice in choices {
        sqlx::query(
            "INSERT INTO optional_choices(space,task,publication,part,name,is_on)
            VALUES (?,?,?,?,?,?)",
        )
        .bind(space)
        .bind(task)
        .bind(publication)
        .bind(choice.part.name())
        .bind(&choice.name)
        .bind(choice.on)
        .execute(&mut *tx)
        .await?;
    }
    Ok(())
}

/// Whether these are a choice for each optional part, and none that the task does not have.
pub(crate) fn is_each<'a>(
    choices: &[Choice],
    parts: impl Iterator<Item = (Part, &'a str)>,
) -> bool {
    let named: BTreeSet<_> = choices.iter().map(|one| (one.part, &*one.name)).collect();
    named.len() == choices.len() && named == parts.collect()
}

/// Whether the owner may choose this now: one choice for each part, and none that is fixed otherwise.
pub(crate) async fn fits(
    tx: &mut SqliteConnection,
    space: &str,
    task: &str,
    choices: &[Choice],
) -> Result<bool> {
    let now = read(tx, space, task).await?;
    let parts = now.iter().map(|one| (one.part, &*one.name));
    let stays = |one: &OptionalView| {
        let next = (choices.iter()).find(|next| (next.part, &next.name) == (one.part, &one.name));
        one.fixed.is_none() || next.is_some_and(|next| next.on == one.on.unwrap_or(false))
    };
    if !is_each(choices, parts) || !now.iter().all(stays) {
        return Ok(false);
    }
    let groups: Vec<(String, String)> =
        sqlx::query_as("SELECT part_of, name FROM phases WHERE space=? AND task=? AND parallel=1")
            .bind(space)
            .bind(task)
            .fetch_all(tx)
            .await?;
    Ok(keeps_reviews(
        choices,
        groups
            .iter()
            .map(|(group, name)| (group.as_str(), name.as_str())),
    ))
}

pub(crate) fn keeps_reviews<'a>(
    choices: &[Choice],
    steps: impl Iterator<Item = (&'a str, &'a str)>,
) -> bool {
    let mut groups = BTreeMap::new();
    for (group, name) in steps {
        *groups.entry(group).or_insert(false) |= is_on(choices, name, Some(group));
    }
    groups.values().all(|on| *on)
}

/// Those of a task, in the order of its workflow.
pub(crate) async fn read(
    tx: &mut SqliteConnection,
    space: &str,
    task: &str,
) -> Result<Vec<OptionalView>> {
    type Row = (String, String, Option<bool>, Option<String>, Option<bool>);
    let rows: Vec<Row> = sqlx::query_as(
        "SELECT o.part, o.name, o.advice, o.why, (SELECT c.is_on FROM optional_choices c
            WHERE c.space=o.space AND c.task=o.task AND c.part=o.part AND c.name=o.name
            AND c.publication=(SELECT max(b.number) FROM publications b
                WHERE b.space=o.space AND b.task=o.task))
        FROM optional_parts o WHERE o.space=? AND o.task=? ORDER BY o.rowid",
    )
    .bind(space)
    .bind(task)
    .fetch_all(&mut *tx)
    .await?;
    if rows.is_empty() {
        return Ok(Vec::new());
    }
    let fixed = Standing::read(tx, space, task).await?;
    let views = rows.into_iter().map(|(part, name, advice, why, on)| {
        let part = Part::named(&part)?;
        Ok(OptionalView {
            advice: advice.map(|on| Advice {
                part,
                name: name.clone(),
                on,
                why: why.unwrap_or_default(),
            }),
            fixed: fixed.of(part, &name, on == Some(true)),
            part,
            name,
            on,
        })
    });
    views.collect()
}

/// What the owner chose with the tap that accepted a Lead's list, by the key of the line.
pub(crate) async fn of_list(
    tx: &mut SqliteConnection,
    space: &str,
    number: i64,
) -> Result<BTreeMap<String, Vec<Choice>>> {
    let rows: Vec<(String, String, String, bool)> = sqlx::query_as(
        "SELECT t.line, c.part, c.name, c.is_on FROM proposal_tasks t JOIN optional_choices c
            ON c.space=t.space AND c.task=t.task AND c.publication=t.publication
        WHERE t.space=? AND t.number=? ORDER BY c.rowid",
    )
    .bind(space)
    .bind(number)
    .fetch_all(tx)
    .await?;
    let mut all: BTreeMap<String, Vec<Choice>> = BTreeMap::new();
    for (line, part, name, on) in rows {
        let part = Part::named(&part)?;
        all.entry(line).or_default().push(Choice { part, name, on });
    }
    Ok(all)
}

struct StepNow {
    line: Option<String>,
    name: String,
    part_of: Option<String>,
    is_on: bool,
    is_accepted: bool,
    has_begun: bool,
}

/// How far a task is, as far as that fixes a choice.
struct Standing {
    steps: Vec<StepNow>,
    /// Why the task gets no further step any more.
    over: Option<Fixed>,
}

impl Standing {
    async fn read(tx: &mut SqliteConnection, space: &str, task: &str) -> Result<Self> {
        type Row = (Option<String>, String, Option<String>, bool, bool, bool);
        let rows: Vec<Row> = sqlx::query_as(
            "SELECT p.line, p.name, p.part_of, NOT EXISTS (SELECT 1 FROM parts_off o
                WHERE o.space=p.space AND o.phase=p.id),
            EXISTS (SELECT 1 FROM results r WHERE r.space=p.space AND r.phase=p.id
                AND r.decision='accepted' AND r.superseded=0),
            EXISTS (SELECT 1 FROM workers w WHERE w.space=p.space AND w.phase=p.id
                AND w.generation>p.redo_after)
            FROM phases p WHERE p.space=? AND p.task=? ORDER BY p.position",
        )
        .bind(space)
        .bind(task)
        .fetch_all(&mut *tx)
        .await?;
        let steps =
            rows.into_iter().map(
                |(line, name, part_of, is_on, is_accepted, has_begun)| StepNow {
                    line,
                    name,
                    part_of,
                    is_on,
                    is_accepted,
                    has_begun,
                },
            );
        let steps = steps.collect();
        // Not through the result of the whole task. An approval ends that it goes on without its last
        // step, and what was sent or merged before is there all the same.
        let (sent, merged): (bool, bool) = sqlx::query_as(
            "WITH its AS (SELECT r.id FROM results r JOIN phases p ON p.space=r.space AND p.id=r.phase
                WHERE p.space=?1 AND p.task=?2 AND r.decision='accepted' AND r.superseded=0)
            SELECT EXISTS (SELECT 1 FROM sendings s WHERE s.space=?1 AND s.task=?2
                AND s.result IN (SELECT id FROM its) AND NOT (s.state IN ('half','set_aside')
                AND s.branch_there='no' AND s.request_there='no')),
            -- Somebody can have merged the branch in the owner's folder.
            EXISTS (SELECT 1 FROM words w WHERE w.space=?1 AND w.task=?2 AND w.point='merged'
                AND w.reached=1 AND w.result IN (SELECT id FROM its) AND NOT EXISTS (
                    SELECT 1 FROM words n WHERE n.space=w.space AND n.task=w.task AND n.point='merged'
                    AND n.result=w.result AND n.reached=0 AND (n.at,n.id)>(w.at,w.id)))",
        )
        .bind(space)
        .bind(task)
        .fetch_one(&mut *tx)
        .await?;
        let over = match (sent, merged) {
            (true, _) => Some(Fixed::Sent),
            (_, true) => Some(Fixed::Merged),
            _ => None,
        };
        Ok(Self { steps, over })
    }

    /// A choice is for every change of the task, so what fixes it for one fixes it.
    fn of(&self, part: Part, name: &str, on: bool) -> Option<Fixed> {
        let lines: BTreeSet<_> = self.steps.iter().map(|step| &step.line).collect();
        let mut fixed = lines.into_iter().filter_map(|line| {
            // Whoever designed did it before each of them.
            let its = (self.steps.iter()).filter(|step| step.line.is_none() || step.line == *line);
            Self::of_line(&its.collect::<Vec<_>>(), part, name, on)
        });
        let has_it = |step: &StepNow| Self::is_its(step, part, name);
        let over = self.over.filter(|_| !on && self.steps.iter().any(has_it));
        fixed.next().or(over)
    }

    fn is_its(step: &StepNow, part: Part, name: &str) -> bool {
        match part {
            Part::Phase => step.part_of.as_deref() == Some(name),
            Part::Step => step.name == name,
        }
    }

    fn of_line(steps: &[&StepNow], part: Part, name: &str, on: bool) -> Option<Fixed> {
        let is_its = |step: &StepNow| Self::is_its(step, part, name);
        let mut its = steps.iter().enumerate();
        if on {
            let done = its.any(|(_, step)| is_its(step) && step.is_on && step.is_accepted);
            return done.then_some(Fixed::Done);
        }
        // What an agent does later starts from the result of what comes before, so nothing can come in
        // between any more. One that was off can have had work of its own while it was on.
        let begun = |step: &&StepNow| step.is_on && step.has_begun;
        let last = steps.iter().rposition(begun);
        let first = its.find(|(_, step)| is_its(step)).map(|(at, _)| at)?;
        if last.is_some_and(|last| first < last) {
            let has_before = steps[..first].iter().any(|step| step.is_on);
            return Some(match has_before {
                true => Fixed::Passed,
                false => Fixed::PassedFirst,
            });
        }
        None
    }
}

/// The steps that are off, of each task or of one, in order. Also those of a change that the design left
/// out, because they are still off should it come back.
pub(crate) async fn off(
    tx: &mut SqliteConnection,
    space: &str,
    task: Option<&str>,
) -> Result<BTreeMap<String, Vec<OffStep>>> {
    let rows = sqlx::query(
        "SELECT p.task, p.id, p.name, p.part_of, coalesce(p.place,p.position) AS place, p.read_only, p.shares_agent,
        p.line,
        (SELECT coalesce(max(w.generation),0) FROM workers w
            WHERE w.space=p.space AND w.phase=p.id) AS generation
        FROM parts_off o JOIN phases p ON p.space=o.space AND p.id=o.phase
        WHERE o.space=?1 AND (?2 IS NULL OR o.task=?2) ORDER BY p.position",
    )
    .bind(space)
    .bind(task)
    .fetch_all(tx)
    .await?;
    let mut all: BTreeMap<String, Vec<OffStep>> = BTreeMap::new();
    for row in &rows {
        let step = OffStep {
            shares_agent: row.try_get("shares_agent")?,
            id: row.try_get("id")?,
            name: row.try_get("name")?,
            part_of: row.try_get("part_of")?,
            number: row.try_get("place")?,
            line: row.try_get("line")?,
            generation: row.try_get("generation")?,
            read_only: row.try_get("read_only")?,
        };
        all.entry(row.try_get("task")?).or_default().push(step);
    }
    Ok(all)
}

pub(crate) async fn off_in(
    tx: &mut SqliteConnection,
    space: &str,
    task: &str,
) -> Result<Vec<OffStep>> {
    let mut all = off(tx, space, Some(task)).await?;
    Ok(all.remove(task).unwrap_or_default())
}

/// After an approval. What a later step did while one before it was off is not built on that one, so it
/// counts no more once that one is on. Only a later step that is off itself can have done anything, see
/// [`Fixed::Passed`]. And whatever an agent waited for before its step was off starts nothing any more.
pub(crate) async fn came_in(
    tx: &mut SqliteConnection,
    space: &str,
    task: &str,
    was_off: &[OffStep],
) -> Result<()> {
    let still = off_in(tx, space, task).await?;
    let came = (was_off.iter()).filter(|step| still.iter().all(|one| one.id != step.id));
    let came: Vec<_> = came.collect();
    for step in &came {
        ends_waits(tx, space, task, Some(&step.id), SWITCHED_OFF).await?;
    }
    let came: Vec<_> = came.iter().map(|step| &step.id).collect();
    if came.is_empty() {
        return Ok(());
    }
    let later: Vec<String> = sqlx::query_scalar(
        "SELECT p.id FROM phases p WHERE p.space=? AND p.task=? AND EXISTS (SELECT 1 FROM phases c
            WHERE c.space=p.space AND c.task=p.task AND c.line IS p.line AND c.position<p.position
            AND c.id IN (SELECT value FROM json_each(?)))
        AND EXISTS (SELECT 1 FROM workers w WHERE w.space=p.space AND w.phase=p.id
            AND w.generation>p.redo_after)",
    )
    .bind(space)
    .bind(task)
    .bind(json(&came))
    .fetch_all(&mut *tx)
    .await?;
    for phase in &later {
        starts_anew(tx, space, phase).await?;
    }
    Ok(())
}

/// The names of all steps of a workflow, in order. `on` has those that are on.
pub(crate) fn steps<'a>(
    on: impl Iterator<Item = (u32, &'a str)>,
    off: &'a [OffStep],
) -> Vec<&'a str> {
    let mut all: Vec<_> = on
        .chain(off.iter().map(|one| (one.number, &*one.name)))
        .collect();
    all.sort_unstable();
    // The same step of each change.
    all.dedup();
    all.into_iter().map(|(_, name)| name).collect()
}
