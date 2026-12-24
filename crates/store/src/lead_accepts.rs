//! A result that the project's Lead may accept, because the owner allowed it for this phase. See
//! decision 012. The Lead only says yes or gives it to the owner. Whether it may is looked at again
//! in the step that stores its yes.

use orchard_core::{
    RoutePolicy,
    accept::{Checks, Seen, Who, doubts},
    delivery::RESULT,
    document::says_something_about,
    lead::{MINUTES, Skip},
    phase::Status,
    review::Word,
    touched::Touched,
};
use sqlx::{Error, Result, Row, SqliteConnection};

use crate::{
    Store,
    checks::{CheckState, required_checks},
    commands::{Refusal, Tap, Tapped, Touches},
    events::HostEvent,
    leads::{Lead, may_act, withdraw_refused},
    pauses::For,
    results::{Decided, Proposal},
    values::{from_json, json},
    who_accepts::{InForce, in_force},
    workers::Worker,
};

/// A new result under a setting that lets the Lead accept it. The Host says which files changed.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ToOffer {
    pub result: String,
    pub project: String,
    /// Where the work of the phase began.
    pub base: String,
    pub commit: String,
    /// What the checks run, each as program and arguments.
    pub commands: Vec<Vec<String>>,
}

/// How the owner sees that a result is or was with the Lead.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct OfferView {
    pub with_lead: bool,
    /// Why the owner has it. Empty also if they took the setting back or decided it.
    pub because: String,
    /// What the Lead wrote when it handed it up.
    pub note: String,
    pub touched: Touched,
}

#[derive(Debug, PartialEq, Eq)]
pub enum LeadAnswer {
    /// It is stored. The same call again gives the same.
    Done,
    /// Nothing was accepted, and the owner decides. This says why in plain words, or is empty if the
    /// owner did something themselves.
    OwnerHasIt(String),
    /// This run of the Lead was not given such a result, or nobody can decide it now.
    Missing,
    /// It has to say why.
    NoReason,
    Fenced,
}

