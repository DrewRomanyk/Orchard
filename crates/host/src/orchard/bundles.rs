//! Private folders that the owner attached. Their packs count like any other. Orchard starts no
//! program of a bundle, and says so wherever it names one.

use std::path::Path;

use orchard_packs::{Bundle, Loaded, Pack, Part, load_bundles, visible};

use super::Orchard;
use crate::types;

impl Orchard {
    /// Read again every time, like the packs. `taken` are the packs that keep their names.
    pub(super) fn bundles(&self, taken: &[Pack]) -> Loaded<Bundle> {
        load_bundles(&self.options.bundles, taken)
    }

    /// What was attached, for the terminal. One that is refused stops nothing else.
    pub fn tell_bundles(&self) {
        let loaded = self.bundles(&self.packs_alone());
        let shown = |folder: &Path| visible(&folder.to_string_lossy());
        for refused in loaded.refused {
            eprintln!(
                "The bundle in {} was left out. {}",
                shown(&refused.path),
                refused.why
            );
        }
        for bundle in loaded.ready {
            let Bundle { name, version, .. } = &bundle;
            println!(
                "The bundle {name} {version} is attached from {}",
                shown(&bundle.folder)
            );
            let later: Vec<_> = (bundle.later.iter())
                .map(|later| format!("{} {}", word(later.part), later.name))
                .collect();
            if !later.is_empty() {
                println!(
                    "  Only its packs are used. These come later: {}",
                    later.join(", ")
                );
            }
        }
    }
}

fn word(part: Part) -> &'static str {
    match part {
        Part::Extension => "extension",
        Part::Kind => "kind",
        Part::Connector => "connector",
        Part::Runner => "runner",
    }
}

/// The refused ones come first, because something is to be done about them.
pub fn shown(loaded: Loaded<Bundle>) -> Vec<types::Bundle> {
    let refused = loaded.refused.into_iter().map(|refused| types::Bundle {
        folder: refused.path.display().to_string(),
        packs: vec![],
        later: vec![],
        name: None,
        version: None,
        description: None,
        refused: Some(refused.why),
    });
    let ready = loaded.ready.into_iter().map(|bundle| types::Bundle {
        folder: bundle.folder.display().to_string(),
        packs: bundle.packs.into_iter().map(|pack| pack.name).collect(),
        later: (bundle.later.into_iter())
            .map(|later| types::BundlePart {
                part: match later.part {
                    Part::Extension => types::PartKind::Extension,
                    Part::Kind => types::PartKind::Kind,
                    Part::Connector => types::PartKind::Connector,
                    Part::Runner => types::PartKind::Runner,
                },
                name: later.name,
                description: later.description,
            })
            .collect(),
        name: Some(bundle.name),
        version: Some(bundle.version),
        description: Some(bundle.description),
        refused: None,
    });
    refused.chain(ready).collect()
}
