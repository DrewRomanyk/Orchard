//! The project's Lead: one long-lived phase that answers routine questions.

use std::collections::{BTreeMap, BTreeSet};

use orchard_core::{
    Disposition, RoutePolicy, RunFor, Trigger,
    accept::{Need, Who},
    delivery::{QUESTION, RESULT},
    handoff::Blocked,
    lead::{
        LastRun, MINUTES, OnlyByTap, RUN_MINUTES, Skip, may_start_for_owner, may_take, only_by_tap,
    },
    needs_person::Action,
    question::{Speaker, State},
};
use sqlx::{Result, SqliteConnection};

use crate::{
    Store,
    commands::{Refusal, Tap, Tapped, Touches},
    events::HostEvent,
    interrupts,
    lead_accepts::{self, to_owner},
    needs_person::{About, held},
    pauses::{For, PauseShown, end_if_paused_since, is_same, pace},
    projects::{dispatch, stored_policy},
    read::{limits, settled},
    requests::{Answered, Choice, Found, Said, Wording, word, wording},
    reviews::asks_for_stranger,
    runs::{Ending, close_run},
    talk::owes_answer,
    values::{PhaseFacts, json},
    who_accepts::in_force,
    workers::{
        Asks, Handed, LOOKED, Order, Progress, Reach, Saving, Worker, follow, insert_worker,
        is_active, save_in, with_pause,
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

/// What the owner saw of the Lead when they asked it.
#[derive(Clone, Copy, Debug, Default)]
pub struct LeadShown<'a> {
    /// Its newest run's, or 0.
    pub generation: i64,
    /// That run was going on. The question then goes to it, and nothing starts.
    pub working: bool,
    /// The questions that waited for its next run. See [`crate::LeadView::waiting`].
    pub waiting: &'a [i64],
}

#[derive(Debug, PartialEq, Eq)]
pub enum LeadStarted {
    New(Handed),
    /// It runs, the last one is not confirmed stopped with its edits kept, or nobody looked yet if it may
    /// start for what waits. Questions wait.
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
    /// Only what was this Lead's own: what it took, and what only the owner's hand gave to it. No
    /// other Lead starts by itself for either.
    Its,
}

impl Store {
    /// Start the Lead for the questions that wait, without asking the owner. `base` is where its
    /// notes start if it has none. Call this after a question arrives and after a Lead stopped. A
    /// message of the owner never counts here. Only a tap starts the Lead for that.
    pub async fn start_lead(
        &self,
        space: &str,
        project: &str,
        base: &str,
        policy: RoutePolicy,
        reach: Reach,
    ) -> Result<LeadStarted> {
        let mut tx = self.write().await?;
        let start = Some((base, policy, reach));
        let started = start_or_not(&mut tx, space, project, start).await?;
        tx.commit().await?;
        Ok(started)
    }

    /// The same where a pause left the Lead nothing to start for, so that nobody asked its tool. Something
    /// can have come since, and it waits: whoever brought it wakes the Lead once more.
    pub async fn start_no_lead(&self, space: &str, project: &str) -> Result<LeadStarted> {
        let mut tx = self.write().await?;
        let started = start_or_not(&mut tx, space, project, None).await?;
        tx.commit().await?;
        Ok(started)
    }

    /// Whether a pause leaves the Lead nothing to start for, so that nobody has to ask its tool. A
    /// question of a task that goes on is still a reason. [`Store::start_lead`] looks again.
    pub async fn pause_holds_lead(&self, space: &str, project: &str) -> Result<bool> {
        sqlx::query_scalar(
            "SELECT EXISTS (SELECT 1 FROM pauses WHERE space=?1 AND project=?2 AND ended_at IS NULL)
            AND NOT EXISTS (SELECT 1 FROM lead_queue q
                JOIN phases p ON p.space=q.space AND p.id=q.asks
                LEFT JOIN requests r ON r.space=q.space AND r.id=q.request
                WHERE q.space=?1 AND q.project=?2 AND q.taken=0
                AND (q.result IS NOT NULL OR r.version=1)
                AND p.task NOT IN (SELECT task FROM held_tasks WHERE space=?1))",
        )
        .bind(space)
        .bind(project)
        .fetch_one(&self.0)
        .await
    }

    /// The Host found before a start why the Lead does not start by itself, and the questions that wait go to
    /// the owner. One at work goes on, and one that the owner interrupted does in a moment.
    pub async fn lead_does_not_start(&self, space: &str, project: &str, why: Skip) -> Result<()> {
        let mut tx = self.write().await?;
        let lead = Lead::read(&mut tx, space, project).await?;
        if lead.is_some_and(|lead| lead.last != LastRun::Working && !lead.goes_on) {
            // First, because what the owner keeps for a person holds also once `why` is over.
            hand_up_kept(&mut tx, space, project).await?;
            hand_up(&mut tx, space, project, Which::All, why).await?;
            tx.commit().await?;
        }
        Ok(())
    }

    /// The owner asks the Lead about a question and starts it with the same tap. `None` means it
    /// already runs and will get the question.
    pub async fn ask_lead(
        &self,
        tap: Tap<'_>,
        request: &str,
        version: i64,
        shown: LeadShown<'_>,
        base: &str,
        order: Order<'_>,
    ) -> Result<Tapped<Option<Handed>>> {
        let waiting: BTreeSet<_> = shown.waiting.iter().copied().collect();
        let what = json(&(
            ("ask-lead", request, version, order.account),
            (shown.generation, shown.working, LOOKED, &waiting),
        ));
        let what = with_pause(what, order.pause);
        let mut tx = self.write().await?;
        if let Some(earlier) = tap
            .earlier(&mut tx, &what, Touches::Request(request))
            .await?
        {
            return Ok(earlier.into());
        }
        let Some(found) = Found::read(&mut tx, tap.space, request).await? else {
            return Ok(Refusal::Missing.into());
        };
        if asks_for_stranger(&mut tx, tap.space, request).await? {
            return Ok(Refusal::NotForLeads.into());
        }
        let Some(lead) = Lead::read(&mut tx, tap.space, &found.project).await? else {
            return Ok(Refusal::NoLead.into());
        };
        if end_overdue(&mut tx, tap.space, Some(&lead.phase))
            .await?
            .fenced
        {
            tx.commit().await?;
            return Ok(Refusal::Outdated.into());
        }
        let found = Found::read(&mut tx, tap.space, request).await?;
        let found = found.expect("found above");
        let question = found.question;
        let current = question.state == State::Open && question.version == version;
        let generation = lead.worker.as_ref().map_or(0, |last| last.generation);
        let working = lead.last == LastRun::Working;
        let same_run = (generation, working) == (shown.generation, shown.working);
        if !current || !same_run || lead.account != order.account {
            return Ok(Refusal::Outdated.into());
        }
        let pause = order.pause.number;
        if !working && !is_same(&mut tx, tap.space, &found.project, pause).await? {
            return Ok(Refusal::Outdated.into());
        }
        if !working && lead.waiting(&mut tx).await? != waiting {
            return Ok(Refusal::Outdated.into());
        }
        let owner = Trigger::OwnerRequest;
        let answer = dispatch(
            &mut tx,
            tap.space,
            &lead.account,
            order.policy,
            owner,
            For::Lead(&found.project),
        )
        .await?;
        let answer = answer.unwrap_or(Disposition::Block);
        if working && answer != Disposition::EligibleForDispatch {
            return Ok(Refusal::Handoff(Blocked::Denied).into());
        }
        // A Lead that has it already does not get it twice.
        if !question.with_lead || !working {
            give_to_lead(&mut tx, tap.space, &lead.phase, request, false).await?;
        }
        sqlx::query("UPDATE requests SET lead_by_owner=1 WHERE space=? AND id=?")
            .bind(tap.space)
            .bind(request)
            .execute(&mut *tx)
            .await?;
        let mut handed = None;
        if working {
            lead.is_wanted(&mut tx).await?;
        } else {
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
        if let Some(earlier) = tap
            .earlier(&mut tx, &what, Touches::Request(request))
            .await?
        {
            return Ok(earlier.into());
        }
        let Some(found) = Found::read(&mut tx, tap.space, request).await? else {
            return Ok(Refusal::Missing.into());
        };
        let question = found.question;
        if question.state != State::Open || !question.with_lead || question.version != version {
            return Ok(Refusal::Outdated.into());
        }
        sqlx::query("UPDATE requests SET version=version+1, with_lead=0 WHERE space=? AND id=?")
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
    ///
    /// `policy` is the Host's for the Lead's account. If the Lead may not answer any more, the owner
    /// has the question after this.
    pub async fn interpret(
        &self,
        lead: &Worker,
        choice: Choice<'_>,
        basis: &str,
        policy: RoutePolicy,
    ) -> Result<Answered> {
        let mut tx = self.write().await?;
        if !may_act(&mut tx, lead).await? {
            tx.commit().await?;
            return Ok(Answered::Fenced);
        }
        withdraw_refused(&mut tx, lead, policy).await?;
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
        // A refused answer writes nothing itself, but the owner may just have got the question.
        let answered = said.record(&mut tx, &lead.space, &found).await?;
        tx.commit().await?;
        Ok(answered)
    }

    /// The Lead gives a question to the owner, with a note and maybe a clearer wording. The old
    /// wording stays, and the options of the new one get their own response IDs. `version` is the
    /// question's, and so is the one this returns.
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
        if !may_act(&mut tx, lead).await? {
            tx.commit().await?;
            return Ok(Moved::Fenced);
        }
        let Some(found) = for_lead(&mut tx, lead, request).await? else {
            return Ok(Moved::Missing);
        };
        let question = found.question;
        if question.state != State::Open {
            return Ok(Moved::Outdated);
        }
        if !question.with_lead {
            // The same call again, after its answer was lost.
            let passed = found.lead_note.as_deref() == Some(note)
                && question.version - 1 == version
                && reworded.is_some() == (found.worded_at == question.version);
            let same = passed
                && match reworded {
                    Some(reworded) => {
                        &wording(&mut tx, space, request, found.wording).await? == reworded
                    }
                    None => true,
                };
            return Ok(if same {
                Moved::Done(question.version)
            } else {
                Moved::Outdated
            });
        }
        if question.version != version {
            return Ok(Moved::Outdated);
        }
        let next = question.version + 1;
        if let Some(reworded) = reworded {
            let new = (found.wording + 1, next);
            word(&mut tx, space, request, new, true, reworded).await?;
        }
        let passed =
            "UPDATE requests SET version=?, with_lead=0, lead_note=? WHERE space=? AND id=?";
        sqlx::query(passed)
            .bind(next)
            .bind(note)
            .bind(space)
            .bind(request)
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(Moved::Done(next))
    }

    /// The Lead saves its notes and ends its run. A question it took and did not handle goes to
    /// the owner. One that arrived meanwhile waits for the next run. The agent of a thread ends its
    /// run with this too.
    pub async fn finish_lead(&self, lead: &Worker, saving: Saving<'_>) -> Result<Progress> {
        let mut tx = self.write().await?;
        let facts = PhaseFacts::read(&mut tx, &lead.space, &lead.phase).await?;
        if facts.is_some_and(|facts| !matches!(facts.is_for, RunFor::Lead { .. } | RunFor::Thread))
        {
            return Ok(Progress::WrongRole);
        }
        if !may_act(&mut tx, lead).await? {
            tx.commit().await?;
            return Ok(Progress::Fenced);
        }
        if owes_answer(&mut tx, lead).await? {
            return Ok(Progress::OwnerWaits);
        }
        let progress = save_in(&mut tx, lead, saving).await?;
        if matches!(progress, Progress::Saved(_)) {
            close_run(&mut tx, lead, Ending::Finished).await?;
            tx.commit().await?;
        }
        Ok(progress)
    }

    /// Why no question and no result ever reaches this project's Lead by itself, as the owner has set
    /// it and its account now. `None` if one can, or if there is no Lead.
    pub async fn lead_only_by_tap(&self, space: &str, project: &str) -> Result<Option<OnlyByTap>> {
        let mut tx = self.0.begin().await?;
        let Some(lead) = Lead::read(&mut tx, space, project).await? else {
            return Ok(None);
        };
        let policy = stored_policy(&mut tx, space, &lead.account).await?;
        Ok(policy.and_then(|policy| lead.only_by_tap(policy)))
    }

    /// The phases of this task whose results the Lead may accept, as the owner set it and as the Lead
    /// can start by itself now, with what has to hold first.
    pub async fn lead_may_accept(
        &self,
        space: &str,
        task: &str,
    ) -> Result<BTreeMap<String, Vec<Need>>> {
        let mut tx = self.0.begin().await?;
        let mut all = BTreeMap::new();
        let phases: Vec<(String, String)> = sqlx::query_as(
            "SELECT p.id, p.project FROM phases p JOIN counting_settings c
                ON c.space=p.space AND c.task=p.task WHERE p.space=? AND p.task=?",
        )
        .bind(space)
        .bind(task)
        .fetch_all(&mut *tx)
        .await?;
        let Some((_, project)) = phases.first() else {
            return Ok(all);
        };
        let Some(lead) = Lead::read(&mut tx, space, project).await? else {
            return Ok(all);
        };
        let policy = stored_policy(&mut tx, space, &lead.account).await?;
        if policy.is_none_or(|policy| lead.only_by_tap(policy).is_some()) {
            return Ok(all);
        }
        for (phase, _) in phases {
            let setting = in_force(&mut tx, space, &phase).await?;
            let setting = setting.filter(|one| {
                one.accepts.who == Who::LeadWhenSure && one.lead.as_ref() == Some(&lead.account)
            });
            if let Some(setting) = setting {
                all.insert(phase, setting.accepts.needs);
            }
        }
        Ok(all)
    }

    /// Give the owner every question that was with a Lead for too long, and end each run of a Lead or
    /// in a thread whose time is up. The Host must stop the workers this returns. It returns each of them, whichever
    /// step found it, until [`Store::end_run`] recorded its end.
    pub async fn hand_up_overdue(&self, space: &str) -> Result<Vec<Worker>> {
        let mut tx = self.write().await?;
        end_overdue(&mut tx, space, None).await?;
        let ended: Vec<(String, i64)> = sqlx::query_as(
            "SELECT phase, generation FROM workers JOIN runs USING(space,phase,generation)
            JOIN run_deadlines USING(space,phase,generation)
            WHERE space=? AND state='fenced' AND ending IS NULL AND owner_stopped=0
            AND run_deadlines.at<=unixepoch() ORDER BY phase",
        )
        .bind(space)
        .fetch_all(&mut *tx)
        .await?;
        tx.commit().await?;
        let ended = ended.into_iter().map(|(phase, generation)| Worker {
            space: space.into(),
            phase,
            generation,
        });
        Ok(ended.collect())
    }

    /// This run waited before anything of it was made, so its time counts only from now. But a pause
    /// that came meanwhile ends it.
    pub async fn begins_now(&self, worker: &Worker) -> Result<Begins> {
        let mut tx = self.write().await?;
        if end_if_paused_since(&mut tx, worker).await? {
            tx.commit().await?;
            return Ok(Begins::Paused);
        }
        let begins = sqlx::query(
            "UPDATE runs SET started_at=strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
            WHERE space=?1 AND phase=?2 AND generation=?3 AND ending IS NULL
            AND (SELECT let_go=0 FROM ran_on o WHERE o.space=?1 AND o.phase=?2 AND o.generation=?3)
            AND EXISTS (SELECT 1 FROM workers w WHERE w.space=?1 AND w.phase=?2
                AND w.generation=?3 AND w.state='active')",
        )
        .bind(&worker.space)
        .bind(&worker.phase)
        .bind(worker.generation)
        .execute(&mut *tx)
        .await?;
        let begins = begins.rows_affected() == 1;
        if begins {
            allow_time(&mut tx, worker).await?;
        }
        tx.commit().await?;
        Ok(if begins { Begins::Now } else { Begins::No })
    }
}

/// What [`Store::begins_now`] found.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Begins {
    Now,
    /// It is over, or a process of it was started.
    No,
    /// The owner paused its project after they started it, or holds its task, so it was ended here.
    Paused,
}

/// `start` is absent if nobody looked whether it may start.
async fn start_or_not(
    tx: &mut SqliteConnection,
    space: &str,
    project: &str,
    start: Option<(&str, RoutePolicy, Reach)>,
) -> Result<LeadStarted> {
    let Some(lead) = Lead::read(tx, space, project).await? else {
        return Ok(LeadStarted::NothingWaits);
    };
    let late = end_overdue(tx, space, Some(&lead.phase)).await?;
    let waits: bool = sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM lead_queue
        WHERE space=? AND project=? AND taken=0)",
    )
    .bind(space)
    .bind(project)
    .fetch_one(&mut *tx)
    .await?;
    if !waits {
        return Ok(match late.questions {
            0 => LeadStarted::NothingWaits,
            _ => LeadStarted::Skipped(Skip::TooLate),
        });
    }
    // This one may just have been fenced, and then it still has to stop. What one that goes on
    // may have is checked again when it reads and when it answers.
    if lead.last == LastRun::Working {
        return Ok(LeadStarted::Busy);
    }
    // The owner interrupted it, and the same Lead goes on in a moment.
    if lead.goes_on {
        return Ok(LeadStarted::Busy);
    }
    // The owner can have given one of a paused task to the Lead that just ended.
    hand_up_held(tx, space, project).await?;
    let kept = hand_up_kept(tx, space, project).await?;
    // One that only the owner's hand gave to a Lead is no right to start another one. That one may
    // still answer it if it starts for something else.
    let asks = starts_for(tx, space, &lead.phase).await?;
    let Some(asks) = asks.into_iter().next() else {
        let why = Skip::NotHandled;
        let left = hand_up(tx, space, project, Which::All, why).await?;
        return Ok(LeadStarted::Skipped(match left {
            0 if kept => Skip::NeedsPerson,
            0 => Skip::Paused,
            _ => why,
        }));
    };
    let Some((base, policy, reach)) = start else {
        return Ok(LeadStarted::Busy);
    };
    let phase = For::Phase(&asks);
    if let Err(why) = lead.may_take(tx, policy, phase).await? {
        hand_up(tx, space, project, Which::All, why).await?;
        return Ok(LeadStarted::Skipped(why));
    }
    if !lead.settled {
        return Ok(LeadStarted::Busy);
    }
    if !lead.is_proven {
        hand_up(tx, space, project, Which::All, Skip::Unproven).await?;
        return Ok(LeadStarted::Skipped(Skip::Unproven));
    }
    let handed = lead.start(tx, base, policy, reach, true).await?;
    Ok(LeadStarted::New(handed))
}

