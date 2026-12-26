//! The owner removes a project from the list and brings it back. Nothing of it is deleted.
//!
//! A removal belongs to a pause that the same tap begins, so what may start is asked in one place,
//! see [`crate::pauses`]. Every tap in the project is refused by [`Touches`].

use std::collections::BTreeSet;

use orchard_core::lead::Skip;
use sqlx::{Result, Row, SqliteConnection};

use crate::{
    Store, Worker,
    board::{Board, tick},
    commands::{Refusal, Tap, Tapped, Touches},
    leads::{Which, hand_up, hand_up_held},
    pauses,
    read::open_tasks,
    runs::{AtWork, Of, at_work, cut_off},
    values::json,
};

/// What removing the project would be about now.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Removing {
    /// [`crate::PauseView::number`].
    pub newest: i64,
    /// Every worker that runs in it, its Lead last. The tap stops them.
    pub running: Vec<AtWork>,
    pub open_tasks: i64,
    /// Those that are open outside of this computer, and stay so.
    pub pull_requests: Vec<OpenPullRequest>,
    /// The tasks of other projects that something in this one holds back, each with its title.
    pub waited_for_by: Vec<(String, String)>,
    /// The tasks with a pull request of which only a part is outside. As long as there is one, the
    /// project cannot be removed.
    pub half_sent: Vec<(String, String)>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct OpenPullRequest {
    pub task: String,
    pub title: String,
    pub host: String,
    pub repository: String,
    pub number: i64,
}

/// [`Removing`] as it was on screen, in any order.
#[derive(Clone, Copy, Debug, Default)]
pub struct SeenRemoving<'a> {
    pub newest: i64,
    /// Each phase with its generation.
    pub stops: &'a [(String, i64)],
    pub open_tasks: i64,
    /// Each task with the number of its pull request.
    pub pull_requests: &'a [(String, i64)],
    pub waited_for_by: &'a [String],
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RemovedProject {
    pub id: String,
    pub name: String,
    pub repo: String,
    pub git: String,
    pub base: String,
    pub open_tasks: i64,
    /// The pause that began with the removal. It goes on when the project is back.
    pub pause: i64,
    /// In Unix milliseconds.
    pub at: i64,
    pub by: String,
}

impl Store {
    /// The page shows this before the tap.
    pub async fn removing(&self, space: &str, project: &str) -> Result<Removing> {
        let running = at_work(&self.0, space, Of::Project(project)).await?;
        read(&mut *self.0.begin().await?, space, project, running).await
    }

    /// Remove a project from the list. Its workers are cut off, nothing in it starts or can be
    /// changed until it is back, and nothing is deleted. The Host must stop the workers this gives.
    pub async fn remove_project(
        &self,
        tap: Tap<'_>,
        project: &str,
        seen: SeenRemoving<'_>,
    ) -> Result<Tapped<Vec<Worker>>> {
        let space = tap.space;
        let stops: BTreeSet<_> = seen.stops.iter().map(|(id, g)| (&**id, *g)).collect();
        let requests = seen.pull_requests.iter();
        let requests: BTreeSet<_> = requests.map(|(id, n)| (&**id, *n)).collect();
        let waited: BTreeSet<_> = seen.waited_for_by.iter().map(String::as_str).collect();
        let what = json(&(
            ("remove", project, seen.newest, seen.open_tasks),
            (&stops, &requests, &waited),
        ));
        let mut tx = self.write().await?;
        let touches = Touches::Project(project);
        if let Some(earlier) = tap.earlier(&mut tx, &what, touches).await? {
            return Ok(earlier.into());
        }
        if !exists(&mut tx, space, project).await? {
            return Ok(Refusal::Missing.into());
        }
        let now = read(&mut tx, space, project, Vec::new()).await?;
        if let Some((_, title)) = now.half_sent.into_iter().next() {
            return Ok(Refusal::HalfSent(title).into());
        }
        let open = now.pull_requests.iter();
        let open: BTreeSet<_> = open.map(|one| (&*one.task, one.number)).collect();
        let waiters: BTreeSet<_> = now.waited_for_by.iter().map(|(id, _)| &**id).collect();
        if (now.newest, now.open_tasks) != (seen.newest, seen.open_tasks)
            || (open, waiters) != (requests, waited)
        {
            return Ok(Refusal::Outdated.into());
        }

        // A pause of its own, because in the one before the owner may have let tasks go on.
        let at = tick(&mut tx).await?;
        sqlx::query(
            "UPDATE pauses SET ended_at=?, ended_by=?
            WHERE space=? AND project=? AND ended_at IS NULL",
        )
        .bind(at)
        .bind(tap.owner)
        .bind(space)
        .bind(project)
        .execute(&mut *tx)
        .await?;
        let pause: i64 = sqlx::query_scalar(
            "INSERT INTO pauses(space,project,at,by) VALUES (?,?,?,?) RETURNING number",
        )
        .bind(space)
        .bind(project)
        .bind(at)
        .bind(tap.owner)
        .fetch_one(&mut *tx)
        .await?;
        let stopped = cut_off(&mut tx, space, Of::Project(project)).await?;
        let mut all = stopped.iter().map(|one| (&*one.phase, one.generation));
        if !all.all(|one| stops.contains(&one)) {
            return Ok(Refusal::Outdated.into());
        }
        hand_up(&mut tx, space, project, Which::All, Skip::Paused).await?;
        hand_up_held(&mut tx, space, project).await?;
        sqlx::query("INSERT INTO removals(pause) VALUES (?)")
            .bind(pause)
            .execute(&mut *tx)
            .await?;
        tap.record(&mut tx, &what, project, Some(project)).await?;
        tx.commit().await?;
        Ok(Tapped::Done(stopped))
    }

