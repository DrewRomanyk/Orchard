//! What somebody besides the owner wants to open for the work of a task, and the right that the owner gave
//! for that. A wish is about what one run hands in. Whether it still fits is read from the work each time,
//! so nobody has to remember to end it. See decision 014.

use orchard_core::{
    Pace, RunFor,
    artifact::{Choice, Limit, Value, Values, Who},
    may_create::{Bound, Right},
};
use serde::{Deserialize, Serialize};
use sqlx::{Result, Row, SqliteConnection, sqlite::SqliteRow};

use crate::{
    Store, Worker,
    action_rules::{choice, name, stored},
    artifacts::{values, values_json},
    commands::{Refusal, Tap, Tapped, Touches},
    leads::may_act,
    pauses::{For, pace},
    values::{PhaseFacts, from_json, json, new_id},
};

/// The action of a rule that is about opening something new.
const CREATE: &str = "create";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum WishBy {
    Agent,
    Lead,
    /// Nobody asked. A rule of the owner lets it happen by itself, and something spoke against it.
    Rule,
}

impl WishBy {
    const ALL: [(Self, &'static str); 3] = [
        (Self::Agent, "agent"),
        (Self::Lead, "lead"),
        (Self::Rule, "rule"),
    ];

    fn name(self) -> &'static str {
        let mut all = Self::ALL.iter();
        all.find(|(one, _)| *one == self)
            .map_or("rule", |(_, name)| name)
    }

    /// Whether the right of `who` covers this one.
    pub fn may(self, who: Who) -> bool {
        match who {
            Who::Owner => false,
            Who::Lead => self == Self::Lead,
            Who::Worker => self == Self::Agent,
            Who::ByItself => true,
        }
    }
}

/// Why nobody can send it any more.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Old {
    Dropped,
    /// Its result was sent back, taken back or left out.
    NotAccepted,
    /// Another run works on it or did since.
    OtherRun,
    /// What was accepted in the end has another commit.
    OtherCommit,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum WishState {
    /// Until all of the task is accepted.
    Waits,
    /// Everything is accepted, so the owner can send it.
    Asks,
    Old(Old),
    /// Something was sent for this work, with it or without.
    Sent,
    Declined,
}

#[derive(Clone, Debug, PartialEq)]
pub struct WishView {
    pub id: String,
    pub task: String,
    pub by: WishBy,
    pub input: Values,
    pub why: String,
    /// Stands for the place, who opens it there, and how.
    pub how: String,
    /// Why it waits for the owner although a rule of theirs covers it, or empty.
    pub problem: String,
    pub state: WishState,
    pub at: i64,
}

#[derive(Clone, Copy, Debug)]
pub struct NewWish<'a> {
    pub task: &'a str,
    pub input: &'a Values,
    pub why: &'a str,
    pub how: &'a str,
}

#[derive(Clone, Debug, PartialEq)]
pub enum Wished {
    /// The new one, or the same one from before with how it stands now.
    There(Box<WishView>),
    /// The run is over.
    Fenced,
    /// This task is none of its business.
    NotTheirs,
    /// Nobody handed in any work for it yet.
    NoResult,
    /// This work was sent already.
    IsSent,
    Refused(Refusal),
}

/// The right that the owner gave for a project.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CreateRule {
    pub number: i64,
    pub kind: String,
    pub right: Right,
    pub says: String,
    /// Stands for how this kind opened one there on screen.
    pub digest: String,
    pub by: String,
    pub at: i64,
}

/// One that a right can cover now.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ToCreate {
    pub project: String,
    pub task: String,
    pub result: String,
}

/// What has to be so in the step that writes down what a rule sends.
#[derive(Clone, Copy, Debug)]
pub struct Holds<'a> {
    pub rule: i64,
    pub digest: &'a str,
    pub wish: Option<&'a str>,
}

#[derive(Serialize, Deserialize)]
struct StoredBound {
    host: String,
    repository: String,
    base: String,
    public: bool,
    internal: bool,
    author: String,
    by_itself: Vec<String>,
}

/// The one that is open, or the newest of all of them.
const NEWEST: &str = "SELECT * FROM create_wishes WHERE space=?1 AND task=?2
    ORDER BY state='open' DESC, rowid DESC LIMIT 1";

