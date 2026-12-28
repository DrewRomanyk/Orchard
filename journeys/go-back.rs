//! An upgrade changes the data for good, so Orchard keeps what was there before. The older Orchard is
//! this one here, with data that has a smaller number.
#![cfg_attr(on_a_mac_too, doc = "Copies and moves whole folders")]

mod program;
#[allow(dead_code)] // Each journey uses its own part of it.
mod switch;

use std::{
    collections::BTreeSet,
    fs,
    io::Write,
    os::unix::fs::PermissionsExt,
    path::{Path, PathBuf},
    process::{Command, Output, Stdio},
};

use program::*;
use serde_json::{Value, json};
use switch::*;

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

/// `orchard go-back` with this number in a terminal, and this typed.
fn in_a_terminal(place: &Place, number: i64, typed: &str) -> String {
    let pair = "import os, pty, subprocess, sys\n\
                ours, theirs = pty.openpty()\n\
                os.write(ours, sys.argv[1].encode() + b'\\n')\n\
                sys.exit(subprocess.run(sys.argv[2:], stdin=theirs).returncode)";
    let asked = Command::new("python3")
        .args(["-c", pair, typed])
        .arg(own(env!("CARGO_BIN_EXE_orchard")))
        .args(["go-back", &number.to_string(), "--data"])
        .arg(place.data())
        .output()
        .unwrap();
    let why = String::from_utf8_lossy(&asked.stderr);
    assert!(asked.status.success(), "{why}");
    String::from_utf8(asked.stdout).unwrap()
}

fn not_back(place: &Place, words: &[&str], typed: &str) -> String {
    let done = go_back(place, words, typed, "");
    assert!(!done.status.success());
    String::from_utf8(done.stderr).unwrap()
}

