use orchard_core::{
    RoutePolicy, RunFor,
    delivery::{DECISION, INTERPRETATION},
    phase::Status,
    question::{Answer, Kind, Question, Refused, Response, Speaker, State, may_answer},
};
use sqlx::{Error, Result, Row, SqliteConnection, sqlite::SqliteRow};

use crate::{
    Store,
    beforehand::{Seen, add_answer, is_as_seen},
    commands::{Earlier, Refusal, Tap, Tapped, Touches},
    events::HostEvent,
    leads::route_question,
    pauses::PauseShown,
    results::{Receiver, outdate_proposal},
    runs::{Ending, close_run},
    values::{PhaseFacts, from_json, json, new_id},
    workers::{Asks, Progress, Saving, Worker, ended_with, save_in},
};

/// What a question says, as plain text or simple Markdown. A Lead can change all of it.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Wording {
    pub goal: String,
    pub situation: String,
    pub ask: String,
    pub safe_default: String,
    pub recommendation: Option<String>,
    /// What the worker can still do without an answer.
    pub can_continue: Option<String>,
    pub attempts: Vec<String>,
    /// Each option's label and consequence.
    pub options: Vec<(String, String)>,
}

/// What a worker asks. Nobody can change anything but the wording later.
#[derive(Clone, Debug)]
pub struct Asking {
    pub kind: Kind,
    pub blocking: bool,
    /// What it wants to be allowed, whatever the kind says. Only the owner can allow it.
    pub requested_scope: Option<String>,
    /// The design heading it is about. An answer then protects that section.
    pub section: Option<String>,
    pub wording: Wording,
}

#[derive(Debug, PartialEq, Eq)]
pub enum Asked {
    /// The questions, in the order in which they were asked.
    New(Vec<String>),
    /// This worker asked exactly this before, and its run has ended.
    Already(Vec<String>),
    /// Nothing was saved or asked.
    NotSaved(Progress),
}

/// One answer, with what was on screen when it was given.
#[derive(Clone, Copy, Debug)]
pub struct Choice<'a> {
    pub request: &'a str,
    /// The question's, which also changes when someone else has it.
    pub version: i64,
    pub publication: i64,
    /// Which wording this answers. The owner may also answer the first one, which is the worker's
    /// own. Everyone else answers the newest one.
    pub wording: i64,
    /// `None` means none of these, which needs a note.
    pub response: Option<&'a str>,
    pub note: &'a str,
}

/// What the owner saw of the run that goes on with their answer, or with the result they sent back.
#[derive(Clone, Copy, Debug)]
pub struct GoesOn<'a> {
    pub account: &'a str,
    pub asks: &'a Asks,
    /// See [`crate::PlanView::version`].
    pub plan: i64,
    /// The newest revision, which can be another one than the approved one.
    pub newest: i64,
    pub pause: PauseShown,
    /// Which merges the next worker does not start with, in the words that stood there.
    pub without: Option<&'a str>,
    /// As [`crate::ByItself::starts_from`].
    pub starts_from: &'a str,
}

