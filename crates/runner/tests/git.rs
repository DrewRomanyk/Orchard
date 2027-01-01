// Guards room, leaves, rights, data: hostile repositories, what is sent and as whom, and copies that must stay
// Runs with: outside
// In Orchard: yes
//! Real repositories. The hostile cases plant code that would leave a file behind if it ran.

mod common;

use std::{
    fs,
    os::unix::fs::{PermissionsExt, symlink},
    path::{Path, PathBuf},
    process::Command,
    time::{Duration, Instant},
};

use common::{Desk, branch, fingerprint, git, phase, written_program::write_program};
use orchard_runner::{
    Apart, Becomes, Chosen, Commit, Error, Found, Got, Known, Misplaced, Name, NotRead, OneCommit,
    Onto, Opened, Project, Reason, Repository, Request, Said, Sent, SignIn, Special, Stood,
    Toolbox, Upstream, WorkSoFar, author, begin_repository, park, read_file, remove, sweep_locks,
    take_back_repository,
};

/// How long GitHub gets to show what was sent, before nobody knows whether it is there. Tests of the whole
/// Host wait less.
const SHOWN_BY: Duration = Duration::from_secs(7);

fn refused<T: std::fmt::Debug>(result: Result<T, Error>) -> String {
    match result {
        Err(Error::Refused(why)) => why,
        other => panic!("Expected a refusal, got {other:?}"),
    }
}

/// Only then may Orchard throw its copy away. Anything else could be the last place of a commit.
#[test]
fn a_copy_can_go_only_if_the_owner_has_every_commit_of_it() {
    let desk = Desk::new();
    let is_all_in = || desk.project.is_all_in(&*desk.owner);
    assert!(is_all_in().unwrap());

    // One that the owner took back, and that git threw away since.
    fs::write(desk.owner.join("b.txt"), "More").unwrap();
    git(&desk.owner, &["add", "b.txt"]);
    git(&desk.owner, &["commit", "-qm", "more"]);
    desk.project.fetch_base(&desk.owner, "main").unwrap();
    git(&desk.owner, &["reset", "-q", "--hard", "HEAD~1"]);
    assert!(!is_all_in().unwrap(), "only until the next `git gc`");
    git(&desk.owner, &["tag", "kept", "ORIG_HEAD"]);
    assert!(is_all_in().unwrap());
    git(&desk.owner, &["tag", "-d", "kept"]);
    git(&desk.owner, &["reflog", "expire", "--expire=now", "--all"]);
    git(&desk.owner, &["prune", "--expire=now"]);
    assert!(!is_all_in().unwrap());

    // Another repository at the same place, one that is gone, and one that lost its history.
    let place = desk.root().join("elsewhere");
    fs::rename(&desk.owner, &place).unwrap();
    assert!(is_all_in().is_err());
    git(&desk.root(), &["init", "-q", "-b", "main", "owner"]);
    git(
        &desk.owner,
        &["commit", "-q", "--allow-empty", "-m", "another"],
    );
    assert!(!is_all_in().unwrap());
}

/// Git leaves out what it cannot read of the copy, and still says that all went well.
#[cfg_attr(on_a_mac_too, doc = "Rights of files and closed folders")]
#[test]
fn a_copy_that_git_cannot_read_whole_stays() {
    let damage = |file: &Path, at: usize| {
        fs::set_permissions(file, fs::Permissions::from_mode(0o600)).unwrap();
        let mut bytes = fs::read(file).unwrap();
        bytes[at..at + 4].copy_from_slice(b"xxxx");
        fs::write(file, bytes).unwrap();
    };
    let close = |file: &Path| fs::set_permissions(file, fs::Permissions::from_mode(0o000)).unwrap();
    for wrong in [
        "nothing",
        "damaged index",
        "closed index",
        "no index",
        "damaged pack",
        "closed packs",
        "closed folder",
        "damaged object",
    ] {
        let desk = Desk::new();
        let copy = desk.root().join("private/project.git");
        let packs = copy.join("objects/pack");
        let files = || {
            let entries = fs::read_dir(&packs).unwrap();
            let files: Vec<_> = entries.map(|entry| entry.unwrap().path()).collect();
            files
        };
        git(&copy, &["repack", "-qad"]);
        let before = files();
        fs::write(desk.owner.join("b.txt"), "More").unwrap();
        git(&desk.owner, &["add", "b.txt"]);
        git(&desk.owner, &["commit", "-qm", "more"]);
        let lost = git(&desk.owner, &["rev-parse", "HEAD"]).trim().to_owned();
        desk.project.fetch_base(&desk.owner, "main").unwrap();
        // Of the two packs only this one is damaged. Git can still read the commit in the other one.
        let new = |end: &str| {
            let mut found = files().into_iter();
            let is_new =
                |file: &PathBuf| !before.contains(file) && file.extension().unwrap() == end;
            found.find(is_new).unwrap()
        };
        if ["closed folder", "damaged object"].contains(&wrong) {
            let pack = desk.root().join("away.pack");
            fs::remove_file(new("idx")).unwrap();
            fs::rename(new("pack"), &pack).unwrap();
            let mut unpack = Command::new("git");
            unpack.arg("-C").arg(&copy).args(["unpack-objects", "-q"]);
            let input = fs::File::open(pack).unwrap();
            assert!(unpack.stdin(input).status().unwrap().success());
        }
        git(&desk.owner, &["reset", "-q", "--hard", "HEAD~1"]);
        git(&desk.owner, &["reflog", "expire", "--expire=now", "--all"]);
        git(&desk.owner, &["prune", "--expire=now"]);
        let folder = copy.join("objects").join(&lost[..2]);
        match wrong {
            "nothing" => {}
            "damaged index" => damage(&new("idx"), 8),
            "closed index" => close(&new("idx")),
            "no index" => fs::remove_file(new("idx")).unwrap(),
            "damaged pack" => damage(&new("pack"), 40),
            "closed packs" => close(&packs),
            "closed folder" => close(&folder),
            _ => damage(&folder.join(&lost[2..]), 0),
        }
        let said = desk.project.is_all_in(&*desk.owner);
        assert!(!matches!(said, Ok(true)), "{wrong}: {said:?}");
        for folder in [packs, folder] {
            _ = fs::set_permissions(folder, fs::Permissions::from_mode(0o700));
        }
    }
}

/// Only a branch of a server has the commit. The next `git fetch --prune` can take that away.
#[test]
fn a_copy_stays_if_only_a_branch_of_a_server_has_its_commit() {
    let desk = Desk::new();
    git(
        &desk.owner,
        &["commit", "-q", "--allow-empty", "-m", "theirs"],
    );
    desk.project.fetch_base(&desk.owner, "main").unwrap();
    let theirs = "refs/remotes/origin/feature";
    git(&desk.owner, &["update-ref", theirs, "HEAD"]);
    git(&desk.owner, &["reset", "-q", "--hard", "HEAD~1"]);
    assert!(!desk.project.is_all_in(&*desk.owner).unwrap());
    git(&desk.owner, &["branch", "mine", theirs]);
    assert!(desk.project.is_all_in(&*desk.owner).unwrap());
}

/// Git names a folder that it cannot open in a line of its own, and this name has a line break.
#[cfg_attr(on_a_mac_too, doc = "Rights of files and closed folders")]
#[test]
fn a_closed_folder_with_an_odd_name_is_not_lost() {
    for name in ["odd\nname", "odd': name"] {
        let desk = Desk::new();
        desk.write(&format!("{name}/work.txt"), "Valuable");
        let folder = desk.folder.join(name);
        let mode = |mode| fs::set_permissions(&folder, fs::Permissions::from_mode(mode)).unwrap();
        mode(0);
        let discarded = desk.project.discard(&desk.folder, &desk.base);
        assert!(folder.exists(), "{name:?} is gone");
        mode(0o700);
        refused(discarded);
    }
}

#[test]
fn a_copy_with_more_history_than_the_owner_has_now_stays() {
    let desk = Desk::new();
    git(
        &desk.owner,
        &["commit", "-q", "--allow-empty", "-m", "second"],
    );
    desk.project.fetch_base(&desk.owner, "main").unwrap();
    assert!(desk.project.is_all_in(&*desk.owner).unwrap());
    // As if the owner had cloned it again with only its newest commit. Even if every ID was there, its
    // files need not be.
    let newest = git(&desk.owner, &["rev-parse", "HEAD"]);
    fs::write(desk.owner.join(".git/shallow"), newest).unwrap();
    assert!(!desk.project.is_all_in(&*desk.owner).unwrap());
}

#[test]
fn a_full_disk_is_told_from_edits_that_cannot_be_saved() {
    let desk = Desk::new();
    desk.write("b.txt", "New");
    let objects = desk.root().join("private/project.git/objects");
    let shut = |mode| fs::set_permissions(&objects, fs::Permissions::from_mode(mode)).unwrap();
    shut(0o500);
    let refused = desk
        .project
        .set_aside(&desk.folder, &desk.base, &phase(), 1);
    shut(0o700);
    assert!(
        !matches!(refused, Err(Error::NoRoom(_)) | Ok(_)),
        "{refused:?}"
    );
}

/// What was built can have all the room that the edits need, so it goes first. Everything else stays.
#[cfg_attr(on_a_mac_too, doc = "One name in two spellings")]
#[test]
fn only_what_the_project_ignores_goes_before_the_edits_are_kept() {
    let desk = Desk::with(|owner| {
        fs::write(owner.join(".gitignore"), "target/\n*.log\n").unwrap();
        fs::create_dir(owner.join("target")).unwrap();
        fs::write(owner.join("target/saved.txt"), "Of the project").unwrap();
        git(owner, &["add", "--force", "target/saved.txt"]);
        fs::create_dir(owner.join("module")).unwrap();
        let entry = format!("160000,{},module", "1".repeat(40));
        git(owner, &["update-index", "--add", "--cacheinfo", &entry]);
    });
    let goes = [
        "target/deep/built",
        "target/closed/built",
        "a.log",
        "sub/b.log",
    ];
    // The last six are in a repository of their own, whatever git thinks of its `.git`.
    let stays = [
        "new.txt",
        "sub/new.txt",
        ".orchard-proof/shown.png",
        "target/saved.txt",
        "real/own.log",
        "damaged/own.log",
        "spelled/deep/own.log",
        "target/inner/built",
        "target/mirror.git/own.log",
        "module/own.log",
    ];
    for file in goes.iter().chain(&stays) {
        desk.write(file, "Changed");
    }
    // The owner's own settings and those of this folder ignore more, and nobody asks them.
    fs::create_dir_all(desk.folder.join(".git/info")).unwrap();
    fs::write(desk.folder.join(".git/info/exclude"), "new.txt\n").unwrap();
    for inner in ["real", "target/inner"] {
        git(&desk.folder, &["init", "-q", inner]);
    }
    git(&desk.folder, &["init", "-q", "--bare", "target/mirror.git"]);
    desk.write("damaged/.git/objects/own.log", "No HEAD");
    desk.write("spelled/.GIT", "gitdir: elsewhere");
    let outside = desk.root().join("outside");
    fs::create_dir(&outside).unwrap();
    fs::write(outside.join("c.log"), "Not yours").unwrap();
    symlink(&outside, desk.folder.join("link")).unwrap();
    symlink(outside.join("c.log"), desk.folder.join("d.log")).unwrap();
    // Go closes the folders of its cache.
    let closed = desk.folder.join("target/closed");
    fs::set_permissions(&closed, fs::Permissions::from_mode(0o500)).unwrap();

    for _ in 0..2 {
        let dropped = desk.project.drop_ignored(&desk.folder, &desk.base);
        dropped.unwrap();
        for file in goes.iter().chain(&["d.log"]) {
            let gone = fs::symlink_metadata(desk.folder.join(file)).is_err();
            assert!(gone, "{file} is still there");
        }
        for file in stays {
            let text = fs::read_to_string(desk.folder.join(file));
            assert_eq!(text.unwrap_or_default(), "Changed", "{file}");
        }
        assert!(desk.folder.join("damaged/.git/objects/own.log").is_file());
        assert!(desk.folder.join("target/mirror.git/HEAD").is_file());
        assert!(outside.join("c.log").is_file());
    }
}

/// Tools write a `.gitignore` that ignores itself. Without it an edit would count as ignored, and a
/// password or a repository beside it as an edit.
#[test]
fn a_gitignore_that_ignores_itself_still_holds_after_the_ignored_files_went() {
    let desk = Desk::with(|owner| fs::write(owner.join(".gitignore"), "*.log\n").unwrap());
    desk.write("logs/.gitignore", "*\n!keep.log\n");
    desk.write("logs/keep.log", "An edit");
    desk.write("logs/other.log", "None");
    desk.write(".venv/.gitignore", "*\n");
    desk.write(".venv/.env", "TOKEN=secret");
    git(&desk.folder, &["init", "-q", ".venv/src/dep"]);
    desk.write(".venv/src/dep/lib.py", "Not of this project");
    let project = &desk.project;
    project.drop_ignored(&desk.folder, &desk.base).unwrap();
    for gone in ["logs/other.log", ".venv/.env"] {
        assert!(!desk.folder.join(gone).exists(), "{gone}");
    }
    let aside = project.set_aside(&desk.folder, &desk.base, &phase(), 1);
    let aside = aside.unwrap().kept.unwrap();
    let private = desk.root().join("private/project.git");
    let base = desk.base.as_str();
    let changed = ["diff", "--name-only", base, aside.commit.as_str()];
    assert_eq!(git(&private, &changed), "logs/keep.log\n");
    let keep = desk.root().join("kept/1");
    let cleaned = project.clean(&desk.folder, &desk.base, &phase(), 1, &keep);
    assert!(!cleaned.unwrap(), "nothing of it has to be kept");
}

/// Not even the smallest file finds room beside Orchard's copy.
#[cfg_attr(on_a_mac_too, doc = "Rights of files and closed folders")]
#[test]
fn what_is_ignored_goes_without_any_room() {
    let desk = Desk::new();
    desk.write(".gitignore", "built/\n");
    desk.write("built/large", "1");
    let copy = desk.root().join("private/project.git");
    let shut = |mode| fs::set_permissions(&copy, fs::Permissions::from_mode(mode)).unwrap();
    shut(0o500);
    let dropped = desk.project.drop_ignored(&desk.folder, &desk.base);
    shut(0o700);
    dropped.unwrap();
    assert!(!desk.folder.join("built/large").exists());
}

#[test]
fn a_save_holds_new_changed_and_removed_files() {
    let desk = Desk::with(|owner| fs::write(owner.join("old.txt"), "old").unwrap());
    desk.write("a.txt", "one\nTWO\n");
    desk.write("sub/new file.txt", "new\n");
    desk.write("tool.sh", "#!/bin/sh\n");
    desk.write("target/built", "large");
    fs::set_permissions(
        desk.folder.join("tool.sh"),
        fs::Permissions::from_mode(0o755),
    )
    .unwrap();
    fs::remove_file(desk.folder.join("old.txt")).unwrap();

    let written = desk
        .project
        .write_save(&desk.folder, &desk.base, "First\n\nMore")
        .unwrap();
    assert_eq!(
        desk.files(&written.commit),
        [
            "100644 .gitignore",
            "100644 a.txt",
            "100644 sub/new file.txt",
            "100755 tool.sh"
        ]
    );
    assert_eq!(written.left_out.ignored, ["target/"]);
    assert_eq!(written.left_out.other, []);

    let dir = desk.root().join("private/project.git");
    let shown = git(
        &dir,
        &[
            "log",
            "-1",
            "--format=%an <%ae>%n%P%n%s",
            written.commit.as_str(),
        ],
    );
    let expected = format!("Orchard <orchard@localhost>\n{}\nFirst\n", desk.base);
    assert_eq!(shown, expected);
}

/// Claude Code's sandbox puts an empty file that nobody may write in the place of each name that a
/// command must not make. Only the look of it tells that, because the names are not Orchard's.
#[cfg(target_os = "linux")]
#[test]
fn a_save_never_takes_what_a_sandbox_puts_in_the_place_of_a_file() {
    let desk = Desk::with(|owner| {
        fs::write(owner.join(".profile"), "PATH=x\n").unwrap();
        fs::write(owner.join("empty"), "").unwrap();
    });
    let put = |name: &str, text: &str, mode| {
        desk.write(name, text);
        let path = desk.folder.join(name);
        fs::set_permissions(path, fs::Permissions::from_mode(mode)).unwrap();
    };
    for name in [".mcp.json", ".claude", ".bashrc"] {
        put(name, "", 0o444);
    }
    assert_eq!(desk.save(), desk.base);
    let written = desk
        .project
        .write_save(&desk.folder, &desk.base, "Save")
        .unwrap();
    assert!(written.left_out.other.is_empty(), "{:?}", written.left_out);
    // Such a folder is no reason to keep it.
    desk.project.discard(&desk.folder, &desk.base).unwrap();
    desk.project.copy(&desk.base, &desk.folder).unwrap();

    // The worker may have removed this one, or emptied it.
    fs::remove_file(desk.folder.join(".profile")).unwrap();
    put(".profile", "", 0o444);
    // Perhaps a name of a later version, perhaps a file of the worker's own.
    put("of-a-later-version", "", 0o444);
    // It was there and is no such name, so the worker emptied it.
    put("a.txt", "", 0o444);
    // What only looks a little like it is a file like any other.
    put("empty", "", 0o444);
    put(".editorconfig", "", 0o644);
    put("locked", "text", 0o444);
    put("sub/__init__.py", "", 0o444);
    let written = desk
        .project
        .write_save(&desk.folder, &desk.base, "Save")
        .unwrap();
    let mut named = written.left_out.other;
    named.sort_by(|a, b| a.0.cmp(&b.0));
    assert_eq!(
        named,
        [
            (".profile".into(), Reason::HoldsAPlace),
            ("of-a-later-version".into(), Reason::HoldsAPlace)
        ]
    );
    let expected = [
        "100644 .editorconfig",
        "100644 .gitignore",
        "100644 .profile",
        "100644 a.txt",
        "100644 empty",
        "100644 locked",
        "100644 sub/__init__.py",
    ];
    assert_eq!(desk.files(&written.commit), expected);
    assert_eq!(desk.text(&written.commit, ".profile"), "PATH=x\n");
    assert_eq!(desk.text(&written.commit, "a.txt"), "");
}

/// On Linux a worker can make `.CLAUDE`. On the owner's Mac it would be `.claude`, which steers
/// their own Claude Code.
#[cfg_attr(on_a_mac_too, doc = "One name in two spellings")]
#[test]
fn a_save_takes_no_settings_of_claude_code_in_another_spelling() {
    let desk = Desk::with(|owner| {
        fs::write(owner.join(".Mcp.json"), "the owner's").unwrap();
    });
    // What the project held before is no news.
    assert_eq!(desk.save(), desk.base);
    desk.write(".Mcp.json", "the worker's");
    desk.write(".CLAUDE/settings.json", "{}");
    desk.write("docs/.CLAUDE/settings.json", "{}");
    let written = desk
        .project
        .write_save(&desk.folder, &desk.base, "Save")
        .unwrap();
    let mut named = written.left_out.other;
    named.sort_by(|a, b| a.0.cmp(&b.0));
    assert_eq!(
        named,
        [
            (".CLAUDE/settings.json".into(), Reason::Steers),
            (".Mcp.json".into(), Reason::Steers)
        ]
    );
    let expected = [
        "100644 .Mcp.json",
        "100644 .gitignore",
        "100644 a.txt",
        "100644 docs/.CLAUDE/settings.json",
    ];
    assert_eq!(desk.files(&written.commit), expected);
    assert_eq!(desk.text(&written.commit, ".Mcp.json"), "the owner's");
}

#[test]
fn an_unchanged_folder_gives_the_last_save_again() {
    let desk = Desk::new();
    assert_eq!(desk.save(), desk.base);
}

#[test]
fn a_save_moves_no_branch_until_told_and_a_lagging_branch_is_repaired() {
    let desk = Desk::new();
    let project = &desk.project;
    project.move_branch(&branch(), None, &desk.base).unwrap();
    desk.write("b.txt", "b");
    let saved = desk.save();
    assert_eq!(project.branch(&branch()).unwrap(), Some(desk.base.clone()));

    // The Host died after recording the save. Its next start moves the branch, once.
    assert!(project.catch_up(&branch(), &saved).unwrap());
    assert!(!project.catch_up(&branch(), &saved).unwrap());
    assert_eq!(project.branch(&branch()).unwrap(), Some(saved.clone()));

    // Repeating the step is fine. Moving from the wrong commit is not.
    project
        .move_branch(&branch(), Some(&desk.base), &saved)
        .unwrap();
    desk.write("c.txt", "c");
    let other = desk.save();
    let moved = project.move_branch(&branch(), Some(&desk.base), &other);
    assert!(matches!(moved, Err(Error::Moved(Some(at))) if at == saved.as_str()));
    // `other` does not build on what the branch holds, so the repair must not drop that.
    assert!(matches!(
        project.catch_up(&branch(), &other),
        Err(Error::Moved(_))
    ));
    assert_eq!(project.branch(&branch()).unwrap(), Some(saved));
}

#[cfg_attr(on_a_mac_too, doc = "It has its own git")]
#[test]
fn unfinished_edits_survive_every_crash_between_the_steps() {
    let desk = Desk::new();
    let project = &desk.project;
    let keep = desk.root().join("kept/1");
    desk.write("a.txt", "changed");
    desk.write("untracked.txt", "new");

    // Cleaning first is refused, whatever the caller believes.
    refused(project.clean(&desk.folder, &desk.base, &phase(), 1, &keep));
    assert!(desk.folder.join("untracked.txt").exists());

    let first = project
        .set_aside(&desk.folder, &desk.base, &phase(), 1)
        .unwrap();
    let kept = first.kept.clone().unwrap();
    assert_eq!(kept.reference, "refs/orchard/aside/build/1");
    // Died before recording it: the same answer. Then an edit appears: added on top, not lost.
    assert_eq!(
        project
            .set_aside(&desk.folder, &desk.base, &phase(), 1)
            .unwrap(),
        first
    );
    desk.write("late.txt", "late");
    refused(project.clean(&desk.folder, &desk.base, &phase(), 1, &keep));
    let second = project
        .set_aside(&desk.folder, &desk.base, &phase(), 1)
        .unwrap();
    let second = second.kept.unwrap();
    assert_eq!(desk.text(&second.commit, "late.txt"), "late");
    assert_eq!(desk.text(&second.commit, "untracked.txt"), "new");
    let private = desk.root().join("private/project.git");
    let parent = git(&private, &["rev-parse", &format!("{}^", second.commit)]);
    assert_eq!(
        parent.trim(),
        kept.commit.as_str(),
        "The first version is lost"
    );

    assert!(
        !project
            .clean(&desk.folder, &desk.base, &phase(), 1, &keep)
            .unwrap()
    );
    assert_eq!(desk.save(), desk.base);
    // Everything can be repeated afterwards, also when the crash removed the folder.
    fs::remove_dir_all(&desk.folder).unwrap();
    assert!(
        !project
            .clean(&desk.folder, &desk.base, &phase(), 1, &keep)
            .unwrap()
    );
    let again = project
        .set_aside(&desk.folder, &desk.base, &phase(), 1)
        .unwrap();
    assert_eq!(again.kept.unwrap().commit, second.commit);
    assert_eq!(project.aside(&phase(), 1).unwrap(), Some(second.commit));
    assert_eq!(
        project
            .set_aside(&desk.folder, &desk.base, &phase(), 2)
            .unwrap()
            .kept,
        None
    );
}

#[test]
fn a_folder_is_only_discarded_when_nothing_would_be_lost() {
    let desk = Desk::new();
    desk.write("b.txt", "b");
    refused(desk.project.discard(&desk.folder, &desk.base));
    let saved = desk.save();
    desk.write("target/built", "can be built again");
    desk.project.discard(&desk.folder, &saved).unwrap();
    desk.project.discard(&desk.folder, &saved).unwrap();
    assert!(!desk.folder.exists());
}

/// What the folder of a run leaves when it is cleaned, and what is said about it.
fn at_the_end(desk: &Desk) -> (bool, Vec<(String, Reason)>) {
    let project = &desk.project;
    let aside = project.set_aside(&desk.folder, &desk.base, &phase(), 1);
    let left_out = aside.unwrap().left_out.other;
    let keep = desk.root().join("kept");
    let kept = project.clean(&desk.folder, &desk.base, &phase(), 1, &keep);
    let kept = kept.unwrap();
    assert_eq!(kept, fs::symlink_metadata(keep.join(".git")).is_ok());
    assert_eq!(kept, !left_out.is_empty(), "{left_out:?}");
    project.discard(&desk.folder, &desk.base).unwrap();
    assert!(!desk.folder.exists());
    (kept, left_out)
}

fn commit(folder: &Path, note: &str) -> String {
    git(folder, &["add", "--all"]);
    git(folder, &["commit", "-qm", note]);
    git(folder, &["rev-parse", "HEAD"]).trim().to_owned()
}

