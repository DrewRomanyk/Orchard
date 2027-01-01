//! Reviews of a pull request that somebody else wrote. Such a task is about one commit from its
//! first moment, and nothing else can be saved in it. See decision 016.

use orchard_core::Trigger;
use sqlx::{Result, Row, SqliteConnection};

use crate::{
    Store,
    checks::ProjectCheck,
    commands::{Refusal, Tap, Tapped, Touches},
    tasks::{NewTask, insert, publish},
    values::{from_json, json},
    workers::{Handed, Order, first_worker, knew_the_pause, with_pause},
};

/// What was read of the pull request, as it was on screen at the tap.
#[derive(Clone, Copy, Debug)]
pub struct NewReview<'a> {
    pub follow: Option<&'a crate::follows::Begin>,
    pub host: &'a str,
    /// Such as `tide/timer`.
    pub scope: &'a str,
    /// Its number.
    pub name: &'a str,
    /// The commit that is reviewed.
    pub version: &'a str,
    /// Where it left the branch it is for. The files that steer a tool come from there.
    pub base: &'a str,
    /// In Unix milliseconds.
    pub read_at: i64,
    pub author: Option<&'a str>,
    pub whose: Whose<'a>,
    /// The project's checks that the owner lets run its code, as they were on screen. Empty for none.
    pub checks: &'a [ProjectCheck],
}

/// Which repository its branch was in.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Whose<'a> {
    /// The project's own place.
    Place,
    /// A copy that belongs to the same owner as the place.
    OwnCopy(&'a str),
    /// A copy of somebody else. It has no name any more if it was removed.
    OthersCopy(Option<&'a str>),
}

const PLACE: &str = "place";
const OWN_COPY: &str = "own_copy";
const OTHERS_COPY: &str = "others_copy";

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ReviewView {
    pub host: String,
    pub scope: String,
    pub name: String,
    pub version: String,
    pub base: String,
    pub read_at: i64,
    pub author: Option<String>,
    pub whose: CopyOf,
    /// The names of the checks that run its code.
    pub checks: Vec<String>,
    /// The task that reviewed the same pull request before.
    pub follows: Option<String>,
}

/// [`Whose`], as it is stored.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum CopyOf {
    Place,
    OwnCopy(String),
    OthersCopy(Option<String>),
}

/// The newest review of a pull request so far.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct EarlierReview {
    pub task: String,
    pub title: String,
    pub version: String,
    pub following: bool,
}

/// A check of a stranger's code never opens this computer's own network, because it could reach
/// other local programs there.
pub fn can_run_on_others(check: &ProjectCheck) -> bool {
    !check.loopback
}

impl Store {
    /// The owner's one tap for a review: the task, the approval of exactly this design, which
    /// checks run, and the first worker, all of it or nothing. `sent` is all that the client sent.
    /// `new` can only be missing for a tap that comes again.
    ///
    /// The publication and the plan of `order` do not matter, because both begin here.
    pub async fn create_review(
        &self,
        tap: Tap<'_>,
        project: &str,
        sent: &str,
        new: Option<(NewTask<'_>, NewReview<'_>)>,
        order: Order<'_>,
    ) -> Result<Tapped<(String, Handed)>> {
        let space = tap.space;
        let what = json(&("review", project, order.account, sent));
        let what = order.asks.with(with_pause(what, order.pause));
        let mut tx = self.write().await?;
        if let Some(earlier) = tap
            .earlier(&mut tx, &what, Touches::Project(project))
            .await?
        {
            return Ok(earlier.into());
        }
        let Some((task, review)) = new else {
            return Ok(Refusal::Outdated.into());
        };
        // It only reads, and nothing builds on what a stranger wrote.
        let [phase] = task.phases else {
            return Ok(Refusal::Missing.into());
        };
        let present: Option<String> =
            sqlx::query_scalar("SELECT checks FROM projects WHERE space=? AND id=?")
                .bind(space)
                .bind(project)
                .fetch_optional(&mut *tx)
                .await?;
        let Some(present) = present.filter(|_| phase.read_only && task.project == project) else {
            return Ok(Refusal::Missing.into());
        };
        let mut checks: Vec<ProjectCheck> = from_json(&present)?;
        checks.retain(can_run_on_others);
        if review.checks.is_empty() {
            checks.clear();
        } else if checks != review.checks {
            return Ok(Refusal::Outdated.into());
        }
        let earlier = newest(
            &mut tx,
            space,
            project,
            review.host,
            review.scope,
            review.name,
        );
        let earlier = earlier.await?;
        if let Some(one) = &earlier
            && one.following
            && (one.version == review.version || review.follow.is_some())
        {
            return Ok(Refusal::Outdated.into());
        }
        let follows = earlier.map(|one| one.task);
        let (id, phases) = insert(&mut tx, space, tap.owner, task).await?;
        let (whose, copy) = match review.whose {
            Whose::Place => (PLACE, None),
            Whose::OwnCopy(name) => (OWN_COPY, Some(name)),
            Whose::OthersCopy(name) => (OTHERS_COPY, name),
        };
        sqlx::query(
            "INSERT INTO reviews(space,task,host,scope,name,version,base,read_at,author,whose,
            copy,follows) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
        )
        .bind(space)
        .bind(&id)
        .bind(review.host)
        .bind(review.scope)
        .bind(review.name)
        .bind(review.version)
        .bind(review.base)
        .bind(review.read_at)
        .bind(review.author)
        .bind(whose)
        .bind(copy)
        .bind(follows)
        .execute(&mut *tx)
        .await?;
        if let Some(follow) = review.follow
            && (follow.first.version != review.version
                || !crate::follows::begin(&mut tx, space, project, &id, follow).await?)
        {
            return Ok(Refusal::Outdated.into());
        }
        // Always a list of its own, so that no later change of the project's reaches it.
        sqlx::query("INSERT INTO task_checks(space,task,checks) VALUES (?,?,?)")
            .bind(space)
            .bind(&id)
            .bind(json(&checks))
            .execute(&mut *tx)
            .await?;
        publish(&mut tx, tap, &id, 1, 1, &[]).await?;
        let plan: i64 = sqlx::query_scalar("SELECT version FROM plans WHERE space=? AND task=?")
            .bind(space)
            .bind(&id)
            .fetch_one(&mut *tx)
            .await?;
        let order = Order {
            publication: 1,
            plan,
            ..order
        };
        if !knew_the_pause(&mut tx, space, &phases[0], order.pause).await? {
            return Ok(Refusal::Outdated.into());
        }
        let by = Trigger::OwnerRequest;
        let first = first_worker(&mut tx, space, &phases[0], review.version, &order, by).await?;
        let handed = match first {
            Ok((handed, _)) => handed,
            Err(refusal) => return Ok(refusal.into()),
        };
        tap.record(&mut tx, &what, &id, Some(project)).await?;
        tx.commit().await?;
        Ok(Tapped::Done((id, handed)))
    }

    /// The newest review of this pull request in a project, whatever commit it was about.
    pub async fn newest_review(
        &self,
        space: &str,
        project: &str,
        (host, scope, name): (&str, &str, &str),
    ) -> Result<Option<EarlierReview>> {
        let mut tx = self.0.acquire().await?;
        newest(&mut tx, space, project, host, scope, name).await
    }

    /// The tasks that review somebody else's copy. What their workers say can be that person's words.
    pub async fn reviews_for_strangers(&self, space: &str) -> Result<Vec<String>> {
        sqlx::query_scalar("SELECT task FROM reviews WHERE space=? AND whose=?")
            .bind(space)
            .bind(OTHERS_COPY)
            .fetch_all(&self.0)
            .await
    }

    /// The tasks with the pull request's own title in theirs. That of somebody else's copy has only
    /// its number.
    pub async fn titled_by_others(&self, space: &str) -> Result<Vec<String>> {
        sqlx::query_scalar("SELECT task FROM reviews WHERE space=? AND whose<>?")
            .bind(space)
            .bind(OTHERS_COPY)
            .fetch_all(&self.0)
            .await
    }
}