/// What [`end_overdue`] did.
pub(crate) struct Overdue {
    pub fenced: bool,
    questions: u64,
}

/// The only place that applies the time limits, for one Lead or thread or for all of a space. Each question
/// that was with a Lead for too long goes to the owner. A Lead that took such a question, or whose
/// own time is up, is fenced. One that read a message of the owner and owes the answer only loses the question.
pub(crate) async fn end_overdue(
    tx: &mut SqliteConnection,
    space: &str,
    lead: Option<&str>,
) -> Result<Overdue> {
    // One moment for all of it. Otherwise a question could be due for one step only.
    let now: i64 = sqlx::query_scalar("SELECT unixepoch()")
        .fetch_one(&mut *tx)
        .await?;
    let fenced: Vec<(String, i64)> = sqlx::query_as(
        "UPDATE workers AS w SET state='fenced' WHERE space=?1 AND state='active'
        AND phase IN (SELECT id FROM phases WHERE space=?1 AND task IS NULL
            AND id=coalesce(?2,id))
        AND (EXISTS (SELECT 1 FROM lead_queue q WHERE q.space=w.space AND q.lead=w.phase
                AND q.taken=1 AND q.deadline<=?3)
            AND NOT EXISTS (SELECT 1 FROM lead_messages m WHERE m.space=w.space
                AND m.phase=w.phase AND m.generation=w.generation AND m.speaker='owner'
                AND m.answer IS NULL)
            OR (SELECT coalesce(d.at, unixepoch(r.started_at)+60*?4) FROM runs r
                LEFT JOIN run_deadlines d USING(space,phase,generation)
                WHERE r.space=w.space AND r.phase=w.phase AND r.generation=w.generation)<=?3)
        RETURNING phase,generation",
    )
    .bind(space)
    .bind(lead)
    .bind(now)
    .bind(MINUTES)
    .fetch_all(&mut *tx)
    .await?;
    for (phase, generation) in &fenced {
        sqlx::query(
            "INSERT INTO run_deadlines(space,phase,generation,at) VALUES (?,?,?,?)
            ON CONFLICT DO UPDATE SET at=min(at,excluded.at)",
        )
        .bind(space)
        .bind(phase)
        .bind(generation)
        .bind(now)
        .execute(&mut *tx)
        .await?;
    }
    let questions = sqlx::query(
        "UPDATE requests SET version=version+1, with_lead=0, owner_because=?1
        WHERE space=?2 AND id IN (SELECT request FROM lead_queue
            WHERE space=?2 AND lead=coalesce(?3,lead) AND deadline<=?4)",
    )
    .bind(Skip::TooLate.words())
    .bind(space)
    .bind(lead)
    .bind(now)
    .execute(&mut *tx)
    .await?;
    let due = lead_accepts::Which::Due(lead, now);
    let results = to_owner(tx, space, due, Skip::TooLate.words()).await?;
    Ok(Overdue {
        fenced: !fenced.is_empty(),
        questions: questions.rows_affected() + results,
    })
}