    /// Bring it back as it was. It is paused, so this starts nothing. `pause` is
    /// [`RemovedProject::pause`] as it was on screen.
    pub async fn bring_project_back(
        &self,
        tap: Tap<'_>,
        project: &str,
        pause: i64,
    ) -> Result<Tapped<()>> {
        let space = tap.space;
        let what = json(&("bring back", project, pause));
        let mut tx = self.write().await?;
        if let Some(earlier) = tap.earlier(&mut tx, &what, Touches::NoWork).await? {
            return Ok(earlier.into());
        }
        if !exists(&mut tx, space, project).await? {
            return Ok(Refusal::Missing.into());
        }
        let at = tick(&mut tx).await?;
        let back = sqlx::query(
            "UPDATE removals SET back_at=?1, back_by=?2 WHERE pause=?3 AND pause IN
                (SELECT pause FROM removed_projects WHERE space=?4 AND project=?5)",
        )
        .bind(at)
        .bind(tap.owner)
        .bind(pause)
        .bind(space)
        .bind(project)
        .execute(&mut *tx)
        .await?;
        if back.rows_affected() == 0 {
            return Ok(Refusal::Outdated.into());
        }
        tap.record(&mut tx, &what, project, Some(project)).await?;
        tx.commit().await?;
        Ok(Tapped::Done(()))
    }

    /// The ones that the owner can bring back, the newest removal first.
    pub async fn removed_projects(&self, space: &str) -> Result<Vec<RemovedProject>> {
        let rows = sqlx::query(concat!(
            "SELECT j.id, j.name, j.repo, j.git, j.base, r.pause, r.at, r.by, ",
            open_tasks!(),
            " AS open_tasks FROM removed_projects r
            JOIN projects j ON j.space=r.space AND j.id=r.project
            WHERE r.space=? ORDER BY r.pause DESC"
        ))
        .bind(space)
        .fetch_all(&self.0)
        .await?;
        let removed = rows.iter().map(|row| {
            Ok(RemovedProject {
                id: row.try_get("id")?,
                name: row.try_get("name")?,
                repo: row.try_get("repo")?,
                git: row.try_get("git")?,
                base: row.try_get("base")?,
                open_tasks: row.try_get("open_tasks")?,
                pause: row.try_get("pause")?,
                at: row.try_get("at")?,
                by: row.try_get("by")?,
            })
        });
        removed.collect()
    }

    pub async fn is_removed(&self, space: &str, project: &str) -> Result<bool> {
        sqlx::query_scalar(
            "SELECT EXISTS (SELECT 1 FROM removed_projects WHERE space=? AND project=?)",
        )
        .bind(space)
        .bind(project)
        .fetch_one(&self.0)
        .await
    }
}

pub(crate) async fn ids(tx: &mut SqliteConnection, space: &str) -> Result<BTreeSet<String>> {
    let all: Vec<String> = sqlx::query_scalar("SELECT project FROM removed_projects WHERE space=?")
        .bind(space)
        .fetch_all(tx)
        .await?;
    Ok(all.into_iter().collect())
}

async fn exists(tx: &mut SqliteConnection, space: &str, project: &str) -> Result<bool> {
    sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM projects WHERE space=? AND id=?)")
        .bind(space)
        .bind(project)
        .fetch_one(tx)
        .await
}

async fn read(
    tx: &mut SqliteConnection,
    space: &str,
    project: &str,
    running: Vec<AtWork>,
) -> Result<Removing> {
    let open_tasks = sqlx::query_scalar(concat!(
        "SELECT ",
        open_tasks!(),
        " FROM projects j WHERE j.space=? AND j.id=?"
    ))
    .bind(space)
    .bind(project)
    .fetch_optional(&mut *tx)
    .await?;
    let pull_requests: Vec<(String, String, String, String, i64)> = sqlx::query_as(
        "SELECT s.task, t.title, s.host, s.repository, s.number FROM sendings s
        JOIN tasks t ON t.space=s.space AND t.id=s.task
        WHERE s.space=? AND t.project=? AND s.state='opened' AND s.stood='open' AND s.later IS NULL
        ORDER BY s.number, s.rowid",
    )
    .bind(space)
    .bind(project)
    .fetch_all(&mut *tx)
    .await?;
    // One that the owner left as it is asks for nothing any more.
    let half_sent = sqlx::query_as(
        "SELECT t.id, t.title FROM sendings s JOIN tasks t ON t.space=s.space AND t.id=s.task
        WHERE s.space=? AND t.project=? AND (s.state='sending' OR s.state='half' AND s.let_be=0)
        ORDER BY s.rowid",
    )
    .bind(space)
    .bind(project)
    .fetch_all(&mut *tx)
    .await?;
    let newest = pauses::read(tx, space, project).await?.number;
    let board = Board::read(tx, space).await?;
    let words = board.words();
    let look = board.look(&words);
    let waiters = look.waiters_elsewhere(project);
    Ok(Removing {
        newest,
        running,
        open_tasks: open_tasks.unwrap_or_default(),
        pull_requests: (pull_requests.into_iter())
            .map(|(task, title, host, repository, number)| OpenPullRequest {
                task,
                title,
                host,
                repository,
                number,
            })
            .collect(),
        waited_for_by: waiters
            .map(|known| (known.id.clone(), known.title.clone()))
            .collect(),
        half_sent,
    })
}
