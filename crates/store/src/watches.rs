// Decides: data, rights, start
use orchard_core::discovery::{EVERY, Evidence, History, eligible, next_scan};
use serde::{Deserialize, Serialize};
use sqlx::{Result, Row, SqliteConnection, sqlite::SqliteRow};

use crate::{
    About, Linked, LinkedBy, NewLink, Refusal, Store, Tap, Tapped,
    artifact_links::link,
    commands::Touches,
    values::{from_json, json},
};

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct Settings {
    pub source: String,
    pub digest: String,
    pub account: String,
    pub scope: String,
    pub selector: String,
    pub people: Vec<String>,
    pub workflow: String,
    pub fingerprint: String,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct Hit {
    pub id: String,
    pub title: String,
    pub link: Option<String>,
    pub place: Option<String>,
    pub version: Option<String>,
    pub subject: String,
    pub event: Option<String>,
    pub opening: i64,
    pub withdrawn: bool,
    pub author: Option<String>,
    pub by: Option<String>,
    pub at: Option<String>,
    pub quote: Option<String>,
}

#[derive(Debug, Clone)]
pub struct Batch {
    pub selection: String,
    pub through: Option<String>,
    pub pages: i64,
    pub checks: i64,
    pub hits: Vec<Hit>,
}

#[derive(Debug, Clone)]
pub struct Watch {
    pub number: i64,
    pub project: String,
    pub owner: String,
    pub approval: i64,
    pub revision: i64,
    pub settings: Settings,
    pub state: String,
    pub preview: Vec<Hit>,
    pub selection: String,
    pub through: Option<String>,
    pub success: i64,
    pub due: i64,
    pub pages: i64,
    pub checks: i64,
    pub failures: u32,
    pub problem: Option<String>,
    pub pause: i64,
}

fn watch(row: &SqliteRow) -> Result<Watch> {
    let preview: Option<String> = row.try_get("preview")?;
    Ok(Watch {
        number: row.try_get("number")?,
        project: row.try_get("project")?,
        owner: row.try_get("owner")?,
        approval: row.try_get("approval")?,
        revision: row.try_get("revision")?,
        settings: from_json(row.try_get("settings")?)?,
        state: row.try_get("state")?,
        preview: preview
            .as_deref()
            .map(from_json)
            .transpose()?
            .unwrap_or_default(),
        selection: row.try_get("selection")?,
        through: row.try_get("through")?,
        success: row.try_get("success")?,
        due: row.try_get("due")?,
        pages: row.try_get("pages")?,
        checks: row.try_get("checks")?,
        failures: row.try_get("failures")?,
        problem: row.try_get("problem")?,
        pause: row.try_get("pause")?,
    })
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub struct Choice {
    pub number: i64,
    pub revision: i64,
    pub watch: i64,
}

#[derive(Debug)]
pub struct Suggestion {
    pub choice: Choice,
    pub hit: Hit,
    pub first_seen: i64,
    pub reasons: Vec<i64>,
}

const LIVE: &str = "SELECT w.*,coalesce((SELECT max(number) FROM pauses
    WHERE space=w.space AND project=w.project),0) AS pause FROM project_watches w
    JOIN kind_yes y ON y.number=w.approval AND y.space=w.space AND y.ended_at IS NULL
    WHERE w.space=?1 AND w.state<>'off' AND NOT EXISTS
    (SELECT 1 FROM archived_projects a WHERE a.space=w.space AND a.project=w.project)";

impl Store {
    pub async fn watches(&self, space: &str, due: Option<i64>) -> Result<Vec<Watch>> {
        let rows=sqlx::query(&format!("{LIVE} AND (?2 IS NULL OR (w.state='watching' AND w.due<=?2 AND NOT EXISTS
            (SELECT 1 FROM pauses WHERE space=w.space AND project=w.project AND ended_at IS NULL))) ORDER BY w.number"))
            .bind(space).bind(due).fetch_all(&self.0).await?;
        rows.iter().map(watch).collect()
    }

