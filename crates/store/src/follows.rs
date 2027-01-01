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
    pub snapshot: String,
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
    Denied,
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

const FOLLOW: &str = "SELECT f.*, t.snapshot FROM task_follows f
    JOIN tasks t ON t.space=f.space AND t.id=f.task WHERE f.space=?1";

pub(crate) async fn for_task(
    tx: &mut SqliteConnection,
    space: &str,
    task: &str,
) -> Result<Option<Follow>> {
    sqlx::query(&format!("{FOLLOW} AND f.task=?2"))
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
        snapshot: row.try_get("snapshot")?,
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
    let yes: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM kind_yes
            WHERE space=? AND kind=? AND digest=? AND at=? AND ended_at IS NULL)",
    )
    .bind(space)
    .bind(&terms.artifact_type)
    .bind(&terms.digest)
    .bind(terms.allowed)
    .fetch_one(&mut *tx)
    .await?;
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
    if new.endings.is_empty()
        || new.read.reading.version != new.first.version
        || new.read.acts_as.as_deref() != Some(&new.account)
        || !allowed(tx, space, &new.terms).await?
        || choices(tx, space, project).await?.revision != new.revision
    {
        return Ok(false);
    }
    let previous: Option<String> = sqlx::query_scalar(
        "SELECT trusted FROM task_follows WHERE space=? AND project=? AND artifact_type=?
         AND subject=? AND ended IS NOT NULL AND outcome NOT IN ('manual','gone')
         ORDER BY rowid DESC LIMIT 1",
    )
    .bind(space)
    .bind(project)
    .bind(&new.terms.artifact_type)
    .bind(&new.subject)
    .fetch_optional(&mut *tx)
    .await?;
    if let Some(previous) = previous
        && !new.first.after_end(&evidence(&previous)?)
    {
        return Ok(false);
    }
    let due = tick(tx).await? + new.terms.interval;
    let made = sqlx::query(
        "INSERT INTO task_follows(space,project,task,artifact_type,subject,terms,account,endings,trusted,due)
        VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING",
    )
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

