//! Which files of a change can alter what a passed check says. No machine can tell a good change of
//! a test from a bad one, so this only names them, by their names. See decision 012.

use std::path::Path;

/// With `/`, in the order in which they came.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Touched {
    /// Keep what is known even when following the commands could not finish.
    pub incomplete: bool,
    /// The comparison succeeded but Orchard cannot tell which files a command uses.
    pub uncertain: bool,
    pub programs: Vec<String>,
    pub links: Vec<String>,
    pub submodules: Vec<String>,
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

const TOOLS: &[&str] = &[
    "script",
    "scripts",
    "tool",
    "tools",
    "bin",
    "ci",
    "hooks",
    "tooling",
    "xtask",
    "support",
    "plugins",
    "releases",
    "__mocks__",
    "requirements",
];
const SOURCE: &[&str] = &[
    "rs", "c", "h", "cpp", "hpp", "cs", "go", "java", "kt", "swift", "py", "rb", "php", "js",
    "jsx", "mjs", "cjs", "ts", "tsx", "vue", "svelte", "html", "css", "scss", "sql", "md", "mdx",
    "txt", "rst", "pdf", "png", "jpg", "jpeg", "gif", "webp", "svg", "webm", "snap",
];
const DATA: &[&str] = &[
    "json", "jsonl", "toml", "yaml", "yml", "xml", "cfg", "ini", "lock", "props", "csv", "tsv",
];

fn fixture(folders: &str) -> bool {
    let mut tests = false;
    for part in folders.split('/') {
        if matches!(
            part,
            "fixtures" | "testdata" | "test-data" | "__fixtures__" | "snapshots" | "__snapshots__"
        ) || tests && part == "cases"
        {
            return true;
        }
        tests |= test_folder(part);
    }
    false
}

fn test_folder(part: &str) -> bool {
    matches!(
        part,
        "test" | "tests" | "__tests__" | "spec" | "specs" | "e2e"
    )
}

/// Names include words joined as in a class name, including a word after initials.
fn words(name: &str) -> impl Iterator<Item = &str> {
    name.split(|c: char| !c.is_ascii_alphanumeric())
        .flat_map(|mut part| {
            std::iter::from_fn(move || {
                let b = part.as_bytes();
                if b.is_empty() {
                    return None;
                }
                let at = (1..b.len())
                    .find(|&i| {
                        b[i].is_ascii_uppercase()
                            && (!b[i - 1].is_ascii_uppercase()
                                || b.get(i + 1).is_some_and(u8::is_ascii_lowercase))
                    })
                    .unwrap_or(b.len());
                let (word, rest) = part.split_at(at);
                part = rest;
                Some(word)
            })
        })
}

fn controls(path: &str) -> bool {
    if !path.is_ascii()
        || path.bytes().any(|b| b == b'\\' || b.is_ascii_control())
        || path
            .split('/')
            .any(|part| part.is_empty() || part.starts_with('.'))
    {
        return true;
    }
    let (folders, name) = path.rsplit_once('/').unwrap_or(("", path));
    let lower = name.to_ascii_lowercase();
    let Some(ext) = Path::new(&lower).extension().and_then(|one| one.to_str()) else {
        return true;
    };
    folders.is_empty() && !matches!(ext, "md" | "txt")
        || folders.split('/').any(|part| {
            let lower = part.to_ascii_lowercase();
            TOOLS.contains(&lower.as_str())
                || lower.starts_with("build")
                || is_setting(part, &lower)
        })
        || !(SOURCE.contains(&ext) || DATA.contains(&ext) && fixture(&folders.to_ascii_lowercase()))
        || is_setting(name, &lower)
}

fn is_setting(name: &str, lower: &str) -> bool {
    let first = lower.split('.').next().unwrap_or("");
    first.starts_with("tsconfig")
        || first.starts_with("jsconfig")
        || lower.contains("requirements")
        || lower.contains("constraints")
        || lower.ends_with(".lock.json")
        || matches!(
            lower,
            "cmakelists.txt"
                | "package.json"
                | "package-lock.json"
                | "npm-shrinkwrap.json"
                | "deno.json"
                | "turbo.json"
                | "nx.json"
                | "noxfile.py"
                | "biome.json"
                | "composer.json"
                | "angular.json"
                | "tslint.json"
        )
        || words(name).chain(words(lower)).any(|word| {
            let word = word.to_ascii_lowercase();
            word.ends_with("file")
                || matches!(
                    word.as_str(),
                    "conf"
                        | "config"
                        | "setup"
                        | "settings"
                        | "workspace"
                        | "preset"
                        | "tasks"
                        | "runner"
                        | "helper"
                        | "conftest"
                        | "build"
                        | "make"
                        | "env"
                        | "gradle"
                        | "workflow"
                        | "workflows"
                )
        })
}