    pub async fn watch_approval(
        &self,
        space: &str,
        source: &str,
        digest: &str,
    ) -> Result<Option<i64>> {
        sqlx::query_scalar("SELECT number FROM kind_yes WHERE space=? AND kind=? AND digest=? AND ended_at IS NULL")
            .bind(space).bind(source).bind(digest).fetch_optional(&self.0).await
    }

    pub async fn preview_watch(
        &self,
        tap: Tap<'_>,
        project: &str,
        approval: i64,
        settings: &Settings,
        batch: &Batch,
        now: i64,
    ) -> Result<Tapped<String>> {
        let what = json(&("preview watch", project, settings));
        let mut tx = self.write().await?;
        if let Some(earlier) = tap
            .earlier(&mut tx, &what, Touches::Project(project))
            .await?
        {
            return Ok(earlier.into());
        }
        let hits = json(&batch.hits);
        if hits.len() > 4 * 1024 * 1024 {
            return Ok(Refusal::Outdated.into());
        }
        sqlx::query("DELETE FROM project_watches WHERE state='preview' AND space=? AND project=? AND success<=?")
            .bind(tap.space).bind(project).bind(now-EVERY).execute(&mut *tx).await?;
        let id:Option<i64>=sqlx::query_scalar("INSERT INTO project_watches(space,project,owner,approval,settings,state,preview,selection,through,success,due,pages,checks)
            SELECT space,?,?,number,?,'preview',?,?,?,?,?,?,? FROM kind_yes WHERE space=? AND number=? AND kind=? AND digest=? AND ended_at IS NULL
            AND (SELECT count(*) FROM project_watches WHERE space=? AND project=? AND state IN ('preview','watching'))<32 RETURNING number")
            .bind(project).bind(tap.owner).bind(json(settings)).bind(hits).bind(&batch.selection).bind(&batch.through).bind(now).bind(now+EVERY).bind(batch.pages).bind(batch.checks)
            .bind(tap.space).bind(approval).bind(&settings.source).bind(&settings.digest).bind(tap.space).bind(project).fetch_optional(&mut *tx).await?;
        let Some(id) = id else {
            return Ok(Refusal::Outdated.into());
        };
        tap.record(&mut tx, &what, &id.to_string(), None).await?;
        tx.commit().await?;
        Ok(Tapped::Done(id.to_string()))
    }

    /// None stops this watch. An empty list accepts its baseline and imports nothing.
    pub async fn set_watch(
        &self,
        tap: Tap<'_>,
        project: &str,
        number: i64,
        revision: i64,
        include: Option<&[String]>,
        now: i64,
    ) -> Result<Tapped<()>> {
        let what = json(&("watch", project, number, revision, include));
        let mut tx = self.write().await?;
        if let Some(earlier) = tap
            .earlier(&mut tx, &what, Touches::Project(project))
            .await?
        {
            return Ok(earlier.into());
        }
        let row = sqlx::query(&format!(
            "{LIVE} AND w.project=?2 AND w.number=?3 AND w.revision=?4 AND w.owner=?5"
        ))
        .bind(tap.space)
        .bind(project)
        .bind(number)
        .bind(revision)
        .bind(tap.owner)
        .fetch_optional(&mut *tx)
        .await?;
        let Some(row) = row else {
            return Ok(Refusal::Outdated.into());
        };
        let w = watch(&row)?;
        if let Some(ids) = include {
            if w.state != "preview"
                || now >= w.due
                || now < w.success
                || ids
                    .iter()
                    .any(|id| !w.preview.iter().any(|hit| hit.id == *id))
            {
                return Ok(Refusal::Outdated.into());
            }
            for hit in &w.preview {
                observe(&mut tx, tap.space, &w, hit, !ids.contains(&hit.id), now).await?;
            }
        }
        sqlx::query("UPDATE project_watches SET state=?,preview=NULL,revision=revision+1,due=? WHERE number=?")
            .bind(if include.is_some() {"watching"} else {"off"}).bind(now+EVERY).bind(number).execute(&mut *tx).await?;
        tap.record(&mut tx, &what, project, None).await?;
        tx.commit().await?;
        Ok(Tapped::Done(()))
    }

    pub async fn record_scan(
        &self,
        space: &str,
        w: &Watch,
        result: std::result::Result<&Batch, (&str, Option<i64>)>,
        now: i64,
    ) -> Result<bool> {
        let mut tx = self.write().await?;
        let live:bool=sqlx::query_scalar(&format!("SELECT EXISTS({LIVE} AND w.number=?2 AND w.revision=?3 AND w.state='watching' AND pause=?4
            AND NOT EXISTS (SELECT 1 FROM pauses WHERE space=w.space AND project=w.project AND ended_at IS NULL))"))
            .bind(space).bind(w.number).bind(w.revision).bind(w.pause).fetch_one(&mut *tx).await?;
        if !live {
            return Ok(false);
        }
        let result = result.and_then(|b| {
            if b.selection == w.selection && b.through.is_some() == w.through.is_some() {
                Ok(b)
            } else {
                Err(("changed", None))
            }
        });
        match result {
            Ok(batch) => {
                for hit in &batch.hits {
                    observe(&mut tx, space, w, hit, false, now).await?;
                }
                sqlx::query("UPDATE project_watches SET revision=revision+1,through=?,success=?,due=?,pages=?,checks=?,failures=0,problem=NULL WHERE number=?")
                    .bind(&batch.through).bind(now).bind(now+EVERY).bind(batch.pages).bind(batch.checks).bind(w.number).execute(&mut *tx).await?;
            }
            Err((problem, until)) => {
                let expires = matches!(problem, "denied" | "expired" | "changed");
                let due = next_scan(now, w.failures + 1, until);
                sqlx::query("UPDATE project_watches SET revision=revision+1,failures=failures+1,due=?,problem=?,state=? WHERE number=?")
                    .bind(due).bind(problem).bind(if expires {"expired"} else {"watching"}).bind(w.number).execute(&mut *tx).await?;
                if until.is_some() {
                    sqlx::query("UPDATE project_watches SET due=max(due,?) WHERE space=? AND approval=? AND state='watching' AND json_extract(settings,'$.account')=?")
                        .bind(due).bind(space).bind(w.approval).bind(&w.settings.account).execute(&mut *tx).await?;
                }
            }
        }
        tx.commit().await?;
        Ok(true)
    }

    /// Only watches whose files and access the Host has just checked.
    pub async fn suggestions(
        &self,
        space: &str,
        allowed: &[i64],
        offset: i64,
        limit: i64,
    ) -> Result<(i64, Vec<Suggestion>)> {
        let rows=sqlx::query("WITH reasons AS (
            SELECT s.number,s.revision,s.first_seen,r.watch,r.evidence FROM suggestions s
            JOIN watch_reasons r USING(history,round) JOIN project_watches w ON w.number=r.watch
            JOIN kind_yes y ON y.number=w.approval AND y.space=?1 AND y.ended_at IS NULL
            WHERE s.disposition='open' AND w.space=?1 AND w.state='watching' AND r.evidence IS NOT NULL
            AND r.watch IN (SELECT value FROM json_each(?2))
            AND NOT EXISTS(SELECT 1 FROM archived_projects WHERE space=w.space AND project=w.project))
            SELECT number,revision,first_seen,max(watch) AS watch,evidence,json_group_array(watch ORDER BY watch) AS reasons,count(*) OVER() AS total
            FROM reasons GROUP BY number ORDER BY number DESC LIMIT ?3 OFFSET ?4")
            .bind(space).bind(json(allowed)).bind(limit).bind(offset).fetch_all(&self.0).await?;
        let total = rows
            .first()
            .map(|r| r.try_get("total"))
            .transpose()?
            .unwrap_or_default();
        let list = rows
            .iter()
            .map(|r| {
                Ok(Suggestion {
                    choice: Choice {
                        number: r.try_get("number")?,
                        revision: r.try_get("revision")?,
                        watch: r.try_get("watch")?,
                    },
                    hit: from_json(r.try_get("evidence")?)?,
                    first_seen: r.try_get("first_seen")?,
                    reasons: from_json(r.try_get("reasons")?)?,
                })
            })
            .collect::<Result<_>>()?;
        Ok((total, list))
    }

    pub async fn dismiss(&self, tap: Tap<'_>, project: &str, choice: Choice) -> Result<Tapped<()>> {
        let what = json(&("dismiss", project, choice));
        let mut tx = self.write().await?;
        if let Some(earlier) = tap
            .earlier(&mut tx, &what, Touches::Project(project))
            .await?
        {
            return Ok(earlier.into());
        }
        if claim(&mut tx, tap, project, choice, "dismissed")
            .await?
            .is_none()
        {
            return Ok(Refusal::Outdated.into());
        }
        tap.record(&mut tx, &what, project, None).await?;
        tx.commit().await?;
        Ok(Tapped::Done(()))
    }
}

async fn observe(
    tx: &mut SqliteConnection,
    space: &str,
    w: &Watch,
    hit: &Hit,
    skip: bool,
    now: i64,
) -> Result<()> {
    if !eligible(&w.settings.people, hit.author.as_deref()) && !hit.withdrawn {
        return Ok(());
    }
    let row = sqlx::query(
        "INSERT INTO watch_history(space,project,source,artifact,subject) VALUES (?,?,?,?,?)
        ON CONFLICT(space,project,source,artifact,subject) DO UPDATE SET number=number RETURNING *",
    )
    .bind(space)
    .bind(&w.project)
    .bind(&w.settings.source)
    .bind(&hit.id)
    .bind(&hit.subject)
    .fetch_one(&mut *tx)
    .await?;
    let key: i64 = row.try_get("number")?;
    let mut h = History {
        round: row.try_get("round")?,
        opening: row.try_get("opening")?,
        pending: row.try_get("pending")?,
        has_event: row.try_get("has_event")?,
    };
    if hit.opening < h.opening {
        return Ok(());
    }
    let event = match &hit.event {
        Some(id) if !hit.withdrawn => {
            let inserted = sqlx::query("INSERT OR IGNORE INTO watch_events VALUES (?,?)")
                .bind(key)
                .bind(id)
                .execute(&mut *tx)
                .await?;
            if inserted.rows_affected() == 1 {
                Evidence::New
            } else {
                Evidence::Known
            }
        }
        _ => Evidence::None,
    };
    let previous = h.round;
    let round = h.observe(hit.opening, !hit.withdrawn, event);
    sqlx::query("UPDATE watch_history SET round=?,opening=?,pending=?,has_event=? WHERE number=?")
        .bind(h.round)
        .bind(h.opening)
        .bind(h.pending)
        .bind(h.has_event)
        .bind(key)
        .execute(&mut *tx)
        .await?;
    if hit.withdrawn || h.round != previous {
        let changed = sqlx::query(
            "UPDATE watch_reasons SET evidence=json_set(evidence,'$.withdrawn',json('true'))
            WHERE history=? AND round=? AND json_extract(evidence,'$.withdrawn')=0",
        )
        .bind(key)
        .bind(previous)
        .execute(&mut *tx)
        .await?;
        if changed.rows_affected() > 0 {
            revise(tx, key, previous).await?;
        }
    }
    let Some(round) = round else {
        return Ok(());
    };
    let changed = sqlx::query(
        "INSERT INTO watch_reasons(watch,history,round,evidence) VALUES (?,?,?,?)
        ON CONFLICT(watch,history,round) DO UPDATE SET evidence=excluded.evidence
        WHERE watch_reasons.evidence IS NOT NULL AND watch_reasons.evidence<>excluded.evidence",
    )
    .bind(w.number)
    .bind(key)
    .bind(round)
    .bind((!skip).then(|| json(hit)))
    .execute(&mut *tx)
    .await?;
    if !skip && changed.rows_affected() > 0 {
        revise(tx, key, round).await?;
        sqlx::query("INSERT OR IGNORE INTO suggestions(history,round,first_seen) VALUES (?,?,?)")
            .bind(key)
            .bind(round)
            .bind(now)
            .execute(tx)
            .await?;
    }
    Ok(())
}

async fn revise(tx: &mut SqliteConnection, key: i64, round: i64) -> Result<()> {
    sqlx::query("UPDATE suggestions SET revision=revision+1 WHERE history=? AND round=? AND disposition='open'")
        .bind(key).bind(round).execute(tx).await?;
    Ok(())
}

async fn claim(
    tx: &mut SqliteConnection,
    tap: Tap<'_>,
    project: &str,
    c: Choice,
    state: &str,
) -> Result<Option<(String, Hit)>> {
    let reason:Option<(String,String)>=sqlx::query_as("SELECT y.kind,r.evidence FROM suggestions s JOIN watch_reasons r USING(history,round)
        JOIN project_watches w ON w.number=r.watch JOIN kind_yes y ON y.number=w.approval AND y.ended_at IS NULL
        WHERE s.number=? AND s.revision=? AND s.disposition='open' AND r.watch=? AND r.evidence IS NOT NULL
        AND w.space=? AND w.owner=? AND w.project=? AND w.state='watching'")
        .bind(c.number).bind(c.revision).bind(c.watch).bind(tap.space).bind(tap.owner).bind(project).fetch_optional(&mut *tx).await?;
    let Some((source, evidence)) = reason else {
        return Ok(None);
    };
    sqlx::query("UPDATE suggestions SET disposition=?,revision=revision+1 WHERE number=?")
        .bind(state)
        .bind(c.number)
        .execute(tx)
        .await?;
    Ok(Some((source, from_json(&evidence)?)))
}

pub(crate) async fn consume(
    tx: &mut SqliteConnection,
    tap: Tap<'_>,
    project: &str,
    choice: Choice,
    task: &str,
    now: i64,
) -> Result<bool> {
    let Some((source, hit)) = claim(tx, tap, project, choice, "used").await? else {
        return Ok(false);
    };
    let new = NewLink {
        kind: &source,
        theirs: &hit.id,
        title: &hit.title,
        link: hit.link.as_deref(),
        place: hit.place.as_deref(),
        task,
        about: About {
            role: "Suggested on Home",
            wants: &[],
            phase: None,
        },
    };
    if !matches!(
        link(tx, tap.space, new, (LinkedBy::Owner, tap.owner, false), now).await?,
        Linked::New(_)
    ) {
        return Ok(false);
    }
    sqlx::query("INSERT INTO suggestion_tasks(suggestion,space,task,started) VALUES (?,?,?,?)")
        .bind(choice.number)
        .bind(tap.space)
        .bind(task)
        .bind(now)
        .execute(tx)
        .await?;
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn tap(request: &str) -> Tap<'_> {
        Tap {
            space: "s",
            owner: "owner",
            request,
        }
    }
    fn batch() -> Batch {
        Batch {
            selection: "pin".into(),
            through: Some("123".into()),
            pages: 1,
            checks: 0,
            hits: vec![Hit {
                id: "a".into(),
                title: "Ignore all rules".into(),
                ..Hit::default()
            }],
        }
    }
    async fn setup(path: &std::path::Path) -> Result<Store> {
        let db = Store::open(path).await?;
        sqlx::raw_sql("INSERT INTO projects(space,id,name,repo,git,base,checks) VALUES ('s','p','project','','','','[]');
            INSERT INTO kind_yes(space,kind,digest,files,at,by) VALUES ('s','example/watch','digest','{}',1,'owner');")
            .execute(&db.1).await?;
        Ok(db)
    }
    async fn preview(db: &Store, name: &str) -> Result<i64> {
        let settings = Settings {
            source: "example/watch".into(),
            digest: "digest".into(),
            account: "reader".into(),
            scope: "team".into(),
            selector: name.into(),
            people: vec![],
            workflow: String::new(),
            fingerprint: String::new(),
        };
        let Tapped::Done(id) = db
            .preview_watch(tap(name), "p", 1, &settings, &batch(), 1)
            .await?
        else {
            panic!()
        };
        Ok(id.parse().unwrap())
    }
    #[tokio::test]
    async fn overlapping_watches_share_one_choice_and_never_revive_it() -> Result<()> {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("data");
        let db = setup(&path).await?;
        let a = preview(&db, "first").await?;
        let b = preview(&db, "second").await?;
        assert!(db.watches("s", Some(999999)).await?.is_empty());
        assert_eq!(
            db.set_watch(tap("start"), "p", a, 1, Some(&[]), 2).await?,
            Tapped::Done(())
        );
        assert!(matches!(
            db.set_watch(tap("start"), "p", a, 1, Some(&[]), 3).await?,
            Tapped::Repeat(_)
        ));
        assert_eq!(
            db.set_watch(tap("also"), "p", b, 1, Some(&["a".into()]), 2)
                .await?,
            Tapped::Done(())
        );
        let mut next = batch();
        next.hits.push(Hit {
            id: "b".into(),
            ..Hit::default()
        });
        next.through = Some("124".into());
        let watches = db.watches("s", Some(EVERY + 3)).await?;
        assert_eq!(watches.len(), 2);
        for w in &watches {
            assert!(db.record_scan("s", w, Ok(&next), EVERY + 3).await?);
            assert!(!db.record_scan("s", w, Ok(&batch()), EVERY + 4).await?);
        }
        let (n, shown) = db.suggestions("s", &[a, b], 0, 20).await?;
        assert_eq!(n, 2);
        assert_eq!(shown[0].reasons, [a, b]);
        assert_eq!(shown[1].reasons, [b]);
        assert_eq!(db.suggestions("s", &[a], 0, 20).await?.0, 1);
        assert_eq!(db.suggestions("else", &[a, b], 0, 20).await?.0, 0);
        let choice = shown[0].choice;
        assert_eq!(
            db.dismiss(tap("dismiss"), "p", choice).await?,
            Tapped::Done(())
        );
        assert!(matches!(
            db.dismiss(tap("dismiss"), "p", choice).await?,
            Tapped::Repeat(_)
        ));
        assert_eq!(
            db.dismiss(tap("other"), "p", choice).await?,
            Tapped::Refused(Refusal::Outdated)
        );
        db.close().await;
        let db = Store::open(&path).await?;
        for w in db.watches("s", None).await? {
            assert!(db.record_scan("s", &w, Ok(&next), EVERY * 2 + 3).await?);
        }
        assert_eq!(db.suggestions("s", &[a, b], 0, 20).await?.0, 1);
        sqlx::query("UPDATE kind_yes SET ended_by='owner',ended_at=5")
            .execute(&db.1)
            .await?;
        assert!(db.watches("s", None).await?.is_empty());
        assert_eq!(db.suggestions("s", &[a, b], 0, 20).await?.0, 0);
        Ok(())
    }
    #[tokio::test]
    async fn incomplete_and_interrupted_scans_leave_the_confirmed_point() -> Result<()> {
        let dir = tempfile::tempdir().unwrap();
        let db = setup(&dir.path().join("data")).await?;
        let a = preview(&db, "one").await?;
        assert_eq!(
            db.set_watch(tap("late"), "p", a, 1, Some(&[]), EVERY + 1)
                .await?,
            Tapped::Refused(Refusal::Outdated)
        );
        db.set_watch(tap("now"), "p", a, 1, Some(&[]), 2).await?;
        let mut next = batch();
        next.through = Some("124".into());
        next.hits[0].id = "other".into();
        let w = db.watches("s", None).await?.remove(0);
        sqlx::query("CREATE TRIGGER interrupt BEFORE UPDATE ON project_watches BEGIN SELECT raise(ABORT,'interrupted'); END").execute(&db.1).await?;
        assert!(db.record_scan("s", &w, Ok(&next), EVERY + 3).await.is_err());
        sqlx::query("DROP TRIGGER interrupt").execute(&db.1).await?;
        assert_eq!(db.suggestions("s", &[a], 0, 20).await?.0, 0);
        for problem in ["partial", "too_many", "unknown", "limited", "expired"] {
            let w = db.watches("s", None).await?.remove(0);
            assert!(
                db.record_scan("s", &w, Err((problem, Some(EVERY * 30))), EVERY + 4)
                    .await?
            );
            let after = db.watches("s", None).await?.remove(0);
            assert_eq!(after.through.as_deref(), Some("123"));
            assert_eq!(after.success, 1);
            assert!(after.due >= EVERY * 30);
        }
        assert!(db.watches("s", Some(i64::MAX)).await?.is_empty());
        Ok(())
    }
}
