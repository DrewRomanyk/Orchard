//! The project's Lead: one long-lived phase that answers routine questions.

use orchard_core::{
    Disposition, RoutePolicy, Trigger,
    delivery::QUESTION,
    lead::{LastRun, MINUTES, Skip, may_start_for_owner, may_take},
    question::{Speaker, State},
};
use sqlx::{Result, SqliteConnection};

use crate::{
    Store,
    commands::{Refusal, Tap, Tapped},
    events::HostEvent,
    projects::dispatch,
    requests::{Answered, Choice, Found, Said, Wording, word, wording},
    runs::{Ending, close_run},
    values::{PhaseFacts, json},
    workers::{
        Handed, Order, Progress, Reach, Saving, Worker, follow, insert_worker, is_active, review,
        save_in,
    },
};

/// What a Lead may change about a question it passes up. The kind, the scope and the approval
/// stay as the worker asked.
pub type Rewording = Wording;

#[derive(Debug, PartialEq, Eq)]
pub enum Moved {
    /// The owner has it now. This is the wording to answer.
    Done(i64),
    /// It is answered, closed, with the owner already, or worded differently. Nothing changed.
    Outdated,
    /// No such question for this Lead.
    Missing,
    Fenced,
}

#[derive(Debug, PartialEq, Eq)]
pub enum LeadStarted {
    New(Handed),
    /// It runs, or the last one is not confirmed stopped with its edits kept. Questions wait.
    Busy,
    /// No question waits that it has not taken yet.
    NothingWaits,
    /// It may not start, so the owner has its questions now.
    Skipped(Skip),
}

/// Which of the Lead's open questions to give to the owner.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum Which {
    All,
    /// Only those a Lead already took.
    Taken,
}

