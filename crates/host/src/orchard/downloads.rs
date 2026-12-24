//! How the owner prepares what the checks of a project download. Orchard finds the lock files on the
//! base branch and says which command fits. It never runs one: that needs the network, and it runs
//! code of the project outside of any sandbox.
//!
//! The owner's command also notes the ID that git gives the lock file. So a check that fails later
//! can say that the downloads are for another one. Orchard only reads these notes.

use std::{collections::BTreeSet, path::Path};

use orchard_runner::{Commit, Project, small_file};
use orchard_store::ProjectView;

use super::{Orchard, Reply, attached::quoted, runner};
use crate::types::{Downloads, Preparing, Problem, Refusal};

/// A project with many packages can have a lock file in each.
const SHOWN: usize = 6;

/// The notes stand in here, inside of a project's prepared downloads, each at the path of its file.
const NOTES: &str = "orchard";

/// Of the lock files that changed, a check names so many, and none with a longer path.
const NAMED: usize = 3;
const LONGEST_PATH: usize = 100;

struct Tool {
    name: &'static str,
    /// The end of the file name by which one knows it.
    file: &'static str,
    /// `{P}` is the folder for this project, `{F}` the file.
    prepare: &'static str,
    /// A check that finds those downloads.
    check: &'static str,
}

/// As in `docs/prepare-downloads.md`. Where a check looks for them is in `sandbox.rs`. `bun run` is
/// not here, because it wants to list folders that are closed to a check.
const TOOLS: [Tool; 9] = [
    Tool {
        name: "pnpm",
        file: "pnpm-lock.yaml",
        prepare: "XDG_CACHE_HOME={P} pnpm fetch --store-dir {P}/pnpm-store",
        check: "XDG_RUNTIME_DIR=\"$TMPDIR\" pnpm install --offline --frozen-lockfile \
                --store-dir \"$XDG_CACHE_HOME/pnpm-store\" && pnpm test",
    },
    Tool {
        name: "npm",
        file: "package-lock.json",
        prepare: "npm ci",
        check: "npm ci && npm test",
    },
    Tool {
        name: "Bun",
        file: "bun.lock",
        prepare: "BUN_INSTALL_CACHE_DIR={P}/bun bun install --frozen-lockfile",
        check: "bun install --frozen-lockfile && bun test",
    },
    Tool {
        name: "Bun",
        file: "bun.lockb",
        prepare: "BUN_INSTALL_CACHE_DIR={P}/bun bun install --frozen-lockfile",
        check: "bun install --frozen-lockfile && bun test",
    },
    Tool {
        name: "Cargo",
        file: "Cargo.lock",
        prepare: "cargo fetch --locked",
        check: "cargo test --locked",
    },
    Tool {
        name: "uv",
        file: "uv.lock",
        prepare: "UV_CACHE_DIR={P}/uv uv sync --locked",
        check: "uv run --offline --locked pytest",
    },
    Tool {
        name: "Go",
        file: "go.sum",
        prepare: "GOMODCACHE={P}/go/mod go mod download",
        check: "go test ./...",
    },
    Tool {
        name: ".NET",
        file: ".sln",
        prepare: "NUGET_PACKAGES={P}/nuget dotnet restore {F}",
        check: DOTNET,
    },
    Tool {
        name: ".NET",
        file: ".slnx",
        prepare: "NUGET_PACKAGES={P}/nuget dotnet restore {F}",
        check: DOTNET,
    },
];

/// Its servers and the look for known problems need what a check does not have.
const DOTNET: &str = "dotnet build {F} -m:1 -nodeReuse:false -p:UseSharedCompilation=false \
                      -p:NuGetAudit=false";

impl Tool {
    /// A solution of .NET says nothing about the versions of its packages.
    fn is_lock(&self) -> bool {
        !self.file.starts_with('.')
    }

