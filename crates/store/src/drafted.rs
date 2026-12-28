//! What is or was a draft, and the owner's yes to what is there after that. See
//! [`orchard_core::artifact::Drafted`].

use orchard_core::artifact::{Drafted, Value, Values};
use sha2::{Digest, Sha256};
use sqlx::{Result, SqliteConnection};

use crate::{
    OfKind, Store,
    artifact_actions::{count_anew, only_archived},
    artifacts::values,
    commands::{Refusal, Tap, Tapped, Touches},
    values::json,
};

/// With this in a query, `a` is an artifact, and this says whether Orchard itself put a later commit
/// there than the one that was read last, or is at it.
macro_rules! overtaken {
    () => {
        "EXISTS (SELECT 1 FROM sendings s JOIN sendings n ON n.space=s.space AND n.rowid>s.rowid
            AND (n.host, n.repository, n.onto)=(s.host, s.repository, coalesce(s.number, s.onto))
            AND n.commit_id<>s.commit_id AND (n.state='sending' OR n.branch_there<>'no')
            WHERE s.space=a.space AND s.commit_id=a.version)"
    };
}

/// The same for whether a yes counts for what is there. One day something else than a tap may give it,
/// and that counts only once somebody lets it.
pub(crate) const HAS_YES: &str = concat!(
    "(EXISTS (SELECT 1 FROM draft_yeses y WHERE y.space=a.space AND y.artifact=a.id
        AND y.version=a.version AND y.by='owner' AND y.ended IS NULL) AND NOT ",
    overtaken!(),
    ")"
);

/// What the owner says yes to.
#[derive(Clone, Copy, Debug)]
pub struct DraftYes<'a> {
    pub artifact: &'a str,
    /// What was on screen.
    pub version: &'a str,
    /// What the owner read that their rules do there from then on.
    pub names: &'a [String],
    pub kind: &'a OfKind,
}

impl Store {
    /// It was a draft, and somebody else than the owner ended that, or it is another version since. The
    /// owner lets their rules act at exactly this one.
    pub async fn say_yes_after_draft(
        &self,
        tap: Tap<'_>,
        yes: DraftYes<'_>,
        now: i64,
    ) -> Result<Tapped<()>> {
        let what = json(&("yes after a draft", yes.artifact, yes.version));
        let mut tx = self.write().await?;
        if let Some(earlier) = tap.earlier(&mut tx, &what, Touches::NoWork).await? {
            return Ok(earlier.into());
        }
        let found: Option<(String, String, bool, bool, bool)> = sqlx::query_as(&format!(
            "SELECT version, fields, was_draft, gone=0 AND why IS NULL AND read_at IS NOT NULL,
                {HAS_YES} FROM artifacts a WHERE space=? AND id=?"
        ))
        .bind(tap.space)
        .bind(yes.artifact)
        .fetch_optional(&mut *tx)
        .await?;
        let Some((version, fields, was, readable, has)) = found else {
            return Ok(Refusal::Missing.into());
        };
        if only_archived(&mut *tx, tap.space, yes.artifact).await? {
            return Ok(Refusal::ProjectArchived.into());
        }
        let is = Drafted::of(yes.kind.draft.as_ref(), &values(&fields)?, was, has);
        let overtaken = is_overtaken(&mut tx, tap.space, yes.artifact).await?;
        if !readable || overtaken || version != yes.version || is != Drafted::Unapproved {
            return Ok(Refusal::Outdated.into());
        }
        keep_yes(&mut tx, tap, yes, None, now).await?;
        count_anew(&mut tx, tap.space, yes.artifact).await?;
        tap.record(&mut tx, &what, yes.artifact, None).await?;
        tx.commit().await?;
        Ok(Tapped::Done(()))
    }