impl GoesOn<'_> {
    /// What the tap says beside the rest, so that the same one says one thing only.
    pub(crate) fn told(&self, what: &str) -> String {
        self.asks.with(json(&(
            (what, "goes on", self.account),
            (
                self.plan,
                self.newest,
                self.pause,
                self.without,
                self.starts_from,
            ),
        )))
    }

    /// `generation` is the run that asked or made the result, for the yes with this
    /// number.
    pub(crate) async fn is_as_shown(
        &self,
        tx: &mut SqliteConnection,
        space: &str,
        (task, phase): (&str, &str),
        publication: i64,
        generation: i64,
    ) -> Result<bool> {
        let designs: bool = sqlx::query_scalar("SELECT designs FROM phases WHERE space=? AND id=?")
            .bind(space)
            .bind(phase)
            .fetch_one(&mut *tx)
            .await?;
        let seen = Seen {
            // Nobody goes on designing once a design is approved.
            publication: if designs { 0 } else { publication },
            newest: self.newest,
            plan: self.plan,
            phases: &[(phase.into(), generation)],
            pause: Some(self.pause),
            starts_from: Some(self.starts_from),
        };
        if !is_as_seen(tx, space, task, seen).await? {
            return Ok(false);
        }
        let run = sqlx::query(
            "SELECT account, asked_model, asked_effort FROM runs
            WHERE space=? AND phase=? AND generation=?",
        )
        .bind(space)
        .bind(phase)
        .bind(generation)
        .fetch_optional(tx)
        .await?;
        let Some(run) = run else { return Ok(false) };
        let account: &str = run.try_get("account")?;
        Ok(account == self.account && Asks::from(&run)? == *self.asks)
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Receipt {
    /// False for a Lead's interpretation, which decides nothing.
    pub decision: bool,
    /// The question's version then, and which of its wordings that was.
    pub version: i64,
    pub wording: i64,
    pub publication: i64,
    pub response: Option<String>,
    pub label: String,
    pub note: String,
    /// What the Lead relied on. Empty for the owner.
    pub basis: String,
    pub by: String,
    pub at: String,
}

/// What came of a Lead's answer.
#[derive(Debug, PartialEq, Eq)]
pub enum Answered {
    Recorded(Receipt),
    /// The same answer was recorded before. This is the first receipt.
    Already(Receipt),
    Refused(Refused),
    /// The phase is done, so nobody would read it.
    PhaseDone,
    /// No such question in this Lead's project.
    Missing,
    Fenced,
}

impl Store {
    /// A worker saves its work and asks up to five questions. Its run ends with that, so it asks at
    /// most once. They go to the project's Lead if that may start now, and otherwise to the owner.
    ///
    /// `lead_policy` is the Host's policy for the Lead's account. It does not matter without one.
    pub async fn ask(
        &self,
        worker: &Worker,
        saving: Saving<'_>,
        asking: &[Asking],
        lead_policy: RoutePolicy,
    ) -> Result<Asked> {
        let Worker {
            space,
            phase,
            generation,
        } = worker;
        if asking.is_empty() {
            return Err(Error::InvalidArgument("no question".into()));
        }
        let contents: Vec<_> = asking.iter().map(content).collect();
        let mut tx = self.write().await?;
        let before: Vec<(String, String)> = sqlx::query_as(
            "SELECT id, content FROM requests WHERE space=? AND phase=? AND generation=?
            ORDER BY place",
        )
        .bind(space)
        .bind(phase)
        .bind(generation)
        .fetch_all(&mut *tx)
        .await?;
        let (ids, before): (Vec<_>, Vec<_>) = before.into_iter().unzip();
        if !ids.is_empty() && before == contents && ended_with(&mut tx, worker, saving).await? {
            return Ok(Asked::Already(ids));
        }
        let facts = PhaseFacts::read(&mut tx, space, phase).await?;
        let Some((RunFor::Task { project, task }, publication)) =
            facts.map(|facts| (facts.is_for, facts.publication))
        else {
            return Ok(Asked::NotSaved(Progress::WrongRole));
        };
        let progress = save_in(&mut tx, worker, saving).await?;
        if !matches!(progress, Progress::Saved(_)) {
            return Ok(Asked::NotSaved(progress));
        }
        // An approval fences the workers before it, so an active one has the newest design.
        let at: String = sqlx::query_scalar("SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now')")
            .fetch_one(&mut *tx)
            .await?;
        let mut ids = Vec::new();
        for ((place, one), content) in (1_i64..).zip(asking).zip(&contents) {
            let id = new_id(&mut tx, "q").await?;
            sqlx::query(
                "INSERT INTO requests(space,id,task,phase,generation,asked_at,place,publication,
                kind,blocking,requested_scope,section,content,with_lead)
                VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,0)",
            )
            .bind(space)
            .bind(&id)
            .bind(&task)
            .bind(phase)
            .bind(generation)
            .bind(&at)
            .bind(place)
            .bind(publication)
            .bind(one.kind.name())
            .bind(one.blocking)
            .bind(&one.requested_scope)
            .bind(&one.section)
            .bind(content)
            .execute(&mut *tx)
            .await?;
            word(&mut tx, space, &id, (1, 1), false, &one.wording).await?;
            route_question(&mut tx, worker, &project, &id, lead_policy).await?;
            ids.push(id);
        }
        close_run(&mut tx, worker, Ending::Asked).await?;
        tx.commit().await?;
        Ok(Asked::New(ids))
    }

    /// The owner answers, or replaces what the Lead answered. The phase gets each decision in the
    /// same step, for its next worker. This starts nothing and permits nothing else.
    ///
    /// All `choices` answer questions of one run, and either all of them are recorded or none.
    pub async fn answer(
        &self,
        tap: Tap<'_>,
        choices: &[Choice<'_>],
        receiver: Receiver<'_>,
    ) -> Result<Tapped<Vec<Receipt>>> {
        self.answered(tap, choices, receiver, None).await
    }

    /// The same, and the phase goes on once, as soon as it can. The Host does that with
    /// [`Store::start_approved`]. Refused if a question of the phase would still be open after it.
    pub async fn answer_and_go_on(
        &self,
        tap: Tap<'_>,
        choices: &[Choice<'_>],
        receiver: Receiver<'_>,
        goes_on: GoesOn<'_>,
    ) -> Result<Tapped<Vec<Receipt>>> {
        self.answered(tap, choices, receiver, Some(goes_on)).await
    }

    async fn answered(
        &self,
        tap: Tap<'_>,
        choices: &[Choice<'_>],
        receiver: Receiver<'_>,
        goes_on: Option<GoesOn<'_>>,
    ) -> Result<Tapped<Vec<Receipt>>> {
        let Some((first, more)) = choices.split_first() else {
            return Ok(Refusal::Missing.into());
        };
        let says = |choice: &Choice<'_>| {
            json(&(
                (choice.request, choice.version, choice.wording),
                (choice.publication, choice.response, choice.note),
            ))
        };
        // The words for one answer are as old as the table, so a tap from before an update is known.
        let what = json(&(
            ("answer", first.request, first.version),
            (first.publication, first.response, first.note),
            receiver,
        ));
        let several = if more.is_empty() { more } else { choices };
        let what = several.iter().fold(what, |what, one| what + &says(one));
        let what = match goes_on {
            None => what,
            Some(on) => on.told(&what),
        };
        let mut tx = self.write().await?;
        if let Some(earlier) = tap
            .earlier(&mut tx, &what, Touches::Request(first.request))
            .await?
        {
            // The words for one answer do not say to which wording. What it recorded does, also from before an update.
            let recorded = receipt(&mut tx, tap.space, first.request, DECISION).await?;
            let is_same = recorded.is_none_or(|one| one.wording == first.wording);
            return Ok(match earlier {
                Earlier::Same(_) if !is_same => Refusal::Conflict.into(),
                earlier => earlier.into(),
            });
        }
        let mut all = Vec::new();
        for choice in choices {
            let Some(found) = Found::read(&mut tx, tap.space, choice.request).await? else {
                return Ok(Refusal::Missing.into());
            };
            all.push((*choice, found));
        }
        let asker = &all[0].1;
        let of_one_run =
            |(_, one): &(_, Found)| one.phase == asker.phase && one.generation == asker.generation;
        if !all.iter().all(of_one_run) {
            return Ok(Refusal::Outdated.into());
        }
        let is_there = (receiver.is_there(&mut tx, tap.space, &asker.phase)).await?
            && match goes_on {
                None => true,
                // An older answer is only a message for whoever comes next. Another worker went on since.
                Some(on) => {
                    let of = (&*asker.task, &*asker.phase);
                    let last = receiver.generation;
                    !receiver.working
                        && last == asker.generation
                        && on
                            .is_as_shown(&mut tx, tap.space, of, first.publication, last)
                            .await?
                }
            };
        let mut receipts = Vec::new();
        for (choice, found) in &all {
            let said = Said {
                speaker: Speaker::Owner,
                by: tap.owner,
                basis: "",
                choice: *choice,
            };
            match said.record(&mut tx, tap.space, found).await? {
                Answered::Recorded(receipt) => receipts.push(receipt),
                Answered::Refused(why) => return Ok(Refusal::Answer(why).into()),
                Answered::PhaseDone => return Ok(Refusal::PhaseDone.into()),
                // The same answer from another tap, such as a second screen.
                Answered::Already(_) => return Ok(Refusal::Answer(Refused::Answered).into()),
                Answered::Missing | Answered::Fenced => return Ok(Refusal::Missing.into()),
            }
        }
        if !is_there {
            return Ok(Refusal::Outdated.into());
        }
        if let Some(on) = goes_on {
            if any_open(&mut tx, tap.space, &asker.phase).await? {
                return Ok(Refusal::Outdated.into());
            }
            let (request, last) = (first.request, receiver.generation);
            add_answer(&mut tx, tap, request, &asker.phase, last, on.without).await?;
        }
        tap.record(&mut tx, &what, first.request, Some(&asker.project))
            .await?;
        tx.commit().await?;
        Ok(Tapped::Done(receipts))
    }
}

/// Whether somebody still has to answer something that this phase asked.
async fn any_open(tx: &mut SqliteConnection, space: &str, phase: &str) -> Result<bool> {
    sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM requests WHERE space=? AND phase=? AND state='open')",
    )
    .bind(space)
    .bind(phase)
    .fetch_one(tx)
    .await
}

