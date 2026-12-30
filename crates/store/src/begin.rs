//! The first words to the Lead of a project that has none, or that is not there yet. One tap of the
//! owner makes the project, chooses its Lead, keeps the words and starts the Lead, or nothing of it.

use orchard_core::{Disposition, Trigger, lead::may_start_for_owner};
use sqlx::Result;

use crate::{
    Store,
    commands::{Refusal, Tap, Tapped, Touches},
    lead_marks::{self, MarkedLead},
    leads::{Lead, end_overdue},
    pauses::{For, is_same},
    projects::{self, NewProject, dispatch, place_for_lead},
    talk::{Word, say},
    values::json,
    workers::{Handed, Order, with_pause},
};

/// Where the owner wants it.
#[derive(Clone, Copy, Debug)]
pub enum In<'a> {
    /// A project that this tap makes. Its repository is there already. `folder` is what the owner
    /// tapped on, because a repeat of the tap finds only that.
    New {
        project: NewProject<'a>,
        folder: &'a str,
    },
    /// The owner selected an existing checkout and its settings.
    Checkout {
        project: NewProject<'a>,
        folder: &'a str,
    },
    /// One that had no Lead on screen.
    Project(&'a str),
}

#[derive(Clone, Copy, Debug)]
pub struct Begin<'a> {
    pub place: In<'a>,
    /// The words, which are not empty.
    pub word: Word<'a>,
    /// Where the notes of a Lead start.
    pub base: &'a str,
    /// The account of the Lead, and what it asks its tool for, now and later. Workers' questions do
    /// not start it. The owner lets it do that with a tap of its own.
    pub order: Order<'a>,
}

#[derive(Debug, PartialEq, Eq)]
pub struct BegunWithLead {
    pub project: String,
    /// The initiative that the tap made.
    pub initiative: Option<String>,
    pub handed: Handed,
}

impl Store {
    /// See the module. The same tap again gives what [`Store::begun`] reads.
    pub async fn begin_with_lead(
        &self,
        tap: Tap<'_>,
        begin: Begin<'_>,
    ) -> Result<Tapped<BegunWithLead>> {
        let Begin {
            place,
            word,
            base,
            order,
        } = begin;
        let space = tap.space;
        let says = word.says.trim();
        let (new, known) = match place {
            In::Checkout { .. } => (None, None),
            In::New { project, folder } => (Some((project.name, folder)), None),
            In::Project(id) => (None, Some(id)),
        };
        let with = (
            word.thread.map(|up_to| (up_to.thread, up_to.newest)),
            word.about,
            word.initiative,
            word.draft,
        );
        let aim_told = word
            .aim
            .map(|aim| aim.fields().map(|field| field.map(str::to_owned)));
        let what = json(&(
            ("begin-with-lead", new, known, says),
            (order.account, order.asks),
            (with, aim_told),
        ));
        // Keep earlier receipts readable. A checkout also binds the branch, checks and preview.
        let what = match place {
            In::Checkout { project, folder } => json(&(what, project.receipt(folder))),
            _ => what,
        };
        let what = with_pause(what, order.pause);
        let mut tx = self.write().await?;
        let touches = known.map_or(Touches::NoWork, Touches::Project);
        if let Some(earlier) = tap.earlier(&mut tx, &what, touches).await? {
            return Ok(earlier.into());
        }
        if says.is_empty() {
            return Ok(Refusal::NoteNeeded.into());
        }
        let project = match place {
            In::New { project, .. } | In::Checkout { project, .. } => {
                projects::create(&mut tx, space, project).await?
            }
            In::Project(id) => {
                let lead: Option<Option<String>> =
                    sqlx::query_scalar("SELECT lead_account FROM projects WHERE space=? AND id=?")
                        .bind(space)
                        .bind(id)
                        .fetch_optional(&mut *tx)
                        .await?;
                match lead {
                    None => return Ok(Refusal::Missing.into()),
                    // Another window chose one meanwhile, and that may be another one.
                    Some(Some(_)) => return Ok(Refusal::Outdated.into()),
                    Some(None) => {}
                }
                if !is_same(&mut tx, space, id, order.pause.number).await? {
                    return Ok(Refusal::Outdated.into());
                }
                id.to_owned()
            }
        };
        sqlx::query(
            "UPDATE projects SET lead_account=?, lead_starts_itself=0, lead_model=?, lead_effort=?
            WHERE space=? AND id=?",
        )
        .bind(order.account)
        .bind(&order.asks.model)
        .bind(&order.asks.effort)
        .bind(space)
        .bind(&project)
        .execute(&mut *tx)
        .await?;
        place_for_lead(&mut tx, space, &project).await?;
        let chosen = MarkedLead {
            account: order.account.into(),
            model: order.asks.model.clone(),
            effort: order.asks.effort.clone(),
        };
        lead_marks::changed(&mut tx, space, &project, None, Some(chosen), None).await?;
        let answer = dispatch(
            &mut tx,
            space,
            order.account,
            order.policy,
            Trigger::OwnerRequest,
            For::Lead(&project),
        )
        .await?;
        let Some(lead) = Lead::read(&mut tx, space, &project).await? else {
            return Ok(Refusal::NoLead.into());
        };
        // An earlier Lead of this project can still be stopping.
        if end_overdue(&mut tx, space, Some(&lead.phase)).await?.fenced {
            return Ok(Refusal::Outdated.into());
        }
        let initiative = match say(&mut tx, tap, &project, &lead.phase, word).await? {
            Ok((_, made)) => made,
            Err(not) => return Ok(not.into()),
        };
        let answer = answer.unwrap_or(Disposition::Block);
        if let Err(why) = may_start_for_owner(answer, lead.last, lead.settled) {
            return Ok(Refusal::Handoff(why).into());
        }
        let handed = lead
            .start(&mut tx, base, order.policy, order.reach, false)
            .await?;
        // One ID that goes with the project, because its deletion finds the owner's words by that.
        let made = initiative.as_deref().unwrap_or(&project);
        tap.record(&mut tx, &what, made, Some(&project)).await?;
        tx.commit().await?;
        Ok(Tapped::Done(BegunWithLead {
            project,
            initiative,
            handed,
        }))
    }

    /// The project and the initiative that an earlier tap made, by what it left.
    pub async fn begun(&self, space: &str, made: String) -> Result<(String, Option<String>)> {
        let project = sqlx::query_scalar("SELECT project FROM initiatives WHERE space=? AND id=?")
            .bind(space)
            .bind(&made)
            .fetch_optional(&self.0)
            .await?;
        Ok(match project {
            Some(project) => (project, Some(made)),
            None => (made, None),
        })
    }
}