/// As if what the folder just fetched, or gets from `origin`, came from a server.
fn as_from_a_server(folder: &Path, local: &Path) {
    let at = folder.join(".git/FETCH_HEAD");
    let fetched = fs::read_to_string(&at).unwrap();
    let local = local.to_str().unwrap();
    assert!(fetched.contains(local));
    fs::write(&at, fetched.replace(local, "https://example.com/a")).unwrap();
    git(
        folder,
        &["config", "remote.origin.url", "https://example.com/a"],
    );
}

/// Another copy of the owner's repository beside the folder, which is gone afterwards. It is in none of
/// the saves. Says which commit was made there.
fn work_in_another_copy(folder: &Path, take: impl Fn(&str)) -> String {
    let copy = folder.with_file_name("a copy:12");
    let owner = folder.ancestors().nth(2).unwrap().join("owner");
    let place = copy.to_str().unwrap();
    git(&owner, &["clone", "-q", ".", place]);
    fs::write(copy.join("only-here.txt"), "copy").unwrap();
    let id = commit(&copy, "Elsewhere");
    take(place);
    fs::remove_dir_all(&copy).unwrap();
    id
}

/// Commits one after the other, each with its branch, the text of a file and its date.
fn history(folder: &Path, commits: &[(&str, &str, &str)]) {
    let mut from = git(folder, &["rev-parse", "HEAD"]).trim().to_owned();
    let mut all = String::new();
    for (n, (branch, text, date)) in commits.iter().enumerate() {
        all += &format!("commit refs/heads/{branch}\nmark :{}\n", n + 1);
        all += &format!("committer Someone <someone@localhost> {date}\ndata 0\n\nfrom {from}\n");
        all += &format!("M 100644 inline work.txt\ndata {}\n{text}\n", text.len());
        from = format!(":{}", n + 1);
    }
    let list = folder.join(".git/import");
    fs::write(&list, all).unwrap();
    let format = if commits[0].2 == "now" { "now" } else { "raw" };
    let made = Command::new("git")
        .arg("-C")
        .arg(folder)
        .args(["fast-import", "--quiet"])
        .arg(format!("--date-format={format}"))
        .stdin(fs::File::open(&list).unwrap())
        .status();
    assert!(made.unwrap().success());
}

/// The agent's only copy lies in the git of its folder. Each of these stood in no save and went with it.
#[test]
fn what_an_agent_put_aside_in_its_own_git_is_kept_and_named() {
    type Case<'a> = (&'a str, &'a dyn Fn(&Path) -> (String, Reason));
    let write = |folder: &Path, text: &str| fs::write(folder.join("only-here.txt"), text).unwrap();
    let named = |name: &str, reason| (name.to_owned(), reason);
    let stash = || named("the stash of its git", Reason::Stash);
    let commit_of = |id: &str| {
        named(
            &format!("the commit {} of its git", &id[..12]),
            Reason::Commit,
        )
    };
    let put_aside_in = |folder: &Path, file: &str| {
        fs::write(folder.join("a.txt"), "changed").unwrap();
        let id = git(folder, &["stash", "create"]);
        git(folder, &["checkout", "-q", "--", "a.txt"]);
        fs::write(folder.join(".git").join(file), id).unwrap();
    };
    let cases: &[Case] = &[
        ("a stash", &|folder| {
            fs::write(folder.join("a.txt"), "changed").unwrap();
            git(folder, &["stash"]);
            stash()
        }),
        // Its own commit has the same files as the last save. The new file is only in a parent of it.
        ("a stash of a new file", &|folder| {
            write(folder, "new");
            git(folder, &["stash", "--include-untracked"]);
            stash()
        }),
        (
            "the older of two, of which the newer came back",
            &|folder| {
                for text in ["one", "two"] {
                    write(folder, text);
                    git(folder, &["stash", "--include-untracked"]);
                }
                git(folder, &["stash", "pop"]);
                fs::remove_file(folder.join("only-here.txt")).unwrap();
                git(folder, &["pack-refs", "--all"]);
                stash()
            },
        ),
        ("the same, looked at as a commit", &|folder| {
            write(folder, "new");
            git(folder, &["stash", "--include-untracked"]);
            git(folder, &["switch", "-q", "--detach", "stash@{0}"]);
            stash()
        }),
        ("edits that a rebase put aside", &|folder| {
            write(folder, "one");
            commit(folder, "One");
            write(folder, "two");
            let edit = "sequence.editor=sed -i.bak 1s/pick/edit/";
            git(
                folder,
                &["-c", edit, "rebase", "-qi", "--autostash", "HEAD~"],
            );
            stash()
        }),
        ("edits that a merge put aside", &|folder| {
            put_aside_in(folder, "MERGE_AUTOSTASH");
            stash()
        }),
        ("edits that the other way to rebase put aside", &|folder| {
            fs::create_dir(folder.join(".git/rebase-apply")).unwrap();
            put_aside_in(folder, "rebase-apply/autostash");
            stash()
        }),
        ("a branch from another copy on this computer", &|folder| {
            work_in_another_copy(folder, |copy| {
                git(folder, &["fetch", "-q", copy, "main:copy"]);
            });
            named("the branch copy of its git", Reason::Branch)
        }),
        ("a commit from there without a name", &|folder| {
            let id = work_in_another_copy(folder, |copy| {
                git(folder, &["fetch", "-q", copy, "main"]);
            });
            commit_of(&id)
        }),
        ("a remote that is there", &|folder| {
            work_in_another_copy(folder, |copy| {
                git(folder, &["remote", "add", "near", copy]);
                git(folder, &["fetch", "-q", "near"]);
                fs::remove_file(folder.join(".git/FETCH_HEAD")).unwrap();
            });
            named("the branch near/main of its git", Reason::Branch)
        }),
        ("a remote that only looks like a server", &|folder| {
            work_in_another_copy(folder, |copy| {
                let instead = format!("url.{copy}.insteadOf");
                git(folder, &["config", &instead, "https://example.com/a"]);
                git(folder, &["remote", "add", "far", "https://example.com/a"]);
                git(folder, &["fetch", "-q", "far"]);
                fs::remove_file(folder.join(".git/FETCH_HEAD")).unwrap();
            });
            named("the branch far/main of its git", Reason::Branch)
        }),
        ("a rebase of no branch that is not done", &|folder| {
            git(folder, &["switch", "-q", "--detach"]);
            write(folder, "one");
            commit(folder, "One");
            write(folder, "two");
            let id = commit(folder, "Two");
            let stop = "sequence.editor=sed -i.bak 1s/pick/edit/";
            git(folder, &["-c", stop, "rebase", "-qi", "HEAD~2"]);
            commit_of(&id)
        }),
        (
            "the same in another work folder, the other way",
            &|folder| {
                write(folder, "only here");
                git(folder, &["add", "--all"]);
                let new = git(folder, &["write-tree"]);
                let id = git(folder, &["commit-tree", "-m", "Elsewhere", new.trim()]);
                git(folder, &["reset", "-q", "--hard"]);
                let at = folder.join(".git/worktrees/inner/rebase-apply");
                fs::create_dir_all(&at).unwrap();
                fs::write(at.join("orig-head"), &id).unwrap();
                commit_of(&id)
            },
        ),
        ("a submodule that was taken out again", &|folder| {
            fs::create_dir_all(folder.join(".git/modules/lib/objects")).unwrap();
            named("the submodules in its git", Reason::Repository)
        }),
        ("notes", &|folder| {
            git(folder, &["notes", "add", "-m", "Think of this"]);
            named("the notes commits of its git", Reason::Branch)
        }),
        ("a commit, and then the files from before it", &|folder| {
            fs::write(folder.join("a.txt"), "changed").unwrap();
            commit(folder, "Changed");
            git(folder, &["checkout", "-q", "HEAD~", "--", "."]);
            named("the branch orchard of its git", Reason::Branch)
        }),
        ("the same, by a clock that is wrong", &|folder| {
            history(folder, &[("orchard", "one", "1 +0000"); 20]);
            named("the branch orchard of its git", Reason::Branch)
        }),
        ("the same, very many commits later", &|folder| {
            history(folder, &[("orchard", "one", "now"); 20_000]);
            named("the branch orchard of its git", Reason::Branch)
        }),
        ("a branch that went on after git packed it", &|folder| {
            git(folder, &["switch", "-qc", "trial"]);
            git(folder, &["pack-refs", "--all"]);
            write(folder, "branch");
            commit(folder, "Trial");
            git(folder, &["switch", "-q", "orchard"]);
            named("the branch trial of its git", Reason::Branch)
        }),
        ("another branch", &|folder| {
            git(folder, &["switch", "-qc", "trial/one"]);
            write(folder, "branch");
            commit(folder, "Trial");
            git(folder, &["switch", "-q", "orchard"]);
            named("the branch trial/one of its git", Reason::Branch)
        }),
        ("the same, after git packed all of it", &|folder| {
            git(folder, &["switch", "-qc", "trial"]);
            write(folder, "branch");
            commit(folder, "Trial");
            git(folder, &["switch", "-q", "orchard"]);
            git(folder, &["gc", "-q"]);
            assert!(!folder.join(".git/refs/heads/trial").exists());
            named("the branch trial of its git", Reason::Branch)
        }),
        ("the first branch, left for one from before", &|folder| {
            write(folder, "first");
            commit(folder, "First");
            git(folder, &["switch", "-qc", "again", "HEAD~"]);
            named("the branch orchard of its git", Reason::Branch)
        }),
        ("a tag", &|folder| {
            write(folder, "tag");
            commit(folder, "Tag");
            git(folder, &["tag", "-am", "Tag", "mine"]);
            git(folder, &["reset", "-q", "--hard", "HEAD~"]);
            named("the tag mine of its git", Reason::Branch)
        }),
        ("a commit of no branch", &|folder| {
            git(folder, &["switch", "-q", "--detach"]);
            write(folder, "detached");
            let id = commit(folder, "Detached");
            git(folder, &["switch", "-q", "orchard"]);
            commit_of(&id)
        }),
        ("one of another work folder, which is gone", &|folder| {
            git(folder, &["worktree", "add", "-q", "--detach", "inner"]);
            write(&folder.join("inner"), "elsewhere");
            let id = commit(&folder.join("inner"), "Elsewhere");
            fs::remove_dir_all(folder.join("inner")).unwrap();
            commit_of(&id)
        }),
        ("a branch whose commit is not there", &|folder| {
            fs::write(folder.join(".git/refs/heads/trial"), "1".repeat(40)).unwrap();
            named("the branch trial of its git", Reason::Branch)
        }),
    ];
    for (what, make) in cases {
        let mut desk = Desk::new();
        // Git takes more than one folder where Orchard names this one to it.
        desk.folder = desk.root().join("work/odd: \"name\\");
        desk.project.copy(&desk.base, &desk.folder).unwrap();
        let says = make(&desk.folder);
        booby_trap(&desk.folder.join(".git"), &desk.marker());
        assert_eq!(at_the_end(&desk), (true, vec![says]), "{what}");
        assert!(
            !desk.marker().exists(),
            "{what}: a program of the folder ran"
        );
    }
}

/// Nobody knows then what is in there, so it is no reason to remove it.
#[test]
fn a_git_that_nobody_can_read_is_kept() {
    type Case<'a> = (&'a str, &'a dyn Fn(&Path));
    let cases: &[Case] = &[
        ("a branch without a commit", &|git| {
            fs::write(git.join("refs/heads/trial"), "what?").unwrap();
        }),
        ("a branch that is a link", &|git| {
            symlink("orchard", git.join("refs/heads/trial")).unwrap();
        }),
        ("no word where it stands", &|git| {
            fs::remove_file(git.join("HEAD")).unwrap();
        }),
        ("references kept in another way", &|git| {
            fs::create_dir(git.join("reftable")).unwrap();
        }),
        ("a list that is far too long", &|git| {
            fs::write(git.join("packed-refs"), "# note\n".repeat(1_300_000)).unwrap();
        }),
        ("more branches than anybody has", &|git| {
            let line = |n| format!("{} refs/heads/{n}\n", "1".repeat(40));
            let list: String = (0..20_001).map(line).collect();
            fs::write(git.join("packed-refs"), list).unwrap();
        }),
        ("all branches behind a link", &|git| {
            let elsewhere = git.with_file_name("elsewhere");
            fs::rename(git.join("refs"), &elsewhere).unwrap();
            symlink(&elsewhere, git.join("refs")).unwrap();
        }),
        ("folders in folders without an end", &|git| {
            let deep = ["a"; 100].join("/");
            fs::create_dir_all(git.join("refs/heads").join(deep)).unwrap();
        }),
        ("more folders than anybody has", &|git| {
            for n in 0..20_001 {
                let around = ["one", "two"][n % 2];
                let place = git.join(format!("refs/heads/{around}/{n}"));
                fs::create_dir_all(place).unwrap();
            }
        }),
        ("commits that are too large together", &|dir| {
            let folder = dir.parent().unwrap();
            fs::write(dir.join("long"), "x\n".repeat(2_000_000)).unwrap();
            for n in 0..17 {
                git(folder, &["switch", "-qc", &format!("trial-{n}")]);
                let long = ["--cleanup=verbatim", "--allow-empty", "-qF", ".git/long"];
                git(folder, &[&["commit"], &long[..]].concat());
            }
            git(folder, &["switch", "-q", "orchard"]);
        }),
        ("a branch without an end", &|git| {
            let file = fs::File::create(git.join("refs/heads/trial")).unwrap();
            file.set_len(1 << 40).unwrap();
        }),
        ("logs that are too long together", &|git| {
            let log = git.join("long");
            fs::write(&log, "x\n".repeat(500_000)).unwrap();
            for n in 0..9 {
                let logs = git.join(format!("worktrees/{n}/logs"));
                fs::create_dir_all(&logs).unwrap();
                fs::hard_link(&log, logs.join("HEAD")).unwrap();
            }
        }),
        ("a commit that takes the whole memory", &|dir| {
            let folder = dir.parent().unwrap();
            fs::write(dir.join("long"), "x\n".repeat(5_000_000)).unwrap();
            git(folder, &["switch", "-qc", "trial"]);
            let long = ["--cleanup=verbatim", "--allow-empty", "-qF", ".git/long"];
            git(folder, &[&["commit"], &long[..]].concat());
            git(folder, &["switch", "-q", "orchard"]);
        }),
        ("its git is somewhere else", &|git| {
            let elsewhere = git.with_file_name("elsewhere");
            fs::rename(git, &elsewhere).unwrap();
            symlink(&elsewhere, git).unwrap();
        }),
    ];
    for (what, make) in cases {
        let desk = Desk::new();
        make(&desk.folder.join(".git"));
        let (kept, left_out) = at_the_end(&desk);
        assert!(kept, "{what}");
        let unread = (".git".to_owned(), Reason::Unreadable);
        assert!(left_out.contains(&unread), "{what}: {left_out:?}");
    }
}

/// A run's log is for people.
#[test]
fn of_many_branches_only_the_first_are_named() {
    let desk = Desk::new();
    let list: String = (100..125)
        .map(|n| format!("{} refs/heads/{n}\n", "1".repeat(40)))
        .collect();
    fs::write(desk.folder.join(".git/packed-refs"), list).unwrap();
    let (_, left_out) = at_the_end(&desk);
    assert_eq!(left_out.len(), 21);
    assert_eq!(left_out[0].0, "the branch 100 of its git");
    assert_eq!(left_out[20].0, "5 more of these");
}

/// Most agents commit now and then. If that kept their folders, the disk would fill up.
#[test]
fn a_git_with_nothing_that_is_not_saved_goes() {
    type Case<'a> = (&'a str, &'a dyn Fn(&Path));
    let write = |folder: &Path, text: &str| fs::write(folder.join("work.txt"), text).unwrap();
    let owner = |folder: &Path| folder.with_file_name("owner");
    let cases: &[Case] = &[
        ("nothing done", &|_| {}),
        ("commits, and more work after them", &|folder| {
            for text in ["one", "two"] {
                write(folder, text);
                commit(folder, text);
            }
            write(folder, "three");
        }),
        ("a commit that was made better", &|folder| {
            write(folder, "one");
            commit(folder, "One");
            write(folder, "two");
            git(folder, &["add", "--all"]);
            git(folder, &["commit", "-q", "--amend", "-m", "Two"]);
        }),
        ("packed, and made better since", &|folder| {
            write(folder, "one");
            commit(folder, "One");
            git(folder, &["gc", "-q"]);
            write(folder, "two");
            git(folder, &["add", "--all"]);
            git(folder, &["commit", "-q", "--amend", "-m", "Two"]);
        }),
        ("a stash that came back", &|folder| {
            write(folder, "one");
            git(folder, &["stash", "--include-untracked"]);
            git(folder, &["stash", "pop"]);
        }),
        ("a stash that was used and is still there", &|folder| {
            fs::write(folder.join("a.txt"), "changed").unwrap();
            git(folder, &["stash"]);
            git(folder, &["stash", "apply", "-q"]);
        }),
        ("a branch that was merged", &|folder| {
            git(folder, &["switch", "-qc", "trial"]);
            write(folder, "one");
            commit(folder, "One");
            git(folder, &["switch", "-q", "orchard"]);
            git(folder, &["merge", "-q", "--no-ff", "--no-edit", "trial"]);
        }),
        (
            "a branch that was merged very many commits ago",
            &|folder| {
                let many = [("orchard", "two", "now"); 20_001];
                history(folder, &[&[("trial", "one", "now")], &many[..]].concat());
                git(folder, &["reset", "-q", "--hard"]);
            },
        ),
        ("a branch whose files came over as one commit", &|folder| {
            git(folder, &["switch", "-qc", "trial"]);
            for text in ["one", "two"] {
                write(folder, text);
                commit(folder, text);
            }
            git(folder, &["switch", "-q", "orchard"]);
            git(folder, &["merge", "-q", "--squash", "trial"]);
            commit(folder, "All of it");
            write(folder, "three");
        }),
        ("what a server has", &|folder| {
            let server = owner(folder.parent().unwrap());
            fs::write(server.join("newer.txt"), "Newer").unwrap();
            commit(&server, "Newer");
            git(&server, &["tag", "v2"]);
            git(
                folder,
                &["remote", "add", "origin", server.to_str().unwrap()],
            );
            git(folder, &["fetch", "-q", "origin"]);
            assert_eq!(git(folder, &["tag"]), "v2\n");
            as_from_a_server(folder, &server);
            // It names only what the newest fetch brought.
            fs::remove_file(folder.join(".git/FETCH_HEAD")).unwrap();
        }),
        ("a tag with words on what Orchard has", &|folder| {
            let root = folder.ancestors().nth(2).unwrap();
            let server = root.join("owner");
            fs::write(server.join("newer.txt"), "Newer").unwrap();
            commit(&server, "Newer");
            let from = ["fetch", "-q", server.to_str().unwrap(), "main"];
            git(&root.join("private/project.git"), &from);
            git(folder, &from);
            git(folder, &["tag", "-am", "With words", "newer", "FETCH_HEAD"]);
            fs::remove_file(folder.join(".git/FETCH_HEAD")).unwrap();
        }),
        ("a look at what a server has", &|folder| {
            let server = owner(folder.parent().unwrap());
            fs::write(server.join("newer.txt"), "Newer").unwrap();
            commit(&server, "Newer");
            git(folder, &["fetch", "-q", server.to_str().unwrap(), "main"]);
            as_from_a_server(folder, &server);
            git(folder, &["switch", "-q", "--detach", "FETCH_HEAD"]);
            git(folder, &["switch", "-q", "orchard"]);
        }),
        ("a look at an old commit", &|folder| {
            git(folder, &["switch", "-q", "--detach", "HEAD"]);
            git(folder, &["switch", "-q", "orchard"]);
            git(folder, &["tag", "here"]);
            git(folder, &["tag", "-am", "With words", "there"]);
            git(
                folder,
                &["symbolic-ref", "refs/heads/other", "refs/heads/there"],
            );
            // As a git leaves it that was ended while it wrote.
            fs::write(folder.join(".git/refs/heads/half.lock"), "").unwrap();
            git(folder, &["branch", "there"]);
        }),
        (
            "work on a commit of no branch, in the folder still",
            &|folder| {
                git(folder, &["switch", "-q", "--detach"]);
                write(folder, "one");
                commit(folder, "One");
            },
        ),
        // T3 Code keeps one of each turn, see `commits_that_a_tool_keeps_for_itself_never_leave_the_folder`.
        ("what a tool keeps for itself", &|folder| {
            write(folder, "one");
            let id = commit(folder, "Checkpoint");
            git(folder, &["update-ref", "refs/t3/checkpoints/1", &id]);
            git(folder, &["pack-refs", "--all"]);
            git(folder, &["update-ref", "refs/t3/checkpoints/2", &id]);
            // Many of them in a long thread.
            let packed = folder.join(".git/packed-refs");
            let line = |n| format!("{id} refs/t3/checkpoints/x{n}\n");
            let more: String = (0..6_000).map(line).collect();
            fs::write(&packed, fs::read_to_string(&packed).unwrap() + &more).unwrap();
            git(folder, &["reset", "-q", "--hard", "HEAD~"]);
        }),
    ];
    for (what, make) in cases {
        let desk = Desk::new();
        make(&desk.folder);
        assert_eq!(at_the_end(&desk), (false, vec![]), "{what}");
    }
    // In a project with a long history the agent committed, and went on before Orchard saved. The commit
    // of a save is never in the agent's own git.
    let mut desk = Desk::new();
    history(&desk.owner, &[("main", "old", "now"); 20_001]);
    desk.base = desk.project.fetch_base(&desk.owner, "main").unwrap();
    desk.folder = desk.root().join("work/long");
    desk.project.copy(&desk.base, &desk.folder).unwrap();
    write(&desk.folder, "one");
    commit(&desk.folder, "One");
    write(&desk.folder, "two");
    desk.base = desk.save();
    assert_eq!(at_the_end(&desk), (false, vec![]));
    // And one that the agent removed.
    let desk = Desk::new();
    fs::remove_dir_all(desk.folder.join(".git")).unwrap();
    assert_eq!(at_the_end(&desk), (false, vec![]));
}

/// Git takes the first for no repository and lists nothing of it, and leaves out the others by their name.
#[cfg_attr(on_a_mac_too, doc = "One name in two spellings")]
#[test]
fn a_damaged_repository_or_another_git_folder_is_named_and_kept() {
    let damaged = |folder: &Path| {
        fs::create_dir(folder.join("inner")).unwrap();
        git(folder, &["init", "-q", "inner"]);
        git(
            &folder.join("inner"),
            &["commit", "-q", "--allow-empty", "-m", "Work"],
        );
        fs::remove_file(folder.join("inner/.git/HEAD")).unwrap();
    };
    let holds = |folder: &Path, name: &str| {
        fs::create_dir_all(folder.join(name)).unwrap();
        fs::write(folder.join(name).join("hidden"), "Work").unwrap();
    };
    // Named, and the `.git` that makes it so.
    let mut cases = vec![
        ("inner", None),
        ("sub/deep", Some("sub/deep/.git")),
        (".git/odd", Some(".git/odd/.git")),
    ];
    if cfg!(target_os = "linux") {
        cases.extend([("sub", Some("sub/.GIT")), (".GIT", Some(".GIT"))]);
    }
    for (name, inside) in cases {
        let desk = Desk::new();
        match inside {
            Some(inside) => holds(&desk.folder, inside),
            None => damaged(&desk.folder),
        }
        let named = vec![(name.to_owned(), Reason::Repository)];
        assert_eq!(at_the_end(&desk), (true, named));
    }
    // What the project ignores is no loss, such as the repositories that a build fetched. An empty
    // folder holds nothing.
    let desk = Desk::new();
    holds(&desk.folder, "target/fetched/.git");
    fs::create_dir_all(desk.folder.join("empty/.git")).unwrap();
    assert_eq!(at_the_end(&desk), (false, vec![]));
}

/// Plants everything known to make git run a program, where git would find it.
fn booby_trap(git_dir: &Path, marker: &Path) {
    let run = format!("touch '{}'; cat", marker.display());
    let hooks = git_dir.join("hooks");
    fs::create_dir_all(&hooks).unwrap();
    for hook in [
        "pre-commit",
        "post-commit",
        "post-checkout",
        "reference-transaction",
    ] {
        let path = hooks.join(hook);
        fs::write(&path, format!("#!/bin/sh\ntouch '{}'\n", marker.display())).unwrap();
        fs::set_permissions(&path, fs::Permissions::from_mode(0o755)).unwrap();
    }
    let config = git_dir.join("config");
    for (key, value) in [
        ("core.fsmonitor", run.as_str()),
        ("filter.evil.clean", &run),
        ("filter.evil.smudge", &run),
        ("filter.evil.process", &run),
        ("filter.evil.required", "true"),
        ("diff.evil.textconv", &run),
        ("diff.evil.command", &run),
        ("diff.external", &run),
        ("core.pager", &run),
        ("gpg.program", &run),
        ("commit.gpgSign", "true"),
        ("hook.evil.command", &run),
        ("hook.evil.event", "reference-transaction"),
        ("core.alternateRefsCommand", &run),
        ("core.sshCommand", &run),
        ("core.gitProxy", &run),
        ("core.askPass", &run),
        ("core.editor", &run),
        ("credential.helper", &format!("!{run}")),
        ("uploadpack.packObjectsHook", &run),
        ("trace2.eventTarget", marker.to_str().unwrap()),
        // These would write more files than the accepted objects.
        ("core.logAllRefUpdates", "always"),
        ("fetch.writeCommitGraph", "true"),
        ("gc.auto", "1"),
        ("gc.autoDetach", "false"),
        ("gc.autoPackLimit", "1"),
        ("maintenance.auto", "true"),
    ] {
        let config = config.to_str().unwrap();
        git(Path::new("/"), &["config", "--file", config, key, value]);
    }
}