/// Whether this worker may still change anything. A Lead or an agent in a thread whose time is up is fenced here, so
/// commit also if the answer is no.
pub(crate) async fn may_act(tx: &mut SqliteConnection, worker: &Worker) -> Result<bool> {
    end_overdue(tx, &worker.space, Some(&worker.phase)).await?;
    is_active(tx, worker).await
}

/// Give a Lead's run as long as the questions it has may wait, but never past its own limit and
/// never less than before. Once it read a message of the owner, or if it goes on with the words of an
/// interrupt, it has all the time that a run may have, and so does the agent of a thread. Does nothing for a
/// task's worker.
pub(crate) async fn allow_time(tx: &mut SqliteConnection, worker: &Worker) -> Result<()> {
    sqlx::query(
        "INSERT INTO run_deadlines(space,phase,generation,at)
        SELECT r.space, r.phase, r.generation,
            min(max(q.deadline), unixepoch(r.started_at)+60*?)
        FROM runs r JOIN lead_queue q ON q.space=r.space AND q.lead=r.phase
        WHERE r.space=? AND r.phase=? AND r.generation=? GROUP BY r.generation
        ON CONFLICT DO UPDATE SET at=max(at,excluded.at)",
    )
    .bind(RUN_MINUTES)
    .bind(&worker.space)
    .bind(&worker.phase)
    .bind(worker.generation)
    .execute(&mut *tx)
    .await?;
    sqlx::query(
        "INSERT INTO run_deadlines(space,phase,generation,at)
        SELECT space, phase, generation, unixepoch(started_at)+60*?1 FROM runs
        WHERE space=?2 AND phase=?3 AND generation=?4 AND (EXISTS (SELECT 1 FROM lead_messages
            WHERE space=?2 AND phase=?3 AND generation=?4 AND speaker='owner')
            OR EXISTS (SELECT 1 FROM thread_messages
            WHERE space=?2 AND phase=?3 AND generation=?4 AND speaker='owner')
            OR EXISTS (SELECT 1 FROM interrupts i JOIN phases p ON p.space=i.space AND p.id=i.phase
            WHERE i.space=?2 AND i.phase=?3 AND i.started=?4 AND p.task IS NULL))
        ON CONFLICT DO UPDATE SET at=max(at,excluded.at)",
    )
    .bind(RUN_MINUTES)
    .bind(&worker.space)
    .bind(&worker.phase)
    .bind(worker.generation)
    .execute(tx)
    .await?;
    Ok(())
}