/// Compare with lower-case text. A name can follow an option without a space.
fn named(path: &str, text: &str) -> bool {
    let path = path.to_lowercase();
    let (folder, name) = path.rsplit_once('/').unwrap_or(("", &path));
    let stem = name.rsplit_once('.').map_or(name, |(stem, _)| stem);
    let stem = match stem {
        "index" | "main" | "mod" | "__init__" | "__main__" if !folder.is_empty() => {
            folder.rsplit('/').next().unwrap_or(stem)
        }
        _ => stem,
    };
    let word = |c: char| c.is_alphanumeric() || c == '_';
    [name, stem].iter().any(|part| {
        !part.is_empty()
            && text.match_indices(part).any(|(i, _)| {
                let before = &text[..i];
                let after = &text[i + part.len()..];
                !after.starts_with(word)
                    && (!before.ends_with(word) || before.trim_end_matches(word).ends_with('-'))
            })
    })
}

fn mentions(path: &str, text: &str) -> bool {
    let name = path.rsplit('/').next().unwrap_or(path).to_lowercase();
    text.match_indices(&name).any(|(at, _)| {
        let word = |c: char| c.is_alphanumeric() || c == '_';
        !text[..at].ends_with(word) && !text[at + name.len()..].starts_with(word)
    })
}

/// A path from the project root picks just that file. Without one, every match counts.
pub fn reads(path: &str, commands: &[Vec<String>], exists: &dyn Fn(&str) -> bool) -> bool {
    commands.iter().any(|args| {
        let elsewhere = args.iter().any(|arg| {
            matches!(
                arg.split('=').next(),
                Some("-C" | "--cwd" | "--dir" | "--directory" | "--prefix")
            )
        });
        args.iter().any(|arg| {
            let file = arg.strip_prefix("./").unwrap_or(arg);
            if !elsewhere && exists(file) {
                file == path
            } else {
                named(path, &arg.to_lowercase())
            }
        })
    })
}

pub fn test_file(path: &str) -> bool {
    let (folders, name) = path.rsplit_once('/').unwrap_or(("", path));
    let folders = folders.to_ascii_lowercase();
    folders.split('/').any(test_folder)
        || fixture(&folders)
        || name.to_ascii_lowercase().ends_with(".snap")
        || words(name).any(|part| {
            matches!(
                part.to_ascii_lowercase().as_str(),
                "test" | "tests" | "spec" | "specs"
            )
        })
}

impl Touched {
    /// A mode on either side can make a source file a program or redirect a check.
    pub fn with_modes(
        mut self,
        programs: Vec<String>,
        links: Vec<String>,
        submodules: Vec<String>,
    ) -> Self {
        self.programs = programs;
        self.links = links;
        self.submodules = submodules;
        for path in self
            .programs
            .iter()
            .chain(&self.links)
            .chain(&self.submodules)
        {
            if !self.checks.contains(path) && !self.others.contains(path) {
                self.others.push(path.clone());
            }
        }
        self
    }

    pub fn unknown() -> Self {
        Self {
            incomplete: true,
            ..Self::default()
        }
    }

    /// Of [`Self::others`], what can change which program a check runs and how.
    pub fn say_what_runs(&self) -> Vec<String> {
        let all = self.others.iter().filter(|path| {
            controls(path)
                && !self.programs.contains(path)
                && !self.links.contains(path)
                && !self.submodules.contains(path)
        });
        all.cloned().collect()
    }

