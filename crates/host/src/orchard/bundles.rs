//! Private folders that the owner attached. Their packs count like any other. Orchard starts no
//! program of a bundle, and says so wherever it names one.

use std::path::Path;

use orchard_packs::{Bundle, Invalid, Loaded, Pack, Part, load_bundles, load_places, visible};

use super::{Orchard, attached};
use crate::types::{self, BundlePart, Bundles, FolderKind, PartKind, Refused};

impl Orchard {
    /// The packs that no bundle brings, which keep their names, and the bundles. Read again every
    /// time.
    pub(super) fn attached(&self) -> (Loaded<Pack>, Loaded<Bundle>) {
        let alone = load_places(&self.options.packs);
        let bundles = load_bundles(&self.options.bundles, &alone.ready);
        (alone, bundles)
    }

    /// What was attached, for the terminal. One that is refused stops nothing else.
    pub fn tell_attached(&self) {
        let (alone, bundles) = self.attached();
        let shown = |folder: &Path| visible(&folder.to_string_lossy());
        let packs = alone.refused.iter().map(|refused| ("pack", refused));
        let refused = bundles.refused.iter().map(|refused| ("bundle", refused));
        attached::tell(&self.attached, &self.refused_plugins, shown);
        for (what, refused) in packs.chain(refused) {
            eprintln!(
                "The {what} in {} was left out. {}",
                shown(&refused.path),
                refused.why
            );
        }
        for bundle in bundles.ready {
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

pub fn shown(packs: Vec<Invalid>, bundles: Loaded<Bundle>) -> Bundles {
    let refused = |what| {
        move |refused: Invalid| Refused {
            what,
            folder: refused.path.display().to_string(),
            why: refused.why,
        }
    };
    let packs = packs.into_iter().map(refused(FolderKind::Pack));
    let attached = bundles.ready.into_iter().map(|bundle| types::Bundle {
        folder: bundle.folder.display().to_string(),
        packs: bundle.packs.into_iter().map(|pack| pack.name).collect(),
        later: (bundle.later.into_iter())
            .map(|later| BundlePart {
                part: match later.part {
                    Part::Extension => PartKind::Extension,
                    Part::Kind => PartKind::Kind,
                    Part::Connector => PartKind::Connector,
                    Part::Runner => PartKind::Runner,
                },
                name: later.name,
                description: later.description,
            })
            .collect(),
        name: bundle.name,
        version: bundle.version,
        description: bundle.description,
    });
    Bundles {
        refused: (bundles.refused.into_iter().map(refused(FolderKind::Bundle)))
            .chain(packs)
            .collect(),
        attached: attached.collect(),
    }
}
