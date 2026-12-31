//! What a connected tool writes down for the owner: a new task that is only a text. It is no task
//! and no message until the owner gives it to a project's Lead, so no run reads it before that.

use serde::Deserialize;
use sqlx::{Result, Row, SqliteConnection, sqlite::SqliteRow};

use crate::{
    Store,
    commands::{Refusal, Tap, Tapped, Touches},
    talk::{TalkState, TalkView},
    values::json,
};

/// How many drafts of one tool can wait for the owner at once.
pub const MOST_DRAFTS: i64 = 5;

/// How many characters of the designs of all drafts together a Lead gets at once. It never needs the
/// rest, because it can name the draft in place of a design.
pub const DRAFTS_FOR_LEAD: usize = 20_000;

#[derive(Clone, Copy, Debug)]
pub struct NewDraft<'a> {
    pub project: &'a str,
    pub title: &'a str,
    pub outcome: &'a str,
    /// Empty if the tool wrote none.
    pub design: &'a str,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Left {
    /// It waits for the owner. Not `new` if the same call left it before.
    Here {
        number: i64,
        new: bool,
    },
    /// The same call left this one before, and it does not wait any more.
    Ended(i64),
    /// This token opens nothing any more.
    NoReader,
    /// The owner lets this tool read, and nothing else.
    NotAllowed,
    NoProject,
    /// [`MOST_DRAFTS`] of this tool wait already.
    TooMany,
}

/// The draft that came with a message to a Lead.
#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
pub struct WithDraft {
    pub number: i64,
    pub title: String,
    pub tool: String,
}

/// A draft as a Lead reads it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DraftForLead {
    pub number: i64,
    pub tool: String,
    pub title: String,
    pub outcome: String,
    /// The beginning of it. Empty if the tool wrote none, or if there was no room.
    pub design: String,
    /// How many characters of the design it does not get.
    pub left_out: i64,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DraftView {
    pub number: i64,
    pub reader: String,
    /// The owner's name for the tool.
    pub tool: String,
    pub project: String,
    pub title: String,
    pub outcome: String,
    pub design: String,
    pub at: String,
    /// When it is thrown away, if the owner does not open it before.
    pub goes_at: String,
}

/// A draft that the owner gave the Lead and that a list can be made of. `earlier` if it came with
/// another message than the one that the list is for.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct GivenDraft {
    pub draft: DraftView,
    pub earlier: bool,
}

/// How a draft ended. Its text goes in the same step.
#[derive(Clone, Copy, Debug)]
pub(crate) enum End<'a> {
    /// The owner made this task of it.
    Used(&'a str),
    ThrownAway,
}

/// Whether one is still there to be ended.
pub(crate) async fn end(
    tx: &mut SqliteConnection,
    space: &str,
    number: i64,
    how: End<'_>,
) -> Result<bool> {
    let (word, task) = match how {
        End::Used(task) => ("used", Some(task)),
        End::ThrownAway => ("thrown_away", None),
    };
    let ended = sqlx::query(
        "UPDATE drafts SET ended=?, task=?, ended_at=strftime('%Y-%m-%dT%H:%M:%fZ','now'),
            title='', outcome='', design=''
        WHERE number IN (SELECT number FROM open_drafts WHERE space=? AND number=?)",
    )
    .bind(word)
    .bind(task)
    .bind(space)
    .bind(number)
    .execute(tx)
    .await?;
    Ok(ended.rows_affected() > 0)
}

/// The owner takes the tool back, so nothing of it waits any more. What they gave to a Lead stays.
pub(crate) async fn end_all_of(tx: &mut SqliteConnection, space: &str, reader: &str) -> Result<()> {
    sqlx::query(
        "UPDATE drafts SET ended='tool_gone', ended_at=strftime('%Y-%m-%dT%H:%M:%fZ','now'),
            title='', outcome='', design=''
        WHERE space=? AND reader=? AND ended IS NULL
        AND number NOT IN (SELECT draft FROM given_drafts)",
    )
    .bind(space)
    .bind(reader)
    .execute(tx)
    .await?;
    Ok(())
}

