//! One yes of the owner that also merges, as soon as it may. It is their row in `draft_yeses` and stands
//! nowhere else. What it is bound to is in [`orchard_core::merging`], and decision 024 says why. **Whether it
//! merges is asked in the transaction that writes the merge down, and once more before its program sends it.**

use orchard_core::{
    Pace,
    artifact::{Drafted, Values, Who},
    merging::{AfterYes, Ends, Waits},
    needs_person::strictest,
};
use serde::{Deserialize, Serialize};
use sqlx::{Result, Row, SqliteConnection, sqlite::SqliteRow};

use crate::{
    ActionState, ActionWords, NewAction, OfKind, Store,
    action_rules::{is_over, kind_allowed, known, what_it_is},
    artifact_actions::{begin_owners, only_archived, write_owners},
    artifacts::{values, values_json},
    board::tick,
    commands::{Refusal, Tap, Tapped, Touches},
    holds::{in_orchard, merges, stops_tap},
    needs_person::{About, NeedsPerson, held_since},
    overrides,
    pauses::{For, pace},
    requests_outside,
    values::{from_json, json},
};

/// How long after the end of a draft nothing is merged. That can start checks for the same commit, and until
/// they are there the source says that all of them ended.
pub const SETTLES: i64 = 60_000;

/// What the owner says besides, with everything that they read about it.
#[derive(Clone, Copy, Debug)]
pub struct MergeOnce<'a> {
    pub action: &'a str,
    /// The action of the kind that its program gets.
    pub runs: &'a str,
    pub given: &'a Values,
    /// All that its program gets, also what is fixed.
    pub input: &'a Values,
    /// Stands for the action as it was on screen, see [`crate::CanAct::digest`].
    pub shown: &'a str,
    pub words: &'a ActionWords,
    /// Who it acts as at its source.
    pub account: Option<&'a str>,
    /// What was on screen of the fields that it is bound to, see [`orchard_core::merging::MergeOf::seen`].
    pub seen: &'a Values,
}

#[derive(Serialize, Deserialize)]
struct Stored {
    action: String,
    runs: String,
    input: String,
    shown: String,
    words: ActionWords,
    account: Option<String>,
    seen: String,
}

/// What the owner's page sent for it. The same again is the same tap.
#[derive(Clone, Copy, Debug)]
pub struct SentMerge<'a> {
    pub action: &'a str,
    pub given: &'a Values,
    pub shown: &'a str,
    pub seen: &'a Values,
}

impl SentMerge<'_> {
    pub(crate) fn what(&self) -> String {
        let (given, seen) = (values_json(self.given), values_json(self.seen));
        json(&("and merge it", self.action, given, self.shown, seen))
    }
}

impl<'a> MergeOnce<'a> {
    pub(crate) fn sent(&self) -> SentMerge<'a> {
        SentMerge {
            action: self.action,
            given: self.given,
            shown: self.shown,
            seen: self.seen,
        }
    }

    pub(crate) fn stored(&self) -> String {
        json(&Stored {
            action: self.action.into(),
            runs: self.runs.into(),
            input: values_json(self.input),
            shown: self.shown.into(),
            words: self.words.clone(),
            account: self.account.map(str::to_owned),
            seen: values_json(self.seen),
        })
    }
}

/// The newest one at an artifact, as it was given.
#[derive(Clone, Debug, PartialEq)]
pub struct MergeYes {
    pub number: i64,
    pub by: String,
    /// Unix milliseconds.
    pub at: i64,
    pub version: String,
    /// The name of the action that merges.
    pub action: String,
    pub input: Values,
    pub words: ActionWords,
    /// What was on screen of the fields that it is bound to.
    pub seen: Values,
    /// Why it does not count any more.
    pub ended: Option<Ended>,
    /// The owner is asked for another one.
    pub asks: bool,
    /// The merge that it became.
    pub became: Option<String>,
    runs: String,
    shown: String,
    account: Option<String>,
    turn: i64,
    /// The end of the draft that came with it.
    readied: Option<String>,
}

