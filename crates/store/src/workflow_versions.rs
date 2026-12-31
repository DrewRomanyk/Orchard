// Decides: data, rights, start
//! Copies only affect future tasks. An existing task never joins this table.
use sqlx::{Result, SqliteConnection};

use crate::{
    Store,
    commands::{Refusal, Tap, Tapped, Touches},
    values::json,
};

#[derive(Debug, Clone)]
pub struct WorkflowVersion {
    pub scope: String,
    pub revision: i64,
    pub source: String,
    pub snapshot: String,
}

pub struct NewWorkflowVersion<'a> {
    pub workflow: &'a str,
    pub project: Option<&'a str>,
    /// Scope and revision resolved on screen. None for the supplied workflow.
    pub base: Option<(&'a str, i64)>,
    pub source: &'a str,
    pub snapshot: &'a str,
}

async fn current(
    tx: &mut SqliteConnection,
    space: &str,
    project: &str,
    id: &str,
) -> Result<Option<(String, i64, String)>> {
    sqlx::query_as(
        "SELECT scope,revision,snapshot FROM workflow_versions
        WHERE space=?1 AND workflow=?2 AND scope IN ('',?3)
        ORDER BY scope=?3 DESC,revision DESC LIMIT 1",
    )
    .bind(space)
    .bind(id)
    .bind(project)
    .fetch_optional(tx)
    .await
}

pub(crate) async fn still_current(
    tx: &mut SqliteConnection,
    space: &str,
    project: &str,
    id: &str,
    text: &str,
) -> Result<bool> {
    Ok(match current(tx, space, project, id).await? {
        Some((_, _, snapshot)) => snapshot == text,
        None => serde_json::from_str::<serde_json::Value>(text)
            .ok()
            .is_none_or(|v| v.get("workflowCopy").is_none()),
    })
}

pub(crate) async fn current_task(
    tx: &mut SqliteConnection,
    space: &str,
    project: &str,
    text: &str,
) -> Result<bool> {
    let snapshot: serde_json::Value = crate::values::from_json(text)?;
    match snapshot["workflow"]["id"].as_str() {
        Some(id) => still_current(tx, space, project, id, text).await,
        None => Ok(snapshot.get("workflowCopy").is_none()),
    }
}

fn what(request: &str) -> String {
    json(&("save workflow", request))
}

impl Store {
    /// A later save applies to future tasks only. The first yes still starts the kept copy.
    pub async fn newer_workflow_copy(
        &self,
        space: &str,
        project: &str,
        workflow: &str,
        kept: &str,
    ) -> Result<bool> {
        let latest = current(&mut *self.0.acquire().await?, space, project, workflow).await?;
        Ok(latest.is_some_and(|(_, _, snapshot)| snapshot != kept))
    }

    pub async fn workflow_versions(
        &self,
        space: &str,
        workflow: &str,
    ) -> Result<Vec<WorkflowVersion>> {
        let rows: Vec<(String, i64, String, String)> = sqlx::query_as(
            "SELECT scope,revision,source,snapshot FROM workflow_versions w
            WHERE space=?1 AND workflow=?2 AND revision=(SELECT max(revision) FROM workflow_versions
            WHERE space=?1 AND workflow=?2 AND scope=w.scope) ORDER BY scope",
        )
        .bind(space)
        .bind(workflow)
        .fetch_all(&self.0)
        .await?;
        Ok(rows
            .into_iter()
            .map(|(scope, revision, source, snapshot)| WorkflowVersion {
                scope,
                revision,
                source,
                snapshot,
            })
            .collect())
    }

    pub async fn saved_workflow(&self, tap: Tap<'_>, request: &str) -> Result<Option<Tapped<i64>>> {
        let mut tx = self.0.begin().await?;
        Ok(tap
            .earlier(&mut tx, &what(request), Touches::NoWork)
            .await?
            .map(Into::into))
    }

    pub async fn save_workflow(
        &self,
        tap: Tap<'_>,
        request: &str,
        new: NewWorkflowVersion<'_>,
    ) -> Result<Tapped<i64>> {
        let mut tx = self.write().await?;
        let what = what(request);
        let touches = new.project.map_or(Touches::NoWork, Touches::Project);
        if let Some(earlier) = tap.earlier(&mut tx, &what, touches).await? {
            return Ok(earlier.into());
        }
        if let Some(project) = new.project
            && (project.is_empty()
                || !sqlx::query_scalar::<_, bool>(
                    "SELECT EXISTS(SELECT 1 FROM projects WHERE space=? AND id=?)",
                )
                .bind(tap.space)
                .bind(project)
                .fetch_one(&mut *tx)
                .await?)
        {
            return Ok(Refusal::Missing.into());
        }
        let scope = new.project.unwrap_or_default();
        let now = current(&mut tx, tap.space, scope, new.workflow).await?;
        // A first project copy also depends on the shared revision it inherited.
        if now.as_ref().map(|(s, n, _)| (s.as_str(), *n)) != new.base {
            return Ok(Refusal::Outdated.into());
        }
        let revision = new
            .base
            .filter(|(s, _)| *s == scope)
            .map_or(1, |(_, n)| n + 1);
        sqlx::query(
            "INSERT INTO workflow_versions(space,workflow,scope,revision,source,snapshot)
                     VALUES (?,?,?,?,?,?)",
        )
        .bind(tap.space)
        .bind(new.workflow)
        .bind(scope)
        .bind(revision)
        .bind(new.source)
        .bind(new.snapshot)
        .execute(&mut *tx)
        .await?;
        tap.record(&mut tx, &what, &revision.to_string(), None)
            .await?;
        tx.commit().await?;
        Ok(Tapped::Done(revision))
    }
}
