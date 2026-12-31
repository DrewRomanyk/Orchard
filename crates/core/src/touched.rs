//! Which files of a change can alter what a passed check says. No machine can tell a good change of
//! a test from a bad one, so this only names them, by their names. See decision 012.

use std::{collections::HashSet, path::Path};

/// With `/`, in the order in which they came.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Touched {
    /// Keep what is known even when following the commands could not finish.
    pub incomplete: bool,
    /// The comparison succeeded but Orchard cannot tell which files a command uses.
    pub uncertain: bool,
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

/// File names that a command or a script can name, including quoted paths and names
/// relative to another folder. This never interprets a shell program.
pub fn references(text: &str) -> HashSet<String> {
    let mut all = HashSet::new();
    let mut keep = |part: &str| {
        let name = part.rsplit('/').next().unwrap_or_default().trim();
        if !name.is_empty() {
            all.insert(name.to_lowercase());
        }
    };
    keep(text);
    for part in text.split(['\'', '"', '`']) {
        keep(part);
        for word in part.split(|ch: char| !ch.is_alphanumeric() && !"_-./".contains(ch)) {
            for component in word.split('/') {
                keep(component);
            }
        }
    }
    all
}

/// The program and its arguments arrive separately, including the whole text of a shell's -c.
pub fn in_command(words: &[String]) -> (HashSet<String>, bool) {
    let mut names = HashSet::new();
    let mut unsure = false;
    command(words, &mut names, &mut unsure, 0);
    (names, unsure)
}

fn command(words: &[String], names: &mut HashSet<String>, unsure: &mut bool, depth: usize) {
    for (i, word) in words.iter().enumerate() {
        names.extend(references(word));
        let program = word.rsplit('/').next().unwrap_or_default();
        let rest = &words[i + 1..];
        match program {
            "eval" | "run-parts" | "xargs" => *unsure = true,
            "find" if rest.iter().any(|arg| arg.starts_with("-exec")) => *unsure = true,
            "go" if rest.first().is_some_and(|arg| arg == "run")
                && !rest.get(1).is_some_and(|arg| arg.ends_with(".go")) =>
            {
                *unsure = true
            }
            "make" | "gmake" => names.extend([
                "makefile".into(),
                "gnumakefile".into(),
                "bsdmakefile".into(),
            ]),
            "npm" | "pnpm" | "yarn" | "bun" => {
                names.insert("package.json".into());
            }
            python if python.starts_with("python") => {
                for (n, arg) in rest.iter().enumerate() {
                    if arg == "-m" {
                        if let Some(module) = rest.get(n + 1) {
                            names.insert(format!(
                                "{}.py",
                                module.rsplit('.').next().unwrap_or_default().to_lowercase()
                            ));
                            names.extend(["__init__.py".into(), "__main__.py".into()]);
                        } else {
                            *unsure = true;
                        }
                    }
                }
            }
            "sh" | "bash" | "dash" | "zsh" | "ksh" | "ash" => {
                if let Some(n) = rest
                    .iter()
                    .take_while(|word| word.starts_with('-'))
                    .position(|opt| opt.contains('c'))
                {
                    if let Some(text) = rest.get(n + 1).filter(|_| depth < 6) {
                        script(text, names, unsure, depth + 1);
                    } else {
                        *unsure = true;
                    }
                }
            }
            _ => {}
        }
    }
}

/// A shell comment ends at the newline even if its words contain a quote. Quoted
/// names stay whole. The command inside a shell's -c has quoting of its own.
fn script(text: &str, names: &mut HashSet<String>, unsure: &mut bool, depth: usize) {
    let mut words = Vec::new();
    let mut word = String::new();
    let mut quote = None;
    let mut comment = false;
    for c in text.chars().chain(['\n']) {
        if comment && c != '\n' {
            continue;
        }
        comment = false;
        if let Some(end) = quote {
            if c == end {
                quote = None;
            } else {
                *unsure |= matches!(c, '\\' | '`' | '$');
                word.push(c);
            }
        } else if c == '#' && word.is_empty() {
            comment = true;
        } else if matches!(c, '\'' | '"') {
            quote = Some(c);
        } else if c.is_whitespace() || ";|&()<>".contains(c) {
            *unsure |= matches!(c, '|' | '<' | '>');
            if !word.is_empty() {
                words.push(std::mem::take(&mut word));
            }
            if !words.is_empty() && "\n;|&()<>".contains(c) {
                command(&words, names, unsure, depth);
                words.clear();
            }
        } else {
            *unsure |= "\\`$*?[]{}~".contains(c);
            word.push(c);
        }
    }
    if quote.is_some() {
        *unsure = true;
        names.extend(references(&word));
        command(&words, names, unsure, depth);
    }
}

pub fn in_script(text: &str) -> (HashSet<String>, bool) {
    let mut names = HashSet::new();
    let mut unsure = false;
    script(text, &mut names, &mut unsure, 0);
    (names, unsure)
}

/// For build descriptions a variable alone says nothing. Follow literal file
/// names anywhere in them. Imports belong to the program being tested.
pub fn in_file(name: &str, text: &str) -> (HashSet<String>, bool) {
    if matches!(
        name,
        "makefile" | "bsdmakefile" | "gnumakefile" | "package.json"
    ) || name.ends_with(".mk")
    {
        return (references(text), false);
    }
    if matches!(
        name.rsplit('.').next(),
        Some("js" | "mjs" | "ts" | "cjs" | "py")
    ) && !text.starts_with("#!/bin/sh")
    {
        let mut names = HashSet::new();
        let mut uncertain = false;
        for statement in text.lines().flat_map(|line| line.split(';')) {
            let statement = statement.trim_start();
            if statement.starts_with("import ")
                || statement.starts_with("from ")
                || statement.contains("require(")
            {
                continue;
            }
            script(statement, &mut names, &mut uncertain, 0);
        }
        return (names, uncertain);
    }
    in_script(text)
}