    /// Orchard lost the answer when it opened this one, and somebody gave it another target since. So it
    /// is not what was sent, but it is the same draft.
    pub async fn found_elsewhere(&self, space: &str, sending: &str, number: i64) -> Result<()> {
        let mut tx = self.write().await?;
        let link: Option<String> = sqlx::query_scalar(
            "SELECT 'https://' || s.host || '/' || s.repository || '/pull/' || ?1 FROM sendings s
            JOIN drafts_sent d ON d.space=s.space AND d.id=s.id WHERE s.space=?2 AND s.id=?3",
        )
        .bind(number)
        .bind(space)
        .bind(sending)
        .fetch_optional(&mut *tx)
        .await?;
        let Some(link) = link else { return Ok(()) };
        sqlx::query("INSERT OR IGNORE INTO drafts_known(space,mark) VALUES (?,?)")
            .bind(space)
            .bind(mark_of_link(&link))
            .execute(&mut *tx)
            .await?;
        sqlx::query(
            "UPDATE artifacts SET was_draft=1 WHERE space=? AND was_draft=0 AND lower(link)=lower(?)",
        )
        .bind(space)
        .bind(&link)
        .execute(&mut *tx)
        .await?;
        tx.commit().await
    }
}

/// What the owner sees is not what is there any more, although nobody read that yet.
pub(crate) async fn is_overtaken(
    tx: &mut SqliteConnection,
    space: &str,
    artifact: &str,
) -> Result<bool> {
    sqlx::query_scalar(concat!(
        "SELECT ",
        overtaken!(),
        " FROM artifacts a WHERE space=? AND id=?"
    ))
    .bind(space)
    .bind(artifact)
    .fetch_one(tx)
    .await
}

/// Only for a tap of the owner. `action` is the one that ends the draft, if that is the yes.
pub(crate) async fn keep_yes(
    tx: &mut SqliteConnection,
    tap: Tap<'_>,
    yes: DraftYes<'_>,
    action: Option<&str>,
    now: i64,
) -> Result<()> {
    sqlx::query(
        "UPDATE draft_yeses SET ended='renewed' WHERE space=? AND artifact=? AND ended IS NULL",
    )
    .bind(tap.space)
    .bind(yes.artifact)
    .execute(&mut *tx)
    .await?;
    sqlx::query(
        "INSERT INTO draft_yeses(space,artifact,version,by,who,names,action,at)
        VALUES (?,?,?,'owner',?,?,?,?)",
    )
    .bind(tap.space)
    .bind(yes.artifact)
    .bind(yes.version)
    .bind(tap.owner)
    .bind(json(&yes.names))
    .bind(action)
    .bind(now)
    .execute(tx)
    .await?;
    Ok(())
}

/// One reading, for what it says about a draft.
pub(crate) struct ReadAs<'a> {
    pub kind: &'a OfKind,
    /// The name of the kind, and the ID that it gave this one.
    pub theirs: (&'a str, &'a str),
    pub before: &'a Values,
    pub now: &'a Values,
    pub version: &'a str,
    pub link: Option<&'a str>,
    /// Nobody read it before.
    pub first: bool,
}

/// With this in a query, `?1` is the space and `?6` the address of something that nobody read before.
/// While nobody knows whether a draft was opened, it can be each one there that no sending has.
const CAN_BE_ONE: &str =
    "EXISTS (SELECT 1 FROM sendings s JOIN drafts_sent d ON d.space=s.space AND d.id=s.id
    WHERE s.space=?1 AND s.number IS NULL AND s.onto IS NULL
        AND (s.request_there='maybe' OR s.state='sending' AND s.asked=1)
        AND instr(lower(?6), lower('https://' || s.host || '/' || s.repository || '/pull/'))=1)
    AND NOT EXISTS (SELECT 1 FROM sendings k WHERE k.space=?1 AND k.number IS NOT NULL
        AND lower('https://' || k.host || '/' || k.repository || '/pull/' || k.number)=lower(?6))";

