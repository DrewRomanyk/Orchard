//! What the owner and an agent write to each other: a project's Lead, or the agent of a thread. It
//! belongs to the project or to the thread, so it outlives every run.

use orchard_core::{
    Disposition, RunFor, Trigger,
    handoff::Blocked,
    lead::{LastRun, may_start_for_owner},
};
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use sqlx::{Result, SqliteConnection};

use crate::{
    Store,
    commands::{Refusal, Tap, Tapped, Touches},
    drafts::{self, DraftForLead, WithDraft},
    initiatives::{self, Aim, takes_no_more},
    interrupts::{Interrupting, give},
    lead_marks::{self, Mark},
    leads::{Lead, allow_time, end_overdue, may_act},
    own_words::Fate,
    pauses::{For, is_same},
    plugins::Named,
    projects::dispatch,
    threads::{ReadAt, hand_over, read_for_lead},
    values::{PhaseFacts, json, one_line},
    workers::{Asks, Handed, LOOKED, Order, Worker, with_pause},
};

/// How often one run may write to the owner.
const MOST: i64 = 10;

/// How many messages without an answer a Lead gets at once. Each has a limited length, so this
/// limits the whole.
const AT_ONCE: i64 = 20;

/// What the owner writes to a Lead.
#[derive(Clone, Copy, Debug)]
pub struct Word<'a> {
    pub says: &'a str,
    /// They hand over this thread with it. The words are the wish, and the thread is only to read.
    pub thread: Option<UpTo<'a>>,
    /// What they had before them, as the page showed it above their words.
    pub about: Option<&'a MessageAbout>,
    /// They want it in this initiative of the project.
    pub initiative: Option<&'a str>,
    /// Or in one that is made together with the message. Then `initiative` is empty.
    pub aim: Option<Aim<'a>>,
    /// They give the Lead this draft of a connected tool, by its number. It is only to read, and it
    /// waits for the owner no more.
    pub draft: Option<i64>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AboutKind {
    Task,
    Question,
    Result,
    Artifact,
}

/// What a message to a Lead is about.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct MessageAbout {
    pub kind: AboutKind,
    pub task: String,
    /// The question, the result or the artifact. `None` for the task itself.
    pub thing: Option<String>,
    /// The words that the owner saw, and the only ones that the Lead gets about it.
    pub says: String,
}

impl<'a> From<&'a str> for Word<'a> {
    fn from(says: &'a str) -> Self {
        Self {
            says,
            thread: None,
            about: None,
            initiative: None,
            aim: None,
            draft: None,
        }
    }
}

/// A thread up to one of its messages.
#[derive(Clone, Copy, Debug)]
pub struct UpTo<'a> {
    pub thread: &'a str,
    pub newest: i64,
}

/// The thread that came with a message to a Lead.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct WithThread {
    pub thread: String,
    /// The first line of its first message.
    pub begins: String,
    /// The owner handed it over up to this message.
    pub newest: i64,
}

/// The initiative in which the owner wants what they ask of a Lead.
#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
pub struct WishedIn {
    pub initiative: String,
    pub name: String,
}

/// What the owner saw of the Lead and of the conversation when they wrote.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct TalkShown {
    /// Its newest run's, or 0.
    pub generation: i64,
    /// That run was going on. The message then waits for it, and nothing starts.
    pub working: bool,
    /// The last message on screen, or 0. "Yes, do that" is about that one.
    pub newest: i64,
    /// The last line across a Lead's conversation below that message, or 0. It says what the Lead
    /// still gets. See [`Mark`].
    pub mark: i64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TalkState {
    /// For the Lead's next look, or for its next run.
    Waits,
    /// The run that goes on has read it.
    WithLead,
    Answered,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TalkView {
    pub receipt: Option<String>,
    pub seq: i64,
    /// The owner's name, or the account that the Lead ran on.
    pub by: String,
    pub says: String,
    pub at: String,
    /// `None` for what a Lead wrote.
    pub state: Option<TalkState>,
    /// What the agent who wrote this in a thread had of its folder.
    pub read: Option<ReadAt>,
    /// What the owner handed to the Lead with this.
    pub thread: Option<WithThread>,
    /// What became of the owner's words. `None` for what a Lead wrote.
    pub fate: Option<Fate>,
    pub about: Option<MessageAbout>,
    /// The lines that stand below this message, oldest first.
    pub marks: Vec<Mark>,
    pub initiative: Option<WishedIn>,
    pub draft: Option<WithDraft>,
    /// `None` for the owner's words, and in a thread.
    pub ran: Option<Ran>,
}

/// What a run of a Lead was asked for, and what its tool named.
#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
pub struct Ran {
    #[serde(flatten)]
    pub asks: Asks,
    /// In the order in which they were named.
    pub models: Vec<Named>,
}

/// What came of a Lead's message to the owner.
#[derive(Debug, PartialEq, Eq)]
pub enum Said {
    /// Its number.
    Kept(i64),
    /// The number names no message of the owner that this run got and that waits, or that it
    /// answered before.
    NotAsked,
    TooMany,
    Fenced,
}

/// Whose talk it is. Each kind has a table of its own, because a Lead's messages need a project. The
/// other columns are the same. What a table and its columns are called never comes from outside.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Talk {
    Lead,
    Thread,
}