/// A question as it is now.
pub(crate) struct Found {
    pub task: String,
    pub phase: String,
    /// The run that asked.
    pub generation: i64,
    pub project: String,
    pub question: Question,
    /// The newest wording's number, and the question's version that it came with.
    pub wording: i64,
    pub worded_at: i64,
    pub lead_note: Option<String>,
}

impl Found {
    pub async fn read(
        tx: &mut SqliteConnection,
        space: &str,
        request: &str,
    ) -> Result<Option<Self>> {
        let row = sqlx::query(
            "SELECT r.*, t.project, w.number AS wording, w.version AS worded_at,
            (SELECT max(b.number) FROM step_yeses b WHERE b.space=r.space AND b.phase=r.phase) current,
            EXISTS (SELECT 1 FROM answers a WHERE a.space=r.space AND a.request=r.id
                AND a.kind='decision') decided
            FROM requests r JOIN tasks t ON t.space=r.space AND t.id=r.task
            JOIN wordings w ON w.space=r.space AND w.request=r.id
            WHERE r.space=? AND r.id=? ORDER BY w.number DESC LIMIT 1",
        )
        .bind(space)
        .bind(request)
        .fetch_optional(tx)
        .await?;
        let Some(row) = row else { return Ok(None) };
        let state = match row.try_get("state")? {
            "open" => State::Open,
            "answered" if row.try_get("decided")? => State::Decided,
            "answered" => State::Interpreted,
            _ => State::Closed,
        };
        let scope: Option<String> = row.try_get("requested_scope")?;
        Ok(Some(Self {
            task: row.try_get("task")?,
            phase: row.try_get("phase")?,
            generation: row.try_get("generation")?,
            project: row.try_get("project")?,
            question: Question {
                kind: kind_of(&row)?,
                asks_for_scope: scope.is_some(),
                state,
                with_lead: row.try_get("with_lead")?,
                version: row.try_get("version")?,
                publication: row.try_get("publication")?,
                current_publication: row.try_get("current")?,
            },
            wording: row.try_get("wording")?,
            worded_at: row.try_get("worded_at")?,
            lead_note: row.try_get("lead_note")?,
        }))
    }
}

