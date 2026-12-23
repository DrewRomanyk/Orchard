//! What is known about every task of a space, and what a change of one means for the others.
//! The rules are in [`orchard_core::point`] and [`orchard_core::wait`]. See decision 009.

use std::collections::BTreeMap;

use orchard_core::{
    point::{self, Point, Reading, Source, Stage, Word},
    wait::{self, Affected, Flag, Listed, Step, Wait, holding, sentence, turned},
};
use sqlx::{Error, Result, Row, SqliteConnection};

use crate::{
    Store,
    values::{point_name, point_named, step_name, step_named},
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
    pub stage: Stage,
    /// Since when it is done, in Unix milliseconds.
    pub done: Option<i64>,
    /// Since when it is dropped.
    pub dropped: Option<i64>,
    /// The tasks that wait for it and are not finished.
    pub waited_for_by: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct WaitView {
    pub wait: Wait<String>,
    pub reads: Reading,
    pub why: String,
    pub by_owner: bool,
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
        let plans = board
            .tasks
            .iter()
            .map(|known| (known.id.clone(), look.view(known)));
        Ok(plans.collect())
    }

    /// What was said after `after`, oldest first. Start with 0.
    pub async fn news(&self, space: &str, after: i64) -> Result<Vec<NewsView>> {
        let rows: Vec<(i64, String, i64, String)> = sqlx::query_as(
            "SELECT n.seq, n.says, n.at, t.task FROM news n JOIN news_tasks t USING(seq)
            WHERE n.space=? AND n.seq>? ORDER BY n.seq, t.rowid",
        )
        .bind(space)
        .bind(after)
        .fetch_all(&self.0)
        .await?;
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
        Ok(news)
    }
}

pub(crate) struct Phase {
    name: String,
    accepted: Option<String>,
    /// A worker was here. Of a phase that is the task's step now, this is what
    /// [`orchard_core::phase::went_ahead`] asks.
    begun: bool,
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
    pub title: String,
    /// The newest approval, or 0.
    pub publication: i64,
    pub dropped: Option<i64>,
    pub phases: Vec<Phase>,
    pub version: i64,
    pub flag: Option<String>,
    pub flag_by_owner: bool,
    pub flag_at: Option<i64>,
    said: Said,
    /// Each with its reason.
    pub waits: Vec<(Listed<String>, String)>,
    pub heard: Vec<Heard>,
}

impl Known {
    pub fn result(&self) -> Option<&str> {
        let all = self.phases.iter().all(|phase| phase.accepted.is_some());
        self.phases.last().filter(|_| all)?.accepted.as_deref()
    }

