//! Who accepts each phase of a workflow in a project, as the owner set it.

use std::collections::BTreeSet;

use orchard_core::accept::{Misfit, Need, Phase, Who, may_be_set};
use sha2::{Digest, Sha256};
use sqlx::{Error, Result, Row, SqliteConnection, sqlite::SqliteRow};

use crate::{
    Store,
    commands::{Earlier, Refusal, Tap, Tapped, Touches},
    lead_accepts::{Which, to_owner},
    values::{from_json, json},
};

/// What the owner chose for one phase.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Accepts {
    pub phase: String,
    pub who: Who,
    pub needs: Vec<Need>,
}

/// A phase as the workflow has it, with the choice for it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SetPhase {
    pub read_only: bool,
    pub is_review: bool,
    pub designs: bool,
    pub accepts: Accepts,
}

#[derive(Clone, Copy, Debug)]
pub struct SetWhoAccepts<'a> {
    /// Its ID, such as `engineering/build-a-change`.
    pub workflow: &'a str,
    pub fingerprint: &'a str,
    /// The whole of it as JSON, as a task keeps it. The setting is only for tasks with exactly this
    /// one, so nobody gets a softer review by editing a file.
    pub snapshot: &'a str,
    /// All of them, in order.
    pub phases: &'a [SetPhase],
    /// The account of the project's Lead on the screen. The right is only for a Lead on it, because
    /// another account is another tool that sees the project and may judge worse.
    pub lead: Option<&'a str>,
}

/// The newest one of a workflow in a project.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct WhoAcceptsView {
    /// Every setting of a project has a new one. So a right that was given again is another right.
    pub number: i64,
    pub workflow: String,
    pub snapshot: String,
    pub phases: Vec<Accepts>,
    /// The account that a Lead has to work on. `None` if the Lead accepts nothing.
    pub lead: Option<String>,
    pub by: String,
    pub at: String,
    /// When the owner took it back, or gave the project another Lead. It counts only if this is
    /// `None`.
    pub ended_at: Option<String>,
}

/// The newest setting of a workflow as it was on screen.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct SeenSetting {
    pub number: i64,
    /// Ending it keeps the number, so the number alone does not tell.
    pub ended: bool,
}

/// The setting that a phase of a task falls under.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct InForce {
    pub number: i64,
    pub accepts: Accepts,
    /// See [`WhoAcceptsView::lead`].
    pub lead: Option<String>,
}

#[derive(Debug, PartialEq, Eq)]
pub enum SetNow {
    /// Its number.
    Set(i64),
    Misfit(Misfit),
}

type Stored = (String, String, Vec<String>);

fn stored(accepts: &Accepts) -> Stored {
    let needs = accepts.needs.iter().map(|need| need.name().into());
    (
        accepts.phase.clone(),
        accepts.who.name().into(),
        needs.collect(),
    )
}

/// A word that this Orchard does not know is an error, and never the owner's yes to something.
fn read(phases: &str) -> Result<Vec<Accepts>> {
    let unknown = |word: &str| Error::Decode(format!("nobody accepts by {word}").into());
    let phases: Vec<Stored> = from_json(phases)?;
    let phases = phases.into_iter().map(|(phase, who, needs)| {
        let need = |name: &String| Need::named(name).ok_or_else(|| unknown(name));
        Ok(Accepts {
            phase,
            who: Who::named(&who).ok_or_else(|| unknown(&who))?,
            needs: needs.iter().map(need).collect::<Result<_>>()?,
        })
    });
    phases.collect()
}

/// A setting rules out the tick even when its text no longer fits the workflow. Only a
/// matching setting can send a step to the Lead. An empty list means the owner decides all.
pub(crate) async fn at_proposal(
    tx: &mut SqliteConnection,
    space: &str,
    project: &str,
    snapshot: &str,
) -> Result<Option<Vec<String>>> {
    use crate::needs_person::{About, held};
    use orchard_core::needs_person::Action;
    let about = About::Project(project);
    if held(tx, space, Action::Accept, about).await?.is_some() {
        return Ok(Some(vec![]));
    }
    let found: Option<(bool, String)> = sqlx::query_as(
        "SELECT snapshot=?3, phases FROM who_accepts
        WHERE space=?1 AND project=?2 AND ended_at IS NULL
            AND (snapshot=?3 OR workflow=json_extract(?3,'$.workflow.id'))
        ORDER BY snapshot=?3 DESC, number DESC LIMIT 1",
    )
    .bind(space)
    .bind(project)
    .bind(snapshot)
    .fetch_optional(tx)
    .await?;
    match found {
        None => Ok(None),
        Some((false, _)) => Ok(Some(vec![])),
        Some((true, phases)) => Ok(Some(
            read(&phases)?
                .into_iter()
                .filter(|one| one.who == Who::LeadWhenSure)
                .map(|one| one.phase)
                .collect(),
        )),
    }
}

