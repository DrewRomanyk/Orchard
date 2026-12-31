//! The supplied pack must still be available. Its newer text never replaces a kept copy.
use orchard_packs::{
    Pack, Snapshot,
    workflow_copy::{BUILD, EditStep, removable},
};
use orchard_store::{NewWorkflowVersion, WorkflowVersion};
use serde_json::{Value, json};

use super::{
    Orchard, Reply, SPACE, accepts,
    brief::{self, Kept},
    owner::{did, outdated, tap},
    show,
};
use crate::{
    secret::hash,
    types::{Problem, Refusal, SaveWorkflow, WorkflowCopy},
};

pub(super) struct Workflows {
    pub(super) own: Pack,
    packs: Vec<Pack>,
    copies: Vec<WorkflowVersion>,
}

fn unreadable() -> Refusal {
    Refusal::new(
        Problem::Blocked,
        "Orchard cannot read this workflow copy. Check the data before using it.",
    )
}
fn read(text: &str) -> Reply<Snapshot> {
    serde_json::from_str(text).map_err(|_| unreadable())
}
fn public(scope: &str) -> &str {
    if scope.is_empty() { "all" } else { scope }
}
pub(super) fn label(text: &str) -> Option<String> {
    let data: Value = serde_json::from_str(text).ok()?;
    let copy = data.get("workflowCopy")?;
    let scope = if copy["scope"] == "all" {
        "All projects"
    } else {
        "This project"
    };
    Some(format!("{scope} · Version {}", copy["revision"].as_i64()?))
}

impl Workflows {
    fn supplied(&self, id: &str) -> Option<Kept> {
        self.packs
            .iter()
            .find_map(|p| brief::kept(p, id, &self.own))
    }
    fn selected(&self, project: &str) -> Option<&WorkflowVersion> {
        let find = |s: &str| self.copies.iter().find(|c| c.scope == s);
        find(project).or_else(|| find(""))
    }
    pub(super) fn resolve(&self, project: &str, id: &str) -> Option<Kept> {
        let supplied = self.supplied(id)?;
        if id == BUILD
            && let Some(copy) = self.selected(project)
        {
            let workflow = read(&copy.snapshot).ok()?.workflow;
            return Some(Kept {
                workflow,
                text: copy.snapshot.clone(),
                fingerprint: hash(&copy.snapshot),
            });
        }
        Some(supplied)
    }
    pub(super) fn all(&self, project: &str) -> Vec<Kept> {
        self.packs
            .iter()
            .flat_map(|p| &p.workflows)
            .filter_map(|w| self.resolve(project, &w.id))
            .collect()
    }
    pub(super) fn stale(&self, project: &str, id: &str, then: &str) -> Option<String> {
        match self.resolve(project, id) {
            None => Some(
                "This workflow is unavailable. Enable its pack and ask the Lead for a new list."
                    .into(),
            ),
            Some(now) if now.text != then => {
                Some("This workflow changed. Ask the Lead for a new list.".into())
            }
            _ => None,
        }
    }
    pub(super) fn copies(&self) -> Reply<Vec<WorkflowCopy>> {
        let supplied = self.supplied(BUILD);
        self.copies
            .iter()
            .map(|c| {
                let workflow = read(&c.snapshot)?.workflow;
                let changes = supplied
                    .as_ref()
                    .map(|s| accepts::changes(&c.snapshot, &s.text))
                    .unwrap_or_default();
                Ok(WorkflowCopy {
                    scope: public(&c.scope).into(),
                    source: c.source.clone(),
                    revision: c.revision,
                    removable: workflow
                        .steps
                        .iter()
                        .filter(|s| removable(s))
                        .map(|s| s.name.clone())
                        .collect(),
                    flow: show::flow(&workflow, hash(&c.snapshot)),
                    changes,
                    blocked: supplied
                        .is_none()
                        .then(|| "Enable the engineering pack to use this copy.".into()),
                })
            })
            .collect()
    }
}

impl Orchard {
    pub(super) async fn workflows(&self) -> Reply<Workflows> {
        let (own, packs) = self.all_packs().await?;
        let copies = self.store.workflow_versions(SPACE, BUILD).await?;
        Ok(Workflows { own, packs, copies })
    }

