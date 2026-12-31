//! What is known about every task of a space, and what a change of one means for the others.
//! The rules are in [`orchard_core::point`] and [`orchard_core::wait`]. See decision 009.

use std::collections::{BTreeMap, BTreeSet};

use orchard_core::{
    beforehand::{Ended, runs_as},
    point::{self, News, Point, Reading, Source, Stage, Word},
    wait::{
        self, About, Affected, Flag, Listed, Sent, Step, Wait, holding, in_vain, sentence, turned,
    },
};
use sqlx::{Error, Result, Row, SqliteConnection};

use crate::{
    Store,
    beforehand::{self, Beforehand, GoesOnView, StartsShown, StartsView, note_rests},
    leads::may_act,
    values::{json, point_name, point_named, step_name, step_named},
    workers::Worker,
};

/// What a task waits for and what is known about its own points.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PlanView {
    /// Goes up with every new flag or list of waits. 0 before the first one.
    pub version: i64,
    pub flag: Option<String>,
    pub flag_by_owner: bool,
    pub waits: Vec<WaitView>,
    /// What the step that the task is at waits for, in a sentence.
    pub says: Option<String>,
    /// Oldest first, also those about an earlier result or flag, which count for nothing.
    pub words: Vec<WordView>,
    /// The results that stand as merged, also an earlier one, see [`point::Task::is_merged`].
    pub merged: Vec<String>,
    pub stage: Stage,
    /// Since when it is done, in Unix milliseconds.
    pub done: Option<i64>,
    pub dropped: Option<Dropped>,
    /// The tasks that wait for it and are not finished.
    pub waited_for_by: Vec<String>,
    /// It reviews a commit of somebody else.
    pub only_reads: bool,
    /// What the owner approved to start by itself, as long as something of it did not start.
    pub starts: Option<StartsView>,
    /// By phase, what goes on because the owner answered. Not what went on since.
    pub goes_on: Vec<(String, GoesOnView)>,
    /// The newest such approval, also if all of it has started.
    pub starts_shown: StartsShown,
    /// Its project is paused, and the owner did not choose this task to go on.
    pub held: bool,
    /// The owner archived its project, so nobody can change it now.
    pub archived: bool,
    /// Goes up whenever the owner lets the task go on in a paused project or holds it again, and
    /// whenever such an approval is saved or ends. A tap that lets it go on names it.
    pub pace: i64,
}

/// The owner dropped the task and did not take it up again.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Dropped {
    /// In Unix milliseconds.
    pub at: i64,
    pub by: String,
    /// Empty if completing an initiative dropped it.
    pub note: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct WaitView {
    pub wait: Wait<String>,
    pub reads: Reading,
    pub why: String,
    /// The owner set it, or the Lead put this stricter one in place of one that they set.
    pub by_owner: bool,
    /// It counts as merged, and the base branch of its project does not show the accepted commit. So
    /// a worker that starts now may not get that code. Never for a review, which has none.
    pub not_in_base: bool,
    /// The first step that this still holds back or will, in a sentence. `None` once the point is
    /// reached or the task is finished.
    pub says: Option<String>,
}