/// Why a yes does not count any more.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Different {
    /// This field, and what it said then and says now.
    Field(String),
    /// A condition of its kind holds, and this is the field or the part that it is about.
    Because(String),
    /// Somebody wants changes first.
    Opposed,
    /// What the action does, or the files of its kind.
    Kind,
    /// Orchard would act as somebody else.
    Account,
}

#[derive(Clone, Debug, PartialEq)]
pub enum Ended {
    /// There is another version, or there was one.
    Changed,
    DraftAgain,
    Held,
    Different(Different),
    /// The owner keeps merges for a person since.
    NeedsPerson,
    /// Orchard tried, and it did not happen.
    NotDone,
    /// It is merged, or nobody can merge it any more.
    Over,
    /// The owner took it back.
    TakenBack,
    /// No open work has it any more.
    Unlinked,
    /// The owner opened the work again, said another yes, or something else that ends every yes there.
    Otherwise,
}

/// What such a yes waits for.
#[derive(Clone, Debug, PartialEq)]
pub enum MergeWaits {
    /// Something of [`orchard_core::merging`].
    There(Waits),
    /// It is still a draft, and its end is on the way or unsure.
    Ready,
    /// It became ready a moment ago, see [`SETTLES`].
    Settles,
    /// Every project that has it is paused.
    Pause,
    /// Something that was asked for before is still open there.
    AtWork,
}

#[derive(Clone, Debug, PartialEq)]
pub enum Stands {
    Merges,
    Waits(MergeWaits),
    Ends(Ended),
}

/// One of the owner's that was to merge something, and does not count any more.
#[derive(Clone, Debug, PartialEq)]
pub struct AsksAgain {
    pub number: i64,
    pub artifact: String,
    /// What the artifact is called.
    pub title: String,
    pub task: String,
    /// When it was given.
    pub at: i64,
    pub ended: Ended,
}

/// What one yes would be bound to now, and what it would wait for.
#[derive(Clone, Debug, PartialEq)]
pub struct MergeOffer {
    pub action: String,
    pub seen: Values,
    /// Nothing if it could be merged at once.
    pub waits: Option<Waits>,
}

/// One look, for the yes at what it read.
#[derive(Clone, Copy, Debug)]
pub struct ByYes<'a> {
    pub artifact: &'a str,
    /// The number of the look that was made for this.
    pub look: i64,
    pub kind: &'a OfKind,
    /// Who it would act as by now.
    pub account: Option<&'a str>,
    /// Its source can recognize a second try of the same merge by this.
    pub operation: &'a str,
}

/// A merge that is saved as running.
#[derive(Clone, Debug, PartialEq)]
pub struct MergeBegun {
    pub id: String,
    pub yes: MergeYes,
}

/// With this in a query, `y` is a yes to a merge that waits.
pub(crate) const WAITS: &str = "y.merges IS NOT NULL AND y.by='owner' AND y.ended IS NULL
    AND y.merge_action IS NULL";

const COLUMNS: &str =
    "y.number, y.who, y.at, y.version, y.merges, y.turn, y.action, y.merge_action,
    y.ended, y.about, EXISTS (SELECT 1 FROM yeses_for_owner f WHERE f.space=y.space
        AND f.number=y.number) AS asks";

impl Ended {
    fn stored(&self) -> (&'static str, Option<String>) {
        let name = match self {
            Self::Different(what) => return ("different", Some(json(what))),
            Self::Changed => "changed",
            Self::DraftAgain => "a_draft_again",
            Self::Held => "held",
            Self::NeedsPerson => "needs_person",
            Self::NotDone => "not_done",
            Self::Over => "over",
            Self::TakenBack => "taken_back",
            Self::Unlinked => "unlinked",
            Self::Otherwise => "opened_again",
        };
        (name, None)
    }

    fn read(name: &str, about: Option<&str>) -> Result<Self> {
        Ok(match name {
            "changed" => Self::Changed,
            "a_draft_again" => Self::DraftAgain,
            "held" => Self::Held,
            "different" => Self::Different(from_json(about.unwrap_or("null"))?),
            "needs_person" => Self::NeedsPerson,
            "not_done" => Self::NotDone,
            "over" => Self::Over,
            "taken_back" => Self::TakenBack,
            "unlinked" => Self::Unlinked,
            _ => Self::Otherwise,
        })
    }
}