impl Store {
    /// Start the Lead for the questions that wait, without asking the owner. `base` is where its
    /// notes start if it has none. Call this after a question arrives and after a Lead stopped.
    pub async fn start_lead(
        &self,
        space: &str,
        project: &str,
        base: &str,
        policy: RoutePolicy,
        reach: Reach,
    ) -> Result<LeadStarted> {
        let mut tx = self.write().await?;
        let Some(lead) = Lead::read(&mut tx, space, project).await? else {
            return Ok(LeadStarted::NothingWaits);
        };
        let waits: bool = sqlx::query_scalar(
            "SELECT EXISTS (SELECT 1 FROM lead_queue
            WHERE space=? AND project=? AND taken=0)",
        )
        .bind(space)
        .bind(project)
        .fetch_one(&mut *tx)
        .await?;
        if !waits {
            return Ok(LeadStarted::NothingWaits);
        }
        // It may finish what it took, whatever changed since. The rest is decided when it ends.
        if lead.last == LastRun::Working {
            return Ok(LeadStarted::Busy);
        }
        // These questions were counted when they arrived.
        if let Err(why) = lead.may_take(&mut tx, policy, 0).await? {
            hand_up(&mut tx, space, project, Which::All, why).await?;
            tx.commit().await?;
            return Ok(LeadStarted::Skipped(why));
        }
        if !lead.settled {
            return Ok(LeadStarted::Busy);
        }
        let handed = lead.start(&mut tx, base, policy, reach, true).await?;
        tx.commit().await?;
        Ok(LeadStarted::New(handed))
    }

    /// The owner asks the Lead about a question and starts it with the same tap. `None` means it
    /// already runs and will get the question. `reviewed` names the last Lead run if the owner
    /// says they looked at what it did with its own logins.
    pub async fn ask_lead(
        &self,
        tap: Tap<'_>,
        request: &str,
        version: i64,
        base: &str,
        order: Order<'_>,
        reviewed: Option<i64>,
    ) -> Result<Tapped<Option<Handed>>> {
        let what = json(&("ask-lead", request, version, order.account, reviewed));
        let mut tx = self.write().await?;
        if let Some(earlier) = tap.earlier(&mut tx, &what).await? {
            return Ok(earlier.into());
        }
        let Some(found) = Found::read(&mut tx, tap.space, request).await? else {
            return Ok(Refusal::Missing.into());
        };
        let Some(mut lead) = Lead::read(&mut tx, tap.space, &found.project).await? else {
            return Ok(Refusal::NoLead.into());
        };
        let question = found.question;
        let current = question.state == State::Open && question.version == version;
        if !current || lead.account != order.account {
            return Ok(Refusal::Outdated.into());
        }
        let working = lead.last == LastRun::Working;
        if !question.with_lead || !working {
            give_to_lead(&mut tx, tap.space, &lead.phase, request).await?;
        }
        let mut handed = None;
        if !working {
            if let Some(generation) = reviewed {
                let old = lead.worker.as_ref();
                let Some(old) = old.filter(|old| old.generation == generation) else {
                    return Ok(Refusal::Outdated.into());
                };
                review(&mut tx, old, tap.owner).await?;
                lead = Lead::read(&mut tx, tap.space, &found.project)
                    .await?
                    .expect("found above");
            }
            let owner = Trigger::OwnerRequest;
            let account = &*lead.account;
            let answer = dispatch(&mut tx, tap.space, account, order.policy, owner).await?;
            let answer = answer.unwrap_or(Disposition::Block);
            if let Err(why) = may_start_for_owner(answer, lead.last, lead.settled) {
                return Ok(Refusal::Handoff(why).into());
            }
            let by_itself = false;
            let start = lead.start(&mut tx, base, order.policy, order.reach, by_itself);
            handed = Some(start.await?);
        }
        tap.record(&mut tx, &what, request, Some(&found.project))
            .await?;
        tx.commit().await?;
        Ok(Tapped::Done(handed))
    }

    /// The owner takes a question over from the Lead, whose answer is refused from then on.
    pub async fn take(&self, tap: Tap<'_>, request: &str, version: i64) -> Result<Tapped<()>> {
        let what = json(&("take", request, version));
        let mut tx = self.write().await?;
        if let Some(earlier) = tap.earlier(&mut tx, &what).await? {
            return Ok(earlier.into());
        }
        let Some(found) = Found::read(&mut tx, tap.space, request).await? else {
            return Ok(Refusal::Missing.into());
        };
        let question = found.question;
        if question.state != State::Open || !question.with_lead || question.version != version {
            return Ok(Refusal::Outdated.into());
        }
        sqlx::query("UPDATE requests SET with_lead=0 WHERE space=? AND id=?")
            .bind(tap.space)
            .bind(request)
            .execute(&mut *tx)
            .await?;
        tap.record(&mut tx, &what, request, Some(&found.project))
            .await?;
        tx.commit().await?;
        Ok(Tapped::Done(()))
    }

    /// The Lead settles a routine question. `basis` names the approved design, earlier answer
    /// or check it relies on. This is an interpretation and never a decision.
    pub async fn interpret(
        &self,
        lead: &Worker,
        choice: Choice<'_>,
        basis: &str,
    ) -> Result<Answered> {
        let mut tx = self.write().await?;
        if !is_active(&mut tx, lead).await? {
            return Ok(Answered::Fenced);
        }
        let Some(found) = for_lead(&mut tx, lead, choice.request).await? else {
            return Ok(Answered::Missing);
        };
        let account: String = sqlx::query_scalar(
            "SELECT account FROM runs WHERE space=? AND phase=? AND generation=?",
        )
        .bind(&lead.space)
        .bind(&lead.phase)
        .bind(lead.generation)
        .fetch_one(&mut *tx)
        .await?;
        let said = Said {
            speaker: Speaker::Lead,
            by: &account,
            basis: basis.trim(),
            choice,
        };
        let answered = said.record(&mut tx, &lead.space, &found).await?;
        if matches!(answered, Answered::Recorded(_)) {
            tx.commit().await?;
        }
        Ok(answered)
    }

    /// The Lead gives a question to the owner, with a note and maybe a clearer wording. The old
    /// wording stays, and the options of the new one get their own response IDs.
    pub async fn pass_up(
        &self,
        lead: &Worker,
        request: &str,
        version: i64,
        note: &str,
        reworded: Option<&Rewording>,
    ) -> Result<Moved> {
        let space = &lead.space;
        let mut tx = self.write().await?;
        if !is_active(&mut tx, lead).await? {
            return Ok(Moved::Fenced);
        }
        let Some(found) = for_lead(&mut tx, lead, request).await? else {
            return Ok(Moved::Missing);
        };
        let next = version + i64::from(reworded.is_some());
        let question = found.question;
        if question.state != State::Open {
            return Ok(Moved::Outdated);
        }
        if !question.with_lead {
            let passed = found.lead_note.as_deref() == Some(note) && question.version == next;
            let same = passed
                && match reworded {
                    Some(reworded) => &wording(&mut tx, space, request, next).await? == reworded,
                    None => true,
                };
            return Ok(if same {
                Moved::Done(next)
            } else {
                Moved::Outdated
            });
        }
        if question.version != version {
            return Ok(Moved::Outdated);
        }
        if let Some(reworded) = reworded {
            word(&mut tx, space, request, next, true, reworded).await?;
        }
        sqlx::query("UPDATE requests SET with_lead=0, lead_note=? WHERE space=? AND id=?")
            .bind(note)
            .bind(space)
            .bind(request)
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(Moved::Done(next))
    }

    /// The Lead saves its notes and ends its run. A question it took and did not handle goes to
    /// the owner. One that arrived meanwhile waits for the next run.
    pub async fn finish_lead(&self, lead: &Worker, saving: Saving<'_>) -> Result<Progress> {
        let mut tx = self.write().await?;
        let facts = PhaseFacts::read(&mut tx, &lead.space, &lead.phase).await?;
        if facts.is_some_and(|facts| facts.task.is_some()) {
            return Ok(Progress::WrongRole);
        }
        let progress = save_in(&mut tx, lead, saving).await?;
        if matches!(progress, Progress::Saved(_)) {
            close_run(&mut tx, lead, Ending::Finished, "", None).await?;
            tx.commit().await?;
        }
        Ok(progress)
    }

    /// Give the owner every question that was with a Lead for too long, and fence a Lead that had
    /// taken one. The Host must stop the workers this returns.
    pub async fn hand_up_overdue(&self, space: &str) -> Result<Vec<Worker>> {
        let mut tx = self.write().await?;
        let overdue: Vec<(String, String, bool)> = sqlx::query_as(
            "SELECT lead,request,taken FROM lead_queue
            WHERE space=? AND deadline<=unixepoch()",
        )
        .bind(space)
        .fetch_all(&mut *tx)
        .await?;
        let mut fenced = Vec::new();
        for (lead, request, taken) in overdue {
            sqlx::query("UPDATE requests SET with_lead=0, owner_because=? WHERE space=? AND id=?")
                .bind(Skip::TooLate.words())
                .bind(space)
                .bind(request)
                .execute(&mut *tx)
                .await?;
            if !taken {
                continue;
            }
            let stopped: Option<i64> = sqlx::query_scalar(
                "UPDATE workers SET state='fenced' WHERE space=? AND phase=? AND state='active'
                RETURNING generation",
            )
            .bind(space)
            .bind(&lead)
            .fetch_optional(&mut *tx)
            .await?;
            fenced.extend(stopped.map(|generation| Worker {
                space: space.into(),
                phase: lead,
                generation,
            }));
        }
        tx.commit().await?;
        Ok(fenced)
    }
}