/// `open_drafts` leaves these out from the moment they are too old. This takes their text away.
async fn end_old(tx: &mut SqliteConnection) -> Result<bool> {
    let ended = sqlx::query(
        "UPDATE drafts SET ended='too_old', ended_at=strftime('%Y-%m-%dT%H:%M:%fZ','now'),
            title='', outcome='', design=''
        WHERE ended IS NULL AND number NOT IN (SELECT number FROM open_drafts)
            AND number NOT IN (SELECT draft FROM given_drafts)",
    )
    .execute(tx)
    .await?;
    Ok(ended.rows_affected() > 0)
}

/// The owner hands a draft that waits to the Lead of this project, together with this message. It then
/// belongs to that project, whatever the tool named. `false` if it does not wait any more.
pub(crate) async fn give(
    tx: &mut SqliteConnection,
    space: &str,
    project: &str,
    message: i64,
    number: i64,
) -> Result<bool> {
    let given = sqlx::query(
        "UPDATE drafts SET project=?
        WHERE number IN (SELECT number FROM open_drafts WHERE space=? AND number=?)",
    )
    .bind(project)
    .bind(space)
    .bind(number)
    .execute(&mut *tx)
    .await?;
    if given.rows_affected() == 0 {
        return Ok(false);
    }
    sqlx::query("INSERT INTO given_drafts(message,draft) VALUES (?,?)")
        .bind(message)
        .bind(number)
        .execute(tx)
        .await?;
    Ok(true)
}

/// The owner takes the message back before any Lead got it, so its draft waits for them again.
pub(crate) async fn give_back(tx: &mut SqliteConnection, message: i64) -> Result<()> {
    sqlx::query(
        "UPDATE drafts SET opened_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
        WHERE number IN (SELECT draft FROM given_drafts WHERE message=?)",
    )
    .bind(message)
    .execute(&mut *tx)
    .await?;
    sqlx::query("DELETE FROM given_drafts WHERE message=?")
        .bind(message)
        .execute(tx)
        .await?;
    Ok(())
}

/// The design of a draft, if a Lead of this project got it to read. Empty if the tool wrote none.
pub(crate) async fn design_of(
    tx: &mut SqliteConnection,
    space: &str,
    project: &str,
    number: i64,
) -> Result<Option<String>> {
    sqlx::query_scalar(
        "SELECT d.design FROM drafts d JOIN given_drafts g ON g.draft=d.number
        JOIN lead_messages m ON m.seq=g.message
        WHERE d.space=? AND d.number=? AND m.project=? AND m.generation IS NOT NULL",
    )
    .bind(space)
    .bind(number)
    .bind(project)
    .fetch_optional(tx)
    .await
}

/// The task began with the design of this draft.
pub(crate) async fn became(
    tx: &mut SqliteConnection,
    space: &str,
    number: i64,
    task: &str,
) -> Result<()> {
    sqlx::query("INSERT INTO draft_tasks(space,task,draft) VALUES (?,?,?)")
        .bind(space)
        .bind(task)
        .bind(number)
        .execute(tx)
        .await?;
    Ok(())
}

const GIVEN: &str = "SELECT d.*, r.name AS tool, d.at AS goes_at, m.project AS given_to,
        m.seq AS message, m.at AS given_at, m.generation IS NOT NULL AS is_read
    FROM drafts d JOIN readers r ON r.space=d.space AND r.id=d.reader
    JOIN given_drafts g ON g.draft=d.number JOIN lead_messages m ON m.seq=g.message";

