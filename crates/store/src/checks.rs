use orchard_core::delivery::CHECK_CHANGED;
use sqlx::{Result, SqliteConnection};

use crate::{
    Store,
    commands::{Refusal, Tap, Tapped, Touches},
    events::HostEvent,
    results::CheckShown,
    values::{PhaseFacts, json, last},
};

/// Only the end of a check's output is kept.
const OUTPUT_BYTES: usize = 16 * 1024;

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum CheckState {
    Waiting,
    Running,
    Pass,
    Fail,
    Cancelled,
    Skipped,
    /// The Host could not find out.
    Unknown,
}

const STATES: [(CheckState, &str); 7] = [
    (CheckState::Waiting, "waiting"),
    (CheckState::Running, "running"),
    (CheckState::Pass, "pass"),
    (CheckState::Fail, "fail"),
    (CheckState::Cancelled, "cancelled"),
    (CheckState::Skipped, "skipped"),
    (CheckState::Unknown, "unknown"),
];

impl CheckState {
    pub(crate) fn name(self) -> &'static str {
        let found = STATES.iter().find(|(known, _)| *known == self);
        found.expect("every state is listed").1
    }

    pub(crate) fn named(name: &str) -> Self {
        let found = STATES.iter().find(|(_, known)| *known == name);
        found.map_or(Self::Unknown, |(state, _)| *state)
    }

    fn is_final(self) -> bool {
        !matches!(self, Self::Waiting | Self::Running)
    }
}

/// One check on one commit of a project.
#[derive(Clone, Copy, Debug)]
pub struct CheckOn<'a> {
    pub space: &'a str,
    pub project: &'a str,
    pub commit: &'a str,
    pub name: &'a str,
}