/// An unknown kind is treated as one only the owner may answer.
pub(crate) fn kind_of(row: &SqliteRow) -> Result<Kind> {
    Ok(Kind::named(row.try_get("kind")?).unwrap_or(Kind::Decision))
}

/// Someone's answer to a question, before the rules look at it.
pub(crate) struct Said<'a> {
    pub speaker: Speaker,
    pub by: &'a str,
    pub basis: &'a str,
    pub choice: Choice<'a>,
}

impl Said<'_> {
    /// Record the answer and send it to the phase. The caller commits.
    pub async fn record(
        &self,
        tx: &mut SqliteConnection,
        space: &str,
        found: &Found,
    ) -> Result<Answered> {
        let choice = self.choice;
        let note = choice.note.trim();
        let decision = self.speaker == Speaker::Owner;
        let kind = if decision { DECISION } else { INTERPRETATION };
        if let Some(first) = receipt(tx, space, choice.request, kind).await? {
            let given = (
                (first.version, first.wording),
                (first.publication, first.response.as_deref()),
            );
            let words = (&*first.note, &*first.basis, &*first.by);
            let asked = (
                (choice.version, choice.wording),
                (choice.publication, choice.response),
            );
            let same = given == asked && words == (note, self.basis, self.by);
            return Ok(if same {
                Answered::Already(first)
            } else {
                Answered::Refused(Refused::Answered)
            });
        }
        if choice.wording != found.wording && !(decision && choice.wording == 1) {
            return Ok(Answered::Refused(Refused::Reworded));
        }
        // A response counts only for the wording it was offered with.
        let label: Option<String> = sqlx::query_scalar(
            "SELECT label FROM responses WHERE space=? AND id=? AND request=? AND wording=?",
        )
        .bind(space)
        .bind(choice.response)
        .bind(choice.request)
        .bind(choice.wording)
        .fetch_optional(&mut *tx)
        .await?;
        let answer = Answer {
            by: self.speaker,
            version: choice.version,
            publication: choice.publication,
            response: match (choice.response, &label) {
                (None, _) => Response::NoneOfThese,
                (Some(_), Some(_)) => Response::Offered,
                (Some(_), None) => Response::NotOffered,
            },
            has_note: !note.is_empty(),
            has_basis: !self.basis.is_empty(),
        };
        if let Err(refused) = may_answer(found.question, answer) {
            return Ok(Answered::Refused(refused));
        }
        let facts = PhaseFacts::read(tx, space, &found.phase).await?;
        if facts.is_some_and(|facts| matches!(facts.status, Status::Done | Status::LeftOut)) {
            return Ok(Answered::PhaseDone);
        }
        let asked = wording(tx, space, choice.request, choice.wording).await?;
        let label = match label {
            Some(label) => label,
            None if asked.options.is_empty() => "In their own words".into(),
            None => "None of these".into(),
        };
        sqlx::query(
            "INSERT INTO answers(space,request,kind,version,wording,publication,response,label,
            note,basis,by) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
        )
        .bind(space)
        .bind(choice.request)
        .bind(kind)
        .bind(choice.version)
        .bind(choice.wording)
        .bind(choice.publication)
        .bind(choice.response)
        .bind(&label)
        .bind(note)
        .bind(self.basis)
        .bind(self.by)
        .execute(&mut *tx)
        .await?;
        sqlx::query("UPDATE requests SET state='answered' WHERE space=? AND id=?")
            .bind(space)
            .bind(choice.request)
            .execute(&mut *tx)
            .await?;
        // Without an option to choose, the note is the whole answer.
        let mut words = match (choice.response, asked.options.is_empty()) {
            (None, true) => String::new(),
            _ => label + "\n\n",
        };
        words += note;
        words.truncate(words.trim_end().len());
        if !self.basis.is_empty() {
            words += &format!("\n\nBased on: {}", self.basis);
        }
        let message = HostEvent {
            artifact: choice.request,
            kind,
            revision: &choice.publication.to_string(),
            key: &asked.ask,
            value: &words,
            author: self.by,
        };
        if decision {
            outdate_proposal(tx, space, &found.phase).await?;
        }
        message.send(tx, space, &found.phase).await?;
        let recorded = receipt(tx, space, choice.request, kind).await?;
        Ok(recorded.map_or(Answered::Missing, Answered::Recorded))
    }
}