async fn view(tx: &mut SqliteConnection, space: &str, row: &SqliteRow) -> Result<WishView> {
    let by: String = row.try_get("by")?;
    let mut all = WishBy::ALL.iter();
    let task: String = row.try_get("task")?;
    let state = match row.try_get("state")? {
        "sent" => WishState::Sent,
        "declined" => WishState::Declined,
        "replaced" => WishState::Old(Old::OtherRun),
        _ => {
            let (phase, generation) = (row.try_get("phase")?, row.try_get("generation")?);
            stands(tx, space, &task, (phase, generation)).await?
        }
    };
    Ok(WishView {
        id: row.try_get("id")?,
        by: all
            .find(|(_, name)| *name == by)
            .map_or(WishBy::Rule, |(by, _)| *by),
        input: values(row.try_get("input")?)?,
        why: row.try_get("why")?,
        how: row.try_get("how")?,
        problem: row.try_get("problem")?,
        at: row.try_get("at")?,
        task,
        state,
    })
}

/// How an open one stands that is about what this run hands in.
async fn stands(
    tx: &mut SqliteConnection,
    space: &str,
    task: &str,
    (phase, generation): (&str, i64),
) -> Result<WishState> {
    type Facts = (bool, bool, bool, bool, Option<String>, Option<String>);
    let (dropped, newer, undone, declined, own, whole): Facts = sqlx::query_as(
        "SELECT EXISTS (SELECT 1 FROM drops WHERE space=?1 AND task=?2 AND taken_up IS NULL),
            EXISTS (SELECT 1 FROM workers WHERE space=?1 AND phase=?3 AND generation>?4),
            EXISTS (SELECT 1 FROM results WHERE space=?1 AND phase=?3 AND generation=?4
                AND (superseded=1 OR decision='sent_back')),
            EXISTS (SELECT 1 FROM results r JOIN create_wishes n ON n.space=r.space
                AND n.task=?2 AND n.state='declined'
                JOIN results o ON o.space=n.space AND o.phase=n.phase AND o.generation=n.generation
                WHERE r.space=?1 AND r.phase=?3 AND r.generation=?4
                AND o.superseded=0 AND o.files=r.files),
            (SELECT files FROM results WHERE space=?1 AND phase=?3 AND generation=?4
                AND superseded=0 AND decision='accepted'),
            (SELECT files FROM task_results WHERE space=?1 AND task=?2)",
    )
    .bind(space)
    .bind(task)
    .bind(phase)
    .bind(generation)
    .fetch_one(tx)
    .await?;
    Ok(match (own, whole) {
        _ if dropped => WishState::Old(Old::Dropped),
        _ if undone => WishState::Old(Old::NotAccepted),
        _ if newer => WishState::Old(Old::OtherRun),
        // The owner's no came first, and this run asked before it handed in the same files.
        _ if declined => WishState::Declined,
        (_, None) => WishState::Waits,
        (None, Some(_)) => WishState::Old(Old::NotAccepted),
        (Some(own), Some(whole)) if own != whole => WishState::Old(Old::OtherCommit),
        _ => WishState::Asks,
    })
}

pub(crate) async fn wish(
    tx: &mut SqliteConnection,
    space: &str,
    task: &str,
) -> Result<Option<WishView>> {
    let row = sqlx::query(NEWEST)
        .bind(space)
        .bind(task)
        .fetch_optional(&mut *tx)
        .await?;
    match row {
        Some(row) => view(tx, space, &row).await.map(Some),
        None => Ok(None),
    }
}

/// Whether the owner can send this one now, asked in the step that sends.
pub(crate) async fn asks(
    tx: &mut SqliteConnection,
    space: &str,
    task: &str,
    id: &str,
) -> Result<bool> {
    let there = wish(tx, space, task).await?;
    Ok(there.is_some_and(|one| one.id == id && one.state == WishState::Asks))
}

/// Something of this task is sent, so nobody has to ask for it any more.
pub(crate) async fn is_sent(
    tx: &mut SqliteConnection,
    space: &str,
    task: &str,
    by: &str,
) -> Result<()> {
    end(tx, space, task, "sent", by).await
}

async fn end(
    tx: &mut SqliteConnection,
    space: &str,
    task: &str,
    state: &str,
    by: &str,
) -> Result<()> {
    sqlx::query(
        "UPDATE create_wishes SET state=?, ended_by=?,
            ended_at=CAST(unixepoch('subsec')*1000 AS INTEGER)
        WHERE space=? AND task=? AND state='open'",
    )
    .bind(state)
    .bind(by)
    .bind(space)
    .bind(task)
    .execute(tx)
    .await?;
    Ok(())
}

