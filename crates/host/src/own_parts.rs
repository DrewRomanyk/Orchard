use std::path::{Path, PathBuf};

/// What nothing can start without. The program has its page inside, but not these.
const PARTS: [&str; 3] = [
    "packs/orchard/pack.json",
    "packs/engineering/pack.json",
    "extensions/run-checks/extension.json",
];

/// The folder with the packs and the extension that belong to this program. A build can move, so
/// the place beside the program comes first, and the folder `built` only after that. Never a part
/// from here and one from there, because they can belong to different builds.
pub fn beside(program: &Path, built: &Path) -> Result<PathBuf, String> {
    let mut places: Vec<&Path> = program.parent().into_iter().collect();
    // Cargo leaves it in `target/release`, or in one folder more for another system.
    let target = program
        .ancestors()
        .find(|at| at.file_name() == Some("target".as_ref()));
    places.extend(target.and_then(Path::parent));
    places.push(built);
    let mut looked = vec![];
    for place in places {
        let lacks: Vec<_> = (PARTS.into_iter())
            .filter(|part| !place.join(part).is_file())
            .collect();
        if lacks.is_empty() {
            return Ok(place.canonicalize().unwrap_or_else(|_| place.into()));
        }
        let line = format!("  {} lacks {}", place.display(), lacks.join(", "));
        if !looked.contains(&line) {
            looked.push(line);
        }
    }
    Err(format!(
        "Orchard's own packs and its extension for checks are not beside this program. It looked \
         here:\n{}\nMove the program together with the folders `packs` and `extensions` of the same \
         build.",
        looked.join("\n")
    ))
}

#[cfg(test)]
mod tests {
    use std::fs;

    use super::*;

    fn build(at: &Path) {
        for part in PARTS {
            let file = at.join(part);
            fs::create_dir_all(file.parent().unwrap()).unwrap();
            fs::write(file, "{}").unwrap();
        }
    }

    #[test]
    fn a_build_that_moved_uses_its_own_parts_or_says_what_is_missing() {
        let all = tempfile::tempdir().unwrap();
        let all = all.path().canonicalize().unwrap();
        let (moved, built) = (all.join("moved"), all.join("built"));
        let programs = ["target/release/orchard", "target/arm/release/orchard"];
        let programs = programs.map(|program| moved.join(program));
        build(&moved);
        build(&built);
        for program in &programs {
            assert_eq!(beside(program, &built), Ok(moved.clone()));
        }
        assert_eq!(beside(&moved.join("orchard"), &built), Ok(moved.clone()));

        // One part alone is not mixed with those of another build.
        fs::remove_file(moved.join(PARTS[2])).unwrap();
        assert_eq!(beside(&programs[0], &built), Ok(built.clone()));
        fs::remove_dir_all(&built).unwrap();
        let why = beside(&programs[0], &built).unwrap_err();
        for line in [
            format!("  {} lacks {}\n", moved.display(), PARTS[2]),
            format!("  {} lacks {}\n", built.display(), PARTS.join(", ")),
        ] {
            assert!(why.contains(&line), "{why}");
        }
    }
}