impl Talk {
    /// The one that a run writes in.
    async fn of(tx: &mut SqliteConnection, worker: &Worker) -> Result<Self> {
        let facts = PhaseFacts::read(tx, &worker.space, &worker.phase).await?;
        Ok(match facts.map(|facts| facts.is_for) {
            Some(RunFor::Thread) => Self::Thread,
            // A task's worker finds nothing there.
            _ => Self::Lead,
        })
    }

    async fn reply(
        self,
        tx: &mut SqliteConnection,
        worker: &Worker,
        call: &str,
    ) -> Result<Option<i64>> {
        let table = self.table();
        sqlx::query_scalar(&format!(
            "SELECT seq FROM {table} WHERE space=? AND phase=? AND generation=? AND call=?",
        ))
        .bind(&worker.space)
        .bind(&worker.phase)
        .bind(worker.generation)
        .bind(call)
        .fetch_optional(tx)
        .await
    }

    pub(crate) fn table(self) -> &'static str {
        match self {
            Self::Lead => "lead_messages",
            Self::Thread => "thread_messages",
        }
    }

    /// Its messages in the order that they came, as `m`.
    pub(crate) fn lines(self) -> String {
        let table = self.table();
        let more = match self {
            Self::Lead => {
                " LEFT JOIN thread_handovers x ON x.message=m.seq
                LEFT JOIN threads t ON t.space=x.space AND t.phase=x.phase
                LEFT JOIN wished_in g ON g.message=m.seq
                LEFT JOIN initiatives i ON i.space=g.space AND i.id=g.initiative
                LEFT JOIN given_drafts z ON z.message=m.seq
                LEFT JOIN drafts d ON d.number=z.draft
                LEFT JOIN readers r ON r.space=d.space AND r.id=d.reader"
            }
            Self::Thread => {
                " LEFT JOIN thread_reads f ON f.space=m.space AND f.phase=m.phase
                    AND f.generation=m.generation AND m.speaker='agent'"
            }
        };
        let what = match self {
            Self::Lead => {
                "NULL, NULL, t.id, x.newest, (SELECT b.says FROM thread_messages b
                    WHERE b.space=x.space AND b.phase=x.phase ORDER BY b.seq LIMIT 1),
                (SELECT json_object('kind', o.kind, 'task', o.task, 'thing', o.thing,
                    'says', o.says) FROM lead_abouts o WHERE o.message=m.seq),
                (SELECT json_group_array(json_object('number', k.number, 'at', k.at,
                    'what', k.what, 'was', json(k.was), 'now', json(k.now), 'ended', k.ended)
                    ORDER BY k.number) FROM lead_marks k WHERE k.after=m.seq),
                json_object(
                    'initiative', json(iif(i.id IS NULL, NULL,
                        json_object('initiative', i.id, 'name', i.name))),
                    'draft', json(iif(d.number IS NULL, NULL,
                        json_object('number', d.number, 'title', d.title, 'tool', r.name))),
                    'ran', json(iif(m.speaker='owner', NULL, (SELECT json_object(
                        'model', u.asked_model, 'effort', u.asked_effort, 'models', json((
                            SELECT json_group_array(json_object('model', n.model,
                                'answered', json(iif(n.answered=1,'true','false'))))
                            FROM (SELECT * FROM run_models o WHERE o.space=u.space
                                AND o.phase=u.phase AND o.generation=u.generation
                                ORDER BY o.rowid) n)))
                        FROM runs u WHERE u.space=m.space AND u.phase=m.phase
                            AND u.generation=m.generation))))"
            }
            Self::Thread => "f.branch, f.version, NULL, NULL, NULL, NULL, NULL, NULL",
        };
        let first = match self {
            Self::Lead => "",
            // A Lead can have it that got the thread with a message.
            Self::Thread => {
                "WHEN m.given IS NOT NULL THEN 'stays' WHEN m.seq=(SELECT min(b.seq) FROM thread_messages b
                    WHERE b.space=m.space AND b.phase=m.phase) THEN 'begins'"
            }
        };
        format!(
            "SELECT m.seq, m.written_by, iif(m.answer IS m.seq,'',m.says), m.at, CASE
                WHEN m.speaker<>'owner' THEN NULL
                WHEN m.answer IS NOT NULL THEN 'answered'
                WHEN w.state='active' THEN 'with_lead'
                ELSE 'waits' END, {what}, CASE
                WHEN m.speaker<>'owner' THEN NULL
                WHEN m.answer=m.seq THEN 'taken_back'
                WHEN m.answer IS NOT NULL THEN 'read'
                WHEN w.state='active' THEN 'got'
                WHEN w.stopped=0 THEN 'may_work'
                WHEN m.generation IS NOT NULL THEN 'unsure'
                {first} ELSE 'waits' END, m.given, m.receipt
            FROM {table} m LEFT JOIN workers w ON w.space=m.space AND w.phase=m.phase
                AND w.generation=m.generation{more}"
        )
    }

    /// Which of them belong to a project or a thread, by its ID.
    pub(crate) fn whose(self) -> &'static str {
        match self {
            Self::Lead => "m.project=?2",
            Self::Thread => "m.phase=(SELECT t.phase FROM threads t WHERE t.space=?1 AND t.id=?2)",
        }
    }
}