#[cfg_attr(on_a_mac_too, doc = "It has its own git")]
#[test]
fn nothing_a_worker_leaves_in_its_git_folder_runs() {
    let desk = Desk::new();
    let marker = desk.marker();
    booby_trap(&desk.folder.join(".git"), &marker);
    desk.write(".gitattributes", "* filter=evil diff=evil\n");
    desk.write("a.txt", "changed\n");

    // First prove that the trap works when git is used the ordinary way.
    let _ = Command::new("git")
        .args(["-C", desk.folder.to_str().unwrap(), "status"])
        .output();
    assert!(
        marker.exists(),
        "The trap does not work, so this proves nothing"
    );
    fs::remove_file(&marker).unwrap();

    let saved = desk.save();
    let changes = desk.project.changes(&desk.base, &saved).unwrap();
    assert_eq!(changes.files.len(), 2);
    desk.project
        .set_aside(&desk.folder, &desk.base, &phase(), 1)
        .unwrap();
    let keep = desk.root().join("kept");
    desk.project
        .clean(&desk.folder, &saved, &phase(), 1, &keep)
        .unwrap();
    assert!(!marker.exists());
    assert_eq!(desk.text(&saved, "a.txt"), "changed\n");
    // The next worker's git is new, so it does not run the trap either.
    git(&desk.folder, &["status"]);
    assert!(!marker.exists());
}

#[test]
fn a_replaced_git_entry_changes_nothing() {
    let desk = Desk::new();
    let elsewhere = desk.root().join("elsewhere");
    git(&desk.root(), &["init", "-q", "elsewhere"]);
    booby_trap(&elsewhere.join(".git"), &desk.marker());
    let link = desk.folder.join(".git");
    let replace: [&dyn Fn(); 4] = [
        &|| fs::write(&link, format!("gitdir: {}/.git", elsewhere.display())).unwrap(),
        &|| symlink(elsewhere.join(".git"), &link).unwrap(),
        &|| fs::create_dir(&link).unwrap(),
        &|| {},
    ];
    for (n, replace) in replace.iter().enumerate() {
        let _ = fs::remove_file(&link);
        let _ = fs::remove_dir_all(&link);
        replace();
        desk.write("a.txt", &format!("edit {n}\n"));
        let saved = desk.save();
        assert_eq!(desk.text(&saved, "a.txt"), format!("edit {n}\n"));
        assert_eq!(desk.files(&saved), ["100644 .gitignore", "100644 a.txt"]);
    }
    assert!(!desk.marker().exists());
}

/// The files after it are saved all the same.
#[test]
fn a_file_that_is_too_large_is_named_and_holds_up_no_other() {
    let desk = Desk::new();
    let large = fs::File::create(desk.folder.join("a-large")).unwrap();
    large.set_len(50 * 1024 * 1024 + 1).unwrap();
    desk.write("b.txt", "b");
    let written = desk
        .project
        .write_save(&desk.folder, &desk.base, "")
        .unwrap();
    assert_eq!(
        written.left_out.other,
        [("a-large".into(), Reason::TooLarge)]
    );
    assert_eq!(desk.text(&written.commit, "b.txt"), "b");
    refused(desk.project.discard(&desk.folder, &written.commit));
}

#[test]
fn a_nested_repository_is_named_and_kept_but_never_opened() {
    let desk = Desk::new();
    desk.write("nested/file.txt", "inside");
    git(&desk.folder, &["init", "-q", "nested"]);
    git(&desk.folder.join("nested"), &["add", "."]);
    git(&desk.folder.join("nested"), &["commit", "-qm", "x"]);
    booby_trap(&desk.folder.join("nested/.git"), &desk.marker());
    desk.write("b.txt", "b");

    let written = desk
        .project
        .write_save(&desk.folder, &desk.base, "")
        .unwrap();
    assert_eq!(
        written.left_out.other,
        [("nested/".into(), Reason::Repository)]
    );
    assert_eq!(desk.text(&written.commit, "b.txt"), "b");
    refused(desk.project.discard(&desk.folder, &written.commit));

    let keep = desk.root().join("kept/1");
    let kept = desk
        .project
        .clean(&desk.folder, &written.commit, &phase(), 1, &keep);
    assert!(kept.unwrap());
    assert_eq!(
        fs::read_to_string(keep.join("nested/file.txt")).unwrap(),
        "inside"
    );
    assert!(!desk.folder.join("nested").exists());
    assert!(!desk.marker().exists());
}

#[test]
fn a_git_folder_beside_tracked_files_is_named_too() {
    let desk = Desk::with(|owner| {
        fs::create_dir(owner.join("src")).unwrap();
        fs::write(owner.join("src/lib.rs"), "1").unwrap();
    });
    desk.write("src/.git/hidden", "work nobody would see");
    desk.write("src/lib.rs", "2");
    let written = desk
        .project
        .write_save(&desk.folder, &desk.base, "")
        .unwrap();
    assert_eq!(written.left_out.other, [("src".into(), Reason::Repository)]);
    assert_eq!(desk.text(&written.commit, "src/lib.rs"), "2");
}

#[test]
fn a_submodule_keeps_its_commit() {
    let desk = Desk::with(|owner| {
        let id = "1".repeat(40);
        let entry = format!("160000,{id},vendor/lib");
        git(owner, &["update-index", "--add", "--cacheinfo", &entry]);
        fs::create_dir_all(owner.join("vendor/lib")).unwrap();
    });
    assert_eq!(desk.save(), desk.base);
    desk.write("vendor/lib/file", "content");
    let written = desk
        .project
        .write_save(&desk.folder, &desk.base, "")
        .unwrap();
    assert_eq!(written.commit, desk.base);
    assert_eq!(
        written.left_out.other,
        [("vendor/lib".into(), Reason::Submodule)]
    );
}

#[test]
fn a_place_is_a_line_of_a_file_in_that_commit() {
    let desk = Desk::with(|owner| {
        let entry = format!("160000,{},vendor", "1".repeat(40));
        git(owner, &["update-index", "--add", "--cacheinfo", &entry]);
        fs::create_dir(owner.join("vendor")).unwrap();
    });
    desk.write("sub/new file.txt", "one\ntwo");
    desk.write("empty", "");
    desk.write("grüße \"1\".txt", "one\n");
    desk.write("large", &"\n".repeat(2 * 1024 * 1024 + 1));
    symlink("/etc/hosts", desk.folder.join("link")).unwrap();
    let commit = desk.save();
    let found = |file: &str, line| {
        let good = ("sub/new file.txt".to_owned(), Some(2));
        let asked = [good.clone(), (file.to_owned(), line), good];
        let wrong = desk.project.misplaced(&commit, &asked).unwrap();
        wrong.map(|(at, why)| {
            assert_eq!(at, 1);
            why
        })
    };
    for (file, line) in [
        ("a.txt", None),
        ("empty", None),
        ("link", Some(1)),
        ("grüße \"1\".txt", Some(1)),
        ("large", None),
    ] {
        assert_eq!(found(file, line), None, "{file}");
    }
    assert_eq!(found("sub/new file.txt", Some(3)), Some(Misplaced::Ends(2)));
    assert_eq!(found("empty", Some(1)), Some(Misplaced::Ends(0)));
    assert_eq!(found("link", Some(2)), Some(Misplaced::Ends(1)));
    assert_eq!(found("large", Some(1)), Some(Misplaced::TooLarge));
    for file in ["sub", "vendor", "gone.txt", "/a.txt", "./a.txt", "*.txt"] {
        assert_eq!(found(file, None), Some(Misplaced::NoFile), "{file}");
    }
    let before = [("sub/new file.txt".to_owned(), None)];
    let wrong = desk.project.misplaced(&desk.base, &before).unwrap();
    assert_eq!(wrong, Some((0, Misplaced::NoFile)));
}

#[cfg_attr(on_a_mac_too, doc = "Links on its disk")]
#[test]
fn links_are_stored_as_links_and_never_followed() {
    let desk = Desk::with(|owner| {
        fs::create_dir(owner.join("docs")).unwrap();
        fs::write(owner.join("docs/secret.txt"), "public text").unwrap();
    });
    let outside = desk.root().join("outside");
    fs::create_dir(&outside).unwrap();
    fs::write(outside.join("secret.txt"), "the owner's secret").unwrap();
    symlink(outside.join("secret.txt"), desk.folder.join("link")).unwrap();
    // The folder of a tracked file becomes a link to a folder with a file of the same name.
    fs::remove_dir_all(desk.folder.join("docs")).unwrap();
    symlink(&outside, desk.folder.join("docs")).unwrap();

    let saved = desk.save();
    assert_eq!(
        desk.files(&saved),
        [
            "100644 .gitignore",
            "100644 a.txt",
            "120000 docs",
            "120000 link"
        ]
    );
    let named = desk
        .project
        .files_named(&saved, |name| ["a.txt", "link"].contains(&name));
    let named: Vec<_> = named.unwrap().into_iter().map(|file| file.path).collect();
    assert_eq!(named, ["a.txt"]);
    let dir = desk.root().join("private/project.git");
    let all = git(
        &dir,
        &[
            "cat-file",
            "--batch-check=%(objectsize) %(objectname)",
            "--batch-all-objects",
        ],
    );
    for line in all.lines() {
        let id = line.split(' ').nth(1).unwrap();
        assert!(!git(&dir, &["cat-file", "-p", id]).contains("owner's secret"));
    }
}

/// A picture of the work, made after it was saved, has to leave the commit that it is of.
#[test]
fn what_is_only_there_to_be_looked_at_is_never_saved() {
    let desk = Desk::new();
    desk.write("a.txt", "new\n");
    let save = |note| {
        let written = desk.project.write_save(&desk.folder, &desk.base, note);
        written.unwrap()
    };
    let commit = save("First").commit;
    desk.write(".orchard-proof/now.webp", "a picture");
    desk.write("sub/.orchard-proof/kept.txt", "of the project\n");
    let next = save("First");
    assert!(next.left_out.ignored.is_empty(), "{:?}", next.left_out);
    let files = desk.files(&next.commit);
    assert!(
        files.contains(&"100644 sub/.orchard-proof/kept.txt".into()),
        "{files:?}"
    );
    assert!(
        !files.iter().any(|file| file.contains("now.webp")),
        "{files:?}"
    );
    fs::remove_dir_all(desk.folder.join("sub")).unwrap();
    assert_eq!(desk.files(&save("First").commit), desk.files(&commit));
}

#[cfg_attr(on_a_mac_too, doc = "Links on its disk")]
#[test]
fn only_a_plain_file_below_the_folder_is_read() {
    let desk = Desk::new();
    let secret = desk.root().join("secret.txt");
    fs::write(&secret, "secret").unwrap();
    desk.write("sub/a.txt", "words");
    let inside = |name: &str| desk.folder.join(name);
    symlink(&secret, inside("link.txt")).unwrap();
    symlink(desk.root(), inside("out")).unwrap();
    symlink("sub", inside("same")).unwrap();
    fs::hard_link(&secret, inside("twice.txt")).unwrap();
    let made = Command::new("mkfifo").arg(inside("pipe.txt")).status();
    assert!(made.unwrap().success());

    let read = |path: &str| read_file(&desk.folder, path, 5);
    assert_eq!(read("sub/a.txt"), Ok(b"words".to_vec()));
    assert_eq!(read("./sub/a.txt"), Ok(b"words".to_vec()));
    let whole = secret.to_string_lossy();
    for (path, why) in [
        ("../secret.txt", NotRead::Elsewhere),
        ("sub/../../secret.txt", NotRead::Elsewhere),
        (&whole, NotRead::Elsewhere),
        ("", NotRead::Elsewhere),
        (".git", NotRead::Elsewhere),
        ("sub/.GIT/config", NotRead::Elsewhere),
        ("link.txt", NotRead::Link),
        ("twice.txt", NotRead::Link),
        ("out/secret.txt", NotRead::Missing),
        ("same/a.txt", NotRead::Missing),
        ("sub/a.txt/b", NotRead::Missing),
        ("none.txt", NotRead::Missing),
        ("sub", NotRead::NotAFile),
        ("pipe.txt", NotRead::NotAFile),
    ] {
        assert_eq!(read(path), Err(why), "{path}");
    }
    assert_eq!(
        read_file(&desk.folder, "sub/a.txt", 4),
        Err(NotRead::TooLarge)
    );
}

/// The worker takes its second name of a file elsewhere away, between the moment the file is opened
/// and the moment its names are counted. Without the look after that, hundreds of these get through.
#[test]
#[cfg(target_os = "linux")]
fn a_second_name_that_goes_at_once_opens_nothing() {
    let desk = Desk::new();
    let secret = desk.root().join("secret.txt");
    fs::write(&secret, "secret").unwrap();
    let name = desk.folder.join("now.txt");
    let done = std::sync::atomic::AtomicBool::new(false);
    std::thread::scope(|both| {
        both.spawn(|| {
            while !done.load(std::sync::atomic::Ordering::Relaxed) {
                fs::hard_link(&secret, &name).unwrap();
                fs::remove_file(&name).unwrap();
            }
        });
        let read = (0..20_000).filter(|_| read_file(&desk.folder, "now.txt", 9).is_ok());
        let read = read.count();
        done.store(true, std::sync::atomic::Ordering::Relaxed);
        assert_eq!(read, 0);
    });
}

#[cfg_attr(on_a_mac_too, doc = "One name in two spellings")]
#[test]
fn unusual_names_are_saved_and_shown() {
    let names = [
        "-rf",
        "--help",
        "two\nlines",
        "tab\there",
        ":(glob)*",
        "quote\"d",
        "é ü",
    ];
    let desk = Desk::new();
    for name in names {
        fs::write(desk.folder.join(name), "text\n").unwrap();
    }
    let saved = desk.save();
    let changes = desk.project.changes(&desk.base, &saved).unwrap();
    let mut shown: Vec<&str> = changes.files.iter().map(|f| f.path.as_str()).collect();
    let mut expected = names.to_vec();
    shown.sort_unstable();
    expected.sort_unstable();
    assert_eq!(shown, expected);
    for file in &changes.files {
        assert_eq!((file.added, file.removed), (1, 0), "{}", file.path);
        assert!(
            file.patch.as_ref().unwrap().contains("+text"),
            "{}",
            file.path
        );
    }
    let again = desk.root().join("work/again");
    desk.project.copy(&saved, &again).unwrap();
    assert_eq!(
        fs::read_to_string(again.join("two\nlines")).unwrap(),
        "text\n"
    );
}

#[cfg_attr(on_a_mac_too, doc = "Rights of files and closed folders")]
#[test]
fn what_cannot_be_saved_is_named() {
    let desk = Desk::with(|owner| fs::write(owner.join("pipe"), "was a file").unwrap());
    let pipe = desk.folder.join("pipe");
    fs::remove_file(&pipe).unwrap();
    assert!(
        Command::new("mkfifo")
            .arg(&pipe)
            .status()
            .unwrap()
            .success()
    );
    fs::set_permissions(desk.folder.join("a.txt"), fs::Permissions::from_mode(0o000)).unwrap();
    desk.write("closed/x", "x");
    fs::set_permissions(
        desk.folder.join("closed"),
        fs::Permissions::from_mode(0o000),
    )
    .unwrap();
    let written = desk
        .project
        .write_save(&desk.folder, &desk.base, "")
        .unwrap();
    let mut other = written.left_out.other;
    other.sort_by(|a, b| a.0.cmp(&b.0));
    assert_eq!(
        other,
        [
            ("a.txt".into(), Reason::Unreadable),
            ("closed/".into(), Reason::Unreadable),
            ("pipe".into(), Reason::NotAFile)
        ]
    );
    // They keep their last saved content instead of looking deleted.
    assert_eq!(desk.text(&written.commit, "pipe"), "was a file");
    assert_eq!(desk.text(&written.commit, "a.txt"), "one\ntwo\n");
}

#[test]
fn changes_are_counted_and_bounded() {
    let desk = Desk::new();
    desk.write("a.txt", "one\nTWO\nthree\n");
    fs::write(desk.folder.join("data.bin"), [0, 1, 2, 0]).unwrap();
    desk.write("huge.txt", &"a long line of text\n".repeat(20_000));
    let changes = desk.project.changes(&desk.base, &desk.save()).unwrap();
    let [a, data, huge] = &changes.files[..] else {
        panic!("{changes:?}")
    };
    assert_eq!((a.added, a.removed), (2, 1));
    assert!(a.patch.as_ref().unwrap().contains("-two\n+TWO\n+three\n"));
    assert_eq!((data.added, &data.patch), (0, &None));
    assert_eq!((huge.added, &huge.patch), (20_000, &None));

    // A file can imitate the start of another file's patch. Its lines still belong to it.
    desk.write("a.txt", "diff --git a/x b/x\n--- a/x\n+++ b/x\n");
    let changes = desk.project.changes(&desk.base, &desk.save()).unwrap();
    assert_eq!(changes.files.len(), 3);
    assert!(
        changes.files[0]
            .patch
            .as_ref()
            .unwrap()
            .contains("+diff --git a/x b/x\n")
    );

    for n in 0..600 {
        desk.write(&format!("many/{n}"), "x\n");
    }
    // The last one of the list.
    let runs = fs::Permissions::from_mode(0o755);
    fs::set_permissions(desk.folder.join("many/99"), runs).unwrap();
    let changes = desk.project.changes(&desk.base, &desk.save()).unwrap();
    assert_eq!((changes.files.len(), changes.more.len()), (500, 103));
    let last = changes.more.last().unwrap();
    assert_eq!((&*last.path, last.added), ("many/99", 1));
    assert_eq!(last.becomes, Some(Becomes::Program));
}

/// Whoever decides about a change has to see all of it, or be told that they do not.
#[test]
fn no_attribute_of_a_change_hides_what_it_changes() {
    let desk = Desk::new();
    desk.write(".gitattributes", "*.txt -diff\n* binary\n");
    desk.write("a.txt", "changed\n");
    fs::write(desk.folder.join("real.bin"), b"\0changed").unwrap();
    let hidden = desk.save();
    // Also if the attributes were there before.
    desk.write("a.txt", "changed again\n");
    let later = desk.save();
    let patch = |from, to, path: &str| {
        let changes = desk.project.changes(from, to).unwrap();
        let file = changes.files.into_iter().find(|file| file.path == path);
        file.unwrap().patch
    };
    let first = patch(&desk.base, &hidden, "a.txt").expect("a text is shown");
    assert!(first.contains("+changed\n"), "{first}");
    let second = patch(&hidden, &later, "a.txt").expect("a text is shown");
    assert!(second.contains("+changed again\n"), "{second}");
    assert_eq!(patch(&desk.base, &hidden, "real.bin"), None);
}

#[test]
fn a_file_that_becomes_a_link_does_not_shift_other_patches() {
    let desk = Desk::with(|owner| {
        fs::write(owner.join("b.txt"), "was a file\n").unwrap();
        fs::write(owner.join("c.txt"), "harmless\n").unwrap();
    });
    fs::remove_file(desk.folder.join("b.txt")).unwrap();
    symlink("elsewhere", desk.folder.join("b.txt")).unwrap();
    desk.write("c.txt", "important\n");
    fs::set_permissions(desk.folder.join("a.txt"), fs::Permissions::from_mode(0o755)).unwrap();
    let changes = desk.project.changes(&desk.base, &desk.save()).unwrap();
    let patch = |n: usize| changes.files[n].patch.as_deref().unwrap();
    assert_eq!(changes.files.len(), 3);
    assert!(patch(0).contains("new mode 100755"));
    assert!(patch(1).contains("-was a file\n") && patch(1).contains("+elsewhere\n"));
    assert!(!patch(1).contains("important"));
    assert_eq!(changes.files[2].path, "c.txt");
    assert!(patch(2).contains("-harmless\n+important\n"));
}

/// It leaves no room for Orchard's own branches, but every other one can still be read.
#[test]
fn a_branch_named_orchard_only_blocks_adding_a_branch_below_it() {
    let desk = Desk::new();
    let owner = &desk.owner;
    git(owner, &["branch", "orchard", "main"]);
    for name in ["main", "orchard"] {
        assert_eq!(desk.project.fetch_base(owner, name).unwrap(), desk.base);
    }
    desk.write("b.txt", "b");
    let why = desk
        .project
        .accept(owner, &branch(), &desk.save(), None)
        .unwrap_err()
        .to_string();
    assert!(why.contains("has a branch named orchard"), "{why}");
    let held = desk.project.holds(owner, &branch(), &desk.base);
    assert!(
        !held.unwrap(),
        "what blocks the name also says that it is not there"
    );
}

#[test]
fn looking_for_a_branch_tells_its_commit_and_never_guesses() {
    let desk = Desk::new();
    let owner = &desk.owner;
    let holds = |commit: &Commit| desk.project.holds(owner, &branch(), commit);
    desk.write("b.txt", "b");
    let saved = desk.save();
    assert!(!holds(&saved).unwrap(), "no such branch");
    desk.project.accept(owner, &branch(), &saved, None).unwrap();
    git(owner, &["pack-refs", "--all"]);
    let before = fingerprint(owner);
    assert!(holds(&saved).unwrap());
    assert!(!holds(&desk.base).unwrap(), "another commit");
    assert_eq!(fingerprint(owner), before);
    fs::rename(owner.join(".git"), owner.join("away")).unwrap();
    refused(holds(&saved));
}

#[cfg_attr(on_a_mac_too, doc = "It has its own git")]
#[test]
fn only_local_branches_count_even_after_a_rename_and_another_commit() {
    let desk = Desk::new();
    let owner = &desk.owner;
    desk.write("b.txt", "b");
    let saved = desk.save();
    let commits = [
        desk.base.clone(),
        saved.clone(),
        Commit::parse(&"1".repeat(40)).unwrap(),
    ];
    let lookup = || {
        Repository::on_local_branches(
            owner.into(),
            &desk.root().join("lookup"),
            &commits,
            SHOWN_BY,
        )
        .unwrap()
    };
    assert_eq!(lookup(), [true, false, false]);
    desk.project.accept(owner, &branch(), &saved, None).unwrap();
    git(owner, &["branch", "-m", branch().as_str(), "renamed"]);
    git(owner, &["checkout", "-q", "renamed"]);
    git(owner, &["commit", "-qm", "later", "--allow-empty"]);
    git(owner, &["pack-refs", "--all"]);
    let before = fingerprint(owner);
    assert_eq!(lookup(), [true, true, false]);
    assert_eq!(fingerprint(owner), before);
    git(owner, &["checkout", "-q", "main"]);
    git(owner, &["tag", "kept", "renamed"]);
    git(
        owner,
        &["update-ref", "refs/remotes/origin/renamed", "renamed"],
    );
    git(owner, &["branch", "-D", "renamed"]);
    assert_eq!(lookup(), [true, false, false]);
}

#[test]
fn the_owners_repository_is_only_read_until_accept_and_then_gains_one_branch() {
    let desk = Desk::new();
    let owner = &desk.owner;
    // Work in progress of every kind.
    fs::write(owner.join("a.txt"), "stashed\n").unwrap();
    git(owner, &["stash"]);
    fs::write(owner.join("a.txt"), "staged\n").unwrap();
    git(owner, &["add", "a.txt"]);
    fs::write(owner.join("a.txt"), "not staged\n").unwrap();
    fs::write(owner.join("new.txt"), "untracked\n").unwrap();
    let marker = desk.marker();
    booby_trap(&owner.join(".git"), &marker);
    let before = fingerprint(owner);

    let base = desk.project.fetch_base(owner, "main").unwrap();
    assert_eq!(base, desk.base);
    desk.write("b.txt", "b");
    let saved = desk.save();
    assert_eq!(fingerprint(owner), before);

    let accept = |commit: &Commit, last: Option<&Commit>| {
        desk.project.accept(owner, &branch(), commit, last)
    };
    accept(&saved, None).unwrap();
    accept(&saved, None).unwrap();
    assert!(
        !marker.exists(),
        "Accepting ran the owner's hooks or filters"
    );
    let after: Vec<_> = fingerprint(owner)
        .into_iter()
        .filter(|f| !before.contains(f))
        .map(|(path, ..)| {
            path.strip_prefix(owner)
                .unwrap()
                .to_string_lossy()
                .into_owned()
        })
        .collect();
    assert!(after.contains(&".git/refs/heads/orchard/task-1-build".to_owned()));
    let unexpected = |p: &&String| {
        !p.starts_with(".git/objects/pack/pack-") && !p.starts_with(".git/refs/heads/orchard/")
    };
    assert_eq!(after.iter().find(unexpected), None);
    assert!(before.iter().all(|f| fingerprint(owner).contains(f)));

    // A later acceptance moves it, but only from where Orchard left it.
    desk.write("c.txt", "c");
    let next = desk.save();
    refused(accept(&next, None));
    accept(&next, Some(&saved)).unwrap();
    git(
        owner,
        &[
            "-c",
            "core.fsmonitor=false",
            "-c",
            "core.hooksPath=/dev/null",
            "-c",
            "hook.evil.enabled=false",
            "update-ref",
            "refs/heads/orchard/task-1-build",
            base.as_str(),
        ],
    );
    assert!(refused(accept(&saved, Some(&next))).contains("Somebody changed"));
    assert_eq!(
        git(owner, &["rev-parse", "orchard/task-1-build"]).trim(),
        base.as_str()
    );
}