/// The Lead the owner turned on for a project, and how its newest run stands.
pub(crate) struct Lead {
    space: String,
    pub phase: String,
    pub account: String,
    pub allowed: bool,
    pub sign_in_notice: Option<&'static str>,
    pub asks: Asks,
    pub questions: i64,
    pub worker: Option<Worker>,
    pub last: LastRun,
    /// Nothing of the last run is left and its edits are kept.
    pub settled: bool,
    /// False if that rests on a risk that the owner accepted. Then only they start the next one.
    is_proven: bool,
    /// The owner interrupted its last run, and the same agent goes on with their words.
    pub goes_on: bool,
}

impl Lead {
    fn only_by_tap(&self, policy: RoutePolicy) -> Option<OnlyByTap> {
        let check = self.sign_in_notice.is_some();
        only_by_tap(self.allowed || check, check, policy)
    }

    pub async fn read(
        tx: &mut SqliteConnection,
        space: &str,
        project: &str,
    ) -> Result<Option<Self>> {
        type Setting = (
            String,
            String,
            bool,
            i64,
            Option<String>,
            Option<String>,
            bool,
            bool,
        );
        let setting: Option<Setting> = sqlx::query_as(concat!(
            "SELECT p.id, j.lead_account, j.lead_starts_itself, j.lead_questions,
            j.lead_model, j.lead_effort, j.lead_sign_outs IS NULL, ",
            crate::beforehand::confirmed_sign_in!(
                "a",
                "j.lead_person",
                "j.lead_sign_outs",
                "j.lead_known_as"
            ),
            " FROM projects j JOIN phases p ON p.space=j.space AND p.project=j.id
            JOIN accounts a ON a.space=j.space AND a.id=j.lead_account
            WHERE j.space=? AND j.id=? AND p.task IS NULL"
        ))
        .bind(space)
        .bind(project)
        .fetch_optional(&mut *tx)
        .await?;
        let Some((phase, account, allowed, questions, model, effort, earlier, same)) = setting
        else {
            return Ok(None);
        };
        let newest = Newest::read(tx, space, &phase, &account).await?;
        Ok(Some(Self {
            space: space.into(),
            account,
            allowed: allowed && same,
            sign_in_notice: crate::beforehand::sign_in_notice(allowed && !same, earlier),
            asks: Asks { model, effort },
            questions,
            worker: newest.worker,
            last: newest.last,
            settled: newest.settled,
            is_proven: newest.is_proven,
            goes_on: interrupts::waits(tx, space, &phase).await?,
            phase,
        }))
    }