/// Which of the results that are with a Lead.
#[derive(Clone, Copy)]
pub(crate) enum Which<'a> {
    OfProject(&'a str),
    TakenIn(&'a str),
    HeldIn(&'a str),
    With(&'a str),
    /// With this Lead or with any, and due by this second.
    Due(Option<&'a str>, i64),
    One(&'a str),
}

/// Give them to the owner, with the reason, and return how many it were.
pub(crate) async fn to_owner(
    tx: &mut SqliteConnection,
    space: &str,
    which: Which<'_>,
    why: &str,
) -> Result<u64> {
    let (these, id, until) = match which {
        Which::OfProject(id) => ("project=?3", Some(id), i64::MAX),
        Which::TakenIn(id) => ("project=?3 AND taken=1", Some(id), i64::MAX),
        Which::HeldIn(id) => (
            "project=?3 AND asks IN (SELECT p.id FROM held_tasks h
                JOIN phases p USING(space,task) WHERE p.space=?2)",
            Some(id),
            i64::MAX,
        ),
        Which::With(id) => ("lead=?3", Some(id), i64::MAX),
        Which::Due(id, until) => ("lead=coalesce(?3,lead)", id, until),
        Which::One(id) => ("result=?3", Some(id), i64::MAX),
    };
    let given = sqlx::query(&format!(
        "UPDATE result_offers SET owner_because=?1 WHERE space=?2 AND result IN
            (SELECT result FROM lead_queue WHERE space=?2 AND deadline<=?4 AND {these})"
    ))
    .bind(why)
    .bind(space)
    .bind(id)
    .bind(until)
    .execute(tx)
    .await?;
    Ok(given.rows_affected())
}

fn kept(touched: &Touched) -> String {
    json(&(&touched.steering, &touched.checks, &touched.others))
}

fn read(touched: &str) -> Result<Touched> {
    let (steering, checks, others) = from_json(touched)?;
    Ok(Touched {
        steering,
        checks,
        others,
    })
}

impl Store {
    /// The results that came since the owner let the Lead accept such ones, oldest first. Each has
    /// all its checks behind it, and nobody was given it yet. Pass each to [`Store::offer_result`].
    pub async fn results_to_offer(&self, space: &str) -> Result<Vec<ToOffer>> {
        let mut tx = self.0.begin().await?;
        let rows = sqlx::query(
            "SELECT r.id, r.phase, r.files, f.project, f.started_from,
            (SELECT json_group_array(json_extract(s.item,'$[1]')) FROM check_states s
                WHERE s.space=r.space AND s.phase=r.phase AND s.files=r.files) AS commands
            FROM results r JOIN phase_facts f USING(space,phase)
            JOIN tasks t ON t.space=f.space AND t.id=f.task
            JOIN who_accepts w ON w.space=t.space AND w.project=t.project
                AND w.snapshot=t.snapshot AND w.ended_at IS NULL AND r.at>=w.set_at
            WHERE r.space=? AND r.decision IS NULL AND r.superseded=0
            AND r.publication=f.publication
            AND NOT EXISTS (SELECT 1 FROM drops x WHERE x.space=t.space AND x.task=t.id
                AND x.taken_up IS NULL)
            AND NOT EXISTS (SELECT 1 FROM result_offers o WHERE o.space=r.space AND o.result=r.id)
            AND NOT EXISTS (SELECT 1 FROM check_states s WHERE s.space=r.space
                AND s.phase=r.phase AND s.files=r.files AND s.state IN ('waiting','running'))
            GROUP BY r.id ORDER BY r.rowid",
        )
        .bind(space)
        .fetch_all(&mut *tx)
        .await?;
        let mut all = vec![];
        for row in rows {
            if for_lead(&mut tx, space, row.try_get("phase")?)
                .await?
                .is_none()
            {
                continue;
            }
            let commands: Vec<Vec<String>> = from_json(row.try_get("commands")?)?;
            let commit: String = row.try_get("files")?;
            let base: Option<String> = row.try_get("started_from")?;
            all.push(ToOffer {
                result: row.try_get("id")?,
                project: row.try_get("project")?,
                base: base.unwrap_or_else(|| commit.clone()),
                commit,
                commands,
            });
        }
        Ok(all)
    }

    /// Give a result of [`Store::results_to_offer`] to the project's Lead, or let the owner have it
    /// with the reason. A Lead gets it by the rule for questions, and it counts as one. `touched` is
    /// about exactly its commit. This starts nothing. [`Store::start_lead`] does.
    pub async fn offer_result(
        &self,
        space: &str,
        result: &str,
        touched: &Touched,
        policy: RoutePolicy,
    ) -> Result<bool> {
        let mut tx = self.write().await?;
        let touches = Touches::Result(result);
        if touches.refused(&mut tx, space).await?.is_some() {
            return Ok(false);
        }
        let Some(found) = Proposal::read(&mut tx, space, result).await? else {
            return Ok(false);
        };
        let Some(setting) = for_lead(&mut tx, space, &found.phase).await? else {
            return Ok(false);
        };
        let new = sqlx::query(
            "INSERT INTO result_offers(space,result,setting,touched,deadline)
            VALUES (?,?,?,?,unixepoch()+60*?) ON CONFLICT DO NOTHING",
        )
        .bind(space)
        .bind(result)
        .bind(setting.number)
        .bind(kept(touched))
        .bind(MINUTES)
        .execute(&mut *tx)
        .await?;
        let waits = found.facts.status == Status::Result && found.waits(&found.files);
        if new.rows_affected() == 0 || !waits {
            return Ok(false);
        }
        let project = &found.facts.project;
        let lead = Lead::read(&mut tx, space, project).await?;
        let because = match &lead {
            None => Some("The project has no Lead.".into()),
            Some(lead) => {
                let why = may_have(&mut tx, space, lead, &found, result, policy).await?;
                match why {
                    Some(why) => Some(why.into()),
                    None => {
                        why_owner(
                            &mut tx,
                            space,
                            &found,
                            result,
                            &setting,
                            touched,
                            &lead.account,
                        )
                        .await?
                    }
                }
            }
        };
        let given = because.is_none();
        match (lead, because) {
            (Some(lead), None) => {
                let summary: String =
                    sqlx::query_scalar("SELECT summary FROM results WHERE space=? AND id=?")
                        .bind(space)
                        .bind(result)
                        .fetch_one(&mut *tx)
                        .await?;
                sqlx::query(
                    "UPDATE projects SET lead_questions=lead_questions+1 WHERE space=? AND id=?",
                )
                .bind(space)
                .bind(project)
                .execute(&mut *tx)
                .await?;
                let event = HostEvent {
                    artifact: result,
                    kind: RESULT,
                    revision: &found.publication.to_string(),
                    value: &summary,
                    ..HostEvent::default()
                };
                event.send(&mut tx, space, &lead.phase).await?;
            }
            (_, because) => {
                sqlx::query("UPDATE result_offers SET owner_because=? WHERE space=? AND result=?")
                    .bind(because)
                    .bind(space)
                    .bind(result)
                    .execute(&mut *tx)
                    .await?;
            }
        }
        tx.commit().await?;
        Ok(given)
    }

    /// The Lead accepts a result that it was given, with its reason. Everything that would give it to
    /// the owner is looked at again here, so also what changed since the Lead read it. Like the
    /// owner's own yes it starts nothing. `policy` is the Host's for the Lead's account.
    pub async fn accept_as_lead(
        &self,
        lead: &Worker,
        result: &str,
        reason: &str,
        policy: RoutePolicy,
    ) -> Result<LeadAnswer> {
        let space = &lead.space;
        let reason = reason.trim();
        let mut tx = self.write().await?;
        let (found, touched) = match open_for(&mut tx, lead, result, None, policy).await? {
            Ok(open) => open,
            Err(answer) => {
                // What it may not have any more is with the owner now.
                tx.commit().await?;
                return Ok(answer);
            }
        };
        if reason.is_empty() {
            return Ok(LeadAnswer::NoReason);
        }
        if found.facts.status != Status::Result {
            return Ok(LeadAnswer::Missing);
        }
        let setting = for_lead(&mut tx, space, &found.phase).await?;
        // The queue has it only as long as its setting counts, and a phase has only one.
        let setting =
            setting.ok_or_else(|| Error::Decode("a result is with a Lead by no right".into()))?;
        let account: String = sqlx::query_scalar(
            "SELECT account FROM runs WHERE space=? AND phase=? AND generation=?",
        )
        .bind(space)
        .bind(&lead.phase)
        .bind(lead.generation)
        .fetch_one(&mut *tx)
        .await?;
        let why = why_owner(&mut tx, space, &found, result, &setting, &touched, &account).await?;
        if let Some(why) = why {
            to_owner(&mut tx, space, Which::One(result), &why).await?;
            tx.commit().await?;
            return Ok(LeadAnswer::OwnerHasIt(why));
        }
        let decided = Decided {
            verdict: "accepted",
            by: &account,
            note: "",
            despite_checks: false,
            role: "lead",
            permission: "setting",
            setting: Some(setting.number),
            generation: Some(lead.generation),
            reason,
        };
        found.decide(&mut tx, space, result, &decided).await?;
        tx.commit().await?;
        Ok(LeadAnswer::Done)
    }

    /// The Lead leaves a result to the owner, with a note, such as what it recommends.
    pub async fn hand_up_result(
        &self,
        lead: &Worker,
        result: &str,
        note: &str,
        policy: RoutePolicy,
    ) -> Result<LeadAnswer> {
        let (space, note) = (&lead.space, note.trim());
        let mut tx = self.write().await?;
        if let Err(answer) = open_for(&mut tx, lead, result, Some(note), policy).await? {
            tx.commit().await?;
            return Ok(answer);
        }
        if note.is_empty() {
            return Ok(LeadAnswer::NoReason);
        }
        to_owner(
            &mut tx,
            space,
            Which::One(result),
            "The Lead leaves it to you.",
        )
        .await?;
        sqlx::query("UPDATE result_offers SET lead_note=? WHERE space=? AND result=?")
            .bind(note)
            .bind(space)
            .bind(result)
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(LeadAnswer::Done)
    }

    /// The owner decides this result themselves. The answer of a Lead that has it is refused from
    /// then on.
    pub async fn take_result(&self, tap: Tap<'_>, result: &str) -> Result<Tapped<()>> {
        let what = json(&("take result", result));
        let mut tx = self.write().await?;
        if let Some(earlier) = tap.earlier(&mut tx, &what, Touches::Result(result)).await? {
            return Ok(earlier.into());
        }
        let Some(found) = Proposal::read(&mut tx, tap.space, result).await? else {
            return Ok(Refusal::Missing.into());
        };
        let why = "You took it over from the Lead.";
        if to_owner(&mut tx, tap.space, Which::One(result), why).await? == 0 {
            return Ok(Refusal::Outdated.into());
        }
        tap.record(&mut tx, &what, result, Some(&found.facts.project))
            .await?;
        tx.commit().await?;
        Ok(Tapped::Done(()))
    }

    /// `None` if no setting ever gave it to a Lead.
    pub async fn result_offer(&self, space: &str, result: &str) -> Result<Option<OfferView>> {
        let row: Option<(bool, String, String, String)> = sqlx::query_as(
            "SELECT EXISTS (SELECT 1 FROM lead_queue q WHERE q.space=o.space
                AND q.result=o.result),
            coalesce(owner_because,''), lead_note, touched
            FROM result_offers o WHERE space=? AND result=?",
        )
        .bind(space)
        .bind(result)
        .fetch_optional(&self.0)
        .await?;
        let view = |(with_lead, because, note, touched): (bool, String, String, String)| {
            Ok(OfferView {
                with_lead,
                because,
                note,
                touched: read(&touched)?,
            })
        };
        row.map(view).transpose()
    }
}

/// The setting of this phase, if it lets the Lead accept.
async fn for_lead(tx: &mut SqliteConnection, space: &str, phase: &str) -> Result<Option<InForce>> {
    let setting = in_force(tx, space, phase).await?;
    Ok(setting.filter(|one| one.accepts.who == Who::LeadWhenSure))
}

/// Why this Lead gets no results now, by the rule for questions.
async fn may_have(
    tx: &mut SqliteConnection,
    space: &str,
    lead: &Lead,
    found: &Proposal,
    result: &str,
    policy: RoutePolicy,
) -> Result<Option<&'static str>> {
    let by_itself: bool = sqlx::query_scalar(
        "SELECT w.automatic FROM results r JOIN workers w USING(space,phase,generation)
        WHERE r.space=? AND r.id=?",
    )
    .bind(space)
    .bind(result)
    .fetch_one(&mut *tx)
    .await?;
    if by_itself {
        return Ok(Some("You did not start the run that made it."));
    }
    let start = For::Phase(&found.phase);
    let may = lead.may_take(tx, policy, lead.questions, start).await?;
    Ok(may.err().map(Skip::words))
}

/// A result that this very run of the Lead was given and that it may still answer. `handed_up` is its
/// note, or `None` for a yes.
async fn open_for(
    tx: &mut SqliteConnection,
    lead: &Worker,
    result: &str,
    handed_up: Option<&str>,
    policy: RoutePolicy,
) -> Result<std::result::Result<(Proposal, Touched), LeadAnswer>> {
    let space = &lead.space;
    if !may_act(tx, lead).await? {
        return Ok(Err(LeadAnswer::Fenced));
    }
    withdraw_refused(tx, lead, policy).await?;
    type Row = (String, Option<String>, String, bool, bool);
    let row: Option<Row> = sqlx::query_as(
        "SELECT o.touched, o.owner_because, o.lead_note, EXISTS (SELECT 1 FROM lead_queue q
            WHERE q.space=o.space AND q.result=o.result AND q.lead=d.phase) AS open,
        EXISTS (SELECT 1 FROM result_decisions x WHERE x.space=o.space AND x.result=o.result
            AND x.role='lead' AND x.generation=d.generation) AS decided
        FROM result_offers o JOIN events e ON e.space=o.space AND e.artifact=o.result AND e.kind=?
        JOIN deliveries d ON d.space=e.space AND d.seq=e.seq
        WHERE o.space=? AND o.result=? AND d.phase=? AND d.generation=?",
    )
    .bind(RESULT)
    .bind(space)
    .bind(result)
    .bind(&lead.phase)
    .bind(lead.generation)
    .fetch_optional(&mut *tx)
    .await?;
    let Some((touched, because, note, open, decided)) = row else {
        return Ok(Err(LeadAnswer::Missing));
    };
    let is_repeat = match handed_up {
        None => decided,
        Some(now) => !now.is_empty() && now == note,
    };
    if is_repeat {
        // The answer to the first call was lost.
        return Ok(Err(LeadAnswer::Done));
    }
    if !open {
        return Ok(Err(LeadAnswer::OwnerHasIt(because.unwrap_or_default())));
    }
    if Touches::Result(result).refused(tx, space).await?.is_some() {
        return Ok(Err(LeadAnswer::Missing));
    }
    let found = Proposal::read(tx, space, result).await?;
    Ok(match found.filter(|found| found.waits(&found.files)) {
        Some(found) => Ok((found, read(&touched)?)),
        None => Err(LeadAnswer::Missing),
    })
}

/// Everything that speaks for the owner, as one text, or `None`. All of it is read in the step that
/// acts on it.
async fn why_owner(
    tx: &mut SqliteConnection,
    space: &str,
    found: &Proposal,
    result: &str,
    setting: &InForce,
    touched: &Touched,
    account: &str,
) -> Result<Option<String>> {
    let checks = required_checks(tx, space, &found.phase, &found.files).await?;
    let checks = match &checks[..] {
        [] => Checks::None,
        all if all.iter().all(|(_, state, _)| *state == CheckState::Pass) => Checks::Passed,
        _ => Checks::NotPassed,
    };
    // A review that said no about this commit counts also after somebody asked for another one.
    let reviews: Vec<(String, String, bool)> = sqlx::query_as(
        "SELECT r.phase, r.review, r.superseded=0 AND r.decision IS NOT 'sent_back'
        FROM results r JOIN phases p ON p.space=r.space AND p.id=r.phase
        WHERE r.space=? AND p.task=? AND r.files=? AND r.publication=?
        AND r.review IS NOT NULL ORDER BY r.rowid",
    )
    .bind(space)
    .bind(found.task())
    .bind(&found.files)
    .bind(found.publication)
    .fetch_all(&mut *tx)
    .await?;
    let newest = reviews.iter().rfind(|(.., counts)| *counts);
    let review = newest.and_then(|(_, word, _)| Word::named(word));
    let review_steered = match newest {
        Some((phase, ..)) => lead_answered(tx, space, phase).await?,
        None => false,
    };
    let (gaps, sent_back, design): (String, i64, String) = sqlx::query_as(
        "SELECT r.gaps, (SELECT count(*) FROM results o JOIN result_decisions d
            ON d.space=o.space AND d.result=o.id
            WHERE o.space=r.space AND o.phase=r.phase AND d.role='lead' AND o.decision='sent_back'
            AND o.rowid>(SELECT coalesce(max(b.rowid),0) FROM results b JOIN result_decisions c
                ON c.space=b.space AND c.result=b.id
                WHERE b.space=r.space AND b.phase=r.phase AND c.role='owner')),
        (SELECT v.text FROM phases p
            JOIN publications u ON u.space=p.space AND u.task=p.task AND u.number=r.publication
            JOIN revisions v ON v.space=u.space AND v.task=u.task AND v.number=u.revision
            WHERE p.space=r.space AND p.id=r.phase)
        FROM results r WHERE r.space=? AND r.id=?",
    )
    .bind(space)
    .bind(result)
    .fetch_one(&mut *tx)
    .await?;
    let seen = Seen {
        checks,
        review,
        found_something: (reviews.iter()).any(|(_, word, _)| word == Word::Findings.name()),
        review_steered,
        names_gaps: !from_json::<Vec<String>>(&gaps)?.is_empty(),
        lead_answered: lead_answered(tx, space, &found.phase).await?,
        sent_back: usize::try_from(sent_back).unwrap_or(usize::MAX),
        design_says: &says_something_about(&design),
        same_account: setting.lead.as_deref() == Some(account),
        touched,
    };
    let all = doubts(&setting.accepts.needs, &seen);
    let words: Vec<_> = all.iter().map(|doubt| doubt.words()).collect();
    Ok((!words.is_empty()).then(|| words.join(" ")))
}

/// Whether the Lead answered a question of this phase, and the owner did not answer it since.
async fn lead_answered(tx: &mut SqliteConnection, space: &str, phase: &str) -> Result<bool> {
    sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM requests q JOIN phases p ON p.space=q.space AND p.id=q.phase
            JOIN answers a ON a.space=q.space AND a.request=q.id AND a.kind='interpretation'
            WHERE q.space=? AND q.phase=? AND q.generation>p.redo_after
            AND NOT EXISTS (SELECT 1 FROM answers o WHERE o.space=q.space AND o.request=q.id
                AND o.kind='decision'))",
    )
    .bind(space)
    .bind(phase)
    .fetch_one(tx)
    .await
}
