//! What is known about things outside of a task: each reading as a whole, and what is new in it. See
//! [`orchard_core::artifact`] and `contracts/artifact`.

use std::collections::{BTreeMap, BTreeSet};

use orchard_core::{
    artifact::{Event, Field, GAP, GONE, How, Known, Look, News, Value, Values},
    delivery::NEWS,
};
use sqlx::{Result, Row, SqliteConnection, sqlite::SqliteRow};

use crate::{
    Store,
    action_rules::settle_grounds,
    artifact_links::{self, Link, LinkView},
    values::{from_json, json},
};

/// A source can ask Orchard to wait, but not for longer.
const LONGEST_REST: i64 = 24 * 60 * 60_000;
/// How long Orchard still looks for a finished task after the last change.
const STAYS: i64 = 7 * 24 * 60 * 60_000;
const MOST_SHOWN: i64 = 200;
const MOST_NEWS: i64 = 100;

/// What the store has to know of a kind to compare two readings.
#[derive(Clone, Debug)]
pub struct OfKind {
    /// All of its files, see [`crate::KindYes::digest`].
    pub digest: String,
    pub fields: Vec<Field>,
    pub events: Vec<OfEvent>,
}

#[derive(Clone, Debug)]
pub struct OfEvent {
    pub event: Event,
    pub says: String,
    pub suggests: How,
}