/// What somebody said about a point outside Orchard. Times are in Unix milliseconds.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct WordView {
    pub by: Speaker,
    pub point: Point,
    pub reached: bool,
    pub result: String,
    pub flag: Option<String>,
    /// When the answer changed. It decides which word counts.
    pub at: i64,
    /// When it was last read.
    pub read_at: i64,
    /// Its source can still be read. Always true for the owner.
    pub fresh: bool,
    /// How far a flag is on, in the connector's words.
    pub on_for: Option<String>,
    /// The commits, the connector's record or the owner's note.
    pub proof: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Speaker {
    Repository,
    Connector(String),
    Owner(String),
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct NewsView {
    pub seq: i64,
    pub says: String,
    /// In Unix milliseconds.
    pub at: i64,
    /// The tasks it names.
    pub tasks: Vec<String>,
}

impl Store {
    /// The plan of each task in the space, by the task's ID.
    pub async fn plans(&self, space: &str) -> Result<BTreeMap<String, PlanView>> {
        let board = Board::read(&mut *self.0.begin().await?, space).await?;
        let words = board.words();
        let look = board.look(&words);
        let plans = board.tasks.iter();
        Ok(plans
            .map(|known| (known.id.clone(), look.view(known)))
            .collect())
    }

    /// The news after number `after`, oldest first and at most `limit`.
    pub async fn news_after(&self, space: &str, after: i64, limit: i64) -> Result<Vec<NewsView>> {
        let rows: Vec<(i64, String, i64, String)> = sqlx::query_as(
            "SELECT n.seq, n.says, n.at, t.task FROM (SELECT * FROM news
                WHERE space=? AND seq>? ORDER BY seq LIMIT ?) n JOIN news_tasks t USING(seq)
            ORDER BY n.seq, t.rowid",
        )
        .bind(space)
        .bind(after)
        .bind(limit.max(0))
        .fetch_all(&self.0)
        .await?;
        Ok(gather(rows))
    }

    /// The news about the Lead's project that no finished run of it was given: the last `limit`,
    /// oldest first, and how many are left out before them. The same run gets them again each time.
    /// `None` means that it was fenced.
    pub async fn news_for_lead(
        &self,
        lead: &Worker,
        limit: i64,
    ) -> Result<Option<(Vec<NewsView>, i64)>> {
        let Worker {
            space,
            phase,
            generation,
        } = lead;
        let mut tx = self.write().await?;
        if !may_act(&mut tx, lead).await? {
            tx.commit().await?;
            return Ok(None);
        }
        let new: Vec<i64> = sqlx::query_scalar(
            "SELECT DISTINCT n.seq FROM news_tasks n JOIN tasks t ON t.space=n.space AND t.id=n.task
            WHERE n.space=?1 AND t.project=(SELECT project FROM phases WHERE space=?1 AND id=?2)
            AND n.seq>(SELECT coalesce(max(l.seq),0) FROM lead_news l
                JOIN runs r USING(space,phase,generation)
                WHERE l.space=?1 AND l.phase=?2 AND r.ending='finished')
            ORDER BY n.seq DESC",
        )
        .bind(space)
        .bind(phase)
        .fetch_all(&mut *tx)
        .await?;
        let given: Vec<_> = new.iter().take(limit.max(0) as usize).collect();
        let Some(newest) = given.first() else {
            tx.commit().await?;
            return Ok(Some((vec![], 0)));
        };
        sqlx::query(
            "INSERT INTO lead_news(space,phase,generation,seq) VALUES (?,?,?,?)
            ON CONFLICT DO UPDATE SET seq=excluded.seq",
        )
        .bind(space)
        .bind(phase)
        .bind(generation)
        .bind(newest)
        .execute(&mut *tx)
        .await?;
        let rows = sqlx::query_as(
            "SELECT n.seq, n.says, n.at, t.task FROM news n JOIN news_tasks t USING(seq)
            WHERE n.seq IN (SELECT value FROM json_each(?)) ORDER BY n.seq, t.rowid",
        )
        .bind(json(&given))
        .fetch_all(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(Some((gather(rows), (new.len() - given.len()) as i64)))
    }

    /// The last `limit` news before one of them, or of all, oldest first.
    pub async fn news_before(
        &self,
        space: &str,
        before: Option<i64>,
        limit: i64,
    ) -> Result<Vec<NewsView>> {
        let before = before.unwrap_or(i64::MAX);
        let last: i64 = sqlx::query_scalar(
            "SELECT coalesce(max(seq),0) FROM (SELECT seq FROM news
            WHERE space=? AND seq<? ORDER BY seq DESC LIMIT -1 OFFSET ?)",
        )
        .bind(space)
        .bind(before)
        .bind(limit.max(0))
        .fetch_one(&self.0)
        .await?;
        let mut news = self.news_after(space, last, limit).await?;
        news.retain(|one| one.seq < before);
        Ok(news)
    }
}

pub(crate) struct Phase {
    /// Its place among all steps of the workflow, from 1.
    number: u32,
    name: String,
    parallel: Option<String>,
    accepted: Option<String>,
    left_out: bool,
    /// A worker was here. Of a phase that is the task's step now, this is what
    /// [`orchard_core::phase::went_ahead`] asks.
    begun: bool,
    /// An agent designs in it. It is over once a design is approved, also without a result of its own.
    designs: bool,
}

/// What was said about a task, see the table `plans`.
#[derive(Clone, Copy, PartialEq, Eq)]
struct Said {
    announced: Option<Point>,
    step: Option<Step>,
    free: bool,
    done: Option<i64>,
}

pub(crate) struct Heard {
    pub id: i64,
    pub view: WordView,
}

impl Heard {
    pub fn word(&self) -> Word<'_> {
        let view = &self.view;
        Word {
            source: match &view.by {
                Speaker::Repository => Source::Repository,
                Speaker::Connector(name) => Source::Connector(name),
                Speaker::Owner(_) => Source::Owner,
            },
            point: view.point,
            reached: view.reached,
            result: &view.result,
            flag: view.flag.as_deref(),
            at: view.at,
            fresh: view.fresh,
            old: false,
        }
    }
}

pub(crate) struct Known {
    pub id: String,
    pub project: String,
    /// The owner archived its project.
    pub archived: bool,
    pub title: String,
    /// The newest approval, or 0.
    pub publication: i64,
    pub dropped: Option<Dropped>,
    /// Those that are on, in order.
    phases: Vec<Phase>,
    /// The numbers of the steps that design, once the owner accepted a brief.
    designing: BTreeSet<u32>,
    pub version: i64,
    pub flag: Option<String>,
    pub flag_by_owner: bool,
    pub flag_at: Option<i64>,
    said: Said,
    /// Each with its reason.
    pub waits: Vec<(Listed<String>, String)>,
    pub heard: Vec<Heard>,
    beforehand: Option<Beforehand>,
    answered: Vec<Beforehand>,
    held: bool,
    pace: i64,
    /// It reviews a commit of somebody else.
    pub only_reads: bool,
    /// How the newest pull request that Orchard sent stood at the last look, if it has exactly a
    /// result of this task, and that result.
    sent: Option<(String, Sent)>,
}

impl Known {
    pub fn result(&self) -> Option<&str> {
        let builds = self.phases.iter().filter(|phase| !phase.designs);
        let done = builds.take_while(|phase| !phase.left_out);
        let results: Option<Vec<_>> = done.map(|phase| phase.accepted.as_deref()).collect();
        results?.pop()
    }

