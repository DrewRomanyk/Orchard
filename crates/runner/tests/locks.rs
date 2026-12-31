// Guards room: a check cannot lock what has to go
// Runs with: room
// In Orchard: no, To lock files with flags and access lists. The sandbox forbids both, because a check could keep its folders from ever being removed.
//! Folders that a program locked with flags or access lists, on macOS. The sandbox for checks
//! forbids both, so none of this can pass inside Orchard.
#![cfg(target_os = "macos")]
#![cfg_attr(on_a_mac_too, doc = "Only a Mac has these locks")]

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

/// It has another name outside, where the owner may want its lock.
#[test]
fn a_file_with_another_name_keeps_its_locks() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().canonicalize().unwrap();
    let place = root.join("place");
    let list = |path: &Path| {
        let output = Command::new("/bin/ls").args(["-lde"]).arg(path).output();
        String::from_utf8(output.unwrap().stdout).unwrap()
    };
    for (n, (program, lock)) in [
        ("chmod", vec!["+a", "everyone deny delete"]),
        ("chflags", vec!["uchg"]),
    ]
    .into_iter()
    .enumerate()
    {
        let theirs = root.join(format!("theirs-{n}"));
        fs::write(&theirs, "stays").unwrap();
        fs::create_dir(&place).unwrap();
        fs::hard_link(&theirs, place.join("hard")).unwrap();
        // Something else that has to be unlocked, in the same folder.
        fs::write(place.join("own"), "").unwrap();
        done("chflags", &["uchg"], &place.join("own"));
        done(program, &lock, &theirs);
        let before = list(&theirs);
        let removed = remove(&place);
        let after = list(&theirs);
        done("chflags", &["nouchg"], &theirs);
        done("chmod", &["-N"], &theirs);
        assert_eq!(before, after, "{lock:?}");
        // It says what is left, and leaves nothing else.
        let old = format!("{}", removed.unwrap_err());
        let old = old.split(" is left over").next().unwrap();
        let left: Vec<_> = fs::read_dir(old)
            .unwrap()
            .map(|e| e.unwrap().file_name())
            .collect();
        remove(Path::new(old)).unwrap();
        assert!(left.contains(&"hard".into()), "{left:?}");
    }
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
