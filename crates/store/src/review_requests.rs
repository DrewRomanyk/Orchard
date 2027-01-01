//! The read-only part of a return to an accepted draft. A worker can name only the numbers
//! in its own brief. Its assessment has no destination, no authority and no operation ID.

use orchard_core::review_requests::Opinion;
use sqlx::{Result, Row, SqliteConnection};

use crate::{
    Store,
    leads::may_act,
    runs::{Ending, close_run},
    values::from_json,
    workers::Worker,
};

pub struct ReviewReading {
    pub publication: i64,
    pub head: String,
    pub result: String,
    pub requests: Vec<ReviewToAssess>,
}

pub struct ReviewToAssess {
    pub number: i64,
    pub place: String,
    pub comments: Vec<(String, String)>,
}

fn named(opinion: Opinion) -> &'static str {
    match opinion {
        Opinion::Question => "question",
        Opinion::Disagree => "disagree",
        Opinion::Inside => "inside",
        Opinion::Outside => "outside",
        Opinion::Unsure => "unsure",
    }
}

/// The brief and the final answer both refer to the snapshot kept when the run was reserved.
/// A later action has to prove again that the same conversation still waits at the source.
async fn reading(tx: &mut SqliteConnection, worker: &Worker) -> Result<Option<ReviewReading>> {
    if !may_act(tx, worker).await? {
        return Ok(None);
    }
    let rows = sqlx::query(
        "SELECT a.publication, b.head, r.summary, q.position, n.place, q.conversation
        FROM review_batches b
        JOIN review_rights a ON a.space=b.space AND a.number=b.allowed_by AND a.ended IS NULL
        JOIN phases p ON p.space=b.space AND p.id=b.phase AND p.review_task=a.task
        JOIN results r ON r.space=b.space AND r.id=b.result AND r.phase=a.builder
            AND r.publication=a.publication AND r.decision='accepted' AND NOT r.superseded
        JOIN sendings s ON s.space=b.space AND s.id=b.sending AND s.task=a.task
            AND s.stood='open' AND s.later IS NULL AND s.commit_id=b.head AND s.is_draft
        JOIN artifact_links l ON l.space=b.space AND l.id=b.link AND l.artifact=s.artifact
            AND l.task=a.task AND l.confirmed AND l.ended IS NULL
        JOIN review_questions q ON q.space=b.space AND q.batch=b.id
        JOIN artifact_news n ON n.space=q.space AND n.seq=q.seq
        WHERE b.space=?1 AND b.phase=?2 AND b.generation=?3
        AND NOT EXISTS (SELECT 1 FROM drops x WHERE x.space=b.space AND x.task=a.task AND x.taken_up IS NULL)
        AND NOT EXISTS (SELECT 1 FROM held_tasks x WHERE x.space=b.space AND x.task=a.task)
        AND NOT EXISTS (SELECT 1 FROM plans x WHERE x.space=b.space AND x.task=a.task AND x.done IS NOT NULL)
        AND a.publication=(SELECT max(number) FROM publications WHERE space=b.space AND task=a.task)
        AND a.revision=(SELECT max(number) FROM revisions WHERE space=b.space AND task=a.task)
        ORDER BY q.position",
    )
    .bind(&worker.space)
    .bind(&worker.phase)
    .bind(worker.generation)
    .fetch_all(tx)
    .await?;
    let Some(first) = rows.first() else {
        return Ok(None);
    };
    let mut requests = Vec::new();
    for row in &rows {
        requests.push(ReviewToAssess {
            number: row.try_get("position")?,
            place: row
                .try_get::<Option<String>, _>("place")?
                .unwrap_or_default(),
            comments: from_json(row.try_get("conversation")?)?,
        });
    }
    Ok(Some(ReviewReading {
        publication: first.try_get("publication")?,
        head: first.try_get("head")?,
        result: first.try_get("summary")?,
        requests,
    }))
}

impl Store {
    pub async fn reviews_to_read(&self, worker: &Worker) -> Result<Option<ReviewReading>> {
        let mut tx = self.write().await?;
        let found = reading(&mut tx, worker).await?;
        tx.commit().await?;
        Ok(found)
    }

    pub async fn assess_reviews(
        &self,
        worker: &Worker,
        opinions: &[(i64, Opinion, String)],
    ) -> Result<Option<bool>> {
        let mut tx = self.write().await?;
        let Some(brief) = reading(&mut tx, worker).await? else {
            tx.commit().await?;
            return Ok(None);
        };
        if brief.requests.len() != opinions.len()
            || brief
                .requests
                .iter()
                .zip(opinions)
                .any(|(q, (n, _, words))| {
                    q.number != *n || words.trim().is_empty() || words.chars().count() > 1200
                })
        {
            return Ok(Some(false));
        }
        for (number, opinion, words) in opinions {
            let saved = sqlx::query(
                "UPDATE review_questions SET opinion=?4,words=?5 WHERE space=?1 AND opinion IS NULL
                AND position=?6 AND batch=(SELECT id FROM review_batches WHERE space=?1 AND phase=?2 AND generation=?3)",
            )
            .bind(&worker.space)
            .bind(&worker.phase)
            .bind(worker.generation)
            .bind(named(*opinion))
            .bind(words)
            .bind(number)
            .execute(&mut *tx)
            .await?;
            if saved.rows_affected() != 1 {
                return Ok(None);
            }
        }
        close_run(&mut tx, worker, Ending::Finished).await?;
        tx.commit().await?;
        Ok(Some(true))
    }

    pub async fn reviews_assessed(&self, worker: &Worker) -> Result<i64> {
        sqlx::query_scalar(
            "SELECT count(*) FROM review_questions q JOIN review_batches b
            ON q.space=b.space AND q.batch=b.id WHERE b.space=? AND b.phase=? AND b.generation=?
            AND q.opinion IS NOT NULL",
        )
        .bind(&worker.space)
        .bind(&worker.phase)
        .bind(worker.generation)
        .fetch_one(&self.0)
        .await
    }
}
