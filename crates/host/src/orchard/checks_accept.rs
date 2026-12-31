// Decides: rights, start
//! Accepts a step by itself where every check passed and the owner allowed that. The store decides, see
//! decision 012. This only reads what the change touches.

use orchard_store::ToAccept;

use super::{Orchard, Reply, SPACE, fault};

impl Orchard {
    /// Everything whose turn it is. What fails here, such as a database that is busy, has its turn again
    /// at the next look, a minute later at the latest.
    pub(super) async fn accept_by_checks(&self) {
        let found = match self.store.results_for_checks(SPACE).await {
            Ok(found) => found,
            Err(error) => return eprintln!("What the checks may accept is not known: {error}"),
        };
        // Side by side, so that one slow repository holds up no other task.
        let looks = found.into_iter().map(|one| {
            self.spawn(|orchard| async move {
                if let Err(why) = orchard.accept_one(&one).await {
                    let of = &one.project;
                    eprintln!("Orchard looks at a result of {of} again: {}", why.message);
                }
            })
        });
        for look in looks.collect::<Vec<_>>() {
            let _ = look.await;
        }
    }

    async fn accept_one(&self, one: &ToAccept) -> Reply<()> {
        // Without a start the store gives it to the owner.
        let base = one.base.as_deref().unwrap_or(&one.commit);
        let touched = self.touched(&one.project, base, &one.commit, &one.checks);
        let touched = match touched.await {
            Ok(touched) => Some(touched),
            // The next start looks again.
            Err(refusal) if self.is_closing() => return Err(refusal),
            Err(refusal) => {
                eprintln!("Orchard cannot read a change: {}", refusal.message);
                None
            }
        };
        fault::point("checks accept");
        let accepted = (self.store).accept_by_checks(SPACE, one, touched.as_ref());
        if accepted.await? {
            fault::point("checks accepted");
            self.give_result(&one.result).await;
            self.create_soon();
        }
        self.changed();
        Ok(())
    }
}
