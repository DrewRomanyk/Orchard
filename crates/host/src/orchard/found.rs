//! What a folder says about itself before the owner adds it as a project: the checks that fit and how
//! a result can be tried. It only reads files at the top of the folder and runs nothing. The owner
//! sees each command before it counts.

use std::{
    collections::BTreeMap,
    fs,
    path::{Path, PathBuf},
};

use orchard_runner::small_file;
use serde::Deserialize;

use super::{Reply, projects::is_repository};
use crate::types::{CheckCommand, Folders, HowToTry, OneFolder, Problem, Refusal};

/// A folder can hold anything, and nobody looks through more.
const MOST_FOLDERS: usize = 200;

/// Under which names a package has them, and what the check is called. One script for each.
const SCRIPTS: [(&str, &[&str]); 4] = [
    ("Tests", &["test"]),
    (
        "Types",
        &["types", "typecheck", "type-check", "check-types", "tsc"],
    ),
    ("Lint", &["lint"]),
    ("Build", &["build"]),
];

/// What npm writes into a new package, which only fails.
const NO_TEST: &str = "no test specified";

/// How a tool gets its packages from what the owner prepared, as in `docs/prepare-downloads.md`,
/// and how it runs a script.
const PACKAGES: [(&str, &str, &str); 2] = [
    (
        "pnpm-lock.yaml",
        "XDG_RUNTIME_DIR=\"$TMPDIR\" pnpm install --offline --frozen-lockfile --store-dir \
         \"$XDG_CACHE_HOME/pnpm-store\"",
        "pnpm run",
    ),
    ("package-lock.json", "npm ci", "npm run"),
];

/// Servers of pages that take the port where Orchard says, by the package that brings them.
const SERVERS: [(&str, &str); 2] = [
    ("vite", "vite --host 127.0.0.1 --port $PORT"),
    ("next", "next dev --hostname 127.0.0.1 --port $PORT"),
];

#[derive(Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct Package {
    scripts: BTreeMap<String, String>,
    dependencies: BTreeMap<String, serde_json::Value>,
    dev_dependencies: BTreeMap<String, serde_json::Value>,
}

fn shell(line: String) -> Vec<String> {
    vec!["sh".into(), "-c".into(), line]
}

/// Blocks.
pub fn fits(folder: &Path) -> (Vec<CheckCommand>, Option<HowToTry>) {
    let has = |name: &str| small_file(folder, name);
    // A lock file can be larger than anything that is read here.
    let is = |name: &str| folder.join(name).is_file();
    let mut checks: Vec<CheckCommand> = Vec::new();
    let mut add = |name: &str, tool: &str, command: Vec<String>| {
        let taken = checks.iter().any(|check| check.name == name);
        let name = if taken {
            format!("{name} of {tool}")
        } else {
            name.into()
        };
        checks.push(CheckCommand {
            name,
            command,
            loopback: None,
        });
    };
    let package = has("package.json").and_then(|text| serde_json::from_str::<Package>(&text).ok());
    let packages = PACKAGES.iter().find(|(lock, ..)| is(lock));
    let mut how_to_try = None;
    if let (Some(package), Some((_, install, run))) = (&package, packages) {
        for (name, scripts) in SCRIPTS {
            let script = scripts.iter().find(|one| {
                let what = package.scripts.get(**one);
                what.is_some_and(|what| !what.contains(NO_TEST))
            });
            if let Some(script) = script {
                add(name, "Node", shell(format!("{install} && {run} {script}")));
            }
        }
        let server = SERVERS.iter().find(|(name, _)| {
            package.dependencies.contains_key(*name) || package.dev_dependencies.contains_key(*name)
        });
        how_to_try = server.map(|(_, serve)| HowToTry {
            command: shell(format!("{install} && exec node_modules/.bin/{serve}")),
            opens: "/".into(),
            note: None,
        });
    }
    let words = |line: &str| line.split(' ').map(str::to_owned).collect::<Vec<_>>();
    if is("Cargo.toml") {
        let locked = if is("Cargo.lock") { " --locked" } else { "" };
        add("Tests", "Cargo", words(&format!("cargo test{locked}")));
    }
    if is("go.mod") {
        add("Tests", "Go", words("go test ./..."));
    }
    if is("uv.lock") && has("pyproject.toml").is_some_and(|text| text.contains("pytest")) {
        add("Tests", "Python", words("uv run --offline --locked pytest"));
    }
    (checks, how_to_try)
}