fn read(row: &SqliteRow) -> Result<MergeYes> {
    let stored: Stored = from_json(row.try_get("merges")?)?;
    let (ended, about): (Option<String>, Option<String>) =
        (row.try_get("ended")?, row.try_get("about")?);
    let ended = ended.map(|name| Ended::read(&name, about.as_deref()));
    Ok(MergeYes {
        number: row.try_get("number")?,
        by: row.try_get("who")?,
        at: row.try_get("at")?,
        version: row.try_get("version")?,
        action: stored.action,
        input: values(&stored.input)?,
        words: stored.words,
        ended: ended.transpose()?,
        asks: row.try_get("asks")?,
        became: row.try_get("merge_action")?,
        runs: stored.runs,
        shown: stored.shown,
        account: stored.account,
        seen: values(&stored.seen)?,
        turn: row.try_get("turn")?,
        readied: row.try_get("action")?,
    })
}

/// The newest yes there, if it was to a merge.
async fn newest(
    tx: &mut SqliteConnection,
    space: &str,
    artifact: &str,
) -> Result<Option<MergeYes>> {
    let row = sqlx::query(&format!(
        "SELECT {COLUMNS} FROM draft_yeses y WHERE y.space=?1 AND y.artifact=?2 AND y.merges IS NOT NULL
        AND y.by='owner' AND NOT EXISTS (SELECT 1 FROM draft_yeses n WHERE n.space=y.space
            AND n.artifact=y.artifact AND n.number>y.number)"
    ))
    .bind(space)
    .bind(artifact)
    .fetch_optional(tx)
    .await?;
    row.as_ref().map(read).transpose()
}

/// Whether the merge that comes with a yes may be written down with it.
pub(crate) async fn stops_yes(
    tx: &mut SqliteConnection,
    here: (&str, &str),
    kind: &OfKind,
    new: &MergeOnce<'_>,
) -> Result<Option<Refusal>> {
    let what = Wanted {
        action: new.action,
        runs: new.runs,
        input: new.input,
        shown: new.shown,
        seen: new.seen,
    };
    Ok(would_wait(tx, here, kind, what).await?.err())
}

struct Wanted<'a> {
    action: &'a str,
    runs: &'a str,
    input: &'a Values,
    shown: &'a str,
    seen: &'a Values,
}

/// What a yes would wait for, or why there can be none. What is on the page can be a moment old, and what was
/// worse by then is no yes to it.
async fn would_wait(
    tx: &mut SqliteConnection,
    (space, artifact): (&str, &str),
    kind: &OfKind,
    new: Wanted<'_>,
) -> Result<std::result::Result<Option<Waits>, Refusal>> {
    let Some(there) = known(tx, space, artifact).await? else {
        return Ok(Err(Refusal::Missing));
    };
    let what = (new.action, new.input);
    if let Some(no) = stops_tap(tx, (space, artifact), (&there.kind, kind), what).await? {
        return Ok(Err(no));
    }
    let yes = kind.merge.as_ref().and_then(|merge| merge.yes.as_ref());
    let is_it = yes.is_some_and(|yes| yes.action == new.action)
        && merges((&there.kind, kind), new.action, new.input)
        && (kind.acts.get(new.action))
            .is_some_and(|act| act.digest == new.shown && act.runs == new.runs);
    let over = overrides::counts(tx, space, &there.kind)
        .await?
        .unwrap_or(0);
    let nobody = tasks(tx, space, artifact).await?.is_empty();
    if !there.readable || !is_it || over != kind.over || nobody {
        return Ok(Err(Refusal::Outdated));
    }
    if is_at_work(tx, (space, artifact), new.action, None).await? {
        return Ok(Err(Refusal::StillUnsure));
    }
    let here = in_orchard(tx, (space, artifact), &there.reading.version).await?;
    let merge = kind.merge.as_ref();
    let after = merge.map(|merge| merge.after_yes(new.seen, &there.reading.fields, here));
    Ok(match after {
        Some(AfterYes::Merges) => Ok(None),
        // Something that is only unknown at this moment is no reason to say that all of it was read.
        Some(AfterYes::Waits(waits)) if waits != Waits::Unknown => Ok(Some(waits)),
        _ => Err(Refusal::Outdated),
    })
}

