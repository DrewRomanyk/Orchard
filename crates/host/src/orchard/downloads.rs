//! How the owner prepares what the checks of a project download. Orchard finds the lock files on the
//! base branch and says which command fits. It never runs one: that needs the network, and it runs
//! code of the project outside of any sandbox.
//!
//! The owner's command also notes the ID that git gives the lock file. So a check that fails later
//! can say that the downloads are for another one. Orchard only reads these notes.

use std::{
    collections::BTreeSet,
    fs,
    path::{Path, PathBuf},
    sync::{PoisonError, RwLock},
    time::{Duration, SystemTime},
};

use orchard_core::room::{Kept, Limit};
use orchard_runner::{Commit, Project, Size, move_away, small_file};
use orchard_store::ProjectView;
use rustix::fs::{CWD, RenameFlags, renameat_with};

use super::{
    Orchard, Reply,
    attached::quoted,
    disk_room::{Went, ago, is_folder},
    places::{self, Places},
    runner,
};
use crate::types::{Downloads, Preparing, Problem, Refusal};

/// A project with many packages can have a lock file in each.
const SHOWN: usize = 6;

/// The notes stand in here, inside of a project's prepared downloads, each at the path of its file.
const NOTES: &str = "orchard";

/// Beside the notes, and left there when Orchard cleared the downloads.
const CLEARED: &str = "cleared";

/// Of the lock files that changed, a check names so many, and none with a longer path.
const NAMED: usize = 3;
const LONGEST_PATH: usize = 100;

