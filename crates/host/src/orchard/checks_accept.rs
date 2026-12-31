// Decides: rights, start
//! Accepts a step by itself where every check passed and the owner allowed that. The store decides, see
//! decision 012. This only reads what the change touches.

use std::time::Duration;

use orchard_store::ToAccept;
use tokio::time::timeout;

pub(super) const LIMIT: Duration = Duration::from_secs(30);

use super::{Orchard, Reply, SPACE, fault, lock};

impl Orchard {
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