/// Whether the same action, or something that it would ask for, is still open there.
async fn is_at_work(
    tx: &mut SqliteConnection,
    (space, artifact): (&str, &str),
    action: &str,
    but: Option<&str>,
) -> Result<bool> {
    sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM open_actions WHERE space=? AND artifact=? AND action=?
            AND state IN ('running','unsure','asked') AND id IS NOT ?)",
    )
    .bind(space)
    .bind(artifact)
    .bind(action)
    .bind(but)
    .fetch_one(tx)
    .await
}

/// **The one comparison of a yes with what is there.** `look` is the one that was made for it, or nothing if
/// this is only for the page.
async fn stands(
    tx: &mut SqliteConnection,
    space: &str,
    yes: &MergeYes,
    at: (&str, &OfKind, Option<&str>, Option<i64>),
    now: i64,
) -> Result<Stands> {
    let (artifact, kind, account, look) = at;
    if let Some(ended) = &yes.ended {
        return Ok(Stands::Ends(ended.clone()));
    }
    let unread = Stands::Waits(MergeWaits::There(Waits::Unknown));
    let Some(there) = known(tx, space, artifact).await? else {
        return Ok(unread);
    };
    let here = in_orchard(tx, (space, artifact), &there.reading.version).await?;
    let fields = &there.reading.fields;
    let merge = kind.merge.as_ref();
    let after = merge.map(|merge| merge.after_yes(&yes.seen, fields, here));
    match &after {
        Some(AfterYes::Over) => return Ok(Stands::Ends(Ended::Over)),
        Some(AfterYes::Ends(why)) => {
            return Ok(Stands::Ends(match why {
                Ends::Held => Ended::Held,
                Ends::Field(name) => Ended::Different(Different::Field(name.clone())),
                Ends::Opposed => Ended::Different(Different::Opposed),
                Ends::Because(one) => {
                    Ended::Different(Different::Because(one.of.key().into_owned()))
                }
            }));
        }
        _ => {}
    }
    // Before anything that can pass, because the owner is asked again whatever comes of that.
    let act = kind.acts.get(&yes.action);
    let over = overrides::counts(tx, space, &there.kind)
        .await?
        .unwrap_or(0);
    if over != kind.over || act.is_none_or(|act| act.digest != yes.shown || act.runs != yes.runs) {
        return Ok(Stands::Ends(Ended::Different(Different::Kind)));
    }
    if there.readable && yes.account.as_deref() != account {
        return Ok(Stands::Ends(Ended::Different(Different::Account)));
    }
    let tasks = tasks(tx, space, artifact).await?;
    let Some((task, _)) = tasks.first() else {
        return Ok(Stands::Ends(Ended::Unlinked));
    };
    if needs(tx, space, (artifact, task), (&there.kind, kind), yes)
        .await?
        .is_some()
    {
        return Ok(Stands::Ends(Ended::NeedsPerson));
    }
    if !there.readable || look.is_some_and(|look| look != there.look) {
        return Ok(unread);
    }
    let drafted = Drafted::of(kind.draft.as_ref(), fields, there.draft);
    let readied = readied(tx, space, yes).await?;
    let at_it = matches!(readied, Some((ActionState::Running, _)));
    if drafted == Drafted::Still || at_it {
        return Ok(Stands::Waits(MergeWaits::Ready));
    }
    // Orchard itself put another commit there, or nobody knows whether it was made a draft again.
    if drafted != Drafted::No || there.reading.version != yes.version || !there.draft.yes {
        return Ok(unread);
    }
    if let Some((_, at)) = readied
        && now - at.unwrap_or(yes.at) < SETTLES
    {
        return Ok(Stands::Waits(MergeWaits::Settles));
    }
    let mut runs = false;
    for (_, project) in &tasks {
        runs |= pace(tx, space, For::Lead(project), None).await? != Pace::Paused;
    }
    if !runs {
        return Ok(Stands::Waits(MergeWaits::Pause));
    }
    let own = yes.became.as_deref();
    if is_at_work(tx, (space, artifact), &yes.action, own).await? {
        return Ok(Stands::Waits(MergeWaits::AtWork));
    }
    if own.is_none()
        && let Some(outcome) = kind.later(&yes.action)
        && (requests_outside::held(tx, space, artifact, outcome).await?).is_some()
    {
        return Ok(Stands::Waits(MergeWaits::AtWork));
    }
    Ok(match after {
        Some(AfterYes::Merges) => Stands::Merges,
        Some(AfterYes::Waits(waits)) => Stands::Waits(MergeWaits::There(waits)),
        _ => unread,
    })
}

