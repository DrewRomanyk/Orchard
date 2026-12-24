//! Which files of a change can alter what a passed check says. A worker may change a test or a
//! script in the same change that it is meant to try. No machine can tell a good change of a test
//! from a bad one, so this only names them, by their names. See decision 012.

use std::path::Path;

/// The paths are those of the project, with `/`, in the order in which they came.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Touched {
    /// A coding tool follows them as if the owner had written them.
    pub steering: Vec<String>,
    /// The command of a check names the file itself.
    pub checks: Vec<String>,
    /// Tests, scripts and settings by their names, without the ones above. Other files can matter
    /// just as much, so an empty list is no proof.
    pub others: Vec<String>,
}

const FOLDERS: [&str; 14] = [
    "test",
    "tests",
    "__tests__",
    "spec",
    "specs",
    "e2e",
    "fixtures",
    "snapshots",
    "__snapshots__",
    "scripts",
    "ci",
    ".github",
    ".cargo",
    ".config",
];
const NAMES: [&str; 8] = [
    "makefile",
    "justfile",
    "dockerfile",
    "rakefile",
    "gemfile",
    "package.json",
    "build.rs",
    "setup.py",
];
const ENDINGS: [&str; 13] = [
    "sh", "bash", "zsh", "ps1", "bat", "mk", "toml", "ini", "cfg", "yml", "yaml", "lock", "snap",
];

/// Whether the name says that this is a test, a script or a setting.
fn says_so(path: &str) -> bool {
    let path = path.to_lowercase();
    let (folders, name) = path.rsplit_once('/').unwrap_or(("", &path));
    let ending = Path::new(name).extension().and_then(|one| one.to_str());
    let mut words = name.split(|c: char| !c.is_alphanumeric());
    folders.split('/').any(|one| FOLDERS.contains(&one))
        || NAMES.contains(&name)
        || ending.is_some_and(|one| ENDINGS.contains(&one))
        || words.any(|one| ["test", "tests", "spec", "conftest", "config"].contains(&one))
}

/// Everything in a command that could be a path. One word of it can be a whole line for a shell.
fn named(command: &[String]) -> impl Iterator<Item = &str> {
    let apart = |c: char| c.is_whitespace() || "\"'`;&|()<>=,:$".contains(c);
    let parts = command.iter().flat_map(move |word| word.split(apart));
    parts.map(|part| part.trim_start_matches("./"))
}

impl Touched {
    /// `changed` holds each path with whether it steers a tool, which the adapters know.
    /// `commands` are those of the project's checks.
    pub fn of(changed: &[(String, bool)], commands: &[Vec<String>]) -> Self {
        let mut touched = Self::default();
        for (path, steers) in changed {
            let is_check = commands
                .iter()
                .any(|one| named(one).any(|part| part == path));
            let list = match (is_check, steers) {
                (true, _) => &mut touched.checks,
                (_, true) => &mut touched.steering,
                _ if says_so(path) => &mut touched.others,
                _ => continue,
            };
            list.push(path.clone());
        }
        touched
    }
}

#[test]
fn a_change_of_a_check_a_test_or_a_script_is_named() {
    let command = |words: &[&str]| words.iter().map(|word| (*word).into()).collect();
    let commands: [Vec<String>; 3] = [
        command(&["node", "./scripts/check.mjs", "--config=lint.json"]),
        command(&["sh", "-c", "cd web && 'tools/run' all"]),
        command(&["cargo", "test"]),
    ];
    let of = |path: &str| {
        let Touched {
            steering,
            checks,
            others,
        } = Touched::of(&[(path.into(), false)], &commands);
        assert!(steering.is_empty());
        (checks.len(), others.len())
    };
    for path in ["scripts/check.mjs", "lint.json", "tools/run"] {
        assert_eq!(of(path), (1, 0), "{path}");
    }
    for path in [
        "scripts/other.mjs",
        "crates/a/tests/a.rs",
        "web/src/list.spec.ts",
        "src/test_list.py",
        "web/vite.config.ts",
        "Cargo.toml",
        "web/package.json",
        "Makefile",
        ".github/workflows/a.yml",
        "a/__snapshots__/b.txt",
    ] {
        assert_eq!(of(path), (0, 1), "{path}");
    }
    for path in [
        "src/main.rs",
        "docs/testing.md",
        "src/latest.rs",
        "check.mjs",
        "web",
    ] {
        // `web` is only a folder of the command. A folder never stands in a list of files.
        let expected = if path == "web" { (1, 0) } else { (0, 0) };
        assert_eq!(of(path), expected, "{path}");
    }
    let changed = [("AGENTS.md".into(), true), ("tests/AGENTS.md".into(), true)];
    let steering = Touched::of(&changed, &commands).steering;
    assert_eq!(steering, ["AGENTS.md", "tests/AGENTS.md"]);
}
