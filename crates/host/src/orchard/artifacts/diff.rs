//! A review is a read of the source. It never begins or saves an ordinary look.

use super::*;
use serde_json::Value as Json;

#[derive(PartialEq)]
struct Comparison {
    version: String,
    basis: Option<String>,
    account: Option<String>,
    address: Option<String>,
    place: Option<String>,
    files: String,
    agreed: i64,
    over: Option<i64>,
    link: String,
    number: i64,
}

pub(super) struct CachedDiff {
    comparison: Comparison,
    part: String,
}

fn stale() -> Refusal {
    outdated("Could not read this comparison. Check the artifact and try again.")
}

fn basis(kind: &OfPacks, fields: &Values) -> Reply<Option<String>> {
    let Some(name) = kind.supports.as_ref().and_then(|s| s.basis.as_ref()) else {
        return Ok(None);
    };
    match fields.get(name) {
        Some(Value::Text(value)) if !value.trim().is_empty() => Ok(Some(value.clone())),
        _ => Err(stale()),
    }
}

impl Comparison {
    fn shown(known: &Known, view: &ArtifactView, link: &str, reading: i64) -> Reply<Self> {
        if !known.kind.supports_part("diff")
            || view.digest != known.digest
            || (known.kind.token.is_some() && view.acts_as.is_none())
            || view.gone
            || view.why.is_some()
            || view.version.is_empty()
            || view.reading != reading
            || view.not_before.is_some_and(|at| at > now())
            || view.place.before.is_some()
        {
            return Err(stale());
        }
        let linked = view
            .links
            .iter()
            .find(|one| one.id == link)
            .ok_or_else(stale)?;
        Ok(Self {
            version: view.version.clone(),
            basis: basis(&known.kind, &view.fields)?,
            account: view.acts_as.clone(),
            address: view.link.clone(),
            place: view.place.place.clone(),
            files: known.digest.clone(),
            agreed: known.yes.as_ref().ok_or_else(stale)?.at,
            over: known.different.as_ref().map(|over| over.view.number),
            link: linked.id.clone(),
            number: linked.number,
        })
    }

    fn matches(&self, kind: &OfPacks, look: &artifact::Look) -> bool {
        self.version == look.reading.version
            && self.account == look.acts_as
            && self.address == look.link
            && self.place == look.place
            && basis(kind, &look.reading.fields).is_ok_and(|b| b == self.basis)
    }
}

impl Looks {
    pub(super) fn invalidate(&self, id: &str, kind: &OfPacks, said: store::Seen<'_>) {
        let mut all = lock(&self.diffs);
        if let Some(one) = all.get(id)
            && !matches!(said, store::Seen::Reading(read) if one.comparison.matches(kind,read))
        {
            all.remove(id);
        }
    }
}

impl Orchard {
    pub(in crate::orchard) async fn review_diff(
        &self,
        id: &str,
        link: &str,
        reading: i64,
    ) -> Reply<ArtifactDiff> {
        let _turn = self.artifacts.turn(id).await;
        let previous = lock(&self.artifacts.diffs).remove(id);
        let there = self
            .store
            .artifact(SPACE, id)
            .await?
            .ok_or_else(stale)?
            .artifact;
        let all = self.read_kinds().await?;
        let known = all.usable(&there.kind)?;
        let comparison = Comparison::shown(known, &there, link, reading)?;
        let cached = previous.filter(|p| p.comparison == comparison);
        // Even a hit needs a fresh access and account check from the source.
        let one = packs::ToLook {
            id: there.theirs.clone(),
            settings: known.settings_in(known.place(&there)),
            diff: cached.is_none().then(|| comparison.version.clone()),
            ..Default::default()
        };
        let answer = self
            .ask_kind(known, move |kind, ask| {
                kind.look(ask, std::slice::from_ref(&one))
                    .ok()?
                    .remove(&one.id)
            })
            .await
            .map_err(|_| stale())?;
        let Some(Seen::Reading(look)) = answer else {
            return Err(stale());
        };
        if look.reading.source_at < there.source_at || !comparison.matches(&known.kind, &look) {
            return Err(stale());
        }
        let after = self.read_kinds().await?;
        let current = after.usable(&there.kind)?;
        let saved = self
            .store
            .artifact(SPACE, id)
            .await?
            .ok_or_else(stale)?
            .artifact;
        if comparison != Comparison::shown(current, &saved, link, reading)? {
            return Err(stale());
        }
        let part = if let Some(hit) = cached {
            hit.part
        } else {
            let details: Json = serde_json::from_str(look.details.as_deref().ok_or_else(stale)?)
                .map_err(|_| stale())?;
            let part = details["parts"].get("diff").ok_or_else(stale)?;
            if !matches!(part["status"].as_str(), Some("complete" | "partial")) {
                return Ok(ArtifactDiff {
                    part: part.to_string(),
                });
            }
            part.to_string()
        };
        let mut all = lock(&self.artifacts.diffs);
        if all.len() >= 16 {
            all.pop_first();
        }
        all.insert(
            id.into(),
            CachedDiff {
                comparison,
                part: part.clone(),
            },
        );
        Ok(ArtifactDiff { part })
    }
}