async fn receipt(
    tx: &mut SqliteConnection,
    space: &str,
    request: &str,
    kind: &str,
) -> Result<Option<Receipt>> {
    let row = sqlx::query("SELECT * FROM answers WHERE space=? AND request=? AND kind=?")
        .bind(space)
        .bind(request)
        .bind(kind)
        .fetch_optional(tx)
        .await?;
    row.as_ref().map(Receipt::from).transpose()
}

impl Receipt {
    pub(crate) fn from(row: &SqliteRow) -> Result<Self> {
        Ok(Self {
            decision: row.try_get::<&str, _>("kind")? == "decision",
            version: row.try_get("version")?,
            wording: row.try_get("wording")?,
            publication: row.try_get("publication")?,
            response: row.try_get("response")?,
            label: row.try_get("label")?,
            note: row.try_get("note")?,
            basis: row.try_get("basis")?,
            by: row.try_get("by")?,
            at: row.try_get("at")?,
        })
    }
}

/// Everything the worker wrote, to recognize a repeat.
fn content(asking: &Asking) -> String {
    let w = &asking.wording;
    json(&(
        (asking.kind.name(), asking.blocking),
        (&asking.requested_scope, &asking.section),
        (&w.goal, &w.situation, &w.ask, &w.safe_default),
        (&w.recommendation, &w.can_continue, &w.attempts, &w.options),
    ))
}

