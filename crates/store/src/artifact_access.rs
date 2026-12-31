//! The owner's permission on one link limits a rule. It never replaces a rule or the owner's own tap.

use orchard_core::{artifact::Values, needs_person::Action};
use serde::Serialize;
use sha2::{Digest, Sha256};
use sqlx::{Executor, Result, Row, SqliteConnection};

use crate::{
    OfKind, Refusal, Store, Tap, Tapped,
    action_rules::{kind_allowed, what_it_is},
    artifact_links::shown_link,
    commands::Touches,
    overrides,
    tasks::project_of,
    values::json,
};

pub(crate) async fn upgrade(tx: &mut SqliteConnection) -> Result<()> {
    // Older versions saved a number even if only the author and text matched after a lost answer.
    tx.execute(
        "INSERT OR IGNORE INTO earlier_publications(space,link,through,kind_number)
         SELECT l.space,l.id,coalesce((SELECT max(r.number) FROM action_rules r
             WHERE r.space=l.space AND r.project=t.project),0),
             coalesce((SELECT number FROM kind_overrides o
             WHERE o.space=l.space AND o.kind=a.kind AND o.ended_at IS NULL),0)
         FROM artifact_links l JOIN tasks t ON t.space=l.space AND t.id=l.task
         JOIN artifacts a ON a.space=l.space AND a.id=l.artifact
         WHERE l.ended IS NULL AND l.confirmed AND NOT EXISTS
             (SELECT 1 FROM task_results r WHERE r.space=l.space AND r.task=l.task)
         AND NOT EXISTS (SELECT 1 FROM drops d WHERE d.space=l.space AND d.task=l.task AND d.taken_up IS NULL)
         AND EXISTS (SELECT 1 FROM sendings s WHERE s.space=l.space AND s.artifact=l.artifact
             AND s.task=l.task AND s.state='opened' AND s.stood='open' AND s.onto IS NULL)"
    ).await?;
    Ok(())
}

#[derive(Debug, Clone, Serialize)]
pub struct AccessChange {
    pub link: String,
    pub number: i64,
    pub shown: String,
    pub action: String,
    pub allow: bool,
}

#[derive(Debug)]
pub struct LinkAccess {
    pub shown: String,
    pub comment: Option<bool>,
    pub change: Option<bool>,
    pub published: Option<i64>,
    scopes: [Option<String>; 2],
}

const ACTIONS: [&str; 2] = ["comment", "change"];

fn fingerprint(value: &impl Serialize) -> String {
    format!("{:x}", Sha256::digest(json(value)))
}

/// Merge rules, including a command to a bot, keep their own existing checks.
fn class(name: &str, kind: &OfKind, action: &str) -> Option<usize> {
    let act = kind.acts.get(action)?;
    if kind.ends_draft(&act.runs)
        || what_it_is((name, kind), action, &Values::new()).contains(&Action::Merge)
    {
        return None;
    }
    Some(usize::from(!matches!(
        act.runs.as_str(),
        "comment" | "answer"
    )))
}

impl LinkAccess {
    pub(crate) fn missing(&self, name: &str, kind: &OfKind, action: &str) -> Option<&'static str> {
        let index = class(name, kind, action)?;
        ([self.comment, self.change][index] != Some(true)).then_some(ACTIONS[index])
    }
}

pub(crate) async fn read(
    tx: &mut SqliteConnection,
    space: &str,
    artifact: &str,
    task: &str,
    kind: &OfKind,
) -> Result<Option<LinkAccess>> {
    let row = sqlx::query(
        "SELECT l.id,l.number,a.kind,a.version,a.place,a.gone,l.confirmed,
         (SELECT count(*) FROM drops d WHERE d.space=l.space AND d.task=l.task) AS drops,
         (SELECT max(number) FROM action_rules WHERE space=l.space AND project=t.project) AS rules,
         (SELECT through FROM earlier_publications e WHERE e.space=l.space AND e.link=l.id
            AND e.kind_number=?4 AND EXISTS (SELECT 1 FROM sendings s WHERE s.space=l.space
                AND s.task=l.task AND s.artifact=l.artifact AND s.stood='open')) AS published,
         EXISTS (SELECT 1 FROM task_results r WHERE r.space=l.space AND r.task=l.task)
             OR EXISTS (SELECT 1 FROM plans p WHERE p.space=l.space AND p.task=l.task AND p.done IS NOT NULL) AS finished,
         EXISTS (SELECT 1 FROM artifact_actions x WHERE x.space=l.space AND x.task=l.task
             AND x.made=l.artifact AND x.state='did' AND x.id=l.who)
             OR EXISTS (SELECT 1 FROM sendings s WHERE s.space=l.space AND s.task=l.task
                 AND s.artifact=l.artifact AND s.created=1 AND s.onto IS NULL AND s.state='opened'
                 AND NOT EXISTS (SELECT 1 FROM artifact_links prev WHERE prev.space=l.space
                     AND prev.task=l.task AND prev.artifact=l.artifact AND prev.ended IS NOT NULL)) AS made
         FROM artifact_links l JOIN artifacts a ON a.space=l.space AND a.id=l.artifact
         JOIN tasks t ON t.space=l.space AND t.id=l.task
         WHERE l.space=?1 AND l.artifact=?2 AND l.task=?3 AND l.ended IS NULL",
    ).bind(space).bind(artifact).bind(task).bind(kind.over).fetch_optional(&mut *tx).await?;
    let Some(row) = row else {
        return Ok(Some(closed()));
    };
    if row.try_get::<bool, _>("made")? {
        return Ok(None);
    }
    if row.try_get::<bool, _>("gone")?
        || !row.try_get::<bool, _>("confirmed")?
        || row.try_get::<bool, _>("finished")?
        || Touches::Task(task).refused(tx, space).await?.is_some()
    {
        return Ok(Some(closed()));
    }
    let name: &str = row.try_get("kind")?;
    let id: &str = row.try_get("id")?;
    let granted: Vec<(String, String)> =
        sqlx::query_as("SELECT action,scope FROM link_access WHERE space=? AND link=?")
            .bind(space)
            .bind(id)
            .fetch_all(&mut *tx)
            .await?;
    let scopes = [0, 1].map(|index| {
        let acts: Vec<_> = kind
            .acts
            .iter()
            .filter(|(key, act)| !act.may_differ && class(name, kind, key) == Some(index))
            .map(|(key, act)| (key, &act.digest))
            .collect();
        (!acts.is_empty()).then(|| fingerprint(&(name, &kind.digest, kind.over, acts)))
    });
    let [comment, change] = [0, 1].map(|i| {
        scopes[i]
            .as_ref()
            .map(|scope| granted.iter().any(|(a, s)| a == ACTIONS[i] && s == scope))
    });
    let shown = fingerprint(&(
        id,
        row.try_get::<i64, _>("number")?,
        row.try_get::<i64, _>("drops")?,
        row.try_get::<Option<&str>, _>("version")?,
        row.try_get::<Option<&str>, _>("place")?,
        row.try_get::<Option<i64>, _>("rules")?,
        &scopes,
    ));
    Ok(Some(LinkAccess {
        shown,
        comment,
        change,
        published: row.try_get("published")?,
        scopes,
    }))
}

