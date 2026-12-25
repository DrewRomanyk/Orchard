//! An upgrade changes the data for good, so Orchard keeps what was there before. The older Orchard is
//! this one here, with data that has a smaller number.

mod program;

use std::{
    collections::BTreeSet,
    fs,
    io::Write,
    os::unix::fs::PermissionsExt,
    path::{Path, PathBuf},
    process::{Command, Output, Stdio},
};

use program::*;

const PART: &str = "Implement";

/// Each worker writes a file of its own, saves it and ends badly.
fn steps(name: &str) -> String {
    format!("write {name}.txt {name}\ncall save_progress {{\"note\": \"{name}\"}}\ncrash 3\n")
}

fn before(place: &Place) -> PathBuf {
    place.data().join("private/before")
}

fn copies(place: &Place) -> BTreeSet<String> {
    let all = fs::read_dir(before(place)).unwrap();
    all.map(|one| one.unwrap().file_name().into_string().unwrap())
        .collect()
}

fn number(place: &Place) -> i64 {
    let number = place.rows("SELECT CAST(user_version AS TEXT) FROM pragma_user_version");
    number[0].parse().unwrap()
}

/// Makes the data older, and says which number it has then.
fn make_older(place: &Place) -> i64 {
    let older = number(place) - 1;
    place.rows(&format!("PRAGMA user_version = {older}"));
    older
}

fn save_of(orchard: &Orchard, task: &str) -> String {
    let task = orchard.task(task);
    text(&phase(&task, PART)["save"]["commit"]).into()
}

/// `orchard go-back` with these words, and this typed.
fn go_back(place: &Place, words: &[&str], typed: &str, die_at: &str) -> Output {
    let mut asked = Command::new(own(env!("CARGO_BIN_EXE_orchard")))
        .arg("go-back")
        .args(words)
        .arg("--data")
        .arg(place.data())
        .env("ORCHARD_DIE_AT", die_at)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    // One that asks nothing can be over by now.
    let _ = asked.stdin.take().unwrap().write_all(typed.as_bytes());
    asked.wait_with_output().unwrap()
}

/// Goes back, and gives the folder with everything newer.
fn went_back(place: &Place, words: &[&str], typed: &str) -> PathBuf {
    let done = go_back(place, words, typed, "");
    let said = String::from_utf8_lossy(&done.stdout).into_owned();
    let why = String::from_utf8_lossy(&done.stderr);
    assert!(done.status.success(), "{said}{why}");
    let newest = newer(place).pop_last().unwrap();
    assert!(said.contains(newest.to_str().unwrap()), "{said}");
    newest
}

fn not_back(place: &Place, words: &[&str], typed: &str) -> String {
    let done = go_back(place, words, typed, "");
    assert!(!done.status.success());
    String::from_utf8(done.stderr).unwrap()
}

fn newer(place: &Place) -> BTreeSet<PathBuf> {
    // No worker and no check may read what is in there.
    let all = fs::read_dir(place.data().join("private")).unwrap();
    let all = all.map(|one| one.unwrap().path().canonicalize().unwrap());
    all.filter(|path| {
        path.file_name()
            .unwrap()
            .to_str()
            .unwrap()
            .starts_with("newer-")
    })
    .collect()
}

/// Starts it where it ends by itself.
fn ends(place: &Place, variable: (&str, &str)) -> Output {
    Command::new(own(env!("CARGO_BIN_EXE_orchard")))
        .args(["serve", "--port", "0", "--web", "/nowhere", "--data"])
        .arg(place.data())
        .env(variable.0, variable.1)
        .output()
        .unwrap()
}