#[test]
fn a_branch_the_owner_has_checked_out_is_left_alone() {
    let desk = Desk::new();
    git(&desk.owner, &["checkout", "-qb", "orchard/task-1-build"]);
    desk.write("b.txt", "b");
    let accepted = desk
        .project
        .accept(&desk.owner, &branch(), &desk.save(), Some(&desk.base));
    assert!(refused(accepted).contains("checked out"));
}

/// On most Macs both names are the same file, so moving one moves the other.
#[cfg_attr(on_a_mac_too, doc = "One name in two spellings")]
#[test]
fn a_branch_checked_out_in_other_letters_is_left_alone() {
    for beside in [false, true] {
        let desk = Desk::new();
        let same = desk.owner.join(".git/head").exists();
        let other = "Orchard/Task-1-Build";
        if beside {
            git(&desk.owner, &["worktree", "add", "-qb", other, "../side"]);
        } else {
            git(&desk.owner, &["checkout", "-qb", other]);
        }
        desk.write("b.txt", "b");
        let save = desk.save();
        let accepted = desk
            .project
            .accept(&desk.owner, &branch(), &save, Some(&desk.base));
        match same {
            true => assert!(refused(accepted).contains("checked out")),
            false => accepted.unwrap(),
        }
        assert_eq!(
            git(&desk.owner, &["rev-parse", other]).trim(),
            desk.base.as_str()
        );
    }
}

#[test]
fn a_copy_shares_nothing_and_can_be_made_again() {
    let desk = Desk::with(|owner| {
        fs::write(owner.join(".gitattributes"), "*.txt text eol=crlf ident\n").unwrap();
        fs::write(owner.join("id.txt"), "$Id$\n").unwrap();
    });
    // Attributes would change bytes on the way in and out, and so would show edits nobody made.
    assert_eq!(fs::read(desk.folder.join("id.txt")).unwrap(), b"$Id$\n");
    assert_eq!(desk.save(), desk.base);
    assert_eq!(git(&desk.folder, &["remote"]), "");
    assert_eq!(git(&desk.folder, &["status", "--porcelain"]), "");
    for (path, ..) in fingerprint(&desk.folder.join(".git/objects")) {
        let links = std::os::unix::fs::MetadataExt::nlink(&fs::metadata(&path).unwrap());
        assert_eq!(links, 1, "{} is shared", path.display());
    }

    desk.write("a.txt", "edited");
    desk.project.copy(&desk.base, &desk.folder).unwrap();
    assert_eq!(
        fs::read_to_string(desk.folder.join("a.txt")).unwrap(),
        "edited"
    );

    // A copy cut short by a crash is under another name and goes away with the next one.
    let work = desk.folder.parent().unwrap();
    fs::create_dir_all(work.join(".phase.99999999-0.new/half")).unwrap();
    fs::remove_dir_all(&desk.folder).unwrap();
    desk.project.copy(&desk.base, &desk.folder).unwrap();
    assert_eq!(fs::read_dir(work).unwrap().count(), 1);
}

#[test]
fn a_lead_keeps_notes_without_any_repository() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().canonicalize().unwrap();
    let notes = Project::open(&root.join("notes.git")).unwrap();
    let start = notes.empty_base().unwrap();
    assert_eq!(notes.empty_base().unwrap(), start);
    let folder = root.join("lead");
    notes.copy(&start, &folder).unwrap();
    fs::write(folder.join("notes.md"), "Remember this\n").unwrap();
    let saved = notes.write_save(&folder, &start, "Notes").unwrap().commit;
    assert_eq!(
        notes.changes(&start, &saved).unwrap().files[0].path,
        "notes.md"
    );
    git(&folder, &["status"]);
}

#[test]
fn names_and_commits_are_checked() {
    for name in [
        "",
        "-x",
        "../x",
        "a/b",
        "A",
        "a b",
        "a.lock",
        "é",
        &"a".repeat(65),
    ] {
        refused(Name::new(name));
    }
    assert_eq!(branch().as_str(), "orchard/task-1-build");
    for id in ["main", "HEAD", "abc123", "--all", &"A".repeat(40)] {
        refused(Commit::parse(id));
    }
    let desk = Desk::new();
    for name in ["-x", "a..b", "*", "x:refs/heads/y", ""] {
        refused(desk.project.fetch_base(&desk.owner, name));
    }
}

#[test]
fn a_repository_without_a_commit_says_what_to_do() {
    let (desk, new) = (Desk::new(), tempfile::tempdir().unwrap());
    git(new.path(), &["init", "--quiet", "--initial-branch=main"]);
    let why = refused(desk.project.fetch_base(new.path(), "main"));
    assert!(why.contains("make the first commit there"), "{why}");
    let why = refused(desk.project.fetch_base(&desk.owner, "gone"));
    assert!(
        why.starts_with("There is no branch gone with a commit"),
        "{why}"
    );
}

#[cfg_attr(on_a_mac_too, doc = "Rights of files and closed folders")]
#[test]
fn a_folder_nobody_can_read_can_still_be_moved_away() {
    let desk = Desk::new();
    let keep = desk.root().join("kept/1");
    fs::remove_dir_all(&desk.folder).unwrap();
    symlink("/", &desk.folder).unwrap();
    refused(desk.project.write_save(&desk.folder, &desk.base, ""));
    park(&desk.folder, &keep).unwrap();
    refused(park(&desk.root().join("work"), &keep));
    desk.project.copy(&desk.base, &desk.folder).unwrap();
    assert_eq!(desk.save(), desk.base);
}

#[test]
fn an_accepted_commit_is_complete_and_brings_only_what_is_missing() {
    let desk = Desk::new();
    desk.write("b.txt", "b");
    let saved = desk.save();
    // The owner moved on and tidied up in the meantime.
    fs::write(desk.owner.join("c.txt"), "c").unwrap();
    git(&desk.owner, &["add", "."]);
    git(&desk.owner, &["commit", "-qm", "more"]);
    git(&desk.owner, &["gc", "-q"]);
    let packs = |dir: &Path| fs::read_dir(dir.join(".git/objects/pack")).unwrap().count();
    let before = packs(&desk.owner);
    let accept = || desk.project.accept(&desk.owner, &branch(), &saved, None);
    accept().unwrap();
    let after = packs(&desk.owner);
    assert!(after > before);
    accept().unwrap();
    assert_eq!(packs(&desk.owner), after, "Repeating added objects again");
    git(&desk.owner, &["fsck", "--strict", "--no-dangling"]);
    assert_eq!(git(&desk.owner, &["show", &format!("{saved}:b.txt")]), "b");
    let index = fs::read_dir(desk.owner.join(".git/objects/pack")).unwrap();
    let counts: Vec<usize> = index
        .map(|e| e.unwrap().path())
        .filter(|p| p.extension().is_some_and(|e| e == "idx"))
        .map(|p| git(&desk.owner, &["verify-pack", "-v", p.to_str().unwrap()]))
        .map(|text| text.lines().filter(|l| l.contains(" blob ")).count())
        .collect();
    assert!(counts.contains(&1), "Only b.txt was missing: {counts:?}");
}

/// A name that is part of another one is another one, and none is ever taken for a pattern or a setting.
#[test]
fn the_files_that_have_a_word_are_named() {
    let desk = Desk::with(|owner| {
        fs::create_dir(owner.join("src")).unwrap();
        fs::write(owner.join("src/menu.rs"), "if on(\"new-menu\") {}\n").unwrap();
        fs::write(owner.join("src/odd\nname.rs"), "new-menu\n").unwrap();
        fs::write(owner.join("src/other.rs"), "on(\"new-menus\"); newXmenu\n").unwrap();
        fs::write(owner.join("dots.txt"), "a.c and --all\n").unwrap();
        fs::write(owner.join("no-dots.txt"), "abc\n").unwrap();
        fs::write(owner.join("picture"), b"new-menu\0\x01").unwrap();
    });
    let limit = Duration::from_secs(20);
    let of = |word: &str| desk.project.files_with(word, &desk.base, limit).unwrap();
    assert_eq!(of("new-menu"), ["src/menu.rs", "src/odd\nname.rs"]);
    assert_eq!(of("a.c"), ["dots.txt"]);
    assert_eq!(of("--all"), ["dots.txt"]);
    assert!(of("nowhere").is_empty());

    // It says nothing about a commit that is not here.
    let missing = Commit::parse(&"1".repeat(40)).unwrap();
    let found = desk.project.files_with("new-menu", &missing, limit);
    assert!(found.is_err(), "{found:?}");
}

/// T3 Code writes checkpoints like these into the folder that it works in.
#[test]
fn commits_that_a_tool_keeps_for_itself_never_leave_the_folder() {
    let desk = Desk::new();
    desk.write("half.txt", "never saved, only in the tool's own commit");
    git(&desk.folder, &["add", "."]);
    git(&desk.folder, &["commit", "-qm", "checkpoint"]);
    let checkpoint = git(&desk.folder, &["rev-parse", "HEAD"]);
    let checkpoint = checkpoint.trim();
    git(
        &desk.folder,
        &["update-ref", "refs/t3/checkpoints/1", checkpoint],
    );
    git(&desk.folder, &["reset", "-q", "--hard", "HEAD~"]);

    desk.write("a.txt", "saved");
    let saved = desk.save();
    desk.write("late.txt", "late");
    let project = &desk.project;
    let aside = project.set_aside(&desk.folder, &saved, &phase(), 1);
    assert!(aside.unwrap().kept.is_some());
    let accepted = project.accept(&desk.owner, &branch(), &saved, None);
    accepted.unwrap();
    for repository in [desk.root().join("private/project.git"), desk.owner.clone()] {
        let refs = git(&repository, &["for-each-ref", "--format=%(refname)"]);
        assert!(!refs.contains("t3"), "{refs}");
        let all = [
            "cat-file",
            "--batch-all-objects",
            "--batch-check=%(objectname)",
        ];
        let objects = git(&repository, &all);
        assert!(objects.contains(saved.as_str()), "it reads the objects");
        assert!(!objects.contains(checkpoint), "{}", repository.display());
    }
}

#[cfg_attr(on_a_mac_too, doc = "Rights of files and closed folders")]
#[test]
fn a_submodule_that_was_replaced_or_closed_is_not_lost() {
    let desk = Desk::with(|owner| {
        for path in ["vendor/file", "vendor/link", "vendor/closed", "vendor/gone"] {
            let entry = format!("160000,{},{path}", "1".repeat(40));
            git(owner, &["update-index", "--add", "--cacheinfo", &entry]);
            fs::create_dir_all(owner.join(path)).unwrap();
        }
    });
    let vendor = desk.folder.join("vendor");
    for name in ["file", "link", "gone"] {
        fs::remove_dir(vendor.join(name)).unwrap();
    }
    fs::write(vendor.join("file"), "now a file").unwrap();
    symlink("elsewhere", vendor.join("link")).unwrap();
    desk.write("vendor/closed/dirty.txt", "work");
    let close = |mode| {
        fs::set_permissions(vendor.join("closed"), fs::Permissions::from_mode(mode)).unwrap();
    };
    close(0o000);
    let written = desk
        .project
        .write_save(&desk.folder, &desk.base, "")
        .unwrap();
    assert_eq!(
        desk.files(&written.commit),
        [
            "100644 .gitignore",
            "100644 a.txt",
            "160000 vendor/closed",
            "100644 vendor/file",
            "120000 vendor/link"
        ]
    );
    assert_eq!(desk.text(&written.commit, "vendor/file"), "now a file");
    let closed = ("vendor/closed".to_owned(), Reason::Unreadable);
    assert!(
        written.left_out.other.contains(&closed),
        "{:?}",
        written.left_out
    );
    let keep = desk.root().join("kept");
    let last = &written.commit;
    assert!(
        desk.project
            .clean(&desk.folder, last, &phase(), 1, &keep)
            .unwrap()
    );
    let file = keep.join("vendor/closed");
    fs::set_permissions(&file, fs::Permissions::from_mode(0o755)).unwrap();
    assert_eq!(fs::read_to_string(file.join("dirty.txt")).unwrap(), "work");
}

#[test]
fn a_repository_in_any_folder_above_is_named_once_and_kept() {
    let desk = Desk::with(|owner| {
        fs::create_dir_all(owner.join("src/sub/deep")).unwrap();
        fs::write(owner.join("src/sub/deep/lib.rs"), "1").unwrap();
    });
    git(&desk.folder, &["init", "-q", "src"]);
    git(&desk.folder.join("src"), &["add", "."]);
    git(
        &desk.folder.join("src"),
        &["commit", "-qm", "work nobody saved"],
    );
    desk.write("src/sub/deep/new.txt", "new");
    let written = desk
        .project
        .write_save(&desk.folder, &desk.base, "")
        .unwrap();
    assert_eq!(written.left_out.other, [("src".into(), Reason::Repository)]);
    assert_eq!(desk.text(&written.commit, "src/sub/deep/new.txt"), "new");
    for path in ["src/a.txt", "src/b/x.txt", "src/c.txt"] {
        desk.write(path, "x");
    }
    let written = desk
        .project
        .write_save(&desk.folder, &desk.base, "")
        .unwrap();
    assert_eq!(written.left_out.other, [("src".into(), Reason::Repository)]);

    // Repeating after a crash still says that something was kept.
    let keep = desk.root().join("kept");
    let last = &written.commit;
    let clean = || {
        desk.project
            .clean(&desk.folder, last, &phase(), 1, &keep)
            .unwrap()
    };
    assert!(clean());
    assert!(clean());
    fs::remove_dir_all(&desk.folder).unwrap();
    assert!(clean());
    git(&keep.join("src"), &["log", "-1", "--oneline"]);
}

#[cfg_attr(on_a_mac_too, doc = "One name in two spellings")]
#[test]
fn a_change_of_letter_case_is_a_change() {
    let desk = Desk::with(|owner| {
        fs::create_dir(owner.join("Docs")).unwrap();
        fs::write(owner.join("Docs/page.md"), "page").unwrap();
    });
    fs::rename(desk.folder.join("a.txt"), desk.folder.join("A.txt")).unwrap();
    fs::rename(desk.folder.join("Docs"), desk.folder.join("docs")).unwrap();
    desk.write("A.txt", "renamed\n");
    let expected = ["100644 .gitignore", "100644 A.txt", "100644 docs/page.md"];
    let saved = desk.save();
    assert_eq!(desk.files(&saved), expected);
    assert_eq!(desk.text(&saved, "A.txt"), "renamed\n");

    let keep = desk.root().join("kept");
    assert!(
        !desk
            .project
            .clean(&desk.folder, &saved, &phase(), 1, &keep)
            .unwrap()
    );
    let written = desk.project.write_save(&desk.folder, &saved, "").unwrap();
    assert_eq!(written.commit, saved, "The fresh copy looks edited");
    let mut names: Vec<_> = fs::read_dir(&desk.folder)
        .unwrap()
        .map(|e| e.unwrap().file_name().into_string().unwrap())
        .collect();
    names.sort();
    assert_eq!(names, [".git", ".gitignore", "A.txt", "docs"]);

    desk.project
        .accept(&desk.owner, &branch(), &saved, None)
        .unwrap();
    let listed = git(
        &desk.owner,
        &["ls-tree", "-r", "--name-only", "orchard/task-1-build"],
    );
    assert_eq!(listed, ".gitignore\nA.txt\ndocs/page.md\n");
}

/// A project from another system can hold two names that this disk takes for one.
#[cfg_attr(on_a_mac_too, doc = "One name in two spellings")]
#[test]
fn names_that_this_disk_cannot_tell_apart_are_kept_and_named() {
    let desk = Desk::with(|owner| {
        for (name, text) in [
            ("Same.txt", "one"),
            ("same.txt", "two"),
            ("Dir/x", "x"),
            ("dir/y", "y"),
        ] {
            fs::write(owner.join("tmp"), text).unwrap();
            let id = git(owner, &["hash-object", "-w", "tmp"]);
            let entry = format!("100644,{},{name}", id.trim());
            git(
                owner,
                &[
                    "-c",
                    "core.ignorecase=false",
                    "update-index",
                    "--add",
                    "--cacheinfo",
                    &entry,
                ],
            );
        }
        fs::remove_file(owner.join("tmp")).unwrap();
        // Keeps `git add` in this test from dropping what is not on disk.
        fs::write(owner.join("a.txt"), "one\ntwo\n").unwrap();
        git(owner, &["commit", "-qm", "names"]);
        git(owner, &["checkout", "-qf", "HEAD", "--", "."]);
    });
    let all = desk.files(&desk.base);
    if fs::read_dir(&desk.folder).unwrap().count() == 7 {
        return; // This disk can tell them apart.
    }
    let written = desk
        .project
        .write_save(&desk.folder, &desk.base, "")
        .unwrap();
    assert_eq!(
        desk.files(&written.commit),
        all,
        "Something looked deleted or edited"
    );
    assert_eq!(written.commit, desk.base);
    let named: Vec<_> = written
        .left_out
        .other
        .iter()
        .map(|(p, r)| (p.as_str(), *r))
        .collect();
    assert!(named.contains(&("Same.txt", Reason::SameName)), "{named:?}");
    assert!(named.contains(&("same.txt", Reason::SameName)), "{named:?}");
}

#[cfg_attr(on_a_mac_too, doc = "Whether a process still runs")]
#[test]
fn two_hosts_do_not_remove_each_others_copies() {
    let desk = Desk::new();
    let work = desk.folder.parent().unwrap().to_path_buf();
    let mut other = Command::new("/bin/sleep").arg("60").spawn().unwrap();
    let theirs = work.join(format!(".phase.{}-0.new", other.id()));
    let removed = work.join(".phase.99999999-0.old");
    let strange = [
        "notes.new",
        "099999999-0.old",
        "+99999999-+3.new",
        "99999999-00.old",
    ]
    .map(|end| work.join(format!(".phase.{end}")));
    for path in [&theirs, &removed].into_iter().chain(&strange) {
        fs::create_dir(path).unwrap();
    }
    fs::remove_dir_all(&desk.folder).unwrap();
    desk.project.copy(&desk.base, &desk.folder).unwrap();
    assert!(theirs.exists(), "The other Host was still filling this");
    for path in strange {
        assert!(path.exists(), "Orchard did not make {}", path.display());
    }
    assert!(!removed.exists());
    other.kill().unwrap();
    other.wait().unwrap();

    fs::remove_dir_all(&desk.folder).unwrap();
    std::thread::scope(|scope| {
        for _ in 0..4 {
            scope.spawn(|| desk.project.copy(&desk.base, &desk.folder).unwrap());
        }
    });
    assert_eq!(desk.save(), desk.base);
}

#[test]
fn a_shallow_clone_of_the_owner_works_too() {
    let desk = Desk::with(|owner| {
        git(owner, &["add", "."]);
        git(owner, &["commit", "-qm", "older"]);
        fs::write(owner.join("a.txt"), "newer\n").unwrap();
    });
    let shallow = desk.root().join("shallow");
    let from = format!("file://{}", desk.owner.display());
    git(
        &desk.root(),
        &["clone", "-q", "--depth=1", &from, "shallow"],
    );
    let project = Project::open(&desk.root().join("private/other.git")).unwrap();
    let base = project.fetch_base(&shallow, "main").unwrap();
    let folder = desk.root().join("work/other");
    project.copy(&base, &folder).unwrap();
    fs::write(folder.join("b.txt"), "b").unwrap();
    let saved = project.write_save(&folder, &base, "").unwrap().commit;
    project.accept(&shallow, &branch(), &saved, None).unwrap();
    git(&shallow, &["fsck", "--no-dangling"]);
    assert_eq!(git(&shallow, &["show", "orchard/task-1-build:b.txt"]), "b");
}

/// The owner cuts the history of their repository off and gets it back.
#[test]
fn a_history_that_is_cut_off_says_nothing_about_what_is_missing() {
    let desk = Desk::with(|owner| {
        git(owner, &["add", "."]);
        git(owner, &["commit", "-qm", "older"]);
        fs::write(owner.join("a.txt"), "newer\n").unwrap();
    });
    let commit = |id: &str| Commit::parse(id.trim()).unwrap();
    let older = commit(&git(&desk.owner, &["rev-parse", "main~1"]));
    let nowhere = commit(&"1".repeat(40));
    let asked = [desk.base.clone(), older, nowhere];
    let (yes, no) = (Some(true), Some(false));
    let old = desk.project.contained(&asked, &asked[1]).unwrap();
    assert_eq!(old, [no, yes, no]);
    assert_eq!(desk.project.contained(&[], &desk.base).unwrap(), []);
    let at_once = desk
        .project
        .contained_within(Duration::ZERO, &asked, &asked[1]);
    assert!(
        at_once.is_err(),
        "nobody waits for git longer than they said"
    );

    let clone = desk.root().join("clone");
    let from = format!("file://{}", desk.owner.display());
    git(&desk.root(), &["clone", "-q", &from, "clone"]);
    let look = || {
        let head = desk.project.fetch_base(&clone, "main").unwrap();
        desk.project.contained(&asked, &head).unwrap()
    };
    assert_eq!(look(), [yes, yes, no]);
    git(&desk.owner, &["commit", "-qm", "newest", "--allow-empty"]);
    git(&clone, &["fetch", "-q", "--depth=1", "origin", "main"]);
    git(&clone, &["reset", "-q", "--hard", "FETCH_HEAD"]);
    assert_eq!(look(), [None, None, None]);
    git(&clone, &["fetch", "-q", "--unshallow", "origin"]);
    assert_eq!(look(), [yes, yes, no]);
}

/// A name that is not text cannot be switched off by name. Nothing the owner's repository has in
/// its settings may matter, known or not.
#[cfg_attr(on_a_mac_too, doc = "It has its own git")]
#[test]
fn no_setting_of_the_owners_repository_is_ever_read() {
    use std::io::Write;
    let desk = Desk::new();
    let marker = desk.marker();
    let run = format!("touch '{}'", marker.display());
    let config = desk.owner.join(".git/config");
    let hook = |name: &[u8]| {
        let mut file = fs::OpenOptions::new().append(true).open(&config).unwrap();
        file.write_all(b"[hook \"").unwrap();
        file.write_all(name).unwrap();
        write!(
            file,
            "\"]\n\tevent = reference-transaction\n\tcommand = {run}\n"
        )
        .unwrap();
    };
    hook(b"a\xff");
    // Prove that the trap works for anyone who reads the settings.
    git(
        &desk.owner,
        &["update-ref", "refs/heads/trap", desk.base.as_str()],
    );
    // An older git knows no hooks in its settings. The broken ones below stop every git.
    let version = git(&desk.owner, &["version"]);
    let number = version.split_whitespace().nth(2).unwrap();
    let mut parts = number.split('.').map(|part| part.parse::<u32>().unwrap());
    let knows_hooks = (parts.next(), parts.next()) >= (Some(2), Some(54));
    assert_eq!(
        marker.exists(),
        knows_hooks,
        "The trap does not work, so this proves nothing"
    );
    let _ = fs::remove_file(&marker);

    desk.write("b.txt", "b");
    let saved = desk.save();
    desk.project.fetch_base(&desk.owner, "main").unwrap();
    desk.project
        .accept(&desk.owner, &branch(), &saved, None)
        .unwrap();
    assert!(!marker.exists(), "A hook of the owner's repository ran");
    // Settings that git itself cannot understand do not matter either.
    fs::write(&config, "[broken\nthis is no = [setting").unwrap();
    let mut reads = Command::new("git");
    reads.arg("-C").arg(&desk.owner).args(["rev-parse", "main"]);
    assert!(
        !reads.output().unwrap().status.success(),
        "Git takes these settings, so this proves nothing"
    );
    desk.write("c.txt", "c");
    let next = desk.save();
    desk.project.fetch_base(&desk.owner, "main").unwrap();
    desk.project
        .accept(&desk.owner, &branch(), &next, Some(&saved))
        .unwrap();
    assert!(!marker.exists());
    let branch = desk.owner.join(".git/refs/heads/orchard/task-1-build");
    assert_eq!(fs::read_to_string(branch).unwrap().trim(), next.as_str());
}