/// What only a message to or from a Lead has. In one column, because a row can have only 16.
#[derive(Default, Deserialize)]
struct More {
    initiative: Option<WishedIn>,
    draft: Option<WithDraft>,
    ran: Option<Ran>,
}

pub(crate) type Row = (
    i64,
    String,
    String,
    String,
    Option<String>,
    Option<String>,
    Option<String>,
    Option<String>,
    Option<i64>,
    Option<String>,
    Option<String>,
    Option<String>,
    Option<String>,
    Option<String>,
    Option<String>,
    Option<String>,
);

pub(crate) fn view(row: Row) -> TalkView {
    let (
        seq,
        by,
        says,
        at,
        state,
        branch,
        commit,
        thread,
        newest,
        begins,
        about,
        marks,
        more,
        fate,
        given,
        receipt,
    ) = row;
    let more: More = more.map_or_else(More::default, |more| read(&more));
    TalkView {
        receipt,
        seq,
        by,
        says,
        at,
        state: state.map(|state| match &*state {
            "answered" => TalkState::Answered,
            "with_lead" => TalkState::WithLead,
            _ => TalkState::Waits,
        }),
        read: branch
            .zip(commit)
            .map(|(branch, commit)| ReadAt { branch, commit }),
        thread: (thread.zip(newest).zip(begins)).map(|((thread, newest), begins)| WithThread {
            thread,
            begins: one_line(&begins).into(),
            newest,
        }),
        fate: fate.map(|fate| Fate::named(&fate, given)),
        about: about.map(|about| read(&about)),
        marks: marks.map_or_else(Vec::new, |marks| read(&marks)),
        initiative: more.initiative,
        draft: more.draft,
        ran: more.ran,
    }
}

/// What this file itself wrote as JSON.
fn read<T: DeserializeOwned>(written: &str) -> T {
    serde_json::from_str(written).expect("the database made it of its own columns")
}

/// What a Lead reads of the conversation, oldest first.
#[derive(Debug, PartialEq, Eq)]
pub struct TalkForLead {
    pub lines: Vec<TalkView>,
    /// How many it does not get. They are older than the last `limit`, but one that waits can stand
    /// before them.
    pub left_out: i64,
    /// How many newer ones of the owner wait until it answered these.
    pub more: i64,
    /// The threads that came with these messages. Those of messages that wait are first.
    pub threads: Vec<ThreadForLead>,
    /// The drafts that came with them, in the same order.
    pub drafts: Vec<DraftForLead>,
}

/// A thread as a Lead reads it.
#[derive(Debug, PartialEq, Eq)]
pub struct ThreadForLead {
    pub thread: String,
    /// Oldest first, up to the message that the owner handed over. Empty if there was no room.
    pub lines: Vec<TalkView>,
    /// How many older ones it does not get.
    pub left_out: i64,
}

