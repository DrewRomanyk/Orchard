//! What a review found, what the owner chose for each finding, and what the agent whose work was reviewed
//! says became of it. No word of either agent decides anything here.

use std::collections::{BTreeMap, BTreeSet};

use orchard_core::review::{Scope, Word};
use sqlx::{Result, Row, SqliteConnection, sqlite::SqliteRow};

use crate::{
    requests::GoesOn,
    results::Finding,
    values::{from_json, json},
};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum FindingBecame {
    Repaired,
    /// The agent decided against it.
    NotFollowed,
    /// It only answered what the owner asked, so the finding is as open as before.
    Answered,
}

/// What the agent whose work was reviewed says about one finding, with what it handed in then.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct FindingAnswer {
    /// The result of the review.
    pub review: String,
    /// From 1, the heaviest first.
    pub finding: i64,
    pub became: FindingBecame,
    /// Where it is repaired, why it is not, or the answer.
    pub why: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum FindingChoice {
    Follow,
    SetAside,
    /// It comes with a question.
    Ask,
}

/// What the owner chose for one finding, with their own words to it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct FindingChosen {
    pub finding: i64,
    pub choice: FindingChoice,
    pub words: String,
}

/// What the owner sends to the agent that made the change, and whether it goes on with the same tap.
#[derive(Clone, Copy, Debug, Default)]
pub struct Sends<'a> {
    /// The result of the review, and each finding that they chose something for.
    pub findings: Option<(&'a str, &'a [FindingChosen])>,
    pub goes_on: Option<GoesOn<'a>>,
}

/// The newest review of a change by one step, also after the work went on. It counts for exactly its
/// commit, and only while its step still has it as a result. One that went back to its reviewer is none.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ChangeReview {
    pub phase: String,
    /// The last step before it that makes a change. Only its agent can repair what was found.
    pub of: Option<String>,
    /// The ID of its result.
    pub result: String,
    pub commit: String,
    /// The account of the reviewer.
    pub by: String,
    pub generation: i64,
    pub at: String,
    pub word: Option<Word>,
    pub scope: Scope,
    /// The parts of the change that it says are outside the approved design.
    pub outside: Vec<String>,
    pub summary: String,
    /// What it could not check.
    pub gaps: Vec<String>,
    /// The heaviest first.
    pub findings: Vec<ReviewedFinding>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ReviewedFinding {
    pub found: Finding,
    /// What the owner chose last.
    pub chosen: Option<FindingChosen>,
    /// What the agent of the change said since they sent it last, and the commit that it handed in with
    /// that. `None` is open.
    pub answer: Option<(FindingAnswer, String)>,
}

/// What an answer comes with.
#[derive(Clone, Copy)]
pub(crate) enum With<'a> {
    /// A revision of the design.
    Design(i64),
    /// A result.
    Change(&'a str),
}

impl FindingBecame {
    pub(crate) fn repaired(self) -> Option<bool> {
        match self {
            Self::Repaired => Some(true),
            Self::NotFollowed => Some(false),
            Self::Answered => None,
        }
    }

    pub(crate) fn from(repaired: Option<bool>) -> Self {
        match repaired {
            Some(true) => Self::Repaired,
            Some(false) => Self::NotFollowed,
            None => Self::Answered,
        }
    }
}

impl FindingChoice {
    fn name(self) -> &'static str {
        match self {
            Self::Follow => "follow",
            Self::SetAside => "set_aside",
            Self::Ask => "ask",
        }
    }

    fn named(name: &str) -> Option<Self> {
        [Self::Follow, Self::SetAside, Self::Ask]
            .into_iter()
            .find(|one| one.name() == name)
    }
}

impl Sends<'_> {
    /// What the tap says beside the rest, so that the same one says one thing only.
    pub(crate) fn told(&self, what: String) -> String {
        let what = match self.findings {
            None => what,
            Some((review, all)) => {
                let all = all.iter();
                let all = all.map(|one| (one.finding, one.choice.name(), one.words.trim()));
                what + &json(&("findings", review, all.collect::<Vec<_>>()))
            }
        };
        match self.goes_on {
            None => what,
            Some(on) => on.told(&what),
        }
    }
}

/// Everybody counts them like this, so a number always means the same finding.
pub(crate) fn in_order(findings: &str) -> Result<Vec<Finding>> {
    let mut findings: Vec<Finding> = from_json(findings)?;
    findings.sort_by_key(|one| one.weight);
    Ok(findings)
}