#[test]
fn a_folder_that_belongs_to_another_repository_needs_the_owners_word() {
    let desk = Desk::new();
    let (root, victim) = (desk.root(), desk.owner.join(".git"));
    desk.write("b.txt", "b");
    let saved = desk.save();
    let decoy = root.join("decoy");
    let make: [(&str, &dyn Fn()); 4] = [
        ("a file", &|| {
            fs::write(decoy.join(".git"), format!("gitdir: {}", victim.display())).unwrap()
        }),
        ("a relative file", &|| {
            fs::write(decoy.join(".git"), "gitdir: ../owner/.git\n").unwrap()
        }),
        ("a link", &|| symlink(&victim, decoy.join(".git")).unwrap()),
        ("a shared folder", &|| {
            git(&root, &["init", "-q", "decoy"]);
            fs::write(decoy.join(".git/commondir"), "../../owner/.git").unwrap();
        }),
    ];
    for (what, make) in make {
        let _ = fs::remove_dir_all(&decoy);
        fs::create_dir(&decoy).unwrap();
        make();
        let found = Repository::of(&decoy).unwrap();
        assert_eq!((&found.git, found.inside), (&victim, false), "{what}");
        let why = refused(desk.project.fetch_base(&decoy, "main"));
        assert!(why.contains(victim.to_str().unwrap()), "{what}: {why}");
        refused(desk.project.accept(&decoy, &branch(), &saved, None));
        // Only for exactly the path the owner saw.
        let other = Chosen {
            folder: &decoy,
            confirmed: Some(&root),
        };
        refused(desk.project.fetch_base(other, "main"));
        let seen = Chosen {
            folder: &decoy,
            confirmed: Some(&victim),
        };
        assert_eq!(desk.project.fetch_base(seen, "main").unwrap(), desk.base);
    }
    assert!(!victim.join("refs/heads/orchard").exists());

    // Objects borrowed from elsewhere, which `git clone --shared` does too.
    git(&root, &["clone", "-q", "--shared", "owner", "sharing"]);
    let why = refused(desk.project.fetch_base(&root.join("sharing"), "main"));
    assert!(why.contains("alternates"), "{why}");

    // The same goes for parts of a repository that lead away from it.
    let own = root.join("own");
    git(
        &victim,
        &["update-ref", "refs/heads/topic/x", desk.base.as_str()],
    );
    for part in ["refs/heads/topic", "refs/heads/topic/x"] {
        let _ = fs::remove_dir_all(&own);
        git(&root, &["clone", "-q", "owner", "own"]);
        let place = own.join(".git").join(part);
        fs::create_dir_all(place.parent().unwrap()).unwrap();
        symlink(victim.join(part), &place).unwrap();
        assert!(refused(desk.project.fetch_base(&own, "topic/x")).contains(part));
    }
    for part in [
        "refs",
        "refs/heads",
        "objects",
        "objects/info",
        "refs/heads/orchard",
    ] {
        let _ = fs::remove_dir_all(&own);
        git(&root, &["clone", "-q", "owner", "own"]);
        let place = own.join(".git").join(part);
        let _ = fs::remove_dir_all(&place);
        fs::create_dir_all(victim.join(part)).unwrap();
        symlink(victim.join(part), &place).unwrap();
        refused(desk.project.accept(&own, &branch(), &saved, None));
    }
    assert!(
        fs::read_dir(victim.join("refs/heads/orchard"))
            .unwrap()
            .next()
            .is_none()
    );
}

#[cfg_attr(on_a_mac_too, doc = "Its temporary folders have two names")]
#[test]
fn a_real_worktree_works_once_it_is_confirmed() {
    let desk = Desk::new();
    let tree = desk.root().join("tree");
    git(
        &desk.owner,
        &["worktree", "add", "-q", "../tree", "-b", "topic"],
    );
    let common = desk.owner.join(".git");
    let found = Repository::of(&tree).unwrap();
    assert_eq!((&found.git, found.inside), (&common, false));
    let own = Repository::of(&desk.owner).unwrap();
    assert_eq!((&own.git, own.inside), (&common, true));
    let on = [&found.branch, &own.branch].map(|branch| branch.as_deref());
    assert_eq!(on, [Some("topic"), Some("main")]);
    let chosen = Chosen {
        folder: &tree,
        confirmed: Some(&common),
    };
    desk.project.fetch_base(chosen, "topic").unwrap();
    desk.write("b.txt", "b");
    desk.project
        .accept(chosen, &branch(), &desk.save(), None)
        .unwrap();
    // It is checked out in the worktree of another folder, so it stays as it is.
    git(&tree, &["checkout", "-q", "orchard/task-1-build"]);
    desk.write("c.txt", "c");
    let last = desk
        .project
        .write_save(&desk.folder, &desk.base, "")
        .unwrap()
        .commit;
    let why = refused(desk.project.accept(&desk.owner, &branch(), &last, None));
    assert!(why.contains("checked out"), "{why}");
}

#[test]
fn the_branch_a_folder_stands_on_is_the_one_of_git_or_none() {
    let desk = Desk::new();
    let on = || Repository::of(&desk.owner).unwrap().branch;
    let head = desk.owner.join(".git/HEAD");
    git(&desk.owner, &["checkout", "-q", "-b", "feature/größe"]);
    assert_eq!(on().as_deref(), Some("feature/größe"));
    // A branch without a commit is one too.
    git(&desk.owner, &["checkout", "-q", "--orphan", "empty"]);
    assert_eq!(on().as_deref(), Some("empty"));
    git(&desk.owner, &["checkout", "-q", "-f", "main"]);
    git(&desk.owner, &["checkout", "-q", "--detach"]);
    assert_eq!(on(), None);

    let odd = [
        "ref: refs/heads/.invalid",
        "ref: refs/heads/a..b",
        "ref: refs/heads/a.lock",
        "ref: refs/heads/a//b",
        "ref: refs/heads/a b",
        "ref: refs/heads/a\nb",
        "ref: refs/heads/a\u{1b}[2J",
        "ref: refs/heads/",
        "ref: refs/remotes/origin/main",
        "refs/heads/main",
        "",
    ];
    for line in odd {
        fs::write(&head, format!("{line}\n")).unwrap();
        assert_eq!(on(), None, "{line:?}");
    }
    fs::write(&head, [b"ref: refs/heads/".as_slice(), &[0xff]].concat()).unwrap();
    assert_eq!(on(), None);
    // Git goes by the name of a link: this folder stands on `other`.
    git(
        &desk.owner,
        &["update-ref", "refs/heads/other", desk.base.as_str()],
    );
    fs::write(desk.owner.join(".git/next"), "ref: refs/heads/main\n").unwrap();
    fs::remove_file(&head).unwrap();
    symlink("next", &head).unwrap();
    assert_eq!(on(), None);
}

#[test]
fn the_newest_commit_of_that_branch_is_the_one_of_git_or_none() {
    let desk = Desk::new();
    let newest = || {
        let commit = Repository::of(&desk.owner).unwrap().commit;
        commit.map(|commit| commit.as_str().to_owned())
    };
    let head = || Some(git(&desk.owner, &["rev-parse", "HEAD"]).trim().to_owned());
    git(&desk.owner, &["checkout", "-q", "-b", "feature/größe"]);
    assert_eq!(newest(), head());
    git(&desk.owner, &["pack-refs", "--all"]);
    assert!(!desk.owner.join(".git/refs/heads/feature").exists());
    assert_eq!(newest(), head());
    // Another name in there is no text.
    let packed = desk.owner.join(".git/packed-refs");
    let mut lines = format!("{} refs/heads/a", desk.base.as_str()).into_bytes();
    lines.extend(b"\xff\n");
    let rest = fs::read(&packed).unwrap();
    lines.extend(&rest);
    fs::write(&packed, lines).unwrap();
    assert_eq!(newest(), head());
    fs::write(&packed, rest).unwrap();
    // The packed one is older from here on.
    git(
        &desk.owner,
        &["commit", "-q", "--allow-empty", "--message=Newer"],
    );
    assert_eq!(newest(), head());
    git(&desk.owner, &["checkout", "-q", "--orphan", "empty"]);
    assert_eq!(newest(), None);
    // What a link leads to is not read, not even to say so.
    let elsewhere = desk.root().join("elsewhere");
    fs::write(&elsewhere, format!("{}\n", desk.base.as_str())).unwrap();
    let own = desk.owner.join(".git/refs/heads/empty");
    symlink(&elsewhere, &own).unwrap();
    assert_eq!(newest(), None);
    fs::remove_file(&own).unwrap();
    let packed = desk.owner.join(".git/packed-refs");
    fs::write(
        &elsewhere,
        format!("{} refs/heads/empty\n", desk.base.as_str()),
    )
    .unwrap();
    fs::remove_file(&packed).unwrap();
    symlink(&elsewhere, &packed).unwrap();
    assert_eq!(newest(), None);
}

#[test]
fn a_bare_repository_and_packed_branches_work() {
    let desk = Desk::new();
    git(
        &desk.root(),
        &["clone", "-q", "--bare", "owner", "bare.git"],
    );
    let bare = desk.root().join("bare.git");
    git(&bare, &["pack-refs", "--all"]);
    assert_eq!(desk.project.fetch_base(&bare, "main").unwrap(), desk.base);
    let found = Repository::of(&bare).unwrap();
    assert_eq!(found.branch.as_deref(), Some("main"));
    desk.write("b.txt", "b");
    let saved = desk.save();
    desk.project.accept(&bare, &branch(), &saved, None).unwrap();
    git(&bare, &["pack-refs", "--all"]);
    desk.write("c.txt", "c");
    let next = desk.save();
    refused(desk.project.accept(&bare, &branch(), &next, None));
    desk.project
        .accept(&bare, &branch(), &next, Some(&saved))
        .unwrap();
    assert_eq!(
        git(&bare, &["rev-parse", "orchard/task-1-build"]).trim(),
        next.as_str()
    );
    git(&bare, &["fsck", "--strict", "--no-dangling"]);
}

#[test]
fn a_repository_names_its_branches_but_not_those_of_orchard_or_behind_a_link() {
    let desk = Desk::new();
    let owner = desk.root().join("owner");
    git(&owner, &["branch", "packed/one"]);
    git(&owner, &["pack-refs", "--all"]);
    git(&owner, &["branch", "feat/loose"]);
    git(&owner, &["branch", "orchard/task-1-build"]);
    git(&owner, &["branch", "orchard-task-1-build-r12"]);
    git(&owner, &["branch", "orchard-theme"]);
    git(&owner, &["branch", "packed-and-gone"]);
    git(&owner, &["pack-refs", "--all"]);
    git(&owner, &["branch", "-D", "packed-and-gone"]);
    git(&owner, &["branch", "next"]);
    std::os::unix::fs::symlink("next", owner.join(".git/refs/heads/link")).unwrap();
    fs::write(owner.join(".git/refs/heads/half.lock"), "").unwrap();
    let found = Repository::of(&owner).unwrap();
    let all = ["feat/loose", "main", "next", "orchard-theme", "packed/one"];
    assert_eq!(found.branches(10), all);
    assert_eq!(found.branches(2), all[..2]);
}

#[test]
fn a_repository_stored_in_a_form_we_cannot_read_is_refused() {
    let desk = Desk::new();
    let made = Command::new("git")
        .args(["init", "-q", "--ref-format=reftable", "-b", "main"])
        .arg(desk.root().join("table"))
        .status();
    if made.unwrap().success() {
        let table = desk.root().join("table");
        fs::write(table.join("a"), "a").unwrap();
        git(&table, &["add", "."]);
        git(&table, &["commit", "-qm", "a"]);
        git(&table, &["worktree", "add", "-q", "../leaf", "-b", "topic"]);
        for folder in [&table, &desk.root().join("leaf")] {
            assert_eq!(Repository::of(folder).unwrap().branch, None);
        }
        // Whatever its HEAD says, it is not the one that counts.
        fs::write(table.join(".git/HEAD"), "ref: refs/heads/old\n").unwrap();
        assert_eq!(Repository::of(&table).unwrap().branch, None);
        fs::write(table.join(".git/HEAD"), "ref: refs/heads/.invalid\n").unwrap();
        assert!(refused(desk.project.fetch_base(&table, "main")).contains("reftable"));
        refused(desk.project.accept(&table, &branch(), &desk.base, None));
    }
    refused(Repository::of(&desk.root()));
    // Something that never answers must not hold up the Host.
    let pipe = desk.owner.join(".git/packed-refs");
    assert!(
        Command::new("mkfifo")
            .arg(&pipe)
            .status()
            .unwrap()
            .success()
    );
    refused(desk.project.fetch_base(&desk.owner, "main"));
}

#[test]
fn a_save_has_limits_that_grow_with_the_project() {
    let desk = Desk::new();
    let block = "x".repeat(40 * 1024 * 1024);
    for n in 0..6 {
        desk.write(&format!("big/{n}"), &block);
    }
    let why = refused(desk.project.write_save(&desk.folder, &desk.base, ""));
    assert!(why.contains("more than"), "{why}");
    fs::remove_dir_all(desk.folder.join("big")).unwrap();
    assert_eq!(desk.save(), desk.base);
    for n in 0..20_100 {
        fs::create_dir_all(desk.folder.join("many")).unwrap();
        fs::write(desk.folder.join(format!("many/{n}")), "").unwrap();
    }
    let why = refused(desk.project.write_save(&desk.folder, &desk.base, ""));
    assert!(why.contains("files"), "{why}");
}

#[cfg_attr(on_a_mac_too, doc = "Rights of files and closed folders")]
#[test]
fn whatever_is_at_a_path_can_be_removed_without_following_it() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().canonicalize().unwrap();
    let outside = root.join("outside");
    fs::create_dir(&outside).unwrap();
    fs::write(outside.join("file"), "stays").unwrap();
    let mode = |path: &Path, mode| {
        fs::set_permissions(path, fs::Permissions::from_mode(mode)).unwrap();
    };
    mode(&outside, 0o500);
    let place = root.join("place");
    let make: [&dyn Fn(); 5] = [
        &|| {},
        &|| fs::write(&place, "a file").unwrap(),
        &|| symlink(&outside, &place).unwrap(),
        &|| {
            assert!(
                Command::new("mkfifo")
                    .arg(&place)
                    .status()
                    .unwrap()
                    .success()
            )
        },
        &|| {
            fs::create_dir_all(place.join("a/b/c")).unwrap();
            fs::write(place.join("a/b/c/file"), "x").unwrap();
            symlink(&outside, place.join("a/b/link")).unwrap();
            mode(&place.join("a/b/c"), 0o000);
            mode(&place.join("a/b"), 0o500);
            mode(&place, 0o000);
        },
    ];
    for make in make {
        make();
        remove(&place).unwrap();
        assert!(fs::symlink_metadata(&place).is_err());
        assert_eq!(
            fs::read_dir(&root).unwrap().count(),
            1,
            "Something is left over"
        );
    }
    assert_eq!(fs::read_to_string(outside.join("file")).unwrap(), "stays");
    assert_eq!(
        fs::metadata(&outside).unwrap().permissions().mode() & 0o777,
        0o500
    );
    mode(&outside, 0o700);
}

/// A folder that goes to another one needs more rights than one that only gets another name.
#[cfg_attr(on_a_mac_too, doc = "Rights of files and closed folders")]
#[test]
fn a_locked_folder_can_be_moved_elsewhere_as_it_is() {
    for mode in [0o000, 0o500] {
        let desk = Desk::new();
        desk.write("b.txt", "b");
        let set = |path: &Path, mode| {
            fs::set_permissions(path, fs::Permissions::from_mode(mode)).unwrap();
        };
        fs::create_dir(desk.folder.join("deep")).unwrap();
        set(&desk.folder.join("deep"), 0o000);
        set(&desk.folder, mode);
        let keep = desk.root().join("kept/run");
        park(&desk.folder, &keep).unwrap();
        assert!(!desk.folder.exists());
        assert_eq!(fs::read_to_string(keep.join("b.txt")).unwrap(), "b");
        let below = fs::metadata(keep.join("deep")).unwrap().permissions();
        assert_eq!(below.mode() & 0o777, 0, "It changed something below");
    }
}

#[test]
fn a_folder_that_was_moved_away_before_keeps_its_name() {
    let dir = tempfile::tempdir().unwrap();
    let old = dir.path().join(".place.1-0.old");
    remove(&old).unwrap();
    // Nothing can be deleted from here, so that it is left over.
    let lock = |mode| fs::set_permissions(dir.path(), fs::Permissions::from_mode(mode)).unwrap();
    fs::create_dir(&old).unwrap();
    lock(0o500);
    let why = remove(&old).unwrap_err().to_string();
    lock(0o700);
    assert!(why.contains("/.place.1-0.old is left over"), "{why}");
    remove(&old).unwrap();
    assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 0);
}

#[test]
fn a_worker_that_saves_without_end_is_held_up() {
    let desk = Desk::new();
    let dir = desk.root().join("private/project.git");
    let tree = git(&dir, &["rev-parse", &format!("{}^{{tree}}", desk.base)]);
    let mut last = desk.base.clone();
    for _ in 0..200 {
        let made = Command::new("git")
            .arg("--git-dir")
            .arg(&dir)
            .args([
                "commit-tree",
                "-m",
                "Save",
                "-p",
                last.as_str(),
                tree.trim(),
            ])
            .envs([
                ("GIT_AUTHOR_NAME", "Orchard"),
                ("GIT_AUTHOR_EMAIL", "orchard@localhost"),
                ("GIT_COMMITTER_NAME", "Orchard"),
                ("GIT_COMMITTER_EMAIL", "orchard@localhost"),
            ])
            .output()
            .unwrap();
        last = Commit::parse(String::from_utf8(made.stdout).unwrap().trim()).unwrap();
    }
    desk.write("b.txt", "nobody may store this");
    let why = refused(desk.project.write_save(&desk.folder, &last, ""));
    // A refused save leaves nothing on the disk either, or refusing would not help.
    let id = git(&desk.folder, &["hash-object", "b.txt"]);
    let stored = Command::new("git")
        .arg("--git-dir")
        .arg(&dir)
        .args(["cat-file", "-e", id.trim()])
        .output()
        .unwrap();
    assert!(!stored.status.success());
    assert!(why.contains("200 saves"), "{why}");
    // Its edits can still be kept.
    let aside = desk
        .project
        .set_aside(&desk.folder, &last, &phase(), 1)
        .unwrap();
    assert!(aside.kept.is_some());
}

/// With links for all its objects, a repository could show the content of any other one here.
#[test]
fn linked_objects_and_branches_that_name_others_are_refused() {
    let desk = Desk::new();
    let (root, victim) = (desk.root(), desk.owner.join(".git"));
    let own = root.join("own");
    let fresh = || {
        let _ = fs::remove_dir_all(&own);
        git(&root, &["init", "-q", "-b", "main", "own"]);
    };
    fresh();
    for entry in fs::read_dir(victim.join("objects")).unwrap() {
        let entry = entry.unwrap();
        let place = own.join(".git/objects").join(entry.file_name());
        if !place.exists() {
            symlink(entry.path(), place).unwrap();
        }
    }
    let main = own.join(".git/refs/heads/main");
    fs::write(&main, format!("{}\n", desk.base)).unwrap();
    assert!(refused(desk.project.fetch_base(&own, "main")).contains("objects/"));

    fresh();
    let id = desk.base.as_str();
    let loose = format!("objects/{}/{}", &id[..2], &id[2..]);
    fs::create_dir_all(own.join(".git/objects").join(&id[..2])).unwrap();
    symlink(victim.join(&loose), own.join(".git").join(&loose)).unwrap();
    fs::write(&main, format!("{id}\n")).unwrap();
    assert!(refused(desk.project.fetch_base(&own, "main")).contains("objects/"));

    for text in [
        "ref: refs/heads/other\n",
        "ref: ../../owner/.git/refs/heads/main\n",
        "x\n",
        "",
    ] {
        fresh();
        fs::write(&main, text).unwrap();
        assert!(refused(desk.project.fetch_base(&own, "main")).contains("refs/heads/main"));
    }
}

#[cfg_attr(on_a_mac_too, doc = "Links on its disk")]
#[test]
fn a_link_anywhere_in_the_owners_git_folder_is_refused() {
    let desk = Desk::new();
    let other = desk.root().join("other");
    git(
        &desk.root(),
        &["clone", "-q", "--no-local", "owner", "other"],
    );
    let there = other.join(".git");
    let own = desk.owner.join(".git");
    fs::create_dir_all(there.join("objects/info/commit-graphs")).unwrap();
    git(&desk.owner, &["worktree", "add", "-qb", "side", "../side"]);
    let made = [
        ("refs/heads/sibling", "refs/heads/main"),
        ("refs/tags/deep/er/tag", "refs/heads/main"),
        ("refs/remotes", "refs/heads"),
        ("objects/info/commit-graphs", "objects/info/commit-graphs"),
        ("objects/pack/deep/er", "objects/pack"),
        ("worktrees/x/HEAD", "HEAD"),
        ("worktrees/y", "refs"),
    ];
    for (name, target) in made {
        let link = own.join(name);
        let above = link.parent().unwrap();
        let first_new = above.ancestors().take_while(|path| !path.exists()).last();
        let first_new = first_new.map_or(link.clone(), Path::to_owned);
        fs::create_dir_all(above).unwrap();
        symlink(there.join(target), &link).unwrap();
        let why = refused(desk.project.fetch_base(&desk.owner, "main"));
        assert!(why.starts_with(name), "{name}: {why}");
        if first_new == link {
            fs::remove_file(&link).unwrap();
        } else {
            fs::remove_dir_all(&first_new).unwrap();
        }
    }
    // Nothing of an ordinary repository stands in the way, with a worktree beside it.
    let pipe = Command::new("mkfifo")
        .arg(own.join("worktrees/side/ipc"))
        .status();
    assert!(pipe.unwrap().success());
    git(&desk.owner, &["branch", "a/deep/er/branch"]);
    git(&desk.owner, &["tag", "v1"]);
    git(
        &desk.owner,
        &["commit-graph", "write", "--reachable", "--split"],
    );
    desk.project.fetch_base(&desk.owner, "main").unwrap();
}

#[cfg_attr(on_a_mac_too, doc = "One name in two spellings")]
#[test]
fn a_file_that_git_leaves_out_is_named() {
    let desk = Desk::new();
    // With a letter nobody sees. A Mac takes this for git's own folder, so no save may hold it,
    // also not one made on Linux.
    let odd = ".g\u{200c}it/x";
    desk.write(odd, "x");
    desk.write("b.txt", "b");
    let written = desk
        .project
        .write_save(&desk.folder, &desk.base, "")
        .unwrap();
    assert_eq!(written.left_out.other, [(odd.to_owned(), Reason::NotAFile)]);
    assert_eq!(desk.text(&written.commit, "b.txt"), "b");
    refused(desk.project.discard(&desk.folder, &written.commit));
}

/// Not a test. The Host in the next one, which finds another git.
#[test]
#[ignore = "started by the next one"]
fn old_git_role() {
    let Ok(dir) = std::env::var("OLD_GIT_ROLE") else {
        return;
    };
    let dir = Path::new(&dir);
    let why = refused(Project::open(dir));
    assert!(!dir.parent().unwrap().exists(), "It made a folder");
    assert!(why.contains("this is \"git version 2.39.5\""), "{why}");
}

/// It would save other bytes than a worker wrote, and say nothing.
#[test]
fn a_git_that_is_too_old_is_refused_before_it_does_anything() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().canonicalize().unwrap();
    let old = root.join("git");
    write_program(&old, "#!/bin/sh\necho git version 2.39.5\n");
    let output = Command::new(std::env::current_exe().unwrap())
        .args(["old_git_role", "--exact", "--ignored"])
        .env("OLD_GIT_ROLE", root.join("projects/one.git"))
        .env("PATH", &root)
        .output()
        .unwrap();
    let said = String::from_utf8_lossy(&output.stdout);
    assert!(output.status.success(), "{said}");
    assert!(said.contains("1 passed"), "{said}");
}

#[cfg_attr(on_a_mac_too, doc = "Whether a process still runs")]
#[test]
fn what_a_crash_left_in_the_copy_goes_at_the_next_start() {
    let desk = Desk::new();
    let bare = desk.root().join("private/project.git");
    let mut other = Command::new("/bin/sleep").arg("60").spawn().unwrap();
    let theirs = bare.join(format!("orchard-stage-{}-0", other.id()));
    let dead = ["stage", "merge"].map(|kind| bare.join(format!("orchard-{kind}-99999999-0")));
    fs::create_dir(&theirs).unwrap();
    dead.iter().for_each(|dead| fs::create_dir(dead).unwrap());
    Project::open(&bare).unwrap();
    assert!(theirs.exists() && !dead.iter().any(|dead| dead.exists()));
    other.kill().unwrap();
    other.wait().unwrap();
}