impl WhoAcceptsView {
    fn from(row: &SqliteRow) -> Result<Self> {
        Ok(Self {
            number: row.try_get("number")?,
            workflow: row.try_get("workflow")?,
            snapshot: row.try_get("snapshot")?,
            phases: read(row.try_get("phases")?)?,
            lead: row.try_get("lead_account")?,
            by: row.try_get("set_by")?,
            at: row.try_get("set_at")?,
            ended_at: row.try_get("ended_at")?,
        })
    }
}

async fn agreement(
    tx: &mut SqliteConnection,
    tap: Tap<'_>,
    project: &str,
    workflow: (&str, &str),
    phases: &str,
    lead: Option<&str>,
    was: Option<SeenSetting>,
) -> Result<(String, Option<Earlier>)> {
    let key = |id: serde_json::Value| {
        json(&(
            "who accepts",
            project,
            (id, phases, lead),
            was.map(|was| (was.number, was.ended)),
        ))
    };
    let what = key(serde_json::json!(workflow));
    let touches = Touches::Project(project);
    let earlier = tap.earlier(tx, &what, touches).await?;
    if matches!(earlier, Some(Earlier::Other))
        && let Some(Earlier::Same(about)) = tap
            .earlier(tx, &key(serde_json::json!(workflow.0)), touches)
            .await?
    {
        // Older receipts omit the fingerprint. The tap created the first setting of
        // this workflow after the one on screen, even if that grant has since ended.
        let snapshot: Option<String> = sqlx::query_scalar(
            "SELECT snapshot FROM who_accepts WHERE space=? AND project=? AND workflow=?
             AND number>? ORDER BY number LIMIT 1",
        )
        .bind(tap.space)
        .bind(project)
        .bind(workflow.0)
        .bind(was.map_or(0, |seen| seen.number))
        .fetch_optional(tx)
        .await?;
        if snapshot.is_some_and(|text| format!("{:x}", Sha256::digest(text)) == workflow.1) {
            return Ok((what, Some(Earlier::Same(about))));
        }
    }
    Ok((what, earlier))
}

impl Store {
    /// Compare only the facts sent in the tap, before looking up the current steps.
    pub async fn agreed_before(
        &self,
        tap: Tap<'_>,
        project: &str,
        workflow: (&str, &str),
        choices: &[Accepts],
        lead: Option<&str>,
        was: Option<SeenSetting>,
    ) -> Result<Option<Tapped<SetNow>>> {
        let phases = json(&choices.iter().map(stored).collect::<Vec<_>>());
        let mut tx = self.0.begin().await?;
        let (_, earlier) = agreement(&mut tx, tap, project, workflow, &phases, lead, was).await?;
        Ok(earlier.map(Into::into))
    }

