//! What accepting this change means for people who already have its flag.
use super::{
    Orchard, Reply, SPACE,
    rollouts::{inside_quotes, quoted},
};
use crate::types::{AcceptanceEffect, AcceptanceFact, AcceptanceKind, Behind, DesignRevision};
use orchard_core::{artifact::Contains, behind::Reach};
use orchard_store::{Binding, OneChange, ResultView};

fn named(one: &Binding, change: Option<&str>) -> String {
    let mut parts = vec![];
    if let Some(name) = change {
        parts.push(quoted(name));
    }
    parts.push(format!(
        "Flag {} in {}",
        quoted(&one.flag.title),
        quoted(&one.place.title)
    ));
    if let Some(variant) = &one.variant {
        parts.push(format!("Variant {}", quoted(variant)));
    }
    parts.join(" · ")
}

impl Orchard {
    pub(super) async fn behind(
        &self,
        task: &str,
        design: &DesignRevision,
    ) -> Reply<Option<Behind>> {
        if orchard_core::behind::named(&design.text).is_ok_and(|v| v.is_empty()) {
            return Ok(None);
        }
        let kinds = self.linked().await?.for_access();
        let behind = match self
            .store
            .flags_in_design(SPACE, task, design.number, &kinds)
            .await?
        {
            Ok(all) if all.is_empty() => return Ok(None),
            Ok(all) => Behind {
                says: all
                    .iter()
                    .map(|one| named(one, one.change.as_deref()))
                    .collect(),
                shown: Some(serde_json::to_string(&all).expect("flag links are JSON")),
            },
            Err(why) => Behind {
                says: vec![why],
                shown: None,
            },
        };
        Ok(Some(behind))
    }

    pub(super) async fn consequences(
        &self,
        view: &OneChange,
        result: &ResultView,
    ) -> Reply<Vec<AcceptanceEffect>> {
        let mut effects = self.linked_merges(view, &result.id).await?;
        let Some(approved) = self.store.flag_of_change(SPACE, &view.line.id).await? else {
            return Ok(effects);
        };
        let kinds = self.linked().await?.for_access();
        let now = self
            .store
            .exposure(SPACE, approved, &result.commit, &kinds)
            .await?;
        let name = named(
            &now.binding,
            Some(view.line.title.as_deref().unwrap_or(&view.summary.title)),
        );
        let reach = match now.reach {
            Reach::Off => "Off for everyone.",
            Reach::SomePeople => "This change may reach people as soon as it goes live.",
            Reach::Unknown => "Cannot tell who would get this change.",
        };
        let live = match now.live {
            Contains::Yes => "This commit is live.",
            Contains::No => "This commit is not live.",
            Contains::CannotTell => "Deployment unknown.",
        };
        let words = now
            .audience
            .as_deref()
            .map(|text| format!(" “{}”.", inside_quotes(text)))
            .unwrap_or_default();
        effects.push(AcceptanceEffect {
            says: format!("{name} · {reach}{words} {live}"),
            fact: AcceptanceFact {
                kind: AcceptanceKind::Exposure,
                target: format!("{}@{}", result.id, now.shown),
                later: false,
                then: vec![],
            },
            rules: None,
        });
        Ok(effects)
    }
}