/// Such a lock says that a git is at work, and nobody else takes it away.
#[test]
fn what_a_killed_git_held_is_let_go_and_nothing_else() {
    let desk = Desk::new();
    let bare = desk.root().join("private/project.git");
    desk.write("b.txt", "not saved\n");
    let (phase, run) = (Name::new("p4").unwrap(), 1);
    let set_aside = || {
        desk.project
            .set_aside(&desk.folder, &desk.base, &phase, run)
    };

    let held = [
        "refs/orchard/aside/p4/1.lock",
        "config.lock",
        "packed-refs.lock",
        "shallow.lock",
    ];
    fs::create_dir_all(bare.join("refs/orchard/aside/p4")).unwrap();
    for lock in held {
        fs::write(bare.join(lock), "half").unwrap();
    }
    // Neither is what a git leaves. What is behind the link is not in this copy.
    let other = desk.root().join("other");
    fs::create_dir_all(bare.join("refs/orchard/folder.lock")).unwrap();
    fs::create_dir(&other).unwrap();
    fs::write(other.join("1.lock"), "").unwrap();
    symlink(&other, bare.join("refs/orchard/linked")).unwrap();
    symlink(other.join("1.lock"), bare.join("linked.lock")).unwrap();
    let refs = git(&bare, &["for-each-ref"]);

    assert!(set_aside().is_err() && Project::open(&bare).is_err());
    assert_eq!(sweep_locks(&bare), held.len());
    for stays in ["refs/orchard/folder.lock", "refs/orchard/linked/1.lock"] {
        assert!(bare.join(stays).exists(), "{stays}");
    }
    assert!(bare.join("linked.lock").is_symlink());
    assert_eq!(git(&bare, &["for-each-ref"]), refs);
    Project::open(&bare).unwrap();
    let kept = set_aside().unwrap().kept.unwrap();
    assert_eq!(desk.text(&kept.commit, "b.txt"), "not saved\n");

    fs::write(bare.join("config.lock"), "").unwrap();
    symlink(&bare, desk.root().join("linked.git")).unwrap();
    assert_eq!(sweep_locks(&desk.root().join("linked.git")), 0);
}

#[test]
fn work_is_there_also_after_a_squash() {
    let desk = Desk::new();
    let project = &desk.project;
    desk.write("b.txt", "mine\n");
    let work = desk.save();
    let there = |files: &[(&str, &str)]| {
        for (name, text) in files {
            fs::write(desk.owner.join(name), text).unwrap();
        }
        git(&desk.owner, &["add", "-A"]);
        git(&desk.owner, &["commit", "-qm", "On GitHub"]);
        project.fetch_base(&desk.owner, "main").unwrap()
    };
    let other = there(&[("c.txt", "theirs\n")]);
    assert!(!project.has_the_work(LONG, &other, &work).unwrap());
    let half = there(&[("b.txt", "other\n")]);
    assert!(!project.has_the_work(LONG, &half, &work).unwrap());
    let squashed = there(&[("b.txt", "mine\n")]);
    assert!(project.has_the_work(LONG, &squashed, &work).unwrap());
}

const LONG: Duration = Duration::from_secs(60);

/// What an agent wrote says how to merge, and a program of that name is set up as well. Neither
/// counts, and nothing that git writes for the answer stays.
#[cfg_attr(on_a_mac_too, doc = "It has its own git")]
#[test]
fn files_that_do_not_fit_together_are_named_and_no_program_runs_for_it() {
    let desk = Desk::with(|owner| {
        fs::write(owner.join("b.txt"), "base\n").unwrap();
        fs::write(owner.join("way"), "base\n").unwrap();
    });
    let project = &desk.project;
    desk.write(".gitattributes", "* merge=evil filter=evil diff=evil\n");
    desk.write("b.txt", "mine\n");
    desk.write("c.txt", "mine\n");
    fs::remove_file(desk.folder.join("way")).unwrap();
    desk.write("way/in.txt", "mine\n");
    let work = desk.save();
    let there = |files: &[(&str, &str)]| {
        for (name, text) in files {
            fs::write(desk.owner.join(name), text).unwrap();
        }
        git(&desk.owner, &["add", "-A"]);
        git(&desk.owner, &["commit", "-qm", "On GitHub"]);
        project.fetch_base(&desk.owner, "main").unwrap()
    };
    let fits = there(&[("d.txt", "theirs\n")]);
    let apart = there(&[("b.txt", "theirs\n"), ("way", "theirs\n")]);

    let bare = desk.root().join("private/project.git");
    let marker = desk.marker();
    booby_trap(&bare, &marker);
    let config = bare.join("config");
    let driver = format!("touch '{}'; false", marker.display());
    for (key, value) in [("merge.evil.driver", &*driver), ("merge.default", "evil")] {
        let file = config.to_str().unwrap();
        git(Path::new("/"), &["config", "--file", file, key, value]);
    }
    // First prove that the trap works when git is used the ordinary way.
    let from = format!("--merge-base={}", desk.base);
    let ordinary = Command::new("git")
        .args(["merge-tree", "--write-tree", &from])
        .args([apart.as_str(), work.as_str()])
        .env("GIT_DIR", &bare)
        .env("GIT_ATTR_SOURCE", work.as_str())
        .output()
        .unwrap();
    assert!(marker.exists(), "The trap does not work: {ordinary:?}");
    fs::remove_file(&marker).unwrap();
    // That is only about names from the project. `merge.default` needs none.
    git(
        Path::new("/"),
        &[
            "config",
            "--file",
            config.to_str().unwrap(),
            "--unset",
            "merge.default",
        ],
    );

    let objects = || {
        let all = git(&bare, &["count-objects", "-v"]);
        let kept = fs::read_dir(&bare).unwrap().count();
        (all, kept)
    };
    let before = objects();
    let conflicts = |there| {
        project
            .conflicts(LONG, Some(&desk.base), there, &work)
            .unwrap()
    };
    assert!(conflicts(&fits).is_empty());
    assert_eq!(conflicts(&apart), ["b.txt", "way"]);
    assert!(!project.has_the_work(LONG, &apart, &work).unwrap());
    assert!(!marker.exists());
    assert_eq!(objects(), before, "what git wrote for it is gone");

    // Nobody waits for it without end.
    let none = Duration::ZERO;
    assert!(
        project
            .conflicts(none, Some(&desk.base), &apart, &work)
            .is_err()
    );
    // An answer that git could not give does not look as if all were well.
    let nowhere = Commit::parse(&"1".repeat(40)).unwrap();
    let failed = project.conflicts(LONG, Some(&desk.base), &nowhere, &work);
    assert!(failed.unwrap_err().to_string().starts_with("git: "));
    assert_eq!(objects(), before);
}

fn began<'a>((start, files): (&'a Commit, &'a Commit), sent: &'a [Sent]) -> WorkSoFar<'a> {
    WorkSoFar {
        start,
        files,
        sent,
        on_merged: false,
    }
}

/// A squash makes another commit of the change below. What stands on it still brings only its own.
#[test]
fn a_change_on_a_squashed_one_goes_on_with_its_own_part() {
    let desk = Desk::with(|owner| fs::write(owner.join("b.txt"), "a\nb\nc\n").unwrap());
    let project = &desk.project;
    desk.write("b.txt", "a\nbelow\nc\n");
    let below = desk.save();
    desk.write("b.txt", "a\nabove\nc\n");
    let above = desk.save();
    // It was repaired since, and somebody else changed a file too.
    fs::write(desk.owner.join("b.txt"), "a\nbelow\nc\nrepaired\n").unwrap();
    fs::write(desk.owner.join("c.txt"), "theirs\n").unwrap();
    git(&desk.owner, &["add", "-A"]);
    git(&desk.owner, &["commit", "-qm", "Squashed"]);
    let newer = project.fetch_base(&desk.owner, "main").unwrap();

    assert_eq!(
        project.conflicts(LONG, None, &newer, &above).unwrap(),
        ["b.txt"],
        "git alone cannot tell"
    );
    let open = began((&below, &above), &[]);
    let why = refused(project.join(LONG, open, &newer, "Newest"));
    assert!(why.contains("does not have the commit"), "{why}");
    let on_merged = WorkSoFar {
        on_merged: true,
        ..open
    };
    let would = project.would_join(LONG, on_merged, &newer).unwrap();
    assert!(would.conflicts.is_empty(), "{would:?}");
    let joined = project.join(LONG, on_merged, &newer, "Newest").unwrap();
    let joined = joined.unwrap();
    assert!(joined.conflicts.is_empty(), "{joined:?}");
    let bare = desk.root().join("private/project.git");
    let show = |file: &str| git(&bare, &["show", &format!("{}:{file}", joined.commit)]);
    assert_eq!(show("b.txt"), "a\nabove\nc\nrepaired\n");
    assert_eq!(show("c.txt"), "theirs\n");
}

/// The next worker gets both sides of what does not fit. Only marks that Orchard made hold a result
/// back, and not other lines that look the same.
#[cfg_attr(on_a_mac_too, doc = "It has its own git")]
#[test]
fn a_newer_base_comes_into_the_work_with_both_sides_of_a_conflict() {
    let looks = "<<<<<<< mine\n=======\n>>>>>>> 1234567\n";
    let desk = Desk::with(|owner| {
        for name in ["b.txt", "gone.txt"] {
            fs::write(owner.join(name), "base\n").unwrap();
        }
        fs::write(owner.join("looks.txt"), looks).unwrap();
    });
    let project = &desk.project;
    let there = |name: &str, text: &str| {
        fs::write(desk.owner.join(name), text).unwrap();
        git(&desk.owner, &["add", "-A"]);
        git(&desk.owner, &["commit", "-qm", "On GitHub"]);
        project.fetch_base(&desk.owner, "main").unwrap()
    };
    let join = |work: &Commit, newer: &Commit| {
        project.join(LONG, began((&desk.base, work), &[]), newer, "Newest main")
    };
    let bare = desk.root().join("private/project.git");
    let show = |what: &str| git(&bare, &["show", what]);
    let would = |work: &Commit, newer: &Commit| {
        let would = project.would_join(LONG, began((&desk.base, work), &[]), newer);
        let would = would.unwrap();
        (would.commits, would.conflicts)
    };

    let fits = there("c.txt", "theirs\n");
    // Without any work of its own there is nothing to bring together.
    let only = join(&desk.base, &fits).unwrap().unwrap();
    assert_eq!((only.commit, only.conflicts.len()), (fits.clone(), 0));
    assert_eq!(would(&desk.base, &fits), (1, vec![]));

    desk.write("b.txt", "mine\n");
    fs::remove_file(desk.folder.join("gone.txt")).unwrap();
    let work = desk.save();
    assert_eq!(join(&work, &desk.base).unwrap(), None);
    assert_eq!(would(&work, &desk.base), (0, vec![]));
    assert_eq!(would(&work, &fits), (1, vec![]));
    let both = join(&work, &fits).unwrap().unwrap();
    assert!(both.conflicts.is_empty());
    let parents = git(&bare, &["show", "-s", "--format=%P", both.commit.as_str()]);
    assert_eq!(parents.trim(), format!("{work} {fits}"));
    assert_eq!(show(&format!("{}:c.txt", both.commit)), "theirs\n");
    assert_eq!(show(&format!("{}:b.txt", both.commit)), "mine\n");
    assert_eq!(join(&both.commit, &fits).unwrap(), None);

    there("gone.txt", "theirs\n");
    let apart = there("b.txt", "theirs\n");
    let into = both.commit;
    let said = would(&into, &apart);
    let both = join(&into, &apart).unwrap().unwrap();
    let does = (2, both.conflicts.clone());
    assert_eq!(said, does, "what it says is what happens");
    assert_eq!(both.conflicts, ["b.txt", "gone.txt"]);
    let sides = show(&format!("{}:b.txt", both.commit));
    assert!(sides.contains("mine\n=======\ntheirs\n>>>>>>> "), "{sides}");
    assert!(sides.contains(apart.as_str()), "{sides}");
    let left =
        |of: &Commit, joined: &Apart| project.unsolved(of, std::slice::from_ref(joined)).unwrap();
    let joined = Apart {
        work: into.clone(),
        newer: apart.clone(),
        conflicts: both.conflicts.clone(),
        settled: false,
    };
    assert_eq!(left(&both.commit, &joined), ["b.txt"]);
    let another = Apart {
        work: work.clone(),
        newer: fits.clone(),
        conflicts: vec![],
        settled: false,
    };
    assert!(left(&both.commit, &another).is_empty());
    // One half of them left is still too much.
    let half = sides.replace("=======\ntheirs\n", "");
    let folder = desk.root().join("work/next");
    project.copy(&both.commit, &folder).unwrap();
    let save = |text: &str| {
        fs::write(folder.join("b.txt"), text).unwrap();
        project.write_save(&folder, &both.commit, "Save").unwrap()
    };
    assert_eq!(left(&save(&half).commit, &joined), ["b.txt"]);
    assert!(left(&save("both\n").commit, &joined).is_empty());
    // The line in the middle names no commit. It counts until a result was handed in, and only
    // where neither side had one.
    assert_eq!(left(&save("mine\n=======\n").commit, &joined), ["b.txt"]);
    assert_eq!(left(&save(looks).commit, &joined), ["b.txt"]);
    let settled = Apart {
        settled: true,
        ..joined
    };
    assert!(left(&save(looks).commit, &settled).is_empty());

    // Git gives a file another name if the other side has a folder there.
    fs::create_dir(desk.owner.join("place")).unwrap();
    let folder_there = there("place/x.txt", "theirs\n");
    let work = save("both\n").commit;
    fs::write(folder.join("place"), "mine\n").unwrap();
    let work = project.write_save(&folder, &work, "Save").unwrap().commit;
    let both = join(&work, &folder_there).unwrap().unwrap();
    assert_eq!(both.conflicts, ["place"], "as the project calls it");
    let joined = Apart {
        work: work.clone(),
        newer: folder_there.clone(),
        conflicts: both.conflicts,
        settled: false,
    };
    assert_eq!(left(&both.commit, &joined), [format!("place~{work}")]);
    assert_eq!(show(&format!("{}:place~{work}", both.commit)), "mine\n");

    let from = began((&desk.base, &into), &[]);
    let slow = project.join(Duration::ZERO, from, &folder_there, "");
    assert!(slow.is_err());
    git(&desk.owner, &["checkout", "-q", "--orphan", "other"]);
    git(&desk.owner, &["commit", "-qm", "Another history"]);
    let other = project.fetch_base(&desk.owner, "other").unwrap();
    let why = refused(join(&work, &other));
    assert!(why.contains("rewrote its history"), "{why}");
    // The base branch goes back behind the start. The work has all of that, and began elsewhere.
    let back = project.join(LONG, began((&fits, &into), &[]), &desk.base, "");
    let why = refused(back);
    assert!(
        why.contains("does not have the commit that this work began at"),
        "{why}"
    );
}

/// What was merged and taken out again is said, if the next commit would not bring it. What was
/// out already where the work goes on from, and what the task took out itself, is not.
#[test]
fn work_that_was_taken_out_again_is_told_from_what_was_out_before() {
    let desk = Desk::with(|owner| {
        fs::write(owner.join("theirs.txt"), "base\n").unwrap();
        fs::write(owner.join("three.txt"), "a\nb\nc\nd\ne\nf\n").unwrap();
    });
    let project = &desk.project;
    let bare = desk.root().join("private/project.git");
    let there = |does: &dyn Fn()| {
        does();
        git(&desk.owner, &["add", "-A"]);
        git(&desk.owner, &["commit", "-qm", "On GitHub"]);
        project.fetch_base(&desk.owner, "main").unwrap()
    };
    let merges = |commit: &Commit| {
        let from = ["fetch", "-q", bare.to_str().unwrap(), commit.as_str()];
        git(&desk.owner, &from);
        let merge = ["merge", "-q", "--no-ff", "-m", "It", "FETCH_HEAD"];
        git(&desk.owner, &merge);
        project.fetch_base(&desk.owner, "main").unwrap()
    };
    let removes = |name: &str| there(&|| fs::remove_file(desk.owner.join(name)).unwrap());
    desk.write("one.txt", "mine\n");
    desk.write("two.txt", "mine\n");
    desk.write("three.txt", "a\nb\nc\nMine\nd\ne\nf\n");
    let first = desk.save();
    let sent = |began: &Commit, commit: &Commit| Sent {
        began: began.clone(),
        commit: commit.clone(),
        merged_as: None,
    };
    let sevens = [sent(&desk.base, &first)];
    let gone = |sent: &[Sent], there: &Commit, start: &Commit| {
        let gone = project.taken_back(LONG, sent, there, (start, start));
        let gone = gone.unwrap();
        assert!(!gone.unsure, "{gone:?}");
        gone.files
    };

    // One file is out when the base comes in. Later another one goes, and a line of a third.
    merges(&first);
    let start = removes("one.txt");
    assert!(gone(&sevens, &start, &start).is_empty());
    let newer = removes("two.txt");
    assert_eq!(gone(&sevens, &newer, &start), ["two.txt"]);
    let third = desk.owner.join("three.txt");
    let newer = there(&|| fs::write(&third, "a\nb\nc\nd\ne\nf\n").unwrap());
    assert_eq!(gone(&sevens, &newer, &start), ["three.txt", "two.txt"]);
    // What the task itself took out later is not missed.
    let folder = desk.root().join("work/next");
    project.copy(&start, &folder).unwrap();
    fs::remove_file(folder.join("two.txt")).unwrap();
    fs::write(folder.join("more.txt"), "more\n").unwrap();
    let second = project.write_save(&folder, &start, "Save").unwrap().commit;
    let both = [sent(&start, &second), sevens[0].clone()];
    assert_eq!(gone(&both, &newer, &start), ["three.txt"]);

    // The newest one is there too, and only the older one is taken back.
    let there_too = merges(&second);
    let reached = project.taken_back(LONG, &both, &there_too, (&second, &start));
    assert_eq!(reached.unwrap().files, ["three.txt"]);
    // Others can do what they like with their own files.
    let others = there(&|| fs::write(desk.owner.join("theirs.txt"), "new\n").unwrap());
    assert_eq!(gone(&both, &others, &start), ["three.txt"]);

    // Bringing it in takes the same out of the work. Git finds no conflict in that.
    let joined = project.join(LONG, began((&start, &second), &both), &others, "Newest");
    let joined = joined.unwrap().unwrap();
    assert_eq!((joined.commit, joined.conflicts.len()), (others, 0));
    assert_eq!(joined.taken_back, ["three.txt"]);
    fs::write(folder.join("more.txt"), "more and more\n").unwrap();
    let open = project.write_save(&folder, &start, "Save").unwrap().commit;
    let would = project.would_join(LONG, began((&start, &open), &sevens), &newer);
    assert_eq!(would.unwrap().taken_back, ["three.txt"]);
    let joined = project.join(LONG, began((&start, &open), &sevens), &newer, "Newest");
    let joined = joined.unwrap().unwrap();
    assert!(joined.conflicts.is_empty(), "{joined:?}");
    assert_eq!(joined.taken_back, ["three.txt"]);
}

/// GitHub gets one commit on top of where the task started, and knows of no save before it.
#[test]
fn an_earlier_save_that_was_merged_conflicts_with_a_later_one() {
    let desk = Desk::new();
    let project = &desk.project;
    desk.write("b.txt", "first\n");
    let first = desk.save();
    desk.write("b.txt", "second\n");
    let second = project.write_save(&desk.folder, &first, "Save");
    let second = second.unwrap().commit;
    let bare = desk.root().join("private/project.git");
    let fetch = ["fetch", "-q", bare.to_str().unwrap(), first.as_str()];
    git(&desk.owner, &fetch);
    git(&desk.owner, &["merge", "-q", "--ff-only", "FETCH_HEAD"]);
    let there = project.fetch_base(&desk.owner, "main").unwrap();
    assert_eq!(there, first);
    let conflicts = project.conflicts(LONG, Some(&desk.base), &there, &second);
    assert_eq!(conflicts.unwrap(), ["b.txt"]);
}

#[cfg_attr(on_a_mac_too, doc = "It has its own git")]
#[test]
fn a_program_that_is_gone_is_not_one_that_can_run() {
    let desk = Desk::new();
    let first = desk.save();
    fs::create_dir_all(desk.folder.join(".github/workflows")).unwrap();
    desk.write(".github/workflows/old.yml", "a\n");
    let with_old = desk.save();
    fs::remove_file(desk.folder.join(".github/workflows/old.yml")).unwrap();
    fs::create_dir_all(desk.folder.join(".github/workflows")).unwrap();
    desk.write(".github/workflows/new.yml", "b\n");
    let with_new = desk.save();
    let programs = |from, to| {
        let all = desk.project.programs(from, to).unwrap();
        (all.run, all.removed)
    };
    let [old, new] = ["old", "new"].map(|name| vec![format!(".github/workflows/{name}.yml")]);
    assert_eq!(programs(&first, &with_old), (old.clone(), vec![]));
    assert_eq!(programs(&with_old, &with_new), (new, old));
}

#[cfg_attr(on_a_mac_too, doc = "It has its own git")]
#[test]
fn an_author_is_only_who_the_owner_says() {
    let desk = Desk::new();
    let own = desk.owner.join(".git");
    let home = desk.root().join("home");
    fs::create_dir(&home).unwrap();
    // Apple's shim for git would note this home in the cache of whoever runs this test. A toolbox
    // has the real git before it.
    let path = std::env::var("PATH").unwrap();
    let env = [
        ("HOME".to_owned(), home.display().to_string()),
        (
            "PATH".to_owned(),
            Toolbox::new(&path, &std::env::home_dir().unwrap()).path,
        ),
    ];
    assert!(refused(author(&own, &env)).contains("Set user.name"));
    fs::write(home.join(".gitconfig"), "[user\n").unwrap();
    let broken = refused(author(&own, &env));
    assert!(broken.contains("bad config"), "{broken}");
    let work = home.join("work");
    fs::write(&work, "[user]\nemail = kim@work.example\n").unwrap();
    let real = own.canonicalize().unwrap();
    let settings = format!(
        "[user]\nname = Kim\nemail = kim@example.com\n[includeIf \"gitdir:{}\"]\npath = {}\n",
        real.display(),
        work.display()
    );
    fs::write(home.join(".gitconfig"), settings).unwrap();
    // Many people have another address for the folders of their work.
    assert_eq!(author(&own, &env).unwrap(), "Kim <kim@work.example>");
}

#[test]
fn a_file_that_can_be_run_now_is_named_also_if_nobody_can_read_it() {
    let desk = Desk::with(|owner| {
        fs::write(owner.join("bin"), "a\0b").unwrap();
        fs::write(owner.join("run"), "a\0b").unwrap();
        let runs = fs::Permissions::from_mode(0o755);
        fs::set_permissions(owner.join("run"), runs).unwrap();
    });
    let mode = |name: &str, mode| {
        let to = fs::Permissions::from_mode(mode);
        fs::set_permissions(desk.folder.join(name), to).unwrap();
    };
    mode("bin", 0o755);
    mode("run", 0o644);
    desk.write("new", "a\0b");
    mode("new", 0o755);
    desk.write("plain", "x\n");
    symlink("plain", desk.folder.join("way")).unwrap();
    let changes = desk.project.changes(&desk.base, &desk.save()).unwrap();
    let said = changes.files.iter().map(|one| (&*one.path, one.becomes));
    assert_eq!(
        said.collect::<Vec<_>>(),
        [
            ("bin", Some(Becomes::Program)),
            ("new", Some(Becomes::Program)),
            ("plain", None),
            ("run", Some(Becomes::Ordinary)),
            ("way", Some(Becomes::Link)),
        ]
    );
    assert_eq!(changes.files[0].patch, None);
}

/// A folder in place of GitHub, and a script in place of `gh`. Nothing leaves this computer.
struct There {
    desk: Desk,
    /// The repository there.
    git: PathBuf,
    one: Request,
}

impl There {
    fn new() -> Self {
        let desk = Desk::new();
        let git_dir = desk.root().join("there/github.com/tide/timer.git");
        fs::create_dir_all(git_dir.parent().unwrap()).unwrap();
        let (from, to) = (desk.owner.to_str().unwrap(), git_dir.to_str().unwrap());
        git(&desk.owner, &["clone", "--quiet", "--bare", from, to]);
        desk.write("b.txt", "mine\n");
        let commit = desk.project.commit_to_send(&one_commit(&desk)).unwrap();
        let place = Upstream::at("github.com", "tide/timer", "main").unwrap();
        let there = Self {
            one: Request {
                place: place.stand_in(&desk.root().join("there")),
                sign_in: SignIn {
                    program: desk.root().join("gh"),
                    env: vec![],
                },
                branch: "orchard/t1-alarms".into(),
                commit,
                title: "Alarms".into(),
                text: "They \"ring\".\n".into(),
                draft: false,
                onto: None,
            },
            git: git_dir,
            desk,
        };
        fs::write(there.path("all"), "[]").unwrap();
        fs::write(there.path("instead"), "").unwrap();
        there.gh("");
        there
    }

    fn path(&self, name: &str) -> PathBuf {
        self.desk.root().join(name)
    }