/// The open work that has it, with its project.
async fn tasks(
    tx: &mut SqliteConnection,
    space: &str,
    artifact: &str,
) -> Result<Vec<(String, String)>> {
    let all: Vec<(String, String)> = sqlx::query_as(
        "SELECT DISTINCT l.task, t.project FROM artifact_links l
        JOIN tasks t ON t.space=l.space AND t.id=l.task
        WHERE l.space=? AND l.artifact=? AND l.ended IS NULL AND l.confirmed=1 AND NOT EXISTS (
            SELECT 1 FROM archived_projects p WHERE p.space=t.space AND p.project=t.project)
        ORDER BY l.at, l.id",
    )
    .bind(space)
    .bind(artifact)
    .fetch_all(&mut *tx)
    .await?;
    let mut open = Vec::new();
    for one in all {
        if !is_over(tx, space, &one.0, Who::ByItself).await? {
            open.push(one);
        }
    }
    Ok(open)
}

/// The owner said yes to exactly this commit, and that is the person who has to. Only what they set later
/// keeps it for another word of theirs.
async fn needs(
    tx: &mut SqliteConnection,
    space: &str,
    (artifact, task): (&str, &str),
    kind: (&str, &OfKind),
    yes: &MergeYes,
) -> Result<Option<NeedsPerson>> {
    let about = About::Artifact { artifact, task };
    let mut all = Vec::new();
    for one in what_it_is(kind, &yes.action, &yes.input) {
        all.extend(held_since(tx, space, one, about, Some(yes.turn)).await?);
    }
    Ok(strictest(all.into_iter().map(|one| (one.level, one))).map(|(_, one)| one))
}

/// How the end of the draft that came with it stands, and when that ended.
async fn readied(
    tx: &mut SqliteConnection,
    space: &str,
    yes: &MergeYes,
) -> Result<Option<(ActionState, Option<i64>)>> {
    let Some(id) = &yes.readied else {
        return Ok(None);
    };
    let (state, at): (String, Option<i64>) =
        sqlx::query_as("SELECT state, ended_at FROM artifact_actions WHERE space=? AND id=?")
            .bind(space)
            .bind(id)
            .fetch_one(tx)
            .await?;
    Ok(Some((ActionState::named(&state)?, at)))
}

async fn end(tx: &mut SqliteConnection, yes: &MergeYes, why: &Ended) -> Result<()> {
    let (name, about) = why.stored();
    sqlx::query("UPDATE draft_yeses SET ended=?, about=? WHERE number=? AND ended IS NULL")
        .bind(name)
        .bind(about)
        .bind(yes.number)
        .execute(tx)
        .await?;
    Ok(())
}

impl Store {
    /// Whether a yes to a merge waits there. It only says where another look is worth it.
    pub async fn waits_to_merge(&self, space: &str, artifact: &str) -> Result<bool> {
        sqlx::query_scalar(&format!(
            "SELECT EXISTS (SELECT 1 FROM draft_yeses y WHERE y.space=? AND y.artifact=? AND {WAITS})"
        ))
        .bind(space)
        .bind(artifact)
        .fetch_one(&self.0)
        .await
    }