    /// `words` are its own, in the form that the rules take.
    pub fn task<'a>(&'a self, words: &'a [Word<'a>]) -> point::Task<'a> {
        point::Task {
            approved: self.approved(),
            result: self.result(),
            flag: self.flag.as_deref(),
            new_flag: false,
            dropped: self.dropped.is_some(),
            only_reads: self.only_reads,
            words,
        }
    }

    fn waits_for_acceptance(&self, position: u32) -> Option<&str> {
        let current = self.phases.iter().find(|step| step.number == position)?;
        let before = self.phases.iter().rev().find(|step| {
            step.number < position
                && (current.parallel.is_none() || step.parallel != current.parallel)
        })?;
        if let Some(group) = &before.parallel {
            let pending = self
                .phases
                .iter()
                .any(|step| step.parallel == before.parallel && !self.is_over(step));
            return pending.then_some(group);
        }
        (!self.is_over(before)).then_some(&before.name)
    }

    fn is_over(&self, phase: &Phase) -> bool {
        phase.accepted.is_some() || phase.designs && self.approved()
    }

    pub fn approved(&self) -> bool {
        self.publication > 0
    }

    pub fn done(&self) -> Option<i64> {
        self.said.done
    }

    pub fn flag(&self) -> Flag<'_> {
        Flag {
            name: self.flag.as_deref(),
            by_owner: self.flag_by_owner,
        }
    }

    /// Everything that was said about it, in the form that the rules take.
    pub fn words(&self) -> Vec<Word<'_>> {
        let words = self.heard.iter().map(|heard| Word {
            old: Some(heard.view.read_at) < self.flag_at,
            ..heard.word()
        });
        words.collect()
    }

    /// The base branch of its project has the accepted commit, as far as the repository said.
    fn in_base(&self) -> bool {
        let words = self.heard.iter().map(|heard| &heard.view);
        let merged = words
            .filter(|word| word.by == Speaker::Repository && Some(&*word.result) == self.result());
        merged
            .max_by_key(|word| word.at)
            .is_some_and(|word| word.reached)
    }

    /// What GitHub said last about the accepted result, for a wait that only a merge ends.
    fn sent(&self, until: Point) -> Option<Sent> {
        let is_merge = until == Point::Merged || until == Point::Done && self.flag.is_none();
        let (result, sent) = self.sent.as_ref().filter(|_| is_merge)?;
        (Some(&**result) == self.result()).then_some(*sent)
    }

    pub fn list(&self) -> Vec<Wait<String>> {
        let waits = self.waits.iter();
        waits.map(|(listed, _)| listed.wait.clone()).collect()
    }

    /// The phase with this number, or the next one if that is off. `None` after the last one.
    fn phase(&self, number: u32) -> Option<&Phase> {
        self.phases.iter().find(|phase| phase.number >= number)
    }

    /// A wait for a step that is off holds back whatever comes next, and that is what it says.
    fn name_of(&self, step: Step) -> &str {
        match step {
            Step::Designing => "Writing the brief",
            Step::Phase(number) => self.phase(number).map_or("Merging", |phase| &phase.name),
            Step::Merging => "Merging",
        }
    }
}

/// The task, the number, the name, the accepted result, whether it was left out and whether a worker
/// was there, and the name of its group of parallel reviewers, if any.
pub(crate) type PhaseRow = (
    String,
    u32,
    String,
    Option<String>,
    bool,
    bool,
    Option<String>,
);

/// Every task of a space from one moment, oldest first.
pub(crate) struct Board {
    pub tasks: Vec<Known>,
    /// Where each of them is.
    places: BTreeMap<String, usize>,
    /// Those that wait for each task, oldest first.
    waiting: BTreeMap<String, Vec<usize>>,
}

