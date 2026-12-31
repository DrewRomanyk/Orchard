use orchard_core::delivery::CHECK_CHANGED;
use serde::{Deserialize, Serialize};
use sqlx::{Result, SqliteConnection};

use crate::{
    Store,
    commands::{Refusal, Tap, Tapped, Touches},
    events::HostEvent,
    results::CheckShown,
    values::{PhaseFacts, from_json, json, last},
};

/// Only the end of a check's output is kept.
pub const OUTPUT_BYTES: usize = 16 * 1024;

/// One of a project's checks, as the owner wrote it.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(from = "Item", into = "Item")]
pub struct ProjectCheck {
    pub name: String,
    /// Program and arguments. Never a shell string.
    pub command: Vec<String>,
    /// It may reach this computer's own network, and with it every program that listens there.
    pub loopback: bool,
}

/// How a check is stored. The short form is the one from before a check could have a network, so
/// equal checks have equal texts.
#[derive(Serialize, Deserialize)]
#[serde(untagged)]
enum Item {
    Closed(String, Vec<String>),
    Loopback(String, Vec<String>, bool),
}

impl From<Item> for ProjectCheck {
    fn from(item: Item) -> Self {
        let (name, command, loopback) = match item {
            Item::Closed(name, command) => (name, command, false),
            Item::Loopback(name, command, loopback) => (name, command, loopback),
        };
        Self {
            name,
            command,
            loopback,
        }
    }
}

impl From<ProjectCheck> for Item {
    fn from(check: ProjectCheck) -> Self {
        match check.loopback {
            false => Self::Closed(check.name, check.command),
            true => Self::Loopback(check.name, check.command, true),
        }
    }
}

/// A check without any network.
impl From<(String, Vec<String>)> for ProjectCheck {
    fn from((name, command): (String, Vec<String>)) -> Self {
        Item::Closed(name, command).into()
    }
}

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
    pub fn name(self) -> &'static str {
        let found = STATES.iter().find(|(known, _)| *known == self);
        found.expect("every state is listed").1
    }

    pub fn named(name: &str) -> Self {
        let found = STATES.iter().find(|(_, known)| *known == name);
        found.map_or(Self::Unknown, |(state, _)| *state)
    }

    fn is_final(self) -> bool {
        !matches!(self, Self::Waiting | Self::Running)
    }
}

/// Whether the row `s` of `check_states` lets its check start: the check counts for its task, that task is
/// in use, and so is the project. A phase that only shares the commit never starts the check of another one.
macro_rules! may_start {
    () => {
        "s.counts AND NOT EXISTS (SELECT 1 FROM drops d WHERE d.space=s.space AND d.task=s.task
            AND d.taken_up IS NULL)
        AND s.project NOT IN (SELECT project FROM archived_projects a WHERE a.space=s.space)"
    };
}
pub(crate) use may_start;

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
    /// `phase` is whose name it runs under. `None` means that it does not wait or run there, or that it may
    /// not start for this phase any more, such as after its task was dropped. An ended one runs again on
    /// the owner's tap.
    pub async fn start_check(&self, check: CheckOn<'_>, phase: &str) -> Result<Option<i64>> {
        let mut tx = self.write().await?;
        let attempt = sqlx::query_scalar(concat!(
            "UPDATE checks SET state='running', attempt=attempt+1, output=''
            WHERE space=? AND project=? AND files=? AND name=? AND state IN ('waiting','running')
            AND EXISTS (SELECT 1 FROM check_states s WHERE s.space=checks.space
                AND s.project=checks.project AND s.files=checks.files AND s.name=checks.name
                AND s.phase=? AND ",
            may_start!(),
            ") RETURNING attempt"
        ))
        .bind(check.space)
        .bind(check.project)
        .bind(check.commit)
        .bind(check.name)
        .bind(phase)
        .fetch_optional(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(attempt)
    }

    /// What this attempt runs. `None` once a newer one replaced it.
    pub async fn command_of(
        &self,
        check: CheckOn<'_>,
        attempt: i64,
    ) -> Result<Option<ProjectCheck>> {
        // Without a record, the project's checks never changed.
        let item: Option<String> = sqlx::query_scalar(
            "SELECT coalesce(m.item, c.value) FROM checks k
            JOIN projects j ON j.space=k.space AND j.id=k.project
            LEFT JOIN check_commands m USING(space,project,files,name)
            LEFT JOIN json_each(j.checks) c ON json_extract(c.value,'$[0]')=k.name
            WHERE k.space=? AND k.project=? AND k.files=? AND k.name=? AND k.attempt=?
            AND k.state='running' AND coalesce(m.item, c.value) IS NOT NULL",
        )
        .bind(check.space)
        .bind(check.project)
        .bind(check.commit)
        .bind(check.name)
        .bind(attempt)
        .fetch_optional(&self.0)
        .await?;
        item.as_deref().map(from_json).transpose()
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
                "SELECT phase FROM check_states
                WHERE space=? AND project=? AND files=? AND name=? AND counts",
            )
            .bind(space)
            .bind(project)
            .bind(commit)
            .bind(name)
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
    /// the new attempts end, and an attempt that still runs no longer counts. An accepted phase
    /// that keeps the results of an older list has to be reopened first.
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
        let Some(facts) = facts.filter(|facts| facts.is_for.task().is_some()) else {
            return Ok(Refusal::Missing.into());
        };
        let kept: bool = sqlx::query_scalar(
            "SELECT EXISTS (SELECT 1 FROM results r JOIN result_checks k
                ON k.space=r.space AND k.result=r.id
            WHERE r.space=? AND r.phase=? AND r.decision='accepted' AND r.superseded=0)",
        )
        .bind(tap.space)
        .bind(phase)
        .fetch_one(&mut *tx)
        .await?;
        if kept {
            return Ok(Refusal::PhaseDone.into());
        }
        let mut checks = required_checks(&mut tx, tap.space, phase, commit).await?;
        checks.sort();
        if facts.files.as_deref() != Some(commit) || checks != shown {
            return Ok(Refusal::Outdated.into());
        }
        expect_checks(&mut tx, tap.space, phase, commit).await?;
        sqlx::query(
            "UPDATE checks SET state='waiting', output=''
            WHERE space=?1 AND project=?2 AND files=?3 AND name IN
            (SELECT name FROM check_states WHERE space=?1 AND phase=?4)",
        )
        .bind(tap.space)
        .bind(facts.is_for.project())
        .bind(commit)
        .bind(phase)
        .execute(&mut *tx)
        .await?;
        tap.record(&mut tx, &what, phase, facts.is_for.project())
            .await?;
        tx.commit().await?;
        Ok(Tapped::Done(()))
    }
}

