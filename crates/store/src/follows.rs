//! A follow has no link, delivery, action, run or deadline of its own.
use orchard_core::{
    artifact::Look,
    follow::{Decision, Evidence, decide},
};
use serde::{Deserialize, Serialize};
use sqlx::{Result, Row, SqliteConnection, sqlite::SqliteRow};

use crate::{
    Store, Worker, artifact_links,
    board::{New, settle, tick},
    commands::{Refusal, Tap, Tapped, Touches},
    overrides,
    runs::{Of, cut_off},
    values::{from_json, json},
};

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Choices {
    pub revision: i64,
    pub general: Option<Vec<String>>,
    pub workflow: Option<Vec<String>>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Terms {
    pub artifact_type: String,
    pub digest: String,
    pub allowed: i64,
    pub settings: Option<i64>,
    pub workflow: String,
    pub link: String,
    pub place: String,
    pub interval: i64,
}

#[derive(Debug)]
pub struct Begin {
    pub terms: Terms,
    pub subject: String,
    pub account: String,
    pub endings: Vec<String>,
    pub revision: i64,
    pub first: Evidence,
    pub read: Box<Look>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Follow {
    pub task: String,
    pub project: String,
    pub terms: Terms,
    pub subject: String,
    pub account: String,
    pub endings: Vec<String>,
    pub generation: i64,
    pub due: i64,
    pub status: String,
    pub outcome: Option<String>,
    pub ended: Option<i64>,
    trusted: Evidence,
    pending: Option<Evidence>,
}

pub enum Answer {
    Read(Evidence, Box<Look>),
    Gone(String),
    Unknown,
    Expired,
}

fn save(e: &Evidence) -> String {
    json(&(&e.state, &e.version, e.opening, e.changed))
}

fn evidence(data: &str) -> Result<Evidence> {
    let (state, version, opening, changed) = from_json(data)?;
    Ok(Evidence {
        state,
        version,
        opening,
        changed,
    })
}

pub(crate) async fn for_task(
    tx: &mut SqliteConnection,
    space: &str,
    task: &str,
) -> Result<Option<Follow>> {
    sqlx::query("SELECT * FROM task_follows WHERE space=? AND task=?")
        .bind(space)
        .bind(task)
        .fetch_optional(tx)
        .await?
        .map(follow)
        .transpose()
}

fn follow(row: SqliteRow) -> Result<Follow> {
    Ok(Follow {
        task: row.try_get("task")?,
        project: row.try_get("project")?,
        terms: from_json(row.try_get("terms")?)?,
        subject: row.try_get("subject")?,
        account: row.try_get("account")?,
        endings: from_json(row.try_get("endings")?)?,
        generation: row.try_get("generation")?,
        due: row.try_get("due")?,
        status: row.try_get("status")?,
        outcome: row.try_get("outcome")?,
        ended: row.try_get("ended")?,
        trusted: evidence(row.try_get("trusted")?)?,
        pending: row
            .try_get::<Option<&str>, _>("pending")?
            .map(evidence)
            .transpose()?,
    })
}

async fn allowed(tx: &mut SqliteConnection, space: &str, terms: &Terms) -> Result<bool> {
    let yes:bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM kind_yes WHERE space=? AND kind=? AND digest=? AND at=? AND ended_at IS NULL)")
        .bind(space).bind(&terms.artifact_type).bind(&terms.digest).bind(terms.allowed).fetch_one(&mut *tx).await?;
    Ok(yes && overrides::counts(tx, space, &terms.artifact_type).await? == terms.settings)
}

async fn entries(tx: &mut SqliteConnection, space: &str, task: &str, read: &Look) -> Result<()> {
    for (entry, signed) in read.reading.entries.iter().zip(&read.signed) {
        let content = json(&(
            &entry.sort,
            &entry.text,
            &entry.about,
            &signed.recipient,
            &signed.by_id,
            &signed.by,
            &signed.at,
            &signed.link,
            &signed.place,
            &signed.reply_to,
        ));
        sqlx::query(
            "INSERT INTO follow_entries(space,task,entry,content) VALUES (?,?,?,?)
            ON CONFLICT(space,task,entry) DO NOTHING",
        )
        .bind(space)
        .bind(task)
        .bind(&entry.id)
        .bind(content)
        .execute(&mut *tx)
        .await?;
    }
    Ok(())
}

pub(crate) async fn begin(
    tx: &mut SqliteConnection,
    space: &str,
    project: &str,
    task: &str,
    new: &Begin,
) -> Result<bool> {
    if !allowed(tx, space, &new.terms).await?
        || choices(tx, space, project).await?.revision != new.revision
    {
        return Ok(false);
    }
    let due = tick(tx).await? + new.terms.interval;
    let made=sqlx::query("INSERT INTO task_follows(space,project,task,artifact_type,subject,terms,account,endings,trusted,due)
        VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING")
        .bind(space).bind(project).bind(task).bind(&new.terms.artifact_type).bind(&new.subject).bind(json(&new.terms))
        .bind(&new.account).bind(json(&new.endings)).bind(save(&new.first)).bind(due).execute(&mut *tx).await?;
    if made.rows_affected() == 0 {
        return Ok(false);
    }
    entries(tx, space, task, &new.read).await?;
    Ok(true)
}

async fn choices(tx: &mut SqliteConnection, space: &str, project: &str) -> Result<Choices> {
    let row = sqlx::query("SELECT * FROM follow_choices WHERE space=? AND project=?")
        .bind(space)
        .bind(project)
        .fetch_optional(tx)
        .await?;
    let Some(row) = row else {
        return Ok(Choices::default());
    };
    let read = |key: &str| {
        row.try_get::<Option<&str>, _>(key)?
            .map(from_json)
            .transpose()
    };
    Ok(Choices {
        revision: row.try_get("revision")?,
        general: read("general")?,
        workflow: read("workflow")?,
    })
}

const OPEN:&str="SELECT * FROM task_follows f WHERE space=?1 AND ended IS NULL
    AND NOT EXISTS (SELECT 1 FROM held_tasks h WHERE h.space=f.space AND h.task=f.task)
    AND NOT EXISTS (SELECT 1 FROM archived_projects p WHERE p.space=f.space AND p.project=f.project)
    AND NOT EXISTS (SELECT 1 FROM drops d WHERE d.space=f.space AND d.task=f.task AND d.taken_up IS NULL)";

impl Store {
    pub async fn follow_choices(&self, space: &str, project: &str) -> Result<Choices> {
        choices(&mut *self.0.acquire().await?, space, project).await
    }

    pub async fn choose_follow(
        &self,
        tap: Tap<'_>,
        project: &str,
        new: &Choices,
        shown: &str,
    ) -> Result<Tapped<()>> {
        let mut tx = self.write().await?;
        let what = json(&("follow choices", project, new, shown));
        if let Some(old) = tap
            .earlier(&mut tx, &what, Touches::Project(project))
            .await?
        {
            return Ok(old.into());
        }
        if choices(&mut tx, tap.space, project).await?.revision != new.revision {
            return Ok(Refusal::Outdated.into());
        }
        sqlx::query("INSERT INTO follow_choices(space,project,revision,general,workflow) VALUES(?,?,?,?,?)
            ON CONFLICT(space,project) DO UPDATE SET revision=excluded.revision,general=excluded.general,workflow=excluded.workflow")
            .bind(tap.space).bind(project).bind(new.revision+1).bind(new.general.as_ref().map(json)).bind(new.workflow.as_ref().map(json)).execute(&mut *tx).await?;
        sqlx::query("INSERT INTO changes(space,project) VALUES(?,?)")
            .bind(tap.space)
            .bind(project)
            .execute(&mut *tx)
            .await?;
        tap.record(&mut tx, &what, project, Some(project)).await?;
        tx.commit().await?;
        Ok(Tapped::Done(()))
    }

    pub async fn follow(&self, space: &str, task: &str) -> Result<Option<Follow>> {
        for_task(&mut *self.0.acquire().await?, space, task).await
    }

    pub async fn due_follows(&self, space: &str, now: i64) -> Result<Vec<Follow>> {
        sqlx::query(&format!(
            "{OPEN} AND status IN ('waiting','unknown') AND due<=?2 ORDER BY due"
        ))
        .bind(space)
        .bind(now)
        .fetch_all(&self.0)
        .await?
        .into_iter()
        .map(follow)
        .collect()
    }

    pub async fn may_read_follow(&self, space: &str, f: &Follow) -> Result<bool> {
        let mut tx = self.0.begin().await?;
        Ok(current(&mut tx, space, f).await? && allowed(&mut tx, space, &f.terms).await?)
    }

    /// A generation is consumed even by an outage. Replaying its reply can never confirm an end.
    pub async fn read_follow(
        &self,
        space: &str,
        f: &Follow,
        answer: Answer,
        now: i64,
    ) -> Result<Option<Vec<Worker>>> {
        let mut tx = self.write().await?;
        if !current(&mut tx, space, f).await? {
            return Ok(None);
        }
        let answer = if allowed(&mut tx, space, &f.terms).await? {
            answer
        } else {
            Answer::Expired
        };
        let mut pending = None;
        let mut trusted = save(&f.trusted);
        let mut end = None;
        let status = match answer {
            Answer::Unknown => "unknown",
            Answer::Expired => "expired",
            Answer::Gone(why) => {
                end = Some(("gone".to_owned(), json(&why)));
                "waiting"
            }
            Answer::Read(read, look) => {
                let previous = f
                    .pending
                    .as_ref()
                    .filter(|_| now < f.due + f.terms.interval);
                let decision = decide(&f.trusted, previous, &read, &f.endings);
                if matches!(decision, Decision::Wait | Decision::Confirm | Decision::End) {
                    entries(&mut tx, space, &f.task, &look).await?;
                }
                match decision {
                    Decision::Uncertain => "unknown",
                    Decision::Reopened => "reopened",
                    Decision::Wait => {
                        trusted = save(&read);
                        "waiting"
                    }
                    Decision::Confirm => {
                        pending = Some(save(&read));
                        "waiting"
                    }
                    Decision::End => {
                        trusted = save(&read);
                        end = Some((read.state, json(&(previous.map(save), &trusted))));
                        "waiting"
                    }
                }
            }
        };
        sqlx::query("UPDATE task_follows SET status=?,generation=generation+1,due=?,trusted=?,pending=? WHERE space=? AND task=?")
            .bind(status).bind(now+f.terms.interval).bind(trusted).bind(pending).bind(space).bind(&f.task).execute(&mut *tx).await?;
        let workers = match end {
            None => vec![],
            Some((outcome, proof)) => close(&mut tx, space, &f.task, &outcome, &proof).await?,
        };
        tx.commit().await?;
        Ok(Some(workers))
    }

    pub async fn end_follow(&self, tap: Tap<'_>, task: &str) -> Result<Tapped<Vec<Worker>>> {
        let mut tx = self.write().await?;
        let what = json(&("end follow", task));
        if let Some(old) = tap.earlier(&mut tx, &what, Touches::Task(task)).await? {
            return Ok(old.into());
        }
        let project: Option<String> = sqlx::query_scalar(
            "SELECT project FROM task_follows WHERE space=? AND task=? AND ended IS NULL",
        )
        .bind(tap.space)
        .bind(task)
        .fetch_optional(&mut *tx)
        .await?;
        let Some(project) = project else {
            return Ok(Refusal::Outdated.into());
        };
        let workers = close(&mut tx, tap.space, task, "manual", &json(tap.owner)).await?;
        tap.record(&mut tx, &what, task, Some(&project)).await?;
        tx.commit().await?;
        Ok(Tapped::Done(workers))
    }
}

async fn current(tx: &mut SqliteConnection, space: &str, f: &Follow) -> Result<bool> {
    let found = sqlx::query(&format!(
        "{OPEN} AND task=?2 AND generation=?3 AND status IN ('waiting','unknown')"
    ))
    .bind(space)
    .bind(&f.task)
    .bind(f.generation)
    .fetch_optional(tx)
    .await?;
    Ok(found.is_some())
}

async fn close(
    tx: &mut SqliteConnection,
    space: &str,
    task: &str,
    outcome: &str,
    proof: &str,
) -> Result<Vec<Worker>> {
    let at = tick(tx).await?;
    sqlx::query(
        "UPDATE task_follows SET ended=?,outcome=?,proof=?,pending=NULL WHERE space=? AND task=?",
    )
    .bind(at)
    .bind(outcome)
    .bind(proof)
    .bind(space)
    .bind(task)
    .execute(&mut *tx)
    .await?;
    for query in [
        "UPDATE beforehand SET ended='taken_back' WHERE space=? AND task=? AND ended IS NULL",
        "UPDATE requests SET state='closed',version=version+1,with_lead=0 WHERE space=? AND task=? AND state='open'",
        "UPDATE deliveries SET state='withdrawn' WHERE space=?1 AND state='pending' AND phase IN (SELECT id FROM phases WHERE space=?1 AND task=?2)",
    ] {
        sqlx::query(query)
            .bind(space)
            .bind(task)
            .execute(&mut *tx)
            .await?;
    }
    artifact_links::ends_waits(tx, space, task, None, "The review ended.").await?;
    let workers = cut_off(tx, space, Of::Task(task)).await?;
    settle(tx, space, &[task], New::default()).await?;
    Ok(workers)
}

impl Store {
    /// A retry only brings the next read forward. A new permission needs a separate,
    /// explicit tap naming the newly approved files and the original account.
    pub async fn retry_follow(
        &self,
        tap: Tap<'_>,
        task: &str,
        shown: Option<&str>,
        renew: Option<&Terms>,
    ) -> Result<Tapped<()>> {
        let mut tx = self.write().await?;
        let what = json(&("check follow", task, shown));
        if let Some(old) = tap.earlier(&mut tx, &what, Touches::Task(task)).await? {
            return Ok(old.into());
        }
        let row = sqlx::query(&format!("{OPEN} AND task=?2"))
            .bind(tap.space)
            .bind(task)
            .fetch_optional(&mut *tx)
            .await?;
        let Some(f) = row.map(follow).transpose()? else {
            return Ok(Refusal::Outdated.into());
        };
        let terms = match (f.status.as_str(), shown, renew) {
            ("unknown", None, None) => &f.terms,
            ("expired", Some(_), Some(terms))
                if terms.artifact_type == f.terms.artifact_type
                    && terms.place == f.terms.place
                    && terms.link == f.terms.link
                    && terms.workflow == f.terms.workflow =>
            {
                terms
            }
            _ => return Ok(Refusal::Outdated.into()),
        };
        if !allowed(&mut tx, tap.space, terms).await? {
            return Ok(Refusal::Outdated.into());
        }
        sqlx::query("UPDATE task_follows SET generation=generation+1,status='waiting',due=0,terms=?,pending=NULL WHERE space=? AND task=?")
           .bind(json(terms)).bind(tap.space).bind(task).execute(&mut *tx).await?;
        tap.record(&mut tx, &what, task, Some(&f.project)).await?;
        tx.commit().await?;
        Ok(Tapped::Done(()))
    }
}