/// What the program of a kind said about one artifact.
#[derive(Clone, Copy, Debug)]
pub enum Seen<'a> {
    Reading(&'a Look),
    /// Nobody could read it. That says nothing about it. The source may want to be left alone until
    /// then, in Unix milliseconds.
    Unknown(&'a str, Option<i64>),
    /// Its source says for sure that it is no more.
    Gone(&'a str),
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kept {
    /// The number of its reading now, and how much news that made.
    Kept { reading: i64, news: usize },
    /// One that began later was kept already, so this one changed nothing.
    Late,
}

#[derive(Clone, Debug, PartialEq)]
pub struct ArtifactView {
    pub id: String,
    pub kind: String,
    /// The ID that its kind gave it.
    pub theirs: String,
    pub title: String,
    pub link: Option<String>,
    /// The account under which an action appears there.
    pub acts_as: Option<String>,
    /// Goes up when something in it is different, and when an action was done here. 0 if nobody read
    /// it yet.
    pub reading: i64,
    pub version: String,
    /// What the last reading knew.
    pub fields: Values,
    /// There are older entries that nobody read.
    pub more: bool,
    /// For the panel of its kind, as JSON.
    pub data: String,
    /// The files of its kind at that reading.
    pub digest: String,
    pub changed_at: i64,
    pub read_at: Option<i64>,
    /// When the last look began, whatever came of it.
    pub asked_at: Option<i64>,
    pub not_before: Option<i64>,
    pub gone: bool,
    /// Why the last look could not read it, or how its source says that it is gone.
    pub why: Option<String>,
    pub why_since: Option<i64>,
    /// Since when its readings are compared anew, because the files of its kind changed.
    pub began_again: Option<i64>,
    /// News since the owner had it on screen.
    pub unseen: i64,
    /// Actions that wait for the owner.
    pub asks: i64,
    pub links: Vec<LinkView>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct EntryView {
    pub id: String,
    pub sort: String,
    pub text: String,
    /// The version that it is about.
    pub about: Option<String>,
    pub by_id: Option<String>,
    pub by: Option<String>,
    pub at: Option<String>,
    pub link: Option<String>,
    pub place: Option<String>,
    pub reply_to: Option<String>,
    pub edited: bool,
    /// An action through Orchard wrote it.
    pub ours: bool,
}

#[derive(Clone, Debug, PartialEq)]
pub struct ArtifactNewsView {
    /// Goes up with each news of all artifacts.
    pub id: i64,
    pub artifact: String,
    pub event: String,
    pub says: String,
    /// The reading that it came with.
    pub reading: i64,
    pub version: String,
    pub at: i64,
    /// No words of others are in it.
    pub closed: bool,
    pub was: Option<Value>,
    pub is: Option<Value>,
    /// As it was in that reading.
    pub entry: Option<EntryView>,
}

/// All that is known about one.
#[derive(Clone, Debug, PartialEq)]
pub struct WholeArtifact {
    pub artifact: ArtifactView,
    /// The newest one first.
    pub entries: Vec<EntryView>,
    /// The newest one first.
    pub news: Vec<ArtifactNewsView>,
}

/// Something to look at, because it is linked to a task that is not finished.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ToLook {
    pub id: String,
    pub kind: String,
    pub theirs: String,
    pub asked_at: Option<i64>,
    pub not_before: Option<i64>,
}

impl Store {
    /// All of them, the one that changed last first.
    pub async fn artifacts(&self, space: &str) -> Result<Vec<ArtifactView>> {
        views(&mut *self.0.begin().await?, space, None).await
    }

    pub async fn artifact(&self, space: &str, id: &str) -> Result<Option<WholeArtifact>> {
        let mut tx = self.0.begin().await?;
        let Some(artifact) = views(&mut tx, space, Some(id)).await?.pop() else {
            return Ok(None);
        };
        // One without a time stands where it was first read.
        let entries = sqlx::query(
            "SELECT *, EXISTS (SELECT 1 FROM artifact_actions x WHERE x.space=e.space
                AND x.artifact=e.artifact AND x.entry=e.id) AS ours
            FROM artifact_entries e WHERE space=?1 AND artifact=?2 AND here=1
            AND (number IN (SELECT number FROM artifact_entries WHERE space=?1 AND artifact=?2
                    AND here=1 ORDER BY coalesce(at,'') DESC, number DESC LIMIT ?3)
                OR id IN (SELECT j.value FROM artifact_actions x, json_each(x.input) j
                    WHERE x.space=?1 AND x.artifact=?2 AND x.state='asks'))
            ORDER BY coalesce(at,'') DESC, number DESC",
        )
        .bind(space)
        .bind(id)
        .bind(MOST_SHOWN)
        .fetch_all(&mut *tx)
        .await?;
        let which = "n.artifact=?2 ORDER BY n.seq DESC LIMIT ?3";
        let rows = sqlx::query(&format!("{NEWS_ROWS} {which}"))
            .bind(space)
            .bind(id)
            .bind(MOST_NEWS)
            .fetch_all(&mut *tx)
            .await?;
        Ok(Some(WholeArtifact {
            artifact,
            entries: entries.iter().map(entry).collect::<Result<_>>()?,
            news: rows.iter().map(news).collect::<Result<_>>()?,
        }))
    }

    /// Everything that some task still needs. Whoever looks decides how often. While something may
    /// happen by itself there, a finished task counts too, until nothing changes any more.
    pub async fn to_look(&self, space: &str, now: i64) -> Result<Vec<ToLook>> {
        let rows = sqlx::query(
            "SELECT id, kind, theirs, asked_at, not_before FROM artifacts a
            WHERE space=?1 AND EXISTS (SELECT 1 FROM artifact_links l
                JOIN plans p ON p.space=l.space AND p.task=l.task
                JOIN tasks t ON t.space=l.space AND t.id=l.task
                WHERE l.space=a.space AND l.artifact=a.id AND l.ended IS NULL
                AND (p.done IS NULL OR a.changed_at>?2 AND EXISTS (SELECT 1 FROM action_rules r
                    WHERE r.space=l.space AND r.project=t.project AND r.kind=a.kind
                    AND r.who='by_itself' AND r.ended_at IS NULL
                    AND (r.task IS NULL OR r.task=t.id) AND (r.artifact IS NULL OR r.artifact=a.id)))
                AND NOT EXISTS (SELECT 1 FROM drops d WHERE d.space=l.space AND d.task=l.task
                    AND d.taken_up IS NULL))
            ORDER BY coalesce(asked_at,0), id",
        )
        .bind(space)
        .bind(now - STAYS)
        .fetch_all(&self.0)
        .await?;
        let read = |row: &SqliteRow| {
            Ok(ToLook {
                id: row.try_get("id")?,
                kind: row.try_get("kind")?,
                theirs: row.try_get("theirs")?,
                asked_at: row.try_get("asked_at")?,
                not_before: row.try_get("not_before")?,
            })
        };
        rows.iter().map(read).collect()
    }

    /// The sort of each entry that somebody read and that is not known to be gone, by its ID.
    /// [`Self::artifact`] has only the newest ones.
    pub async fn entries_there(&self, space: &str, id: &str) -> Result<BTreeMap<String, String>> {
        let all: Vec<(String, String)> = sqlx::query_as(
            "SELECT id, sort FROM artifact_entries WHERE space=? AND artifact=? AND here=1",
        )
        .bind(space)
        .bind(id)
        .fetch_all(&self.0)
        .await?;
        Ok(all.into_iter().collect())
    }

    /// Call this before the program is asked. Its number says which of two looks began later. `None`
    /// if there is no such artifact, or if its source wants to be left alone for now.
    pub async fn begin_look(&self, space: &str, id: &str, now: i64) -> Result<Option<i64>> {
        let mut tx = self.write().await?;
        let look = sqlx::query_scalar(
            "UPDATE artifacts SET looks=looks+1, asked_at=?1 WHERE space=?2 AND id=?3
            AND (not_before IS NULL OR not_before<=?1) RETURNING looks",
        )
        .bind(now)
        .bind(space)
        .bind(id)
        .fetch_optional(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(look)
    }

    /// Keep what a look said, compare it with the reading before, and hand on what is new, all in
    /// one step. After a crash the next look finds the same difference.
    pub async fn keep_look(
        &self,
        space: &str,
        id: &str,
        look: i64,
        kind: &OfKind,
        seen: Seen<'_>,
        now: i64,
    ) -> Result<Kept> {
        let mut tx = self.write().await?;
        let before = sqlx::query("SELECT * FROM artifacts WHERE space=? AND id=?")
            .bind(space)
            .bind(id)
            .fetch_one(&mut *tx)
            .await?;
        if look <= before.try_get("kept")? {
            return Ok(Kept::Late);
        }
        let before = Before {
            number: before.try_get("reading")?,
            version: before.try_get("version")?,
            known: values(before.try_get("known")?)?,
            kind: before.try_get("kind")?,
            gone: before.try_get("gone")?,
            digest: before.try_get("digest")?,
            row: before,
        };
        let (reading, all) = match seen {
            Seen::Reading(now_read) => {
                keep_reading(&mut tx, space, id, &before, kind, now_read, now).await?
            }
            Seen::Unknown(why, not_before) => {
                let not_before = not_before.map(|at| at.min(now + LONGEST_REST));
                // One that is gone stays gone until somebody can read it again.
                sqlx::query(
                    "UPDATE artifacts SET why=iif(gone=1,why,?1),
                    why_since=coalesce(why_since,?2), not_before=?3 WHERE space=?4 AND id=?5",
                )
                .bind(why)
                .bind(now)
                .bind(not_before)
                .bind(space)
                .bind(id)
                .execute(&mut *tx)
                .await?;
                (before.number, vec![])
            }
            Seen::Gone(why) => {
                let news = match before.gone {
                    true => vec![],
                    false => vec![News::own(GONE)],
                };
                let reading = before.number + i64::from(!before.gone);
                sqlx::query(
                    "UPDATE artifacts SET why=?1, why_since=iif(gone=1,why_since,?2), gone=1,
                    not_before=NULL, reading=?3, changed_at=iif(gone=1,changed_at,?2)
                    WHERE space=?4 AND id=?5",
                )
                .bind(why)
                .bind(now)
                .bind(reading)
                .bind(space)
                .bind(id)
                .execute(&mut *tx)
                .await?;
                (reading, news)
            }
        };
        sqlx::query("UPDATE artifacts SET kept=? WHERE space=? AND id=?")
            .bind(look)
            .bind(space)
            .bind(id)
            .execute(&mut *tx)
            .await?;
        let links = artifact_links::open_links(&mut tx, space, id).await?;
        let place = (space, id, &*before.kind, reading);
        for (n, one) in all.iter().enumerate() {
            tell(&mut tx, place, n, one, kind, &links, now).await?;
        }
        tx.commit().await?;
        let news = all.len();
        Ok(Kept::Kept { reading, news })
    }

    /// The owner had the news of this artifact on screen, up to this one.
    pub async fn see_news(&self, space: &str, id: &str, newest: i64) -> Result<bool> {
        let changed = self.change(
            sqlx::query(
                "UPDATE artifacts SET seen=min(?1,(SELECT coalesce(max(n.seq),0)
                    FROM artifact_news n WHERE n.space=?2 AND n.artifact=?3))
                WHERE space=?2 AND id=?3 AND seen<?1",
            )
            .bind(newest)
            .bind(space)
            .bind(id),
        );
        Ok(changed.await?.rows_affected() == 1)
    }
}

/// What was known before a look.
struct Before {
    row: SqliteRow,
    number: i64,
    version: String,
    known: Values,
    kind: String,
    gone: bool,
    digest: String,
}

async fn keep_reading(
    tx: &mut SqliteConnection,
    space: &str,
    id: &str,
    before: &Before,
    kind: &OfKind,
    look: &Look,
    now: i64,
) -> Result<(i64, Vec<News>)> {
    let Before { row, number, .. } = before;
    // One that was gone at each look so far has a number, but nobody ever read it.
    let first = before.digest.is_empty();
    let known = match first {
        true => None,
        false => Some(Known {
            version: before.version.clone(),
            fields: before.known.clone(),
            entries: texts(tx, space, id).await?,
            none_of_more: row.try_get("none_of_more")?,
        }),
    };
    let anew = !first && before.digest != kind.digest;
    let events: Vec<Event> = kind.events.iter().map(|one| one.event.clone()).collect();
    let reading = &look.reading;
    let (next, news) = Known::compare(known.as_ref(), anew, &kind.fields, &events, reading);
    let entries = keep_entries(tx, space, id, look).await?;
    let fields = values_json(&reading.fields);
    let same = *number > 0
        && !before.gone
        && !entries
        && row.try_get::<&str, _>("title")? == look.title
        && row.try_get::<Option<&str>, _>("link")? == look.link.as_deref()
        && row.try_get::<Option<&str>, _>("acts_as")? == look.acts_as.as_deref()
        && before.version == reading.version
        && row.try_get::<&str, _>("fields")? == fields
        && row.try_get::<bool, _>("more")? == reading.more
        && row.try_get::<bool, _>("none_of_more")? == next.none_of_more
        && row.try_get::<&str, _>("data")? == look.data;
    settle_grounds(tx, space, id, &kind.fields, reading).await?;
    let number = number + i64::from(!same);
    sqlx::query(
        "UPDATE artifacts SET title=?1, link=?2, acts_as=?3, reading=?4, version=?5, fields=?6,
        known=?7, more=?8, data=?9, digest=?10, read_at=?11, not_before=NULL, gone=0, why=NULL,
        why_since=NULL, changed_at=iif(reading=?4,changed_at,?11),
        began_again=iif(?12,?11,began_again), none_of_more=?13 WHERE space=?14 AND id=?15",
    )
    .bind(&look.title)
    .bind(&look.link)
    .bind(&look.acts_as)
    .bind(number)
    .bind(&reading.version)
    .bind(fields)
    .bind(values_json(&next.fields))
    .bind(reading.more)
    .bind(&look.data)
    .bind(&kind.digest)
    .bind(now)
    .bind(anew)
    .bind(next.none_of_more)
    .bind(space)
    .bind(id)
    .execute(&mut *tx)
    .await?;
    Ok((number, news))
}

/// The text of every entry that was ever read, by its ID.
async fn texts(
    tx: &mut SqliteConnection,
    space: &str,
    id: &str,
) -> Result<BTreeMap<String, String>> {
    let rows: Vec<(String, String)> =
        sqlx::query_as("SELECT id, text FROM artifact_entries WHERE space=? AND artifact=?")
            .bind(space)
            .bind(id)
            .fetch_all(tx)
            .await?;
    Ok(rows.into_iter().collect())
}

/// Says whether one of them is different now.
async fn keep_entries(
    tx: &mut SqliteConnection,
    space: &str,
    id: &str,
    look: &Look,
) -> Result<bool> {
    let mut changed = false;
    for (entry, signed) in look.reading.entries.iter().zip(&look.signed) {
        let done = sqlx::query(
            "INSERT INTO artifact_entries(space,artifact,id,sort,text,about,by_id,by_name,at,link,
                place,reply_to)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(space,artifact,id) DO UPDATE
            SET sort=excluded.sort, text=excluded.text, about=excluded.about,
                by_id=excluded.by_id, by_name=excluded.by_name, at=excluded.at,
                link=excluded.link, place=excluded.place, reply_to=excluded.reply_to, here=1,
                edited=max(edited, text<>excluded.text)
            WHERE (sort,text,about,by_id,by_name,at,link,place,reply_to,here) IS NOT
                (excluded.sort,excluded.text,excluded.about,excluded.by_id,excluded.by_name,
                excluded.at,excluded.link,excluded.place,excluded.reply_to,1)",
        )
        .bind(space)
        .bind(id)
        .bind(&entry.id)
        .bind(&entry.sort)
        .bind(&entry.text)
        .bind(&entry.about)
        .bind(&signed.by_id)
        .bind(&signed.by)
        .bind(&signed.at)
        .bind(&signed.link)
        .bind(&signed.place)
        .bind(&signed.reply_to)
        .execute(&mut *tx)
        .await?;
        changed |= done.rows_affected() > 0;
    }
    // If there are older ones that were not read, one that is missing can be among those.
    if !look.reading.more {
        let there: BTreeSet<_> = look.reading.entries.iter().map(|one| &one.id).collect();
        let taken = sqlx::query(
            "UPDATE artifact_entries SET here=0 WHERE space=? AND artifact=? AND here=1
            AND id NOT IN (SELECT value FROM json_each(?))",
        )
        .bind(space)
        .bind(id)
        .bind(json(&there))
        .execute(tx)
        .await?;
        changed |= taken.rows_affected() > 0;
    }
    Ok(changed)
}