/// Which of these names no finding that this one may answer, or one twice, counted from 0. For a design
/// that is any review of the task's designs. For a change it is only what was sent to `changes`, the step
/// that answers, and was not set aside since.
pub(crate) async fn unknown(
    tx: &mut SqliteConnection,
    (space, task): (&str, &str),
    changes: Option<&str>,
    answered: &[FindingAnswer],
) -> Result<Option<usize>> {
    if answered.is_empty() {
        return Ok(None);
    }
    let known: Vec<(String, i64)> = sqlx::query_as(
        "SELECT r.id, f.key+1 FROM design_reviews v JOIN results r
            ON r.space=v.space AND r.phase=v.phase AND r.generation=v.generation,
            json_each(r.findings) f
        WHERE ?3 IS NULL AND v.space=?1 AND v.task=?2
        UNION SELECT c.review, c.finding FROM finding_choices c
            JOIN results a ON a.space=c.space AND a.id=c.after
        WHERE c.space=?1 AND a.phase=?3 AND c.choice<>'set_aside'
        AND NOT EXISTS (SELECT 1 FROM finding_choices l
            JOIN results o ON o.space=l.space AND o.id=l.after
            WHERE l.space=c.space AND l.review=c.review AND l.finding=c.finding AND o.rowid>a.rowid
            AND l.choice='set_aside')",
    )
    .bind(space)
    .bind(task)
    .bind(changes)
    .fetch_all(tx)
    .await?;
    let known: BTreeSet<_> = known.iter().map(|(id, at)| (id.as_str(), *at)).collect();
    let mut named = BTreeSet::new();
    Ok(answered.iter().position(|one| {
        let which = (one.review.as_str(), one.finding);
        !known.contains(&which) || !named.insert(which)
    }))
}

pub(crate) async fn answer(
    tx: &mut SqliteConnection,
    (space, task): (&str, &str),
    with: With<'_>,
    answered: &[FindingAnswer],
) -> Result<()> {
    let (revision, result) = match with {
        With::Design(revision) => (Some(revision), None),
        With::Change(result) => (None, Some(result)),
    };
    for one in answered {
        // What it handed in can be the same as before, and then it says this anew.
        sqlx::query(
            "INSERT INTO finding_answers(space,review,finding,task,revision,result,repaired,why)
            VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(space,review,finding,revision) DO UPDATE SET
            repaired=excluded.repaired, why=excluded.why",
        )
        .bind(space)
        .bind(&one.review)
        .bind(one.finding)
        .bind(task)
        .bind(revision)
        .bind(result)
        .bind(one.became.repaired())
        .bind(&one.why)
        .execute(&mut *tx)
        .await?;
    }
    Ok(())
}

/// The newest review of each step that reviews what others of this task made. The review of somebody
/// else's pull request is the work of its task and no such step.
pub(crate) async fn of_change(
    tx: &mut SqliteConnection,
    space: &str,
    task: &str,
) -> Result<Vec<ChangeReview>> {
    let rows = sqlx::query(
        "SELECT r.id, r.phase, r.files, n.account, r.generation, r.at, r.review, r.outside, r.summary,
            r.gaps, r.findings, (SELECT c.id FROM phases c WHERE c.space=p.space AND c.task=p.task
                AND c.position<p.position AND c.read_only=0
                AND NOT EXISTS (SELECT 1 FROM steps_off x WHERE x.space=c.space AND x.phase=c.id)
                ORDER BY c.position DESC LIMIT 1) made
        FROM results r JOIN phases p ON p.space=r.space AND p.id=r.phase
        JOIN runs n ON n.space=r.space AND n.phase=r.phase AND n.generation=r.generation
        WHERE p.space=?1 AND p.task=?2 AND p.review=1 AND p.designs=0
        AND NOT EXISTS (SELECT 1 FROM reviews v WHERE v.space=p.space AND v.task=p.task)
        -- After the owner sent the newest one back there is none, and no older one takes its place.
        AND r.rowid=(SELECT max(o.rowid) FROM results o WHERE o.space=r.space AND o.phase=r.phase)
        AND r.decision IS NOT 'sent_back'
        ORDER BY p.position",
    )
    .bind(space)
    .bind(task)
    .fetch_all(&mut *tx)
    .await?;
    let mut all = Vec::with_capacity(rows.len());
    for row in &rows {
        let result: String = row.try_get("id")?;
        let mut chosen = chosen(tx, space, &result).await?;
        let mut said = said(tx, space, &result).await?;
        let outside = outside(row)?;
        let findings = in_order(row.try_get("findings")?)?.into_iter().zip(1..);
        let findings = findings.map(|(found, at)| ReviewedFinding {
            found,
            chosen: chosen.remove(&at),
            answer: said.remove(&at),
        });
        all.push(ChangeReview {
            findings: findings.collect(),
            phase: row.try_get("phase")?,
            of: row.try_get("made")?,
            commit: row.try_get("files")?,
            by: row.try_get("account")?,
            generation: row.try_get("generation")?,
            at: row.try_get("at")?,
            word: row
                .try_get::<Option<&str>, _>("review")?
                .and_then(Word::named),
            scope: Scope::of(outside.as_deref()),
            outside: outside.unwrap_or_default(),
            summary: row.try_get("summary")?,
            gaps: from_json(row.try_get("gaps")?)?,
            result,
        });
    }
    Ok(all)
}