struct Tool {
    name: &'static str,
    /// The end of the file name by which one knows it.
    file: &'static str,
    /// What `prepare` puts into `{P}`. Orchard clears nothing else there.
    fills: &'static [&'static str],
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
        fills: &["pnpm", "pnpm-store"],
        prepare: "XDG_CACHE_HOME={P} pnpm fetch --store-dir {P}/pnpm-store",
        check: "XDG_RUNTIME_DIR=\"$TMPDIR\" pnpm install --offline --frozen-lockfile \
                --store-dir \"$XDG_CACHE_HOME/pnpm-store\" && pnpm test",
    },
    Tool {
        name: "npm",
        file: "package-lock.json",
        fills: &[],
        prepare: "npm ci",
        check: "npm ci && npm test",
    },
    Tool {
        name: "Bun",
        file: "bun.lock",
        fills: &["bun"],
        prepare: "BUN_INSTALL_CACHE_DIR={P}/bun bun install --frozen-lockfile",
        check: "bun install --frozen-lockfile && bun test",
    },
    Tool {
        name: "Bun",
        file: "bun.lockb",
        fills: &["bun"],
        prepare: "BUN_INSTALL_CACHE_DIR={P}/bun bun install --frozen-lockfile",
        check: "bun install --frozen-lockfile && bun test",
    },
    Tool {
        name: "Cargo",
        file: "Cargo.lock",
        fills: &[],
        prepare: "cargo fetch --locked",
        check: "cargo test --locked",
    },
    Tool {
        name: "uv",
        file: "uv.lock",
        fills: &["uv"],
        prepare: "UV_CACHE_DIR={P}/uv uv sync --locked",
        check: "uv run --offline --locked pytest",
    },
    Tool {
        name: "Go",
        file: "go.sum",
        fills: &["go/mod"],
        prepare: "GOMODCACHE={P}/go/mod go mod download",
        check: "go test ./...",
    },
    Tool {
        name: ".NET",
        file: ".sln",
        fills: &["nuget"],
        prepare: "NUGET_PACKAGES={P}/nuget dotnet restore {F}",
        check: DOTNET,
    },
    Tool {
        name: ".NET",
        file: ".slnx",
        fills: &["nuget"],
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
    if is_cleared(prepared) {
        return Ok(Some(
            "Orchard cleared the downloads of this project, because you asked for it in Storage or no \
             check had used them for long. That can be why. The command is in the project's settings."
                .into(),
        ));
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

/// Whether Orchard cleared these and nobody prepared any since.
fn is_cleared(prepared: &Path) -> bool {
    prepared.join(NOTES).join(CLEARED).is_file() && !has_notes(prepared)
}

/// Whether nothing is left of them but the note that Orchard cleared them. What nobody can look at is
/// still there.
pub(super) fn is_only_the_note(prepared: &Path) -> bool {
    let holds_one = |folder: &Path, name: &str| {
        let entries = fs::read_dir(folder).and_then(Iterator::collect::<Result<Vec<_>, _>>);
        entries.is_ok_and(|found| matches!(&*found, [one] if one.file_name() == name))
    };
    let notes = prepared.join(NOTES);
    holds_one(prepared, NOTES) && is_folder(&notes) && holds_one(&notes, CLEARED)
}

/// Whether the owner prepared these with a command of Orchard's, so that the settings say how to do
/// it again. How anything else came here nobody knows.
fn has_notes(prepared: &Path) -> bool {
    let notes = prepared.join(NOTES);
    let entries = fs::read_dir(notes).into_iter().flatten().flatten();
    entries
        .map(|entry| entry.file_name())
        .any(|name| name != CLEARED)
}

/// Whether nothing is in there but what the noted commands put there. The owner can also have put
/// something beside it by hand, and nobody can bring that back.
fn can_come_back(prepared: &Path) -> bool {
    if !is_prepared(places::name_of(prepared)) {
        return false;
    }
    let Some(files) = noted(&prepared.join(NOTES)) else {
        return false;
    };
    // Among the notes too there can be something that no command wrote.
    let tools: Option<Vec<_>> = files.iter().map(|name| Tool::of(name)).collect();
    let fills = tools.unwrap_or_default().into_iter();
    let fills: Vec<_> = fills.flat_map(|tool| tool.fills).map(Path::new).collect();
    !fills.is_empty() && holds_only(prepared, Path::new(""), &fills)
}

/// The names of the lock files that have a note, in whatever folder. `None` if that cannot be read.
fn noted(notes: &Path) -> Option<Vec<String>> {
    let mut files = Vec::new();
    let mut open = vec![notes.to_owned()];
    while let Some(folder) = open.pop() {
        for entry in fs::read_dir(&folder).ok()? {
            let entry = entry.ok()?;
            let name = entry.file_name().into_string().ok()?;
            match entry.file_type().ok()?.is_dir() {
                true => open.push(entry.path()),
                false if name == CLEARED && folder == notes => {}
                false => files.push(name),
            }
        }
    }
    Some(files)
}

/// `at` is below `prepared`. Nobody looks into what a tool filled.
fn holds_only(prepared: &Path, at: &Path, fills: &[&Path]) -> bool {
    let Ok(entries) = fs::read_dir(prepared.join(at)) else {
        return false;
    };
    entries.into_iter().all(|entry| {
        let Ok(entry) = entry else { return false };
        let one = at.join(entry.file_name());
        let leads_on = fills.iter().any(|fill| fill.starts_with(&one));
        one == Path::new(NOTES)
            || fills.contains(&&*one)
            || leads_on && is_folder(&entry.path()) && holds_only(prepared, &one, fills)
    })
}

/// A check is about to use them. Losing this only makes them look older.
pub(super) fn used(prepared: &Path) {
    let folder = fs::File::open(prepared);
    _ = folder.and_then(|folder| folder.set_modified(SystemTime::now()));
}

/// Removes the downloads that went over their limit. `held` is the one that a check holds while it
/// copies some. Blocks.
pub(super) fn clear(places: &Places, held: &RwLock<()>, limit: &Limit, now: SystemTime) {
    let all = places.prepared("any");
    let root = all.parent().unwrap_or(&all);
    if !is_folder(root) {
        return;
    }
    bring_back(root, held);
    let entries = fs::read_dir(root).into_iter().flatten().flatten();
    let found = entries
        .filter(|entry| is_prepared(places::name_of(&entry.path())) && is_folder(&entry.path()));
    let found: Vec<_> = found
        .map(|entry| {
            let size = Size::of(&entry.path()).ok();
            let kept = Kept {
                bytes: size.map_or(0, |size| size.bytes),
                unused: size.map_or(Duration::ZERO, |size| ago(size.touched, now)),
                stays: size.is_none() || !can_come_back(&entry.path()),
            };
            (entry.path(), size, kept)
        })
        .collect();
    let kept: Vec<_> = found.iter().map(|(.., kept)| *kept).collect();
    for at in limit.over(&kept) {
        if let (folder, Some(size), _) = &found[at] {
            clear_one(places, folder, size, held);
        }
    }
}

/// Those that a command of Orchard's brings back, by their project. Fewer once it should not go on.
/// Blocks.
pub(super) fn clearable(places: &Places, goes_on: impl Fn() -> bool) -> Vec<(String, Size)> {
    let all = places.prepared("any");
    let all = places.inside(all.parent().unwrap_or(&all)).into_iter();
    // What a crash left set aside has another name as soon as a clean-up brings it back.
    let all = all.filter(|folder| own_place(folder) == *folder);
    let found = all.filter(|folder| is_folder(folder) && can_come_back(folder));
    let found = found.filter_map(|folder| {
        let id = folder.file_name()?.to_str()?.to_owned();
        let size = Size::of_while(&folder, &goes_on).ok()?;
        (!id.starts_with('.')).then_some((id, size))
    });
    found.collect()
}

/// They stay if anybody used them since `size` was looked up. Blocks.
pub(super) fn clear_one(places: &Places, folder: &Path, size: &Size, held: &RwLock<()>) -> Went {
    let alone = held.write().unwrap_or_else(PoisonError::into_inner);
    if Size::of(folder).ok() != Some(*size) {
        return Went::No;
    }
    super::fault::point("downloads looked at");
    // Adding it up can take long, and a link can stand there since.
    if !places.is_inside(folder) || !is_folder(folder) {
        return Went::No;
    }
    let old = set_aside(folder);
    super::fault::point("downloads moved away");
    // A different set of downloads can already occupy the original place.
    if matches!(old, Ok(Some(_))) && own_place(folder) == *folder {
        let notes = folder.join(NOTES);
        _ = fs::create_dir_all(&notes).and_then(|()| fs::write(notes.join(CLEARED), ""));
    }
    drop(alone);
    match old {
        Ok(Some(old)) => Went::once_removed(&old),
        Ok(None) => Went::No,
        Err(error) => {
            eprintln!("Old downloads of a project are still there: {error}");
            Went::No
        }
    }
}

/// The end of a name that no clean-up takes for something to remove.
const ASIDE: &str = ".aside";

/// Moves them away to be removed. `None` if they stay, because the owner put something beside them
/// since the last look. Where they stood nobody can do that any more.
fn set_aside(folder: &Path) -> orchard_runner::Result<Option<PathBuf>> {
    let now = SystemTime::now().duration_since(SystemTime::UNIX_EPOCH);
    let own = own_place(folder);
    let project = places::name_of(&own);
    if !places::numbered(project, 'j') {
        places::say_that_it_stays(folder);
        return Ok(None);
    }
    let aside = folder.with_file_name(aside_name(project, now.unwrap_or_default().as_nanos()));
    renameat_with(CWD, folder, CWD, &aside, RenameFlags::NOREPLACE)
        .map_err(std::io::Error::from)?;
    super::fault::point("downloads set aside");
    let moved = match can_come_back(&aside) {
        true if super::fault::fails("downloads moved") => {
            Err(std::io::Error::other("A test.").into())
        }
        true => move_away(&aside),
        false => Ok(None),
    };
    if !matches!(moved, Ok(Some(_))) {
        put_back(&aside, folder);
    }
    moved
}

fn put_back(aside: &Path, folder: &Path) {
    if let Err(error) = renameat_with(CWD, aside, CWD, folder, RenameFlags::NOREPLACE) {
        eprintln!(
            "Downloads that stood in {} are in {} now, and the owner can have put something beside \
             them: {error}",
            folder.display(),
            aside.display()
        );
    }
}

/// What a crash left set aside. Its project would miss it, and whoever put something beside it too.
fn bring_back(root: &Path, held: &RwLock<()>) {
    let _alone = held.write().unwrap_or_else(PoisonError::into_inner);
    for entry in fs::read_dir(root).into_iter().flatten().flatten() {
        let aside = entry.path();
        let own = own_place(&aside);
        if own != aside && is_folder(&aside) {
            put_back(&aside, &own);
        }
    }
}

/// Where the downloads of the project belong, also if a crash left these set aside.
pub(super) fn own_place(folder: &Path) -> PathBuf {
    aside_of(places::name_of(folder))
        .map_or_else(|| folder.to_owned(), |id| folder.with_file_name(id))
}

fn aside_name(project: &str, nanos: u128) -> String {
    format!("{project}.{nanos}{ASIDE}")
}

fn aside_of(name: &str) -> Option<&str> {
    let (project, time) = name.strip_suffix(ASIDE)?.split_once('.')?;
    let nanos = time.parse::<u128>().ok()?;
    (places::numbered(project, 'j') && name == aside_name(project, nanos)).then_some(project)
}

pub(super) fn is_prepared(name: &str) -> bool {
    places::numbered(name, 'j') || aside_of(name).is_some()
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
    fn only_what_a_noted_command_brings_back_may_go() {
        let of = |files: &[&str]| {
            let place = tempfile::tempdir().unwrap();
            for file in files {
                let file = place.path().join("j1").join(file);
                fs::create_dir_all(file.parent().unwrap()).unwrap();
                fs::write(file, "").unwrap();
            }
            can_come_back(&place.path().join("j1"))
        };
        assert!(of(&["orchard/bun.lock", "bun/a", "bun/deep/b"]));
        assert!(of(&[
            "orchard/apps/web/pnpm-lock.yaml",
            "pnpm-store/a",
            "pnpm/b"
        ]));
        assert!(of(&[
            "orchard/go.sum",
            "orchard/uv.lock",
            "go/mod/a",
            "uv/b"
        ]));
        for stays in [
            &["bun/a"][..],
            &["orchard/cleared", "bun/a"],
            &["orchard/bun.lock", "bun/a", "by-hand"],
            &["orchard/bun.lock", "bun/a", "nuget/b"],
            &["orchard/go.sum", "go/mod/a", "go/by-hand"],
            &["orchard/go.sum", "go/mod/a", "go/mod-by-hand/b"],
            &["orchard/Cargo.lock", "registry/a"],
            &["orchard/notes.txt", "bun/a"],
            &["orchard/bun.lock", "orchard/by-hand.txt", "bun/a"],
            &["orchard/bun.lock", "orchard/deep/cleared", "bun/a"],
        ] {
            assert!(!of(stays), "{stays:?}");
        }
    }

    #[test]
    fn what_a_crash_left_set_aside_still_belongs_to_its_project() {
        for (name, own) in [
            ("j1", "j1"),
            ("j1.123.aside", "j1"),
            ("my.folder", "my.folder"),
        ] {
            let place = own_place(&Path::new("/prepared").join(name));
            assert_eq!(place, Path::new("/prepared").join(own));
        }
    }

    #[test]
    fn what_a_crash_left_set_aside_comes_back_unless_its_place_is_taken() {
        let root = tempfile::tempdir().unwrap();
        let write = |file: &str| {
            let file = root.path().join(file);
            fs::create_dir_all(file.parent().unwrap()).unwrap();
            fs::write(file, "").unwrap();
        };
        write("j1.1.aside/by-hand");
        write("j2.1.aside/by-hand");
        write("j2/new");
        std::os::unix::fs::symlink(root.path().join("j2"), root.path().join("j3.1.aside")).unwrap();
        bring_back(root.path(), &RwLock::new(()));
        for there in ["j1/by-hand", "j2.1.aside/by-hand", "j2/new", "j3.1.aside"] {
            assert!(root.path().join(there).exists(), "{there}");
        }
        assert!(!root.path().join("j3").exists());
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
