//! Runs whose agent a plugin started, before Orchard started agents only by itself. Nobody can ask the
//! plugin any more whether such an agent still works, so only the owner can say it, for each run.
//! Until then the run keeps its place and nothing else starts beside it.

use std::collections::BTreeMap;

use orchard_core::RunFor;
use orchard_store::{KnownPlugin, LeftRun as Left, LogKind, PluginRun, Worker};

use super::{
    Orchard, Reply, SPACE,
    owner::{did, tap},
};
use crate::types::{LeftRun, Looked, Problem, Refusal};

/// The products behind the plugins that came with Orchard. Any other plugin has only its ID.
const PRODUCTS: [(&str, &str); 2] = [("t3-code", "T3 Code"), ("omnigent", "Omnigent")];

/// What the agents of each plugin ran in, by its ID.
pub(super) fn products(plugins: Vec<KnownPlugin>) -> BTreeMap<String, String> {
    let named = plugins.into_iter().map(|KnownPlugin { id, name }| {
        let known = PRODUCTS.iter().find(|(plugin, _)| *plugin == name);
        let product = match known {
            Some((_, product)) => (*product).into(),
            None => format!("the plugin {id}"),
        };
        (id, product)
    });
    named.collect()
}

impl Orchard {
    /// Waits until the owner said that the agent of this run does not work any more. Without a start there
    /// is no agent, and then nothing waits.
    pub(super) async fn until_looked(&self, worker: &Worker, run: &PluginRun) -> Reply<()> {
        if std::env::var("XBREAK").is_ok_and(|one| one == "notkept") {
            return Ok(());
        }
        if run.go_at.is_none() && !std::env::var("XBREAK").is_ok_and(|one| one == "asksnever") {
            return Ok(());
        }
        let mut looked = self.looked_after.subscribe();
        let mut closing = self.closing.subscribe();
        let mut is_told = false;
        loop {
            if let Some(at) = self.store.accepted_end(worker).await? {
                let line = format!(
                    "You looked for the agent of this run and said on {} that it does not work any \
                     more. So the next worker may start.",
                    at.get(..10).unwrap_or(&at)
                );
                self.write_down(worker, &[(LogKind::Orchard, &line)]).await;
                return Ok(());
            }
            if self.is_closing() {
                let why = "Orchard was closed before you looked for its agent.";
                return Err(Refusal::new(Problem::Failed, why));
            }
            if !is_told {
                is_told = true;
                let nobody = match self.standing(worker).await?.is_for {
                    RunFor::Task { .. } => "Nothing else starts in this task",
                    RunFor::Lead { .. } => "This Lead does not start again",
                    RunFor::Thread => "This thread does not go on",
                };
                let product = self.product_of(&run.plugin);
                let line = format!(
                    "Orchard started this agent through {product} and cannot ask any more whether it \
                     still works. {nobody} before you looked and said so on the Agents and plans page."
                );
                // It can wait through many starts of Orchard.
                if !self.store.has_logged(worker, &line).await?
                    || std::env::var("XBREAK").is_ok_and(|one| one == "twice")
                {
                    self.write_down(worker, &[(LogKind::Problem, &line)]).await;
                }
                self.everything_changed();
            }
            tokio::select! {
                _ = looked.changed() => {}
                _ = closing.wait_for(|closing| *closing) => {}
            }
        }
    }

    pub(super) fn product_of(&self, plugin: &str) -> String {
        let known = self.products.get(plugin).cloned();
        known.unwrap_or_else(|| format!("the plugin {plugin}"))
    }

    pub(super) async fn show_left_runs(&self) -> Reply<Vec<LeftRun>> {
        let mut shown = vec![];
        for left in self.store.left_by_plugins(SPACE).await? {
            shown.push(self.show_left_run(left).await?);
        }
        Ok(shown)
    }

    async fn show_left_run(&self, left: Left) -> Reply<LeftRun> {
        let Left {
            worker,
            plugin,
            go_at,
        } = left;
        let standing = self.standing(&worker).await?;
        let what = match standing.is_for {
            RunFor::Task { .. } => {
                let (task, phase, _) = self.names(&standing, &worker).await?;
                format!("{phase} of \"{task}\"")
            }
            RunFor::Lead { .. } => "a Lead".into(),
            RunFor::Thread => "a thread".into(),
        };
        let product = self.product_of(&plugin);
        let folder = self.places.work(&worker).display().to_string();
        Ok(LeftRun {
            says: format!(
                "Orchard started the agent of {what} through {product}. It cannot ask any more whether \
                 that agent still works. First look in {product} and in the list of programs of this \
                 computer, which is Activity Monitor on a Mac, and end the agent there. If you go on while \
                 it works, two agents can change the same files."
            ),
            phase_id: worker.phase,
            generation: worker.generation,
            since: go_at,
            folder,
        })
    }

    /// Gives those that still wait.
    pub(super) async fn looked_for(
        &self,
        owner: &str,
        phase: &str,
        looked: Looked,
    ) -> Reply<Vec<LeftRun>> {
        {
            let _turn = self.owner_turn.lock().await;
            let worker = Worker {
                space: SPACE.into(),
                phase: phase.into(),
                generation: looked.generation,
            };
            let tap = tap(owner, &looked.request_id);
            did(self.store.accept_end(tap, &worker).await?)?;
        }
        self.looked_after.send_replace(());
        self.everything_changed();
        self.show_left_runs().await
    }
}