    /// Whether a question may go to this Lead.
    pub async fn may_take(
        &self,
        tx: &mut SqliteConnection,
        policy: RoutePolicy,
        start: For<'_>,
    ) -> Result<std::result::Result<(), Skip>> {
        let trigger = Trigger::LeadQuestion;
        let answer = dispatch(tx, &self.space, &self.account, policy, trigger, start).await?;
        let answer = answer.unwrap_or(Disposition::Block);
        let pace = pace(tx, &self.space, start, None).await?;
        let at_limit = limits(tx, &self.space, 0).await?.holds(
            &self.account,
            None,
            self.asks.model.as_deref(),
        );
        let last = match self.goes_on {
            true => LastRun::Working,
            false => self.last,
        };
        Ok(may_take(self.allowed, answer, last, at_limit, pace))
    }

    /// Whether a new question or result of this worker may go to this Lead. A chain that no
    /// owner started ends with the owner.
    pub async fn may_take_from(
        &self,
        tx: &mut SqliteConnection,
        policy: RoutePolicy,
        maker: &Worker,
    ) -> Result<std::result::Result<(), Skip>> {
        let by_itself: bool = sqlx::query_scalar(
            "SELECT automatic FROM workers WHERE space=? AND phase=? AND generation=?",
        )
        .bind(&maker.space)
        .bind(&maker.phase)
        .bind(maker.generation)
        .fetch_one(&mut *tx)
        .await?;
        if by_itself {
            return Ok(Err(Skip::NotTheirRun));
        }
        let start = For::Phase(&maker.phase);
        self.may_take(tx, policy, start).await
    }