/// Every check that counts for the phase's task has to run on this current save of it. A commit that
/// was checked before keeps its results, except from a check that is another command now.
pub(crate) async fn expect_checks(
    tx: &mut SqliteConnection,
    space: &str,
    phase: &str,
    files: &str,
) -> Result<()> {
    // Another list ran here under the same names, so its results go. Those that were accepted stay.
    let changed: Option<String> = sqlx::query_scalar(
        "SELECT project FROM check_states s JOIN check_commands m USING(space,project,files,name)
        WHERE space=? AND s.phase=? AND files=? AND s.item<>m.item LIMIT 1",
    )
    .bind(space)
    .bind(phase)
    .bind(files)
    .fetch_optional(&mut *tx)
    .await?;
    if let Some(project) = changed {
        keep_accepted(tx, space, &project, "", files).await?;
    }
    let steps = [
        "INSERT INTO checks(space,project,files,name)
        SELECT space, project, files, name FROM check_states
        WHERE space=?1 AND phase=?2 AND files=?3 ON CONFLICT DO NOTHING",
        "UPDATE checks SET state='waiting', output='' WHERE space=?1 AND files=?3
        AND EXISTS (SELECT 1 FROM check_states s
            JOIN check_commands m USING(space,project,files,name)
            WHERE space=?1 AND s.phase=?2 AND files=?3 AND project=checks.project
            AND name=checks.name AND s.item<>m.item)",
        "INSERT INTO check_commands(space,project,files,name,item)
        SELECT space, project, files, name, item FROM check_states
        WHERE space=?1 AND phase=?2 AND files=?3
        ON CONFLICT DO UPDATE SET item=excluded.item",
    ];
    for step in steps {
        sqlx::query(step)
            .bind(space)
            .bind(phase)
            .bind(files)
            .execute(&mut *tx)
            .await?;
    }
    Ok(())
}

/// Every check that counts for the phase, with its state on this commit and how often it ran
/// there. None if the commit is not the phase's current save.
pub(crate) async fn required_checks(
    tx: &mut SqliteConnection,
    space: &str,
    phase: &str,
    files: &str,
) -> Result<Vec<CheckShown>> {
    let checks: Vec<(String, String, i64)> = sqlx::query_as(
        "SELECT name, state, attempt FROM check_states WHERE space=? AND phase=? AND files=?
        ORDER BY name",
    )
    .bind(space)
    .bind(phase)
    .bind(files)
    .fetch_all(tx)
    .await?;
    let checks = checks.into_iter();
    Ok(checks
        .map(|(name, state, attempt)| (name, CheckState::named(&state), attempt))
        .collect())
}

/// Keeps how the checks of accepted results stand, for those of this task and those on this commit.
/// Another list of checks then changes nothing about them. One that did not end by then never will
/// for this result, so it is kept as cancelled.
pub(crate) async fn keep_accepted(
    tx: &mut SqliteConnection,
    space: &str,
    project: &str,
    task: &str,
    files: &str,
) -> Result<()> {
    sqlx::query(
        "INSERT INTO result_checks(space,result,checks)
        SELECT r.space, r.id, (SELECT json_group_array(json_array(name,
                iif(state IN ('waiting','running'),'cancelled',state),attempt,output))
            FROM (SELECT * FROM check_states s WHERE s.space=r.space AND s.phase=r.phase
                AND s.files=r.files ORDER BY place))
        FROM results r JOIN phases p ON p.space=r.space AND p.id=r.phase
        WHERE r.space=? AND p.project=? AND (p.task=? OR r.files=?)
        AND r.decision='accepted' AND r.superseded=0
        AND NOT EXISTS (SELECT 1 FROM result_checks k WHERE k.space=r.space AND k.result=r.id)",
    )
    .bind(space)
    .bind(project)
    .bind(task)
    .bind(files)
    .execute(tx)
    .await?;
    Ok(())
}
