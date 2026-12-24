//! The project's Lead. It can start without a tap of its own, and only through the store's rule. Nothing here starts one again after a usage limit, a failure or a stop.

use orchard_core::{AccountKind, Budget, RoutePolicy};
use orchard_store::{AccountView, LeadStarted, LeadStatus, ProjectView, Worker};

use super::{Orchard, Reply, SPACE, fault, lock, runner, runs::Why};
use crate::types::Id;

impl Orchard {
    pub(super) async fn account_of(&self, worker: &Worker) -> Reply<AccountView> {
        let standing = self.standing(worker).await?;
        self.account(&standing.account).await
    }

    /// What the Host allows the account of a project's Lead.
    pub(super) async fn lead_policy(&self, project: &str) -> Reply<RoutePolicy> {
        match self.project_view(project).await?.lead {
            Some(lead) => Ok(self.tools.policy(&self.account(&lead.account).await?)),
            None => Ok(RoutePolicy {
                route: AccountKind::StandIn.route(),
                source_allowed: false,
                provider_allowed: false,
                data_allowed: false,
                grant_active: false,
                budget: Budget::Spent,
                balanced: false,
            }),
        }
    }

    /// Where a Lead's notes begin.
    pub(super) async fn empty_notes(&self, project: &str) -> Reply<String> {
        let notes = self.notes_of(project).await?;
        let empty = runner(move || notes.empty_base()).await?;
        Ok(empty.as_str().into())
    }

    /// Starts the Lead if questions wait and it may start by itself. Otherwise the store gives
    /// them to the owner. It also starts it for what the owner wrote while it was at work.
    pub(super) async fn wake_lead(&self, project: &str) {
        self.wake(project, false).await;
    }

    /// What the last Host left waiting. That one can have died before it started the Lead.
    pub(super) async fn wake_lead_again(self, project: ProjectView) {
        let waits = match (project.lead, self.store.unanswered(SPACE).await) {
            (Some(lead), Ok(projects)) => {
                !lead.waiting.is_empty() || projects.contains(&project.id)
            }
            _ => false,
        };
        if waits {
            self.wake(&project.id, true).await;
        }
    }

    async fn wake(&self, project: &str, again: bool) {
        if self.is_closing() {
            return;
        }
        lock(&self.waking).insert(project.to_owned());
        if let Err(refusal) = self.try_wake_lead(project, again).await {
            eprintln!("The Lead of {project} was not started: {}", refusal.message);
        }
        lock(&self.waking).remove(project);
        let waits = self.store.unanswered(SPACE).await;
        if waits.is_ok_and(|projects| projects.contains(project)) {
            // Whether it now waits for the owner is not in the store.
            self.everything_changed();
        }
        self.changed();
    }

    /// The projects in which a message of the owner waits, and only their tap starts the Lead.
    pub(super) async fn leads_to_start(&self) -> Reply<Vec<Id>> {
        let waits = self.store.unanswered(SPACE).await?;
        let projects = self.store.projects(SPACE).await?.into_iter();
        let waking = lock(&self.waking);
        let idle = |project: &ProjectView| {
            let lead = project.lead.as_ref();
            lead.is_some_and(|lead| lead.status != LeadStatus::Working)
        };
        let needs = projects.filter(|project| {
            waits.contains(&project.id) && idle(project) && !waking.contains(&project.id)
        });
        Ok(needs.map(|project| project.id).collect())
    }

    async fn try_wake_lead(&self, project: &str, again: bool) -> Reply<()> {
        let (lead, ready, _turn) = loop {
            let Some(asked) = self.project_view(project).await?.lead else {
                return Ok(());
            };
            let written = (self.store).is_lead_written_to(SPACE, project, &asked.account);
            let written = written.await?;
            let ready = if written {
                // The owner chose this account a while ago, and nobody looks now.
                self.ask_right_now(&asked.account).await.is_ok()
            } else {
                // If it may not start by itself, the store says no in any case.
                !asked.starts_itself || self.ask_before_start(&asked.account).await.is_ok()
            };
            let turn = self.owner_turn.lock().await;
            let Some(lead) = self.project_view(project).await?.lead else {
                return Ok(());
            };
            let now = (self.store).is_lead_written_to(SPACE, project, &lead.account);
            let now = (&lead.account, lead.starts_itself, now.await?);
            // The owner can choose another account or write while the tool thinks.
            if now == (&asked.account, asked.starts_itself, written) {
                break (lead, ready, turn);
            }
        };
        let account = self.account(&lead.account).await?;
        let base = self.empty_notes(project).await?;
        let (mut policy, reach) = (self.tools.policy(&account), self.tools.reach(&account));
        policy.provider_allowed &= ready && self.tools.why_not_start(&account.id).is_none();
        let who = self.tools.who(&account.id);
        let started = if again {
            let wake = (self.store).wake_lead_again(SPACE, project, &base, policy, reach);
            wake.await?
        } else {
            let start = (self.store).start_lead(SPACE, project, &base, policy, reach);
            start.await?
        };
        if let LeadStarted::New(handed) = started {
            fault::point("lead started");
            self.launch(handed.worker, account.id, who);
        }
        Ok(())
    }

    /// Gives the owner what was with a Lead for too long, and ends that Lead.
    pub(super) async fn stop_overdue_leads(&self) {
        let _turn = self.owner_turn.lock().await;
        match self.store.hand_up_overdue(SPACE).await {
            Ok(fenced) => {
                for worker in fenced {
                    self.halt(&worker, Why::TooLate);
                }
            }
            Err(error) => eprintln!("Overdue questions could not be looked up: {error}"),
        }
    }

    /// A Lead that ended may have questions or a message of the owner that arrived meanwhile.
    /// `again` is for a run of an earlier Host, see [`Self::wake_lead_again`].
    pub(super) async fn after_run(&self, worker: &Worker, again: bool) {
        let Ok(standing) = self.standing(worker).await else {
            return;
        };
        if standing.task.is_none() {
            self.wake(&standing.project, again).await;
        }
    }
}