/// The Lead the owner turned on for a project, and how its newest run stands.
pub(crate) struct Lead {
    space: String,
    pub phase: String,
    pub account: String,
    pub allowed: bool,
    pub questions: i64,
    worker: Option<Worker>,
    pub last: LastRun,
    /// Nothing of the last run is left and its edits are kept.
    settled: bool,
}

impl Lead {
    pub async fn read(
        tx: &mut SqliteConnection,
        space: &str,
        project: &str,
    ) -> Result<Option<Self>> {
        type Setting = (String, String, bool, i64);
        let setting: Option<Setting> = sqlx::query_as(
            "SELECT p.id, j.lead_account, j.lead_starts_itself, j.lead_questions
            FROM projects j JOIN phases p ON p.space=j.space AND p.project=j.id
            WHERE j.space=? AND j.id=? AND p.task IS NULL AND j.lead_account IS NOT NULL",
        )
        .bind(space)
        .bind(project)
        .fetch_optional(&mut *tx)
        .await?;
        let Some((phase, account, allowed, questions)) = setting else {
            return Ok(None);
        };
        type Run = (
            i64,
            String,
            bool,
            bool,
            Option<String>,
            Option<bool>,
            String,
        );
        let run: Option<Run> = sqlx::query_as(
            "SELECT generation, state,
            stopped=1 AND (process_group IS NULL OR aside_files IS NOT NULL),
            own_logins=0 OR reviewed_by IS NOT NULL, ending, limited_until>unixepoch(), account
            FROM workers JOIN runs USING(space,phase,generation)
            WHERE space=? AND phase=? ORDER BY generation DESC LIMIT 1",
        )
        .bind(space)
        .bind(&phase)
        .fetch_optional(tx)
        .await?;
        let mut lead = Self {
            space: space.into(),
            phase,
            account,
            allowed,
            questions,
            worker: None,
            last: LastRun::Never,
            settled: true,
        };
        if let Some((generation, state, settled, reviewed, ending, limited, account)) = run {
            lead.last = match (ending.as_deref(), limited) {
                _ if state == "active" => LastRun::Working,
                (Some("finished"), _) => LastRun::Finished,
                (Some("failed"), Some(true)) => LastRun::Limited,
                // The limit has reset, so the owner's setting applies as before.
                (Some("failed"), Some(false)) => LastRun::Finished,
                // What another account did does not count against this one, once it is reviewed.
                _ if account != lead.account && reviewed => LastRun::Finished,
                _ => LastRun::Failed { reviewed },
            };
            lead.settled = settled;
            lead.worker = Some(Worker {
                space: space.into(),
                phase: lead.phase.clone(),
                generation,
            });
        }
        Ok(Some(lead))
    }