impl Store {
    /// The owner writes to the project's Lead, and starts it with the same tap if it is not at
    /// work. `None` means that it is: the message waits until it looks again, which it has to do
    /// before it can finish.
    ///
    /// The right to start belongs to this tap and is used up with it. A message that is left over
    /// starts nothing. It needs another tap, which may come without `says`.
    pub async fn write_to_lead(
        &self,
        tap: Tap<'_>,
        project: &str,
        word: Option<Word<'_>>,
        shown: TalkShown,
        base: &str,
        order: Order<'_>,
    ) -> Result<Tapped<Option<Handed>>> {
        let told = self.tell_lead(tap, project, word, shown, (base, order), None);
        Ok(told.await?.map(|(handed, _)| handed))
    }

    /// The same for a Lead at work, which ends here and goes on once with these words, see
    /// [`Store::start_interrupted`]. The Host still has to end its process, as with [`Store::stop`].
    pub async fn interrupt_lead(
        &self,
        tap: Tap<'_>,
        project: &str,
        word: Word<'_>,
        shown: TalkShown,
        order: Order<'_>,
        interrupts: Interrupting<'_>,
    ) -> Result<Tapped<Worker>> {
        let starts = ("", order);
        let told = self.tell_lead(tap, project, Some(word), shown, starts, Some(interrupts));
        Ok(told
            .await?
            .map(|(_, stopped)| stopped.expect("it was at work")))
    }

    async fn tell_lead(
        &self,
        tap: Tap<'_>,
        project: &str,
        word: Option<Word<'_>>,
        shown: TalkShown,
        (base, order): (&str, Order<'_>),
        interrupts: Option<Interrupting<'_>>,
    ) -> Result<Tapped<(Option<Handed>, Option<Worker>)>> {
        let says = word
            .map(|word| word.says.trim())
            .filter(|says| !says.is_empty());
        let thread = word.and_then(|word| word.thread);
        let about = word.and_then(|word| word.about);
        let initiative = word.and_then(|word| word.initiative);
        let aim = word.and_then(|word| word.aim);
        let draft = word.and_then(|word| word.draft);
        let what = json(&(
            ("write-to-lead", project, says, order.account),
            (shown.generation, shown.working, LOOKED, shown.newest),
        ));
        let what = match thread {
            None => what,
            Some(UpTo { thread, newest }) => json(&(what, thread, newest)),
        };
        let what = match (shown.mark, about) {
            (0, None) => what,
            (mark, about) => json(&(what, "below", mark, about)),
        };
        let what = match initiative {
            None => what,
            Some(initiative) => json(&(what, "in", initiative)),
        };
        let what = match aim {
            None => what,
            Some(aim) => json(&(what, "for", aim.fields())),
        };
        let what = match draft {
            None => what,
            Some(draft) => json(&(what, "draft", draft)),
        };
        let what = with_pause(what, order.pause);
        let what = match interrupts {
            None => what,
            Some(_) => json(&(what, "interrupt")),
        };
        let space = tap.space;
        let mut tx = self.write().await?;
        if let Some(earlier) = tap
            .earlier(&mut tx, &what, Touches::Project(project))
            .await?
        {
            return Ok(earlier.into());
        }
        let known: bool =
            sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM projects WHERE space=? AND id=?)")
                .bind(space)
                .bind(project)
                .fetch_one(&mut *tx)
                .await?;
        if !known {
            return Ok(Refusal::Missing.into());
        }
        let Some(lead) = Lead::read(&mut tx, space, project).await? else {
            return Ok(Refusal::NoLead.into());
        };
        if end_overdue(&mut tx, space, Some(&lead.phase)).await?.fenced {
            tx.commit().await?;
            return Ok(Refusal::Outdated.into());
        }
        let (newest, unanswered): (i64, bool) = sqlx::query_as(
            "SELECT coalesce(max(seq),0), coalesce(max(speaker='owner' AND answer IS NULL),0)
            FROM lead_messages WHERE space=? AND project=?",
        )
        .bind(space)
        .bind(project)
        .fetch_one(&mut *tx)
        .await?;
        let generation = lead.worker.as_ref().map_or(0, |last| last.generation);
        let working = lead.last == LastRun::Working;
        let mark = lead_marks::below(&mut tx, newest).await?;
        let now = (generation, working, newest, mark);
        let seen = (shown.generation, shown.working, shown.newest, shown.mark);
        if now != seen || lead.account != order.account {
            return Ok(Refusal::Outdated.into());
        }
        if !working
            && (interrupts.is_some()
                || !is_same(&mut tx, space, project, order.pause.number).await?)
        {
            return Ok(Refusal::Outdated.into());
        }
        if says.is_none()
            && (working
                || !unanswered
                || thread.is_some()
                || about.is_some()
                || initiative.is_some()
                || aim.is_some()
                || draft.is_some())
        {
            return Ok(Refusal::NoteNeeded.into());
        }
        let owner = Trigger::OwnerRequest;
        let answer = dispatch(
            &mut tx,
            space,
            &lead.account,
            order.policy,
            owner,
            For::Lead(project),
        )
        .await?;
        let answer = answer.unwrap_or(Disposition::Block);
        if working && answer != Disposition::EligibleForDispatch {
            return Ok(Refusal::Handoff(Blocked::Denied).into());
        }
        let mut kept = None;
        if let Some(word) = word
            && says.is_some()
        {
            match say(&mut tx, tap, project, &lead.phase, word).await? {
                Ok((message, _)) => kept = Some(message),
                Err(not) => return Ok(not.into()),
            }
        }
        let stopped = lead.worker.clone().filter(|_| interrupts.is_some());
        if let (Some(worker), Some(message), Some(now)) = (&stopped, kept, interrupts) {
            let start = For::Lead(project);
            if let Err(why) = give(&mut tx, tap, worker, message, start, now).await? {
                return Ok(why.into());
            }
        }
        let mut handed = None;
        if working {
            lead.is_wanted(&mut tx).await?;
        } else {
            if let Err(why) = may_start_for_owner(answer, lead.last, lead.settled) {
                return Ok(Refusal::Handoff(why).into());
            }
            let start = lead.start(&mut tx, base, order.policy, order.reach, false);
            handed = Some(start.await?);
        }
        tap.record(&mut tx, &what, project, Some(project)).await?;
        tx.commit().await?;
        Ok(Tapped::Done((handed, stopped)))
    }