/// The folders in one, so that the owner can choose a repository. Hidden ones are left out. Blocks.
pub fn folders(at: PathBuf) -> Reply<Folders> {
    let closed = |_| {
        let why = format!("The folder {} cannot be opened.", at.display());
        Refusal::new(Problem::NotFound, why)
    };
    let real = at.canonicalize().map_err(closed)?;
    let all = fs::read_dir(&real).map_err(closed)?;
    let mut folders: Vec<_> = (all.flatten())
        .filter_map(|one| {
            let name = one.file_name().into_string().ok()?;
            let path = one.path();
            let shown = !name.starts_with('.') && path.is_dir();
            shown.then(|| OneFolder {
                is_repository: is_repository(&path),
                path: path.to_string_lossy().into_owned(),
                name,
            })
        })
        .collect();
    folders.sort_by_key(|one| (!one.is_repository, one.name.to_lowercase()));
    let more = folders.len().saturating_sub(MOST_FOLDERS) as i64;
    folders.truncate(MOST_FOLDERS);
    let text = |path: &Path| path.to_string_lossy().into_owned();
    Ok(Folders {
        at: text(&real),
        up: real.parent().map(text),
        folders,
        more,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn made(files: &[(&str, &str)]) -> tempfile::TempDir {
        let folder = tempfile::tempdir().unwrap();
        for (name, text) in files {
            fs::write(folder.path().join(name), text).unwrap();
        }
        folder
    }

    fn lines(files: &[(&str, &str)]) -> Vec<(String, String)> {
        let (checks, _) = fits(made(files).path());
        let line = |check: CheckCommand| (check.name, check.command.join(" "));
        checks.into_iter().map(line).collect()
    }

    #[test]
    fn a_folder_offers_only_what_its_own_files_say() {
        assert_eq!(lines(&[("README.md", "npm test")]), []);
        // Without a lock file nobody knows which packages it needs.
        let package = r#"{"scripts": {"test": "vitest run", "typecheck": "tsc", "deploy": "x"},
            "devDependencies": {"vite": "7"}}"#;
        assert_eq!(lines(&[("package.json", package)]), []);
        let npm = [("package.json", package), ("package-lock.json", "{}")];
        let found = lines(&npm);
        assert_eq!(found.len(), 2, "{found:?}");
        assert_eq!(
            found[0],
            ("Tests".into(), "sh -c npm ci && npm run test".into())
        );
        assert_eq!(
            found[1],
            ("Types".into(), "sh -c npm ci && npm run typecheck".into())
        );
        let how = fits(made(&npm).path()).1.unwrap();
        assert!(how.command[2].contains("vite --host 127.0.0.1 --port $PORT"));

        let new = r#"{"scripts": {"test": "echo \"Error: no test specified\" && exit 1"}}"#;
        assert_eq!(
            lines(&[("package.json", new), ("package-lock.json", "{}")]),
            []
        );
        assert_eq!(
            lines(&[("package.json", "{"), ("package-lock.json", "{}")]),
            []
        );
    }

    #[test]
    fn the_folders_to_choose_from_are_repositories_first_and_no_hidden_ones() {
        let at = tempfile::tempdir().unwrap();
        for one in ["Attic", "door", "door/.git", ".cache"] {
            fs::create_dir(at.path().join(one)).unwrap();
        }
        fs::write(at.path().join("notes.txt"), "").unwrap();
        let found = folders(at.path().into()).ok().unwrap().folders;
        let found: Vec<_> = (found.iter())
            .map(|one| (&*one.name, one.is_repository))
            .collect();
        assert_eq!(found, [("door", true), ("Attic", false)]);
    }

    #[test]
    fn two_tools_in_one_folder_have_a_check_of_their_own() {
        let found = lines(&[
            ("Cargo.toml", "[package]"),
            ("Cargo.lock", ""),
            ("go.mod", "module x"),
            ("uv.lock", ""),
            ("pyproject.toml", "[dependency-groups]\ndev = [\"pytest\"]"),
        ]);
        let expected = [
            ("Tests", "cargo test --locked"),
            ("Tests of Go", "go test ./..."),
            ("Tests of Python", "uv run --offline --locked pytest"),
        ];
        assert_eq!(
            found,
            expected.map(|(name, line)| (name.into(), line.into()))
        );
    }
}