fn closed() -> LinkAccess {
    LinkAccess {
        shown: String::new(),
        comment: None,
        change: None,
        published: None,
        scopes: [None, None],
    }
}

impl Store {
    pub async fn link_access(
        &self,
        space: &str,
        artifact: &str,
        task: &str,
        kind: &OfKind,
    ) -> Result<Option<LinkAccess>> {
        let mut tx = self.0.begin().await?;
        Ok(read(&mut tx, space, artifact, task, kind)
            .await?
            .filter(|one| one.comment.is_some() || one.change.is_some()))
    }

    pub async fn set_access(
        &self,
        tap: Tap<'_>,
        new: &AccessChange,
        kind: &OfKind,
        now: i64,
    ) -> Result<Tapped<String>> {
        let mut tx = self.write().await?;
        let what = json(&("link access", new));
        let (ids, task) = match shown_link(&mut tx, tap, &what, &new.link, Some(new.number)).await?
        {
            Ok(found) => found,
            Err(old) => return Ok(old.map(|ids| ids.artifact)),
        };
        let Some(index) = ACTIONS.iter().position(|name| *name == new.action) else {
            return Ok(Refusal::Outdated.into());
        };
        let Some(access) = read(&mut tx, tap.space, &ids.artifact, &task, kind).await? else {
            return Ok(Refusal::Outdated.into());
        };
        let Some(scope) = access.scopes[index].as_ref() else {
            return Ok(Refusal::Outdated.into());
        };
        let name: String = sqlx::query_scalar("SELECT kind FROM artifacts WHERE space=? AND id=?")
            .bind(tap.space)
            .bind(&ids.artifact)
            .fetch_one(&mut *tx)
            .await?;
        if access.shown != new.shown
            || [access.comment, access.change][index] != Some(!new.allow)
            || !kind_allowed(&mut tx, tap.space, &ids.artifact, &kind.digest).await?
            || overrides::counts(&mut tx, tap.space, &name)
                .await?
                .unwrap_or(0)
                != kind.over
        {
            return Ok(Refusal::Outdated.into());
        }
        write(&mut tx, tap, &ids.link, index, new.allow, scope, now).await?;
        let project = project_of(&mut tx, tap.space, &task).await?;
        tap.record(&mut tx, &what, &ids.artifact, project.as_deref())
            .await?;
        tx.commit().await?;
        Ok(Tapped::Done(ids.artifact))
    }
}

async fn write(
    tx: &mut SqliteConnection,
    tap: Tap<'_>,
    link: &str,
    index: usize,
    allow: bool,
    scope: &str,
    now: i64,
) -> Result<()> {
    if allow {
        sqlx::query("INSERT OR REPLACE INTO link_access(space,link,action,scope,owner,at) VALUES(?,?,?,?,?,?)")
            .bind(tap.space).bind(link).bind(ACTIONS[index]).bind(scope).bind(tap.owner).bind(now).execute(&mut *tx).await?;
    } else {
        sqlx::query("DELETE FROM link_access WHERE space=? AND link=? AND action=?")
            .bind(tap.space)
            .bind(link)
            .bind(ACTIONS[index])
            .execute(&mut *tx)
            .await?;
    }
    sqlx::query("UPDATE artifact_links SET number=number+1 WHERE space=? AND id=?")
        .bind(tap.space)
        .bind(link)
        .execute(&mut *tx)
        .await?;
    sqlx::query("DELETE FROM earlier_publications WHERE space=? AND link=?")
        .bind(tap.space)
        .bind(link)
        .execute(tx)
        .await?;
    Ok(())
}
