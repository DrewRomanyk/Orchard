//! Actions that only ask for something outside, and what became of each. See
//! [`orchard_core::request`]. What a look says about one, its news and its next try are one step.

use std::collections::BTreeSet;

use orchard_core::{
    artifact::{FAILED, Followed, HAPPENED, How, Look, NO_ANSWER, OF_REQUESTS},
    delivery::NEWS,
    effective::{Again, Later, PartState},
    request::{Last, Request, Seen, State, Unmet, Why, after, next_try},
};
use serde::{Deserialize, Serialize};
use sqlx::{Result, Row, SqliteConnection, sqlite::SqliteRow};

use crate::{
    Store,
    action_rules::{RuleView, StoredTest, conditions, rules_by_itself, tests},
    artifact_actions::{ActionState, ActionWords},
    artifact_links::{hand_on, open_links},
    artifacts::OfKind,
    values::{from_json, json},
};

const MINUTE: i64 = 60_000;

/// How to tell what became of an action, once its program did its part.
#[derive(Clone, Debug, PartialEq)]
pub struct ComesLater {
    pub later: Later,
    /// It changes the whole, such as a merge, so no later commit may come in between.
    pub holds: bool,
}

/// Why Orchard does not ask again by itself.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Stopped {
    /// Another version is there, and what was asked for counts anew.
    NewVersion,
    /// Another try would fail as well.
    Real,
    /// A condition of the rule does not hold any more.
    Condition,
    NoRule,
    LastTry,
    /// What the action does is something else than at the yes.
    Kind,
    /// The artifact is somewhere else than at the yes.
    Place,
    /// The rule is another one, or is over.
    Rule,
    /// The owner said how it went.
    Settled,
}

impl Stopped {
    const ALL: [Self; 9] = [
        Self::NewVersion,
        Self::Real,
        Self::Condition,
        Self::NoRule,
        Self::LastTry,
        Self::Kind,
        Self::Place,
        Self::Rule,
        Self::Settled,
    ];

    pub fn name(self) -> &'static str {
        match self {
            Self::NewVersion => "new_version",
            Self::Real => "real",
            Self::Condition => "condition",
            Self::NoRule => "no_rule",
            Self::LastTry => "last_try",
            Self::Kind => "kind",
            Self::Place => "place",
            Self::Rule => "rule",
            Self::Settled => "settled",
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AskedView {
    /// `None` until its program said that it asked.
    pub state: Option<State>,
    /// The part that tells how it went.
    pub part: Option<String>,
    /// Other parts of it that failed.
    pub also: Vec<String>,
    pub outcome: Option<String>,
    pub link: Option<String>,
    pub why: Option<Why>,
    pub stopped: Option<Stopped>,
    pub asked_at: Option<i64>,
    pub until: Option<i64>,
    pub ended_at: Option<i64>,
    pub next_at: Option<i64>,
    /// The owner began to count anew with it.
    pub new_count: bool,
    /// There is a newer one for the same action here.
    pub replaced: bool,
}

/// What a news about a request says. Only its link is from others.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct AskedNews {
    pub action: String,
    /// Its name, and the title at that time.
    pub name: String,
    pub title: String,
    pub state: String,
    /// `real`, `flaky`, `unknown`, `last_try` or `waits` for one that failed.
    pub why: Option<String>,
    pub part: Option<String>,
    pub also: Vec<String>,
    pub outcome: Option<String>,
    /// The version that it was asked for, if another one is there now.
    pub asked_for: Option<String>,
}

/// What nobody may ask for now.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Held {
    /// A run that nobody asked for through Orchard, with its link.
    AtWork(Option<String>),
    /// Nobody knows which runs there are, so an old one would count for this request.
    Unknown,
    /// A later commit is on its way there.
    Sending,
}

#[derive(Serialize, Deserialize)]
struct StoredLater {
    part: Option<String>,
    also: Vec<String>,
    happened: Vec<(String, StoredTest)>,
    instead: Vec<(String, StoredTest)>,
    failed: Vec<(String, StoredTest)>,
    minutes: u32,
    flaky: Vec<String>,
    real: Vec<String>,
}