    /// A reply already committed by this run, even when it cannot write a new one yet.
    pub async fn prior_reply(&self, worker: &Worker, call: &str) -> Result<Option<i64>> {
        let mut tx = self.write().await?;
        if !may_act(&mut tx, worker).await? {
            tx.commit().await?;
            return Ok(None);
        }
        Talk::of(&mut tx, worker)
            .await?
            .reply(&mut tx, worker, call)
            .await
    }

    /// The Lead answers the owner. That settles the message with the number `answers` and those
    /// before it, as far as this run got them from [`Store::talk_for_lead`]. A later one may never
    /// have reached the Lead, even if Orchard sent it. It is a word and nothing more: it approves,
    /// answers and starts nothing. The same call again writes nothing new.
    pub async fn reply_to_owner(
        &self,
        lead: &Worker,
        call: &str,
        answers: i64,
        says: &str,
    ) -> Result<Said> {
        let Worker {
            space,
            phase,
            generation,
        } = lead;
        let mut tx = self.write().await?;
        if !may_act(&mut tx, lead).await? {
            tx.commit().await?;
            return Ok(Said::Fenced);
        }
        let talk = Talk::of(&mut tx, lead).await?;
        let table = talk.table();
        if let Some(before) = talk.reply(&mut tx, lead, call).await? {
            return Ok(Said::Kept(before));
        }
        let (asked, wrote): (bool, i64) = sqlx::query_as(&format!(
            "SELECT EXISTS (SELECT 1 FROM {table} m
                LEFT JOIN {table} a ON a.seq=m.answer
                WHERE m.space=?1 AND m.phase=?2 AND m.seq=?4 AND m.speaker='owner'
                AND (m.answer IS NULL AND m.generation=?3 OR a.generation=?3)),
            (SELECT count(*) FROM {table} WHERE space=?1 AND phase=?2 AND generation=?3
                AND speaker<>'owner')",
        ))
        .bind(space)
        .bind(phase)
        .bind(generation)
        .bind(answers)
        .fetch_one(&mut *tx)
        .await?;
        if !asked {
            return Ok(Said::NotAsked);
        }
        if wrote >= MOST {
            return Ok(Said::TooMany);
        }
        let seq: i64 = sqlx::query_scalar(match talk {
            Talk::Lead => {
                "INSERT INTO lead_messages
                    (space,project,speaker,written_by,says,phase,generation,call)
                SELECT r.space, p.project, 'lead', r.account, ?, r.phase, r.generation, ?
                FROM runs r JOIN phases p ON p.space=r.space AND p.id=r.phase
                WHERE r.space=? AND r.phase=? AND r.generation=? RETURNING seq"
            }
            Talk::Thread => {
                "INSERT INTO thread_messages
                    (space,speaker,written_by,says,phase,generation,call)
                SELECT space, 'agent', account, ?, phase, generation, ?
                FROM runs WHERE space=? AND phase=? AND generation=? RETURNING seq"
            }
        })
        .bind(says.trim())
        .bind(call)
        .bind(space)
        .bind(phase)
        .bind(generation)
        .fetch_one(&mut *tx)
        .await?;
        sqlx::query(&format!(
            "UPDATE {table} SET answer=? WHERE space=? AND phase=? AND generation=? AND seq<=?
            AND speaker='owner' AND answer IS NULL",
        ))
        .bind(seq)
        .bind(space)
        .bind(phase)
        .bind(generation)
        .bind(answers)
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(Said::Kept(seq))
    }

    /// What a Lead or the agent of a thread reads: the last `limit` messages and every one without an
    /// answer. If too many wait, it gets the oldest first and nothing after them but the words that the owner
    /// interrupted its last run with. Of what stands above
    /// the line where the owner let a Lead begin anew, it gets only what has no answer. The page shows
    /// from now on that this run read them. `None` means it was fenced.
    pub async fn talk_for_lead(&self, lead: &Worker, limit: i64) -> Result<Option<TalkForLead>> {
        let mut tx = self.write().await?;
        if !may_act(&mut tx, lead).await? {
            tx.commit().await?;
            return Ok(None);
        }
        let talk = Talk::of(&mut tx, lead).await?;
        let (table, lines) = (talk.table(), talk.lines());
        // In place of the last of the oldest ones, because no more than that surely fit into one answer.
        let first: Option<i64> = sqlx::query_scalar(&format!(
            "SELECT m.seq FROM interrupts i JOIN {table} m ON m.space=i.space AND m.seq=i.message
            WHERE i.space=?1 AND i.phase=?2 AND i.started=?3 AND m.answer IS NULL
            AND (SELECT count(*) FROM {table} b WHERE b.space=?1 AND b.phase=?2 AND b.speaker='owner'
                AND b.answer IS NULL AND b.seq<m.seq)>=?4",
        ))
        .bind(&lead.space)
        .bind(&lead.phase)
        .bind(lead.generation)
        .bind(AT_ONCE)
        .fetch_optional(&mut *tx)
        .await?;
        let besides = i64::from(first.is_some());
        let (last, waits): (i64, i64) = sqlx::query_as(&format!(
            "SELECT coalesce((SELECT seq-1 FROM {table}
                    WHERE space=?1 AND phase=?2 AND speaker='owner' AND answer IS NULL
                    ORDER BY seq LIMIT 1 OFFSET ?3),
                (SELECT max(seq) FROM {table} WHERE space=?1 AND phase=?2), 0),
            (SELECT count(*) FROM {table} WHERE space=?1 AND phase=?2 AND speaker='owner'
                AND answer IS NULL)",
        ))
        .bind(&lead.space)
        .bind(&lead.phase)
        .bind(AT_ONCE - besides)
        .fetch_one(&mut *tx)
        .await?;
        sqlx::query(&format!(
            "UPDATE {table} SET generation=?1, given=strftime('%Y-%m-%dT%H:%M:%fZ','now')
            WHERE space=?2 AND phase=?3
            AND speaker='owner' AND answer IS NULL AND (seq<=?4 OR seq=?5) AND generation IS NOT ?1",
        ))
        .bind(lead.generation)
        .bind(&lead.space)
        .bind(&lead.phase)
        .bind(last)
        .bind(first)
        .execute(&mut *tx)
        .await?;
        allow_time(&mut tx, lead).await?;
        let began = match talk {
            Talk::Lead => lead_marks::began_after(&mut tx, &lead.space, &lead.phase).await?,
            Talk::Thread => 0,
        };
        let all: i64 = sqlx::query_scalar(&format!(
            "SELECT count(*) FROM {table} WHERE space=? AND phase=? AND seq<=?
            AND answer IS NOT seq",
        ))
        .bind(&lead.space)
        .bind(&lead.phase)
        .bind(last)
        .fetch_one(&mut *tx)
        .await?;
        let rows: Vec<Row> = sqlx::query_as(&format!(
            "{lines} WHERE m.space=?1 AND m.phase=?2 AND (m.seq=?6 OR m.seq<=?4
            AND ((m.speaker='owner' AND m.answer IS NULL)
                OR m.seq IN (SELECT seq FROM {table} WHERE space=?1 AND phase=?2
                    AND seq<=?4 AND seq>?5 AND answer IS NOT seq ORDER BY seq DESC LIMIT ?3)))
            ORDER BY m.seq"
        ))
        .bind(&lead.space)
        .bind(&lead.phase)
        .bind((limit - besides).max(0))
        .bind(last)
        .bind(began)
        .bind(first)
        .fetch_all(&mut *tx)
        .await?;
        let left_out = all + besides - rows.len() as i64;
        let lines: Vec<_> = rows.into_iter().map(view).collect();
        let threads = read_for_lead(&mut tx, lead, &lines).await?;
        let drafts = drafts::read_for_lead(&mut tx, &lines).await?;
        tx.commit().await?;
        Ok(Some(TalkForLead {
            threads,
            drafts,
            left_out,
            lines,
            more: (waits - AT_ONCE).max(0),
        }))
    }

    /// The projects in which a message of the owner has no answer, and only their tap starts the
    /// Lead. It leaves out one whose Lead is at work, still stops, goes on, or has questions that wait:
    /// those start it soon or go to the owner. See [`Store::start_lead`].
    pub async fn leads_to_start(&self, space: &str) -> Result<Vec<(String, String)>> {
        let mut tx = self.0.begin().await?;
        let projects: Vec<(String, String)> = sqlx::query_as(
            "SELECT project, min(at) FROM lead_messages m
            WHERE space=? AND speaker='owner' AND answer IS NULL
            AND NOT EXISTS (SELECT 1 FROM archived_projects j
                WHERE j.space=m.space AND j.project=m.project) AND NOT EXISTS
                (SELECT 1 FROM lead_queue q WHERE q.space=m.space AND q.project=m.project
                AND q.taken=0)
            GROUP BY project ORDER BY project",
        )
        .bind(space)
        .fetch_all(&mut *tx)
        .await?;
        let mut idle = vec![];
        for (project, since) in projects {
            let lead = Lead::read(&mut tx, space, &project).await?;
            let is_idle =
                |lead: Lead| lead.settled && !lead.goes_on && lead.last != LastRun::Working;
            if lead.is_some_and(is_idle) {
                idle.push((project, since));
            }
        }
        Ok(idle)
    }

    /// The last `limit` messages of a project before one of them, or of all, oldest first. Of all it is
    /// more if an older one waits.
    pub async fn talk_before(
        &self,
        space: &str,
        project: &str,
        before: Option<i64>,
        limit: i64,
    ) -> Result<Vec<TalkView>> {
        (self.lines_before(Talk::Lead, space, project, before, limit)).await
    }

    /// The first `limit` messages of a project after one of them, oldest first.
    pub async fn talk_after(
        &self,
        space: &str,
        project: &str,
        after: i64,
        limit: i64,
    ) -> Result<Vec<TalkView>> {
        (self.lines_after(Talk::Lead, space, project, after, limit)).await
    }

    pub(crate) async fn lines_before(
        &self,
        talk: Talk,
        space: &str,
        of: &str,
        before: Option<i64>,
        limit: i64,
    ) -> Result<Vec<TalkView>> {
        let (lines, whose) = (talk.lines(), talk.whose());
        let table = talk.table();
        // The newest ones reach back to the first that waits, because only they say how things stand.
        let mut rows: Vec<Row> = sqlx::query_as(&format!(
            "{lines} WHERE m.space=?1 AND {whose} AND m.seq<?3 ORDER BY m.seq DESC
            LIMIT max(?4, CASE WHEN ?5 THEN (SELECT count(*) FROM {table} m WHERE m.space=?1 AND {whose}
                AND m.seq>=(SELECT min(m.seq) FROM {table} m WHERE m.space=?1 AND {whose}
                    AND m.speaker='owner' AND m.answer IS NULL)) ELSE 0 END)"
        ))
        .bind(space)
        .bind(of)
        .bind(before.unwrap_or(i64::MAX))
        .bind(limit.max(0))
        .bind(before.is_none())
        .fetch_all(&self.0)
        .await?;
        rows.reverse();
        Ok(rows.into_iter().map(view).collect())
    }

    pub(crate) async fn lines_after(
        &self,
        talk: Talk,
        space: &str,
        of: &str,
        after: i64,
        limit: i64,
    ) -> Result<Vec<TalkView>> {
        let (lines, whose) = (talk.lines(), talk.whose());
        let rows: Vec<Row> = sqlx::query_as(&format!(
            "{lines} WHERE m.space=?1 AND {whose} AND m.seq>?3 ORDER BY m.seq LIMIT ?4"
        ))
        .bind(space)
        .bind(of)
        .bind(after)
        .bind(limit.max(0))
        .fetch_all(&self.0)
        .await?;
        Ok(rows.into_iter().map(view).collect())
    }
}