    /// Only a file named directly by a command contributes its text.
    pub fn of(changed: &[(String, bool)], commands: &[Vec<String>], text: &str) -> Self {
        let command = commands
            .iter()
            .flatten()
            .cloned()
            .collect::<Vec<_>>()
            .join("\n")
            .to_lowercase();
        let text = text.to_lowercase();
        let mut touched = Self::default();
        for (path, steers) in changed {
            let folders = path.rsplit_once('/').map_or("", |(folders, _)| folders);
            let is_check = named(path, &command)
                || mentions(path, &text)
                || folders.split('/').any(|part| named(part, &command));
            let list = match (is_check, steers) {
                (true, _) => &mut touched.checks,
                (_, true) => &mut touched.steering,
                _ if controls(path) || test_file(path) => &mut touched.others,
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
        } = Touched::of(&[(path.into(), false)], &commands, "");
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
        "Cargo.toml",
        "check.mj",
        "json",
        "web/src/list.spec.ts",
        "web/vite.config.ts",
        "web/package.json",
        "scripts/other.mjs",
    ] {
        assert_eq!(of(path), (1, 0), "{path}");
    }
    for path in [
        "crates/a/tests/a.rs",
        "src/test_list.py",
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
        "src/eck.mjs",
    ] {
        assert_eq!(of(path), (0, 0), "{path}");
    }
    let changed = [("AGENTS.md".into(), true), ("tests/AGENTS.md".into(), true)];
    let steering = Touched::of(&changed, &commands, "").steering;
    assert_eq!(steering, ["AGENTS.md", "tests/AGENTS.md"]);
}

#[test]
fn what_can_say_what_a_check_runs_is_told_apart_from_a_test() {
    let of = |path: &str| {
        let touched = Touched::of(&[(path.into(), false)], &[], "");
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
        "tests/fixtures/workflow.yml",
        "scripts/weights.json",
        "tools/example.py",
        "bin/tool.rs",
        "ci/files.json",
        "hooks/add.js",
        "setup.mk",
        "src/unknown.xyz",
        "src/unknown",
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
        "a/__snapshots__/b.txt",
        "src/list.snap",
        "tests/fixtures/a.yml",
    ] {
        assert!(!of(path), "{path}");
    }
}

#[test]
fn direct_files_are_read_once_from_the_named_place() {
    let paths = ["scripts/check.mjs", "sub/check.mjs", "check.mjs"];
    for (arg, expected) in [
        ("scripts/check.mjs", vec![paths[0]]),
        ("check.mjs", vec![paths[2]]),
        ("missing/check.mjs", paths.to_vec()),
        ("cd sub && node check.mjs", paths.to_vec()),
    ] {
        let commands = [vec!["node".into(), arg.into()]];
        let selected: Vec<_> = paths
            .into_iter()
            .filter(|path| reads(path, &commands, &|one| paths.contains(&one)))
            .collect();
        assert_eq!(selected, expected);
    }
    let away = [vec![
        "make".into(),
        "-C".into(),
        "sub".into(),
        "check.mjs".into(),
    ]];
    for path in paths {
        assert!(reads(path, &away, &|one| paths.contains(&one)));
    }
    let found = Touched::default().with_modes(
        vec!["run.py".into()],
        vec!["linked-folder".into()],
        vec!["submodule".into()],
    );
    assert!(!found.uncertain);
    assert_eq!(found.others, ["run.py", "linked-folder", "submodule"]);
    assert!(found.say_what_runs().is_empty());
}

#[test]
fn a_change_that_needs_the_owner_and_the_limit_of_what_names_say() {
    const ASK: bool = true;
    const GO_ON: bool = false;
    const LIMIT: bool = false;
    for (command, file, text, changed, asks) in [
        (
            "sh c",
            "c",
            "# it's here\nfor f in part-*; do sh $f; done\n# it's done",
            "part-one",
            ASK,
        ),
        ("sh c", "c", "sh -c 'sh part-*'", "part-one", ASK),
        (
            "sh c",
            "c",
            "bash -euo pipefail -c 'sh part-*'",
            "part-one",
            ASK,
        ),
        ("sh c", "c", "trap 'sh part-*' EXIT", "part-one", ASK),
        ("sh c", "c", "echo ''#; sh gen", "gen", ASK),
        (
            "sh c",
            "c",
            "find tools -type f -exec sh '{}' ';'",
            "tools/gen",
            ASK,
        ),
        ("bash -euo pipefail -c 'sh part-*'", "", "", "part-one", ASK),
        ("bash -o pipefail -c 'sh part-*'", "", "", "part-one", ASK),
        ("bash --norc -c 'sh part-*'", "", "", "part-one", ASK),
        ("run-parts tools", "", "", "tools/gen", ASK),
        ("go run ./cmd/c", "", "", "cmd/c/main.go", ASK),
        ("python3 -m gen", "", "", "gen.py", ASK),
        ("python3 -mgen", "", "", "gen.py", ASK),
        ("python3 -m tools.gen", "", "", "src/gen.py", ASK),
        ("node tools/check", "", "", "tools/check/index.js", ASK),
        ("node src/check", "", "", "src/check/index.js", ASK),
        ("python3 tools", "", "", "tools/__main__.py", ASK),
        ("python3 src/check", "", "", "src/check/__main__.py", ASK),
        ("make check", "Makefile", "sh gen", "gen", ASK),
        (
            "make check",
            "Makefile",
            "run-parts parts",
            "parts/one",
            ASK,
        ),
        (
            "make check",
            "Makefile",
            "find parts -exec sh {} +",
            "parts/one",
            ASK,
        ),
        (
            "make check",
            "Makefile",
            "ls parts | xargs -n1 sh",
            "parts/one",
            ASK,
        ),
        (
            "make check",
            "Makefile",
            "python3 -m tools.gen",
            "tools/gen.py",
            ASK,
        ),
        ("make -C sub check", "sub/Makefile", "sh gen", "gen", ASK),
        (
            "make check",
            "Makefile",
            "for f in part-*; do sh $f; done",
            "part-one",
            ASK,
        ),
        ("npm test", "package.json", "sh gen", "gen", ASK),
        ("npm test", "package.json", "make check", "gen", ASK),
        (
            "npm test",
            "package.json",
            "run-parts parts",
            "parts/one",
            ASK,
        ),
        (
            "node c.js",
            "c.js",
            "require('child_process').execSync('sh gen')",
            "gen",
            ASK,
        ),
        (
            "node c.js",
            "c.js",
            "import cp from 'child_process'; cp.execSync('sh gen')",
            "gen",
            ASK,
        ),
        (
            "node c.js",
            "sub/c.js",
            "import './helper.js';",
            "src/helper.js",
            ASK,
        ),
        (
            "node c.js",
            "sub/c.js",
            "require('./helper.js')",
            "src/helper.js",
            ASK,
        ),
        ("sh c", "c", "cat notes.md | sh", "notes.md", ASK),
        ("sh -c 'sh gen.py'", "", "", "gen.py", ASK),
        ("sh c", "c", ". tools/task", "task", ASK),
        ("sh c", "c", "source task", "task", ASK),
        ("sh c", "c", "eval 'sh task'", "task", ASK),
        ("sh c", "c", "sh $task", "task", ASK),
        ("sh c", "c", "sh \"$task\"", "task", ASK),
        ("sh c", "c", "sh 'unfinished", "unfinished", ASK),
        ("sh c", "c", "sh file\\ name", "file name", ASK),
        ("sh c", "c", "# it's here\nsh gen\n# it's done", "gen", ASK),
        ("sh c", "c", "echo \"$(cat notes.md)\"", "notes.md", ASK),
        (
            "sh c",
            "c",
            "set -eu\ncd \"$(dirname \"$0\")\"\ncargo test",
            "src/lib.rs",
            GO_ON,
        ),
        ("cargo test", "", "", "src/lib.rs", GO_ON),
        ("make check", "Makefile", "cargo test", "src/lib.rs", GO_ON),
        ("npm test", "package.json", "vitest run", "src/a.ts", GO_ON),
        ("pytest", "", "", "src/a.py", GO_ON),
        (
            "node c.mjs",
            "c.mjs",
            "if (a([1, 2]) < 3) { throw \"it's ok\" }",
            "src/a.ts",
            GO_ON,
        ),
        (
            "python3 c.py",
            "c.py",
            "if a([1, 2]) < 3: print(\"it's ok\")",
            "src/a.py",
            GO_ON,
        ),
        (
            "mise exec -- node scripts/check.mjs",
            "scripts/check.mjs",
            include_str!("../../../scripts/check.mjs"),
            "src/lib.rs",
            GO_ON,
        ),
        (
            "node scripts/check.mjs",
            "scripts/check.mjs",
            "{}",
            "docs/guide.md",
            GO_ON,
        ),
        (
            "make check",
            "Makefile",
            "go run ./cmd/c",
            "cmd/c/main.go",
            LIMIT,
        ),
        (
            "make check",
            "Makefile",
            "python3 -m gen",
            "src/gen.py",
            LIMIT,
        ),
        (
            "npm test",
            "package.json",
            "python3 -m gen",
            "src/gen.py",
            LIMIT,
        ),
        (
            "npm test",
            "package.json",
            "go run ./cmd/c",
            "cmd/c/main.go",
            LIMIT,
        ),
        (
            "python3 c.py",
            "c.py",
            "import ordinary",
            "src/ordinary.py",
            LIMIT,
        ),
        (
            "sh c",
            "c",
            "for f in part-*; do sh $f; done",
            "src/part-one.js",
            LIMIT,
        ),
        (
            "sh c",
            "c",
            "for f in parts/*.py; do python $f; done",
            "parts/one.py",
            LIMIT,
        ),
        ("run-parts parts", "", "", "parts/one.py", ASK),
        ("sh c", "c", "sh *.py", "src/task.py", LIMIT),
        ("sh c", "c", "find . -exec sh {} +", "src/other.py", LIMIT),
        ("sh c", "c", "xargs sh", "src/other.py", LIMIT),
        ("sh c", "c", "sh runner.sh", "src/other.py", LIMIT),
        ("sh c", "c", "sh runner.sh", "runner.sh", ASK),
        ("sh c", "c", "sh ordinary.sh", "src/ordinary.py", GO_ON),
        (
            "node c.js",
            "src/c.js",
            "import './test.js'",
            "test.js",
            ASK,
        ),
        (
            "node c.js",
            "src/d.js",
            "import './test.js'",
            "src/test.js",
            LIMIT,
        ),
        ("node c.js", "c.js", "otherbell.js", "src/bell.js", GO_ON),
        ("make check", "Makefile", "python3 -m gen", "gen.py", ASK),
        ("npm test", "package.json", "python3 -m gen", "gen.py", ASK),
        ("python3 c.py", "c.py", "import helper", "helper.py", ASK),
        (
            "sh c",
            "c",
            "for f in part-*; do sh $f; done",
            "part-one.js",
            ASK,
        ),
        ("sh c", "c", "sh *.py", "task.py", ASK),
        ("sh c", "c", "find . -exec sh {} +", "other.py", ASK),
        ("sh c", "c", "xargs sh", "other.py", ASK),
        ("sh c", "c", "sh runner.sh", "other.py", ASK),
        ("sh c", "c", "sh runner.sh", "runner.py", ASK),
        (
            "node c.js",
            "src/d.js",
            "import './test.js'",
            "test.js",
            ASK,
        ),
        ("node c.js", "c.js", "otherfile.js", "file.js", ASK),
        ("cargo test", "", "", "docs/sample.webm", GO_ON),
        ("cargo test", "", "", "src/notes.md", GO_ON),
        ("cargo test", "", "", "src/letter.py", GO_ON),
        ("python package", "", "", "src/package/__init__.py", ASK),
        ("go run ./cmd/post", "", "", "cmd/post/mod.rs", ASK),
    ] {
        let commands = [command.split_whitespace().map(str::to_owned).collect()];

        let text = if reads(file, &commands, &|arg| arg == file) {
            text
        } else {
            ""
        };
        let found = Touched::of(&[(changed.into(), false)], &commands, text);
        assert_eq!(
            !found.checks.is_empty() || !found.say_what_runs().is_empty(),
            asks,
            "{command} {text} {changed}"
        );
    }
    for name in ["test[0].py", "check (local).py", "one;two", "a&b", "a|b"] {
        for quote in ['\'', '"'] {
            assert!(mentions(
                name,
                &format!("python {quote}tools/{name}{quote}")
            ));
        }
    }
}

#[test]
fn only_ordinary_changes_can_go_on() {
    for path in [
        "gulpfile.js",
        "Gruntfile.js",
        "karma.conf.js",
        "wdio.conf.ts",
        "testem.js",
        "dprint.json",
        "knip.json",
        "lerna.json",
        "rush.json",
        "project.json",
        "src/conFtest.py",
        "src/vite.conFig.ts",
        "src/jest.setUp.js",
        "src/config/common.js",
        "src/settings/main.py",
        "conf/site.py",
        "setup/app.js",
        "tasks/test.py",
        "env/main.rs",
        "src/prodSettings/a.js",
        "src/cOnFiG/a.js",
        "dev-requirements.txt",
        "src/devrequirements.txt",
        "src/constraints-dev.txt",
        "pip-constraints.txt",
        "src/devConstraints.txt",
        "src/setupTests.js",
        "cypress/support/index.ts",
        "spec/spec_helper.rb",
        ".pnpmfile.cjs",
        ".yarn/plugins/cache.js",
        "webpack.common.js",
        ".storybook/main.ts",
        "tasks.py",
        "fabfile.py",
        "dodo.py",
        "toxfile.py",
        "hatch_build.py",
        "settings.py",
        "requirements/dev.txt",
        "Package.swift",
        "magefile.go",
        "buildSrc/src/Test.kt",
        "buildsrc/src/Test.kt",
        "CMakePresets.json",
        "global.json",
        "Dangerfile.swift",
        "script/ci.py",
        "tool/tasks.rs",
        "xtask/src/main.rs",
        "src/confteſt.py",
        "src/vite.conﬁg.ts",
        "src/é.rs",
        "src/e\u{301}.rs",
        "src/a\\b.rs",
        "src/a\nb.rs",
        "src/.other/a.ts",
        "src/.other.ts",
        "app/__mocks__/a.js",
        "app/releases/a.js",
        "plugins/a.js",
        "src/runner.js",
        "src/Env.ts",
        "src/conf.js",
        "src/testrc.json",
        "src/config.ts",
        "src/BuildTests.ts",
        "src/XMLSettings.java",
        "src/myWorkspace.py",
        "src/preset.ts",
        "src/Tasks.ts",
        "src/make-steps.py",
        "src/testHelper.js",
        "src/Fabfile.py",
        "main.js",
        "eck.mjs",
        "constraints.txt",
        "src/data.json",
        "src/cases/a.json",
        "tests/fixtures/project.config.json",
        "tests/fixtures/workflow.yml",
        "src/fixtures/.env",
        "tests/fixtures/package.json",
        "src/requirements.txt",
    ] {
        let found = Touched::of(&[(path.into(), false)], &[], "");
        assert_eq!(found.say_what_runs(), [path], "{path}");
    }
    for (arg, path) in [
        ("cargo xtask check", "xtask/src/main.rs"),
        ("cargo run -p checker", "checker/src/main.rs"),
        ("cargo run -pchecker", "checker/src/other.rs"),
        ("npm test -w checker", "app/checker/a.js"),
        ("pnpm --filter=checker test", "packages/checker/src/test.ts"),
        ("make -Cchecker", "checker/src/a.rs"),
        ("gulp", "sub/gulp/else.js"),
    ] {
        let commands = [arg.split_whitespace().map(str::to_owned).collect()];
        let found = Touched::of(&[(path.into(), false)], &commands, "");
        assert_eq!(found.checks, [path], "{arg} {path}");
    }
    for path in [
        "readme.md",
        "notes.txt",
        "src/ordinary.ts",
        "src/confetti.go",
        "src/maker.rs",
        "src/profiles.rb",
    ] {
        assert_eq!(
            Touched::of(&[(path.into(), false)], &[], ""),
            Touched::default(),
            "{path}"
        );
    }
    for path in [
        "Bell.Tests/BellTests.cs",
        "src/BellTest.java",
        "src/ListTests.kt",
        "src/BellSpec.kt",
        "src/fixtures/a.json",
        "src/testdata/a.toml",
        "src/test-data/a.yaml",
        "src/__fixtures__/a.xml",
        "tests/cases/a.ini",
        "src/snapshots/a.csv",
        "src/__snapshots__/a.snap",
    ] {
        let found = Touched::of(&[(path.into(), false)], &[], "");
        assert_eq!(found.others, [path], "{path}");
        assert!(found.say_what_runs().is_empty(), "{path}");
    }
}