impl Board {
    pub async fn read(tx: &mut SqliteConnection, space: &str) -> Result<Self> {
        let phases: Vec<PhaseRow> = sqlx::query_as(
            "SELECT p.task, p.position, p.name, r.id, EXISTS (SELECT 1 FROM left_out_now o
                WHERE o.space=p.space AND o.task=p.task AND o.position<p.position),
            EXISTS (SELECT 1 FROM workers w
                WHERE w.space=p.space AND w.phase=p.id),
            CASE WHEN p.parallel THEN p.part_of END
            FROM phases p LEFT JOIN results r ON r.space=p.space AND r.phase=p.id
                AND r.decision='accepted' AND r.superseded=0
            WHERE p.space=? AND p.task IS NOT NULL AND NOT EXISTS (SELECT 1 FROM steps_off x
                WHERE x.space=p.space AND x.phase=p.id) ORDER BY p.position",
        )
        .bind(space)
        .fetch_all(&mut *tx)
        .await?;
        Self::with(tx, space, phases).await
    }

    /// The same, if somebody has read the phases of every task that are on already, in order.
    pub async fn with(
        tx: &mut SqliteConnection,
        space: &str,
        phases: Vec<PhaseRow>,
    ) -> Result<Self> {
        let rows = sqlx::query(
            "SELECT t.title, t.project, EXISTS (SELECT 1 FROM archived_projects j
                WHERE j.space=t.space AND j.project=t.project) AS archived, p.*, (SELECT coalesce(max(b.number),0) FROM publications b
                WHERE b.space=t.space AND b.task=t.id) AS publication, d.at AS dropped, d.by,
            d.note, s.pace, EXISTS (SELECT 1 FROM held_tasks h
                WHERE h.space=t.space AND h.task=t.id) AS held,
            EXISTS (SELECT 1 FROM reviews v
                WHERE v.space=t.space AND v.task=t.id) AS only_reads
            FROM tasks t JOIN plans p ON p.space=t.space AND p.task=t.id
            JOIN task_paces s ON s.space=t.space AND s.task=t.id
            LEFT JOIN drops d ON d.space=t.space AND d.task=t.id AND d.taken_up IS NULL
            WHERE t.space=? ORDER BY t.rowid",
        )
        .bind(space)
        .fetch_all(&mut *tx)
        .await?;
        let tasks = rows.iter().map(|row| {
            let announced: Option<&str> = row.try_get("announced")?;
            let step: Option<&str> = row.try_get("step")?;
            Ok(Known {
                id: row.try_get("task")?,
                project: row.try_get("project")?,
                archived: row.try_get("archived")?,
                title: row.try_get("title")?,
                publication: row.try_get("publication")?,
                dropped: match row.try_get("dropped")? {
                    Some(at) => Some(Dropped {
                        at,
                        by: row.try_get("by")?,
                        note: row.try_get("note")?,
                    }),
                    None => None,
                },
                phases: Vec::new(),
                designing: BTreeSet::new(),
                version: row.try_get("version")?,
                flag: row.try_get("flag")?,
                flag_by_owner: row.try_get("flag_by_owner")?,
                flag_at: row.try_get("flag_at")?,
                said: Said {
                    announced: announced.map(point_named).transpose()?,
                    step: step.map(step_named).transpose()?,
                    free: row.try_get("free")?,
                    done: row.try_get("done")?,
                },
                waits: Vec::new(),
                heard: Vec::new(),
                beforehand: None,
                answered: Vec::new(),
                held: row.try_get("held")?,
                pace: row.try_get("pace")?,
                only_reads: row.try_get("only_reads")?,
                sent: None,
            })
        });
        let tasks = tasks.collect::<Result<Vec<_>>>()?;
        let places = tasks.iter().enumerate();
        let places: BTreeMap<_, _> = places.map(|(at, known)| (known.id.clone(), at)).collect();
        let place = |id: &str| places.get(id).copied().ok_or(Error::RowNotFound);
        let mut tasks = tasks;

        for (task, number, name, accepted, left_out, begun, parallel) in phases {
            tasks[place(&task)?].phases.push(Phase {
                number,
                name,
                parallel,
                accepted,
                left_out,
                begun,
                designs: false,
            });
        }

        let designing: Vec<(String, u32, bool)> = sqlx::query_as(
            "SELECT p.task, p.position,
            EXISTS (SELECT 1 FROM brief_yes y WHERE y.space=p.space AND y.task=p.task)
            FROM phases p WHERE p.space=? AND p.designs=1",
        )
        .bind(space)
        .fetch_all(&mut *tx)
        .await?;
        for (task, number, may_begin) in designing {
            let known = &mut tasks[place(&task)?];
            let mut phases = known.phases.iter_mut();
            if let Some(phase) = phases.find(|phase| phase.number == number) {
                phase.designs = true;
            }
            if may_begin {
                known.designing.insert(number);
            }
        }

        let waits: Vec<(String, String, String, String, String, bool)> = sqlx::query_as(
            "SELECT task, step, other, until, why, by_owner FROM waits
            WHERE space=? ORDER BY place",
        )
        .bind(space)
        .fetch_all(&mut *tx)
        .await?;
        for (task, step, on, until, why, by_owner) in waits {
            // Nobody merges a review. Accepted is its end, and what waits for it says so.
            let until = match point_named(&until)? {
                Point::Merged | Point::Done if tasks[place(&on)?].only_reads => Point::Accepted,
                until => until,
            };
            let wait = Wait {
                step: step_named(&step)?,
                on,
                until,
            };
            let listed = Listed { wait, by_owner };
            tasks[place(&task)?].waits.push((listed, why));
        }

        let sent: Vec<(String, String, bool)> = sqlx::query_as(
            "SELECT task, result, stood='merged' FROM sendings
            WHERE space=? AND state='opened' AND later IS NULL AND as_sent=1 AND stood<>'closed'",
        )
        .bind(space)
        .fetch_all(&mut *tx)
        .await?;
        for (task, result, merged) in sent {
            let sent = if merged { Sent::Merged } else { Sent::Open };
            tasks[place(&task)?].sent = Some((result, sent));
        }

        for (task, one) in beforehand::read(tx, space, None).await? {
            tasks[place(&task)?].beforehand = Some(one);
        }
        for (task, one) in beforehand::answered(tx, space, None).await? {
            tasks[place(&task)?].answered.push(one);
        }

        let words = sqlx::query("SELECT * FROM words WHERE space=? ORDER BY id")
            .bind(space)
            .fetch_all(tx)
            .await?;
        for row in &words {
            let name: String = row.try_get("name")?;
            let view = WordView {
                by: match row.try_get("source")? {
                    "repository" => Speaker::Repository,
                    "connector" => Speaker::Connector(name),
                    _ => Speaker::Owner(name),
                },
                point: point_named(row.try_get("point")?)?,
                reached: row.try_get("reached")?,
                result: row.try_get("result")?,
                flag: row.try_get("flag")?,
                at: row.try_get("at")?,
                read_at: row.try_get("read_at")?,
                fresh: row.try_get("fresh")?,
                on_for: row.try_get("on_for")?,
                proof: row.try_get("proof")?,
            };
            let id = row.try_get("id")?;
            tasks[place(row.try_get("task")?)?]
                .heard
                .push(Heard { id, view });
        }
        let mut waiting: BTreeMap<String, Vec<usize>> = BTreeMap::new();
        for (at, known) in tasks.iter().enumerate() {
            for (listed, _) in &known.waits {
                let waiters = waiting.entry(listed.wait.on.clone()).or_default();
                // Two waits for the same task come right after each other here.
                if waiters.last() != Some(&at) {
                    waiters.push(at);
                }
            }
        }
        Ok(Self {
            tasks,
            places,
            waiting,
        })
    }

    /// `None` if no task, or not this one, waits for anything. Most do not.
    pub async fn if_waiting(
        tx: &mut SqliteConnection,
        space: &str,
        task: Option<&str>,
    ) -> Result<Option<Self>> {
        let waits: bool = sqlx::query_scalar(
            "SELECT EXISTS (SELECT 1 FROM waits WHERE space=?1 AND (?2 IS NULL OR task=?2))",
        )
        .bind(space)
        .bind(task)
        .fetch_one(&mut *tx)
        .await?;
        Ok(if waits {
            Some(Self::read(tx, space).await?)
        } else {
            None
        })
    }

    pub fn find(&self, task: &str) -> Option<&Known> {
        self.places.get(task).map(|at| &self.tasks[*at])
    }

    /// How many of its first phases design.
    pub fn designs(&self, task: &str) -> u32 {
        let phases = self.find(task).into_iter().flat_map(|known| &known.phases);
        phases.map(|phase| u32::from(phase.designs)).sum()
    }

    /// The tasks that wait for this one, also those that are finished.
    fn waiting_for<'a>(&'a self, task: &str) -> impl Iterator<Item = &'a Known> + use<'a> {
        let places = self.waiting.get(task).into_iter().flatten();
        places.map(|at| &self.tasks[*at])
    }

    /// The words of each task, for [`Board::look`].
    pub fn words(&self) -> BTreeMap<&str, Vec<Word<'_>>> {
        let tasks = self.tasks.iter();
        tasks.map(|known| (&*known.id, known.words())).collect()
    }

    pub fn look<'a>(&'a self, words: &'a BTreeMap<&'a str, Vec<Word<'a>>>) -> Look<'a> {
        Look {
            board: self,
            words,
            new_flag: None,
        }
    }
}

