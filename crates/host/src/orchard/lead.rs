//! The project's Lead: the only worker that starts without a tap, and only through the store's
//! rule. Nothing here starts one again after a usage limit, a failure or a stop.

use orchard_core::{AccountKind, Budget, RoutePolicy, RunFor};
use orchard_store::{AccountView, LeadStarted, LeadView, Worker};

use super::{Orchard, Reply, SPACE, asks::For, fault, runner, runs::Why};

impl Orchard {
    pub(super) async fn account_of(&self, worker: &Worker) -> Reply<AccountView> {
        let standing = self.standing(worker).await?;
        self.account(&standing.account).await
    }

    /// What the Host allows the account of a project's Lead.
    pub(super) async fn lead_policy(&self, project: &str) -> Reply<RoutePolicy> {
        match self.project_view(project).await?.lead {
            Some(lead) => Ok(self.policy(&self.account(&lead.account).await?)),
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
    /// them to the owner.
    pub(super) async fn wake_lead(&self, project: &str) {
        if self.is_closing() {
            return;
        }
        if let Err(refusal) = self.try_wake_lead(project).await {
            eprintln!("The Lead of {project} was not started: {}", refusal.message);
        }
        self.changed();
    }

    async fn try_wake_lead(&self, project: &str) -> Reply<()> {
        let (lead, ready, offered, _turn) = loop {
            let Some(asked) = self.project_view(project).await?.lead else {
                return Ok(());
            };
            let held = self.store.pause_holds_lead(SPACE, project).await?;
            // If it may not start by itself or the project is paused, the store says no in any case.
            // Then its tool is not asked for nothing.
            let (ready, offered) = match asked.starts_itself && !held {
                true => self.is_ready(&asked).await?,
                false => (true, true),
            };
            let turn = self.owner_turn.lock().await;
            // The owner can end the pause meanwhile, and then the tool has to be asked after all.
            if self.store.pause_holds_lead(SPACE, project).await? != held {
                continue;
            }
            let Some(lead) = self.project_view(project).await?.lead else {
                return Ok(());
            };
            // The owner can choose another account while the tool thinks.
            let setting =
                |lead: &LeadView| (lead.account.clone(), lead.starts_itself, lead.asks.clone());
            if setting(&lead) == setting(&asked) {
                break (lead, ready, offered, turn);
            }
        };
        if !offered {
            return Ok(self.store.lead_is_not_offered(SPACE, project).await?);
        }
        let account = self.account(&lead.account).await?;
        let base = self.empty_notes(project).await?;
        let (mut policy, reach) = (self.policy(&account), self.reach(&account));
        policy.provider_allowed &= ready && self.why_not_start(&account.id).is_none();
        let who = self.tools.who(&account.id);
        let started = (self.store).start_lead(SPACE, project, &base, policy, reach);
        if let LeadStarted::New(handed) = started.await? {
            fault::point("lead started");
            self.launch(handed.worker, account.id, who);
        }
        Ok(())
    }

    /// Whether the Lead's tool can work, and whether it has what the owner chose, before it starts by
    /// itself.
    async fn is_ready(&self, lead: &LeadView) -> Reply<(bool, bool)> {
        let account = self.account(&lead.account).await?;
        // Before the tool, so that it is not asked for nothing again and again.
        if self.is_known_to_have(&account, &lead.asks).await.is_err() {
            return Ok((true, false));
        }
        if self.ask_before_start(&account.id).await.is_err() {
            return Ok((false, true));
        }
        let can = self.can_ask(&account, &lead.asks, For::Start).await;
        Ok((true, can.is_ok()))
    }

    /// Before a tap that starts the Lead.
    pub(super) async fn lead_can_ask(&self, project: &str) -> Reply<()> {
        match self.project_view(project).await?.lead {
            Some(lead) => {
                let account = self.account(&lead.account).await?;
                self.can_ask(&account, &lead.asks, For::Tap).await
            }
            None => Ok(()),
        }
    }

    /// Gives the owner what was with a Lead for too long, and ends that Lead. Also ends a run in a
    /// thread whose time is up.
    pub(super) async fn stop_overdue_leads(&self) {
        let _turn = self.owner_turn.lock().await;
        match self.store.hand_up_overdue(SPACE).await {
            Ok(fenced) => {
                for worker in fenced {
                    let is_for = self.standing(&worker).await.map(|found| found.is_for);
                    let why = match is_for {
                        Ok(RunFor::Thread) => Why::ThreadTooLate,
                        _ => Why::TooLate,
                    };
                    self.halt(&worker, why);
                }
            }
            Err(error) => eprintln!("Overdue questions could not be looked up: {error}"),
        }
    }

    /// A Lead that ended may have questions that arrived meanwhile.
    pub(super) async fn after_run(&self, worker: &Worker) {
        let Ok(standing) = self.standing(worker).await else {
            return;
        };
        if let RunFor::Lead { project } = standing.is_for {
            self.wake_lead(&project).await;
        }
    }
}
