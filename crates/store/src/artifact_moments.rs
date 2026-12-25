//! What happened to a task, for the kinds of what is linked to it. The schema writes each moment in
//! the same step as what happened, so none is lost. A kind can answer with drafts for the owner.

use orchard_core::artifact::Values;
use sqlx::{Result, Row, sqlite::SqliteRow};

use crate::{
    Store,
    artifact_actions::{ActionWords, MOST_WANTED},
    artifacts::values_json,
    values::{json, new_id},
};

/// How often a program is asked about one moment if it gives no answer, and how long the first wait
/// is. Each one after it is five times as long.
const TRIES: i64 = 5;
const FIRST_WAIT: i64 = 60_000;

/// A moment that a kind did not hear of yet, and that is still true.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct MomentView {
    pub number: i64,
    pub name: String,
    pub at: i64,
    pub kind: String,
    pub artifact: String,
    pub theirs: String,
    pub version: String,
    pub task: String,
    pub task_title: String,
    /// ID and name.
    pub phase: Option<(String, String)>,
    /// The commit of the result that it is about.
    pub commit: Option<String>,
}

/// What a kind proposes, in the words that the owner will read.
#[derive(Clone, Debug)]
pub struct KindProposes {
    pub action: String,
    pub input: Values,
    pub words: ActionWords,
    pub why: String,
}

impl Store {
    /// The oldest first. One whose reason is over is gone.
    pub async fn moments(&self, space: &str, now: i64) -> Result<Vec<MomentView>> {
        let old: bool = sqlx::query_scalar(
            "SELECT EXISTS (SELECT 1 FROM moments_now WHERE space=? AND told=0 AND counts=0)",
        )
        .bind(space)
        .fetch_one(&self.0)
        .await?;
        if old {
            let gone = sqlx::query(
                "DELETE FROM artifact_moments WHERE number IN
                    (SELECT number FROM moments_now WHERE space=? AND told=0 AND counts=0)",
            );
            self.change(gone.bind(space)).await?;
        }
        let rows = sqlx::query(
            "SELECT m.number, m.name, m.at, a.kind, a.id AS artifact, a.theirs, a.version,
                t.id AS task, t.title, p.id AS phase, p.name AS phase_name, r.files
            FROM moments_now m JOIN artifacts a ON a.space=m.space AND a.id=m.artifact
            JOIN tasks t ON t.space=m.space AND t.id=m.task
            LEFT JOIN phases p ON p.space=m.space AND p.id=m.phase
            LEFT JOIN results r ON r.space=m.space AND r.id=m.result
            WHERE m.space=? AND m.told=0 AND m.counts=1 AND m.not_before<=? AND a.reading>0
            ORDER BY m.number",
        )
        .bind(space)
        .bind(now)
        .fetch_all(&self.0)
        .await?;
        rows.iter().map(view).collect()
    }

    /// The kind does not want to hear of these.
    pub async fn forget_moments(&self, space: &str, numbers: &[i64]) -> Result<()> {
        let gone = sqlx::query(
            "DELETE FROM artifact_moments WHERE space=? AND told=0
            AND number IN (SELECT value FROM json_each(?))",
        );
        self.change(gone.bind(space).bind(json(&numbers))).await?;
        Ok(())
    }

    /// Its program gave no answer. After some tries nobody asks again.
    pub async fn moment_failed(&self, space: &str, number: i64, now: i64) -> Result<()> {
        let mut tx = self.write().await?;
        let tries: Option<i64> = sqlx::query_scalar(
            "UPDATE artifact_moments SET tries=tries+1 WHERE space=? AND number=? AND told=0
            RETURNING tries",
        )
        .bind(space)
        .bind(number)
        .fetch_optional(&mut *tx)
        .await?;
        let Some(tries) = tries else {
            return Ok(());
        };
        let last = tries >= TRIES;
        let then = match last {
            true => "DELETE FROM artifact_moments WHERE number=?1 AND ?2>0",
            false => "UPDATE artifact_moments SET not_before=?2 WHERE number=?1",
        };
        let wait = FIRST_WAIT * 5_i64.pow(u32::try_from(tries - 1).unwrap_or(0).min(4));
        sqlx::query(then)
            .bind(number)
            .bind(now + wait)
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(())
    }

    /// Keep what a kind proposed, each as a draft for the owner. The same one for the same version is
    /// not made twice, also if the owner said no to it. If the reason or the version is another one by
    /// now, nothing is kept, and the kind is asked again if the moment still counts.
    pub async fn keep_proposals(
        &self,
        space: &str,
        moment: &MomentView,
        proposed: &[KindProposes],
        digest: &str,
        now: i64,
    ) -> Result<()> {
        let mut tx = self.write().await?;
        let still: Option<bool> = sqlx::query_scalar(
            "SELECT m.counts=1 AND a.version=? AND a.gone=0 FROM moments_now m
            JOIN artifacts a ON a.space=m.space AND a.id=m.artifact
            WHERE m.space=? AND m.number=? AND m.told=0",
        )
        .bind(&moment.version)
        .bind(space)
        .bind(moment.number)
        .fetch_optional(&mut *tx)
        .await?;
        if still != Some(true) {
            return Ok(());
        }
        let mut kept = false;
        for one in proposed {
            let input = values_json(&one.input);
            let id = new_id(&mut tx, "x").await?;
            let new = sqlx::query(
                "INSERT INTO artifact_actions(space,id,artifact,action,input,version,digest,words,
                    state,by,moment,task,why,at)
                SELECT ?1,?2,?3,?4,?5,?6,?7,?8,'asks','kind',?9,?10,?11,?12
                WHERE NOT EXISTS (SELECT 1 FROM artifact_actions x WHERE x.space=?1
                    AND x.artifact=?3 AND x.action=?4 AND x.input=?5 AND x.version=?6
                    AND (x.state='asks' OR x.moment IS NOT NULL AND x.state<>'outdated'))
                AND (SELECT count(*) FROM artifact_actions x WHERE x.space=?1 AND x.artifact=?3
                    AND x.state='asks')<?13",
            )
            .bind(space)
            .bind(id)
            .bind(&moment.artifact)
            .bind(&one.action)
            .bind(input)
            .bind(&moment.version)
            .bind(digest)
            .bind(json(&one.words))
            .bind(moment.number)
            .bind(&moment.task)
            .bind(&one.why)
            .bind(now)
            .bind(i64::try_from(MOST_WANTED).unwrap_or(i64::MAX))
            .execute(&mut *tx)
            .await?;
            kept |= new.rows_affected() > 0;
        }
        // Only a draft needs to know later whether its reason still counts.
        let over = match kept {
            true => "UPDATE artifact_moments SET told=1 WHERE number=?",
            false => "DELETE FROM artifact_moments WHERE number=?",
        };
        let over = sqlx::query(over).bind(moment.number);
        over.execute(&mut *tx).await?;
        tx.commit().await
    }
}

fn view(row: &SqliteRow) -> Result<MomentView> {
    let phase: Option<String> = row.try_get("phase")?;
    Ok(MomentView {
        number: row.try_get("number")?,
        name: row.try_get("name")?,
        at: row.try_get("at")?,
        kind: row.try_get("kind")?,
        artifact: row.try_get("artifact")?,
        theirs: row.try_get("theirs")?,
        version: row.try_get("version")?,
        task: row.try_get("task")?,
        task_title: row.try_get("title")?,
        phase: phase.zip(row.try_get("phase_name")?),
        commit: row.try_get("files")?,
    })
}