    /// Whether a question may go to this Lead, now that it already got `questions`.
    pub async fn may_take(
        &self,
        tx: &mut SqliteConnection,
        policy: RoutePolicy,
        questions: i64,
    ) -> Result<std::result::Result<(), Skip>> {
        let trigger = Trigger::LeadQuestion;
        let answer = dispatch(tx, &self.space, &self.account, policy, trigger).await?;
        let answer = answer.unwrap_or(Disposition::Block);
        Ok(may_take(self.allowed, answer, questions, self.last))
    }

    async fn start(
        &self,
        tx: &mut SqliteConnection,
        base: &str,
        policy: RoutePolicy,
        reach: Reach,
        automatic: bool,
    ) -> Result<Handed> {
        let order = Order {
            account: &self.account,
            publication: 0,
            policy,
            reach,
        };
        if let Some(old) = &self.worker {
            let facts = PhaseFacts::read(tx, &self.space, &self.phase).await?;
            let facts = facts.expect("a Lead always has its phase");
            return follow(tx, old, facts, &order, automatic).await;
        }
        let handed = Handed {
            worker: Worker {
                space: self.space.clone(),
                phase: self.phase.clone(),
                generation: 1,
            },
            after: 0,
            files: base.into(),
        };
        insert_worker(tx, &handed, &order, automatic).await?;
        Ok(handed)
    }
}

