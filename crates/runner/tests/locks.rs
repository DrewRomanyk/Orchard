//! Folders that a program locked with flags or access lists, on macOS. The sandbox for checks
//! forbids both, so none of this can pass inside Orchard.
#![cfg(target_os = "macos")]

mod common;

use std::{fs, os::unix::fs::PermissionsExt, os::unix::fs::symlink, path::Path, process::Command};

use common::Desk;
use orchard_runner::{Name, park, remove};

/// Runs a program that has to work, such as one that a worker would run on its own files.
fn done(program: &str, args: &[&str], at: &Path) {
    let status = Command::new(program).args(args).arg(at).status().unwrap();
    assert!(status.success(), "{program} {args:?}");
}

/// Everything here works without special rights, and stops `rm -rf`.
#[test]
fn flags_and_access_lists_keep_nothing_from_being_removed() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().canonicalize().unwrap();
    let outside = root.join("outside");
    fs::write(&outside, "stays").unwrap();
    done("chflags", &["uchg"], &outside);
    let place = root.join("place");
    let fill = || {
        fs::create_dir_all(place.join("a/b")).unwrap();
        fs::write(place.join("a/b/file"), "x").unwrap();
        fs::write(place.join("other"), "x").unwrap();
        symlink(&outside, place.join("a/link")).unwrap();
    };
    let everything = "everyone deny list,search,delete,add_file,delete_child,readattr,writeattr,\
        readsecurity,writesecurity";
    let locks: [&dyn Fn(); 5] = [
        &|| done("chflags", &["uchg"], &place),
        &|| done("chflags", &["-R", "uappnd"], &place),
        &|| {
            done("chflags", &["-h", "uchg"], &place.join("a/link"));
            done("chflags", &["uchg"], &place.join("a/b/file"));
            fs::set_permissions(place.join("a/b"), fs::Permissions::from_mode(0o000)).unwrap();
            done("chflags", &["uchg"], &place.join("a/b"));
        },
        &|| {
            done(
                "chmod",
                &["+a", "everyone deny delete"],
                &place.join("other"),
            );
            done("chmod", &["+a", everything], &place.join("a/b"));
            done(
                "chmod",
                &["-h", "+a", "everyone deny delete"],
                &place.join("a/link"),
            );
        },
        &|| {
            done("chmod", &["+a", "everyone deny delete"], &place);
            done("chflags", &["uchg"], &place);
        },
    ];
    for (n, lock) in locks.iter().enumerate() {
        fill();
        lock();
        let removed = remove(&place);
        let left = fs::read_dir(&root).unwrap().count();
        if removed.is_err() {
            // So that the test's own folder can go.
            for undo in [["chflags", "-R", "nouchg,nouappnd"], ["chmod", "-RN", "-P"]] {
                let _ = Command::new(undo[0]).args(&undo[1..]).arg(&root).status();
            }
        }
        assert!(removed.is_ok(), "lock {n}: {removed:?}");
        assert_eq!(left, 1, "lock {n} left something over");
    }
    // The file that the links led to keeps its lock.
    fs::write(&outside, "changed").unwrap_err();
    done("chflags", &["nouchg"], &outside);
    assert_eq!(fs::read_to_string(&outside).unwrap(), "stays");
}

#[test]
fn a_locked_folder_of_a_worker_can_be_cleaned_and_moved_away() {
    let desk = Desk::new();
    let keep = desk.root().join("keep");
    let name = Name::new("p1").unwrap();
    done("chflags", &["-R", "uchg"], &desk.folder);
    let cleaned = desk
        .project
        .clean(&desk.folder, &desk.base, &name, 1, &keep);
    let parked = cleaned.and_then(|_| {
        done("chflags", &["uchg"], &desk.folder);
        park(&desk.folder, &keep)
    });
    done("chflags", &["-R", "nouchg"], &desk.root());
    parked.unwrap();
    assert!(keep.join(".git").exists() && !desk.folder.exists());
}