/// The parts of a change that its review says are outside the approved design. `None` if it did not say.
pub(crate) fn outside(row: &SqliteRow) -> Result<Option<Vec<String>>> {
    let outside: Option<&str> = row.try_get("outside")?;
    outside.map(from_json).transpose()
}

/// What the owner chose, by the number of the finding. What Orchard sent by itself is no choice of theirs.
async fn chosen(
    tx: &mut SqliteConnection,
    space: &str,
    review: &str,
) -> Result<BTreeMap<i64, FindingChosen>> {
    let rows: Vec<(i64, String, String)> = sqlx::query_as(
        "SELECT c.finding, c.choice, c.words FROM finding_choices c
        JOIN results r ON r.space=c.space AND r.id=c.after
        WHERE c.space=? AND c.review=? AND c.by='owner' ORDER BY r.rowid",
    )
    .bind(space)
    .bind(review)
    .fetch_all(tx)
    .await?;
    let all = rows.into_iter().filter_map(|(finding, choice, words)| {
        let choice = FindingChoice::named(&choice)?;
        Some((
            finding,
            FindingChosen {
                finding,
                choice,
                words,
            },
        ))
    });
    Ok(all.collect())
}

/// The same for the answers, each with the commit that it came with.
async fn said(
    tx: &mut SqliteConnection,
    space: &str,
    review: &str,
) -> Result<BTreeMap<i64, (FindingAnswer, String)>> {
    let rows: Vec<(i64, Option<bool>, String, String)> = sqlx::query_as(
        "SELECT a.finding, a.repaired, a.why, r.files FROM finding_answers a
        JOIN results r ON r.space=a.space AND r.id=a.result
        WHERE a.space=?1 AND a.review=?2 AND r.rowid>(SELECT max(o.rowid) FROM finding_choices c
            JOIN results o ON o.space=c.space AND o.id=c.after
            WHERE c.space=a.space AND c.review=a.review AND c.finding=a.finding
            AND c.choice<>'set_aside')
        ORDER BY r.rowid",
    )
    .bind(space)
    .bind(review)
    .fetch_all(tx)
    .await?;
    let all = rows.into_iter().map(|(finding, repaired, why, commit)| {
        let one = FindingAnswer {
            review: review.into(),
            finding,
            became: FindingBecame::from(repaired),
            why,
        };
        (finding, (one, commit))
    });
    Ok(all.collect())
}

/// Keeps what the owner chose with the tap that sends it to `phase`, whose result is `after`. False, and
/// nothing is kept, if this is not the newest review of what that phase made, or if it has no such finding.
pub(crate) async fn choose(
    tx: &mut SqliteConnection,
    space: &str,
    (task, phase, after): (&str, &str, &str),
    (review, all): (&str, &[FindingChosen]),
) -> Result<bool> {
    let reviews = of_change(tx, space, task).await?;
    let Some(newest) = reviews.iter().find(|one| one.result == review) else {
        return Ok(false);
    };
    let mut named = BTreeSet::new();
    let fits = |one: &FindingChosen| {
        (1..=newest.findings.len() as i64).contains(&one.finding)
            && named.insert(one.finding)
            && (one.choice != FindingChoice::Ask || !one.words.trim().is_empty())
    };
    if newest.of.as_deref() != Some(phase) || !all.iter().all(fits) {
        return Ok(false);
    }
    for one in all {
        sqlx::query(
            "INSERT INTO finding_choices(space,review,finding,after,by,choice,words)
            VALUES (?,?,?,?,'owner',?,?)",
        )
        .bind(space)
        .bind(review)
        .bind(one.finding)
        .bind(after)
        .bind(one.choice.name())
        .bind(one.words.trim())
        .execute(&mut *tx)
        .await?;
    }
    Ok(true)
}