/// Keep what the owner writes to the Lead of this project, with all that comes with it. The words are
/// not empty. Gives their number, and the initiative that it made for them.
pub(crate) async fn say(
    tx: &mut SqliteConnection,
    tap: Tap<'_>,
    project: &str,
    phase: &str,
    word: Word<'_>,
) -> Result<std::result::Result<(i64, Option<String>), Refusal>> {
    let space = tap.space;
    let message: i64 = sqlx::query_scalar(
        "INSERT INTO lead_messages(space,project,speaker,written_by,says,phase,receipt)
        VALUES (?,?,'owner',?,?,?,?) RETURNING seq",
    )
    .bind(space)
    .bind(project)
    .bind(tap.owner)
    .bind(word.says.trim())
    .bind(phase)
    .bind(tap.request)
    .fetch_one(&mut *tx)
    .await?;
    if let Some(up_to) = word.thread
        && !hand_over(tx, space, message, up_to).await?
    {
        return Ok(Err(Refusal::Missing));
    }
    if let Some(about) = word.about
        && !keep_about(tx, space, project, message, about).await?
    {
        return Ok(Err(Refusal::Missing));
    }
    let made = match word.aim {
        Some(aim) => Some(initiatives::create(tx, space, project, aim).await?),
        None => None,
    };
    if let Some(initiative) = made.as_deref().or(word.initiative) {
        if let Some(not) = takes_no_more(tx, space, project, initiative).await? {
            return Ok(Err(not));
        }
        sqlx::query("INSERT INTO wished_in(message,space,initiative) VALUES (?,?,?)")
            .bind(message)
            .bind(space)
            .bind(initiative)
            .execute(&mut *tx)
            .await?;
    }
    // One that another window gave or threw away waits no more.
    if let Some(draft) = word.draft
        && !drafts::give(tx, space, project, message, draft).await?
    {
        return Ok(Err(Refusal::Outdated));
    }
    Ok(Ok((message, made)))
}

