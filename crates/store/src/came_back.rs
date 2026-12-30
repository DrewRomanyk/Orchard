//! What the owner's rules let happen outside rests for a task that came back: they took it up again, or opened its
//! complete initiative again. So nothing leaves in the moment after that tap. A rule that would act asks the owner
//! instead, and one more tap lets the rules act for the task again. See decision 003.

use std::collections::BTreeSet;

use sqlx::{Result, SqliteConnection};

use crate::{
    Store,
    artifact_actions::{ActionWords, same_question},
    commands::{Refusal, Tap, Tapped, Touches},
    sendings,
    tasks::project_of,
    values::{from_json, json},
    wishes::{self, ToCreate},
};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CameBack {
    TakenUp,
    OpenedAgain,
}

impl CameBack {
    pub(crate) const ALL: [Self; 2] = [Self::TakenUp, Self::OpenedAgain];

    /// Why a rule asks, for the owner. The questions of a right to open are found by it again.
    pub fn says(self) -> &'static str {
        match self {
            Self::TakenUp => "You took this task up again, so your rules ask you first.",
            Self::OpenedAgain => {
                "You opened the initiative of this task again, so your rules ask you first."
            }
        }
    }
}

/// One of the things that rules would do now.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Would {
    Act {
        title: String,
        /// What is different after it, in the words of its kind.
        changes: String,
        artifact: String,
        /// The title of that.
        on: String,
        /// An agent proposed it, so nothing happens at once. It still waits for the owner's yes.
        still_asks: bool,
    },
    /// Open something new for the work.
    Open {
        /// An agent asked for it, so it still waits for the owner's yes too.
        still_asks: bool,
    },
    /// Go on with the opening that was cut short, or that is on its way and stops at its next step.
    GoOn,
}

/// A task for which rules rest.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RestView {
    pub task: String,
    pub title: String,
    /// On the one clock. Coming back once more is another rest.
    pub since: i64,
    pub because: CameBack,
    /// Its project is paused. Rules ask nothing new then, so nobody can say what would happen, and no tap counts.
    pub paused: bool,
    /// What happens at once when they act again, each with the ID of its question. Equal questions have the same.
    pub then: Vec<(String, Would)>,
}