/// Save one news and give it to every task that wants it.
async fn tell(
    tx: &mut SqliteConnection,
    (space, id, kind_name, reading): (&str, &str, &str, i64),
    n: usize,
    one: &News,
    kind: &OfKind,
    links: &[Link],
    now: i64,
) -> Result<()> {
    let of_kind = kind.events.iter().find(|of| of.event.name == one.event);
    let (says, suggests) = match (of_kind, &*one.event) {
        (Some(of), _) => (&*of.says, of.suggests),
        (None, GAP) => (
            "There may be entries in between that nobody read",
            How::of_own(GAP).expect("it is Orchard's own"),
        ),
        (None, _) => ("Its source says that it is gone", How::Wake),
    };
    let entry = one.entry.as_ref();
    let entry_id = entry.map(|entry| &entry.id);
    // The connection keeps it apart from what Orchard itself says.
    let seq: i64 = sqlx::query_scalar(
        "INSERT INTO events(space,connection,delivery,artifact,kind,revision,key,value,required,
            author)
        SELECT a.space, ?1, ?2, a.id, ?3, a.version, ?4, '', 1, coalesce((
            SELECT e.by_id FROM artifact_entries e
            WHERE e.space=a.space AND e.artifact=a.id AND e.id=?5),'')
        FROM artifacts a WHERE a.space=?6 AND a.id=?7 RETURNING seq",
    )
    .bind(kind_name)
    .bind(format!("{id} {reading} {n}"))
    .bind(NEWS)
    .bind(&one.event)
    .bind(entry_id)
    .bind(space)
    .bind(id)
    .fetch_one(&mut *tx)
    .await?;
    let older = entry.is_some_and(|entry| entry.older);
    sqlx::query(
        "INSERT INTO artifact_news(space,seq,artifact,event,says,reading,version,at,closed,was,
            is_now,edited,older,entry,sort,text,about,by_id,by_name,written_at,link,place,reply_to)
        SELECT a.space, ?, a.id, ?, ?, ?, a.version, ?, ?, ?, ?, ?, ?, e.id, e.sort, e.text, e.about,
            e.by_id, e.by_name, e.at, e.link, e.place, e.reply_to
        FROM artifacts a
        LEFT JOIN artifact_entries e ON e.space=a.space AND e.artifact=a.id AND e.id=?
        WHERE a.space=? AND a.id=?",
    )
    .bind(seq)
    .bind(&one.event)
    .bind(says)
    .bind(reading)
    .bind(now)
    .bind(one.closed)
    .bind(one.was.as_ref().map(value_json))
    .bind(one.is.as_ref().map(value_json))
    .bind(entry.is_some_and(|entry| entry.edited))
    .bind(older)
    .bind(entry_id)
    .bind(space)
    .bind(id)
    .execute(&mut *tx)
    .await?;
    // What Orchard wrote there for a task is no news for that task.
    let wrote: Option<Option<String>> = sqlx::query_scalar(
        "SELECT task FROM artifact_actions WHERE space=? AND artifact=? AND entry=? AND ?=0",
    )
    .bind(space)
    .bind(id)
    .bind(entry_id)
    .bind(entry.is_some_and(|entry| entry.edited))
    .fetch_optional(&mut *tx)
    .await?;
    for link in links {
        if let Some(task) = &wrote
            && task.as_ref().is_none_or(|task| *task == link.task)
        {
            continue;
        }
        let named = link.awaits(&one.event);
        let how = match named {
            true => How::Wake,
            false => link.how(&one.event).unwrap_or(suggests),
        };
        if how != How::Observe {
            let wakes = how == How::Wake && !older;
            artifact_links::hand_on(tx, space, link, seq, one.closed, wakes).await?;
        }
    }
    Ok(())
}