/// The board as the rules see it.
pub(crate) struct Look<'a> {
    board: &'a Board,
    words: &'a BTreeMap<&'a str, Vec<Word<'a>>>,
    /// The task whose flag this change added, renamed or removed.
    new_flag: Option<&'a str>,
}

impl<'a> Look<'a> {
    pub fn find(&self, id: &str) -> Option<point::Task<'a>> {
        let known = self.board.find(id)?;
        Some(point::Task {
            new_flag: self.new_flag == Some(id),
            ..known.task(&self.words[&*known.id])
        })
    }

    fn reads(&self, id: &str, point: Point) -> Reading {
        self.find(id)
            .map_or(Reading::Unknown, |task| task.reads(point))
    }

    pub fn step(&self, known: &Known) -> Option<Step> {
        let next = known.phases.iter().find(|phase| !known.is_over(phase));
        let next = next.map_or(1, |phase| phase.number);
        match Step::of(&self.find(&known.id)?, next)? {
            // Its agent works before there is a design to approve. Once that is done, the approval is next.
            Step::Designing if known.designing.contains(&next) => Some(Step::Phase(next)),
            step => Some(step),
        }
    }

    /// Whether another task holds this phase back now.
    pub fn holds(&self, task: &str, position: i64) -> bool {
        let known = self
            .board
            .find(task)
            .filter(|known| !known.waits.is_empty());
        let (Some(known), Ok(position)) = (known, u32::try_from(position)) else {
            return false;
        };
        let reads = |on: &String, point| self.reads(on, point);
        !holding(&known.list(), Step::Phase(position), reads).is_empty()
    }

    /// The tasks that wait for this one and are not finished, without those of an archived project.
    pub fn waiters(&self, task: &str) -> impl Iterator<Item = &'a Known> {
        let all = self.board.waiting_for(task);
        all.filter(|known| !known.archived && self.step(known).is_some())
    }

    /// The tasks of other projects that something in this one still holds back.
    pub fn waiters_elsewhere(&self, project: &str) -> impl Iterator<Item = &'a Known> {
        let others = self.board.tasks.iter();
        let others = others.filter(move |known| known.project != project);
        others.filter(move |known| {
            let missing = self.missing(known);
            let mut on = missing.iter().filter_map(|(on, ..)| self.board.find(on));
            on.any(|other| other.project == project)
        })
    }

    pub fn stage(&self, known: &Known) -> Stage {
        let task = known.task(&self.words[&*known.id]);
        task.stage(known.said.done.is_some())
    }

    fn sent(&self, wait: &Wait<String>) -> Option<Sent> {
        self.board.find(&wait.on)?.sent(wait.until)
    }

    fn title(&self, id: &str) -> &'a str {
        self.board.find(id).map_or("", |other| &other.title)
    }

    /// What one wait still holds back of a task that is `at` this step.
    fn says_of(
        &self,
        known: &Known,
        at: Step,
        wait: &Wait<String>,
        reads: Reading,
    ) -> Option<String> {
        let missing = [(wait, reads)];
        let missing = if reads == Reading::Reached {
            &[][..]
        } else {
            &missing
        };
        self.sentence(known.name_of(at.max(wait.step)), missing)
    }

    fn sentence(&self, step: &str, holding: &[(&Wait<String>, Reading)]) -> Option<String> {
        let sent = |wait: &Wait<String>| self.sent(wait);
        let mut says = sentence(step, holding, sent, |id| self.title(id))?;
        let on: BTreeSet<_> = holding.iter().map(|(wait, _)| &wait.on).collect();
        for other in on.into_iter().filter_map(|id| self.board.find(id)) {
            if other.archived {
                says += &format!(" The project of “{}” is archived.", other.title);
            }
        }
        Some(says)
    }

    /// The other task, the point and the sentence of each wait whose point is not reached.
    pub fn missing(&self, known: &Known) -> Vec<(String, Point, String)> {
        let Some(at) = self.step(known).filter(|_| !known.waits.is_empty()) else {
            return Vec::new();
        };
        let waits = known.waits.iter().map(|(listed, _)| &listed.wait);
        let says = waits.filter_map(|wait| {
            let says = self.says_of(known, at, wait, self.reads(&wait.on, wait.until))?;
            Some((wait.on.clone(), wait.until, says))
        });
        says.collect()
    }

    /// The other tasks that it waited for and waits for no more, each once.
    pub fn followed(&self, known: &Known) -> Vec<String> {
        let missing = self.missing(known);
        let waits = known.waits.iter().map(|(listed, _)| &listed.wait);
        let over = waits.filter(|wait| !missing.iter().any(|(on, ..)| *on == wait.on));
        BTreeSet::from_iter(over.map(|wait| wait.on.clone()))
            .into_iter()
            .collect()
    }

    /// What the owner approved to start by itself, for the next phase that it is about.
    fn starts(&self, known: &Known) -> Option<StartsView> {
        let one = known.beforehand.as_ref()?;
        let next = one.phases.first();
        let (first, agent, retry) = one.upcoming().next()?;
        let position = next.unwrap_or(first).position;
        let waiting = one.ended.is_none() && one.lost.is_some();
        let says = match one.ended {
            Some(why) => {
                let what = match next {
                    Some(_) => "It does not start by itself any more",
                    None => "Orchard does not send it back by itself any more",
                };
                let mut says = format!("{what}, because {}.", why.words());
                if (why == Ended::Account || !one.agents.is_empty())
                    && let Some(lost) = &one.lost
                    && let Some(step) = one.phases.iter().chain(&one.begun).find(|s| &s.id == lost)
                    && matches!(why, Ended::Account | Ended::SignedIn | Ended::Budget)
                {
                    let name = known.name_of(Step::Phase(step.position));
                    let account = &one.on(lost).name;
                    let reason = match why {
                        Ended::Account => "account changed",
                        Ended::Budget => "budget changed",
                        _ => "sign-in changed",
                    };
                    says = format!("{name} stopped automatic starts. The {account} {reason}.");
                }
                if let (Ended::TakenBack, Some(phase)) = (why, &one.working) {
                    says += &format!(" {phase} has already started. Stop it there.");
                }
                says
            }
            None if waiting => {
                let lost = one.lost.as_deref().unwrap();
                let step = one
                    .upcoming()
                    .find(|(step, ..)| step.id == lost)
                    .map(|(step, ..)| known.name_of(Step::Phase(step.position)));
                one.waiting(
                    orchard_core::beforehand::Moment::Start,
                    step.unwrap_or("the start"),
                )?
            }
            None => {
                let list = known.list();
                let reads = |on: &String, point| self.reads(on, point);
                let holding = holding(&list, Step::Phase(position), reads);
                let before = known.waits_for_acceptance(position);
                let title = |id: &String| self.title(id);
                let mixed = retry && !one.agents.is_empty();
                let starts = next
                    .filter(|step| !mixed || one.on(&step.id).may_spend)
                    .map(|step| {
                        let later: Vec<_> = one
                            .phases
                            .iter()
                            .skip(1)
                            .map(|at| known.name_of(Step::Phase(at.position)))
                            .collect();
                        wait::starts(
                            known.name_of(Step::Phase(step.position)),
                            &one.on(&step.id).name,
                            before,
                            &holding,
                            if one.agents.is_empty() { &later } else { &[] },
                            title,
                        )
                    });
                let mut parts = Vec::new();
                if mixed && agent.may_spend {
                    let name = known.name_of(Step::Phase(first.position));
                    parts.push(format!("If {name} fails, {} tries again.", agent.name));
                }
                parts.extend(starts);
                parts.extend(one.says_checks());
                if mixed {
                    for (step, on, _) in one.upcoming().filter(|(_, on, _)| !on.may_spend) {
                        let name = known.name_of(Step::Phase(step.position));
                        parts.push(format!(
                            "{name} waits until you decide what {} may spend.",
                            on.name
                        ));
                    }
                } else {
                    parts.extend(one.says_tries());
                }
                let mut says = parts.join(" ");
                if agent.signed_in.is_none() {
                    says += &format!(" {}", runs_as(&agent.name));
                }
                if known.held {
                    says += " But the project is paused. Nothing starts before it goes on.";
                }
                match agent.may_spend || (retry && !one.agents.is_empty()) {
                    true => says,
                    false => format!(
                        "{says} But first decide what {} may spend. Until then nothing starts.",
                        agent.name
                    ),
                }
            }
        };
        Some(StartsView {
            waiting,
            upcoming: one
                .upcoming()
                .map(|(phase, agent, again)| crate::beforehand::Upcoming {
                    phase: phase.id.clone(),
                    again,
                    may_spend: agent.may_spend,
                    agent: crate::Agent {
                        account: agent.account.clone(),
                        asks: agent.asks.clone(),
                    },
                })
                .collect(),
            number: one.number,
            account: one.default.account.clone(),
            same_models: one
                .agents
                .iter()
                .filter(|(_, a)| a.same_model)
                .map(|(phase, _)| phase.clone())
                .collect(),
            agents: one
                .agents
                .iter()
                .map(|(phase, a)| {
                    (
                        phase.clone(),
                        crate::Agent {
                            account: a.account.clone(),
                            asks: a.asks.clone(),
                        },
                    )
                })
                .collect(),
            by: one.by.clone(),
            at: one.at,
            phases: one.phases.iter().map(|phase| phase.id.clone()).collect(),
            asks: one.default.asks.clone(),
            ended: one.ended,
            tries: one.tries,
            used: one.used,
            says,
        })
    }

    /// The newest yes to its design, also if it has ended.
    pub fn beforehand(&self, task: &str) -> Option<&Beforehand> {
        self.board.find(task)?.beforehand.as_ref()
    }

    pub fn view(&self, known: &Known) -> PlanView {
        let list = known.list();
        let at = self.step(known);
        let says = at.and_then(|step| {
            let holding = holding(&list, step, |on, point| self.reads(on, point));
            self.sentence(known.name_of(step), &holding)
        });
        let waits = known.waits.iter().map(|(listed, why)| {
            let wait = &listed.wait;
            let reads = self.reads(&wait.on, wait.until);
            WaitView {
                wait: wait.clone(),
                reads,
                why: why.clone(),
                by_owner: listed.by_owner,
                not_in_base: reads == Reading::Reached
                    && wait.until >= Point::Merged
                    && self
                        .board
                        .find(&wait.on)
                        .is_some_and(|other| !other.in_base()),
                says: at.and_then(|at| self.says_of(known, at, wait, reads)),
            }
        });
        let task = self.find(&known.id).expect("it is on this board");
        let results = task.words.iter().map(|word| word.result);
        let merged: BTreeSet<_> = results.filter(|result| task.is_merged(result)).collect();
        PlanView {
            merged: merged.into_iter().map(Into::into).collect(),
            version: known.version,
            flag: known.flag.clone(),
            flag_by_owner: known.flag_by_owner,
            waits: waits.collect(),
            says,
            words: known.heard.iter().map(|heard| heard.view.clone()).collect(),
            stage: self.stage(known),
            starts: self.starts(known),
            goes_on: known
                .answered
                .iter()
                .flat_map(Beforehand::goes_on)
                .collect(),
            starts_shown: (known.beforehand.as_ref())
                .map_or_else(StartsShown::default, Beforehand::shown),
            held: known.held,
            archived: known.archived,
            pace: known.pace,
            done: known.said.done,
            dropped: known.dropped.clone(),
            only_reads: known.only_reads,
            waited_for_by: self
                .waiters(&known.id)
                .map(|other| other.id.clone())
                .collect(),
        }
    }

    /// What the change of `known` means for it and for each task that waits for it.
    /// `all` is what was said until now, where it is not on the board any more, and gets what is
    /// said from now on.
    fn settle(
        &self,
        known: &Known,
        new: New,
        now: i64,
        all: &mut BTreeMap<String, Said>,
    ) -> Option<(String, Vec<String>)> {
        let task = self.find(&known.id).expect("it is on this board");
        let own = all.entry(known.id.clone()).or_insert(known.said);
        let (announced, news) = task.news(own.announced);
        let news = news.filter(|_| !new.quiet);
        own.announced = announced;
        own.done = task.done(own.done, now);
        let mut steps = Vec::new();
        // Its own step can be another one now.
        let own = Some(known).filter(|known| !known.waits.is_empty());
        for waiter in own.into_iter().chain(self.board.waiting_for(&known.id)) {
            let own = waiter.id == known.id;
            let list = waiter.list();
            let at = self.step(waiter);
            let said = all.entry(waiter.id.clone()).or_insert(waiter.said);
            if at != said.step || (own && new.waits) {
                let reads = |on: &String, point| self.reads(on, point);
                said.free = at.is_some_and(|step| holding(&list, step, reads).is_empty());
                said.step = at;
            } else if let Some(free) = turned(&list, at, said.free, |id| self.find(id)) {
                said.free = free;
                steps.push((waiter, at.expect("only a step turns"), free));
            }
        }
        let waiting = self.board.waiting_for(&known.id).filter(|_| new.dropped);
        let never = waiting.filter_map(|waiter| {
            let step = in_vain(&waiter.list(), self.step(waiter), (&known.id, &task))?;
            Some((waiter, step))
        });
        let never: Vec<_> = never.collect();
        let news = news.or((!never.is_empty()).then_some(News::DROPPED));
        if news.is_none() && steps.is_empty() {
            return None;
        }
        let affected = steps.iter().map(|(waiter, step, free)| Affected {
            step: waiter.name_of(*step),
            title: &waiter.title,
            free: *free,
            begun: match step {
                Step::Phase(number) => waiter.phase(*number).is_some_and(|phase| phase.begun),
                Step::Designing | Step::Merging => false,
            },
        });
        let affected: Vec<_> = affected.collect();
        let vain = never
            .iter()
            .map(|(waiter, step)| (waiter.name_of(*step), &*waiter.title));
        let vain: Vec<_> = vain.collect();
        let without = known.phases.iter().filter(|phase| phase.left_out);
        let without: Vec<_> = without.map(|phase| &*phase.name).collect();
        let about = news.map(|news| About {
            title: &known.title,
            news,
            without: &without,
        });
        let says = wait::news(about, &affected, &vain);
        let about = news.map(|_| known.id.clone());
        let mut waiters: Vec<_> = steps.iter().map(|(waiter, ..)| waiter.id.clone()).collect();
        for (waiter, _) in never {
            if !waiters.contains(&waiter.id) {
                waiters.push(waiter.id.clone());
            }
        }
        Some((says, about.into_iter().chain(waiters).collect()))
    }
}