/// What Orchard tells the owner to run.
fn the_command(place: &Place) -> String {
    let data = place.data().canonicalize().unwrap();
    format!("orchard go-back --data {}", data.display())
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

    // Nobody saw its agent end.
    let why = not_back(&place, &[], &format!("{number}\n"));
    assert!(
        why.contains("Implement of \"Quiet hours\", run p3-2\n"),
        "{why}"
    );
    let same = format!("{} --runs-may-go-on", the_command(&place));
    assert!(why.contains(&same), "{why}");
    assert_eq!(self::number(&place), number + 1);
    assert!(run.join("Unsaved.txt").exists());

    let kept = went_back(&place, &["--runs-may-go-on"], &format!("{number}\n"));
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

/// An Orchard before number 58 knows no snooze. What it had put away is settled after the update, and
/// is as it was after going back.
#[test]
fn a_thread_that_was_put_away_stays_so_through_an_update_and_back() {
    let place = Place::new();
    place.script(
        "thread",
        "call take_messages {}\ncall reply_to_owner {\"answers\": 1, \"text\": \"Yes.\"}\n\
         call finish {\"note\": \"Said so\"}\nfinish\n",
    );
    let orchard = Orchard::start(&place);
    orchard.allow_spending();
    let begin = json!({ "text": "Is it?", "accountId": STAND_IN, "signedIn": STAND_IN });
    let id = text(&orchard.tap("/api/threads", &begin)["id"]).to_owned();
    let thread = |orchard: &Orchard| orchard.get(&format!("/api/threads/{id}"));
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(60);
    let answered = loop {
        let now = thread(&orchard);
        if now["status"] == "idle" && now["isEnding"] == false {
            break now;
        }
        assert!(std::time::Instant::now() < deadline, "{now:#}");
        std::thread::sleep(std::time::Duration::from_millis(40));
    };
    let away = format!("/api/threads/{id}/away");
    let put =
        json!({ "newest": answered["newest"], "generation": 1, "working": false, "away": true });
    orchard.tap(&away, &put);
    orchard.stop();
    let as_before = [
        "DROP TRIGGER threads_away_update",
        "ALTER TABLE threads_away DROP COLUMN back",
        "ALTER TABLE threads_away DROP COLUMN until",
        "DROP TABLE wished_in",
    ];
    for change in as_before {
        place.rows(change);
    }
    let older = make_older(&place);

    let orchard = Orchard::start(&place);
    assert_eq!(copies(&place), [format!("data-{older}")].into());
    assert_eq!(thread(&orchard)["place"], "settled");
    let tomorrow = std::time::SystemTime::UNIX_EPOCH
        .elapsed()
        .unwrap()
        .as_millis()
        + 86_400_000;
    let mut snooze = put.clone();
    snooze["until"] = json!(u64::try_from(tomorrow).unwrap());
    assert_eq!(orchard.tap(&away, &snooze)["place"], "snoozed");
    orchard.stop();

    went_back(&place, &[], &format!("{older}\n"));
    assert_eq!(number(&place), older);
    let kept = place.rows("SELECT id FROM threads_away");
    assert_eq!(kept, [&*id]);
    let columns = place.rows("SELECT name FROM pragma_table_info('threads_away')");
    assert!(!columns.contains(&"until".into()), "{columns:?}");
    let orchard = Orchard::start(&place);
    assert_eq!(thread(&orchard)["place"], "settled");
    orchard.stop();
}

/// Data from before number 52 does not say whom a run worked for. That counts again after every update,
/// also after one that was undone. So an answer to such a run is kept, and the owner continues it.
#[test]
fn after_going_back_and_updating_again_an_open_question_waits_for_the_owner() {
    let place = Place::new();
    place.script("implement", ASKS);
    let orchard = Orchard::start(&place);
    let project = orchard.add_project(&place);
    let task = orchard.add_task(&project, "Quiet hours");
    orchard.start_phase(&task, PART);
    orchard.until_status(&task, PART, "asks");
    orchard.stop();
    place.rows("UPDATE runs SET signed_in=NULL RETURNING phase");
    let number = make_older(&place);
    place.script(
        "implement",
        "call take_messages {}\ncall finish_phase {\"summary\": \"Done\", \"gaps\": []}\nfinish\n",
    );
    let answered = |orchard: &Orchard| {
        let (path, body) = answer_and_go_on(orchard, &orchard.task(&task));
        orchard.tap(&path, &body);
        let ended = |phase: &Value| phase["goesOn"]["holds"] == false;
        let shown = orchard.until(&task, PART, ended);
        assert_eq!(shown["requests"][0]["state"], "answered");
        std::thread::sleep(std::time::Duration::from_millis(600));
        let shown = orchard.task(&task);
        assert_eq!(phase(&shown, PART)["run"]["generation"], 1);
        assert_eq!(phase(&shown, PART)["status"], "continue");
    };

    let orchard = Orchard::start(&place);
    answered(&orchard);
    orchard.stop();
    went_back(&place, &[], &format!("{number}\n"));
    assert_eq!(self::number(&place), number);

    let orchard = Orchard::start(&place);
    let again = orchard.task(&task);
    assert_eq!(open_question(&again)["state"], "open", "as it was then");
    answered(&orchard);
    orchard.resume(&task, PART);
    orchard.until_status(&task, PART, "result");
    orchard.stop();
}

/// The copy still has a yes that the owner took back since, and one that was used since.
#[test]
fn going_back_brings_no_used_or_withdrawn_yes_back() {
    let place = Place::new();
    let does = "call finish_phase {\"summary\": \"Done\", \"gaps\": []}\nfinish\n";
    for script in ["implement", "verify"] {
        place.script(script, does);
    }
    let orchard = Orchard::start(&place);
    orchard.allow_spending();
    let project = orchard.add_project_with(&place, &json!([]));
    let titles = ["Used", "Withdrawn"];
    let [used, withdrawn] = titles.map(|title| orchard.add_task(&project, title));
    for task in [&used, &withdrawn] {
        orchard.start_phase(task, PART);
        orchard.until_status(task, PART, "result");
        let (path, body) = by_itself(&orchard, &orchard.task(task), STAND_IN, &["Verify"]);
        orchard.tap(&path, &body);
    }
    orchard.stop();
    let number = make_older(&place);
    let open = || place.rows("SELECT task FROM beforehand WHERE ended IS NULL ORDER BY number");
    assert_eq!(open(), [used.clone(), withdrawn.clone()]);

    let orchard = Orchard::start(&place);
    let ask = json!({ "number": orchard.task(&withdrawn)["startsItself"]["number"] });
    orchard.tap(&format!("/api/tasks/{withdrawn}/ask-first"), &ask);
    orchard.accept(&used, PART, true);
    orchard.until_status(&used, "Verify", "result");
    orchard.stop();
    went_back(&place, &[], &format!("{number}\n"));
    assert_eq!(self::number(&place), number);
    assert_eq!(open(), [""; 0], "the older Orchard finds none either");

    let orchard = Orchard::start(&place);
    for task in [&used, &withdrawn] {
        assert_eq!(orchard.task(task)["startsItself"]["holds"], false);
        orchard.accept(task, PART, true);
    }
    // Only their own tap starts it. By then the Host has looked several times for what may start.
    std::thread::sleep(std::time::Duration::from_millis(900));
    for task in [&used, &withdrawn] {
        let shown = orchard.task(task);
        assert_eq!(phase(&shown, "Verify")["status"], "ready");
        assert_eq!(phase(&shown, "Verify")["run"], Value::Null);
    }
    orchard.start_phase(&withdrawn, "Verify");
    orchard.until_status(&withdrawn, "Verify", "result");
    orchard.stop();
}

/// The Orchard of before. With `ORCHARD_OLDER` it is really an older program, by its path.
fn start_older(place: &Place) -> Orchard {
    match std::env::var_os("ORCHARD_OLDER") {
        Some(program) => Orchard::start_build(Path::new(&program), place, None),
        None => Orchard::start(place),
    }
}

/// What the owner allowed once goes on acting for ever. So a copy must not bring one back that they took
/// back since, and only the newer data knows which. All of these end, and the owner agrees again.
#[test]
fn going_back_lets_nothing_act_that_the_owner_only_allowed_before() {
    let outside = Outside::new();
    let place = &outside.place;
    let orchard = start_older(place);
    let project = orchard.add_project(place);
    let task = orchard.add_task(&project, "New menu");
    orchard.add_lead(&project);
    let lead = json!({ "accountId": STAND_IN, "startsItself": true });
    assert_eq!(shown_lead(&orchard)["startsItself"], true);
    agree(&orchard);
    let artifact = link(&orchard, &outside, "new-menu", &task);
    let rules = format!("/api/projects/{project}/rules");
    let rule = json!({
        "kindId": "example/switch-file", "action": "set_percent", "who": "by_itself",
        "conditions": [{ "field": "test", "is": "passed" }],
        "input": [{ "name": "percent", "is": 50 }],
        "shown": shown(&orchard)["shown"], "number": 0,
    });
    let there = orchard.tap(&rules, &rule);
    orchard.tap("/api/readers", &json!({ "name": "My notes" }));
    orchard.stop();
    let number = match std::env::var_os("ORCHARD_OLDER") {
        Some(_) => self::number(place),
        None => make_older(place),
    };
    assert!(number < orchard_store::VERSION);

    // The owner takes all of it back.
    let orchard = Orchard::start(place);
    let kind = shown(&orchard);
    let mut none = rule.clone();
    none.as_object_mut().unwrap().remove("who");
    none["number"] = there["rules"][0]["number"].clone();
    assert_eq!(orchard.tap(&rules, &none)["rules"], json!([]));
    let off = json!({ "startsItself": false, "was": lead });
    orchard.tap(&format!("/api/projects/{project}/lead"), &off);
    let reader = orchard.get("/api/readers")[0]["id"].clone();
    let path = format!("/api/readers/{}/take-back", text(&reader));
    orchard.tap(&path, &json!({}));
    orchard.tap(
        &format!("{KIND}/take-back"),
        &json!({ "at": kind["yesAt"] }),
    );
    orchard.stop();
    went_back(place, &[], &format!("{number}\n"));
    assert_eq!(self::number(place), number);

    let version = place.rows("SELECT version FROM artifacts").remove(0);
    outside.change("new-menu", |switch| {
        switch["test"] = json!({ "about": version, "says": "passed" });
    });
    let asked = outside.asked().len();
    // It is time for another look.
    place.sql("UPDATE artifacts SET asked_at=NULL, not_before=NULL");
    let orchard = start_older(place);
    std::thread::sleep(std::time::Duration::from_secs(2));
    assert_eq!(outside.says("new-menu")["percent"], 10);
    assert_eq!(outside.asked().len(), asked, "its program ran");
    assert_eq!(orchard.get(&rules)["rules"], json!([]));
    assert_eq!(shown_lead(&orchard)["startsItself"], false);
    assert_eq!(orchard.get("/api/readers"), json!([]));
    let files = fs::read_dir(place.data().join("private/readers")).unwrap();
    assert_eq!(
        files.count(),
        0,
        "a tool that was taken away can read again"
    );

    // Agreeing to the kind again is no yes to the rule.
    agree(&orchard);
    look(&orchard, &artifact);
    std::thread::sleep(std::time::Duration::from_millis(900));
    assert_eq!(outside.says("new-menu")["percent"], 10);
    // The owner can allow each of them again.
    let mut again = rule;
    again["shown"] = shown(&orchard)["shown"].clone();
    orchard.tap(&rules, &again);
    look(&orchard, &artifact);
    until("acted", || {
        (outside.says("new-menu")["percent"] == 50).then_some(())
    });
    orchard.stop();
}

/// Orchard adds accepted work to the repository by itself, also later if something was in the way. The
/// owner can have taken their yes back in between, and the older Orchard would add it all the same.
#[test]
fn accepted_work_that_the_owner_took_back_since_does_not_arrive_after_going_back() {
    for since in ["reopened", "dropped", "unreadable", "nothing"] {
        let place = Place::new();
        let done = "call finish_phase {\"summary\": \"Done\", \"gaps\": []}\nfinish\n";
        place.script(
            "implement",
            &format!("== run 1\nwrite quiet.txt Hush\n{done}== run 2\nwrite quiet.txt Low\n{done}"),
        );
        place.script("verify", done);
        let orchard = start_older(&place);
        let project = orchard.add_project_with(&place, &json!([]));
        let task = orchard.add_task(&project, "Quiet hours");
        orchard.start_phase(&task, PART);
        let view = orchard.until_status(&task, PART, "result");
        let branch = text(&phase(&view, PART)["branch"]).to_owned();
        place.git(&["branch", &branch, "main"]);
        let implement = phase(&orchard.accept(&task, PART, true), PART).clone();
        assert_eq!(implement["delivery"]["state"], "failed", "{implement}");
        orchard.start_phase(&task, "Verify");
        orchard.until_status(&task, "Verify", "result");
        let view = orchard.accept(&task, "Verify", true);
        let verify = phase(&view, "Verify").clone();
        orchard.stop();
        let number = match std::env::var_os("ORCHARD_OLDER") {
            Some(_) => self::number(&place),
            None => make_older(&place),
        };

        let orchard = Orchard::start(&place);
        match since {
            "dropped" => {
                let body = dropping(&orchard.task(&task));
                orchard.tap(&format!("/api/tasks/{task}/drop"), &body);
            }
            "reopened" => {
                let reopen = json!({
                    "resultId": implement["result"]["id"], "publication": 1, "undoes": [verify["result"]["id"]], "closes": [],
                    "saves": [{ "phaseId": verify["id"], "number": verify["save"]["number"] }],
                    "note": "No, not like this.",
                });
                let path = format!("/api/phases/{}/reopen", text(&implement["id"]));
                orchard.tap(&path, &reopen);
            }
            _ => {}
        }
        orchard.stop();
        place.git(&["branch", "-D", &branch]);
        let arguments: &[&str] = match since {
            "unreadable" => {
                fs::write(place.data().join("private/orchard.db"), "nothing").unwrap();
                &["--runs-may-go-on"]
            }
            _ => &[],
        };
        went_back(&place, arguments, &format!("{number}\n"));

        let there = || place.git(&["for-each-ref", "--format=%(refname:short)", "refs/heads"]);
        let orchard = start_older(&place);
        if since == "nothing" {
            until("arrived", || there().contains(&branch).then_some(()));
            let view = orchard.task(&task);
            assert_eq!(phase(&view, PART)["status"], "done", "{view}");
            assert_eq!(phase(&view, "Verify")["status"], "done", "{view}");
            orchard.stop();
            continue;
        }
        std::thread::sleep(std::time::Duration::from_secs(2));
        assert!(!there().contains(&branch), "{since}: it came by itself");
        let view = orchard.task(&task);
        assert_eq!(phase(&view, PART)["status"], "stopped", "{view}");
        // Verify looked at the work that the owner did not want.
        assert_eq!(phase(&view, "Verify")["status"], "blocked", "{view}");
        let inbox = orchard.get("/api/inbox").to_string();
        assert!(inbox.contains("You accepted this work"), "{inbox}");
        let (path, mut again) = resume(&view, PART);
        if number < 54 {
            // An older program with `ORCHARD_OLDER` still asked for this.
            again["reviewed"] = false.into();
        }
        orchard.tap(&path, &again);
        orchard.until(&task, PART, |one| {
            one["status"] == "result" && one["run"]["generation"] == 2
        });
        let view = orchard.accept(&task, PART, true);
        assert_eq!(
            phase(&view, PART)["delivery"]["state"],
            "delivered",
            "{view}"
        );
        assert_eq!(phase(&view, "Verify")["status"], "continue", "{view}");
        let file = format!("{branch}:quiet.txt");
        assert!(place.git(&["show", &file]).contains("Low"));
        orchard.stop();
    }
}

fn shown_lead(orchard: &Orchard) -> Value {
    orchard.get("/api/projects")[0]["lead"].clone()
}

/// A copy from before there was any of this has nothing to end.
#[test]
fn an_older_copy_without_approvals_goes_back_as_before() {
    let place = Place::new();
    let orchard = Orchard::start(&place);
    orchard.stop();
    place.rows("DROP VIEW task_paces; DROP TABLE beforehand_phases; DROP TABLE beforehand");
    let number = make_older(&place);
    Orchard::start(&place).stop();
    went_back(&place, &[], &format!("{number}\n"));
    assert_eq!(self::number(&place), number);
    Orchard::start(&place).stop();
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

    fs::create_dir_all(place.data().join("private/projects")).unwrap();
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
    for typed in ["\n", "99\n", "no\n"] {
        let left = go_back(&place, &[], typed, "");
        let said = String::from_utf8(left.stdout).unwrap();
        assert!(left.status.success(), "{said}");
        let data = place.data().canonicalize().unwrap();
        let shown = format!("the data in {}:\n  {older}", data.display());
        assert!(said.contains(&shown), "{said}");
        for asked_again in [
            "asks you again",
            "work that starts by itself, with its next tries",
            "the rules for what happens without asking you",
            "a Lead that starts by itself",
            "accounts that start work by themselves, and their budget",
            "people whose comments go to an agent",
            "plugins with their accounts",
            "connect each of them again",
            "is open again, with the phases after it, if you opened it again",
            "Checks that still waited do not run.",
            "A project that you paused",
        ] {
            assert!(said.contains(asked_again), "{asked_again}: {said}");
        }
        assert!(said.contains("Nothing was changed."), "{said}");
        is_as_before();
    }
    let said = in_a_terminal(&place, older, "no");
    assert!(said.contains(&format!("go back to {older}")), "{said}");
    assert!(said.contains("asks you again"), "{said}");
    assert!(said.contains("Nothing was changed."), "{said}");
    is_as_before();

    let copy = before(&place).join(format!("data-{older}/orchard.db"));
    let whole = fs::read(&copy).unwrap();
    let is_not_whole = || {
        let why = not_back(&place, &[&older.to_string()], "");
        assert!(
            why.contains("is no whole copy") && why.contains("nothing was changed"),
            "{why}"
        );
        is_as_before();
    };
    fs::write(&copy, &whole[..whole.len() / 2]).unwrap();
    is_not_whole();
    Orchard::start(&place).stop();
    fs::write(&copy, whole).unwrap();
    let (part, away) = (copy.with_file_name("projects"), place.path("away"));
    fs::rename(&part, &away).unwrap();
    is_not_whole();
    fs::rename(&away, &part).unwrap();
    let list = copy.with_file_name("parts");
    let parts = fs::read_to_string(&list).unwrap();
    assert!(parts.lines().any(|name| name == "projects"), "{parts}");
    fs::rename(&list, &away).unwrap();
    is_not_whole();
    fs::rename(&away, &list).unwrap();

    // The data is that old already.
    make_older(&place);
    let why = not_back(&place, &[&older.to_string()], "");
    assert!(why.contains("There is no copy"), "{why}");

    place.rows("PRAGMA user_version = 99");
    let why = not_back(&place, &[&older.to_string()], "");
    let data = place.data().canonicalize().unwrap();
    let whose = format!("/orchard' go-back --data {}", data.display());
    assert!(why.contains(&whose), "{why}");
    let why = String::from_utf8(ends(&place, ("ORCHARD_NOTHING", "")).stderr).unwrap();
    assert!(why.contains("with `go-back`"), "{why}");
}

/// Data that nobody can read is a reason to go back, and also hides what still works.
#[test]
fn going_back_from_data_that_nobody_can_read_needs_a_word_and_says_when_it_is_half_done() {
    let place = Place::new();
    Orchard::start(&place).stop();
    let older = make_older(&place);
    Orchard::start(&place).stop();
    let database = place.data().join("private/orchard.db");
    fs::write(&database, "Nobody can read this.").unwrap();
    let word = older.to_string();
    let why = not_back(&place, &[&word], "");
    assert!(why.contains("Nobody can read in this data"), "{why}");
    let same = format!("{} {older} --runs-may-go-on", the_command(&place));
    assert!(why.contains(&same), "{why}");
    assert!(!place.data().join("private/going-back").exists());

    let words = [&*word, "--runs-may-go-on"];
    let broke_off = go_back(&place, &words, "", "going back:1");
    assert!(!broke_off.status.success());
    let step = place.data().join("private/going-back/newer");
    let mode = |mode| fs::set_permissions(&step, fs::Permissions::from_mode(mode)).unwrap();
    mode(0o644);
    let why = not_back(&place, &[], "");
    assert!(
        why.contains("Going back has begun and is not finished."),
        "{why}"
    );
    assert!(why.contains("going-back/newer"), "{why}");
    assert!(why.contains(&the_command(&place)), "{why}");
    mode(0o600);
    let kept = went_back(&place, &[], "");
    assert_eq!(number(&place), older);
    let kept = fs::read_to_string(kept.join("private/orchard.db")).unwrap();
    assert_eq!(kept, "Nobody can read this.");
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
        "private/conversations",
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
            assert!(why.contains(&the_command(&place)), "{at}: {why}");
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
    assert_eq!(steps, 12);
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
            said.contains(&made) && said.contains(&the_command(&place)),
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

#[test]
fn going_back_across_both_steps_restores_the_original_rules_and_sendings() {
    let place = Place::new();
    fs::create_dir_all(place.data()).unwrap();
    fs::set_permissions(place.data(), fs::Permissions::from_mode(0o700)).unwrap();
    place.new_database(include_str!("from-44.sql"));
    let named = "SELECT count(*) FROM pragma_table_info('tasks') WHERE name='number'";
    let names = "SELECT i.key || '-' || t.number FROM tasks t JOIN identities i
        ON i.space=t.space AND i.project=t.project ORDER BY t.rowid";
    let columns = || {
        let count = |table: &str, column: &str| {
            place
                .number(&format!(
                    "SELECT count(*) FROM pragma_table_info('{table}') WHERE name='{column}'"
                ))
                .unwrap()
        };
        (
            count("action_rules", "binds"),
            count("proposals", "message"),
        )
    };
    let sent = || place.rows("SELECT title || text FROM sendings");
    let before = sent();
    assert_eq!((number(&place), columns()), (44, (0, 0)));
    Orchard::start(&place).stop();
    assert_eq!(
        (number(&place), columns()),
        (orchard_store::VERSION, (1, 1))
    );
    assert_eq!(copies(&place), ["data-44".to_owned()].into());
    assert_eq!(place.rows(names), ["BEL-1", "BEL-2"]);
    let counts = || {
        place.rows(
            "SELECT 'rule' FROM action_rules WHERE ended_at IS NULL
            UNION ALL SELECT 'kind' FROM kind_yes WHERE ended_at IS NULL
            UNION ALL SELECT 'different' FROM kind_overrides WHERE ended_at IS NULL
            UNION ALL SELECT DISTINCT 'account' FROM accounts WHERE balanced=1",
        )
    };
    assert_eq!(counts(), ["rule", "kind", "different", "account"]);
    went_back(&place, &[], "44\n");
    assert_eq!((number(&place), columns()), (44, (0, 0)));
    assert_eq!(place.number(named), Some(0));
    assert_eq!(sent(), before);
    assert_eq!(counts(), [""; 0], "it would merge by itself again");
}

/// Before 61 the owner could mark no model. What they mark is the same in every browser, and goes with the
/// newer data if they go back.
#[test]
fn marked_models_are_kept_and_data_from_before_them_can_be_upgraded_and_restored() {
    let place = Place::new();
    let orchard = Orchard::start(&place);
    orchard.stop();
    place.rows("DROP TABLE favorites");
    let older = make_older(&place);

    let orchard = Orchard::start(&place);
    assert_eq!(number(&place), orchard_store::VERSION);
    assert_eq!(copies(&place), [format!("data-{older}")].into());
    let marks = || orchard.get("/api/favorites");
    assert_eq!(marks(), json!([]));
    let path = format!("/api/accounts/{STAND_IN}/favorite");
    let set = |id: &str, model: &str, on: bool| json!({"requestId": id, "model": model, "isFavorite": on});
    let of = |models: &[&str]| -> Value {
        let one = |model| json!({"accountId": STAND_IN, "model": model});
        models.iter().map(one).collect()
    };
    let (first, second) = (new_id(), new_id());
    orchard.tap(&path, &set(&first, "opus", true));
    orchard.tap(&path, &set(&new_id(), "gpt-6-sol", true));
    let twice = orchard.tap(&path, &set(&new_id(), "opus", true));
    assert_eq!(twice, of(&["opus", "gpt-6-sol"]), "each once, in order");
    orchard.tap(&path, &set(&second, "opus", false));
    // Its answer was lost, so it comes again after the owner took the mark away.
    assert_eq!(
        orchard.tap(&path, &set(&first, "opus", true)),
        of(&["gpt-6-sol"])
    );

    let (status, why) = orchard.refused(&path, &set(&new_id(), "--model", true));
    assert_eq!(status, 400, "{why}");
    let nobody = "/api/accounts/nobody/favorite";
    assert_eq!(
        orchard.refused(nobody, &set(&new_id(), "opus", true)).0,
        404
    );
    assert_eq!(marks(), of(&["gpt-6-sol"]));
    orchard.stop();

    // It is the owner's, and not a browser's: another start of Orchard still has it.
    let orchard = Orchard::start(&place);
    assert_eq!(orchard.get("/api/favorites"), of(&["gpt-6-sol"]));
    orchard.stop();

    went_back(&place, &[], &format!("{older}\n"));
    assert_eq!(number(&place), older);
    let table = "SELECT count(*) FROM sqlite_master WHERE name = 'favorites'";
    assert_eq!(place.number(table), Some(0));
    let orchard = Orchard::start(&place);
    assert_eq!(orchard.get("/api/favorites"), json!([]));
    orchard.stop();
}