    fn of(name: &str) -> Option<&'static Self> {
        TOOLS.iter().find(|tool| match tool.is_lock() {
            true => name == tool.file,
            false => name.len() > tool.file.len() && name.ends_with(tool.file),
        })
    }
}

impl Orchard {
    pub(super) async fn downloads_of(&self, project: &ProjectView) -> Reply<Downloads> {
        let slow = "The repository did not answer in time. Orchard goes on reading it.";
        let head = self.head(project).await;
        let head = head.ok_or_else(|| Refusal::new(Problem::Blocked, slow))??;
        let copy = self.copy_of(&project.id).await?;
        let known = |name: &str| Tool::of(name).is_some();
        let files = runner(move || copy.files_named(&Commit::parse(&head)?, known)).await?;
        let files = files.into_iter().map(|file| file.path).collect();
        let prepared = self.places.prepared(&project.id);
        Ok(downloads(files, Path::new(&project.repo), &prepared))
    }
}

/// For the end of what a failed check says, if its commit has another lock file than the one that
/// the downloads were prepared for. Without a note nobody knows. Blocks.
pub(super) fn changed_since(
    prepared: &Path,
    copy: &Project,
    commit: &Commit,
) -> orchard_runner::Result<Option<String>> {
    let notes = prepared.join(NOTES);
    if !notes.is_dir() {
        return Ok(None);
    }
    let known = |name: &str| Tool::of(name).is_some_and(Tool::is_lock);
    let files = copy.files_named(commit, known)?.into_iter();
    let changed = files.filter(|file| {
        let note = small_file(&notes, &file.path).unwrap_or_default();
        let note = note.trim();
        // In the same repository every ID is as long.
        note.len() == file.id.len() && Commit::parse(note).is_ok() && note != file.id
    });
    Ok(say_changed(changed.map(|file| file.path).collect()))
}

fn say_changed(mut files: Vec<String>) -> Option<String> {
    files.sort();
    let all = files.len();
    files.retain(|path| path.chars().count() <= LONGEST_PATH);
    files.truncate(NAMED);
    let which = match (files.is_empty(), all - files.len()) {
        _ if all == 0 => return None,
        (true, 1) => "A lock file".into(),
        (true, all) => format!("{all} lock files"),
        (false, 0) => files.join(", "),
        (false, more) => format!("{} and {more} more", files.join(", ")),
    };
    let have = if all == 1 { "has" } else { "have" };
    Some(format!(
        "{which} {have} changed since the downloads were prepared. That can be why. The command is \
         in the project's settings."
    ))
}

/// The names come from the repository, so whoever wrote it chose them.
fn downloads(mut files: Vec<String>, repo: &Path, prepared: &Path) -> Downloads {
    files.sort_by_key(|path| (path.matches('/').count(), path.clone()));
    let mut seen = BTreeSet::new();
    let mut all: Vec<_> = (files.into_iter())
        .filter_map(|path| {
            let (folder, name) = path.rsplit_once('/').unwrap_or(("", &path));
            let tool = Tool::of(name)?;
            // As an option of a tool it would mean something else.
            let odd = path.split('/').any(|part| part.starts_with('-'));
            let new = !odd && seen.insert((folder.to_owned(), tool.name));
            new.then(|| preparing(tool, folder, name, repo, prepared, path.clone()))
        })
        .collect();
    let more = all.len().saturating_sub(SHOWN) as i64;
    all.truncate(SHOWN);
    Downloads {
        preparing: all,
        more,
    }
}

