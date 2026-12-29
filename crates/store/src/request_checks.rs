//! What Orchard keeps about the checks of a pull request, for each commit that it sent there. They count
//! beside the project's own ones if the owner's yes says so. See [`orchard_core::request_checks`] and
//! decision 012.

use orchard_core::{
    artifact::Look,
    request_checks::{QUIET, Said, Stands, Why, stands},
    tries::{Check, Failed},
};
use sqlx::{Result, SqliteConnection};

use crate::{
    OfKind, Store,
    beforehand::Beforehand,
    draft_rights,
    sendings::{SendingState, sending},
    values::{from_json, json},
    wishes::kept_for_owner,
};

/// How they stand for the commit of a step.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct OfStep {
    pub stands: Stands,
    /// What those that failed said, by name. `None` until Orchard asked.
    why: Option<Vec<(String, String)>>,
}

impl OfStep {
    fn only(stands: Stands) -> Self {
        Self { stands, why: None }
    }

    /// For the tries: puts them beside the project's own checks. If one of those said no already, only
    /// another no is worth waiting for.
    pub fn beside(&self, all: &mut Vec<Check>) {
        let failed = all.iter().any(|check| matches!(check, Check::Failed(_)));
        if !failed || matches!(self.stands, Stands::Failed(_)) {
            all.extend(self.as_checks());
        }
    }

    /// Whatever only the owner can judge has no answer.
    fn as_checks(&self) -> Vec<Check> {
        match (&self.stands, &self.why) {
            (Stands::NotThere | Stands::Passed | Stands::NotRun(_), _) => vec![],
            // What they said goes to the agent, and Orchard still asks for it.
            (Stands::Waits, _) | (Stands::Failed(_), None) => vec![Check::Open],
            (Stands::Asks(_), _) => vec![Check::NoAnswer],
            (Stands::Failed(names), Some(why)) => {
                let one = |name: &str| {
                    let says = why.iter().find(|(of, _)| of == name);
                    Check::Failed(Failed {
                        // A check of the project can have the same name.
                        name: format!("{name} of the pull request"),
                        attempt: 0,
                        output: says.map(|(_, says)| says.clone()).unwrap_or_default(),
                    })
                };
                names.split("; ").map(one).collect()
            }
        }
    }
}

fn kept(said: &Said) -> (&'static str, &str) {
    match said {
        Said::Unknown => ("unknown", ""),
        Said::Running => ("running", ""),
        Said::Failed(names) => ("failed", names),
        Said::Stopped(names) => ("stopped", names),
        Said::NotRun(names) => ("not_run", names),
        Said::Passed => ("passed", ""),
    }
}

/// `None` if the kind says nothing about checks at all.
fn named(said: &str, names: String) -> Option<Said> {
    Some(match said {
        "nothing" => return None,
        "running" => Said::Running,
        "failed" => Said::Failed(names),
        "stopped" => Said::Stopped(names),
        "not_run" => Said::NotRun(names),
        "passed" => Said::Passed,
        _ => Said::Unknown,
    })
}

/// One reading, in the transaction that keeps it. Only a commit that Orchard sent matters here.
pub(crate) async fn read_on(
    tx: &mut SqliteConnection,
    (space, artifact): (&str, &str),
    kind: &OfKind,
    look: &Look,
    now: i64,
) -> Result<()> {
    let said = (kind.checks.as_ref()).map(|checks| checks.said(&look.reading.fields));
    let why = (look.why_failed.as_ref()).filter(|_| matches!(said, Some(Said::Failed(_))));
    let why = why.map(|all| {
        let all = all.iter().map(|one| (&one.name, &one.says));
        json(&all.collect::<Vec<_>>())
    });
    let (said, names) = said.as_ref().map_or(("nothing", ""), kept);
    sqlx::query(
        "INSERT INTO request_checks(space,artifact,version,said,names,since,read_at,why)
        SELECT ?1,?2,?3,?4,?5,?6,?6,?7
        WHERE EXISTS (SELECT 1 FROM sendings WHERE space=?1 AND commit_id=?3)
        ON CONFLICT DO UPDATE SET read_at=?6, since=iif(said=?4 AND names=?5, since, ?6),
            why=iif(said=?4 AND names=?5, coalesce(why, ?7), ?7), said=?4, names=?5",
    )
    .bind(space)
    .bind(artifact)
    .bind(&look.reading.version)
    .bind(said)
    .bind(names)
    .bind(now)
    .bind(why)
    .execute(tx)
    .await?;
    Ok(())
}