/// Whether this question comes from a review of somebody else's copy. No Lead may read it, whatever
/// its account is now, because that can change later.
pub(crate) async fn asks_for_stranger(
    tx: &mut SqliteConnection,
    space: &str,
    request: &str,
) -> Result<bool> {
    sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM requests r JOIN reviews v USING(space,task)
        WHERE space=? AND r.id=? AND v.whose=?)",
    )
    .bind(space)
    .bind(request)
    .bind(OTHERS_COPY)
    .fetch_one(tx)
    .await
}

/// Whether this task reviews a pull request, whoever opened that. Only the owner accepts its result.
pub(crate) async fn is_of_pull_request(
    tx: &mut SqliteConnection,
    space: &str,
    task: &str,
) -> Result<bool> {
    sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM reviews WHERE space=? AND task=?)")
        .bind(space)
        .bind(task)
        .fetch_one(tx)
        .await
}

async fn newest(
    tx: &mut SqliteConnection,
    space: &str,
    project: &str,
    host: &str,
    scope: &str,
    name: &str,
) -> Result<Option<EarlierReview>> {
    let found: Option<(String, String, String, bool)> = sqlx::query_as(
        "SELECT t.id, t.title, v.version, EXISTS (SELECT 1 FROM task_follows f
            WHERE f.space=v.space AND f.task=v.task AND f.ended IS NULL) AS following FROM reviews v JOIN tasks t
            ON t.space=v.space AND t.id=v.task
        WHERE v.space=? AND t.project=? AND lower(v.host)=lower(?) AND lower(v.scope)=lower(?)
        AND v.name=? ORDER BY following DESC, v.rowid DESC LIMIT 1",
    )
    .bind(space)
    .bind(project)
    .bind(host)
    .bind(scope)
    .bind(name)
    .fetch_optional(tx)
    .await?;
    Ok(
        found.map(|(task, title, version, following)| EarlierReview {
            following,
            task,
            title,
            version,
        }),
    )
}

pub(crate) async fn review(
    tx: &mut SqliteConnection,
    space: &str,
    task: &str,
) -> Result<Option<ReviewView>> {
    let row = sqlx::query(
        "SELECT v.*, k.checks FROM reviews v JOIN task_checks k USING(space,task)
        WHERE space=? AND task=?",
    )
    .bind(space)
    .bind(task)
    .fetch_optional(tx)
    .await?;
    let Some(row) = row else { return Ok(None) };
    let checks: Vec<ProjectCheck> = from_json(row.try_get("checks")?)?;
    let copy: Option<String> = row.try_get("copy")?;
    let whose: &str = row.try_get("whose")?;
    Ok(Some(ReviewView {
        host: row.try_get("host")?,
        scope: row.try_get("scope")?,
        name: row.try_get("name")?,
        version: row.try_get("version")?,
        base: row.try_get("base")?,
        read_at: row.try_get("read_at")?,
        author: row.try_get("author")?,
        whose: match (whose, copy) {
            (PLACE, _) => CopyOf::Place,
            (OWN_COPY, Some(name)) => CopyOf::OwnCopy(name),
            (_, name) => CopyOf::OthersCopy(name),
        },
        checks: checks.into_iter().map(|check| check.name).collect(),
        follows: row.try_get("follows")?,
    }))
}
