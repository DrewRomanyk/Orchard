// Decides: rights, start
//! Accepts a step by itself where every check passed and the owner allowed that. The store decides, see
//! decision 012. This only reads what the change touches.

use std::{collections::BTreeSet, time::Duration};

use orchard_store::ToAccept;
use tokio::time::timeout;

pub(super) const LIMIT: Duration = Duration::from_secs(30);

use super::{Orchard, Reply, SPACE, fault, lock, runs::now};

impl Orchard {
    /// Counts how long results wait for the checks of their pull request. One whose wait is over has its
    /// turn right after this, or goes to the Lead.
    pub(super) async fn wait_for_request_checks(&self) {
        let over = match self.store.wait_for_request_checks(SPACE, now()).await {
            Ok(over) => over,
            Err(error) => {
                return eprintln!("What waits for a pull request's checks is not known: {error}");
            }
        };
        let projects: BTreeSet<_> = over.iter().map(|one| one.project.clone()).collect();
        self.tasks_changed(over.into_iter().map(|one| one.task).collect());
        for project in projects {
            self.offer_results(&project);
        }
    }

    /// Everything whose turn it is. What fails here, such as a database that is busy, has its turn again
    /// at the next look, a minute later at the latest.
    pub(super) async fn accept_by_checks(&self) {
        let found = match self.store.results_for_checks(SPACE).await {
            Ok(found) => found,
            Err(error) => return eprintln!("What the checks may accept is not known: {error}"),
        };
        for one in found {
            if !lock(&self.comparing).insert(one.result.clone()) {
                continue;
            }
            self.spawn(|orchard| async move {
                if let Err(why) = orchard.accept_one(&one).await {
                    let of = &one.project;
                    eprintln!("Orchard looks at a result of {of} again: {}", why.message);
                }
                lock(&orchard.comparing).remove(&one.result);
            });
        }
    }

    async fn accept_one(&self, one: &ToAccept) -> Reply<()> {
        // Without a start the store gives it to the owner.
        let base = one.base.as_deref().unwrap_or(&one.commit);
        let touched = self.touched(&one.project, base, &one.commit, &one.checks);
        let touched = match timeout(LIMIT, touched).await {
            Ok(Ok(touched)) => Some(touched),
            Err(_) => None,
            // The next start looks again.
            Ok(Err(refusal)) if self.is_closing() => return Err(refusal),
            Ok(Err(refusal)) => {
                eprintln!("Orchard cannot read a change: {}", refusal.message);
                None
            }
        };
        fault::point("checks accept");
        let accepted = (self.store).accept_by_checks(SPACE, one, touched.as_ref());
        if accepted.await? {
            fault::point("checks accepted");
            self.changed();
            self.maybe_free.notify_one();
            // The regular sweep also picks up any branch still owed after this attempt.
            let _ = timeout(LIMIT, self.give_result(&one.result)).await;
            self.create_soon();
        }
        self.changed();
        Ok(())
    }
}