/// What the owner gave the Lead and this list can be made of. The one of its own message is first.
/// `earlier` is one that came with another message: a Lead can ask back first and answer that message
/// with its list. It counts until the owner accepts a list that was made after it, because that one
/// showed it. One that a line names is always there.
pub(crate) async fn given_for(
    tx: &mut SqliteConnection,
    space: &str,
    list: i64,
) -> Result<Vec<GivenDraft>> {
    let rows = sqlx::query(&format!(
        "SELECT *, message IS NOT for_message AS earlier FROM (
            SELECT z.*, l.message AS for_message FROM ({GIVEN}) z
            JOIN proposals l ON l.space=z.space AND l.project=z.given_to
            WHERE l.space=? AND l.number=? AND (
                z.message IS l.message
                OR z.number IN (SELECT json_extract(value, '$.draft')
                    FROM json_each(l.list, '$.tasks'))
                OR (z.is_read AND z.given_at<=l.at AND NOT EXISTS (
                    SELECT 1 FROM proposals b JOIN proposal_decisions p
                        ON p.space=b.space AND p.number=b.number
                    WHERE b.space=l.space AND b.project=l.project AND p.accepted
                        AND b.at>=z.given_at AND p.at<=l.at))))
        ORDER BY earlier, number DESC"
    ))
    .bind(space)
    .bind(list)
    .fetch_all(tx)
    .await?;
    let given = |row: &SqliteRow| {
        Ok(GivenDraft {
            draft: view(row)?,
            earlier: row.try_get("earlier")?,
        })
    };
    rows.iter().map(given).collect()
}

/// The draft that came with this message.
pub(crate) async fn given_with(
    tx: &mut SqliteConnection,
    message: i64,
) -> Result<Option<DraftView>> {
    let row = sqlx::query(&format!("{GIVEN} WHERE m.seq=?"))
        .bind(message)
        .fetch_optional(tx)
        .await?;
    row.as_ref().map(view).transpose()
}

/// What a Lead gets of the drafts that came with these messages. Those that came with a message that
/// waits are first. Each has its title and outcome, and as much of its design as there is room for.
pub(crate) async fn read_for_lead(
    tx: &mut SqliteConnection,
    talk: &[TalkView],
) -> Result<Vec<DraftForLead>> {
    let waits =
        |line: &&TalkView| matches!(line.state, Some(TalkState::Waits | TalkState::WithLead));
    let (waiting, others): (Vec<_>, Vec<_>) = talk.iter().partition(waits);
    let mut room = DRAFTS_FOR_LEAD;
    let mut drafts = vec![];
    for line in waiting.into_iter().chain(others.into_iter().rev()) {
        if line.draft.is_none() {
            continue;
        }
        let Some(draft) = given_with(tx, line.seq).await? else {
            continue;
        };
        let all = draft.design.chars().count();
        let gets = all.min(room);
        room -= gets;
        drafts.push(DraftForLead {
            left_out: (all - gets) as i64,
            design: draft.design.chars().take(gets).collect(),
            number: draft.number,
            tool: draft.tool,
            title: draft.title,
            outcome: draft.outcome,
        });
    }
    Ok(drafts)
}

fn view(row: &SqliteRow) -> Result<DraftView> {
    Ok(DraftView {
        number: row.try_get("number")?,
        reader: row.try_get("reader")?,
        tool: row.try_get("tool")?,
        project: row.try_get("project")?,
        title: row.try_get("title")?,
        outcome: row.try_get("outcome")?,
        design: row.try_get("design")?,
        at: row.try_get("at")?,
        goes_at: row.try_get("goes_at")?,
    })
}

impl Store {
    /// The owner lets a tool leave drafts, or not any more. Those that it left stay. `choice` is
    /// [`crate::ReaderView::choice`] as it was on screen.
    pub async fn let_draft(
        &self,
        tap: Tap<'_>,
        reader: &str,
        allow: bool,
        choice: i64,
    ) -> Result<Tapped<()>> {
        let what = json(&("reader drafts", reader, allow, choice));
        let mut tx = self.write().await?;
        if let Some(earlier) = tap.earlier(&mut tx, &what, Touches::NoWork).await? {
            return Ok(earlier.into());
        }
        let now: Option<(i64, bool)> =
            sqlx::query_as("SELECT choice, ended_at IS NULL FROM readers WHERE space=? AND id=?")
                .bind(tap.space)
                .bind(reader)
                .fetch_optional(&mut *tx)
                .await?;
        match now {
            None => return Ok(Refusal::Missing.into()),
            Some(now) if now != (choice, true) => return Ok(Refusal::Outdated.into()),
            Some(_) => {}
        }
        sqlx::query("UPDATE readers SET may_draft=?, choice=choice+1 WHERE space=? AND id=?")
            .bind(allow)
            .bind(tap.space)
            .bind(reader)
            .execute(&mut *tx)
            .await?;
        tap.record(&mut tx, &what, reader, None).await?;
        tx.commit().await?;
        Ok(Tapped::Done(()))
    }