fn stored(later: &Later) -> String {
    json(&StoredLater {
        part: later.part.clone(),
        also: later.also.clone(),
        happened: tests(&later.happened),
        instead: tests(&later.instead),
        failed: tests(&later.failed),
        minutes: later.minutes,
        flaky: later.flaky.clone(),
        real: later.real.clone(),
    })
}

fn later(text: &str) -> Result<Later> {
    let stored: StoredLater = from_json(text)?;
    Ok(Later {
        part: stored.part,
        also: stored.also,
        happened: conditions(stored.happened)?,
        instead: conditions(stored.instead)?,
        failed: conditions(stored.failed)?,
        minutes: stored.minutes,
        flaky: stored.flaky,
        real: stored.real,
    })
}

/// What let a request happen. A next try needs the same.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct Bound {
    /// What the action was here, see [`crate::CanAct::digest`].
    action: Option<String>,
    /// Where the artifact was, if nobody had to doubt it.
    place: Option<String>,
    /// The rule that lets it happen by itself.
    rule: Option<BoundRule>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
struct BoundRule {
    project: String,
    number: i64,
    /// All of what an override says has the number 0, so its words tell one from another.
    says: String,
    tries: u32,
    minutes: u32,
}

impl Bound {
    pub async fn to(
        tx: &mut SqliteConnection,
        (space, artifact, action): Here<'_>,
        kind: &OfKind,
        rule: Option<&RuleView>,
    ) -> Result<Self> {
        let place = sqlx::query_scalar(
            "SELECT iif(place_before IS NULL,lower(place),NULL) FROM artifacts
            WHERE space=? AND id=?",
        );
        let place = place.bind(space).bind(artifact).fetch_one(tx).await?;
        Ok(Self {
            action: kind.acts.get(action).map(|act| act.digest.clone()),
            place,
            rule: rule.map(BoundRule::from),
        })
    }
}

impl From<&RuleView> for BoundRule {
    fn from(rule: &RuleView) -> Self {
        let Again { tries, minutes } = rule.choice.again.unwrap_or_default();
        Self {
            project: rule.project.clone(),
            number: rule.number,
            says: rule.says.clone(),
            tries,
            minutes,
        }
    }
}

#[derive(Serialize, Deserialize)]
struct StoredPart {
    name: String,
    version: String,
    run: String,
    state: String,
    outcome: Option<String>,
    link: Option<String>,
}

#[derive(Default, Serialize, Deserialize)]
struct StoredParts {
    asked: Vec<(String, String)>,
    runs: Vec<StoredPart>,
}

pub(crate) fn parts_json(parts: Option<&Followed>) -> Option<String> {
    let Followed { asked, runs } = parts?;
    let runs = runs.iter().cloned().map(|part| StoredPart {
        name: part.name,
        version: part.version,
        run: part.run,
        state: part.state.name().into(),
        outcome: part.outcome,
        link: part.link,
    });
    Some(json(&StoredParts {
        asked: asked.clone(),
        runs: runs.collect(),
    }))
}

/// What the last look said about parts, if nobody has to doubt it.
async fn parts(tx: &mut SqliteConnection, space: &str, artifact: &str) -> Result<StoredParts> {
    let text: Option<String> =
        sqlx::query_scalar("SELECT parts FROM artifacts WHERE space=? AND id=? AND why IS NULL")
            .bind(space)
            .bind(artifact)
            .fetch_optional(tx)
            .await?
            .flatten();
    text.map_or(Ok(StoredParts::default()), |text| from_json(&text))
}

/// The run of a part that did not end, whatever version it is about.
pub(crate) async fn at_work(
    tx: &mut SqliteConnection,
    space: &str,
    artifact: &str,
    part: &str,
) -> Result<Option<Option<String>>> {
    let runs = parts(tx, space, artifact).await?.runs.into_iter();
    let mut runs = runs.filter(|run| run.name == part);
    let runs = runs.find(|run| run.state == PartState::Running.name());
    Ok(runs.map(|run| run.link))
}