/// How they stand for the newest result of this step, by what `one` says. A step before the last one that
/// changes files has nothing to do with them.
pub(crate) async fn of_step(
    tx: &mut SqliteConnection,
    space: &str,
    one: &Beforehand,
    phase: &str,
) -> Result<OfStep> {
    let nothing = OfStep::only(Stands::NotThere);
    let Some((change, _)) = one.change.as_ref().filter(|_| one.request_checks) else {
        return Ok(nothing);
    };
    let found: Option<(String, String, i64, i64)> = sqlx::query_as(
        "SELECT p.task, r.files, CAST(unixepoch(r.at,'subsec')*1000 AS INTEGER),
            CAST(unixepoch('subsec')*1000 AS INTEGER)
        FROM phase_facts f JOIN phases p ON p.space=f.space AND p.id=f.phase
        JOIN results r ON r.space=f.space AND r.phase=f.phase AND r.generation=f.generation
        WHERE f.space=?1 AND f.phase=?2
        AND p.position>=(SELECT position FROM phases WHERE space=?1 AND id=?3)",
    )
    .bind(space)
    .bind(phase)
    .bind(change)
    .fetch_optional(&mut *tx)
    .await?;
    let Some((task, files, handed_in, now)) = found else {
        return Ok(nothing);
    };
    let sent = sending(tx, space, &task).await?;
    let is_there = sent.is_some();
    let Some(sent) = sent.filter(|sent| sent.what.files == files) else {
        let due = draft_rights::due(tx, space, Some(&task)).await?;
        let on_its_way = due.into_iter().find(|(_, of)| *of == files);
        return Ok(OfStep::only(match on_its_way {
            Some((one, _)) => {
                let kept = one.needs.is_some()
                    || kept_for_owner(tx, space, &task, &files).await?.is_some();
                stands_unsent(kept, now - handed_in)
            }
            // Something of the task is there, and these files will not get there by themselves.
            None if is_there => Stands::Asks(Why::NotSent),
            None => Stands::NotThere,
        }));
    };
    let since = now - sent.what.at * 1000;
    let SendingState::Opened { .. } = sent.state else {
        let goes_on = matches!(sent.state, SendingState::Sending)
            || sent.allowed.as_ref().is_some_and(|one| one.goes_on);
        return Ok(OfStep::only(stands_unsent(!goes_on, since)));
    };
    let Some(artifact) = &sent.artifact else {
        // The link follows at once if some kind can read it.
        return Ok(OfStep::only(match since >= QUIET {
            true => Stands::Asks(Why::CannotTell),
            false => Stands::Waits,
        }));
    };
    type Row = (bool, bool, Option<String>, String, i64, Option<String>);
    let (readable, same, said, names, quiet, why): Row = sqlx::query_as(
        "SELECT a.why IS NULL AND a.gone=0 AND a.read_at IS NOT NULL, a.version=?3, c.said,
            coalesce(c.names,''), coalesce(c.read_at-c.since,0), c.why
        FROM artifacts a LEFT JOIN request_checks c ON c.space=a.space AND c.artifact=a.id
            AND c.version=a.version WHERE a.space=?1 AND a.id=?2",
    )
    .bind(space)
    .bind(artifact)
    .bind(&sent.what.commit)
    .fetch_one(&mut *tx)
    .await?;
    if readable && !same && since >= QUIET {
        return Ok(OfStep::only(Stands::Asks(Why::NotSent)));
    }
    let said = match said.filter(|_| readable && same) {
        Some(said) => match named(&said, names) {
            Some(said) => said,
            None => return Ok(OfStep::only(Stands::Asks(Why::CannotTell))),
        },
        None => Said::Unknown,
    };
    Ok(OfStep {
        stands: stands(&said, quiet, since),
        why: why.map(|why| from_json(&why)).transpose()?,
    })
}

/// It is not there yet. `kept` is whether only the owner can send it now.
fn stands_unsent(kept: bool, since: i64) -> Stands {
    match kept || since >= orchard_core::request_checks::LONGEST {
        true => Stands::Asks(Why::NotSent),
        false => Stands::Waits,
    }
}

impl Store {
    /// Whether the next look at this one asks what the checks that failed said. That happens once for each
    /// time that they fail on what Orchard sent last, and only if the yes to the task can send it back.
    pub async fn asks_why(&self, space: &str, artifact: &str) -> Result<bool> {
        sqlx::query_scalar(
            "SELECT EXISTS (SELECT 1 FROM request_checks c
            JOIN artifacts a ON a.space=c.space AND a.id=c.artifact AND a.version=c.version
            JOIN sendings s ON s.space=c.space AND s.artifact=c.artifact AND s.commit_id=c.version
                AND s.later IS NULL
            JOIN beforehand b ON b.space=s.space AND b.task=s.task AND b.request_checks=1 AND b.tries>0
                AND b.ended IS NULL AND b.number=(SELECT max(o.number) FROM beforehand o
                    WHERE o.space=b.space AND o.task=b.task AND o.answers IS NULL)
            WHERE c.space=? AND c.artifact=? AND c.said='failed' AND c.why IS NULL)",
        )
        .bind(space)
        .bind(artifact)
        .fetch_one(&self.0)
        .await
    }
}