impl Store {
    /// The Host begins one of the project's checks on a commit that a phase saved. Pass the
    /// number this returns to [`Store::end_check`]. A check that was running starts over.
    ///
    /// `None` means it does not wait or run there. An ended one runs again on the owner's tap.
    pub async fn start_check(&self, check: CheckOn<'_>) -> Result<Option<i64>> {
        let mut tx = self.write().await?;
        let attempt = sqlx::query_scalar(
            "UPDATE checks SET state='running', attempt=attempt+1, output=''
            WHERE space=? AND project=? AND files=? AND name=? AND state IN ('waiting','running')
            RETURNING attempt",
        )
        .bind(check.space)
        .bind(check.project)
        .bind(check.commit)
        .bind(check.name)
        .fetch_optional(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(attempt)
    }

    /// Record how that attempt ended, with the end of its output, and tell the unfinished phases
    /// whose current save it is. False means a later attempt replaced it, or it already ended.
    pub async fn end_check(
        &self,
        check: CheckOn<'_>,
        attempt: i64,
        state: CheckState,
        output: &str,
    ) -> Result<bool> {
        if !state.is_final() {
            return Ok(false);
        }
        let CheckOn {
            space,
            project,
            commit,
            name,
        } = check;
        let mut tx = self.write().await?;
        let ended = sqlx::query(
            "UPDATE checks SET state=?, output=?
            WHERE space=? AND project=? AND files=? AND name=? AND attempt=? AND state='running'",
        )
        .bind(state.name())
        .bind(last(output, OUTPUT_BYTES))
        .bind(space)
        .bind(project)
        .bind(commit)
        .bind(name)
        .bind(attempt)
        .execute(&mut *tx)
        .await?;
        if ended.rows_affected() == 0 {
            return Ok(false);
        }
        // A worker can do nothing about a check that Orchard itself could not run.
        if state != CheckState::Unknown {
            let phases: Vec<String> = sqlx::query_scalar(
                "SELECT phase FROM phase_facts
                WHERE space=? AND project=? AND files=? AND task IS NOT NULL",
            )
            .bind(space)
            .bind(project)
            .bind(commit)
            .fetch_all(&mut *tx)
            .await?;
            for phase in phases {
                let result = HostEvent {
                    artifact: &phase,
                    kind: CHECK_CHANGED,
                    revision: commit,
                    key: name,
                    value: state.name(),
                    ..HostEvent::default()
                };
                result.send(&mut tx, space, &phase).await?;
            }
        }
        tx.commit().await?;
        Ok(true)
    }

    /// The owner asks for every check on the phase's current save again. Nothing passes until
    /// the new attempts end, and an attempt that still runs no longer counts.
    pub async fn rerun_checks(
        &self,
        tap: Tap<'_>,
        phase: &str,
        commit: &str,
        shown: &[CheckShown],
    ) -> Result<Tapped<()>> {
        let mut shown = shown.to_vec();
        shown.sort();
        let named = (shown.iter()).map(|(name, state, attempt)| (name, state.name(), attempt));
        let what = json(&("checks", phase, commit, named.collect::<Vec<_>>()));
        let mut tx = self.write().await?;
        if let Some(earlier) = tap.earlier(&mut tx, &what, Touches::Phase(phase)).await? {
            return Ok(earlier.into());
        }
        let facts = PhaseFacts::read(&mut tx, tap.space, phase).await?;
        let Some(facts) = facts.filter(|facts| facts.task.is_some()) else {
            return Ok(Refusal::Missing.into());
        };
        let mut checks = required_checks(&mut tx, tap.space, &facts.project, commit).await?;
        checks.sort();
        if facts.files.as_deref() != Some(commit) || checks != shown {
            return Ok(Refusal::Outdated.into());
        }
        expect_checks(&mut tx, tap.space, phase, commit).await?;
        sqlx::query(
            "UPDATE checks SET state='waiting', output=''
            WHERE space=? AND project=? AND files=?",
        )
        .bind(tap.space)
        .bind(&facts.project)
        .bind(commit)
        .execute(&mut *tx)
        .await?;
        tap.record(&mut tx, &what, phase, Some(&facts.project))
            .await?;
        tx.commit().await?;
        Ok(Tapped::Done(()))
    }
}

/// Every check of the project has to run on a new save of a task's phase. A commit that was
/// checked before keeps its results.
pub(crate) async fn expect_checks(
    tx: &mut SqliteConnection,
    space: &str,
    phase: &str,
    files: &str,
) -> Result<()> {
    sqlx::query(
        "INSERT INTO checks(space,project,files,name)
        SELECT j.space, j.id, ?, json_extract(c.value,'$[0]')
        FROM phases p JOIN projects j ON j.space=p.space AND j.id=p.project, json_each(j.checks) c
        WHERE p.space=? AND p.id=? AND p.task IS NOT NULL
        ON CONFLICT DO NOTHING",
    )
    .bind(files)
    .bind(space)
    .bind(phase)
    .execute(tx)
    .await?;
    Ok(())
}

/// Every check the project names, with its state on this commit and how often it ran there. A
/// missing one still waits.
pub(crate) async fn required_checks(
    tx: &mut SqliteConnection,
    space: &str,
    project: &str,
    files: &str,
) -> Result<Vec<(String, CheckState, i64)>> {
    let checks: Vec<(String, Option<String>, i64)> = sqlx::query_as(
        "SELECT json_extract(c.value,'$[0]') AS name, k.state, coalesce(k.attempt,0)
        FROM projects j, json_each(j.checks) c LEFT JOIN checks k ON k.space=j.space
            AND k.project=j.id AND k.files=? AND k.name=json_extract(c.value,'$[0]')
        WHERE j.space=? AND j.id=? ORDER BY name",
    )
    .bind(files)
    .bind(space)
    .bind(project)
    .fetch_all(tx)
    .await?;
    let checks = checks.into_iter();
    Ok(checks
        .map(|(name, state, attempt)| {
            let state = state.map_or(CheckState::Waiting, |state| CheckState::named(&state));
            (name, state, attempt)
        })
        .collect())
}