pub(crate) async fn held(
    tx: &mut SqliteConnection,
    space: &str,
    artifact: &str,
    outcome: &ComesLater,
) -> Result<Option<Held>> {
    let sending: bool = sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM sendings s JOIN artifacts a ON a.space=s.space
            WHERE a.space=? AND a.id=? AND s.state='sending' AND s.onto IS NOT NULL
            AND lower(a.link)=lower('https://'||s.host||'/'||s.repository||'/pull/'||s.onto))",
    )
    .bind(space)
    .bind(artifact)
    .fetch_one(&mut *tx)
    .await?;
    if sending {
        return Ok(Some(Held::Sending));
    }
    let Some(part) = &outcome.later.part else {
        return Ok(None);
    };
    if let Some(link) = at_work(tx, space, artifact, part).await? {
        return Ok(Some(Held::AtWork(link)));
    }
    let version: String =
        sqlx::query_scalar("SELECT version FROM artifacts WHERE space=? AND id=?")
            .bind(space)
            .bind(artifact)
            .fetch_one(&mut *tx)
            .await?;
    let asked = parts(tx, space, artifact).await?.asked;
    Ok((!asked.contains(&(part.clone(), version))).then_some(Held::Unknown))
}

/// Whether a request is open that a later commit to this pull request would come in between of.
pub(crate) async fn holds(
    tx: &mut SqliteConnection,
    space: &str,
    (host, repository, number): (&str, &str, i64),
) -> Result<bool> {
    sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM action_requests r
            JOIN artifacts a ON a.space=r.space AND a.id=r.artifact
            WHERE r.space=? AND r.holds=1 AND r.replaced=0
            AND r.state IN ('sending','asked','running','no_answer')
            AND lower(a.link)=lower('https://'||?||'/'||?||'/pull/'||?))",
    )
    .bind(space)
    .bind(host)
    .bind(repository)
    .bind(number)
    .fetch_one(tx)
    .await
}

/// In the step that lets the program of this action start, so that no crash loses which runs were
/// there before.
pub(crate) async fn begin(
    tx: &mut SqliteConnection,
    space: &str,
    action: &str,
    outcome: &ComesLater,
    bound: &Bound,
    by_owner: bool,
) -> Result<()> {
    let (artifact, name, version): (String, String, String) = sqlx::query_as(
        "SELECT artifact, action, version FROM artifact_actions WHERE space=? AND id=?",
    )
    .bind(space)
    .bind(action)
    .fetch_one(&mut *tx)
    .await?;
    let seen = parts(tx, space, &artifact).await?.runs.into_iter();
    let seen: BTreeSet<_> = seen.map(|run| (run.name, run.run)).collect();
    // Orchard would not have gone on by itself, so this tap begins to count.
    let anew: Option<bool> = sqlx::query_scalar(
        "UPDATE action_requests SET replaced=1, next_at=NULL
        WHERE space=? AND artifact=? AND name=? AND replaced=0
        RETURNING version=? AND (stopped IS NOT NULL OR state='no_answer')",
    )
    .bind(space)
    .bind(&artifact)
    .bind(&name)
    .bind(&version)
    .fetch_optional(&mut *tx)
    .await?;
    sqlx::query(
        "INSERT INTO action_requests(space,action,artifact,name,version,later,holds,seen,state,bound,
            new_count)
        VALUES (?,?,?,?,?,?,?,?,'sending',?,?)",
    )
    .bind(space)
    .bind(action)
    .bind(artifact)
    .bind(name)
    .bind(version)
    .bind(stored(&outcome.later))
    .bind(outcome.holds)
    .bind(json(&seen))
    .bind(json(bound))
    .bind(by_owner && anew == Some(true))
    .execute(tx)
    .await?;
    Ok(())
}

/// The space, the artifact and the name of the action.
type Here<'a> = (&'a str, &'a str, &'a str);

