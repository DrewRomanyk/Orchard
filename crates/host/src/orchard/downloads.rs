//! How the owner prepares what the checks of a project download. Orchard finds the lock files on the
//! base branch and says which command fits. It never runs one: that needs the network, and it runs
//! code of the project outside of any sandbox.

use std::{collections::BTreeSet, path::Path};

use orchard_runner::Commit;
use orchard_store::ProjectView;

use super::{Orchard, Reply, attached::quoted, runner};
use crate::types::{Downloads, Preparing, Problem, Refusal};

/// A project with many packages can have a lock file in each.
const SHOWN: usize = 6;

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
    fn of(name: &str) -> Option<&'static Self> {
        TOOLS.iter().find(|tool| match tool.file.starts_with('.') {
            true => name.len() > tool.file.len() && name.ends_with(tool.file),
            false => name == tool.file,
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
    Preparing {
        tool: tool.name.into(),
        // In brackets, so the terminal stays where it is.
        command: format!(
            "(cd {} && mkdir -p {own} && {})",
            word(&repo.join(folder)),
            filled(tool.prepare)
        ),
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
        let own = "'/Users/tide/Library/Application Support/Orchard/prepared/j1'";
        assert_eq!(
            pnpm.command,
            format!(
                "(cd /code/bells/apps/web && mkdir -p {own} && XDG_CACHE_HOME={own} pnpm fetch \
                 --store-dir {own}/pnpm-store)"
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
    fn a_folder_names_each_tool_once_and_the_list_has_an_end() {
        assert_eq!(found(&["bun.lock", "bun.lockb"]).preparing.len(), 1);
        let many: Vec<_> = (0..9).map(|n| format!("p{n}/go.sum")).collect();
        let all = found(&many.iter().map(|path| &**path).collect::<Vec<_>>());
        assert_eq!((all.preparing.len(), all.more), (SHOWN, 3));
    }
}