async fn views(
    tx: &mut SqliteConnection,
    space: &str,
    id: Option<&str>,
) -> Result<Vec<ArtifactView>> {
    let rows = sqlx::query(
        "SELECT a.*, (SELECT count(*) FROM artifact_news n WHERE n.space=a.space
            AND n.artifact=a.id AND n.seq>a.seen) AS unseen,
            (SELECT count(*) FROM open_actions x WHERE x.space=a.space AND x.artifact=a.id
            AND x.state<>'running') AS asks
        FROM artifacts a WHERE a.space=?1 AND (?2 IS NULL OR a.id=?2)
        ORDER BY a.changed_at DESC, a.id",
    )
    .bind(space)
    .bind(id)
    .fetch_all(&mut *tx)
    .await?;
    let mut links = artifact_links::by_artifact(tx, space, id).await?;
    let view = |row: &SqliteRow| {
        let id: String = row.try_get("id")?;
        Ok(ArtifactView {
            links: links.remove(&id).unwrap_or_default(),
            id,
            kind: row.try_get("kind")?,
            theirs: row.try_get("theirs")?,
            title: row.try_get("title")?,
            link: row.try_get("link")?,
            acts_as: row.try_get("acts_as")?,
            reading: row.try_get("reading")?,
            version: row.try_get("version")?,
            fields: values(row.try_get("fields")?)?,
            more: row.try_get("more")?,
            data: row.try_get("data")?,
            digest: row.try_get("digest")?,
            changed_at: row.try_get("changed_at")?,
            read_at: row.try_get("read_at")?,
            asked_at: row.try_get("asked_at")?,
            not_before: row.try_get("not_before")?,
            gone: row.try_get("gone")?,
            why: row.try_get("why")?,
            why_since: row.try_get("why_since")?,
            began_again: row.try_get("began_again")?,
            unseen: row.try_get("unseen")?,
            asks: row.try_get("asks")?,
        })
    };
    rows.iter().map(view).collect()
}

