//! What a Host finishes that the last one could not. It starts no worker.

use std::time::Duration;

use orchard_runner::{Attempt, CheckRoom, Recorded, sweep_locks};
use orchard_store::{Ending, LogKind, Loose, Reason};
use tokio::{task::JoinHandle, time::timeout};

use super::{
    Orchard, Reply, SPACE, blocking, checks, places,
    runs::{End, Remains},
};
use crate::types::Problem;

/// How long the start waits for runs of the last Host to end. Longer ones go on in the
/// background, and the store lets nobody take their place meanwhile.
const PATIENCE: Duration = Duration::from_secs(15);

impl Orchard {
    /// Call this once nothing of the last Host can write any more, and before anyone can reach
    /// this one.
    pub async fn repair(&self) -> Reply<()> {
        // Before anything asks a git.
        let places = self.places.clone();
        blocking(move || {
            for copy in places.copies() {
                sweep_locks(&copy);
            }
        })
        .await?;
        // Listed first, so nothing of this Host is in it, and removed last, when the processes
        // of the last one are gone.
        let unused = self.places.unused();
        let mut strangers = self.places.strangers();
        self.end_old_checks().await?;
        for settling in self.settle_loose().await? {
            let _ = timeout(PATIENCE, settling).await;
        }
        let left = self.store.repair(SPACE).await?;
        // Something of these may still work in its folder.
        let going = left.workers.into_iter().filter(|run| !run.stopped);
        let going: Vec<_> = going.map(|run| run.worker).collect();
        for (phase, commit) in left.branches {
            if let Err(refusal) = self.move_branch(&phase, &commit).await {
                let worker = self.store.holder(SPACE, &phase).await?;
                if let Some(worker) = worker {
                    let line = [(LogKind::Problem, &*refusal.message)];
                    self.write_down(&worker, &line).await;
                }
            }
        }
        self.stop_overdue_leads().await;
        let deleted = self.remove_deleted().await;
        let not_removed = deleted.as_deref().unwrap_or_default();
        for worker in self.places.left_over(SPACE) {
            if self.live.has(&worker) || going.contains(&worker) || not_removed.contains(&worker) {
                continue;
            }
            match self.tidy(&worker).await {
                Ok(()) => {}
                // There never was such a run, so this is the owner's, whatever it is called. Unless it
                // can be of a deleted project.
                Err(refusal) if refusal.error == Problem::NotFound => {
                    if deleted.is_some() {
                        strangers.extend(self.places.left_by(&worker));
                    }
                }
                Err(refusal) => {
                    let name = places::run_name(&worker);
                    eprintln!("What run {name} left is still there: {}", refusal.message);
                    self.untidy(&worker);
                }
            }
        }
        if deleted.is_some() {
            strangers.extend(self.strange_tool_logs(not_removed).await);
        }
        strangers
            .iter()
            .for_each(|one| places::say_that_it_stays(one));
        let places = self.places.clone();
        blocking(move || {
            for folder in unused.into_iter().filter(|one| places.is_inside(one)) {
                if let Err(error) = orchard_runner::remove(&folder) {
                    eprintln!("{error}");
                }
            }
        })
        .await
    }

    /// Checks of the last Host. None of this one starts before they are gone.
    async fn end_old_checks(&self) -> Reply<()> {
        let folder = self.places.checks();
        self.places.only_inside(&folder.join("any"))?;
        blocking(move || {
            for attempt in Attempt::left(&folder)? {
                match checks::end(attempt) {
                    Ok(true) => {}
                    Ok(false) => {
                        let reach = match CheckRoom::LOOPBACK_OPENS {
                            true => {
                                " If that check was allowed to use this computer's own network, it \
                                 can still reach programs that listen there."
                            }
                            false => "",
                        };
                        eprintln!(
                            "Something of a check that ran when Orchard was killed may still be \
                             running. Its folders are removed.{reach} Restart your computer to end \
                             it."
                        );
                    }
                    // No other check ever uses it.
                    Err(error) => eprintln!("A folder of an old check is still there: {error}"),
                }
            }
            Ok::<_, orchard_runner::Error>(())
        })
        .await??;
        Ok(())
    }

    /// Takes up every run that nobody in this process looks after.
    pub(super) async fn settle_loose(&self) -> Reply<Vec<JoinHandle<()>>> {
        // A worker is made and then looked after within one turn.
        let _turn = self.owner_turn.lock().await;
        let loose = self.store.repair(SPACE).await?.workers.into_iter();
        let mut settling = Vec::new();
        for run in loose {
            if self.live.has(&run.worker) {
                continue;
            }
            let is_untouched = run.active && run.process.is_none() && run.plugin.is_none();
            if is_untouched && self.goes_on_waiting(&run.worker).await {
                continue;
            }
            // Nobody listens, because there is no process to tell anything.
            let _ = self.live.add(&run.worker);
            // A plugin's product can be away for long, so the start waits only for the others.
            let is_waited_for = run.plugin.is_none();
            let settled = self.spawn(|orchard| orchard.settle_one(run));
            if is_waited_for {
                settling.push(settled);
            }
        }
        Ok(settling)
    }

    async fn settle_one(self, run: Loose) {
        // Its end can be known, and only the database did not take it.
        let known = self.remembered_end(&run.worker);
        let end = if let Some(end) = known {
            end
        } else if run.active {
            End::new(Ending::Lost, "Orchard stopped while this was running.").because(Reason::Lost)
        } else {
            // Something else ended it before. If that is recorded already, it holds.
            End::new(Ending::Stopped, "It was stopped before Orchard ended.")
        };
        let has_run_unseen = run.process.is_some() && !run.stopped;
        let process = run.process.and_then(|process| {
            let recorded = Recorded {
                group: u32::try_from(process.group).ok()?,
                started: process.started,
            };
            Some(Remains::Process(recorded, vec![]))
        });
        let remains = run.plugin.map(|run| Remains::Plugin(run, None));
        let remains = remains.or(process);
        let remains = remains.filter(|_| !run.stopped);
        self.forget_wait(&run.worker);
        // Its tool can have shortened the conversation, and nobody heard of it.
        let noted = match has_run_unseen {
            true => self.store.brief_may_be_gone(&run.worker).await,
            false => Ok(()),
        };
        match noted {
            Ok(()) => self.settle_or_again(&run.worker, end, remains).await,
            Err(error) => self.not_finished(&run.worker, &error.into()).await,
        }
        self.live.remove(&run.worker);
        self.changed();
        // Questions can have come for a Lead meanwhile. Before that, `begin` wakes it.
        if self.outside.get().is_some() {
            self.after_run(&run.worker).await;
        }
    }
}