/// All asks for this version since the count began.
async fn tries(tx: &mut SqliteConnection, here: Here<'_>, version: &str) -> Result<u32> {
    let (space, artifact, name) = here;
    sqlx::query_scalar(
        "WITH here AS (SELECT rowid AS n, new_count FROM action_requests
            WHERE space=? AND artifact=? AND name=? AND version=?)
        SELECT count(*) FROM here
        WHERE n>=coalesce((SELECT max(n) FROM here WHERE new_count=1),0)",
    )
    .bind(space)
    .bind(artifact)
    .bind(name)
    .bind(version)
    .fetch_one(tx)
    .await
}

pub(crate) async fn last(
    tx: &mut SqliteConnection,
    here: Here<'_>,
    version: &str,
    bound: &Bound,
    now: i64,
) -> Result<Option<Last>> {
    let (space, artifact, name) = here;
    let row: Option<(String, String, Option<i64>, String)> = sqlx::query_as(
        "SELECT state, version, next_at, bound FROM action_requests
        WHERE space=? AND artifact=? AND name=? AND replaced=0",
    )
    .bind(space)
    .bind(artifact)
    .bind(name)
    .fetch_optional(&mut *tx)
    .await?;
    let Some((state, asked_for, next_at, was)) = row else {
        return Ok(None);
    };
    let next_at = next_at.filter(|_| from_json(&was).is_ok_and(|was: Bound| was == *bound));
    Ok(Some(Last {
        failed: state == State::Failed.name(),
        same_version: asked_for == version,
        tries: tries(tx, here, version).await?,
        next_in: next_at.map(|at| (at - now).max(0)),
    }))
}

/// One request as it is stored.
struct Stored {
    action: String,
    name: String,
    version: String,
    later: Later,
    seen: BTreeSet<(String, String)>,
    state: Option<State>,
    why: Option<Why>,
    part_run: (Option<String>, Option<String>, Option<String>),
    also: Vec<String>,
    bound: Bound,
    until: Option<i64>,
    ended_at: Option<i64>,
    next_at: Option<i64>,
}

fn state(name: &str) -> Option<State> {
    State::ALL.into_iter().find(|one| one.name() == name)
}

fn why(name: &str) -> Option<Why> {
    Why::ALL.into_iter().find(|one| one.name() == name)
}

fn read(row: &SqliteRow) -> Result<Stored> {
    Ok(Stored {
        action: row.try_get("action")?,
        name: row.try_get("name")?,
        version: row.try_get("version")?,
        later: later(row.try_get("later")?)?,
        seen: from_json(row.try_get("seen")?)?,
        state: state(row.try_get("state")?),
        why: row.try_get::<Option<&str>, _>("why")?.and_then(why),
        part_run: (
            row.try_get("run")?,
            row.try_get("outcome")?,
            row.try_get("link")?,
        ),
        also: from_json(row.try_get("also")?)?,
        bound: from_json(row.try_get("bound")?)?,
        until: row.try_get("until")?,
        ended_at: row.try_get("ended_at")?,
        next_at: row.try_get("next_at")?,
    })
}

/// The newest one of each action, unless the owner said how it went.
async fn newest(
    tx: &mut SqliteConnection,
    space: &str,
    artifact: &str,
    action: Option<&str>,
) -> Result<Vec<Stored>> {
    let rows = sqlx::query(
        "SELECT * FROM action_requests WHERE space=?1 AND artifact=?2 AND (?3 IS NULL OR action=?3)
        AND replaced=0 AND stopped IS NOT 'settled' ORDER BY rowid",
    )
    .bind(space)
    .bind(artifact)
    .bind(action)
    .fetch_all(tx)
    .await?;
    rows.iter().map(read).collect()
}