    /// The tool behind `token` writes down a task for the owner. It changes nothing else. The same
    /// `call` again leaves nothing new.
    pub async fn leave_draft(
        &self,
        space: &str,
        token: &str,
        call: &str,
        new: NewDraft<'_>,
    ) -> Result<Left> {
        let mut tx = self.write().await?;
        let reader: Option<(String, bool)> = sqlx::query_as(
            "SELECT id, may_draft FROM readers WHERE space=? AND token=? AND ended_at IS NULL",
        )
        .bind(space)
        .bind(token)
        .fetch_optional(&mut *tx)
        .await?;
        let Some((reader, may)) = reader else {
            return Ok(Left::NoReader);
        };
        let before: Option<(i64, bool)> = sqlx::query_as(
            "SELECT number, number IN (SELECT number FROM open_drafts) FROM drafts
            WHERE space=? AND reader=? AND call=?",
        )
        .bind(space)
        .bind(&reader)
        .bind(call)
        .fetch_optional(&mut *tx)
        .await?;
        match before {
            Some((number, true)) => return Ok(Left::Here { number, new: false }),
            Some((number, false)) => return Ok(Left::Ended(number)),
            None => {}
        }
        if !may {
            return Ok(Left::NotAllowed);
        }
        let known: bool = sqlx::query_scalar(
            "SELECT EXISTS (SELECT 1 FROM projects WHERE space=?1 AND id=?2)
                AND NOT EXISTS (SELECT 1 FROM archived_projects WHERE space=?1 AND project=?2)",
        )
        .bind(space)
        .bind(new.project)
        .fetch_one(&mut *tx)
        .await?;
        if !known {
            return Ok(Left::NoProject);
        }
        end_old(&mut tx).await?;
        let waiting: i64 =
            sqlx::query_scalar("SELECT count(*) FROM open_drafts WHERE space=? AND reader=?")
                .bind(space)
                .bind(&reader)
                .fetch_one(&mut *tx)
                .await?;
        if waiting >= MOST_DRAFTS {
            tx.commit().await?;
            return Ok(Left::TooMany);
        }
        let number = sqlx::query_scalar(
            "INSERT INTO drafts(space,reader,call,project,title,outcome,design)
            VALUES (?,?,?,?,?,?,?) RETURNING number",
        )
        .bind(space)
        .bind(&reader)
        .bind(call)
        .bind(new.project)
        .bind(new.title)
        .bind(new.outcome)
        .bind(new.design)
        .fetch_one(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(Left::Here { number, new: true })
    }

    /// Those that wait for the owner, the oldest first.
    pub async fn drafts(&self, space: &str) -> Result<Vec<DraftView>> {
        let rows = sqlx::query(
            "SELECT d.*, r.name AS tool FROM open_drafts d
            JOIN readers r ON r.space=d.space AND r.id=d.reader
            WHERE d.space=? ORDER BY d.number",
        )
        .bind(space)
        .fetch_all(&self.0)
        .await?;
        rows.iter().map(view).collect()
    }

    /// One that waits, or that the owner gave to a Lead, with the project of that Lead.
    pub async fn draft(
        &self,
        space: &str,
        number: i64,
    ) -> Result<Option<(DraftView, Option<String>)>> {
        let mut tx = self.0.begin().await?;
        let given = sqlx::query(&format!("{GIVEN} WHERE d.space=? AND d.number=?"))
            .bind(space)
            .bind(number)
            .fetch_optional(&mut *tx)
            .await?;
        if let Some(row) = given {
            return Ok(Some((view(&row)?, Some(row.try_get("given_to")?))));
        }
        let waits = sqlx::query(
            "SELECT d.*, r.name AS tool FROM open_drafts d
            JOIN readers r ON r.space=d.space AND r.id=d.reader WHERE d.space=? AND d.number=?",
        )
        .bind(space)
        .bind(number)
        .fetch_optional(&mut *tx)
        .await?;
        Ok(match waits {
            Some(row) => Some((view(&row)?, None)),
            None => None,
        })
    }

    /// The owner has it before them, so its time begins again.
    pub async fn opened_draft(&self, tap: Tap<'_>, number: i64) -> Result<Tapped<()>> {
        let what = json(&("draft opened", number));
        self.draft_tap(tap, &what, number, async |tx| {
            let opened = sqlx::query(
                "UPDATE drafts SET opened_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
                WHERE number IN (SELECT number FROM open_drafts WHERE space=? AND number=?)",
            );
            let opened = opened.bind(tap.space).bind(number).execute(tx).await?;
            Ok(opened.rows_affected() > 0)
        })
        .await
    }

    pub async fn throw_away_draft(&self, tap: Tap<'_>, number: i64) -> Result<Tapped<()>> {
        let what = json(&("draft thrown away", number));
        self.draft_tap(tap, &what, number, async |tx| {
            end(tx, tap.space, number, End::ThrownAway).await
        })
        .await
    }

    async fn draft_tap(
        &self,
        tap: Tap<'_>,
        what: &str,
        number: i64,
        change: impl AsyncFnOnce(&mut SqliteConnection) -> Result<bool>,
    ) -> Result<Tapped<()>> {
        let mut tx = self.write().await?;
        if let Some(earlier) = tap.earlier(&mut tx, what, Touches::NoWork).await? {
            return Ok(earlier.into());
        }
        if !change(&mut tx).await? {
            let known: bool = sqlx::query_scalar(
                "SELECT EXISTS (SELECT 1 FROM drafts WHERE space=? AND number=?)",
            )
            .bind(tap.space)
            .bind(number)
            .fetch_one(&mut *tx)
            .await?;
            return Ok(match known {
                true => Refusal::Outdated.into(),
                false => Refusal::Missing.into(),
            });
        }
        let about = number.to_string();
        tap.record(&mut tx, what, &about, None).await?;
        tx.commit().await?;
        Ok(Tapped::Done(()))
    }

    /// Whether there were any. Call it now and then: only this takes the text of an old one away, and
    /// only then it stays gone if the clock is set back.
    pub async fn end_old_drafts(&self) -> Result<bool> {
        let mut tx = self.write().await?;
        let ended = end_old(&mut tx).await?;
        tx.commit().await?;
        Ok(ended)
    }

    /// A draft given to this project's Lead, even after it has left the comparison on the page.
    pub async fn matches_given_draft(
        &self,
        space: &str,
        project: &str,
        text: &str,
    ) -> Result<bool> {
        sqlx::query_scalar(
            "SELECT EXISTS (SELECT 1 FROM drafts d JOIN given_drafts g ON g.draft=d.number
             JOIN lead_messages m ON m.seq=g.message
             WHERE d.space=?1 AND m.project=?2
             AND trim(replace(d.design, char(13)||char(10), char(10)), char(9,10,13,32))
               = trim(replace(?3, char(13)||char(10), char(10)), char(9,10,13,32)))",
        )
        .bind(space)
        .bind(project)
        .bind(text)
        .fetch_one(&self.0)
        .await
    }

    /// The tasks whose first text a connected tool wrote.
    pub async fn drafted_tasks(&self, space: &str) -> Result<Vec<String>> {
        sqlx::query_scalar(
            "SELECT task FROM drafts WHERE space=?1 AND task IS NOT NULL
            UNION SELECT task FROM draft_tasks WHERE space=?1",
        )
        .bind(space)
        .fetch_all(&self.0)
        .await
    }
}