fn preparing(
    tool: &Tool,
    folder: &str,
    name: &str,
    repo: &Path,
    prepared: &Path,
    file: String,
) -> Preparing {
    let word = |path: &Path| quoted(path.as_os_str());
    let own = word(prepared);
    let filled = |text: &str| {
        // The names last, because they can hold anything.
        text.replace("{P}", &own)
            .replace("{F}", &word(Path::new(name)))
    };
    let mut check = filled(tool.check);
    if !folder.is_empty() {
        check = format!("cd {} && {check}", word(Path::new(folder)));
    }
    let at = word(&repo.join(folder));
    let prepare = filled(tool.prepare);
    let notes = prepared.join(NOTES);
    // In brackets, so the terminal stays where it is.
    let command = match tool.is_lock() {
        true => format!(
            "(cd {at} && mkdir -p {} && {prepare} && git hash-object {} >| {})",
            word(&notes.join(folder)),
            word(Path::new(name)),
            word(&notes.join(&file))
        ),
        false => format!("(cd {at} && mkdir -p {own} && {prepare})"),
    };
    Preparing {
        tool: tool.name.into(),
        command,
        check: vec!["sh".into(), "-c".into(), check],
        file,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn found(files: &[&str]) -> Downloads {
        let files = files.iter().map(|&file| file.into()).collect();
        let prepared = Path::new("/Users/tide/Library/Application Support/Orchard/prepared/j1");
        downloads(files, Path::new("/code/bells"), prepared)
    }

    #[test]
    fn each_lock_file_gets_its_command_and_those_at_the_top_come_first() {
        let all = found(&["apps/web/pnpm-lock.yaml", "Cargo.lock", "readme.md"]);
        let [cargo, pnpm] = &all.preparing[..] else {
            panic!("{all:?}")
        };
        assert_eq!((&*cargo.file, &*cargo.tool), ("Cargo.lock", "Cargo"));
        assert_eq!(cargo.check, ["sh", "-c", "cargo test --locked"]);
        let own = "/Users/tide/Library/Application Support/Orchard/prepared/j1";
        assert_eq!(
            pnpm.command,
            format!(
                "(cd /code/bells/apps/web && mkdir -p '{own}/orchard/apps/web' && \
                 XDG_CACHE_HOME='{own}' pnpm fetch --store-dir '{own}'/pnpm-store && \
                 git hash-object pnpm-lock.yaml >| '{own}/orchard/apps/web/pnpm-lock.yaml')"
            )
        );
        assert!(pnpm.check[2].starts_with("cd apps/web && "), "{pnpm:?}");
        assert_eq!(all.more, 0);
    }

    #[test]
    fn a_name_from_the_repository_stays_one_word() {
        let all = found(&["a'; rm -rf ~; '/{P}/My {F}.sln", "-x/go.sum"]);
        let [one] = &all.preparing[..] else {
            panic!("{all:?}")
        };
        let folder = r"'/code/bells/a'\''; rm -rf ~; '\''/{P}'";
        assert!(one.command.starts_with(&format!("(cd {folder} && ")));
        assert!(one.command.ends_with("dotnet restore 'My {F}.sln')"));
    }

    #[test]
    fn a_failed_check_names_few_files_and_no_long_path() {
        let say = |files: &[&str]| say_changed(files.iter().map(|&file| file.into()).collect());
        assert_eq!(say(&[]), None);
        let long = "a/".repeat(60) + "go.sum";
        let begins = |files: &[&str], with: &str| {
            let said = say(files).unwrap();
            assert!(
                said.starts_with(&format!("{with} changed since ")),
                "{said}"
            );
        };
        begins(&["go.sum"], "go.sum has");
        begins(&["b/go.sum", "a/go.sum"], "a/go.sum, b/go.sum have");
        begins(&["a", "b", "c", "d", &long], "a, b, c and 2 more have");
        begins(&[&long], "A lock file has");
        begins(&[&long, &long], "2 lock files have");
    }

    #[test]
    fn a_folder_names_each_tool_once_and_the_list_has_an_end() {
        assert_eq!(found(&["bun.lock", "bun.lockb"]).preparing.len(), 1);
        let many: Vec<_> = (0..9).map(|n| format!("p{n}/go.sum")).collect();
        let all = found(&many.iter().map(|path| &**path).collect::<Vec<_>>());
        assert_eq!((all.preparing.len(), all.more), (SHOWN, 3));
    }
}