/// `?1` is the space. What selects them comes after it.
pub(crate) const NEWS_ROWS: &str =
    "SELECT n.seq, n.artifact, n.event, n.says, n.reading, n.version,
    n.at AS came, n.closed, n.was, n.is_now, n.entry AS id, n.sort, n.text, n.about, n.by_id,
    n.by_name, n.written_at AS at, n.link, n.place, n.reply_to, n.edited,
    EXISTS (SELECT 1 FROM artifact_actions x WHERE x.space=n.space AND x.artifact=n.artifact
        AND x.entry=n.entry) AS ours
    FROM artifact_news n WHERE n.space=?1 AND";

pub(crate) fn news(row: &SqliteRow) -> Result<ArtifactNewsView> {
    let value = |name: &str| {
        let text: Option<&str> = row.try_get(name)?;
        text.map(|text| value_of(from_json(text)?)).transpose()
    };
    Ok(ArtifactNewsView {
        id: row.try_get("seq")?,
        artifact: row.try_get("artifact")?,
        event: row.try_get("event")?,
        says: row.try_get("says")?,
        reading: row.try_get("reading")?,
        version: row.try_get("version")?,
        at: row.try_get("came")?,
        closed: row.try_get("closed")?,
        was: value("was")?,
        is: value("is_now")?,
        entry: row
            .try_get::<Option<&str>, _>("id")?
            .map(|_| entry(row))
            .transpose()?,
    })
}