/// What a look says about what was asked for here. It is part of the step that keeps the look.
pub(crate) async fn read_on(
    tx: &mut SqliteConnection,
    (space, artifact): (&str, &str),
    kind: &OfKind,
    look: &Look,
    began: i64,
    now: i64,
) -> Result<()> {
    for mut one in newest(tx, space, artifact, None).await? {
        let (Some(was), here) = (one.state, (space, artifact)) else {
            continue;
        };
        if was == State::Happened {
            continue;
        }
        let request = Request {
            later: &one.later,
            version: &one.version,
            seen: &one.seen,
            until: one.until.unwrap_or(i64::MAX),
            was,
        };
        let seen = Seen {
            reading: &look.reading,
            fields: &kind.fields,
            parts: look.parts.as_ref().map(|parts| &*parts.runs),
            began,
        };
        let after = after(&request, &seen);
        let version = &*look.reading.version;
        if was == State::Failed {
            match after.state {
                // Its source refused this one, so somebody else did it.
                State::Happened if one.until.is_none() => {
                    stop(tx, space, &one.action, Stopped::Settled).await?;
                    continue;
                }
                State::Happened => {}
                _ if one.next_at.is_none() => continue,
                _ => {
                    let next = next(tx, here, &one, Some(kind), version).await?;
                    if let Err(stopped) = next {
                        stop(tx, space, &one.action, stopped).await?;
                        tell_failed(tx, here, &one, stopped, now).await?;
                    }
                    continue;
                }
            }
        }
        let run = after.run.map(|run| (Some(run.run), run.outcome, run.link));
        let run = run.unwrap_or_default();
        if after.state == was
            && after.why == one.why
            && run == one.part_run
            && after.also == one.also
        {
            continue;
        }
        let ends = after.state != was && !matches!(after.state, State::Asked | State::Running);
        sqlx::query(
            "UPDATE action_requests SET state=?, why=?, run=?, outcome=?, link=?, also=?,
            ended_at=iif(?,?,ended_at), next_at=NULL, stopped=NULL WHERE space=? AND action=?",
        )
        .bind(after.state.name())
        .bind(after.why.map(Why::name))
        .bind(&run.0)
        .bind(&run.1)
        .bind(&run.2)
        .bind(json(&after.also))
        .bind(ends)
        .bind(now)
        .bind(space)
        .bind(&one.action)
        .execute(&mut *tx)
        .await?;
        one.state = Some(after.state);
        one.why = after.why;
        one.part_run = run;
        one.also = after.also;
        if !ends {
            continue;
        }
        one.ended_at = Some(now);
        match after.state {
            State::Failed => failed(tx, here, &one, Some(kind), version, now).await?,
            State::Happened => {
                // What is different now came of it, so it is no reason to ask again.
                sqlx::query("UPDATE rule_grounds SET settled=0 WHERE space=? AND last=?")
                    .bind(space)
                    .bind(&one.action)
                    .execute(&mut *tx)
                    .await?;
                sqlx::query("UPDATE artifact_actions SET after=? WHERE space=? AND id=?")
                    .bind(version)
                    .bind(space)
                    .bind(&one.action)
                    .execute(&mut *tx)
                    .await?;
                tell(tx, here, &one, HAPPENED, None, now).await?;
            }
            _ => tell(tx, here, &one, NO_ANSWER, one.why.map(Why::name), now).await?,
        }
    }
    Ok(())
}

/// The program of the kind answered, or its trace did after a crash. Without a request the action is
/// as it says.
pub(crate) async fn answered(
    tx: &mut SqliteConnection,
    space: &str,
    action: &str,
    end: ActionState,
    now: i64,
) -> Result<()> {
    match end {
        // It did it at once, so there is nothing to follow.
        ActionState::Did => {
            sqlx::query("DELETE FROM action_requests WHERE space=? AND action=?")
                .bind(space)
                .bind(action)
                .execute(tx)
                .await?;
        }
        ActionState::Asked => {
            let row = sqlx::query(
                "SELECT r.later, x.decided_at FROM action_requests r
                JOIN artifact_actions x ON x.space=r.space AND x.id=r.action
                WHERE r.space=? AND r.action=?",
            )
            .bind(space)
            .bind(action)
            .fetch_optional(&mut *tx)
            .await?;
            let Some(row) = row else { return Ok(()) };
            let minutes = later(row.try_get("later")?)?.minutes;
            let at: i64 = row.try_get("decided_at")?;
            sqlx::query(
                "UPDATE action_requests SET state='asked', asked_at=?, until=?
                WHERE space=? AND action=? AND state='sending'",
            )
            .bind(at)
            .bind(at + i64::from(minutes) * MINUTE)
            .bind(space)
            .bind(action)
            .execute(tx)
            .await?;
        }
        ActionState::Refused | ActionState::DidNot => {
            let place: Option<(String, String)> = sqlx::query_as(
                "UPDATE action_requests SET state='failed', why='unknown', ended_at=?1
                WHERE space=?2 AND action=?3 AND state='sending'
                RETURNING artifact, (SELECT a.version FROM artifacts a
                    WHERE a.space=?2 AND a.id=artifact)",
            )
            .bind(now)
            .bind(space)
            .bind(action)
            .fetch_optional(&mut *tx)
            .await?;
            let Some((artifact, version)) = place else {
                return Ok(());
            };
            for one in newest(tx, space, &artifact, Some(action)).await? {
                failed(tx, (space, &artifact), &one, None, &version, now).await?;
            }
        }
        _ => {}
    }
    Ok(())
}