async fn rule(tx: &mut SqliteConnection, space: &str, project: &str) -> Result<Option<CreateRule>> {
    let row = sqlx::query(
        "SELECT * FROM action_rules WHERE space=? AND project=? AND action=? AND binds IS NOT NULL
        AND ended_at IS NULL",
    )
    .bind(space)
    .bind(project)
    .bind(CREATE)
    .fetch_optional(tx)
    .await?;
    let Some(row) = row else { return Ok(None) };
    let choice = choice(row.try_get("who")?, row.try_get("choice")?)?;
    let bound: StoredBound = from_json(row.try_get("binds")?)?;
    Ok(Some(CreateRule {
        number: row.try_get("number")?,
        kind: row.try_get("kind")?,
        right: Right {
            who: choice.who,
            draft: choice.input.get("draft") != Some(&Limit::Is(Value::YesNo(false))),
            words: choice.input.get("text") == Some(&Limit::Open),
            bound: Bound {
                host: bound.host,
                repository: bound.repository,
                base: bound.base,
                public: bound.public,
                internal: bound.internal,
                author: bound.author,
                by_itself: bound.by_itself,
            },
        },
        says: row.try_get("says")?,
        digest: row.try_get("digest")?,
        by: row.try_get("set_by")?,
        at: row.try_get("set_at")?,
    }))
}

/// Whether the owner's right still counts for the accepted result of this task, whatever the Host saw a
/// moment ago. What the Host alone can know, it compares itself.
pub(crate) async fn holds(
    tx: &mut SqliteConnection,
    space: &str,
    (project, task): (&str, &str),
    held: Holds<'_>,
) -> Result<Option<CreateRule>> {
    let Some(rule) = rule(tx, space, project).await? else {
        return Ok(None);
    };
    let same = (rule.number, &*rule.digest) == (held.rule, held.digest);
    let paused = pace(tx, space, For::Lead(project)).await? == Pace::Paused;
    let by_owner: bool = sqlx::query_scalar(
        "SELECT NOT EXISTS (SELECT 1 FROM results r JOIN phases p ON p.space=r.space AND p.id=r.phase
            JOIN result_decisions d ON d.space=r.space AND d.result=r.id AND d.role='lead'
            WHERE r.space=? AND p.task=? AND r.superseded=0 AND r.decision='accepted')",
    )
    .bind(space)
    .bind(task)
    .fetch_one(&mut *tx)
    .await?;
    let there = wish(tx, space, task).await?;
    let there = there.filter(|one| one.state == WishState::Asks);
    let asked = match held.wish {
        Some(id) => there.is_some_and(|one| {
            one.id == id && one.problem.is_empty() && one.by.may(rule.right.who)
        }),
        None => rule.right.who == Who::ByItself,
    };
    Ok((same && !paused && by_owner && asked).then_some(rule))
}