    /// The one yes that the owner could say to what was read last. None if there is one already, or if it
    /// could not count.
    pub async fn merge_offer(
        &self,
        space: &str,
        artifact: &str,
        kind: &OfKind,
    ) -> Result<Option<MergeOffer>> {
        let merge = kind.merge.as_ref();
        let Some((merge, yes)) = merge.and_then(|merge| Some((merge, merge.yes.as_ref()?))) else {
            return Ok(None);
        };
        let Some(act) = kind.acts.get(&yes.action) else {
            return Ok(None);
        };
        let mut tx = self.0.begin().await?;
        let there = known(&mut tx, space, artifact).await?;
        let Some(there) = there.filter(|there| there.readable) else {
            return Ok(None);
        };
        let drafted = Drafted::of(kind.draft.as_ref(), &there.reading.fields, there.draft);
        let said = newest(&mut tx, space, artifact).await?;
        let waits = said.is_some_and(|yes| yes.ended.is_none() && yes.became.is_none());
        let seen = merge.seen(&there.reading.fields);
        let Some(seen) =
            seen.filter(|_| !waits && !matches!(drafted, Drafted::Unknown | Drafted::Untold))
        else {
            return Ok(None);
        };
        let what = Wanted {
            action: &yes.action,
            runs: &act.runs,
            input: &act.fixed,
            shown: &act.digest,
            seen: &seen,
        };
        let waits = would_wait(&mut tx, (space, artifact), kind, what).await?;
        Ok(waits.ok().map(|waits| MergeOffer {
            action: yes.action.clone(),
            seen,
            waits,
        }))
    }