/// Each row names one task, and the rows of one piece of news stand together.
fn gather(rows: Vec<(i64, String, i64, String)>) -> Vec<NewsView> {
    let mut news: Vec<NewsView> = Vec::new();
    for (seq, says, at, task) in rows {
        match news.last_mut().filter(|last| last.seq == seq) {
            Some(last) => last.tasks.push(task),
            None => news.push(NewsView {
                seq,
                says,
                at,
                tasks: vec![task],
            }),
        }
    }
    news
}

/// What a change did besides what the task has reached.
#[derive(Clone, Copy, Default)]
pub(crate) struct New {
    /// The flag was added, renamed or removed.
    pub flag: bool,
    pub waits: bool,
    /// The task was dropped.
    pub dropped: bool,
    /// What it says about the task itself is old and no news.
    pub quiet: bool,
    /// Only something that was known before can be read again.
    pub again: bool,
}

impl New {
    pub const DROPPED: Self = Self {
        flag: false,
        waits: false,
        dropped: true,
        quiet: false,
        again: false,
    };
}

/// Work out what the change of `task` means, and save it with the news. Every change of an
/// approval, an accepted result, a word, a flag or a wait ends with this, and so does dropping a
/// task, taking it up, and going on without a phase or with it after all. It runs once for each and in the same transaction. So a crash loses no news and says none twice.
///
/// Several tasks are for one change of all of them, such as completing an initiative.
pub(crate) async fn settle(
    tx: &mut SqliteConnection,
    space: &str,
    tasks: &[&str],
    new: New,
) -> Result<()> {
    let now = tick(tx).await?;
    let board = Board::read(tx, space).await?;
    let words = board.words();
    let mut all = BTreeMap::new();
    for task in tasks {
        let look = Look {
            new_flag: Some(*task).filter(|_| new.flag),
            ..board.look(&words)
        };
        let known = board.find(task).ok_or(Error::RowNotFound)?;
        let Some((says, about)) = look.settle(known, new, now, &mut all) else {
            continue;
        };
        tell(tx, space, &says, now, &about).await?;
    }
    for (id, said) in &all {
        // The tasks themselves are written also without a difference, which tells the clients.
        let same = board.find(id).is_some_and(|before| before.said == *said);
        if same && (new.again || !tasks.contains(&&**id)) {
            continue;
        }
        sqlx::query(
            "UPDATE plans SET announced=?, step=?, free=?, done=? WHERE space=? AND task=?",
        )
        .bind(said.announced.map(point_name))
        .bind(said.step.map(step_name))
        .bind(said.free)
        .bind(said.done)
        .bind(space)
        .bind(id)
        .execute(&mut *tx)
        .await?;
    }
    // Any of these can bring a phase its turn.
    note_rests(tx, space).await
}

/// Save one piece of news, with the tasks that it is about.
pub(crate) async fn tell(
    tx: &mut SqliteConnection,
    space: &str,
    says: &str,
    now: i64,
    about: &[String],
) -> Result<()> {
    let seq: i64 =
        sqlx::query_scalar("INSERT INTO news(space,says,at) VALUES (?,?,?) RETURNING seq")
            .bind(space)
            .bind(says)
            .bind(now)
            .fetch_one(&mut *tx)
            .await?;
    for id in about {
        sqlx::query("INSERT INTO news_tasks(seq,space,task) VALUES (?,?,?)")
            .bind(seq)
            .bind(space)
            .bind(id)
            .execute(&mut *tx)
            .await?;
    }
    Ok(())
}

/// The time now, later than every time that this gave before. See the table `clock`.
pub(crate) async fn tick(tx: &mut SqliteConnection) -> Result<i64> {
    sqlx::query_scalar(
        "INSERT INTO clock(only,last) VALUES (1, CAST(round(unixepoch('subsec')*1000) AS INTEGER))
        ON CONFLICT(only) DO UPDATE SET last=max(excluded.last, last+1) RETURNING last",
    )
    .fetch_one(tx)
    .await
}