    pub(super) async fn save_copy(
        &self,
        owner: &str,
        scope: &str,
        save: SaveWorkflow,
    ) -> Reply<Vec<WorkflowCopy>> {
        let _turn = self.owner_turn.lock().await;
        let tap = tap(owner, &save.request_id);
        let project = (scope != "all").then_some(scope);
        let steps = save.steps.as_ref().map(|steps| {
            steps
                .iter()
                .map(|e| (&e.name, &e.lane, &e.purpose, &e.proof))
                .collect::<Vec<_>>()
        });
        let request = hash(&json!([scope, save.base, save.restore, steps]).to_string());
        if let Some(result) = self.store.saved_workflow(tap, &request).await? {
            did(result)?;
            return self.workflows().await?.copies();
        }
        if let Some(project) = project {
            self.project_view(project).await?;
        }
        let flows = self.workflows().await?;
        let supplied = flows.supplied(BUILD).ok_or_else(|| {
            Refusal::new(
                Problem::Blocked,
                "Enable the engineering pack to use this workflow.",
            )
        })?;
        let dest = project.unwrap_or_default();
        let selected = flows.selected(dest);
        let base = flows.resolve(dest, BUILD).ok_or_else(unreadable)?;
        if save.base != base.fingerprint {
            return Err(outdated(
                "This workflow changed. Compare your edits with the latest version.",
            ));
        }
        let invalid = |why: String| Refusal::new(Problem::Invalid, why);
        let (snapshot, source) = match (save.steps, save.restore) {
            (Some(steps), None) => {
                let edits = steps
                    .iter()
                    .map(|s| EditStep {
                        name: &s.name,
                        lane: &s.lane,
                        purpose: &s.purpose,
                        proof: &s.proof,
                    })
                    .collect::<Vec<_>>();
                (
                    read(&base.text)?.edited(&edits).map_err(invalid)?,
                    selected.map_or(&supplied.fingerprint, |c| &c.source),
                )
            }
            (None, Some(fingerprint)) => {
                if fingerprint != supplied.fingerprint {
                    return Err(outdated("The supplied workflow changed."));
                }
                let original = read(&supplied.text)?;
                let edits = original
                    .workflow
                    .steps
                    .iter()
                    .map(|s| EditStep {
                        name: &s.name,
                        lane: s.phase.as_deref().unwrap_or_default(),
                        purpose: &s.purpose,
                        proof: &s.proof,
                    })
                    .collect::<Vec<_>>();
                (
                    original.edited(&edits).map_err(invalid)?,
                    &supplied.fingerprint,
                )
            }
            _ => {
                return Err(invalid(
                    "Send either the edited steps or the supplied version.".into(),
                ));
            }
        };
        let revision = selected
            .filter(|c| c.scope == dest)
            .map_or(1, |c| c.revision + 1);
        let mut text = json!(snapshot);
        text["workflowCopy"] = json!({"scope":scope,"revision":revision});
        let new = NewWorkflowVersion {
            workflow: BUILD,
            project,
            base: selected.map(|c| (c.scope.as_str(), c.revision)),
            source,
            snapshot: &text.to_string(),
        };
        did(self.store.save_workflow(tap, &request, new).await?)?;
        self.changed();
        self.workflows().await?.copies()
    }
}

// Guards rights, data: the page and the tap agree even when the pack changed or disappeared.
#[cfg(test)]
mod tests {
    use super::*;
    use std::path::Path;

    #[test]
    fn a_copy_keeps_the_original_skills_but_needs_the_pack_for_new_work() {
        let packs = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../packs");
        let mut flows = Workflows {
            own: Pack::load(&packs.join("orchard")).unwrap(),
            packs: vec![Pack::load(&packs.join("engineering")).unwrap()],
            copies: vec![],
        };
        let supplied = flows.resolve("p", BUILD).unwrap();
        let mut original: Value = serde_json::from_str(&supplied.text).unwrap();
        for scope in ["", "p"] {
            original["workflowCopy"] = json!({"scope":public(scope),"revision":1});
            flows.copies.push(WorkflowVersion {
                scope: scope.into(),
                revision: 1,
                source: supplied.fingerprint.clone(),
                snapshot: original.to_string(),
            });
        }
        flows.packs[0].version = "9.0.0".into();
        flows.packs[0]
            .skills
            .iter_mut()
            .for_each(|s| s.text.push_str("New skill."));
        assert_ne!(flows.supplied(BUILD).unwrap().text, supplied.text);
        for (project, index) in [("other", 0), ("p", 1)] {
            let shown = &flows.copies().unwrap()[index];
            let now = flows.resolve(project, BUILD).unwrap();
            assert_eq!(shown.flow.fingerprint, now.fingerprint);
            assert!(shown.blocked.is_none());
            assert_eq!(now.text, flows.copies[index].snapshot);
            assert_eq!(
                read(&now.text).unwrap().skills,
                read(&supplied.text).unwrap().skills
            );
            assert!(flows.stale(project, BUILD, &now.text).is_none());
            assert!(
                flows
                    .stale(project, BUILD, &supplied.text)
                    .unwrap()
                    .contains("new list")
            );
        }
        flows.packs.clear();
        for copy in flows.copies().unwrap() {
            assert!(copy.blocked.unwrap().contains("Enable"));
            assert_eq!(copy.flow.name, "Build a change");
            assert!(flows.resolve(&copy.scope, BUILD).is_none());
            assert!(
                flows
                    .stale(&copy.scope, BUILD, &supplied.text)
                    .unwrap()
                    .contains("Enable")
            );
        }
    }
}