    /// The yeses to a merge that ended without one, so that the owner is asked again.
    pub async fn merges_asked_again(&self, space: &str) -> Result<Vec<AsksAgain>> {
        let rows = sqlx::query(
            "SELECT y.number, y.artifact, y.at, y.ended, y.about, a.title, (SELECT l.task
                FROM artifact_links l WHERE l.space=y.space AND l.artifact=y.artifact
                AND l.ended IS NULL ORDER BY l.at, l.id LIMIT 1) AS task
            FROM yeses_for_owner f JOIN draft_yeses y ON y.number=f.number
            JOIN artifacts a ON a.space=y.space AND a.id=y.artifact
            WHERE f.space=? ORDER BY y.number",
        )
        .bind(space)
        .fetch_all(&self.0)
        .await?;
        let mut all = Vec::new();
        for row in &rows {
            // Without a task it stands nowhere at Home, and nobody can say another one for it either.
            let Some(task) = row.try_get("task")? else {
                continue;
            };
            let about: Option<String> = row.try_get("about")?;
            all.push(AsksAgain {
                number: row.try_get("number")?,
                artifact: row.try_get("artifact")?,
                title: row.try_get("title")?,
                task,
                at: row.try_get("at")?,
                ended: Ended::read(row.try_get("ended")?, about.as_deref())?,
            });
        }
        Ok(all)
    }

    /// The newest yes there, if it was to a merge, and how it stands with what was read last. For the page.
    pub async fn merge_yes(
        &self,
        space: &str,
        artifact: &str,
        kind: &OfKind,
        account: Option<&str>,
        now: i64,
    ) -> Result<Option<(MergeYes, Stands)>> {
        let mut tx = self.0.begin().await?;
        let Some(yes) = newest(&mut tx, space, artifact).await? else {
            return Ok(None);
        };
        let at = (artifact, kind, account, None);
        let how = stands(&mut tx, space, &yes, at, now).await?;
        Ok(Some((yes, how)))
    }

    /// What the owner's yes at this artifact wants now. It is saved as running at most once, so a crash or
    /// a lost answer cannot make it merge twice. One that does not fit any more ends here, and the owner is
    /// asked again.
    pub async fn merge_by_yes(
        &self,
        space: &str,
        by: ByYes<'_>,
        now: i64,
    ) -> Result<(Option<MergeBegun>, bool)> {
        let mut tx = self.write().await?;
        let Some(yes) = newest(&mut tx, space, by.artifact).await? else {
            return Ok((None, false));
        };
        if yes.ended.is_some() || yes.became.is_some() {
            return Ok((None, false));
        }
        let at = (by.artifact, by.kind, by.account, Some(by.look));
        match stands(&mut tx, space, &yes, at, now).await? {
            Stands::Waits(_) => Ok((None, false)),
            Stands::Ends(why) => {
                end(&mut tx, &yes, &why).await?;
                tx.commit().await?;
                Ok((None, true))
            }
            Stands::Merges => {
                let nothing = Values::new();
                let new = NewAction {
                    artifact: by.artifact,
                    action: &yes.action,
                    runs: &yes.runs,
                    given: &nothing,
                    input: &yes.input,
                    version: &yes.version,
                    reading: 0,
                    shown: &yes.shown,
                    kind: by.kind,
                    words: &yes.words,
                    operation: by.operation,
                    proposal: None,
                    again_of: None,
                    names: &[],
                    tasks: &[],
                    retry_of: None,
                    merges: None,
                };
                let id = write_owners(&mut tx, (space, &yes.by), new, now).await?;
                begin_owners(&mut tx, space, &id, new).await?;
                sqlx::query("UPDATE draft_yeses SET merge_action=? WHERE number=?")
                    .bind(&id)
                    .bind(yes.number)
                    .execute(&mut *tx)
                    .await?;
                tx.commit().await?;
                Ok((Some(MergeBegun { id, yes }), true))
            }
        }
    }

    /// Its program has everything ready, and asks whether that merge still goes out.
    pub async fn send_by_yes(
        &self,
        space: &str,
        id: &str,
        by: ByYes<'_>,
        now: i64,
    ) -> Result<bool> {
        self.before_request(async |tx| {
            let is_it: bool = sqlx::query_scalar(
                "SELECT EXISTS (SELECT 1 FROM artifact_actions x JOIN draft_yeses y ON y.space=x.space
                        AND y.merge_action=x.id AND y.version=x.version
                    WHERE x.space=? AND x.id=? AND x.artifact=? AND x.operation=? AND x.digest=?
                    AND x.state='running' AND x.rule IS NULL AND x.held=0)",
            )
            .bind(space)
            .bind(id)
            .bind(by.artifact)
            .bind(by.operation)
            .bind(&by.kind.digest)
            .fetch_one(&mut *tx)
            .await?;
            let Some(yes) = newest(tx, space, by.artifact).await?.filter(|_| is_it) else {
                return Ok(false);
            };
            if yes.became.as_deref() != Some(id)
                || !kind_allowed(tx, space, by.artifact, &by.kind.digest).await?
                || only_archived(&mut *tx, space, by.artifact).await?
            {
                return Ok(false);
            }
            let at = (by.artifact, by.kind, by.account, Some(by.look));
            Ok(stands(tx, space, &yes, at, now).await? == Stands::Merges)
        })
        .await
    }

    /// The owner takes a yes back that did not merge anything yet, or puts aside that one of theirs ended.
    /// This only takes away, so it counts from an old page too.
    pub async fn end_merge_yes(
        &self,
        tap: Tap<'_>,
        artifact: &str,
        number: i64,
    ) -> Result<Tapped<()>> {
        let what = json(&("end the yes to a merge", artifact, number));
        let mut tx = self.write().await?;
        if let Some(earlier) = tap.earlier(&mut tx, &what, Touches::NoWork).await? {
            return Ok(earlier.into());
        }
        let at = tick(&mut tx).await?;
        let done = sqlx::query(
            "UPDATE draft_yeses SET ended=coalesce(ended,'taken_back'), aside=?4
            WHERE space=?1 AND artifact=?2 AND number=?3 AND merges IS NOT NULL AND aside IS NULL
            AND (ended IS NOT NULL OR merge_action IS NULL)",
        )
        .bind(tap.space)
        .bind(artifact)
        .bind(number)
        .bind(at)
        .execute(&mut *tx)
        .await?;
        if done.rows_affected() != 1 {
            return Ok(Refusal::Outdated.into());
        }
        tap.record(&mut tx, &what, &number.to_string(), None)
            .await?;
        tx.commit().await?;
        Ok(Tapped::Done(()))
    }
}