#[test]
fn after_an_upgrade_the_older_orchard_goes_on_from_where_it_was() {
    let place = Place::new();
    let newer = "write Newer.txt Newer\ncall save_progress {\"note\": \"Newer\"}\n\
                 write Unsaved.txt Unsaved\nhang\n";
    place.script("implement", &format!("{}== run 2\n{newer}", steps("Older")));
    let orchard = Orchard::start(&place);
    let project = orchard.add_project(&place);
    let task = orchard.add_task(&project, "Quiet hours");
    orchard.start_phase(&task, PART);
    orchard.until_status(&task, PART, "stopped");
    let older = save_of(&orchard, &task);
    orchard.stop();
    let number = make_older(&place);

    let orchard = Orchard::start(&place);
    assert_eq!(copies(&place), [format!("data-{number}")].into());
    orchard.resume(&task, PART);
    let run = place.data().join("work/p3-2");
    orchard.until(&task, PART, |_| run.join("Unsaved.txt").exists());
    let newer = save_of(&orchard, &task);
    assert_ne!(newer, older);
    // The next run of the older Orchard gets the same name as the one that this leaves.
    orchard.signal("-KILL");
    orchard.died();
    assert!(run.join("Unsaved.txt").exists());

    let kept = went_back(&place, &[], &format!("{number}\n"));
    assert_eq!(self::number(&place), number);
    assert!(kept.join("work/p3-2/Unsaved.txt").exists());
    let copy = fs::read_dir(kept.join("private/projects")).unwrap().next();
    let copy = copy.unwrap().unwrap().path();
    assert_eq!(git(&copy, &["cat-file", "-t", &newer]), "commit");

    let again = "write Again.txt Again\ncall save_progress {\"note\": \"Again\"}\n\
                 call finish_phase {\"summary\": \"Done\", \"gaps\": []}\nfinish\n";
    place.script("implement", &format!("{}== run 2\n{again}", steps("Older")));
    let orchard = Orchard::start(&place);
    assert_eq!(save_of(&orchard, &task), older);
    orchard.resume(&task, PART);
    let done = orchard.until_status(&task, PART, "result");
    let log = orchard.log_text(phase(&done, PART));
    assert!(!log.contains("no worker of this phase saved"), "{log}");
    orchard.until_checked(&task, PART);
    let accepted = orchard.accept(&task, PART, true);
    let branch = text(&phase(&accepted, PART)["branch"]).to_owned();
    let files = place.git(&["ls-tree", "--name-only", &branch]);
    let has = |name: &str| files.lines().any(|line| line == format!("{name}.txt"));
    assert!(has("Older") && has("Again"), "{files}");
    assert!(!has("Newer") && !has("Unsaved"), "{files}");
    orchard.stop();

    // A second time, from the upgrade that this start was.
    let second = went_back(&place, &[&number.to_string()], "");
    assert_ne!(second, kept);
    assert_eq!(self::newer(&place), [kept, second].into());
    let orchard = Orchard::start(&place);
    assert_eq!(save_of(&orchard, &task), older);
    orchard.stop();
}

#[test]
fn going_back_changes_nothing_without_a_whole_copy_that_the_owner_names() {
    let place = Place::new();
    let orchard = Orchard::start(&place);
    let why = not_back(&place, &["1"], "");
    assert!(why.contains("Another Orchard already runs"), "{why}");
    orchard.stop();
    let why = not_back(&place, &[], "");
    assert!(why.contains("There is no copy"), "{why}");

    let older = make_older(&place);
    Orchard::start(&place).stop();
    let is_as_before = || {
        assert_eq!(number(&place), older + 1);
        assert_eq!(newer(&place), [].into());
        assert!(!place.data().join("private/going-back").exists());
    };
    let why = not_back(&place, &["1"], "");
    assert!(
        why.contains("There is no copy 1, so nothing was changed"),
        "{why}"
    );
    is_as_before();
    let why = not_back(&place, &[], "99\n");
    assert!(
        why.contains("There is no copy 99, so nothing was changed"),
        "{why}"
    );
    is_as_before();
    let left = go_back(&place, &[], "\n", "");
    let said = String::from_utf8(left.stdout).unwrap();
    assert!(
        left.status.success() && said.contains(&format!("  {older}")),
        "{said}"
    );
    assert!(said.contains("Nothing was changed."), "{said}");
    is_as_before();

    let copy = before(&place).join(format!("data-{older}/orchard.db"));
    let whole = fs::read(&copy).unwrap();
    fs::write(&copy, &whole[..whole.len() / 2]).unwrap();
    let why = not_back(&place, &[&older.to_string()], "");
    assert!(why.contains("nothing was changed"), "{why}");
    is_as_before();
    Orchard::start(&place).stop();

    // The data is that old already.
    fs::write(&copy, whole).unwrap();
    make_older(&place);
    let why = not_back(&place, &[&older.to_string()], "");
    assert!(why.contains("There is no copy"), "{why}");
}

