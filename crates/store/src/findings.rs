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
    /// Even a clear review has its own entry, with no choices.
    pub others: &'a [(String, Vec<FindingChosen>)],
    /// The approval whose shared try the owner saw.
    pub round: Option<i64>,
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
    /// The whole approved group in workflow order. An absent word makes the round incomplete.
    pub reviewers: Vec<String>,
    pub complete: bool,
    pub round: Option<i64>,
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
        let mut what = what;
        if !self.others.is_empty() || self.round.is_some() {
            what += &json(&("round", self.round));
            for (review, all) in self.others {
                let all = all
                    .iter()
                    .map(|one| (one.finding, one.choice.name(), one.words.trim()));
                what += &json(&(review, all.collect::<Vec<_>>()));
            }
        }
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
        sqlx::query(
            "INSERT INTO finding_answers(space,review,finding,task,revision,result,repaired,why)
            VALUES (?,?,?,?,?,?,?,?)",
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

pub(crate) struct Member {
    pub phase: String,
    pub result: Option<String>,
    pub word: Option<Word>,
}

/// Never fall back to an older word if a reviewer is working again, was sent back or lost its result.
pub(crate) async fn group_at(
    tx: &mut SqliteConnection,
    space: &str,
    phase: &str,
    commit: &str,
) -> Result<Vec<Member>> {
    let rows = sqlx::query(
        "SELECT p.id, r.id AS result, r.review
        FROM phases a JOIN phases p ON p.space=a.space AND p.task=a.task AND p.line IS a.line AND p.part_of=a.part_of
        JOIN phase_facts f ON f.space=p.space AND f.phase=p.id
        LEFT JOIN results r ON r.space=p.space AND r.phase=p.id AND r.files=?3 AND f.base=?3
            AND (r.publication=f.publication OR r.decision='accepted')
            AND r.generation=f.generation AND f.active=0
            AND r.superseded=0 AND r.decision IS NOT 'sent_back' AND r.review IS NOT NULL
            AND r.rowid=(SELECT max(o.rowid) FROM results o WHERE o.space=p.space AND o.phase=p.id)
        WHERE a.space=?1 AND a.id=?2 AND a.parallel=1 AND p.parallel=1
        ORDER BY p.position",
    )
    .bind(space)
    .bind(phase)
    .bind(commit)
    .fetch_all(tx)
    .await?;
    rows.into_iter()
        .map(|row| {
            Ok(Member {
                phase: row.try_get("id")?,
                result: row.try_get("result")?,
                word: row
                    .try_get::<Option<&str>, _>("review")?
                    .and_then(Word::named),
            })
        })
        .collect()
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
            r.gaps, r.findings, p.parallel, (SELECT c.id FROM phases c WHERE c.space=p.space AND c.task=p.task
                AND c.line IS p.line AND c.position<p.position AND c.read_only=0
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
        let phase = row.try_get::<String, _>("phase")?;
        let group = if row.try_get::<bool, _>("parallel")? {
            group_at(tx, space, &phase, row.try_get("files")?).await?
        } else {
            vec![]
        };
        let complete = group.iter().all(|one| one.result.is_some())
            && (group.is_empty() || group.iter().any(|one| one.result.as_ref() == Some(&result)));
        let round = if !group.is_empty() && complete {
            let approvals = crate::beforehand::read(tx, space, Some(task)).await?;
            approvals
                .get(task)
                .filter(|yes| {
                    yes.ended.is_none()
                        && group.iter().all(|one| {
                            yes.begun.iter().any(|step| {
                                step.id == one.phase && !step.unidentified && step.used < yes.tries
                            })
                        })
                })
                .map(|yes| yes.number)
        } else {
            None
        };
        all.push(ChangeReview {
            complete,
            round,
            reviewers: group.into_iter().map(|one| one.phase).collect(),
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
    sends: Sends<'_>,
) -> Result<bool> {
    let Some((review, first)) = sends.findings else {
        return Ok(sends.others.is_empty() && sends.round.is_none());
    };
    let reviews = of_change(tx, space, task).await?;
    let Some(anchor) = reviews.iter().find(|one| one.result == review) else {
        return Ok(false);
    };
    let mut members: BTreeSet<&str> = anchor.reviewers.iter().map(String::as_str).collect();
    if members.is_empty() {
        members.insert(&anchor.phase);
    } else {
        let current: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM results WHERE space=? AND id=? AND files=? AND superseded=0 AND decision='accepted')")
            .bind(space).bind(after).bind(&anchor.commit).fetch_one(&mut *tx).await?;
        if !current || !anchor.complete || anchor.round != sends.round {
            return Ok(false);
        }
    }
    let others = sends
        .others
        .iter()
        .map(|(id, all)| (id.as_str(), all.as_slice()));
    for (review, all) in std::iter::once((review, first)).chain(others) {
        let Some(newest) = reviews.iter().find(|one| one.result == review) else {
            return Ok(false);
        };
        if !members.remove(newest.phase.as_str())
            || newest.commit != anchor.commit
            || !newest.complete
            || !choose_one(tx, space, phase, after, newest, all).await?
        {
            return Ok(false);
        }
    }
    if !members.is_empty() {
        return Ok(false);
    }
    if let Some(number) = sends.round {
        if anchor.reviewers.is_empty() {
            return Ok(false);
        }
        sqlx::query(
            "UPDATE beforehand_phases SET review_rounds=review_rounds+1 WHERE space=? AND number=? AND phase=?",
        )
        .bind(space)
        .bind(number)
        .bind(&anchor.phase)
        .execute(&mut *tx)
        .await?;
        for id in &anchor.reviewers {
            let changed = sqlx::query("UPDATE beforehand_phases SET follows=(SELECT max(generation) FROM workers WHERE space=?1 AND phase=?2)
                WHERE space=?1 AND phase=?2 AND number=?3 AND retired=0 AND unidentified=0")
                .bind(space).bind(id).bind(number).execute(&mut *tx).await?;
            if changed.rows_affected() != 1 {
                return Ok(false);
            }
        }
    }
    Ok(true)
}

async fn choose_one(
    tx: &mut SqliteConnection,
    space: &str,
    phase: &str,
    after: &str,
    newest: &ChangeReview,
    all: &[FindingChosen],
) -> Result<bool> {
    let review = &newest.result;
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