    /// Lists what is in `all` to whoever asks for this branch and also for closed ones, and opens
    /// number 7. `then` is what it does after that. `parts-9` has the commits of number 9.
    fn gh(&self, then: &str) {
        let opened = format!(
            r#"{{"number":7,"title":"Alarms","body":"They \"ring\".\r\n","user":{{"login":"kim"}},"state":"open","merged_at":null,"head":{{"sha":"{}","repo":{{"full_name":"tide/timer"}}}},"base":{{"ref":"main"}}}}"#,
            self.one.commit
        );
        let script = format!(
            "#!/bin/sh\ncd '{}'\necho \"$*\" >> asked\ncase \"$*\" in\n\
             *POST*) cat > posted; printf '%s' '[{opened}]' > all; {then}\nprintf '%s' '{opened}';;\n\
             *'GET user') [ ! -e app ] || {{ echo 'gh: Resource not accessible (HTTP 403)' >&2; exit 1; }}\n\
             echo '{{\"login\":\"kim\"}}';;\n\
             */commits*) n=${{6%/commits}}; cat parts-${{n##*/}};;\n\
             *pulls/7) . ./instead; cat one;;\n\
             *state=all*head=tide:orchard/t1-alarms*) [ ! -e away ] || exit 1; cat all;;\n\
             *) echo '[]';;\nesac\n",
            self.desk.root().display()
        );
        write_program(&self.path("gh"), &script);
    }

    /// What the repository there does with a push.
    fn hook(&self, name: &str, then: &str) {
        let hook = self.git.join("hooks").join(name);
        fs::create_dir_all(hook.parent().unwrap()).unwrap();
        write_program(&hook, &format!("#!/bin/sh\n{then}\n"));
    }

    fn send(&self) -> Result<Opened, orchard_runner::Half> {
        self.send_after(Got::NOTHING)
    }

    fn send_after(&self, got: Got) -> Result<Opened, orchard_runner::Half> {
        match self.desk.project.bring(&self.one, got, || Ok(()))? {
            Some(opened) => Ok(opened),
            None => (self.desk.project).ask_for(&self.one, got, || Ok(())),
        }
    }

    fn branches(&self) -> String {
        let format = "--format=%(refname:short) %(objectname)";
        git(&self.git, &["for-each-ref", format])
    }

    fn posts(&self) -> usize {
        let asked = fs::read_to_string(self.path("asked")).unwrap();
        asked.matches("POST").count()
    }
}

fn one_commit(desk: &Desk) -> OneCommit {
    OneCommit {
        parent: desk.base.clone(),
        joined: None,
        files: desk.save(),
        author: "Kim <kim@example.com>".into(),
        at: 1_700_000_000,
        title: "Alarms".into(),
        credit: "Made with Orchard by Codex".into(),
    }
}

#[cfg_attr(on_a_mac_too, doc = "It has its own git")]
#[test]
fn one_commit_one_branch_and_one_pull_request_however_often_it_is_asked_for() {
    let there = There::new();
    let main = there.branches();
    let again = there.desk.project.commit_to_send(&one_commit(&there.desk));
    assert_eq!(again.unwrap(), there.one.commit);
    // Git leaves the comma out of such a name, and the owner agreed to all of it.
    let mut other = one_commit(&there.desk);
    other.author = "Kim, <kim@example.com>".into();
    let said = there.desk.project.commit_to_send(&other).unwrap_err();
    assert!(said.to_string().contains("another commit"), "{said}");
    assert_eq!(there.send(), Ok(created(7)));
    assert_eq!(there.send(), Ok(ours(7)));
    assert_eq!(there.posts(), 1);
    let added = format!("{main}orchard/t1-alarms {}\n", there.one.commit);
    assert_eq!(there.branches(), added);

    let format = "--format=%an <%ae> %at%n%cn <%ce> %ct%n%P%n%B";
    let said = git(&there.git, &["log", "-1", format, "orchard/t1-alarms"]);
    let who = "Kim <kim@example.com> 1700000000";
    let base = &there.desk.base;
    let wanted = format!("{who}\n{who}\n{base}\nAlarms\n\nMade with Orchard by Codex\n");
    assert_eq!(said.trim_end(), wanted.trim_end());
    let files = git(&there.git, &["show", "orchard/t1-alarms:b.txt"]);
    assert_eq!(files, "mine\n");

    let posted = fs::read_to_string(there.path("posted")).unwrap();
    let posted: serde_json::Value = serde_json::from_str(&posted).unwrap();
    let wanted = serde_json::json!({
        "title": "Alarms", "body": "They \"ring\".\n", "head": "orchard/t1-alarms", "base": "main",
    });
    assert_eq!(posted, wanted);
    let asked = fs::read_to_string(there.path("asked")).unwrap();
    assert!(
        !asked.contains("ring"),
        "The text is in no list of processes"
    );
}

#[test]
fn a_lost_answer_is_looked_for() {
    let there = There::new();
    // It was opened, and nobody heard of it.
    there.gh("exit 1");
    assert_eq!(there.send(), Ok(ours(7)));
    assert_eq!(there.posts(), 1);

    // It was not opened. The commit is there, and the next try goes on from it.
    let there = There::new();
    there.gh("echo '[]' > all; echo 'gh: Bad (HTTP 502)' >&2; exit 1");
    let half = there.send().unwrap_err();
    assert_eq!(half.got, got(Known::Yes, Known::Maybe));
    assert!(half.why.contains("HTTP 502"), "{half:?}");
    // It can still arrive, so an empty look says nothing before some time has passed.
    let look = |settled| there.desk.project.look(&there.one, half.got, settled);
    assert_eq!(look(false).unwrap().got, half.got);
    let none = got(Known::Yes, Known::No);
    assert_eq!(look(true).unwrap().got, none);
    let before = there.branches();
    there.gh("");
    assert_eq!(there.send_after(half.got), Ok(created(7)));
    assert_eq!(there.branches(), before);

    // Nobody can be asked any more, so nobody knows.
    let there = There::new();
    there.gh("touch away; exit 1");
    let half = there.send().unwrap_err();
    assert_eq!(half.got, got(Known::Yes, Known::Maybe));
    let still = there.send_after(half.got).unwrap_err();
    assert_eq!(still.got, half.got, "nothing new is known");

    // The same for the branch.
    let there = There::new();
    let away = there.path("away.git");
    let then = format!("mv '{}' '{}'\nexit 1", there.git.display(), away.display());
    there.hook("pre-receive", &then);
    let half = there.send().unwrap_err();
    assert_eq!(half.got, got(Known::Maybe, Known::No), "{half:?}");
}