/// The owner says how it went, or that it stays as it is.
pub(crate) async fn settle(
    tx: &mut SqliteConnection,
    space: &str,
    action: &str,
    happened: bool,
    now: i64,
) -> Result<bool> {
    let done = sqlx::query(
        "UPDATE action_requests SET state=iif(?1,'happened','failed'), next_at=NULL,
            stopped=iif(?1,NULL,'settled'), why=iif(?1,NULL,coalesce(why,'unknown')),
            asked_at=coalesce(asked_at,?2), until=coalesce(until,?2), ended_at=coalesce(ended_at,?2)
        WHERE space=?3 AND action=?4 AND replaced=0
        AND (state IN ('sending','no_answer') OR state='failed' AND stopped='last_try')",
    )
    .bind(happened)
    .bind(now)
    .bind(space)
    .bind(action)
    .execute(tx)
    .await?;
    Ok(done.rows_affected() == 1)
}

async fn stop(
    tx: &mut SqliteConnection,
    space: &str,
    action: &str,
    stopped: Stopped,
) -> Result<()> {
    sqlx::query("UPDATE action_requests SET next_at=NULL, stopped=? WHERE space=? AND action=?")
        .bind(stopped.name())
        .bind(space)
        .bind(action)
        .execute(tx)
        .await?;
    Ok(())
}

/// It failed just now. Orchard asks again after a while, or says why not.
async fn failed(
    tx: &mut SqliteConnection,
    here: (&str, &str),
    one: &Stored,
    kind: Option<&OfKind>,
    version: &str,
    now: i64,
) -> Result<()> {
    match next(tx, here, one, kind, version).await? {
        Ok(at) => {
            sqlx::query("UPDATE action_requests SET next_at=? WHERE space=? AND action=?")
                .bind(at)
                .bind(here.0)
                .bind(&one.action)
                .execute(tx)
                .await?;
            Ok(())
        }
        Err(stopped) => {
            stop(tx, here.0, &one.action, stopped).await?;
            tell_failed(tx, here, one, stopped, now).await
        }
    }
}

async fn next(
    tx: &mut SqliteConnection,
    (space, artifact): (&str, &str),
    one: &Stored,
    kind: Option<&OfKind>,
    version: &str,
) -> Result<std::result::Result<i64, Stopped>> {
    if version != one.version {
        return Ok(Err(Stopped::NewVersion));
    }
    if one.why == Some(Why::Real) {
        return Ok(Err(Stopped::Real));
    }
    let Some(bound) = &one.bound.rule else {
        return Ok(Err(Stopped::NoRule));
    };
    // Without the kind the next look finds out whether something else counts now.
    if let Some(kind) = kind {
        let here = (space, artifact, &*one.name);
        let now = Bound::to(tx, here, kind, None).await?;
        if now.place != one.bound.place {
            return Ok(Err(Stopped::Place));
        }
        if now.action != one.bound.action {
            return Ok(Err(Stopped::Kind));
        }
        let rules = rules_by_itself(tx, here, kind).await?;
        if !rules.iter().any(|rule| BoundRule::from(rule) == *bound) {
            return Ok(Err(Stopped::Rule));
        }
    }
    let again = Again {
        tries: bound.tries,
        minutes: bound.minutes,
    };
    let tries = tries(tx, (space, artifact, &one.name), version).await?;
    let ended = one.ended_at.unwrap_or_default();
    Ok(next_try(again, tries, ended).ok_or(Stopped::LastTry))
}