#[test]
fn each_name_in_a_check_counts_and_an_uncertain_command_waits() {
    for (script, name, unsure) in [
        ("python 'tools/check(1).py'", "check(1).py", false),
        ("sh 'build[1].py'", "build[1].py", false),
        ("sh \"check (local).py\"", "check (local).py", false),
        ("grep -q ok notes.md", "notes.md", false),
        ("cat notes.md", "notes.md", false),
        ("echo \"$(cat notes.md)\"", "notes.md", true),
        ("cat task | sh", "task", true),
        (". tools/task", "task", false),
        ("source task", "task", false),
        ("eval 'sh task'", "task", true),
        ("sh $task", "task", true),
        ("sh \"$task\"", "task", true),
        ("sh *.py", "task.py", true),
        ("sh 'unfinished", "unfinished", true),
        ("sh file\\ name", "file name", true),
    ] {
        let (names, incomplete) = in_script(script);
        assert_eq!(incomplete, unsure, "{script}");
        for changed in [false, true] {
            let path = if changed { name } else { "other.txt" };
            let found = Touched::following(&[(path.into(), false)], &[], &names);
            assert_eq!(
                incomplete || !found.checks.is_empty(),
                unsure || changed,
                "{script} {path}"
            );
        }
    }
    for name in ["test[0].py", "check (local).py", "one;two", "a&b", "a|b"] {
        for quote in ['\'', '"'] {
            let wrapper = format!("python {quote}tools/{name}{quote}");
            assert!(in_script(&wrapper).0.contains(name));
        }
    }
}

impl Touched {
    /// A link can redirect the whole check, even if the name printed by Git
    /// only names a folder. Its target is never opened.
    pub fn with_links(mut self, links: &[String]) -> Self {
        self.uncertain |= !links.is_empty();
        for link in links {
            if !self.checks.contains(link) && !self.others.contains(link) {
                self.others.push(link.clone());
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
        let all = self.others.iter().filter(|path| can_say_what_runs(path));
        all.cloned().collect()
    }

    /// `changed` holds each path with whether it steers a tool, which the adapters know. `commands`
    /// are those of the project's checks.
    pub fn of(changed: &[(String, bool)], commands: &[Vec<String>]) -> Self {
        Self::following(changed, commands, &HashSet::new())
    }

    /// Also count literal names reached by following the commands into the repository.
    pub fn following(
        changed: &[(String, bool)],
        commands: &[Vec<String>],
        names: &HashSet<String>,
    ) -> Self {
        let mut touched = Self::default();
        for (path, steers) in changed {
            let name = path.rsplit('/').next().unwrap_or(path).to_lowercase();
            let is_check = names.contains(&name) || commands.iter().any(|one| is_named(path, one));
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
#[test]
fn what_a_check_runs_and_what_it_only_imports() {
    for link in ["linked-folder", "submodule"] {
        let found = Touched::default().with_links(&[link.into()]);
        assert!(found.uncertain);
        assert_eq!(found.others, [link]);
    }
    let cases = [
        (
            "sh check",
            "check",
            "# it's here\nfor f in part-*; do sh $f; done\n# it's done",
            "part-one",
            true,
        ),
        (
            "sh check",
            "check",
            "# it's here\nsh gen\n# it's done",
            "gen",
            true,
        ),
        (
            "sh check",
            "check",
            "# it's here\n# it's done",
            "other",
            false,
        ),
        (
            "sh check",
            "check",
            "# it's here\nsh part-*\n# it's done",
            "part-one",
            true,
        ),
        ("sh check", "check", "# ignore $args and *", "other", false),
        ("sh -c 'sh gen'", "", "", "gen", true),
        ("sh -c 'sh part-*'", "", "", "part-one", true),
        ("sh -c 'sh $part'", "", "", "part-one", true),
        ("sh -c 'sh run'", "run", "sh gen", "gen", true),
        (
            "make check",
            "makefile",
            "check:\n\t@sh gen $(args)",
            "gen",
            true,
        ),
        (
            "make check",
            "makefile",
            "check:\n\t@sh gen $(args)",
            "other",
            false,
        ),
        (
            "npm test",
            "package.json",
            r#"{"scripts":{"test":"sh gen $args"}}"#,
            "gen",
            true,
        ),
        (
            "npm test",
            "package.json",
            r#"{"scripts":{"test":"sh gen $args"}}"#,
            "other",
            false,
        ),
        ("python3 -m gen", "", "", "gen.py", true),
        ("python3 -m tools.gen", "", "", "gen.py", true),
        (
            "python3 run.py",
            "run.py",
            "import helper",
            "helper.py",
            false,
        ),
        (
            "node run.mjs",
            "run.mjs",
            "import './helper.js';",
            "helper.js",
            false,
        ),
        (
            "node run.js",
            "run.js",
            "const x = require('./helper.js');",
            "helper.js",
            false,
        ),
        ("go run ./tools", "", "", "main.go", true),
        ("find . -exec sh gen +", "", "", "other", true),
        ("cat list | xargs sh", "", "", "other", true),
        ("xargs sh", "", "", "other", true),
        ("run-parts tools", "", "", "other", true),
    ];
    for (check, file, text, changed, needs_owner) in cases {
        let (mut names, mut uncertain) = in_script(check);
        if names.contains(file) {
            let (more, unsure) = in_file(file, text);
            names.extend(more);
            uncertain |= unsure;
        }
        let found = Touched::following(&[(changed.into(), false)], &[], &names);
        assert_eq!(
            uncertain || !found.checks.is_empty(),
            needs_owner,
            "{check} {text} {changed}"
        );
    }
}