/// Give a new question to the project's Lead if it may take it. Otherwise the owner has it, with
/// the reason in plain words, or without one if the project has no Lead.
pub(crate) async fn route_question(
    tx: &mut SqliteConnection,
    space: &str,
    project: &str,
    request: &str,
    policy: RoutePolicy,
) -> Result<()> {
    let Some(lead) = Lead::read(tx, space, project).await? else {
        return Ok(());
    };
    if let Err(why) = lead.may_take(tx, policy, lead.questions).await? {
        sqlx::query("UPDATE requests SET owner_because=? WHERE space=? AND id=?")
            .bind(why.words())
            .bind(space)
            .bind(request)
            .execute(tx)
            .await?;
        return Ok(());
    }
    sqlx::query("UPDATE projects SET lead_questions=lead_questions+1 WHERE space=? AND id=?")
        .bind(space)
        .bind(project)
        .execute(&mut *tx)
        .await?;
    give_to_lead(tx, space, &lead.phase, request).await
}

async fn give_to_lead(
    tx: &mut SqliteConnection,
    space: &str,
    lead: &str,
    request: &str,
) -> Result<()> {
    sqlx::query(
        "UPDATE requests SET with_lead=1, owner_because=NULL, lead_note=NULL,
        lead_deadline=unixepoch()+60*? WHERE space=? AND id=?",
    )
    .bind(MINUTES)
    .bind(space)
    .bind(request)
    .execute(&mut *tx)
    .await?;
    let (publication, version, ask): (i64, i64, String) = sqlx::query_as(
        "SELECT r.publication,w.version,w.ask FROM requests r
        JOIN wordings w ON w.space=r.space AND w.request=r.id
        WHERE r.space=? AND r.id=? ORDER BY w.version DESC LIMIT 1",
    )
    .bind(space)
    .bind(request)
    .fetch_one(&mut *tx)
    .await?;
    let question = HostEvent {
        artifact: request,
        kind: QUESTION,
        revision: &publication.to_string(),
        key: &version.to_string(),
        value: &ask,
        ..HostEvent::default()
    };
    question.send(tx, space, lead).await
}

/// Give the Lead's open questions to the owner, with the reason.
pub(crate) async fn hand_up(
    tx: &mut SqliteConnection,
    space: &str,
    project: &str,
    which: Which,
    why: Skip,
) -> Result<()> {
    sqlx::query(
        "UPDATE requests SET with_lead=0, owner_because=?1 WHERE space=?2 AND id IN
        (SELECT request FROM lead_queue WHERE space=?2 AND project=?3 AND (?4 OR taken=1))",
    )
    .bind(why.words())
    .bind(space)
    .bind(project)
    .bind(which == Which::All)
    .execute(tx)
    .await?;
    Ok(())
}

/// Take back questions that are no longer the Lead's, before it reads them.
pub(crate) async fn withdraw_settled(
    tx: &mut SqliteConnection,
    space: &str,
    phase: &str,
) -> Result<()> {
    sqlx::query(
        "UPDATE deliveries SET state='withdrawn'
        WHERE space=?1 AND phase=?2 AND state='pending'
        AND seq IN (SELECT seq FROM events WHERE space=?1 AND kind=?3)
        AND seq NOT IN (SELECT seq FROM lead_queue WHERE space=?1 AND lead=?2)",
    )
    .bind(space)
    .bind(phase)
    .bind(QUESTION)
    .execute(tx)
    .await?;
    Ok(())
}

/// A question, if this worker is the Lead of the project that asked it.
async fn for_lead(
    tx: &mut SqliteConnection,
    lead: &Worker,
    request: &str,
) -> Result<Option<Found>> {
    let Some(found) = Found::read(tx, &lead.space, request).await? else {
        return Ok(None);
    };
    let own = Lead::read(tx, &lead.space, &found.project).await?;
    Ok(own
        .is_some_and(|own| own.phase == lead.phase)
        .then_some(found))
}