const OPEN: &str = "f.ended IS NULL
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
        sqlx::query(
            "INSERT INTO follow_choices(space,project,revision,general,workflow) VALUES(?,?,?,?,?)
            ON CONFLICT(space,project) DO UPDATE SET revision=excluded.revision,
            general=excluded.general,workflow=excluded.workflow",
        )
        .bind(tap.space)
        .bind(project)
        .bind(new.revision + 1)
        .bind(new.general.as_ref().map(json))
        .bind(new.workflow.as_ref().map(json))
        .execute(&mut *tx)
        .await?;
        sqlx::query("INSERT INTO changes(space,project) VALUES(?,?)")
            .bind(tap.space)
            .bind(project)
            .execute(&mut *tx)
            .await?;
        tap.record(&mut tx, &what, project, Some(project)).await?;
        tx.commit().await?;
        Ok(Tapped::Done(()))
    }

    /// Before a task exists the same artifact may already have been read separately.
    pub async fn unread_at_start(
        &self,
        space: &str,
        terms: &Terms,
        subject: &str,
        denied: bool,
        now: i64,
    ) -> Result<()> {
        let mut tx = self.write().await?;
        if allowed(&mut tx, space, terms).await? {
            crate::artifacts::unread_from_follow(
                &mut tx,
                space,
                &terms.artifact_type,
                subject,
                denied,
                now,
            )
            .await?;
        }
        tx.commit().await?;
        Ok(())
    }

    pub async fn follow(&self, space: &str, task: &str) -> Result<Option<Follow>> {
        for_task(&mut *self.0.acquire().await?, space, task).await
    }

    pub async fn due_follows(&self, space: &str, now: i64) -> Result<Vec<Follow>> {
        sqlx::query(&format!(
            "{FOLLOW} AND {OPEN} AND f.status IN ('waiting','unknown') AND f.due<=?2 ORDER BY f.due"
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
            Answer::Unknown | Answer::Denied => {
                crate::artifacts::unread_from_follow(
                    &mut tx,
                    space,
                    &f.terms.artifact_type,
                    &f.subject,
                    matches!(answer, Answer::Denied),
                    now,
                )
                .await?;
                "unknown"
            }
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
                    Decision::Reopened => {
                        // Permission can be renewed. The original opening cannot.
                        sqlx::query("UPDATE task_follows SET reopened=? WHERE space=? AND task=?")
                            .bind(save(&read))
                            .bind(space)
                            .bind(&f.task)
                            .execute(&mut *tx)
                            .await?;
                        "reopened"
                    }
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
        sqlx::query(
            "UPDATE task_follows SET status=?,generation=generation+1,due=?,trusted=?,pending=?
             WHERE space=? AND task=?",
        )
        .bind(status)
        .bind(now + f.terms.interval)
        .bind(trusted)
        .bind(pending)
        .bind(space)
        .bind(&f.task)
        .execute(&mut *tx)
        .await?;
        let workers = match end {
            None => vec![],
            Some((outcome, proof)) => close(&mut tx, space, &f.task, &outcome, &proof).await?,
        };
        tx.commit().await?;
        Ok(Some(workers))
    }

    pub async fn end_follow(
        &self,
        tap: Tap<'_>,
        task: &str,
        generation: i64,
        result: Option<&str>,
    ) -> Result<Tapped<Vec<Worker>>> {
        let mut tx = self.write().await?;
        let what = json(&("end follow", task, generation, result));
        if let Some(old) = tap.earlier(&mut tx, &what, Touches::Task(task)).await? {
            return Ok(old.into());
        }
        let project: Option<String> = sqlx::query_scalar(
            "SELECT f.project FROM task_follows f JOIN phases p ON p.space=f.space AND p.task=f.task
            WHERE f.space=? AND f.task=? AND f.ended IS NULL AND p.position=1
            AND (SELECT max(generation) FROM workers WHERE space=p.space AND phase=p.id)=?
            AND (SELECT id FROM results WHERE space=p.space AND phase=p.id AND superseded=0
                 ORDER BY generation DESC LIMIT 1) IS ?",
        )
        .bind(tap.space)
        .bind(task)
        .bind(generation)
        .bind(result)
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
        "{FOLLOW} AND {OPEN} AND f.task=?2 AND f.generation=?3 AND f.status IN ('waiting','unknown')"
    ))
    .bind(space)
    .bind(&f.task)
    .bind(f.generation)
    .fetch_optional(tx)
    .await?;
    Ok(found.map(follow).transpose()?.as_ref() == Some(f))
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
        let row = sqlx::query(&format!("{FOLLOW} AND {OPEN} AND f.task=?2"))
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
        sqlx::query(
            "UPDATE task_follows SET generation=generation+1,
             status=CASE WHEN reopened IS NULL THEN 'waiting' ELSE 'reopened' END,
             due=0,terms=?,pending=NULL WHERE space=? AND task=?",
        )
        .bind(json(terms))
        .bind(tap.space)
        .bind(task)
        .execute(&mut *tx)
        .await?;
        tap.record(&mut tx, &what, task, Some(&f.project)).await?;
        tx.commit().await?;
        Ok(Tapped::Done(()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{VERSION, copy};
    use orchard_core::artifact::Reading;
    use std::path::Path;

    async fn older(file: &Path) {
        let store = Store::open(file).await.unwrap();
        let mut tx = store.write().await.unwrap();
        sqlx::raw_sql("INSERT INTO projects(space,id,name,repo,git,base,checks)
            VALUES('s','p','Timer','','','','[]');
            INSERT INTO tasks(space,id,project,title,outcome,workflow,snapshot)
            VALUES ('s','old','p','Review','','','{}'),('s','t','p','Review','','','{}');
            INSERT INTO reviews(space,task,host,scope,name,version,base,read_at,whose)
            VALUES ('s','old','github.com','tide/timer','12','a','b',1,'place');
            INSERT INTO kind_yes(space,kind,digest,files,at,by) VALUES('s','source','digest','{}',1,'owner');")
            .execute(&mut *tx).await.unwrap();
        let triggers: Vec<String> = sqlx::query_scalar(
            "SELECT name FROM sqlite_master WHERE type='trigger' AND name GLOB 'follow_*'",
        )
        .fetch_all(&mut *tx)
        .await
        .unwrap();
        for name in triggers {
            sqlx::query(&format!("DROP TRIGGER {name}"))
                .execute(&mut *tx)
                .await
                .unwrap();
        }
        sqlx::raw_sql(&format!("DROP TABLE follow_entries; DROP TABLE task_follows; DROP TABLE follow_choices; PRAGMA user_version={}",VERSION-1))
            .execute(&mut *tx).await.unwrap();
        tx.commit().await.unwrap();
        store.close().await;
    }

    fn look() -> Box<Look> {
        Box::new(Look {
            reading: Reading {
                version: "a".into(),
                ..Reading::default()
            },
            details: None,
            title: "Change".into(),
            link: Some("link".into()),
            place: Some("place".into()),
            acts_as: Some("reader".into()),
            signed: vec![],
            data: "{}".into(),
            parts: None,
            contains: None,
            measured: None,
            logs: None,
            why_failed: None,
        })
    }

    async fn start(store: &Store) -> Follow {
        let new = Begin {
            terms: Terms {
                artifact_type: "source".into(),
                digest: "digest".into(),
                allowed: 1,
                settings: None,
                workflow: "review".into(),
                link: "link".into(),
                place: "place".into(),
                interval: 100,
            },
            subject: "change".into(),
            account: "reader".into(),
            endings: vec!["closed".into()],
            revision: 0,
            first: Evidence {
                state: "open".into(),
                version: "a".into(),
                opening: None,
                changed: None,
            },
            read: look(),
        };
        let mut tx = store.write().await.unwrap();
        assert!(begin(&mut tx, "s", "p", "t", &new).await.unwrap());
        assert!(!begin(&mut tx, "s", "p", "old", &new).await.unwrap());
        tx.commit().await.unwrap();
        store.follow("s", "t").await.unwrap().unwrap()
    }

    #[tokio::test]
    async fn upgrade_leaves_old_reviews_alone_and_the_old_copy_expires_permissions() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("data");
        let before = dir.path().join("before");
        older(&file).await;
        copy::copy_data(&file, &before).await.unwrap();
        let store = Store::open(&file).await.unwrap();
        assert_eq!(copy::data_number(&file).await.unwrap(), Some(VERSION));
        assert!(store.follow("s", "old").await.unwrap().is_none());
        start(&store).await;
        store.close().await;
        copy::end_what_was_allowed(&before, &file).await.unwrap();
        assert_eq!(copy::data_number(&before).await.unwrap(), Some(VERSION - 1));
        let restored = Store::open(&before).await.unwrap();
        assert!(
            restored
                .due_follows("s", i64::MAX)
                .await
                .unwrap()
                .is_empty()
        );
        let permissions = restored.kind_yeses("s").await.unwrap();
        assert_eq!(permissions.len(), 1);
        assert_eq!(permissions[0].kind, "source");
        assert!(!permissions[0].holds);
        assert_eq!(
            sqlx::query_scalar::<_, String>("SELECT task FROM reviews")
                .fetch_one(&restored.0)
                .await
                .unwrap(),
            "old"
        );
    }

    #[tokio::test]
    async fn renewing_access_cannot_forget_a_proven_reopening() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("data");
        older(&file).await;
        let store = Store::open(&file).await.unwrap();
        let mut first = start(&store).await;
        first.trusted.opening = Some(0);
        sqlx::query("UPDATE task_follows SET trusted=?")
            .bind(save(&first.trusted))
            .execute(&store.1)
            .await
            .unwrap();
        let answer = |opening, state: &str, at| {
            Answer::Read(
                Evidence {
                    state: state.into(),
                    opening: Some(opening),
                    changed: Some(at),
                    ..first.trusted.clone()
                },
                look(),
            )
        };
        store
            .read_follow("s", &first, answer(1, "open", 2), first.due)
            .await
            .unwrap();
        let current = async || store.follow("s", "t").await.unwrap().unwrap();
        assert_eq!(current().await.status, "reopened");
        sqlx::raw_sql("UPDATE kind_yes SET ended_at=4,ended_by='owner';
            INSERT INTO kind_yes(space,kind,digest,files,at,by) VALUES('s','source','digest','{}',5,'owner');")
            .execute(&store.1).await.unwrap();
        let terms = Terms {
            allowed: 5,
            ..first.terms.clone()
        };
        let tap = Tap {
            space: "s",
            owner: "owner",
            request: "renew",
        };
        assert!(matches!(
            store
                .retry_follow(tap, "t", Some("shown"), Some(&terms))
                .await
                .unwrap(),
            Tapped::Done(())
        ));
        for opening in [0, 1] {
            let renewed = current().await;
            store
                .read_follow("s", &renewed, answer(opening, "closed", 3), renewed.due)
                .await
                .unwrap();
            assert!(
                current().await.ended.is_none(),
                "a closure of opening {opening} leaked through"
            );
        }
        assert_eq!(current().await.status, "reopened");
    }

    #[tokio::test]
    async fn a_gap_a_restart_a_pause_and_a_revocation_each_break_confirmation() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("data");
        older(&file).await;
        let store = Store::open(&file).await.unwrap();
        let first = start(&store).await;
        let answer = || {
            Answer::Read(
                Evidence {
                    state: "closed".into(),
                    ..first.trusted.clone()
                },
                look(),
            )
        };
        let current = async || store.follow("s", "t").await.unwrap().unwrap();
        let read = async |f: &Follow, at| store.read_follow("s", f, answer(), at).await.unwrap();
        assert!(read(&first, first.due).await.is_some());
        assert!(read(&first, first.due).await.is_none());
        let pending = current().await;
        assert!(pending.pending.is_some());
        assert!(read(&pending, pending.due + 100).await.is_some());
        assert!(current().await.pending.is_some());
        store.forget_reads().await.unwrap();
        let restarted = current().await;
        assert!(restarted.pending.is_none());
        assert!(read(&restarted, restarted.due).await.is_some());
        let before = current().await;
        sqlx::query("INSERT INTO pauses(space,project,at,by) VALUES ('s','p',2,'owner')")
            .execute(&store.1)
            .await
            .unwrap();
        assert!(store.due_follows("s", i64::MAX).await.unwrap().is_empty());
        sqlx::query("UPDATE pauses SET ended_at=3,ended_by='owner'")
            .execute(&store.1)
            .await
            .unwrap();
        assert!(read(&before, before.due).await.is_none());
        let resumed = current().await;
        assert!(resumed.pending.is_none());
        assert!(store.may_read_follow("s", &resumed).await.unwrap());
        sqlx::raw_sql("UPDATE kind_yes SET ended_at=4,ended_by='owner';
            INSERT INTO kind_yes(space,kind,digest,files,at,by) VALUES('s','source','digest','{}',5,'owner');")
            .execute(&store.1).await.unwrap();
        assert!(
            store
                .read_follow("s", &resumed, Answer::Gone("gone".into()), resumed.due)
                .await
                .unwrap()
                .is_none()
        );
        assert_eq!(current().await.status, "expired");
        assert!(current().await.ended.is_none());
    }
}