impl Store {
    /// Keeps what an agent wants to open. It opens nothing.
    pub async fn wish_to_create(
        &self,
        worker: &Worker,
        new: NewWish<'_>,
        now: i64,
    ) -> Result<Wished> {
        let space = &*worker.space;
        let mut tx = self.write().await?;
        if !may_act(&mut tx, worker).await? {
            tx.commit().await?;
            return Ok(Wished::Fenced);
        }
        let facts = PhaseFacts::read(&mut tx, space, &worker.phase).await?;
        let (by, about) = match facts.map(|facts| facts.is_for) {
            Some(RunFor::Task { task, .. }) if task == new.task => {
                let own = (worker.phase.clone(), worker.generation);
                (WishBy::Agent, Some(own))
            }
            Some(RunFor::Lead { project }) => {
                let own: bool = sqlx::query_scalar(
                    "SELECT EXISTS (SELECT 1 FROM tasks WHERE space=? AND project=? AND id=?)",
                )
                .bind(space)
                .bind(project)
                .bind(new.task)
                .fetch_one(&mut *tx)
                .await?;
                if !own {
                    return Ok(Wished::NotTheirs);
                }
                // A Lead asks for the work that is there, and not for what somebody may do later.
                let about = sqlx::query_as(
                    "SELECT r.phase, r.generation FROM results r
                    JOIN phases p ON p.space=r.space AND p.id=r.phase
                    WHERE r.space=? AND p.task=? AND r.superseded=0
                    AND r.decision IS NOT 'sent_back' ORDER BY p.position DESC, r.rowid DESC LIMIT 1",
                )
                .bind(space)
                .bind(new.task)
                .fetch_optional(&mut *tx)
                .await?;
                (WishBy::Lead, about)
            }
            _ => return Ok(Wished::NotTheirs),
        };
        let Some((phase, generation)) = about else {
            return Ok(Wished::NoResult);
        };
        if let Some(why) = Touches::Task(new.task).refused(&mut tx, space).await? {
            return Ok(Wished::Refused(why));
        }
        let input = values_json(new.input);
        // The owner's no is about the work, whoever asks for it again.
        let earlier = sqlx::query(
            "SELECT w.* FROM create_wishes w LEFT JOIN results o
                ON o.space=w.space AND o.phase=w.phase AND o.generation=w.generation
            LEFT JOIN results r ON r.space=?1 AND r.phase=?2 AND r.generation=?3
            WHERE w.space=?1 AND w.task=?8 AND (w.state='declined'
                AND ((w.phase,w.generation)=(?2,?3) OR o.superseded=0 AND o.files=r.files)
                OR (w.phase,w.generation)=(?2,?3) AND w.state<>'replaced'
                    AND w.by=?4 AND w.input=?5 AND w.why=?6 AND w.how=?7)
            ORDER BY w.state='declined' DESC, w.rowid DESC LIMIT 1",
        )
        .bind(space)
        .bind(&phase)
        .bind(generation)
        .bind(by.name())
        .bind(&input)
        .bind(new.why)
        .bind(new.how)
        .bind(new.task)
        .fetch_optional(&mut *tx)
        .await?;
        if let Some(row) = earlier {
            let there = view(&mut tx, space, &row).await?;
            return Ok(Wished::There(Box::new(there)));
        }
        let sent: bool = sqlx::query_scalar(
            "SELECT EXISTS (SELECT 1 FROM sendings s JOIN task_results t ON t.space=s.space
                AND t.task=s.task AND t.result=s.result
            WHERE s.space=? AND s.task=? AND s.state<>'set_aside' AND s.later IS NULL
            AND s.stood IS NOT 'closed')",
        )
        .bind(space)
        .bind(new.task)
        .fetch_one(&mut *tx)
        .await?;
        if sent {
            return Ok(Wished::IsSent);
        }
        end(&mut tx, space, new.task, "replaced", by.name()).await?;
        let about = (new.task, &*phase, generation);
        let row = insert(
            &mut tx,
            space,
            about,
            by,
            (&input, new.why, new.how, ""),
            now,
        )
        .await?;
        let there = view(&mut tx, space, &row).await?;
        tx.commit().await?;
        Ok(Wished::There(Box::new(there)))
    }

    pub async fn wish(&self, space: &str, task: &str) -> Result<Option<WishView>> {
        wish(&mut *self.0.begin().await?, space, task).await
    }

    /// Those that the owner has to decide on, the oldest first. A right that covers one comes first, as
    /// long as nothing speaks against it.
    pub async fn wishes_that_ask(&self, space: &str) -> Result<Vec<WishView>> {
        let mut tx = self.0.begin().await?;
        let rows = sqlx::query(
            "SELECT * FROM create_wishes WHERE space=? AND state='open' ORDER BY rowid",
        )
        .bind(space)
        .fetch_all(&mut *tx)
        .await?;
        let mut all = Vec::new();
        for row in &rows {
            let one = view(&mut tx, space, row).await?;
            if one.state == WishState::Asks {
                all.push(one);
            }
        }
        Ok(all)
    }

    /// The owner says no. The same work is not asked for again.
    pub async fn decline_wish(&self, tap: Tap<'_>, task: &str, id: &str) -> Result<Tapped<()>> {
        let what = json(&("decline wish", task, id));
        let mut tx = self.write().await?;
        if let Some(earlier) = tap.earlier(&mut tx, &what, Touches::NoWork).await? {
            return Ok(earlier.into());
        }
        let Some(project) = crate::tasks::project_of(&mut tx, tap.space, task).await? else {
            return Ok(Refusal::Missing.into());
        };
        let done = sqlx::query(
            "UPDATE create_wishes SET state='declined', ended_by=?,
                ended_at=CAST(unixepoch('subsec')*1000 AS INTEGER)
            WHERE space=? AND task=? AND id=? AND state='open'",
        )
        .bind(tap.owner)
        .bind(tap.space)
        .bind(task)
        .bind(id)
        .execute(&mut *tx)
        .await?;
        if done.rows_affected() != 1 {
            return Ok(Refusal::Outdated.into());
        }
        tap.record(&mut tx, &what, id, Some(&project)).await?;
        tx.commit().await?;
        Ok(Tapped::Done(()))
    }

    pub async fn create_rule(&self, space: &str, project: &str) -> Result<Option<CreateRule>> {
        rule(&mut *self.0.begin().await?, space, project).await
    }

    /// The owner says who may open something new in a project. Only for its one place, so there is no
    /// exception for a task. `new` is the right, its sentence, the kind and its digest, and `None` leaves
    /// it to the owner's tap. `was` is the number on screen, and 0 if there was none.
    pub async fn set_create_rule(
        &self,
        tap: Tap<'_>,
        project: &str,
        new: Option<(&Right, &str, &str, &str)>,
        was: i64,
        now: i64,
    ) -> Result<Tapped<()>> {
        // Only what the owner said, so that a repeated tap needs nothing that the Host has to look up.
        let what = json(&(
            ("set create rule", project, was),
            new.map(|(right, says, ..)| (name(right.who), right.draft, right.words, says)),
        ));
        let mut tx = self.write().await?;
        if let Some(earlier) = tap.earlier(&mut tx, &what, Touches::NoWork).await? {
            return Ok(earlier.into());
        }
        let lead: Option<Option<String>> =
            sqlx::query_scalar("SELECT lead_account FROM projects WHERE space=? AND id=?")
                .bind(tap.space)
                .bind(project)
                .fetch_optional(&mut *tx)
                .await?;
        let Some(lead) = lead else {
            return Ok(Refusal::Missing.into());
        };
        let there = rule(&mut tx, tap.space, project).await?;
        if there.as_ref().map_or(0, |one| one.number) != was {
            return Ok(Refusal::Outdated.into());
        }
        let for_lead = new.is_some_and(|(right, ..)| right.who == Who::Lead);
        if for_lead && lead.is_none() {
            return Ok(Refusal::NoLead.into());
        }
        sqlx::query(
            "UPDATE action_rules SET ended_by=?, ended_at=? WHERE space=? AND project=?
            AND action=? AND ended_at IS NULL",
        )
        .bind(tap.owner)
        .bind(now)
        .bind(tap.space)
        .bind(project)
        .bind(CREATE)
        .execute(&mut *tx)
        .await?;
        if let Some((right, says, kind, digest)) = new.filter(|new| new.0.who != Who::Owner) {
            let bound = &right.bound;
            let mut input: std::collections::BTreeMap<String, Limit> =
                [("draft".to_owned(), Limit::Is(Value::YesNo(right.draft)))].into();
            if right.words {
                input.extend(["title", "text"].map(|name| (name.to_owned(), Limit::Open)));
            }
            let choice = Choice {
                who: right.who,
                conditions: vec![],
                input,
                every_hours: None,
                ready: None,
                again: None,
            };
            let binds = StoredBound {
                host: bound.host.clone(),
                repository: bound.repository.clone(),
                base: bound.base.clone(),
                public: bound.public,
                internal: bound.internal,
                author: bound.author.clone(),
                by_itself: bound.by_itself.clone(),
            };
            sqlx::query(
                "INSERT INTO action_rules(space,project,number,kind,action,who,choice,says,digest,
                    lead_account,set_by,set_at,binds)
                SELECT ?1,?2,coalesce(max(number),0)+1,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12
                FROM action_rules WHERE space=?1 AND project=?2",
            )
            .bind(tap.space)
            .bind(project)
            .bind(kind)
            .bind(CREATE)
            .bind(name(right.who))
            .bind(stored(&choice))
            .bind(says)
            .bind(digest)
            .bind(lead.filter(|_| for_lead))
            .bind(tap.owner)
            .bind(now)
            .bind(json(&binds))
            .execute(&mut *tx)
            .await?;
        }
        tap.record(&mut tx, &what, project, Some(project)).await?;
        tx.commit().await?;
        Ok(Tapped::Done(()))
    }

    /// The tasks for which a right can open something now. Nothing of them was ever sent, and either the
    /// result was accepted after the owner gave the right, or somebody asked for it since. So a new right
    /// opens nothing for old work. What the owner declined, or what waits for them already, stays so.
    pub async fn to_create(&self, space: &str) -> Result<Vec<ToCreate>> {
        let rows: Vec<(String, String, String)> = sqlx::query_as(
            "SELECT t.project, t.task, t.result FROM task_results t
            JOIN results r ON r.space=t.space AND r.id=t.result
            JOIN action_rules a ON a.space=t.space AND a.project=t.project AND a.action=?2
                AND a.binds IS NOT NULL AND a.ended_at IS NULL
            LEFT JOIN create_wishes w ON w.space=t.space AND w.task=t.task AND w.state='open'
            WHERE t.space=?1
            AND (a.who='by_itself' OR a.who='lead' AND w.by='lead' OR a.who='worker' AND w.by='agent')
            AND coalesce(w.problem,'')=''
            AND (CAST(round(unixepoch(r.decided_at,'subsec')*1000) AS INTEGER)>=a.set_at
                OR w.at>=a.set_at)
            AND NOT EXISTS (SELECT 1 FROM create_wishes n JOIN results o ON o.space=n.space
                AND o.phase=n.phase AND o.generation=n.generation
                WHERE n.space=t.space AND n.task=t.task AND n.state='declined'
                AND o.files=t.files AND o.superseded=0)
            AND NOT EXISTS (SELECT 1 FROM sendings s WHERE s.space=t.space AND s.task=t.task)
            AND NOT EXISTS (SELECT 1 FROM pauses p WHERE p.space=t.space AND p.project=t.project
                AND p.ended_at IS NULL)
            AND NOT EXISTS (SELECT 1 FROM drops d WHERE d.space=t.space AND d.task=t.task
                AND d.taken_up IS NULL)
            ORDER BY t.turn",
        )
        .bind(space)
        .bind(CREATE)
        .fetch_all(&self.0)
        .await?;
        let all = rows.into_iter().map(|(project, task, result)| ToCreate {
            project,
            task,
            result,
        });
        Ok(all.collect())
    }

    /// Something speaks against what a rule would open, so it waits for the owner from now on, with the
    /// reason. `wish` is the one that asked for it, if one did. `false` if things have changed since.
    pub async fn wait_for_owner(
        &self,
        space: &str,
        of: &ToCreate,
        wish: Option<&str>,
        (how, problem): (&str, &str),
        now: i64,
    ) -> Result<bool> {
        let mut tx = self.write().await?;
        if Touches::Accepted(&of.result)
            .refused(&mut tx, space)
            .await?
            .is_some()
        {
            return Ok(false);
        }
        let about: Option<(String, i64)> = sqlx::query_as(
            "SELECT r.phase, r.generation FROM results r
            JOIN task_results t ON t.space=r.space AND t.result=r.id
            WHERE r.space=? AND t.task=? AND r.id=?
            AND NOT EXISTS (SELECT 1 FROM sendings s WHERE s.space=t.space AND s.task=t.task)",
        )
        .bind(space)
        .bind(&of.task)
        .bind(&of.result)
        .fetch_optional(&mut *tx)
        .await?;
        let Some((phase, generation)) = about else {
            return Ok(false);
        };
        if let Some(id) = wish {
            let done = sqlx::query(
                "UPDATE create_wishes SET problem=? WHERE space=? AND id=? AND state='open'
                AND problem=''",
            )
            .bind(problem)
            .bind(space)
            .bind(id)
            .execute(&mut *tx)
            .await?;
            tx.commit().await?;
            return Ok(done.rows_affected() == 1);
        }
        end(&mut tx, space, &of.task, "replaced", WishBy::Rule.name()).await?;
        let about = (&*of.task, &*phase, generation);
        let words = ("{}", "", how, problem);
        insert(&mut tx, space, about, WishBy::Rule, words, now).await?;
        tx.commit().await?;
        Ok(true)
    }
}

async fn insert(
    tx: &mut SqliteConnection,
    space: &str,
    (task, phase, generation): (&str, &str, i64),
    by: WishBy,
    (input, why, how, problem): (&str, &str, &str, &str),
    now: i64,
) -> Result<SqliteRow> {
    let id = new_id(tx, "c").await?;
    sqlx::query(
        "INSERT INTO create_wishes(space,id,task,phase,generation,by,input,why,how,problem,at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?) RETURNING *",
    )
    .bind(space)
    .bind(id)
    .bind(task)
    .bind(phase)
    .bind(generation)
    .bind(by.name())
    .bind(input)
    .bind(why)
    .bind(how)
    .bind(problem)
    .bind(now)
    .fetch_one(tx)
    .await
}