fn entry(row: &SqliteRow) -> Result<EntryView> {
    Ok(EntryView {
        id: row.try_get("id")?,
        sort: row.try_get("sort")?,
        text: row.try_get("text")?,
        about: row.try_get("about")?,
        by_id: row.try_get("by_id")?,
        by: row.try_get("by_name")?,
        at: row.try_get("at")?,
        link: row.try_get("link")?,
        place: row.try_get("place")?,
        reply_to: row.try_get("reply_to")?,
        edited: row.try_get("edited")?,
        ours: row.try_get("ours")?,
    })
}

pub(crate) fn to_json(value: &Value) -> serde_json::Value {
    match value {
        Value::YesNo(yes) => (*yes).into(),
        Value::Number(n) => (*n).into(),
        Value::Text(text) => text.as_str().into(),
    }
}

fn value_json(value: &Value) -> String {
    json(&to_json(value))
}

pub(crate) fn values_json(all: &Values) -> String {
    let all: BTreeMap<_, _> = all.iter().map(|(name, v)| (name, to_json(v))).collect();
    json(&all)
}

pub(crate) fn value_of(value: serde_json::Value) -> Result<Value> {
    let other = || sqlx::Error::Decode("a field holds no value of an artifact".into());
    Ok(match value {
        serde_json::Value::Bool(yes) => Value::YesNo(yes),
        serde_json::Value::Number(n) => Value::Number(n.as_f64().ok_or_else(other)?),
        serde_json::Value::String(text) => Value::Text(text),
        _ => return Err(other()),
    })
}

pub(crate) fn values(text: &str) -> Result<Values> {
    let all: BTreeMap<String, serde_json::Value> = from_json(text)?;
    all.into_iter()
        .map(|(name, value)| Ok((name, value_of(value)?)))
        .collect()
}