/// The next try is due, and a condition of its rule does not hold.
pub(crate) async fn cannot_ask(
    tx: &mut SqliteConnection,
    (space, artifact, name): Here<'_>,
    unmet: Unmet,
    now: i64,
) -> Result<()> {
    let all = newest(tx, space, artifact, None).await?;
    let Some(one) = all.iter().find(|one| one.name == name) else {
        return Ok(());
    };
    let here = (space, artifact);
    if unmet == Unmet::Real {
        stop(tx, space, &one.action, Stopped::Condition).await?;
        return tell_failed(tx, here, one, Stopped::Condition, now).await;
    }
    let patience = i64::from(one.later.minutes) * MINUTE;
    if one.next_at.is_none_or(|at| now < at + patience) {
        return Ok(());
    }
    let first =
        sqlx::query("UPDATE action_requests SET told=1 WHERE space=? AND action=? AND told=0")
            .bind(space)
            .bind(&one.action)
            .execute(&mut *tx)
            .await?;
    if first.rows_affected() == 1 {
        tell(tx, here, one, FAILED, Some("waits"), now).await?;
    }
    Ok(())
}

async fn tell_failed(
    tx: &mut SqliteConnection,
    here: (&str, &str),
    one: &Stored,
    stopped: Stopped,
    now: i64,
) -> Result<()> {
    let by_rule = one.bound.rule.is_some();
    let why = match stopped {
        // The rule goes on with what is there now.
        Stopped::NewVersion if by_rule => return Ok(()),
        // Whoever asked got this answer at once.
        Stopped::NoRule if one.until.is_none() => return Ok(()),
        Stopped::Settled => return Ok(()),
        Stopped::Real | Stopped::Condition => Some("real"),
        Stopped::LastTry => Some("last_try"),
        _ => one.why.map(Why::name),
    };
    tell(tx, here, one, FAILED, why, now).await
}

/// Nothing in it is a word of others but the link, and the news says that apart.
async fn tell(
    tx: &mut SqliteConnection,
    (space, artifact): (&str, &str),
    one: &Stored,
    event: &str,
    why: Option<&str>,
    now: i64,
) -> Result<()> {
    let mut all = OF_REQUESTS.into_iter();
    let (_, says) = all
        .find(|(name, _)| *name == event)
        .expect("it is one of them");
    let (version, words): (String, String) = sqlx::query_as(
        "SELECT a.version, x.words FROM artifacts a JOIN artifact_actions x
            ON x.space=a.space AND x.artifact=a.id WHERE a.space=? AND a.id=? AND x.id=?",
    )
    .bind(space)
    .bind(artifact)
    .bind(&one.action)
    .fetch_one(&mut *tx)
    .await?;
    let words: ActionWords = from_json(&words)?;
    let (_, outcome, link) = &one.part_run;
    let request = json(&AskedNews {
        action: one.action.clone(),
        name: one.name.clone(),
        title: words.title,
        state: one.state.map_or("sending", State::name).into(),
        why: why.map(Into::into),
        part: one.later.part.clone(),
        also: one.also.clone(),
        outcome: outcome.clone(),
        asked_for: (version != one.version).then(|| one.version.clone()),
    });
    let seq: i64 = sqlx::query_scalar(
        "INSERT INTO events(space,connection,delivery,artifact,kind,revision,key,value,required,
            author)
        SELECT space, kind, ?1, id, ?2, version, ?3, '', 1, '' FROM artifacts
        WHERE space=?4 AND id=?5 RETURNING seq",
    )
    .bind(format!("{} {event} {now}", one.action))
    .bind(NEWS)
    .bind(event)
    .bind(space)
    .bind(artifact)
    .fetch_one(&mut *tx)
    .await?;
    sqlx::query(
        "INSERT INTO artifact_news(space,seq,artifact,event,says,reading,version,at,closed,edited,
            older,request,link)
        SELECT space, ?, id, ?, ?, reading, version, ?, 1, 0, 0, ?, ? FROM artifacts
        WHERE space=? AND id=?",
    )
    .bind(seq)
    .bind(event)
    .bind(says)
    .bind(now)
    .bind(request)
    .bind(link)
    .bind(space)
    .bind(artifact)
    .execute(&mut *tx)
    .await?;
    let suggests = How::of_own(event).unwrap_or(How::Batch);
    for link in open_links(tx, space, artifact).await? {
        let how = match link.awaits(event) {
            true => How::Wake,
            false => link.how(event).unwrap_or(suggests),
        };
        if how != How::Observe {
            hand_on(tx, space, &link, seq, true, how == How::Wake).await?;
        }
    }
    Ok(())
}