#[test]
fn going_back_can_break_off_after_every_step() {
    let place = Place::new();
    Orchard::start(&place).stop();
    let older = make_older(&place).to_string();
    let mark = |all: &[&str], name: &str| {
        for folder in all {
            let folder = place.data().join(folder);
            fs::create_dir_all(&folder).unwrap();
            fs::write(folder.join(name), name).unwrap();
        }
    };
    let returns = ["private/projects", "private/notes"];
    mark(&returns, "older");
    let marks = [
        "work",
        "kept",
        "private/runs",
        "private/projects",
        "private/notes",
    ];
    let mut steps = 0;
    loop {
        Orchard::start(&place).stop();
        mark(&marks, "newer");
        let at = format!("going back:{}", steps + 1);
        let done = go_back(&place, &[&older], "", &at);
        let is_over = done.status.success();
        if !is_over {
            steps += 1;
            let said = ends(&place, ("ORCHARD_NOTHING", ""));
            let why = String::from_utf8_lossy(&said.stderr);
            assert!(why.contains("Run `orchard go-back` again"), "{at}: {why}");
            went_back(&place, &[], "");
        }
        assert_eq!(number(&place).to_string(), older, "{at}");
        let newest = newer(&place).pop_last().unwrap();
        for folder in marks {
            let mark = Path::new(folder).join("newer");
            assert!(!place.data().join(&mark).exists(), "{at}: {mark:?}");
            assert!(newest.join(&mark).exists(), "{at}: {mark:?}");
        }
        for folder in returns {
            let mark = place.data().join(folder).join("older");
            assert!(mark.exists(), "{at}: {mark:?}");
        }
        assert!(newest.join("private/orchard.db").exists(), "{at}");
        if is_over {
            break;
        }
    }
    assert_eq!(steps, 11);
}

#[test]
fn a_kill_in_the_middle_costs_no_copy_and_only_the_last_three_stay() {
    let place = Place::new();
    Orchard::start(&place).stop();
    let number = make_older(&place);
    // The last two are the owner's.
    let owned = ["data-1-keep", "data-3 copy"];
    for old in ["data-1", "data-2", "data-3"].iter().chain(&owned) {
        fs::create_dir_all(before(&place).join(old)).unwrap();
    }
    fs::set_permissions(before(&place), fs::Permissions::from_mode(0o700)).unwrap();
    // As the Host left it that died while it copied.
    fs::create_dir_all(before(&place).join("new/projects")).unwrap();
    let made = format!("data-{number}");
    for _ in 0..2 {
        let said = ends(&place, ("ORCHARD_DIE_AT", "upgraded")).stdout;
        let said = String::from_utf8(said).unwrap();
        assert!(
            said.contains(&made) && said.contains("orchard go-back"),
            "{said}"
        );
        assert_eq!(self::number(&place), number, "it was already upgraded");
        let all = ["data-1", "data-2", "data-3", &made].map(String::from);
        assert_eq!(
            copies(&place),
            all.into_iter().chain(owned.map(String::from)).collect()
        );
    }
    Orchard::start(&place).stop();
    assert_eq!(self::number(&place), number + 1);
    let left = ["data-2", "data-3", &made].map(String::from);
    assert_eq!(
        copies(&place),
        left.into_iter().chain(owned.map(String::from)).collect()
    );

    // Nothing is copied without an upgrade.
    fs::remove_dir_all(before(&place)).unwrap();
    Orchard::start(&place).stop();
    assert!(!before(&place).exists());
}

#[test]
fn without_a_copy_nothing_is_upgraded() {
    let place = Place::new();
    Orchard::start(&place).stop();
    let number = make_older(&place);
    fs::write(before(&place), "In the way").unwrap();
    let said = ends(&place, ("ORCHARD_NOTHING", ""));
    assert!(!said.status.success());
    let why = String::from_utf8_lossy(&said.stderr);
    assert!(why.contains("so nothing was changed"), "{why}");
    assert!(why.contains("is not a folder"), "{why}");
    assert_eq!(self::number(&place), number);

    fs::remove_file(before(&place)).unwrap();
    Orchard::start(&place).stop();
    assert_eq!(self::number(&place), number + 1);
}