    /// The owner sets who accepts each phase of a workflow. `was` is the newest one on the screen,
    /// also if that had ended. A screen from before it ended brings nothing back. It ends with this,
    /// also for tasks with an older text of the workflow.
    pub async fn set_who_accepts(
        &self,
        tap: Tap<'_>,
        project: &str,
        new: SetWhoAccepts<'_>,
        was: Option<SeenSetting>,
    ) -> Result<Tapped<SetNow>> {
        let phases: Vec<_> = new.phases.iter().map(|one| stored(&one.accepts)).collect();
        let phases = json(&phases);
        let mut tx = self.write().await?;
        let (what, earlier) = agreement(
            &mut tx,
            tap,
            project,
            (new.workflow, new.fingerprint),
            &phases,
            new.lead,
            was,
        )
        .await?;
        if let Some(earlier) = earlier {
            return Ok(earlier.into());
        }
        type Known = (bool, Option<String>, i64);
        let (known, lead, last): Known = sqlx::query_as(
            "SELECT EXISTS (SELECT 1 FROM projects WHERE space=?1 AND id=?2),
            (SELECT lead_account FROM projects WHERE space=?1 AND id=?2),
            (SELECT coalesce(max(number),0) FROM who_accepts WHERE space=?1 AND project=?2)",
        )
        .bind(tap.space)
        .bind(project)
        .fetch_one(&mut *tx)
        .await?;
        if !known || new.phases.is_empty() {
            return Ok(Refusal::Missing.into());
        }
        if !crate::workflow_versions::still_current(
            &mut tx,
            tap.space,
            project,
            new.workflow,
            new.snapshot,
        )
        .await?
        {
            return Ok(Refusal::Outdated.into());
        }
        let rules: Vec<_> = (new.phases.iter())
            .map(|one| Phase {
                read_only: one.read_only,
                is_review: one.is_review,
                designs: one.designs,
                who: one.accepts.who,
                needs: &one.accepts.needs,
            })
            .collect();
        if let Err(misfit) = may_be_set(&rules) {
            return Ok(Tapped::Done(SetNow::Misfit(misfit)));
        }
        let newest: Option<(i64, bool)> = sqlx::query_as(
            "SELECT number, ended_at IS NOT NULL FROM who_accepts
            WHERE space=? AND project=? AND workflow=? ORDER BY number DESC LIMIT 1",
        )
        .bind(tap.space)
        .bind(project)
        .bind(new.workflow)
        .fetch_optional(&mut *tx)
        .await?;
        let newest = newest.map(|(number, ended)| SeenSetting { number, ended });
        let mut choices = new.phases.iter();
        let for_lead = choices.any(|one| one.accepts.who == Who::LeadWhenSure);
        if newest != was || for_lead && lead.as_deref() != new.lead {
            return Ok(Refusal::Outdated.into());
        }
        if for_lead && lead.is_none() {
            return Ok(Refusal::NoLead.into());
        }
        if let Some(SeenSetting { number, .. }) = newest {
            end(&mut tx, tap, project, number).await?;
        }
        let number = last + 1;
        sqlx::query(
            "INSERT INTO who_accepts(space,project,number,workflow,snapshot,phases,lead_account,
                set_by)
            VALUES (?,?,?,?,?,?,?,?)",
        )
        .bind(tap.space)
        .bind(project)
        .bind(number)
        .bind(new.workflow)
        .bind(new.snapshot)
        .bind(&phases)
        .bind(lead.filter(|_| for_lead))
        .bind(tap.owner)
        .execute(&mut *tx)
        .await?;
        // Whatever ends this one, the results come to the owner then and to no check.
        sqlx::query(
            "UPDATE beforehand SET checks_accept=0 WHERE space=? AND checks_accept=1 AND EXISTS
                (SELECT 1 FROM tasks_with_setting c WHERE c.space=beforehand.space
                    AND c.task=beforehand.task)",
        )
        .bind(tap.space)
        .execute(&mut *tx)
        .await?;
        tap.record(&mut tx, &what, project, Some(project)).await?;
        tx.commit().await?;
        Ok(Tapped::Done(SetNow::Set(number)))
    }

    /// The owner takes back these settings, by the numbers on the screen. The owner accepts
    /// everything of these workflows from then on, until another yes says otherwise. What was accepted
    /// before stays.
    pub async fn take_back_who_accepts(
        &self,
        tap: Tap<'_>,
        project: &str,
        numbers: &[i64],
    ) -> Result<Tapped<()>> {
        let numbers: BTreeSet<_> = numbers.iter().copied().collect();
        let what = json(&("take back who accepts", project, &numbers));
        let mut tx = self.write().await?;
        if let Some(earlier) = tap
            .earlier(&mut tx, &what, Touches::Project(project))
            .await?
        {
            return Ok(earlier.into());
        }
        if numbers.is_empty() {
            return Ok(Refusal::Missing.into());
        }
        for number in numbers {
            if !end(&mut tx, tap, project, number).await? {
                return Ok(Refusal::Outdated.into());
            }
        }
        tap.record(&mut tx, &what, project, Some(project)).await?;
        tx.commit().await?;
        Ok(Tapped::Done(()))
    }

    /// The newest setting of each workflow in this project, also one that was taken back.
    pub async fn who_accepts(&self, space: &str, project: &str) -> Result<Vec<WhoAcceptsView>> {
        let mut tx = self.0.begin().await?;
        let rows = sqlx::query(
            "SELECT * FROM who_accepts WHERE (space,project,number) IN
                (SELECT space, project, max(number) FROM who_accepts
                WHERE space=? AND project=? GROUP BY workflow)
            ORDER BY workflow",
        )
        .bind(space)
        .bind(project)
        .fetch_all(&mut *tx)
        .await?;
        rows.iter().map(WhoAcceptsView::from).collect()
    }

    /// Whether the Lead may do anything without a tap besides accepting, such as open a pull request.
    /// `end_with_lead` ends that too.
    pub async fn lead_acts(&self, space: &str, project: &str) -> Result<bool> {
        sqlx::query_scalar(
            "SELECT EXISTS (SELECT 1 FROM action_rules
            WHERE space=? AND project=? AND lead_account IS NOT NULL AND ended_at IS NULL)",
        )
        .bind(space)
        .bind(project)
        .fetch_one(&self.0)
        .await
    }

    /// The setting for this phase, if its task keeps exactly the workflow that the owner saw.
    /// Without one the owner accepts.
    pub async fn accepts(&self, space: &str, phase: &str) -> Result<Option<InForce>> {
        in_force(&mut *self.0.begin().await?, space, phase).await
    }
}