/// Of the row of an action, if it has one. Its columns begin with `r_`.
pub(crate) fn view(row: &SqliteRow) -> Result<Option<AskedView>> {
    let Some(is) = row.try_get::<Option<&str>, _>("r_state")? else {
        return Ok(None);
    };
    let stopped: Option<&str> = row.try_get("r_stopped")?;
    let mut all = Stopped::ALL.into_iter();
    Ok(Some(AskedView {
        state: state(is),
        part: later(row.try_get("r_later")?)?.part,
        also: from_json(row.try_get("r_also")?)?,
        outcome: row.try_get("r_outcome")?,
        link: row.try_get("r_link")?,
        why: row.try_get::<Option<&str>, _>("r_why")?.and_then(why),
        stopped: all.find(|one| Some(one.name()) == stopped),
        asked_at: row.try_get("r_asked_at")?,
        until: row.try_get("r_until")?,
        ended_at: row.try_get("r_ended_at")?,
        next_at: row.try_get("r_next_at")?,
        new_count: row.try_get("r_new_count")?,
        replaced: row.try_get("r_replaced")?,
    }))
}

/// What [`view`] reads.
pub(crate) const COLUMNS: &str = "r.state AS r_state, r.later AS r_later, r.also AS r_also,
    r.outcome AS r_outcome, r.link AS r_link, r.why AS r_why, r.stopped AS r_stopped,
    r.asked_at AS r_asked_at, r.until AS r_until, r.ended_at AS r_ended_at, r.next_at AS r_next_at,
    r.new_count AS r_new_count, r.replaced AS r_replaced";

/// The parts that a look has to ask about because of what was asked for.
#[derive(Clone, Debug, PartialEq)]
pub struct ToFollow {
    pub outcome: ComesLater,
    pub version: String,
}

impl Store {
    pub async fn to_follow(&self, space: &str, artifact: &str) -> Result<Vec<ToFollow>> {
        let rows: Vec<(String, String, bool)> = sqlx::query_as(
            "SELECT later, version, holds FROM action_requests WHERE space=? AND artifact=?
            AND replaced=0 AND state<>'happened' AND stopped IS NOT 'settled' ORDER BY rowid",
        )
        .bind(space)
        .bind(artifact)
        .fetch_all(&self.0)
        .await?;
        let one = |(text, version, holds): (String, String, bool)| {
            let later = later(&text)?;
            let outcome = ComesLater { later, holds };
            Ok(ToFollow { outcome, version })
        };
        rows.into_iter().map(one).collect()
    }

    /// The artifacts whose last look is not enough, because a next try is due or a deadline is over,
    /// and the moment of the next one.
    pub async fn next_of_requests(&self, space: &str) -> Result<Vec<(String, i64)>> {
        sqlx::query_as(
            "SELECT r.artifact, min(iif(r.state='failed', r.next_at, r.until)) FROM action_requests r
            JOIN artifacts a ON a.space=r.space AND a.id=r.artifact
            WHERE r.space=? AND r.replaced=0
            AND (r.state IN ('asked','running') OR r.next_at IS NOT NULL)
            GROUP BY r.artifact",
        )
        .bind(space)
        .fetch_all(&self.0)
        .await
    }
}
