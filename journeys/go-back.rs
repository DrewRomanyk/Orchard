//! An upgrade changes the data for good, so Orchard keeps what was there before. The older Orchard is
//! this one here, with data that has a smaller number.

mod program;

use std::{
    collections::BTreeSet,
    fs,
    os::unix::fs::PermissionsExt,
    path::{Path, PathBuf},
    process::{Command, Output},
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

/// The commands of the guide, for this data.
fn go_back(place: &Place, number: i64) {
    let guide = fs::read_to_string(
        Path::new(env!("CARGO_MANIFEST_DIR")).join("../../docs/start-on-linux.md"),
    );
    let guide = guide.unwrap();
    let part = guide.split("### Go back to the older Orchard").nth(1);
    let commands = part.and_then(|part| part.split("```sh").nth(1)?.split("```").next());
    let folder = "~/.local/share/orchard/private";
    let commands = commands.unwrap();
    assert!(commands.contains(folder) && commands.contains("data-35"));
    let commands = commands
        .replace(folder, "\"$PRIVATE\"")
        .replace("data-35", &format!("data-{number}"));
    let done = Command::new("sh")
        .args(["-ec", &commands])
        .env("PRIVATE", place.data().join("private"))
        .status();
    assert!(done.unwrap().success());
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
    let all = format!("{}== run 2\n{}", steps("Older"), steps("Newer"));
    place.script("implement", &all);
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
    orchard.until_status(&task, PART, "stopped");
    let newer = save_of(&orchard, &task);
    assert_ne!(newer, older);
    orchard.stop();

    go_back(&place, number);
    assert_eq!(self::number(&place), number);
    let again = "write Again.txt Again\ncall save_progress {\"note\": \"Again\"}\n\
                 call finish_phase {\"summary\": \"Done\", \"gaps\": []}\nfinish\n";
    place.script("implement", &format!("{}== run 2\n{again}", steps("Older")));
    let orchard = Orchard::start(&place);
    assert_eq!(save_of(&orchard, &task), older);
    orchard.resume(&task, PART);
    let done = orchard.until_status(&task, PART, "result");
    let log = orchard.log_text(phase(&done, PART));
    assert!(!log.contains("no worker of this phase saved"), "{log}");
    // What the newer one did is not in it, and nothing of it is lost.
    let accepted = orchard.accept(&task, PART, true);
    let branch = text(&phase(&accepted, PART)["branch"]).to_owned();
    let files = place.git(&["ls-tree", "--name-only", &branch]);
    let has = |name: &str| files.lines().any(|line| line == format!("{name}.txt"));
    assert!(has("Older") && has("Again") && !has("Newer"), "{files}");
    let kept = place.data().join("private/newer/projects");
    let copy = fs::read_dir(kept).unwrap().next().unwrap().unwrap().path();
    assert_eq!(git(&copy, &["cat-file", "-t", &newer]), "commit");
    orchard.stop();
}

#[test]
fn a_kill_in_the_middle_costs_no_copy_and_only_the_last_three_stay() {
    let place = Place::new();
    Orchard::start(&place).stop();
    let number = make_older(&place);
    for old in ["data-1", "data-2", "data-3"] {
        fs::create_dir_all(before(&place).join(old)).unwrap();
    }
    fs::set_permissions(before(&place), fs::Permissions::from_mode(0o700)).unwrap();
    // As the Host left it that died while it copied.
    fs::create_dir_all(before(&place).join("new/projects")).unwrap();
    let made = format!("data-{number}");
    for _ in 0..2 {
        ends(&place, ("ORCHARD_DIE_AT", "upgraded"));
        assert_eq!(self::number(&place), number, "it was already upgraded");
        let all = ["data-1", "data-2", "data-3", &made].map(String::from);
        assert_eq!(copies(&place), all.into());
    }
    Orchard::start(&place).stop();
    assert_eq!(self::number(&place), number + 1);
    let left = ["data-2", "data-3", &made].map(String::from);
    assert_eq!(copies(&place), left.into());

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