/// Remembers for good that this is or was a draft. If it is one again, an earlier yes ends.
pub(crate) async fn keep_drafted(
    tx: &mut SqliteConnection,
    (space, id): (&str, &str),
    read: ReadAs<'_>,
) -> Result<()> {
    let is = |values: &Values| {
        let field = read.kind.draft.as_ref().map(|of| &of.field)?;
        match values.get(field) {
            Some(Value::YesNo(is)) => Some(*is),
            _ => None,
        }
    };
    let (before, now) = (is(read.before), is(read.now));
    // Orchard can lose the answer of the place, and the repository can get another name before this is
    // linked. So the commit counts too, but only here: a deployment can have the same one.
    let commit = Some(read.version).filter(|one| read.kind.draft.is_some() && !one.is_empty());
    let (kind, theirs) = read.theirs;
    let mut marks = vec![mark_of_id(kind, theirs)];
    marks.extend(read.link.map(mark_of_link));
    marks.extend(commit.map(mark_of_commit));
    sqlx::query(&format!(
        "UPDATE artifacts SET was_draft=1 WHERE space=?1 AND id=?2 AND was_draft=0 AND (?3
            OR ?6 IS NOT NULL AND {CAN_BE_ONE}
            OR EXISTS (SELECT 1 FROM drafts_sent d WHERE d.space=?1 AND d.commit_id=?4)
            OR EXISTS (SELECT 1 FROM drafts_known f WHERE f.space=?1
                AND f.mark IN (SELECT value FROM json_each(?5))))"
    ))
    .bind(space)
    .bind(id)
    .bind(before == Some(true) || now == Some(true))
    .bind(commit)
    .bind(json(&marks))
    .bind(
        read.link
            .filter(|_| read.first && read.kind.draft.is_some()),
    )
    .execute(&mut *tx)
    .await?;
    if before == Some(false) && now == Some(true) {
        sqlx::query(
            "UPDATE draft_yeses SET ended='a_draft_again' WHERE space=? AND artifact=? AND ended IS NULL",
        )
        .bind(space)
        .bind(id)
        .execute(tx)
        .await?;
    }
    Ok(())
}

/// The project is deleted, and with it what says that these were drafts. Whoever adds one of them again
/// begins there as after any draft.
pub(crate) async fn forget_drafts(
    tx: &mut SqliteConnection,
    space: &str,
    tasks: &str,
    artifacts: &str,
) -> Result<()> {
    let known: Vec<(String, String, Option<String>)> = sqlx::query_as(
        "SELECT kind, theirs, link FROM artifacts WHERE space=? AND was_draft=1
            AND id IN (SELECT value FROM json_each(?))",
    )
    .bind(space)
    .bind(artifacts)
    .fetch_all(&mut *tx)
    .await?;
    let sent: Vec<(Option<String>, String)> = sqlx::query_as(
        "SELECT link, commit_id FROM drafts_sent WHERE space=? AND task IN (SELECT value FROM json_each(?))",
    )
    .bind(space)
    .bind(tasks)
    .fetch_all(&mut *tx)
    .await?;
    let mut all = Vec::new();
    for (kind, theirs, link) in &known {
        all.push(mark_of_id(kind, theirs));
        all.extend(link.as_deref().map(mark_of_link));
    }
    for (link, commit) in &sent {
        all.push(mark_of_commit(commit));
        all.extend(link.as_deref().map(mark_of_link));
    }
    sqlx::query("INSERT OR IGNORE INTO drafts_known(space,mark) SELECT ?, value FROM json_each(?)")
        .bind(space)
        .bind(json(&all))
        .execute(tx)
        .await?;
    Ok(())
}

fn mark_of_id(kind: &str, theirs: &str) -> String {
    mark(&format!("id\n{kind}\n{theirs}"))
}

fn mark_of_link(link: &str) -> String {
    mark(&format!("link\n{}", link.to_lowercase()))
}

fn mark_of_commit(commit: &str) -> String {
    mark(&format!("commit\n{commit}"))
}

fn mark(of: &str) -> String {
    let hash = Sha256::digest(of);
    hash.iter().map(|byte| format!("{byte:02x}")).collect()
}