#[derive(Clone, Copy, Debug)]
pub enum RestsAt<'a> {
    Task(&'a str),
    /// Every task of it.
    Initiative(&'a str),
    /// Every task that has it.
    Artifact(&'a str),
}

/// A [`RestView`] as it was on screen.
#[derive(Clone, Debug)]
pub struct LetAct {
    pub task: String,
    pub since: i64,
    pub then: BTreeSet<String>,
    /// Not from the screen: what the Host just looked at, so if it is still due, it opens nothing. Another one would,
    /// and nobody saw it.
    pub looked_at: Vec<ToCreate>,
    /// What [`Store::rules_rest_on`] gave before the Host looked what rules would do there. Anything else can let another
    /// rule act, and nobody saw that either.
    pub rests_on: String,
}

/// From now on rules rest for this task.
pub(crate) async fn rest(
    tx: &mut SqliteConnection,
    space: &str,
    task: &str,
    at: i64,
) -> Result<()> {
    sqlx::query(
        "INSERT INTO resting_rules(space,task,at) VALUES (?,?,?)
        ON CONFLICT (space,task) DO UPDATE SET at=excluded.at, initiative=NULL",
    )
    .bind(space)
    .bind(task)
    .bind(at)
    .execute(tx)
    .await?;
    Ok(())
}

/// The same for all tasks of an initiative that is opened again. A flag of theirs stands still too, until the owner
/// lets it go on. Nobody has it yet, or the initiative could not have been completed.
pub(crate) async fn rest_all(
    tx: &mut SqliteConnection,
    space: &str,
    initiative: &str,
    at: i64,
) -> Result<()> {
    sqlx::query(
        "INSERT INTO resting_rules(space,task,at,initiative)
        SELECT space,task,?3,initiative FROM members WHERE space=?1 AND initiative=?2
        ON CONFLICT (space,task) DO UPDATE SET at=excluded.at, initiative=excluded.initiative",
    )
    .bind(space)
    .bind(initiative)
    .bind(at)
    .execute(&mut *tx)
    .await?;
    sqlx::query(
        "UPDATE rollouts SET paused=turn+1, turn=turn+1 WHERE space=?1 AND ended IS NULL AND paused IS NULL
        AND task IN (SELECT task FROM members WHERE space=?1 AND initiative=?2)",
    )
    .bind(space)
    .bind(initiative)
    .execute(tx)
    .await?;
    Ok(())
}

/// **The one question.** Whether rules rest for this task now, and why. Whoever acts without a tap asks it in the
/// transaction that writes that down, and again right before anything leaves.
pub(crate) async fn came_back(
    tx: &mut SqliteConnection,
    space: &str,
    task: &str,
) -> Result<Option<CameBack>> {
    let row: Option<bool> = sqlx::query_scalar(
        "SELECT initiative IS NOT NULL FROM resting_rules WHERE space=? AND task=?",
    )
    .bind(space)
    .bind(task)
    .fetch_optional(tx)
    .await?;
    Ok(row.map(why))
}

fn why(opened: bool) -> CameBack {
    match opened {
        true => CameBack::OpenedAgain,
        false => CameBack::TakenUp,
    }
}

/// Without those that are over. Their rules do nothing anyway.
async fn rests(tx: &mut SqliteConnection, space: &str, at: RestsAt<'_>) -> Result<Vec<RestView>> {
    let (which, id) = match at {
        RestsAt::Task(id) => ("r.task=?2", id),
        RestsAt::Initiative(id) => (
            "r.task IN (SELECT task FROM members WHERE space=?1 AND initiative=?2)",
            id,
        ),
        RestsAt::Artifact(id) => (
            "r.task IN (SELECT task FROM artifact_links WHERE space=?1 AND artifact=?2 AND ended IS NULL)",
            id,
        ),
    };
    let rows: Vec<(String, String, i64, bool, bool)> = sqlx::query_as(&format!(
        "SELECT r.task, t.title, r.at, r.initiative IS NOT NULL, EXISTS (SELECT 1 FROM pauses p
            WHERE p.space=t.space AND p.project=t.project AND p.ended_at IS NULL) FROM resting_rules r
        JOIN tasks t ON t.space=r.space AND t.id=r.task WHERE r.space=?1 AND {which} ORDER BY t.rowid"
    ))
    .bind(space)
    .bind(id)
    .fetch_all(&mut *tx)
    .await?;
    let mut all = Vec::new();
    for (task, title, since, opened, paused) in rows {
        if Touches::Task(&task).refused(tx, space).await?.is_some() {
            continue;
        }
        let then = then(tx, space, &task).await?;
        all.push(RestView {
            task,
            title,
            since,
            because: why(opened),
            paused,
            then,
        });
    }
    Ok(all)
}

async fn then(tx: &mut SqliteConnection, space: &str, task: &str) -> Result<Vec<(String, Would)>> {
    let acts: Vec<(String, String, String, String, bool)> = sqlx::query_as(concat!(
        "SELECT coalesce((SELECT y.id FROM artifact_actions y WHERE y.state='asks' AND ",
        same_question!(),
        " ORDER BY y.rowid LIMIT 1), x.id), x.words, a.id, a.title, x.by<>'rule' FROM artifact_actions x
        JOIN artifacts a ON a.space=x.space AND a.id=x.artifact
        WHERE x.space=? AND x.task=? AND x.rests<>'' AND x.state='asks' ORDER BY x.rowid"
    ))
    .bind(space)
    .bind(task)
    .fetch_all(&mut *tx)
    .await?;
    let mut all = Vec::new();
    for (id, words, artifact, on, still_asks) in acts {
        let ActionWords { title, changes, .. } = from_json(&words)?;
        all.push((
            id,
            Would::Act {
                title,
                changes,
                artifact,
                on,
                still_asks,
            },
        ));
    }
    if let Some((id, still_asks)) = wishes::asks_for_rest(tx, space, task).await? {
        all.push((id, Would::Open { still_asks }));
    }
    if let Some(sending) = sendings::rests(tx, space, task).await? {
        all.push((sending, Would::GoOn));
    }
    Ok(all)
}

/// Everything at which a rule could begin to act for this task, beside the time: how its artifacts are and what holds
/// rules back there, and what the owner lets them do. Only to compare.
async fn rest_on(tx: &mut SqliteConnection, space: &str, task: &str) -> Result<String> {
    sqlx::query_scalar(
        "WITH project AS (SELECT project AS id FROM tasks WHERE space=?1 AND id=?2)
        SELECT json_array(
            (SELECT json_group_array(json_array(l.id, l.confirmed, a.reading,
                a.gone=0 AND (a.why IS NOT NULL OR a.read_at IS NULL), a.in_a_row, a.place, a.place_before,
                (SELECT count(*) FROM rollouts r WHERE r.space=a.space AND r.artifact=a.id AND r.ended IS NULL),
                (SELECT group_concat(x.id || x.state) FROM artifact_actions x WHERE x.space=a.space AND x.artifact=a.id
                    AND x.state IN ('running','unsure','asked'))))
                FROM (SELECT * FROM artifact_links WHERE space=?1 AND task=?2 AND ended IS NULL ORDER BY id) l
                JOIN artifacts a ON a.space=l.space AND a.id=l.artifact),
            (SELECT json_group_array(number) FROM (SELECT number FROM action_rules
                WHERE space=?1 AND project=(SELECT id FROM project) AND ended_at IS NULL ORDER BY number)),
            (SELECT json_array(max(number), count(ended_at)) FROM pauses
                WHERE space=?1 AND project=(SELECT id FROM project)),
            (SELECT json_group_array(number) FROM (SELECT number FROM kind_yes
                WHERE space=?1 AND ended_at IS NULL ORDER BY number)),
            (SELECT json_group_array(json_array(kind, number)) FROM (SELECT kind, number FROM kind_overrides
                WHERE space=?1 AND ended_at IS NULL ORDER BY kind)))",
    )
    .bind(space)
    .bind(task)
    .fetch_one(tx)
    .await
}

impl Store {
    /// For [`LetAct::rests_on`].
    pub async fn rules_rest_on(&self, space: &str, task: &str) -> Result<String> {
        rest_on(&mut *self.0.acquire().await?, space, task).await
    }

    /// The tasks there for which rules rest, also if no rule would do anything for them now.
    pub async fn resting_rules(&self, space: &str, at: RestsAt<'_>) -> Result<Vec<RestView>> {
        rests(&mut *self.0.begin().await?, space, at).await
    }

    /// The owner lets their rules act again for these tasks, as they were on screen. Whatever a rule asked for them
    /// is no question any more, and the Host looks what happens now.
    pub async fn let_rules_act(
        &self,
        tap: Tap<'_>,
        at: RestsAt<'_>,
        shown: &[LetAct],
    ) -> Result<Tapped<()>> {
        let space = tap.space;
        let (touches, id) = match at {
            RestsAt::Task(id) => (Touches::Task(id), id),
            RestsAt::Initiative(id) => (Touches::Initiative(id), id),
            RestsAt::Artifact(id) => (Touches::NoWork, id),
        };
        let named: Vec<_> = shown
            .iter()
            .map(|one| (&one.task, one.since, &one.then))
            .collect();
        let what = json(&("let rules act", id, named));
        let mut tx = self.write().await?;
        if let Some(earlier) = tap.earlier(&mut tx, &what, touches).await? {
            return Ok(earlier.into());
        }
        let now = rests(&mut tx, space, at).await?;
        let is_so = |shown: &LetAct| {
            now.iter().any(|one| {
                let then: BTreeSet<_> = one.then.iter().map(|(id, _)| id).collect();
                !one.paused
                    && (&one.task, one.since) == (&shown.task, shown.since)
                    && then.into_iter().eq(&shown.then)
            })
        };
        if shown.is_empty() || !shown.iter().all(is_so) {
            return Ok(Refusal::Outdated.into());
        }
        for one in shown {
            let missed = wishes::not_asked(&mut tx, space, &one.task).await?;
            if missed.is_some_and(|due| !one.looked_at.contains(&due)) {
                return Ok(Refusal::Outdated.into());
            }
            if rest_on(&mut tx, space, &one.task).await? != one.rests_on {
                return Ok(Refusal::Outdated.into());
            }
        }
        for LetAct { task, .. } in shown {
            sqlx::query("DELETE FROM resting_rules WHERE space=? AND task=?")
                .bind(space)
                .bind(task)
                .execute(&mut *tx)
                .await?;
            // Also one that an agent proposed a moment ago, of which nobody asked its rule yet.
            sqlx::query(
                "UPDATE artifact_actions SET rests='' WHERE space=? AND task=? AND by<>'rule' AND state='asks'",
            )
            .bind(space)
            .bind(task)
            .execute(&mut *tx)
            .await?;
            ask_no_more(
                &mut tx,
                space,
                task,
                "You let your rules act for this task again.",
            )
            .await?;
            wishes::rests_no_more(&mut tx, space, task).await?;
        }
        let project = project_of(&mut tx, space, &shown[0].task).await?;
        tap.record(&mut tx, &what, id, project.as_deref()).await?;
        tx.commit().await?;
        Ok(Tapped::Done(()))
    }
}

/// Nobody has to answer what rules asked for this task.
pub(crate) async fn ask_no_more(
    tx: &mut SqliteConnection,
    space: &str,
    task: &str,
    why: &str,
) -> Result<()> {
    sqlx::query(
        "UPDATE artifact_actions SET state='outdated', why=?,
            ended_at=CAST(unixepoch('subsec')*1000 AS INTEGER)
        WHERE space=? AND task=? AND by='rule' AND state='asks'",
    )
    .bind(why)
    .bind(space)
    .bind(task)
    .execute(tx)
    .await?;
    Ok(())
}