    /// `words` are its own, in the form that the rules take.
    pub fn task<'a>(&'a self, words: &'a [Word<'a>]) -> point::Task<'a> {
        point::Task {
            approved: self.approved(),
            result: self.result(),
            flag: self.flag.as_deref(),
            new_flag: false,
            dropped: self.dropped.is_some(),
            words,
        }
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

    pub fn list(&self) -> Vec<Wait<String>> {
        let waits = self.waits.iter();
        waits.map(|(listed, _)| listed.wait.clone()).collect()
    }

    fn name_of(&self, step: Step) -> &str {
        match step {
            Step::Designing => "Designing",
            Step::Phase(position) => &self.phases[position as usize - 1].name,
            Step::Merging => "Merging",
        }
    }
}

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
        let rows = sqlx::query(
            "SELECT t.title, p.*, (SELECT coalesce(max(b.number),0) FROM publications b
                WHERE b.space=t.space AND b.task=t.id) AS publication, d.at AS dropped
            FROM tasks t JOIN plans p ON p.space=t.space AND p.task=t.id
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
                title: row.try_get("title")?,
                publication: row.try_get("publication")?,
                dropped: row.try_get("dropped")?,
                phases: Vec::new(),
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
            })
        });
        let tasks = tasks.collect::<Result<Vec<_>>>()?;
        let places = tasks.iter().enumerate();
        let places: BTreeMap<_, _> = places.map(|(at, known)| (known.id.clone(), at)).collect();
        let place = |id: &str| places.get(id).copied().ok_or(Error::RowNotFound);
        let mut tasks = tasks;

        let phases: Vec<(String, String, Option<String>, bool)> = sqlx::query_as(
            "SELECT p.task, p.name, r.id, EXISTS (SELECT 1 FROM workers w
                WHERE w.space=p.space AND w.phase=p.id)
            FROM phases p LEFT JOIN results r ON r.space=p.space AND r.phase=p.id
                AND r.decision='accepted' AND r.superseded=0
            WHERE p.space=? AND p.task IS NOT NULL ORDER BY p.position",
        )
        .bind(space)
        .fetch_all(&mut *tx)
        .await?;
        for (task, name, accepted, begun) in phases {
            tasks[place(&task)?].phases.push(Phase {
                name,
                accepted,
                begun,
            });
        }

        let waits: Vec<(String, String, String, String, String, bool)> = sqlx::query_as(
            "SELECT task, step, other, until, why, by_owner FROM waits
            WHERE space=? ORDER BY place",
        )
        .bind(space)
        .fetch_all(&mut *tx)
        .await?;
        for (task, step, on, until, why, by_owner) in waits {
            let wait = Wait {
                step: step_named(&step)?,
                on,
                until: point_named(&until)?,
            };
            let listed = Listed { wait, by_owner };
            tasks[place(&task)?].waits.push((listed, why));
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

    fn step(&self, known: &Known) -> Option<Step> {
        let accepted = known.phases.iter().take_while(|p| p.accepted.is_some());
        let accepted = u32::try_from(accepted.count()).expect("a workflow is short");
        Step::of(&self.find(&known.id)?, accepted)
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

    /// The tasks that wait for this one and are not finished.
    pub fn waiters(&self, task: &str) -> impl Iterator<Item = &'a Known> {
        let all = self.board.waiting_for(task);
        all.filter(|known| self.step(known).is_some())
    }

    pub fn stage(&self, known: &Known) -> Stage {
        let task = known.task(&self.words[&*known.id]);
        task.stage(known.said.done.is_some())
    }

    fn view(&self, known: &Known) -> PlanView {
        let list = known.list();
        let title = |id: &String| self.board.find(id).map_or("", |other| &*other.title);
        let says = self.step(known).and_then(|step| {
            let holding = holding(&list, step, |on, point| self.reads(on, point));
            sentence(known.name_of(step), &holding, title)
        });
        let waits = known.waits.iter().map(|(listed, why)| WaitView {
            wait: listed.wait.clone(),
            reads: self.reads(&listed.wait.on, listed.wait.until),
            why: why.clone(),
            by_owner: listed.by_owner,
        });
        PlanView {
            version: known.version,
            flag: known.flag.clone(),
            flag_by_owner: known.flag_by_owner,
            waits: waits.collect(),
            says,
            words: known.heard.iter().map(|heard| heard.view.clone()).collect(),
            stage: self.stage(known),
            done: known.said.done,
            dropped: known.dropped,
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
        new_waits: bool,
        now: i64,
        all: &mut BTreeMap<String, Said>,
    ) -> Option<(String, Vec<String>)> {
        let task = self.find(&known.id).expect("it is on this board");
        let own = all.entry(known.id.clone()).or_insert(known.said);
        let (announced, news) = task.news(own.announced);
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
            if at != said.step || (own && new_waits) {
                let reads = |on: &String, point| self.reads(on, point);
                said.free = at.is_some_and(|step| holding(&list, step, reads).is_empty());
                said.step = at;
            } else if let Some(free) = turned(&list, at, said.free, |id| self.find(id)) {
                said.free = free;
                steps.push((waiter, at.expect("only a step turns"), free));
            }
        }
        if news.is_none() && steps.is_empty() {
            return None;
        }
        let affected = steps.iter().map(|(waiter, step, free)| Affected {
            step: waiter.name_of(*step),
            title: &waiter.title,
            free: *free,
            begun: match step {
                Step::Phase(position) => waiter.phases[*position as usize - 1].begun,
                Step::Designing | Step::Merging => false,
            },
        });
        let affected: Vec<_> = affected.collect();
        let says = wait::news(news.map(|news| (&*known.title, news)), &affected);
        let about = news.map(|_| known.id.clone());
        let waiters = steps.iter().map(|(waiter, ..)| waiter.id.clone());
        Some((says, about.into_iter().chain(waiters).collect()))
    }
}

/// What a change did besides what the task has reached.
#[derive(Clone, Copy, Default)]
pub(crate) struct New {
    /// The flag was added, renamed or removed.
    pub flag: bool,
    pub waits: bool,
}

/// Work out what the change of `task` means, and save it with the news. Every change of an
/// approval, an accepted result, a word, a flag or a wait ends with this, and so does dropping a
/// task and taking it up. It runs once for each and in the same transaction. So a crash loses no news and says none twice.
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
        let Some((says, about)) = look.settle(known, new.waits, now, &mut all) else {
            continue;
        };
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
    }
    for (id, said) in &all {
        // The tasks themselves are written also without a difference, which tells the clients.
        let same = board.find(id).is_some_and(|before| before.said == *said);
        if same && !tasks.contains(&&**id) {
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