/// Keep what the owner had before them with this message. `false` if the project has no such task.
async fn keep_about(
    tx: &mut SqliteConnection,
    space: &str,
    project: &str,
    message: i64,
    about: &MessageAbout,
) -> Result<bool> {
    let kept = sqlx::query(
        "INSERT INTO lead_abouts(message,space,kind,task,thing,says)
        SELECT ?1, space, ?2, id, ?3, ?4 FROM tasks
        WHERE space=?5 AND project=?6 AND id=?7",
    )
    .bind(message)
    .bind(match about.kind {
        AboutKind::Task => "task",
        AboutKind::Question => "question",
        AboutKind::Result => "result",
        AboutKind::Artifact => "artifact",
    })
    .bind(&about.thing)
    .bind(&about.says)
    .bind(space)
    .bind(project)
    .bind(&about.task)
    .execute(tx)
    .await?;
    Ok(kept.rows_affected() > 0)
}

/// A message of the owner has no answer, whether this run read it or not, and it may still write.
pub(crate) async fn owes_answer(tx: &mut SqliteConnection, lead: &Worker) -> Result<bool> {
    let table = Talk::of(tx, lead).await?.table();
    sqlx::query_scalar(&format!(
        "SELECT coalesce(max(speaker='owner' AND answer IS NULL),0)
            AND coalesce(sum(speaker<>'owner' AND generation=?),0) < ?
        FROM {table} WHERE space=? AND phase=?",
    ))
    .bind(lead.generation)
    .bind(MOST)
    .bind(&lead.space)
    .bind(&lead.phase)
    .fetch_one(tx)
    .await
}
