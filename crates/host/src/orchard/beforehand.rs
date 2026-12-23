//! Starts what the owner approved to start by itself. Everything that a tap on Start compares is
//! looked at here right before, and the store looks again. See decision 003.

use std::{
    collections::BTreeMap,
    sync::{Arc, Mutex},
    time::Duration,
};

use orchard_core::Budget;
use orchard_store::{AccountView, ByItself, Order, ToStart};

use tokio::time::timeout;

use super::{
    Orchard, Reply, SPACE, lock,
    merges::{PATIENCE, no_answer},
};
use crate::types::*;

/// A limit or a repository that comes back tells nobody.
const AGAIN: Duration = Duration::from_secs(60);

impl Orchard {
    pub(super) async fn start_what_is_approved(self) {
        let mut closing = self.closing.subscribe();
        loop {
            self.start_approved().await;
            tokio::select! {
                () = self.maybe_free.notified() => {}
                () = tokio::time::sleep(AGAIN) => {}
                _ = closing.wait_for(|closing| *closing) => return,
            }
        }
    }

    async fn start_approved(&self) {
        let found = match self.store.to_start(SPACE).await {
            Ok(found) => found,
            Err(error) => return eprintln!("What may start by itself is not known: {error}"),
        };
        let stuck = Arc::new(Mutex::new(BTreeMap::new()));
        // Side by side, so that one slow repository holds up no other task.
        let starts = found.into_iter().map(|one| {
            let stuck = stuck.clone();
            self.spawn(|orchard| async move {
                if let Err(why) = orchard.start_one(&one).await {
                    lock(&stuck).insert(one.phase, (one.task, why.message));
                }
            })
        });
        for one in starts.collect::<Vec<_>>() {
            let _ = one.await;
        }
        if self.is_closing() {
            return;
        }
        let stuck = std::mem::take(&mut *lock(&stuck));
        let before = std::mem::replace(&mut *lock(&self.stuck), stuck.clone());
        let differs = |(phase, one): &(&String, &(String, String))| {
            before.get(*phase) != Some(*one) || stuck.get(*phase) != Some(*one)
        };
        let tasks = before.iter().chain(&stuck).filter(differs);
        let tasks: Vec<_> = tasks.map(|(_, (task, _))| task.clone()).collect();
        if !tasks.is_empty()
            && let Some(outside) = self.outside.get()
        {
            let projects = vec![];
            outside.feed.changed(Changed { tasks, projects });
        }
    }

    async fn start_one(&self, one: &ToStart) -> Reply<()> {
        let account = self.usable(&one.account).await?;
        if one.limited {
            let why = format!("{} has reached its limit for now.", account.name);
            return Err(Refusal::new(Problem::Blocked, why));
        }
        let (view, position) = self.phase_in_task(&one.phase).await?;
        self.look_before_start(&view).await?;
        let base = match &view.phases[position].base {
            Some(base) => base.clone(),
            None => {
                let project = self.project_view(&view.summary.project).await?;
                let (orchard, name) = (self.clone(), project.name.clone());
                // It goes on without us if it takes long.
                let read = tokio::spawn(async move { orchard.read_head(&project).await });
                let read = timeout(PATIENCE, read).await;
                let read = read.map_err(|_| no_answer(&name))?;
                read.map_err(|_| Refusal::new(Problem::Failed, "Orchard could not finish this."))??
            }
        };
        let _turn = self.owner_turn.lock().await;
        if self.is_closing() {
            return Ok(());
        }
        let order = Order {
            publication: view.summary.publication.as_ref().map_or(0, |p| p.number),
            ..self.order(&account, 0, view.summary.plan.version)
        };
        let handed = self.store.start_approved(SPACE, &one.phase, &base, order);
        let handed = handed.await?.map_err(super::owner::refused)?;
        self.launch(handed.worker, account.id);
        Ok(())
    }

    /// What the owner's tap says about starting by itself, for the store.
    pub(super) async fn by_itself<'a>(
        &self,
        account: &'a str,
        phases: &'a [Id],
    ) -> Reply<ByItself<'a>> {
        let view = self.account(account).await?;
        may_spend(&view)?;
        Ok(ByItself {
            account,
            phases,
            policy: self.tools.policy(&view),
        })
    }
}

fn may_spend(account: &AccountView) -> Reply<()> {
    match account.budget {
        Budget::NotSet => {
            let why = format!(
                "Decide first what {} may spend. Until then nothing starts by itself on it.",
                account.name
            );
            Err(Refusal::new(Problem::Blocked, why))
        }
        Budget::NoLimit | Budget::Left | Budget::Spent => Ok(()),
    }
}
