//! Which files of a change can alter what a passed check says. No machine can tell a good change of
//! a test from a bad one, so this only names them, by their names. See decision 012.

use std::path::Path;

/// With `/`, in the order in which they came.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Touched {
    /// A coding tool follows them as if the owner had written them.
    pub steering: Vec<String>,
    /// The command of a check has the name of the file in it.
    pub checks: Vec<String>,
    /// By their names, without the ones above. Other files can matter just as much, so an empty
    /// list is no proof.
    pub others: Vec<String>,
    /// Too long or no text. The Host adds them.
    pub unread: Vec<String>,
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
const NAMES: [&str; 20] = [
    "makefile",
    "gnumakefile",
    "bsdmakefile",
    "cmakelists.txt",
    "justfile",
    "dockerfile",
    "rakefile",
    "gemfile",
    "package.json",
    "package-lock.json",
    "npm-shrinkwrap.json",
    "deno.json",
    "deno.jsonc",
    "turbo.json",
    "nx.json",
    "pom.xml",
    "go.mod",
    "build.rs",
    "setup.py",
    "noxfile.py",
];
const ENDINGS: [&str; 13] = [
    "sh", "bash", "zsh", "ps1", "bat", "mk", "toml", "ini", "cfg", "yml", "yaml", "lock", "snap",
];

/// The settings of a tool that carry one of many names, such as `.babelrc.json` or `build.gradle.kts`.
fn is_setting(name: &str) -> bool {
    let first = name.trim_start_matches('.').split('.').next().unwrap_or("");
    name.starts_with('.') && first.ends_with("rc")
        || first == "dockerfile"
        || first.starts_with("tsconfig")
        || first.starts_with("requirements") && name.ends_with(".txt")
        || name.split('.').skip(1).any(|one| one == "gradle")
}

fn says_so(path: &str) -> bool {
    let path = path.to_lowercase();
    let (folders, name) = path.rsplit_once('/').unwrap_or(("", &path));
    let ending = Path::new(name).extension().and_then(|one| one.to_str());
    let mut words = name.split(|c: char| !c.is_alphanumeric());
    folders.split('/').any(|one| FOLDERS.contains(&one))
        || NAMES.contains(&name)
        || is_setting(name)
        || ending.is_some_and(|one| ENDINGS.contains(&one))
        || words.any(|one| ["test", "tests", "spec", "conftest", "config"].contains(&one))
}

/// Whether a file with this name can say what a check runs, such as a `Makefile`, a script or the settings
/// of a tool, and is no test itself. What a test only reads can have the ending of a setting.
fn can_say_what_runs(path: &str) -> bool {
    let path = path.to_lowercase();
    let (folders, name) = path.rsplit_once('/').unwrap_or(("", &path));
    let ending = Path::new(name).extension().and_then(|one| one.to_str());
    let has = |some: &[&str]| folders.split('/').any(|one| some.contains(&one));
    let mut words = name.split(|c: char| !c.is_alphanumeric());
    has(&["scripts", "ci", ".github", ".cargo", ".config"])
        || NAMES.contains(&name)
        || is_setting(name)
        || words.any(|one| ["conftest", "config"].contains(&one))
        || ending.is_some_and(|one| ["sh", "bash", "zsh", "ps1", "bat", "mk"].contains(&one))
        || ending.is_some_and(|one| one != "snap" && ENDINGS.contains(&one))
            && !has(&["fixtures", "snapshots", "__snapshots__"])
}

/// In any case and anywhere in the command, so nobody has to know what a shell makes of it, such as
/// `cd web && ./check.sh`. A file with the same name in another folder counts too, and that only
/// asks the owner once more.
fn is_named(path: &str, command: &[String]) -> bool {
    let of_a_name = |c: char| c.is_alphanumeric() || "_-.".contains(c);
    let name = path.rsplit('/').next().unwrap_or(path).to_lowercase();
    command.iter().any(|word| {
        let word = word.to_lowercase();
        word.match_indices(&name).any(|(at, _)| {
            let before = word[..at].chars().next_back();
            let after = word[at + name.len()..].chars().next();
            !before.into_iter().chain(after).any(of_a_name)
        })
    })
}

impl Touched {
    /// Of [`Self::others`], what can change which program a check runs and how.
    pub fn say_what_runs(&self) -> Vec<String> {
        let all = self.others.iter().filter(|path| can_say_what_runs(path));
        all.cloned().collect()
    }

    /// `changed` holds each path with whether it steers a tool, which the adapters know. `commands`
    /// are those of the project's checks.
    pub fn of(changed: &[(String, bool)], commands: &[Vec<String>]) -> Self {
        let mut touched = Self::default();
        for (path, steers) in changed {
            let is_check = commands.iter().any(|one| is_named(path, one));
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
    let commands: [Vec<String>; 9] = [
        command(&["node", "./scripts/check.mjs", "--config=lint.json"]),
        command(&["sh", "-c", "cd web && 'tools/run' all"]),
        command(&["cargo", "test"]),
        command(&["sh", "-c", "cd web && ./all.sh"]),
        command(&["sh", "-c", "${PWD}/pwd.sh"]),
        command(&["sh", "tools/../up.sh"]),
        command(&["sh", "tools//twice.sh"]),
        command(&["sh", "run checks.sh"]),
        command(&["node", "app/(ci)/Look.mjs"]),
    ];
    let of = |path: &str| {
        let Touched {
            steering,
            checks,
            others,
            ..
        } = Touched::of(&[(path.into(), false)], &commands);
        assert!(steering.is_empty());
        (checks.len(), others.len())
    };
    for path in [
        "scripts/check.mjs",
        "lint.json",
        "tools/run",
        "web/all.sh",
        "pwd.sh",
        "up.sh",
        "tools/twice.sh",
        "run checks.sh",
        "app/(ci)/look.mjs",
        "other/check.mjs",
    ] {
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
        "eck.mjs",
        "check.mj",
        "json",
    ] {
        assert_eq!(of(path), (0, 0), "{path}");
    }
    let changed = [("AGENTS.md".into(), true), ("tests/AGENTS.md".into(), true)];
    let steering = Touched::of(&changed, &commands).steering;
    assert_eq!(steering, ["AGENTS.md", "tests/AGENTS.md"]);
}

#[test]
fn what_can_say_what_a_check_runs_is_told_apart_from_a_test() {
    let of = |path: &str| {
        let touched = Touched::of(&[(path.into(), false)], &[]);
        assert_eq!(touched.others, [path], "{path}");
        !touched.say_what_runs().is_empty()
    };
    for path in [
        "Makefile",
        "web/package.json",
        "Cargo.toml",
        "Cargo.lock",
        "build.rs",
        "scripts/other.mjs",
        ".github/workflows/a.yml",
        ".cargo/config.toml",
        "web/vite.config.ts",
        "pytest.ini",
        "tests/conftest.py",
        "tests/run.sh",
        "tests/Makefile",
        "tests/jest.config.js",
        "tests/pytest.ini",
        "tests/Cargo.toml",
        "GNUmakefile",
        "package-lock.json",
        "CMakeLists.txt",
        "app/build.gradle.kts",
        "tsconfig.build.json",
        ".babelrc.json",
        "web/.eslintrc",
        "Dockerfile.test",
        "requirements-dev.txt",
        "go.mod",
    ] {
        assert!(of(path), "{path}");
    }
    for path in [
        "crates/a/tests/a.rs",
        "web/src/list.spec.ts",
        "src/test_list.py",
        "tests/fixtures/a.yml",
        "a/__snapshots__/b.txt",
        "src/list.snap",
    ] {
        assert!(!of(path), "{path}");
    }
}