/// The project gets another Lead or none, so what this one could accept ends with it. If the same
/// account is chosen again later, the owner has to give the right again.
pub(crate) async fn end_with_lead(
    tx: &mut SqliteConnection,
    tap: Tap<'_>,
    project: &str,
) -> Result<()> {
    sqlx::query(
        "UPDATE who_accepts SET ended_by=?, ended_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
        WHERE space=? AND project=? AND lead_account IS NOT NULL AND ended_at IS NULL",
    )
    .bind(tap.owner)
    .bind(tap.space)
    .bind(project)
    .execute(&mut *tx)
    .await?;
    sqlx::query(
        "UPDATE action_rules SET ended_by=?, ended_at=CAST(unixepoch('subsec')*1000 AS INTEGER)
        WHERE space=? AND project=? AND lead_account IS NOT NULL AND ended_at IS NULL",
    )
    .bind(tap.owner)
    .bind(tap.space)
    .bind(project)
    .execute(tx)
    .await?;
    Ok(())
}

/// The settings of an account changed, or it is gone.
pub(crate) const OTHER_SETTINGS: &str =
    "The settings of the Lead's account changed, or you took the account away.";

/// The account is gone or has other settings, which can be another provider or bill, or the owner
/// took back their yes to it. So what a Lead on it could accept ends in every project, also if the
/// same account comes back. No tap was about this setting, so none ended it. `why` is for a result
/// that is with such a Lead.
pub(crate) async fn end_with_account(
    tx: &mut SqliteConnection,
    space: &str,
    account: &str,
    why: &str,
) -> Result<()> {
    to_owner(tx, space, Which::OnAccount(account), why).await?;
    sqlx::query(
        "UPDATE who_accepts SET ended_by='Orchard', ended_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
        WHERE space=? AND lead_account=? AND ended_at IS NULL",
    )
    .bind(space)
    .bind(account)
    .execute(&mut *tx)
    .await?;
    sqlx::query(
        "UPDATE action_rules SET ended_by='Orchard',
            ended_at=CAST(unixepoch('subsec')*1000 AS INTEGER)
        WHERE space=? AND lead_account=? AND ended_at IS NULL",
    )
    .bind(space)
    .bind(account)
    .execute(tx)
    .await?;
    Ok(())
}

/// False if it did not count any more.
async fn end(tx: &mut SqliteConnection, tap: Tap<'_>, project: &str, number: i64) -> Result<bool> {
    let ended = sqlx::query(
        "UPDATE who_accepts SET ended_by=?, ended_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
        WHERE space=? AND project=? AND number=? AND ended_at IS NULL",
    )
    .bind(tap.owner)
    .bind(tap.space)
    .bind(project)
    .bind(number)
    .execute(tx)
    .await?;
    Ok(ended.rows_affected() == 1)
}

pub(crate) async fn in_force(
    tx: &mut SqliteConnection,
    space: &str,
    phase: &str,
) -> Result<Option<InForce>> {
    let found: Option<(i64, String, Option<String>, i64)> = sqlx::query_as(
        "SELECT w.number, w.phases, w.lead_account, coalesce(p.place,p.position) FROM phases p
        JOIN counting_settings c ON c.space=p.space AND c.task=p.task
        JOIN who_accepts w ON w.space=p.space AND w.project=p.project AND w.number=c.number
        WHERE p.space=? AND p.id=?",
    )
    .bind(space)
    .bind(phase)
    .fetch_optional(tx)
    .await?;
    let Some((number, phases, lead, place)) = found else {
        return Ok(None);
    };
    let at = usize::try_from(place - 1).map_err(|error| Error::Decode(error.into()))?;
    let accepts = read(&phases)?.into_iter().nth(at);
    Ok(accepts.map(|accepts| InForce {
        number,
        accepts,
        lead,
    }))
}