#[test]
fn a_draft_is_asked_for_in_words_that_github_knows() {
    let mut there = There::new();
    there.one.draft = true;
    // It says what is there, and not what was asked for.
    assert_eq!(there.send(), Ok(created(7)));
    let all = fs::read_to_string(there.path("all")).unwrap();
    let as_draft = all.replace(r#""number":7"#, r#""number":7,"draft":true"#);
    fs::write(there.path("all"), as_draft).unwrap();
    let draft = Opened {
        draft: true,
        ..ours(7)
    };
    assert_eq!(there.send(), Ok(draft));
    let posted: serde_json::Value =
        serde_json::from_slice(&fs::read(there.path("posted")).unwrap()).unwrap();
    assert_eq!(posted["draft"], true);
}

/// Somebody else than `gh` can open it. Only what is there afterwards counts, whatever they say.
#[test]
fn one_that_somebody_else_opens_counts_once_it_is_there() {
    let there = There::new();
    let project = &there.desk.project;
    let commit = there.one.commit.as_str();
    let listed = |number: u64, sha: &str| {
        let all = serde_json::json!([
            { "number": number, "state": "open", "head": head(sha), "base": { "ref": "main" } },
        ]);
        fs::write(there.path("all"), all.to_string()).unwrap();
        fs::write(
            there.path("parts-7"),
            serde_json::json!([{ "sha": sha }]).to_string(),
        )
        .unwrap();
    };
    let did = || Said::Did(Some(7));
    let unsure = || Said::Unsure("No answer.".into());
    let refused = || Said::Refused("Not today.".into());
    let ask = |before, open: &dyn Fn() -> Said| project.ask_for_through(&there.one, before, open);
    let nothing = got(Known::Yes, Known::No);
    let maybe = got(Known::Yes, Known::Maybe);
    assert_eq!(project.bring(&there.one, Got::NOTHING, || Ok(())), Ok(None));

    let began = Instant::now();
    let half = ask(nothing, &|| did()).unwrap_err();
    assert!(began.elapsed() >= SHOWN_BY, "GitHub had too little time");
    assert_eq!(half.got, maybe);
    assert!(half.why.contains("nobody found one"), "{half:?}");
    assert_eq!(ask(nothing, &unsure).unwrap_err().got, maybe);
    assert_eq!(ask(nothing, &refused).unwrap_err().got, nothing);
    // What an earlier try left is no more certain after this no.
    assert_eq!(ask(maybe, &refused).unwrap_err().got, maybe);

    // It opened one, and somebody had put something else into it.
    let half = ask(nothing, &|| {
        listed(7, &"3".repeat(40));
        did()
    });
    let half = half.unwrap_err();
    assert_eq!(half.got, maybe);
    assert!(
        half.why
            .contains("#7 at tide/timer is from this branch, but without")
    );

    for said in [did(), unsure(), refused()] {
        fs::write(there.path("all"), "[]").unwrap();
        let opened = ask(nothing, &|| {
            listed(7, commit);
            said.clone()
        });
        // Without a number of its own it can be the one of somebody else.
        let opened_7 = Opened {
            by_us: said == did(),
            created: said == did(),
            ..ours(7)
        };
        assert_eq!(opened, Ok(opened_7));
    }
    assert!(!there.path("posted").exists(), "gh opened nothing");

    // Somebody added a commit on top of ours first.
    let on_top = "4".repeat(40);
    fs::write(there.path("all"), "[]").unwrap();
    let opened = ask(nothing, &|| {
        listed(7, &on_top);
        let both = serde_json::json!([{ "sha": commit }, { "sha": on_top }]);
        fs::write(there.path("parts-7"), both.to_string()).unwrap();
        did()
    });
    let more = Opened {
        as_sent: false,
        ..created(7)
    };
    assert_eq!(opened, Ok(more));

    // Without our branch nobody is asked at all.
    let now_main = ["update-ref", "refs/heads/orchard/t1-alarms", "main"];
    git(&there.git, &now_main);
    let half = ask(nothing, &|| panic!("nobody may open this")).unwrap_err();
    assert_eq!(half.got, nothing);
}

/// Somebody else can open one from our branch as soon as it is there. Theirs is never taken for ours.
#[test]
fn only_the_one_with_our_account_and_our_words_is_ours_after_a_lost_answer() {
    let by_us = |change: &dyn Fn(&mut serde_json::Value), files: &[&str]| {
        let there = There::new();
        files
            .iter()
            .for_each(|name| fs::write(there.path(name), "").unwrap());
        there.gh("exit 1");
        let found = there.send().unwrap();
        assert_eq!(found.by_us, files.is_empty());
        assert!(!found.created);
        let mut all: serde_json::Value =
            serde_json::from_slice(&fs::read(there.path("all")).unwrap()).unwrap();
        change(&mut all[0]);
        fs::write(there.path("all"), all.to_string()).unwrap();
        let look = there.desk.project.look(&there.one, Got::UNKNOWN, false);
        let Found::Ours(opened) = look.unwrap().found else {
            panic!("it has our commit")
        };
        assert_eq!(opened.number, all[0]["number"].as_u64().unwrap());
        assert!(!opened.created);
        opened.by_us
    };
    assert!(by_us(&|_| {}, &[]));
    assert!(!by_us(&|one| one["user"]["login"] = "sam".into(), &[]));
    assert!(!by_us(&|one| one["user"] = serde_json::Value::Null, &[]));
    assert!(!by_us(&|one| one["title"] = "Alarms, soon".into(), &[]));
    assert!(!by_us(&|one| one["body"] = "Mine".into(), &[]));
    // GitHub does not say who this sign-in is.
    assert!(!by_us(&|_| {}, &["app"]));

    // Of two with our commit it is the one of ours, wherever it stands in the list.
    let there = There::new();
    there.send().unwrap();
    let mut all: serde_json::Value =
        serde_json::from_slice(&fs::read(there.path("all")).unwrap()).unwrap();
    let mut theirs = all[0].clone();
    theirs["number"] = 9.into();
    theirs["state"] = "closed".into();
    theirs["user"]["login"] = "sam".into();
    all.as_array_mut().unwrap().insert(0, theirs);
    fs::write(there.path("all"), all.to_string()).unwrap();
    let look = there.desk.project.look(&there.one, Got::UNKNOWN, false);
    assert_eq!(look.unwrap().found, Found::Ours(ours(7)));
}

/// The looks before the push can take minutes, and the owner can take their yes back in that time.
#[test]
fn nothing_leaves_if_the_last_question_before_the_push_says_no() {
    let no = || Err("Not any more.".to_owned());
    let (later_there, later) = a_later_one();
    for (there, one) in [(There::new(), None), (later_there, Some(later))] {
        let one = one.unwrap_or_else(|| there.one.clone());
        let project = &there.desk.project;
        let before = there.branches();
        // What an earlier try left is no more certain after this no.
        for branch in [Known::No, Known::Maybe] {
            let left = got(branch, Known::No);
            let half = project.bring(&one, left, no).unwrap_err();
            assert_eq!((&*half.why, half.got), ("Not any more.", left));
            assert_eq!(there.branches(), before);
        }

        // It comes after the look at the branch: what somebody does in between, only the push sees.
        let name = format!("refs/heads/{}", one.branch);
        let half = project.bring(&one, Got::NOTHING, || {
            git(&there.git, &["update-ref", &name, "main"]);
            Ok(())
        });
        let half = half.unwrap_err();
        assert!(half.why.contains("something else"), "{half:?}");
        match &one.onto {
            None => git(&there.git, &["update-ref", "-d", &name]),
            Some(onto) => git(&there.git, &["update-ref", &name, onto.before.as_str()]),
        };

        // Afterwards it goes as if nothing had been, and what is there is not asked about again.
        assert_eq!(project.bring(&one, Got::NOTHING, || Ok(())), Ok(None));
        let asked = || -> Result<(), String> { panic!("nothing is pushed any more") };
        assert!(project.bring(&one, Got::NOTHING, asked).is_ok());
    }
}

#[test]
fn a_push_whose_answer_is_lost_goes_on_once_the_branch_is_there() {
    let there = There::new();
    there.hook("post-receive", "kill -9 $PPID");
    assert_eq!(there.send(), Ok(created(7)));
    assert_eq!(there.posts(), 1);
}

#[cfg_attr(on_a_mac_too, doc = "It has its own git")]
#[test]
fn a_push_that_ends_without_a_clear_no_can_still_arrive() {
    let there = There::new();
    let before = there.branches();
    there.hook("pre-receive", "kill -9 $PPID");
    let half = there.send().unwrap_err();
    assert_eq!(there.branches(), before, "it is not there yet");
    assert_eq!(half.got, got(Known::Maybe, Known::No), "{half:?}");
    there.hook("pre-receive", "");
    assert_eq!(there.send_after(half.got), Ok(created(7)));
    assert_eq!(there.posts(), 1);
}

#[test]
fn one_that_somebody_went_on_with_is_found_by_our_commit() {
    let there = There::new();
    let main = there.branches();
    let one = |number: i64, whose: serde_json::Value| {
        serde_json::json!({
            "number": number, "state": "closed", "base": { "ref": "main" },
            "head": { "sha": "1".repeat(40), "repo": whose },
        })
    };
    let here = || serde_json::json!({ "full_name": "Tide/timer" });
    let elsewhere = serde_json::json!({ "full_name": "tide/copy" });
    let all = [
        one(6, elsewhere),
        one(8, serde_json::Value::Null),
        one(9, here()),
    ];
    fs::write(there.path("all"), serde_json::json!(all).to_string()).unwrap();
    let parts = |commits: [&str; 2]| {
        let parts = commits.map(|sha| serde_json::json!({ "sha": sha }));
        fs::write(there.path("parts-9"), serde_json::json!(parts).to_string()).unwrap();
    };
    // They added a commit, merged and removed the branch before Orchard knew the number.
    parts([there.one.commit.as_str(), &"1".repeat(40)]);
    let sent = got(Known::Yes, Known::Maybe);
    let found = Opened {
        number: 9,
        stood: Stood::Closed,
        draft: false,
        as_sent: false,
        merged_as: None,
        by_us: false,
        created: false,
    };
    assert_eq!(there.send_after(sent), Ok(found));

    // It has another commit in the place of ours. Nobody knows more, so nothing is sent.
    parts([&"2".repeat(40), &"1".repeat(40)]);
    let half = there.send_after(sent).unwrap_err();
    assert_eq!(half.got, sent);
    assert!(half.why.contains("#9"), "{half:?}");
    let look = (there.desk.project).look(&there.one, sent, true).unwrap();
    assert_eq!(look.found, Found::Another { number: 9 });
    assert_eq!(look.says, Some(half.why));
    // The branch was there once. It does not come back, also if there is no pull request.
    fs::write(there.path("all"), "[]").unwrap();
    let half = there.send_after(got(Known::Yes, Known::No)).unwrap_err();
    assert!(half.why.contains("not at tide/timer any more"), "{half:?}");
    assert_eq!((there.branches(), there.posts()), (main, 0));

    // Before the first try there is nothing to find.
    fs::write(there.path("all"), serde_json::json!(all).to_string()).unwrap();
    assert_eq!(there.send(), Ok(created(7)));
}

#[test]
fn a_branch_with_more_than_ours_is_no_missing_one() {
    let there = There::new();
    there.gh("echo '[]' > all; echo 'gh: Validation Failed (HTTP 422)' >&2; exit 1");
    there.send().unwrap_err();
    let on_top = git(
        &there.git,
        &[
            "-c",
            "user.name=Kim",
            "-c",
            "user.email=kim@example.com",
            "commit-tree",
            "-p",
            "orchard/t1-alarms",
            "-m",
            "More",
            "orchard/t1-alarms^{tree}",
        ],
    );
    let on_top = ["update-ref", "refs/heads/orchard/t1-alarms", on_top.trim()];
    git(&there.git, &on_top);
    let look = (there.desk.project).look(&there.one, Got::UNKNOWN, false);
    let look = look.unwrap();
    assert_eq!(look.got, got(Known::Yes, Known::Maybe));
    assert!(look.says.unwrap().contains("went on"));
    let half = there.send_after(got(Known::Maybe, Known::No)).unwrap_err();
    assert_eq!(half.got, got(Known::Yes, Known::No));
    assert!(half.why.contains("went on"), "{}", half.why);
    assert_eq!(there.posts(), 1);
}

fn created(number: u64) -> Opened {
    Opened {
        created: true,
        ..ours(number)
    }
}

fn ours(number: u64) -> Opened {
    Opened {
        number,
        stood: Stood::Open,
        draft: false,
        as_sent: true,
        merged_as: None,
        by_us: true,
        created: false,
    }
}

fn head(sha: &str) -> serde_json::Value {
    serde_json::json!({ "sha": sha, "repo": { "full_name": "Tide/timer" } })
}

fn got(branch: Known, request: Known) -> Got {
    Got { branch, request }
}

#[test]
fn what_somebody_else_has_there_stays_as_it_is() {
    let there = There::new();
    git(&there.git, &["branch", "orchard/t1-alarms", "main"]);
    let before = there.branches();
    let half = there.send().unwrap_err();
    assert_eq!(half.got, Got::NOTHING);
    assert!(half.why.contains("something else"), "{half:?}");
    // After a try that sent it, somebody went on with our branch. It is no news that it is there.
    let sent = got(Known::Yes, Known::No);
    assert_eq!(there.send_after(sent).unwrap_err().got, sent);
    assert_eq!((there.branches(), there.posts()), (before, 0));

    // Somebody makes the branch between the look and the push, so only the push can see it.
    let there = There::new();
    git(&there.git, &["branch", "orchard/t1-alarms", "main"]);
    let hidden = ["config", "uploadpack.hideRefs", "refs/heads/orchard"];
    git(&there.git, &hidden);
    let half = there.send().unwrap_err();
    assert_eq!(half.got, Got::NOTHING);
    assert!(half.why.contains("could not be sent"), "{half:?}");
    let main = git(&there.git, &["rev-parse", "main"]);
    let now = git(&there.git, &["rev-parse", "orchard/t1-alarms"]);
    assert_eq!((now, there.posts()), (main, 0));
}

#[test]
fn a_branch_that_was_merged_and_removed_does_not_come_back() {
    let there = There::new();
    let main = there.branches();
    let commit = there.one.commit.as_str();
    // The older one is from another commit of a branch with the same name.
    let all = serde_json::json!([
        { "number": 3, "state": "open", "head": head(&"1".repeat(40)), "base": { "ref": "main" } },
        { "number": 4, "state": "open", "head": head(commit), "base": { "ref": "other" } },
        { "number": 5, "state": "open", "head": head(commit), "base": { "ref": "main" } },
    ]);
    fs::write(there.path("all"), all.to_string()).unwrap();
    let theirs = Opened {
        by_us: false,
        ..ours(5)
    };
    assert_eq!(there.send(), Ok(theirs));
    assert_eq!((there.branches(), there.posts()), (main, 0));

    fs::write(
        there.path("all"),
        all.to_string().replace(commit, &"2".repeat(40)),
    )
    .unwrap();
    assert_eq!(there.send(), Ok(created(7)));
}

#[test]
fn one_from_a_copy_of_the_repository_or_behind_a_full_list_is_never_taken_for_ours() {
    let there = There::new();
    let list = |all: Vec<serde_json::Value>| {
        fs::write(there.path("all"), serde_json::json!(all).to_string()).unwrap();
    };
    let one = |sha: &str, whose: &str| {
        serde_json::json!({
            "number": 5, "state": "open", "base": { "ref": "main" },
            "head": { "sha": sha, "repo": { "full_name": whose } },
        })
    };
    // GitHub gives no more than 100, so ours can be behind them.
    list(vec![one(&"1".repeat(40), "tide/timer"); 100]);
    let half = there.send().unwrap_err();
    assert_eq!(half.got, Got::NOTHING);
    assert!(half.why.contains("too many pull requests"), "{half:?}");
    assert_eq!(there.posts(), 0);
    // The same owner has a copy with a branch of the same name and the same commit.
    list(vec![one(there.one.commit.as_str(), "tide/copy")]);
    assert_eq!(there.send(), Ok(created(7)));
}

#[test]
fn what_somebody_changed_in_between_is_said() {
    // They change the branch between the last look and the pull request.
    let there = There::new();
    let ours_there = there.one.commit.as_str();
    let script = fs::read_to_string(there.path("gh")).unwrap();
    let other = "3".repeat(40);
    write_program(&there.path("gh"), &script.replace(ours_there, &other));
    let has = |commits: &[&str]| {
        let parts = commits.iter().map(|sha| serde_json::json!({ "sha": sha }));
        let parts: Vec<_> = parts.collect();
        fs::write(there.path("parts-7"), serde_json::json!(parts).to_string()).unwrap();
        fs::write(there.path("all"), "[]").unwrap();
        there.send()
    };
    let opened = Opened {
        number: 7,
        stood: Stood::Open,
        draft: false,
        as_sent: false,
        merged_as: None,
        by_us: true,
        created: true,
    };
    assert_eq!(has(&[ours_there, &other]), Ok(opened));
    let without = has(&[&other]).unwrap_err();
    assert_eq!(without.got, got(Known::Yes, Known::No));
    let says = "#7 at tide/timer was opened from it";
    assert!(without.why.contains(says), "{without:?}");
    // GitHub gives no more than 100, so ours can be behind them.
    let unknown = has(&[&*other; 100]).unwrap_err();
    assert_eq!(unknown.got, got(Known::Yes, Known::Maybe));
    assert!(unknown.why.contains("too many commits"), "{unknown:?}");

    // They change it before that look, so nothing is opened.
    let there = There::new();
    let project = &there.desk.project;
    assert_eq!(project.bring(&there.one, Got::NOTHING, || Ok(())), Ok(None));
    let now_main = ["update-ref", "refs/heads/orchard/t1-alarms", "main"];
    git(&there.git, &now_main);
    let ask = |may_open| project.ask_for(&there.one, Got::NOTHING, || may_open);
    let half = ask(Ok(())).unwrap_err();
    assert_eq!(half.got, got(Known::Yes, Known::No));
    assert!(half.why.contains("something else"), "{half:?}");
    // The owner does not want it any more since the push.
    let back = format!("refs/heads/orchard/t1-alarms {}", there.one.commit);
    let back: Vec<_> = ["update-ref"].into_iter().chain(back.split(' ')).collect();
    git(&there.git, &back);
    let half = ask(Err("Not any more.".into())).unwrap_err();
    assert_eq!(
        (&*half.why, half.got),
        ("Not any more.", got(Known::Yes, Known::No))
    );
    assert_eq!(there.posts(), 0);

    // The only one with our commit is for another branch.
    let there = There::new();
    let commit = there.one.commit.as_str();
    let all = serde_json::json!([
        { "number": 4, "state": "open", "head": head(commit), "base": { "ref": "other" } },
    ]);
    fs::write(there.path("all"), all.to_string()).unwrap();
    let main = there.branches();
    let half = there.send_after(Got::UNKNOWN).unwrap_err();
    let look = (there.desk.project).look(&there.one, Got::UNKNOWN, true);
    assert_eq!(look.unwrap().says.as_ref(), Some(&half.why));
    assert!(
        half.why.contains("#4") && half.why.contains("for other"),
        "{half:?}"
    );
    assert_eq!((there.branches(), there.posts()), (main, 0));
}

/// Orchard's own copy.
fn bare_of(there: &There) -> PathBuf {
    there.desk.root().join("private/project.git")
}

/// The same place after number 7 was opened, with the request for a later commit on top. Number 7
/// has whatever the branch has, as at GitHub.
fn a_later_one() -> (There, Request) {
    let there = There::new();
    there.send().unwrap();
    there.desk.write("b.txt", "mine, better\n");
    let before = there.one.commit.clone();
    let commit = OneCommit {
        parent: before.clone(),
        title: "Alarms: later changes".into(),
        ..one_commit(&there.desk)
    };
    let later = Request {
        commit: there.desk.project.commit_to_send(&commit).unwrap(),
        onto: Some(Onto { number: 7, before }),
        ..there.one.clone()
    };
    let one = r#"{"number":7,"state":"STATE","merged_at":null,"head":{"sha":"SHA","repo":{"full_name":"tide/timer"}},"base":{"ref":"main","repo":{"full_name":"tide/timer"}}}"#;
    fs::write(there.path("form"), one).unwrap();
    fs::write(there.path("state"), "open").unwrap();
    let script = format!(
        "#!/bin/sh\ncd '{}'\necho \"$*\" >> asked\n\
         now=$(git --git-dir='{}' rev-parse orchard/t1-alarms)\n\
         one=$(sed \"s/SHA/$(cat head 2>/dev/null || echo $now)/; s/STATE/$(cat state)/\" form)\n\
         case \"$*\" in\n\
         *POST*) exit 1;;\n\
         */commits*) echo \"[{{\\\"sha\\\":\\\"$(cat head 2>/dev/null || echo $now)\\\"}}]\";;\n\
         *pulls/7) echo \"$one\";;\n\
         *) echo \"[$one]\";;\nesac\n",
        there.desk.root().display(),
        there.git.display()
    );
    write_program(&there.path("gh"), &script);
    (there, later)
}

#[test]
fn a_later_commit_goes_onto_the_open_pull_request() {
    let (mut there, later) = a_later_one();
    let first = there.one.commit.clone();
    there.one = later;
    for _ in 0..2 {
        assert_eq!(there.send(), Ok(ours(7)));
    }
    assert_eq!(there.posts(), 1, "only the one that opened it");
    let has = git(
        &there.git,
        &["log", "-2", "--format=%H", "orchard/t1-alarms"],
    );
    let wanted = format!("{}\n{first}\n", there.one.commit);
    assert_eq!(has, wanted);

    // Only the answer to the push was lost, and Orchard was stopped. A look finds it.
    let look = (there.desk.project).look(&there.one, Got::UNKNOWN, false);
    assert_eq!(look.unwrap().found, Found::Ours(ours(7)));

    // GitHub's pull request does not show it yet, and nobody knows whether it will. So that is no
    // no, however the push ended, until enough time has passed.
    fs::write(there.path("head"), first.as_str()).unwrap();
    let look = |settled| there.desk.project.look(&there.one, Got::UNKNOWN, settled);
    let found = look(false).unwrap();
    assert_eq!(
        (found.found, found.got),
        (Found::Nothing, got(Known::Yes, Known::Maybe))
    );
    assert_eq!(look(true).unwrap().got, got(Known::Yes, Known::No));
    // The answer can even be older than what it had before, or say that it is closed.
    let main = git(&there.git, &["rev-parse", "main"]);
    fs::write(there.path("head"), main.trim()).unwrap();
    for state in ["open", "closed"] {
        fs::write(there.path("state"), state).unwrap();
        let began = Instant::now();
        let half = (there.desk.project).ask_for(&there.one, Got::NOTHING, || Ok(()));
        let half = half.unwrap_err();
        assert!(began.elapsed() >= SHOWN_BY, "GitHub had too little time");
        assert_eq!(half.got, got(Known::Yes, Known::Maybe), "{half:?}");
        assert!(half.why.contains("does not show"), "{half:?}");
        assert_eq!(look(false).unwrap().got, half.got);
    }
    let half = there.send_after(Got::UNKNOWN).unwrap_err();
    assert_eq!(half.got.request, Known::Maybe, "{half:?}");
    let found = look(true).unwrap();
    assert_eq!(found.got, got(Known::Yes, Known::No));
    assert!(found.says.unwrap().contains("does not have it"));
    fs::write(there.path("state"), "open").unwrap();
    fs::remove_file(there.path("head")).unwrap();

    // Somebody takes it out again. It does not come back by itself.
    let back = ["update-ref", "refs/heads/orchard/t1-alarms", first.as_str()];
    git(&there.git, &back);
    let half = there.send_after(got(Known::Yes, Known::No)).unwrap_err();
    assert!(half.why.contains("took the later commit out"), "{half:?}");
    let has = git(&there.git, &["rev-parse", "orchard/t1-alarms"]);
    assert_eq!(has.trim(), first.as_str());
}

#[test]
fn nothing_goes_onto_a_pull_request_that_changed() {
    // Somebody went on with the branch. The push alone has to see it too.
    let (mut there, later) = a_later_one();
    let first = there.one.commit.clone();
    there.one = later;
    let theirs = OneCommit {
        parent: first.clone(),
        title: "Theirs".into(),
        ..one_commit(&there.desk)
    };
    let theirs = there.desk.project.commit_to_send(&theirs).unwrap();
    let bare = bare_of(&there);
    let to = format!("{theirs}:refs/heads/orchard/t1-alarms");
    let pushes = |to: &str| git(&bare, &["push", "-q", there.git.to_str().unwrap(), to]);
    pushes(&to);
    let half = there.send().unwrap_err();
    assert_eq!(half.got, Got::NOTHING);
    assert!(half.why.contains("something else"), "{half:?}");
    let look = there.desk.project.look(&there.one, Got::NOTHING, true);
    assert!(look.unwrap().says.unwrap().contains("something else"));
    let has = || git(&there.git, &["rev-parse", "orchard/t1-alarms"]);
    assert_eq!(has().trim(), theirs.as_str());

    // Somebody set the branch back between the look and the push, so only the push can see it. Git
    // alone would take the commit, because it still comes after what is there.
    let (mut there, later) = a_later_one();
    there.one = later;
    let moved = there.path("moved.git");
    let (from, to) = (there.git.to_str().unwrap(), moved.to_str().unwrap());
    git(&bare_of(&there), &["clone", "-q", "--bare", from, to]);
    let back = ["update-ref", "refs/heads/orchard/t1-alarms", "main"];
    git(&moved, &back);
    let goes = format!("url.{to}.pushInsteadOf");
    git(&bare_of(&there), &["config", &goes, from]);
    let half = there.send().unwrap_err();
    assert_eq!(half.got, Got::NOTHING);
    assert!(half.why.contains("could not be sent"), "{half:?}");
    let [main, now] = ["main", "orchard/t1-alarms"].map(|name| git(&moved, &["rev-parse", name]));
    assert_eq!(now, main);

    // The push arrives, and then GitHub cannot be asked. That is no no either.
    let (mut there, later) = a_later_one();
    there.one = later;
    let form = there.path("form");
    there.hook("post-receive", &format!("rm '{}'", form.display()));
    let half = there.send().unwrap_err();
    assert_eq!(half.got, got(Known::Yes, Known::Maybe), "{half:?}");

    // It is merged or closed, or for another branch.
    let (mut there, later) = a_later_one();
    let first = there.one.commit.clone();
    there.one = later;
    let has = || git(&there.git, &["rev-parse", "orchard/t1-alarms"]);
    fs::write(there.path("state"), "closed").unwrap();
    let half = there.send().unwrap_err();
    assert!(half.why.contains("#7 at tide/timer was closed"), "{half:?}");
    fs::write(there.path("state"), "open").unwrap();
    let form = fs::read_to_string(there.path("form")).unwrap();
    let other = form.replace(r#""ref":"main""#, r#""ref":"other""#);
    fs::write(there.path("form"), &other).unwrap();
    let half = there.send().unwrap_err();
    assert!(half.why.contains("is for other now"), "{half:?}");
    assert_eq!(half.got, Got::NOTHING);
    assert_eq!(has().trim(), first.as_str());

    // Nobody accepted this commit yet, and somebody made the pull request ready.
    fs::write(there.path("form"), &form).unwrap();
    there.one.draft = true;
    let half = there.send().unwrap_err();
    assert!(half.why.contains("is no draft any more"), "{half:?}");
    assert_eq!(half.got, Got::NOTHING);
    assert_eq!(has().trim(), first.as_str());
    there.one.draft = false;

    // It is closed between the look and the push. Nobody knows at once whether it has the commit.
    fs::write(there.path("head"), first.as_str()).unwrap();
    let state = there.path("state");
    there.hook(
        "post-receive",
        &format!("printf closed > '{}'", state.display()),
    );
    let half = there.send().unwrap_err();
    assert_eq!(half.got, got(Known::Yes, Known::Maybe));
    assert!(half.why.contains("does not show"), "{half:?}");
}

#[test]
fn a_look_says_what_is_there_and_sends_nothing() {
    let there = There::new();
    let look = || {
        (there.desk.project)
            .look(&there.one, Got::NOTHING, false)
            .map(|look| (look.found, look.got))
            .unwrap()
    };
    assert_eq!(look(), (Found::Nothing, Got::NOTHING));
    assert_eq!(there.posts(), 0);
    // A clear no.
    there.gh("echo '[]' > all; echo 'gh: Validation Failed (HTTP 422)' >&2; exit 1");
    let half = there.send().unwrap_err();
    assert_eq!(half.got, got(Known::Yes, Known::No));
    assert_eq!(look(), (Found::Nothing, got(Known::Yes, Known::No)));
    there.gh("");
    there.send().unwrap();
    let all = got(Known::Yes, Known::Yes);
    assert_eq!(look(), (Found::Ours(ours(7)), all));
    // Somebody merged it before Orchard saw it.
    let listed = fs::read_to_string(there.path("all")).unwrap();
    let merged = listed.replace("null", "\"2026-01-01T00:00:00Z\"");
    fs::write(there.path("all"), merged.replace("open", "closed")).unwrap();
    let merged = Opened {
        stood: Stood::Merged,
        ..ours(7)
    };
    assert_eq!(look(), (Found::Ours(merged), all));
}

#[test]
fn only_a_merge_of_exactly_our_commit_names_the_one_to_look_for() {
    let there = There::new();
    let squashed = "2".repeat(40);
    let stands = |head: &str, merged_at: Option<&str>| {
        let one = serde_json::json!({
            "number": 7, "state": "closed", "merged_at": merged_at,
            "base": { "ref": "main", "repo": { "full_name": "Tide/timer" } },
            "merge_commit_sha": squashed, "head": { "sha": head },
        });
        fs::write(there.path("one"), one.to_string()).unwrap();
        there.one.stands(7).unwrap().unwrap()
    };
    let (ours, when) = (there.one.commit.as_str(), Some("2026-01-01T00:00:00Z"));
    let merged = stands(ours, when);
    assert_eq!(merged.stood, Stood::Merged);
    assert_eq!(merged.merged_as, Some(Commit::parse(&squashed).unwrap()));
    // Before a merge it names a trial of GitHub's own.
    let closed = stands(ours, None);
    assert_eq!((closed.stood, closed.merged_as), (Stood::Closed, None));
    assert_eq!(there.one.merge_commit(7).unwrap(), None);
    let other = stands(&"1".repeat(40), when);
    assert_eq!((other.as_sent, other.merged_as), (false, None));
    assert_eq!(
        there.one.merge_commit(7).unwrap(),
        Some(Commit::parse(&squashed).unwrap())
    );

    // The repository has another name now, or another one has its old name.
    let one = fs::read_to_string(there.path("one")).unwrap();
    for (was, is) in [("Tide/timer", "tide/clock"), (":7", ":8")] {
        let answer = one.replace(was, is);
        assert_ne!(answer, one);
        fs::write(there.path("one"), answer).unwrap();
        assert_eq!(there.one.merge_commit(7).unwrap(), None);
        let why = there.one.stands(7).unwrap().unwrap_err();
        assert!(why.contains("asked about #7 at tide/timer and"), "{why}");
    }
    // An answer about this one, and none at all.
    let says = |what: &str| fs::write(there.path("instead"), what).unwrap();
    says("echo 'gh: Not Found (HTTP 404)' >&2; exit 1");
    let why = there.one.stands(7).unwrap().unwrap_err();
    assert!(
        why.contains("There is no pull request #7 in tide/timer"),
        "{why}"
    );
    for silence in [
        "echo 'error connecting to api.github.com' >&2; exit 1",
        "echo 'gh: Bad credentials (HTTP 401)' >&2; exit 1",
        "exit 4",
    ] {
        says(silence);
        assert!(there.one.stands(7).is_err(), "{silence}");
    }
}

#[test]
fn a_sign_in_is_not_printed() {
    let sign_in = SignIn {
        program: "/bin/gh".into(),
        env: vec![("GH_TOKEN".into(), "secret".into())],
    };
    let said = format!("{sign_in:?}");
    assert!(
        said.contains("GH_TOKEN") && !said.contains("secret"),
        "{said}"
    );
}

fn names_in(folder: &Path) -> Vec<String> {
    let all = fs::read_dir(folder).unwrap();
    let mut names: Vec<_> = all
        .map(|one| one.unwrap().file_name().into_string().unwrap())
        .collect();
    names.sort();
    names
}

#[cfg_attr(on_a_mac_too, doc = "A folder is put in its place by another call")]
#[test]
fn a_new_project_gets_a_folder_that_work_can_start_from() {
    let desk = Desk::new();
    let home = desk.root().join("home");
    fs::create_dir(&home).unwrap();
    let folder = home.join("garden");
    let made = begin_repository(&folder, "tap one").unwrap();
    assert_eq!(made.branch.as_deref(), Some("main"));
    assert!(made.inside && made.commit.is_some());
    let base = desk.project.fetch_base(&folder, "main").unwrap();
    assert_eq!(Some(base), made.commit);
    // It is an ordinary repository for whoever opens it.
    let said = |args: &[&str]| {
        let mut git = Command::new("git");
        let said = git.arg("-C").arg(&folder).args(args).output().unwrap();
        assert!(said.status.success(), "{said:?}");
        String::from_utf8(said.stdout).unwrap().trim().to_owned()
    };
    assert_eq!(said(&["status", "--porcelain"]), "");
    let top = folder.canonicalize().unwrap();
    assert_eq!(Path::new(&said(&["rev-parse", "--show-toplevel"])), top);
    assert_eq!(said(&["remote"]), "");

    // The same tap again finds it, whatever the owner did there since, and leaves nothing behind.
    fs::write(folder.join("plan.txt"), "Tomatoes").unwrap();
    assert_eq!(begin_repository(&folder, "tap one").unwrap(), made);
    assert_eq!(names_in(&home), ["garden"]);
    take_back_repository(&folder, "tap one").unwrap();
    assert_eq!(names_in(&folder), [".git", "plan.txt"]);

    fs::remove_file(folder.join("plan.txt")).unwrap();
    take_back_repository(&folder, "another tap").unwrap();
    assert!(folder.exists());
    // What stands only in the repository is something too.
    let config = fs::read(folder.join(".git/config")).unwrap();
    said(&["config", "user.name", "Me"]);
    take_back_repository(&folder, "tap one").unwrap();
    assert!(folder.exists());
    fs::write(folder.join(".git/config"), config).unwrap();
    fs::write(
        folder.join(".git/refs/heads/idea"),
        said(&["rev-parse", "HEAD"]),
    )
    .unwrap();
    take_back_repository(&folder, "tap one").unwrap();
    assert!(folder.exists());
    fs::remove_file(folder.join(".git/refs/heads/idea")).unwrap();
    take_back_repository(&folder, "tap one").unwrap();
    assert_eq!(names_in(&home), [""; 0]);
}

#[cfg_attr(on_a_mac_too, doc = "A folder is put in its place by another call")]
#[test]
fn a_new_folder_never_takes_the_place_of_anything() {
    let desk = Desk::new();
    let home = desk.root().join("home");
    fs::create_dir(&home).unwrap();
    begin_repository(&home.join("other"), "another tap").unwrap();
    fs::create_dir(home.join("empty")).unwrap();
    fs::write(home.join("file"), "Mine").unwrap();
    symlink(home.join("nowhere"), home.join("link")).unwrap();
    // Somebody else's folder can say anything about itself, but a link there leads nowhere.
    fs::create_dir(home.join("posing")).unwrap();
    symlink(home.join("other/.git"), home.join("posing/.git")).unwrap();
    let before = names_in(&home);
    for taken in ["other", "empty", "file", "link", "posing"] {
        let why = refused(begin_repository(&home.join(taken), "tap one"));
        assert!(why.contains("already something"), "{taken}: {why}");
    }
    let why = refused(begin_repository(&home.join("posing"), "another tap"));
    assert!(why.contains("already something"), "{why}");
    assert_eq!(names_in(&home), before);
    assert_eq!(names_in(&home.join("empty")), [""; 0]);

    let why = refused(begin_repository(&home.join("no/such"), "tap one"));
    assert!(why.contains("There is no folder"), "{why}");
    fs::set_permissions(&home, fs::Permissions::from_mode(0o500)).unwrap();
    let why = refused(begin_repository(&home.join("new"), "tap one"));
    fs::set_permissions(&home, fs::Permissions::from_mode(0o700)).unwrap();
    assert!(why.contains("may not make a folder"), "{why}");
}

/// Both look before either is there, so only the last step can tell them apart.
#[cfg_attr(on_a_mac_too, doc = "A folder is put in its place by another call")]
#[test]
fn of_two_that_make_the_same_folder_one_gets_it() {
    let desk = Desk::new();
    for round in 0..5 {
        let folder = desk.root().join(format!("both-{round}"));
        let made: Vec<_> = std::thread::scope(|scope| {
            let folder = &folder;
            let all =
                ["one", "two"].map(|mark| scope.spawn(move || begin_repository(folder, mark)));
            all.into_iter()
                .map(|one| one.join().unwrap().is_ok())
                .collect()
        });
        assert_eq!(made.iter().filter(|made| **made).count(), 1);
    }
}

#[cfg_attr(on_a_mac_too, doc = "Apple Git and its checks on linked refs")]
#[test]
fn a_copy_keeps_history_that_the_owner_cannot_read_in_full() {
    for what in ["HEAD^:a.txt", "HEAD~1^{tree}"] {
        let desk = Desk::new();
        git(&desk.owner, &["rm", "-q", "a.txt"]);
        git(&desk.owner, &["commit", "-qm", "Remove a file"]);
        desk.project.fetch_base(&desk.owner, "main").unwrap();
        let id = git(&desk.owner, &["rev-parse", what]);
        let id = id.trim();
        let object = desk
            .owner
            .join(".git/objects")
            .join(&id[..2])
            .join(&id[2..]);
        let away = desk.root().join("missing");
        let can_go = || desk.project.is_all_in(&*desk.owner);
        assert!(can_go().unwrap());
        git(&desk.owner, &["pack-refs", "--all"]);
        git(
            &desk.owner,
            &[
                "symbolic-ref",
                "refs/remotes/origin/HEAD",
                "refs/remotes/origin/gone",
            ],
        );
        assert!(
            can_go().unwrap(),
            "a stale remote HEAD does not damage the objects"
        );
        fs::rename(&object, &away).unwrap();
        assert!(!matches!(can_go(), Ok(true)), "missing {what}");
        if what == "HEAD^:a.txt" {
            // A valid blob under the wrong name still passes a check of its type and size.
            let other = git(&desk.owner, &["rev-parse", "HEAD:.gitignore"]);
            let other = other.trim();
            let source = desk
                .owner
                .join(".git/objects")
                .join(&other[..2])
                .join(&other[2..]);
            fs::copy(source, &object).unwrap();
            assert!(!matches!(can_go(), Ok(true)), "damaged contents");
        }
        fs::rename(away, object).unwrap();
        assert!(can_go().unwrap());
    }
}

#[test]
fn the_own_difference_includes_unprinted_bytes_and_modes_and_ignores_a_moving_target() {
    let desk = Desk::new();
    let own = |from: &Commit, to: &Commit| desk.project.own_difference(from, to).unwrap();
    desk.write("part", "one\0two");
    let work = desk.save();
    let before = own(&desk.base, &work);
    desk.write("part", "one\0three");
    let other = desk.save();
    assert_ne!(before, own(&desk.base, &other));
    fs::set_permissions(desk.folder.join("part"), fs::Permissions::from_mode(0o755)).unwrap();
    let executable = desk.save();
    assert_ne!(own(&desk.base, &other), own(&desk.base, &executable));
    fs::write(desk.owner.join("outside"), "elsewhere").unwrap();
    git(&desk.owner, &["add", "outside"]);
    git(&desk.owner, &["commit", "-qm", "Elsewhere"]);
    let tip = desk.project.fetch_base(&desk.owner, "main").unwrap();
    let repo = desk.root().join("private/project.git");
    let base = git(&repo, &["merge-base", tip.as_str(), work.as_str()]);
    assert_ne!(tip, desk.base);
    assert_eq!(before, own(&Commit::parse(base.trim()).unwrap(), &work));
    assert_ne!(before, own(&work, &work));
}

#[test]
fn changes_keep_links_and_submodules_in_both_directions_and_a_walk_stops_there() {
    for (path, link) in [("scripts", true), ("vendor/tools", false)] {
        let mode = if link {
            Special::Link
        } else {
            Special::Submodule
        };
        let desk = Desk::new();
        if link {
            symlink("elsewhere", desk.owner.join(path)).unwrap();
            git(&desk.owner, &["add", path]);
        } else {
            let entry = format!("160000,{},{}", "1".repeat(40), path);
            git(
                &desk.owner,
                &["update-index", "--add", "--cacheinfo", &entry],
            );
        }
        git(&desk.owner, &["commit", "-qm", "add"]);
        let at = desk.project.fetch_base(&desk.owner, "main").unwrap();
        for (from, to) in [(&desk.base, &at), (&at, &desk.base)] {
            assert_eq!(
                desk.project.changes(from, to).unwrap().special,
                [(path.to_owned(), mode.clone())]
            );
        }
        let name = path.rsplit('/').next().unwrap();
        let text = desk
            .project
            .check_text(&at, |file, _| file.ends_with(name))
            .unwrap();
        assert!(text.is_none());
        let (before, after) = if link {
            fs::remove_file(desk.owner.join(path)).unwrap();
            symlink("another", desk.owner.join(path)).unwrap();
            git(&desk.owner, &["add", path]);
            ("link", "target")
        } else {
            let entry = format!("160000,{},{}", "2".repeat(40), path);
            git(
                &desk.owner,
                &["update-index", "--add", "--cacheinfo", &entry],
            );
            ("submodule", "commit")
        };
        git(&desk.owner, &["commit", "-qm", "change"]);
        let now = desk.project.fetch_base(&desk.owner, "main").unwrap();
        assert_eq!(
            desk.project.changes(&at, &now).unwrap().special,
            [(path.to_owned(), mode)],
            "{before} {after}"
        );
    }
}

#[test]
fn an_executable_on_either_side_and_text_at_the_result_commit() {
    let desk = Desk::new();
    let path = "example.py";
    fs::write(desk.owner.join(path), "first").unwrap();
    git(&desk.owner, &["add", "--chmod=+x", path]);
    git(&desk.owner, &["commit", "-qm", "first"]);
    let first = desk.project.fetch_base(&desk.owner, "main").unwrap();
    fs::write(desk.owner.join(path), "second").unwrap();
    git(&desk.owner, &["add", "--chmod=+x", path]);
    git(&desk.owner, &["commit", "-qm", "second"]);
    let second = desk.project.fetch_base(&desk.owner, "main").unwrap();
    git(&desk.owner, &["update-index", "--chmod=-x", path]);
    git(&desk.owner, &["commit", "-qm", "ordinary"]);
    let ordinary = desk.project.fetch_base(&desk.owner, "main").unwrap();
    for (from, to) in [
        (&desk.base, &first),
        (&first, &second),
        (&second, &ordinary),
        (&ordinary, &second),
        (&second, &desk.base),
    ] {
        assert_eq!(
            desk.project.changes(from, to).unwrap().special,
            [(path.to_owned(), Special::Program)]
        );
    }
    for (at, word) in [(&first, "first"), (&second, "second")] {
        let text = desk
            .project
            .check_text(at, |file, exists| exists(path) && file == path)
            .unwrap()
            .unwrap();
        assert_eq!(text.trim(), word);
    }
}