    /// The questions its next run would get, by the delivery that brings each.
    async fn waiting(&self, tx: &mut SqliteConnection) -> Result<BTreeSet<i64>> {
        let ids: Vec<i64> = sqlx::query_scalar(
            "SELECT d.id FROM lead_queue q JOIN deliveries d USING(space,seq)
            WHERE q.space=? AND q.lead=? AND d.phase=q.lead",
        )
        .bind(&self.space)
        .bind(&self.phase)
        .fetch_all(tx)
        .await?;
        Ok(ids.into_iter().collect())
    }

    /// The owner tapped to give something to the run that is at work. It may still get ready, and from
    /// now on it is a start of theirs, which no setting keeps back.
    pub async fn is_wanted(&self, tx: &mut SqliteConnection) -> Result<()> {
        sqlx::query("UPDATE workers SET automatic=0 WHERE space=? AND phase=? AND state='active'")
            .bind(&self.space)
            .bind(&self.phase)
            .execute(tx)
            .await?;
        Ok(())
    }

    pub async fn start(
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
            plan: 0,
            pause: PauseShown::default(),
            policy,
            reach,
            asks: &self.asks,
        };
        let (space, phase, last) = (&self.space, &self.phase, self.worker.as_ref());
        let handed = next_run(tx, space, phase, last, base, &order, automatic).await?;
        allow_time(tx, &handed.worker).await?;
        Ok(handed)
    }
}

/// How the newest run of a Lead or of a thread stands. Each of theirs begins anew, so the next one
/// is ordinary.
pub(crate) struct Newest {
    pub worker: Option<Worker>,
    /// The account that it runs or ran on.
    pub ran_on: Option<String>,
    pub last: LastRun,
    /// Nothing of it is left and its edits are kept.
    pub settled: bool,
    /// See [`Lead::is_proven`].
    pub is_proven: bool,
}

impl Newest {
    /// `account` is the one that the next run is for.
    pub async fn read(
        tx: &mut SqliteConnection,
        space: &str,
        phase: &str,
        account: &str,
    ) -> Result<Self> {
        type Run = (i64, String, bool, Option<String>, bool, String, bool);
        let run: Option<Run> = sqlx::query_as(concat!(
            "SELECT generation, state, ",
            settled!(),
            ",
            ending, limited_until IS NOT NULL, account,
            NOT EXISTS (SELECT 1 FROM unproven_ends u WHERE u.space=w.space
                AND u.phase=w.phase AND u.generation=w.generation)
            FROM workers w JOIN runs r USING(space,phase,generation)
            JOIN ran_on USING(space,phase,generation)
            WHERE space=? AND phase=? ORDER BY generation DESC LIMIT 1"
        ))
        .bind(space)
        .bind(phase)
        .fetch_optional(tx)
        .await?;
        let Some((generation, state, settled, ending, limited, ran_on, is_proven)) = run else {
            return Ok(Self {
                worker: None,
                ran_on: None,
                last: LastRun::Never,
                settled: true,
                is_proven: true,
            });
        };
        Ok(Self {
            last: match (ending.as_deref(), limited) {
                _ if state == "active" => LastRun::Working,
                (Some("finished"), _) => LastRun::Finished,
                // The owner chose this account since. What the other one did does not count
                // against it.
                _ if ran_on != account => LastRun::Finished,
                (Some("failed"), true) => LastRun::Limited,
                _ => LastRun::Failed,
            },
            settled,
            is_proven,
            ran_on: Some(ran_on),
            worker: Some(Worker {
                space: space.into(),
                phase: phase.into(),
                generation,
            }),
        })
    }
}