pub(crate) async fn word(
    tx: &mut SqliteConnection,
    space: &str,
    request: &str,
    (number, version): (i64, i64),
    by_lead: bool,
    wording: &Wording,
) -> Result<()> {
    sqlx::query(
        "INSERT INTO wordings(space,request,number,version,by_lead,goal,situation,ask,safe_default,
        recommendation,can_continue,attempts) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
    )
    .bind(space)
    .bind(request)
    .bind(number)
    .bind(version)
    .bind(by_lead)
    .bind(&wording.goal)
    .bind(&wording.situation)
    .bind(&wording.ask)
    .bind(&wording.safe_default)
    .bind(&wording.recommendation)
    .bind(&wording.can_continue)
    .bind(json(&wording.attempts))
    .execute(&mut *tx)
    .await?;
    for (position, (label, consequence)) in (1..).zip(&wording.options) {
        let id = new_id(tx, "o").await?;
        sqlx::query(
            "INSERT INTO responses(space,id,request,wording,position,label,consequence)
            VALUES (?,?,?,?,?,?,?)",
        )
        .bind(space)
        .bind(id)
        .bind(request)
        .bind(number)
        .bind(position)
        .bind(label)
        .bind(consequence)
        .execute(&mut *tx)
        .await?;
    }
    Ok(())
}

pub(crate) async fn wording(
    tx: &mut SqliteConnection,
    space: &str,
    request: &str,
    number: i64,
) -> Result<Wording> {
    let row = sqlx::query("SELECT * FROM wordings WHERE space=? AND request=? AND number=?")
        .bind(space)
        .bind(request)
        .bind(number)
        .fetch_one(&mut *tx)
        .await?;
    let options = sqlx::query_as(
        "SELECT label,consequence FROM responses WHERE space=? AND request=? AND wording=?
        ORDER BY position",
    )
    .bind(space)
    .bind(request)
    .bind(number)
    .fetch_all(tx)
    .await?;
    Wording::from(&row, options)
}

impl Wording {
    pub(crate) fn from(row: &SqliteRow, options: Vec<(String, String)>) -> Result<Self> {
        Ok(Self {
            goal: row.try_get("goal")?,
            situation: row.try_get("situation")?,
            ask: row.try_get("ask")?,
            safe_default: row.try_get("safe_default")?,
            recommendation: row.try_get("recommendation")?,
            can_continue: row.try_get("can_continue")?,
            attempts: from_json(row.try_get("attempts")?)?,
            options,
        })
    }
}
