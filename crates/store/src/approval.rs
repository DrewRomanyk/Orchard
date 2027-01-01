// Decides: rights, start
//! Read the queues on both sides of the publication, in its own transaction.
use std::collections::BTreeSet;

use orchard_core::merging::{
    InOrchard,
    confirmed::{Next, Step},
};
use sqlx::{Connection, Result, SqliteConnection};

use crate::{
    ActionProgress, ApprovalLinks, ArtifactView, ReviewAt, RuleHere, SendingView, Store, ToCreate,
    ToStart, beforehand, confirmed_actions, wishes,
};

pub struct AtApproval {
    pub artifact: ArtifactView,
    pub lines: BTreeSet<String>,
    pub rules: Vec<RuleHere>,
    pub source: Option<(InOrchard, String)>,
    pub progress: Option<ActionProgress>,
    pub confirmed: Option<(i64, Step, bool)>,
}

#[derive(Default)]
pub(crate) struct ApprovalState {
    whole: Vec<String>,
    openings: Vec<ToCreate>,
    resumes: Vec<SendingView>,
    starts: Vec<ToStart>,
    linked: Vec<AtApproval>,
}

pub struct ApprovalEffects {
    pub endings: Vec<(String, Option<ToCreate>)>,
    pub openings: Vec<ToCreate>,
    pub resumes: Vec<SendingView>,
    pub starts: Vec<(ToStart, String, String)>,
    pub scheduled: BTreeSet<String>,
    pub before: Vec<AtApproval>,
    pub after: Vec<AtApproval>,
}

impl ApprovalState {
    pub(crate) async fn read(
        tx: &mut SqliteConnection,
        space: &str,
        task: &str,
        links: &ApprovalLinks,
    ) -> Result<Self> {
        // A pause delays every queue. Compare both sides after the same resume,
        // then discard even the change notices before the real publication proceeds.
        let paused: BTreeSet<String> = sqlx::query_scalar(
            "SELECT t.id FROM tasks t JOIN pauses p USING(space,project)
             WHERE t.space=? AND p.ended_at IS NULL",
        )
        .bind(space)
        .fetch_all(&mut *tx)
        .await?
        .into_iter()
        .collect();
        if paused.is_empty() {
            return Box::pin(Self::queues(tx, space, task, links, &paused)).await;
        }
        let held: BTreeSet<String> =
            sqlx::query_scalar("SELECT task FROM held_tasks WHERE space=?")
                .bind(space)
                .fetch_all(&mut *tx)
                .await?
                .into_iter()
                .collect();
        let mut save = tx.begin().await?;
        sqlx::query(
            "UPDATE pauses SET ended_by='preview', ended_at=at WHERE space=? AND ended_at IS NULL",
        )
        .bind(space)
        .execute(&mut *save)
        .await?;
        let mut state = Box::pin(Self::queues(&mut save, space, task, links, &paused)).await?;
        save.rollback().await?;
        for start in &mut state.starts {
            start.paused = held.contains(&start.task);
        }
        Ok(state)
    }

    async fn queues(
        tx: &mut SqliteConnection,
        space: &str,
        task: &str,
        links: &ApprovalLinks,
        paused: &BTreeSet<String>,
    ) -> Result<Self> {
        let mut state = Self {
            whole: wishes::whole(tx, space, task).await?,
            openings: wishes::due(tx, space, Some(task), None).await?,
            starts: beforehand::armed(tx, space).await?,
            ..Self::default()
        };
        for (of, sending) in Store::half_in(tx, space).await? {
            if of == task
                && let Some(one) =
                    Store::resume_in(tx, space, task, (&sending.id, sending.tries)).await?
            {
                state.resumes.push(one);
            }
        }
        if links.kinds.is_empty() {
            return Ok(state);
        }
        let mut there = crate::artifacts::views(tx, space, None).await?;
        there.retain(|a| a.links.iter().any(|l| l.task == task));
        let ids: Vec<_> = there.iter().map(|a| a.id.as_str()).collect();
        let mut lines = Store::linked_changes_in(tx, space, &ids).await?;
        for artifact in there {
            let id = &artifact.id;
            let Some(kind) = links.kinds.get(id) else {
                continue;
            };
            let mut rules = Store::rules_here_in(tx, space, id, kind, links.now).await?;
            for one in &mut rules {
                one.standing.paused = paused.contains(&one.task);
            }
            let source = if kind.merge.is_some() {
                Some(crate::holds::in_orchard(tx, (space, id), &artifact.version, None).await?)
            } else {
                None
            };
            let progress = Store::action_progress_in(tx, space, &artifact, "merge").await?;
            let mut confirmed = None;
            if let Some(yes) = confirmed_actions::latest(tx, space, id).await?
                && yes.ended.is_none()
            {
                let at = ReviewAt {
                    task: &yes.task,
                    artifact: id,
                    sending: &yes.sending,
                    result: &yes.result,
                    target: &yes.target,
                    kind,
                    places: links.places.get(id).map_or(&[], Vec::as_slice),
                };
                if let Next::Start(step) = yes.next(tx, space, &at, yes.progress).await? {
                    confirmed = Some((yes.number, step, paused.contains(&yes.task)));
                }
            }
            state.linked.push(AtApproval {
                lines: lines.remove(id).unwrap_or_default(),
                artifact,
                rules,
                source,
                progress,
                confirmed,
            });
        }
        Ok(state)
    }

    pub(crate) async fn difference(
        self,
        tx: &mut SqliteConnection,
        space: &str,
        task: &str,
        links: &ApprovalLinks,
    ) -> Result<ApprovalEffects> {
        let after = Self::read(tx, space, task, links).await?;
        // The ordinary selection skips paused projects. For an ending, include what
        // the same right can send when the owner lets the project go on.
        let endings = wishes::endings(tx, space, task, self.whole).await?;
        let openings = after
            .openings
            .into_iter()
            .filter(|one| {
                !self.openings.contains(one) && !endings.iter().any(|(id, _)| *id == one.result)
            })
            .collect();
        let resumes = after
            .resumes
            .into_iter()
            .filter(|one| !self.resumes.contains(one))
            .collect();
        let mut starts = vec![];
        for start in after.starts {
            if start.needs.is_none()
                && !self.starts.contains(&start)
                && let Some(summary) = crate::read::summaries(tx, space, Some(&start.task))
                    .await?
                    .pop()
                && let Some(phase) = summary.phases.iter().find(|p| p.id == start.phase)
            {
                starts.push((start, summary.title, phase.name.clone()));
            }
        }
        let scheduled =
            sqlx::query_scalar("SELECT artifact FROM rollouts WHERE space=? AND ended IS NULL")
                .bind(space)
                .fetch_all(&mut *tx)
                .await?
                .into_iter()
                .collect();
        Ok(ApprovalEffects {
            scheduled,
            endings,
            openings,
            resumes,
            starts,
            before: self.linked,
            after: after.linked,
        })
    }
}