/// Another run in the place of the `last` one, or the first one, which begins at `base`.
pub(crate) async fn next_run(
    tx: &mut SqliteConnection,
    space: &str,
    phase: &str,
    last: Option<&Worker>,
    base: &str,
    order: &Order<'_>,
    automatic: bool,
) -> Result<Handed> {
    if let Some(last) = last {
        let facts = PhaseFacts::read(tx, space, phase).await?;
        let facts = facts.expect("a run always has its phase");
        return follow(tx, last, facts, order, automatic).await;
    }
    let handed = Handed {
        worker: Worker {
            space: space.into(),
            phase: phase.into(),
            generation: 1,
        },
        after: 0,
        files: base.into(),
    };
    insert_worker(tx, &handed, order, automatic).await?;
    Ok(handed)
}

/// Give a new question to the project's Lead if it may take it. Otherwise the owner has it, with
/// the reason in plain words, or without one if the project has no Lead.
pub(crate) async fn route_question(
    tx: &mut SqliteConnection,
    worker: &Worker,
    project: &str,
    request: &str,
    policy: RoutePolicy,
) -> Result<()> {
    let space = &worker.space;
    let Some(lead) = Lead::read(tx, space, project).await? else {
        return Ok(());
    };
    let may_take = match asks_for_stranger(tx, space, request).await? {
        true => Err(Skip::Strangers),
        false => lead.may_take_from(tx, policy, worker).await?,
    };
    if let Err(why) = may_take {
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
    give_to_lead(tx, space, &lead.phase, request, true).await
}

/// `only_asked` is true for a question nobody has seen yet. Any other gets a new version if the
/// owner had it.
async fn give_to_lead(
    tx: &mut SqliteConnection,
    space: &str,
    lead: &str,
    request: &str,
    only_asked: bool,
) -> Result<()> {
    sqlx::query(
        "UPDATE requests SET version=version+(with_lead=0 AND NOT ?), with_lead=1,
        owner_because=NULL, lead_note=NULL, lead_deadline=unixepoch()+60*?
        WHERE space=? AND id=?",
    )
    .bind(only_asked)
    .bind(MINUTES)
    .bind(space)
    .bind(request)
    .execute(&mut *tx)
    .await?;
    let (publication, version, ask): (i64, i64, String) = sqlx::query_as(
        "SELECT r.publication,r.version,w.ask FROM requests r
        JOIN wordings w ON w.space=r.space AND w.request=r.id
        WHERE r.space=? AND r.id=? ORDER BY w.number DESC LIMIT 1",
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

/// Give the Lead's open questions to the owner, with the reason, and return how many it were. One
/// that a Lead took is among them even if its task was dropped meanwhile. No other Lead would get it
/// after the task is taken up again.
pub(crate) async fn hand_up(
    tx: &mut SqliteConnection,
    space: &str,
    project: &str,
    which: Which,
    why: Skip,
) -> Result<u64> {
    let handed = sqlx::query(
        "UPDATE requests SET version=version+1, with_lead=0, owner_because=?1
        WHERE space=?2 AND (id IN (SELECT request FROM lead_queue WHERE space=?2 AND project=?3
                AND (?4 OR taken=1 OR version>1))
            OR state='open' AND with_lead=1 AND 'pending'<>(SELECT d.state FROM deliveries d
                JOIN events e USING(space,seq) JOIN phases p ON p.space=d.space AND p.id=d.phase
                WHERE d.space=?2 AND p.project=?3 AND p.task IS NULL AND e.kind=?5
                AND e.artifact=requests.id ORDER BY d.seq DESC LIMIT 1))",
    )
    .bind(why.words())
    .bind(space)
    .bind(project)
    .bind(which == Which::All)
    .bind(QUESTION)
    .execute(&mut *tx)
    .await?;
    let results = match which {
        Which::All => lead_accepts::Which::OfProject(project),
        Which::Its => lead_accepts::Which::TakenIn(project),
    };
    let results = to_owner(tx, space, results, why.words()).await?;
    Ok(handed.rows_affected() + results)
}

/// Give the owner each question of a paused task that no Lead took yet. One that the owner gave to a
/// Lead stays there as long as that one is at work, because no other starts for it. A result goes to
/// the owner in any case, so that nothing is accepted during a pause but by them.
pub(crate) async fn hand_up_held(
    tx: &mut SqliteConnection,
    space: &str,
    project: &str,
) -> Result<()> {
    sqlx::query(
        "UPDATE requests SET version=version+1, with_lead=0, owner_because=?1
        WHERE space=?2
        AND id IN (SELECT request FROM lead_queue WHERE space=?2 AND project=?3 AND taken=0)
        AND (lead_by_owner=0 OR NOT EXISTS (SELECT 1 FROM workers w JOIN phases p
            ON p.space=w.space AND p.id=w.phase WHERE p.space=?2 AND p.project=?3
            AND p.task IS NULL AND w.state='active'))
        AND task IN (SELECT task FROM held_tasks WHERE space=?2)",
    )
    .bind(Skip::Paused.words())
    .bind(space)
    .bind(project)
    .execute(&mut *tx)
    .await?;
    let held = lead_accepts::Which::HeldIn(project);
    to_owner(tx, space, held, Skip::Paused.words()).await?;
    Ok(())
}

/// The phases whose questions and results may start this Lead by itself.
pub(crate) async fn starts_for(
    tx: &mut SqliteConnection,
    space: &str,
    lead: &str,
) -> Result<Vec<String>> {
    sqlx::query_scalar(
        "SELECT DISTINCT q.asks FROM lead_queue q
        LEFT JOIN requests r ON r.space=q.space AND r.id=q.request
        WHERE q.space=? AND q.lead=? AND q.taken=0 AND (q.result IS NOT NULL OR r.version=1)",
    )
    .bind(space)
    .bind(lead)
    .fetch_all(tx)
    .await
}

/// The same for each task whose agents a person starts, because a Lead would start for its question. One
/// that runs already takes what waits, and nothing starts for that. Says whether there was one.
async fn hand_up_kept(tx: &mut SqliteConnection, space: &str, project: &str) -> Result<bool> {
    let mut any = false;
    let asks: Vec<String> = sqlx::query_scalar(
        "SELECT DISTINCT asks FROM lead_queue WHERE space=? AND project=? AND taken=0",
    )
    .bind(space)
    .bind(project)
    .fetch_all(&mut *tx)
    .await?;
    for phase in asks {
        let Some(held) = held(tx, space, Action::Start, About::Phase(&phase)).await? else {
            continue;
        };
        sqlx::query(
            "UPDATE requests SET version=version+1, with_lead=0, owner_because=?1 WHERE space=?2
            AND id IN (SELECT request FROM lead_queue WHERE space=?2 AND asks=?3 AND taken=0)",
        )
        .bind(held.says())
        .bind(space)
        .bind(&phase)
        .execute(&mut *tx)
        .await?;
        let of_phase = lead_accepts::Which::OfPhase(&phase);
        to_owner(tx, space, of_phase, &held.says()).await?;
        any = true;
    }
    Ok(any)
}

/// Give the owner what this Lead may not have any more, before it reads or answers. The owner or
/// the Host can have changed what its account may do. A question that the owner gave it needs only
/// what the owner's own request needs.
///
/// Does nothing for any other worker.
pub(crate) async fn withdraw_refused(
    tx: &mut SqliteConnection,
    worker: &Worker,
    policy: RoutePolicy,
) -> Result<()> {
    let space = &worker.space;
    let facts = PhaseFacts::read(tx, space, &worker.phase).await?;
    let Some(RunFor::Lead { project }) = facts.map(|facts| facts.is_for) else {
        return Ok(());
    };
    let Some(lead) = Lead::read(tx, space, &project).await? else {
        return Ok(());
    };
    hand_up_held(tx, space, &project).await?;
    // It runs, so nothing starts for them, and what it took before a pause it may finish.
    let by_itself = lead.may_take(tx, policy, For::Nothing).await?.err();
    let answer = dispatch(
        tx,
        space,
        &lead.account,
        policy,
        Trigger::OwnerRequest,
        For::Nothing,
    )
    .await?;
    let by_owner = (answer != Some(Disposition::EligibleForDispatch)).then_some(Skip::Denied);
    sqlx::query(
        "UPDATE requests SET version=version+1, with_lead=0, owner_because=
            iif(lead_by_owner=1,?1,?2)
        WHERE space=?3 AND id IN (SELECT request FROM lead_queue WHERE space=?3 AND lead=?4)
        AND iif(lead_by_owner=1,?1,?2) IS NOT NULL",
    )
    .bind(by_owner.map(Skip::words))
    .bind(by_itself.map(Skip::words))
    .bind(space)
    .bind(&worker.phase)
    .execute(&mut *tx)
    .await?;
    if let Some(why) = by_itself {
        let its = lead_accepts::Which::With(&worker.phase);
        to_owner(tx, space, its, why.words()).await?;
    }
    Ok(())
}

/// Take back questions and results that are no longer the Lead's, before it reads them. Questions of
/// a dropped task stay for the time after.
pub(crate) async fn withdraw_settled(
    tx: &mut SqliteConnection,
    space: &str,
    phase: &str,
) -> Result<()> {
    sqlx::query(
        "UPDATE deliveries SET state='withdrawn'
        WHERE space=?1 AND phase=?2 AND state='pending'
        AND seq IN (SELECT seq FROM events WHERE space=?1 AND connection IS NULL
            AND kind IN (?3,?4))
        AND seq NOT IN (SELECT seq FROM lead_queue WHERE space=?1 AND lead=?2)
        AND seq NOT IN (SELECT seq FROM resting_questions WHERE space=?1)",
    )
    .bind(space)
    .bind(phase)
    .bind(QUESTION)
    .bind(RESULT)
    .execute(tx)
    .await?;
    Ok(())
}

/// A question, if this worker is the Lead of the project that asked it and its task takes answers.
async fn for_lead(
    tx: &mut SqliteConnection,
    lead: &Worker,
    request: &str,
) -> Result<Option<Found>> {
    let touches = Touches::Request(request);
    if touches.refused(tx, &lead.space).await?.is_some() {
        return Ok(None);
    }
    let Some(found) = Found::read(tx, &lead.space, request).await? else {
        return Ok(None);
    };
    let own = Lead::read(tx, &lead.space, &found.project).await?;
    Ok(own
        .is_some_and(|own| own.phase == lead.phase)
        .then_some(found))
}
