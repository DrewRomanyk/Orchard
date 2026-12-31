// Guards room, rights, data: a command that is only tried leaves nothing and runs once
// Runs with: room
// In Orchard: no, A local port, and to start a sandbox for a project's checks
//! The owner corrects a project after adding it, and tries a command before it becomes a check.
//! All through the real program, with the sandbox of real checks.

mod program;

use std::{
    fs,
    net::TcpListener,
    thread::sleep,
    time::{Duration, Instant},
};

use program::*;
use serde_json::{Value, json};

const BUILD: &str = "Implement";
const FINISH: &str = "\
call take_messages {}
append quiet.txt x
call finish_phase {\"summary\": \"Quiet\", \"gaps\": [], \"handled\": \"$ids\"}
finish
";

struct Settings {
    place: Place,
    orchard: Orchard,
    path: String,
}

impl Settings {
    fn new(checks: &Value) -> Self {
        Self::on(Place::new(), checks)
    }

    fn on(place: Place, checks: &Value) -> Self {
        let orchard = Orchard::start(&place);
        Self::with(place, orchard, checks)
    }

    fn with(place: Place, orchard: Orchard, checks: &Value) -> Self {
        place.script("implement", FINISH);
        let project = orchard.add_project_with(&place, checks);
        Self {
            place,
            orchard,
            path: format!("/api/projects/{project}"),
        }
    }

    fn restarted(self) -> Self {
        self.orchard.stop();
        let orchard = Orchard::start(&self.place);
        Self { orchard, ..self }
    }

    fn project(&self) -> Value {
        self.orchard.get("/api/projects")[0].clone()
    }

    /// The change that the page would send for this name, branch and list.
    fn change(&self, name: &str, base: &str, checks: &Value) -> Value {
        let was = self.project();
        json!({
            "name": name, "base": base, "checks": checks,
            "was": { "name": was["name"], "base": was["base"], "checks": was["checks"] },
        })
    }

    fn save(&self, checks: &Value) -> Value {
        let change = self.change("Bells", "main", checks);
        (self.orchard).tap(&format!("{}/settings", self.path), &change)
    }

    fn trials(&self) -> String {
        format!("{}/trials", self.path)
    }

    /// Waits for the newest trial to end.
    fn ended(&self) -> Value {
        let began = Instant::now();
        loop {
            let newest = self.orchard.get(&self.trials())[0].clone();
            if newest["state"] != "running" {
                return newest;
            }
            assert!(began.elapsed().as_secs() < 30, "{newest:#}");
            sleep(Duration::from_millis(50));
        }
    }

    /// The tap of the page as it is now.
    fn trial(&self, base: &str, check: Value) -> Value {
        let mut body = json!({ "requestId": new_id(), "check": check, "base": base });
        if let Some(newest) = self.orchard.get(&self.trials()).get(0) {
            body["newest"] = newest["id"].clone();
        }
        body
    }

    fn try_on(&self, base: &str, check: Value) -> Value {
        let trials = self.orchard.tap(&self.trials(), &self.trial(base, check));
        assert_eq!(trials[0]["state"], "running", "{trials:#}");
        self.ended()
    }

    fn try_command(&self, script: &str) -> Value {
        self.try_on("main", check("Trial", script))
    }
}

fn check(name: &str, script: &str) -> Value {
    json!({ "name": name, "command": ["sh", "-c", script] })
}

fn states(task: &Value) -> Vec<(&str, &str)> {
    let checks = phase(task, BUILD)["checks"].as_array().unwrap().iter();
    let states = checks.map(|c| (text(&c["name"]), text(&c["state"])));
    states.collect()
}

/// Neither changed anything yet, so both are on the commit where they began.
#[test]
fn a_task_never_shows_or_stops_the_check_of_another_one() {
    let settings = Settings::new(&json!([check("Door", "true")]));
    let host = &settings.orchard;
    let nothing = "call finish_phase {\"summary\": \"As it was\", \"gaps\": []}\nfinish\n";
    settings.place.script("implement", nothing);
    let project = settings.path.rsplit('/').next().unwrap();
    let first = host.add_task(project, "First");
    host.start_phase(&first, BUILD);
    host.until_status(&first, BUILD, "result");
    assert_eq!(
        states(&host.until_checked(&first, BUILD)),
        [("Door", "pass")]
    );

    settings.save(&json!([check("Door", "sleep 600")]));
    let second = host.add_task(project, "Second");
    host.start_phase(&second, BUILD);
    host.until_status(&second, BUILD, "result");
    let runs = |task: &Value| phase(task, BUILD)["checks"][0]["startedAt"].is_string();
    host.until(&second, BUILD, |phase| {
        phase["checks"][0]["startedAt"].is_string()
    });
    let (one, two) = (host.task(&first), host.task(&second));
    let check = |task: &Value| phase(task, BUILD)["checks"][0].clone();
    assert_eq!(check(&one)["commit"], check(&two)["commit"]);
    assert_eq!(check(&one)["attempt"], check(&two)["attempt"]);
    assert_eq!(states(&one), [("Door", "waiting")]);
    assert!(!runs(&one), "{:#}", check(&one));

    let stop = |task: &Value| {
        let (id, check) = (text(&phase(task, BUILD)["id"]).to_owned(), check(task));
        let body = json!({
            "commit": check["commit"], "name": check["name"], "attempt": check["attempt"],
        });
        (format!("/api/phases/{id}/checks/stop"), body)
    };
    let (path, body) = stop(&one);
    assert_eq!(host.refused(&path, &body).0, 409);
    sleep(Duration::from_secs(1));
    assert!(runs(&host.task(&second)), "it goes on");
    let (path, body) = stop(&two);
    host.tap(&path, &body);
    assert_eq!(
        states(&host.until_checked(&second, BUILD)),
        [("Door", "cancelled")]
    );
}

/// They are on one commit, and only the one that was dropped needs the check that waits.
#[test]
fn a_check_of_a_dropped_task_never_starts_for_another_one() {
    let settings = Settings::new(&json!([]));
    let host = &settings.orchard;
    let nothing = "call finish_phase {\"summary\": \"As it was\", \"gaps\": []}\nfinish\n";
    settings.place.script("implement", nothing);
    let project = settings.path.rsplit('/').next().unwrap();
    let begin = |title: &str| {
        let task = host.add_task(project, title);
        host.start_phase(&task, BUILD);
        host.until_status(&task, BUILD, "result");
        task
    };
    let without = begin("Without checks");
    settings.save(&json!([
        check("Hold", "sleep 600"),
        check("Second", "sleep 600")
    ]));
    let dropped = begin("Dropped");
    let at = |task: &str| phase(&host.task(task), BUILD)["checks"].clone();
    let until = |what: &str, is: &dyn Fn() -> bool| {
        let began = Instant::now();
        while !is() {
            assert!(began.elapsed().as_secs() < 30, "waited too long: {what}");
            sleep(Duration::from_millis(50));
        }
    };
    until("it holds", &|| at(&dropped)[0]["startedAt"].is_string());
    let base = phase(&host.task(&without), BUILD)["save"]["commit"].clone();
    assert_eq!(at(&dropped)[0]["commit"], base, "one commit");

    host.tap(
        &format!("/api/tasks/{dropped}/drop"),
        &dropping(&host.task(&dropped)),
    );
    let hold = at(&dropped)[0].clone();
    let stop = json!({ "commit": base, "name": "Hold", "attempt": hold["attempt"] });
    let id = text(&phase(&host.task(&dropped), BUILD)["id"]).to_owned();
    host.tap(&format!("/api/phases/{id}/checks/stop"), &stop);
    until("it ended", &|| at(&dropped)[0]["state"] == "cancelled");
    sleep(Duration::from_secs(2));
    let running = || settings.project()["runningCheck"].clone();
    assert_eq!(running(), Value::Null, "nobody in use needs one");
    assert_eq!(at(&dropped)[1]["state"], "waiting");
    assert_eq!(at(&without), json!([]));

    // Another one that needs it starts it under its own name.
    let needs = begin("Needs it");
    until("it runs", &|| running()["name"] == "Second");
    assert_eq!(running()["taskId"], needs.as_str());
}

#[cfg_attr(on_a_mac_too, doc = "Its sandbox and its leash are others")]
#[test]
fn a_command_is_tried_like_a_check_and_leaves_nothing() {
    let settings = Settings::new(&json!([]));
    let place = &settings.place;
    let before = place.untouched_part();
    let head = place.git(&["rev-parse", "main"]);

    let passed = settings.try_command("test -s README.md && echo made > made.txt && echo Fine");
    assert_eq!(passed["state"], "pass", "{passed:#}");
    assert_eq!(text(&passed["commit"]), head.trim());
    assert!(text(&passed["output"]).contains("Fine"), "{passed:#}");
    let failed = settings.try_command("test ! -e made.txt && echo Why; exit 3");
    assert_eq!(failed["state"], "fail", "{failed:#}");
    assert!(text(&failed["output"]).contains("Why"), "{failed:#}");

    // On the branch that the form says, whatever is saved.
    let other = settings.try_on("own-work", check("Trial", "true"));
    let place_and_state = (text(&other["base"]), text(&other["state"]));
    assert_eq!(place_and_state, ("own-work", "pass"));
    let nowhere = settings.try_on("nowhere", check("Trial", "true"));
    assert_eq!(nowhere["state"], "unknown");
    assert!(text(&nowhere["output"]).contains("nowhere"), "{nowhere:#}");
    assert!(nowhere.get("commit").is_none(), "{nowhere:#}");

    let mistyped = json!({ "name": "Trial", "command": ["crago", "test"] });
    let mistyped = settings.try_on("main", mistyped);
    assert_eq!(mistyped["state"], "fail", "{mistyped:#}");
    let why = "Could not run. There is no program with this name: crago";
    assert_eq!(mistyped["output"], why);

    let all = settings.orchard.get(&settings.trials());
    assert_eq!(all.as_array().unwrap().len(), 5);
    assert_eq!(
        settings.project()["checks"],
        json!([]),
        "a trial saves nothing"
    );
    assert_eq!(place.rows("SELECT name FROM checks"), [""; 0]);
    let folders = fs::read_dir(place.data().join("checks"));
    assert_eq!(
        folders.map_or(0, Iterator::count),
        0,
        "its folders are gone"
    );
    place.assert_untouched(&before);

    let (repo, away) = (place.repo(), place.path("away"));
    fs::rename(&repo, &away).unwrap();
    let gone = settings.try_command("true");
    assert_eq!(gone["state"], "unknown", "{gone:#}");
    let why = format!(
        "The folder of this project is not there: {}",
        repo.display()
    );
    assert!(text(&gone["output"]).starts_with(&why), "{gone:#}");
}

/// The owner of a new project reads which checks could still surprise them after a worker's work.
#[test]
fn a_check_is_named_until_it_passed_or_failed_once() {
    let checks = json!([
        check("Works", "true"),
        check("Breaks", "exit 1"),
        check("Waits", "true # w")
    ]);
    let settings = Settings::new(&checks);
    let unseen = || settings.project()["unseenChecks"].clone();
    assert_eq!(unseen(), json!(["Works", "Breaks", "Waits"]));
    // One that never ran says nothing about it, and one of another command neither.
    settings.try_on("nowhere", check("Works", "true"));
    settings.try_command("true # another");
    assert_eq!(unseen(), json!(["Works", "Breaks", "Waits"]));
    settings.try_on("main", check("Works", "true"));
    settings.try_on("main", check("Breaks", "exit 1"));
    assert_eq!(unseen(), json!(["Waits"]));

    // From here on the results of a task say it, also after Orchard forgot what was tried.
    let project = settings.project();
    let task = (settings.orchard).add_task(project["id"].as_str().unwrap(), "Quiet hours");
    settings.orchard.start_phase(&task, BUILD);
    settings.orchard.until_checked(&task, BUILD);
    let settings = settings.restarted();
    let unseen = || settings.project()["unseenChecks"].clone();
    assert_eq!(unseen(), Value::Null);
    settings.save(&json!([
        check("Works", "true # new"),
        check("Breaks", "exit 1")
    ]));
    assert_eq!(unseen(), json!(["Works"]), "it has another command now");
}

#[cfg_attr(on_a_mac_too, doc = "Its sandbox and its leash are others")]
#[test]
fn a_trial_runs_once_alone_and_until_the_owner_stops_it() {
    let place = Place::new();
    let (orchard, hold) = Orchard::start_and_hold_at(&place, "check printed");
    hold.on();
    let settings = Settings::with(place, orchard, &json!([]));
    let (orchard, path) = (&settings.orchard, settings.trials());
    let wrong = json!({ "check": { "name": "Trial", "command": [] }, "base": "main" });
    assert_eq!(orchard.refused(&path, &wrong).0, 400);

    let waits = "echo Waiting for the door; sleep 600";
    let slow = settings.trial("main", check("Slow", waits));
    let id = &slow["requestId"];
    orchard.tap(&path, &slow);
    assert_eq!(orchard.tap(&path, &slow).as_array().unwrap().len(), 1);
    let mut changed = slow.clone();
    changed["check"] = check("Slow", "true");
    let (_, why) = orchard.refused(&path, &changed);
    assert!(why.contains("already sent with something else"), "{why}");
    let mut other = settings.trial("main", check("Other", "true"));
    let (_, why) = orchard.refused(&path, &other);
    assert!(why.contains("Another command is being tried"), "{why}");
    // From a page that does not show the first one.
    other.as_object_mut().unwrap().remove("newest");
    assert_eq!(orchard.refused(&path, &other).0, 409);

    hold.until_there();
    hold.go_on();
    assert!(orchard.get(&path)[0].get("commit").is_some());
    let stop = format!("{path}/stop");
    assert_eq!(orchard.refused(&stop, &json!({ "trialId": "x" })).0, 404);
    orchard.tap(&stop, &json!({ "trialId": id }));
    let stopped = settings.ended();
    assert_eq!(stopped["state"], "cancelled");
    assert_eq!(
        stopped["output"],
        "You stopped it.\nThe end of what it printed until then:\nWaiting for the door\n"
    );
    // Now there is room, and a trial that runs does not hold Orchard up when it ends.
    let slow = settings.trial("main", check("Slow", "sleep 600"));
    orchard.tap(&path, &slow);
    let began = Instant::now();
    assert!(settings.orchard.stop().success());
    assert!(began.elapsed().as_secs() < 15, "{:?}", began.elapsed());
}

/// Orchard only reads which lock files the base branch has. The owner runs the command.
#[test]
fn the_owner_gets_the_command_that_prepares_the_downloads() {
    let place = Place::new();
    // Only there, and not on the branch that the owner's folder stands on.
    place.add_to_main("bun.lock", "{}");
    fs::write(place.repo().join("bun.lock"), "{}").unwrap();
    let settings = Settings::on(place, &json!([]));
    let before = settings.place.untouched_part();
    let downloads = settings
        .orchard
        .get(&format!("{}/downloads", settings.path));
    let one = &downloads["preparing"][0];
    let told = (&one["file"], &one["tool"], &downloads["more"]);
    let bun = (&json!("bun.lock"), &json!("Bun"), &json!(0));
    assert_eq!(told, bun, "{downloads:#}");

    let prepared = settings.project()["prepared"].clone();
    settings.place.program_in_scripts(
        "bun",
        "pwd; printf '%s\\n' \"$BUN_INSTALL_CACHE_DIR\" \"$*\"",
    );
    let prepare = || {
        // Some people forbid their shell to replace a file with `>`.
        std::process::Command::new("sh")
            .args(["-Cc", text(&one["command"])])
            .env(
                "PATH",
                format!("{}:/usr/bin:/bin", settings.place.scripts().display()),
            )
            .output()
            .unwrap()
    };
    let ran = prepare();
    let folder = settings.place.repo();
    let wanted = format!(
        "{}\n{}/bun\ninstall --frozen-lockfile\n",
        folder.display(),
        text(&prepared)
    );
    assert_eq!(String::from_utf8_lossy(&ran.stdout), wanted, "{ran:?}");
    settings.place.assert_untouched(&before);

    // The same lock file, so the downloads are not why a check fails.
    let says = "bun.lock has changed since the downloads were prepared. That can be why. The \
                command is in the project's settings.";
    let hint = |command: &str| {
        let tried = settings.try_command(command);
        text(&tried["output"]).contains(says)
    };
    assert!(!hint("echo No; exit 1"));
    // The owner prepared them for another one.
    fs::write(folder.join("bun.lock"), "{ }").unwrap();
    assert!(prepare().status.success());
    assert!(hint("echo No; exit 1"));
    assert!(!hint("echo Fine"), "it passed");
    let note = std::path::Path::new(text(&prepared)).join("orchard/bun.lock");
    fs::write(&note, "Something else").unwrap();
    assert!(!hint("echo No; exit 1"), "that is no note");
}

/// mise asks whether it may trust a folder, and nobody can answer a check or a worker.
#[cfg_attr(on_a_mac_too, doc = "Its temporary folders have two names")]
#[test]
fn mise_may_use_the_projects_settings_in_a_check_and_the_worker_is_told_how() {
    let place = Place::new();
    place.add_to_main(".mise.toml", "[env]\nBELL = 'low'\n");
    let settings = Settings::on(place, &json!([]));
    let (place, orchard) = (&settings.place, &settings.orchard);
    let trusted = settings.try_command("test \"$MISE_TRUSTED_CONFIG_PATHS\" = \"$(pwd -P)\"");
    assert_eq!(trusted["state"], "pass", "{trusted:#}");

    place.script("implement", "hang\n");
    let task = orchard.add_task(settings.path.rsplit('/').next().unwrap(), "Quiet");
    let view = orchard.start_phase(&task, BUILD);
    let brief = call(place, phase(&view, BUILD), "get_brief", &json!({})).unwrap();
    let first = text(&brief["commands"]["first"]);
    let run = format!("{}-1", text(&phase(&view, BUILD)["id"]));
    let folder = place.data().join("work").join(run);
    let set = format!(
        "`MISE_TRUSTED_CONFIG_PATHS='{}' MISE_STATE_DIR='",
        folder.display()
    );
    assert!(first.contains(&set), "{first}");
}

/// It is only kept. Nothing starts, no check changes, and saving the other settings leaves it alone.
#[test]
fn how_the_owner_tries_a_result_is_kept_beside_the_checks() {
    let settings = Settings::new(&json!([check("Tests", "true")]));
    let (orchard, path) = (&settings.orchard, format!("{}/how-to-try", settings.path));
    assert!(settings.project().get("howToTry").is_none());
    let how = |opens: &str, note: &str| {
        json!({
            "command": ["pnpm", "exec", "vite", "--mode", "mock"], "opens": opens, "note": note,
        })
    };
    let first = how("/needs#code=demo", "This shows sample data.");
    let tap = json!({ "requestId": "how-1", "howToTry": first });
    let project = orchard.tap(&path, &tap);
    assert_eq!(project["howToTry"], first);
    assert_eq!(orchard.tap(&path, &tap)["howToTry"], first, "the same tap");
    let mut other = tap.clone();
    other["howToTry"] = how("/", "");
    let (_, why) = orchard.refused(&path, &other);
    assert!(why.contains("already sent with something else"), "{why}");

    // A page that does not show the present one takes nothing away.
    let blind = json!({ "howToTry": how("/other", "") });
    assert_eq!(orchard.refused(&path, &blind).0, 409);
    for (opens, note, why) in [
        ("needs", "", "starts with one"),
        ("//example.com", "", "starts with one"),
        ("/\\example.com", "", "starts with one"),
        ("http://example.com", "", "starts with one"),
        ("/a b", "", "no spaces"),
        ("/", "two\nlines", "one line"),
    ] {
        let wrong = json!({ "howToTry": how(opens, note), "was": first });
        let (status, said) = orchard.refused(&path, &wrong);
        assert_eq!(status, 400, "{opens}");
        assert!(said.contains(why), "{opens}: {said}");
    }
    let nothing = json!({ "howToTry": { "command": [], "opens": "/" }, "was": first });
    let (_, said) = orchard.refused(&path, &nothing);
    assert!(said.contains("needs a program"), "{said}");

    let project = settings.save(&json!([check("Tests", "true"), check("Style", "true")]));
    assert_eq!(project["howToTry"], first);
    let checks = &project["checks"];
    let second = json!({ "command": ["./serve"], "opens": " / ", "note": " " });
    let project = orchard.tap(&path, &json!({ "howToTry": second, "was": first }));
    let kept = json!({ "command": ["./serve"], "opens": "/" });
    assert_eq!((&project["howToTry"], &project["checks"]), (&kept, checks));

    let Settings { place, orchard, .. } = settings;
    assert!(orchard.stop().success());
    let again = Orchard::start(&place);
    assert_eq!(again.get("/api/projects")[0]["howToTry"], kept);
    let project = again.tap(&path, &json!({ "was": kept }));
    assert!(project.get("howToTry").is_none());
}

/// The port belongs to this test, so the trial only has to reach it. On Linux none does, and the
/// result says why.
#[cfg_attr(on_a_mac_too, doc = "Its sandbox shares the ports of the computer")]
#[test]
fn only_a_check_that_may_use_this_computers_network_does() {
    let settings = Settings::new(&json!([]));
    let open = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = open.local_addr().unwrap().port();
    let reach = format!("/usr/bin/nc -z -w 2 127.0.0.1 {port} && echo Reached");
    let closed = settings.try_command(&reach);
    assert_eq!(closed["state"], "fail", "{closed:#}");
    const WHY: &str =
        "If this check needed a server that it did not start itself: on Linux it cannot reach one";
    let says_why = |check: &Value| {
        check["output"]
            .as_str()
            .is_some_and(|said| said.contains(WHY))
    };
    assert!(!says_why(&closed), "{closed:#}");
    let linux = cfg!(target_os = "linux");
    let state = if linux { "fail" } else { "pass" };
    let mut check = check("Trial", &reach);
    check["loopback"] = true.into();
    let reached = settings.try_on("main", check.clone());
    assert_eq!(reached["state"], state, "{reached:#}");
    assert_eq!(says_why(&reached), linux, "{reached:#}");
    // A check that passes has nothing to explain.
    let mut own = check.clone();
    own["command"] = json!(["true"]);
    let passed = settings.try_on("main", own);
    assert_eq!(passed["state"], "pass", "{passed:#}");
    assert!(!says_why(&passed), "{passed:#}");

    // The same as a real check.
    let project = settings.save(&json!([check]));
    assert_eq!(project["checks"], json!([check]));
    let id = text(&project["id"]).to_owned();
    let task = settings.orchard.add_task(&id, "Quiet hours");
    settings.orchard.start_phase(&task, BUILD);
    settings.orchard.until_status(&task, BUILD, "result");
    let task = settings.orchard.until_checked(&task, BUILD);
    assert_eq!(states(&task), [("Trial", state)]);
    assert_eq!(says_why(&phase(&task, BUILD)["checks"][0]), linux);
    open.set_nonblocking(true).unwrap();
    assert_eq!(open.accept().is_err(), linux);
}

#[test]
fn a_task_under_way_keeps_its_checks_until_the_owner_changes_that() {
    let old = json!([check("Tests", "echo old; exit 1"), check("Style", "true")]);
    let settings = Settings::new(&old);
    let orchard = &settings.orchard;
    let id = text(&settings.project()["id"]).to_owned();
    let task = orchard.add_task(&id, "Quiet hours");
    orchard.start_phase(&task, BUILD);
    orchard.until_status(&task, BUILD, "result");
    let before = orchard.until_checked(&task, BUILD);
    assert_eq!(states(&before), [("Tests", "fail"), ("Style", "pass")]);

    // Only for what was on screen.
    let new = json!([check("Tests", "echo new")]);
    let change = settings.change("Bells", "main", &new);
    let path = format!("{}/settings", settings.path);
    let mut stale = change.clone();
    stale["was"]["checks"] = json!([]);
    assert_eq!(orchard.refused(&path, &stale).0, 409);
    let project = orchard.tap(&path, &change);
    let older = json!([{ "taskId": task, "title": "Quiet hours", "checks": old }]);
    assert_eq!(project["olderChecks"], older);
    let same = orchard.task(&task);
    assert_eq!(
        phase(&same, BUILD)["checks"],
        phase(&before, BUILD)["checks"]
    );

    let renew = format!("/api/tasks/{task}/checks");
    let wrong = json!({ "checks": old, "was": old });
    assert_eq!(orchard.refused(&renew, &wrong).0, 409);
    orchard.tap(&renew, &json!({ "checks": new, "was": old }));
    assert!(settings.project().get("olderChecks").is_none());
    // The result still waits. What was on screen before does not accept it any more.
    let (path, stale) = decide(&before, BUILD, "accept");
    assert_eq!(orchard.refused(&path, &stale).0, 409);
    let now = orchard.until_checked(&task, BUILD);
    assert_eq!(states(&now), [("Tests", "pass")]);
    let output = &phase(&now, BUILD)["checks"][0]["output"];
    assert!(text(output).contains("new"), "{output}");
    orchard.accept(&task, BUILD, false);
}

#[test]
fn the_name_and_the_branch_change_and_a_mistake_changes_nothing() {
    let settings = Settings::new(&json!([]));
    let (orchard, place) = (&settings.orchard, &settings.place);
    let path = format!("{}/settings", settings.path);
    let before = settings.project();
    let checks = json!([]);
    let twice = json!([check("Tests", "true"), check("Tests", "false")]);
    for (name, base, checks, why) in [
        ("", "main", &checks, "Give the project a name"),
        ("Bells", "nowhere", &checks, "nowhere"),
        ("Bells", "main", &twice, "Two checks are called Tests"),
    ] {
        let (status, said) = orchard.refused(&path, &settings.change(name, base, checks));
        assert_eq!(status, 400, "{said}");
        assert!(said.contains(why), "{said}");
    }
    assert_eq!(settings.project(), before);

    let ahead = place.git(&["commit-tree", "main^{tree}", "-p", "main", "-m", "Ahead"]);
    place.git(&["branch", "next", ahead.trim()]);
    let change = settings.change("Chimes", "next", &checks);
    let project = orchard.tap(&path, &change);
    assert_eq!(
        (&project["name"], &project["base"]),
        (&json!("Chimes"), &json!("next"))
    );
    let task = orchard.add_task(text(&project["id"]), "Quiet hours");
    let task = orchard.task(&task);
    assert_eq!(text(&phase(&task, BUILD)["baseCommit"]), ahead.trim());

    // Two projects never share a branch, also not after a change.
    let other = json!({
        "name": "Bells", "repo": place.repo(), "git": place.repo().join(".git"), "base": "main",
        "checks": [],
    });
    orchard.tap("/api/projects", &other);
    let (_, said) = orchard.refused(&path, &settings.change("Chimes", "main", &checks));
    assert!(said.contains("already uses this branch"), "{said}");
}

/// Orchard has chosen an icon, a color and a key already. A task stays what an old name of it says.
#[test]
fn a_project_gets_its_own_look_and_an_old_name_still_finds_the_task() {
    let settings = Settings::new(&json!([]));
    let (orchard, place) = (&settings.orchard, &settings.place);
    let path = format!("{}/identity", settings.path);
    let first = settings.project()["identity"].clone();
    assert_eq!(first["key"], "BEL");
    let task = orchard.add_task(settings.path.rsplit('/').next().unwrap(), "Quiet hours");
    assert_eq!(orchard.task(&task)["shortName"], "BEL-1");
    let look = |emoji: &str, color: &str, key: &str| json!({ "icon": "rocket", "emoji": emoji, "color": color, "key": key });

    let tree = place.git(&["branch", "next", "main"]);
    assert_eq!(tree, "");
    let other = json!({
        "name": "Chimes", "repo": place.repo(), "git": place.repo().join(".git"), "base": "next",
        "checks": [],
    });
    let other = orchard.tap("/api/projects", &other);
    assert_eq!(other["identity"]["key"], "CHI");
    for (new, status, why) in [
        (look("🚀🚀", "#4338ca", "RGW"), 400, "exactly one emoji"),
        (look("up", "#4338ca", "RGW"), 400, "exactly one emoji"),
        (look("🚀", "red", "RGW"), 400, "such as #4338ca"),
        (look("🚀", "#4338ca", "1GW"), 400, "a letter from A to Z"),
        (look("🚀", "#4338ca", "RÉ"), 400, "a letter from A to Z"),
        (
            look("🚀", "#4338ca", "chi"),
            422,
            "“Chimes” has the key CHI",
        ),
    ] {
        let (got, said) = orchard.refused(&path, &json!({ "identity": new, "was": first }));
        assert_eq!(got, status, "{said}");
        assert!(said.contains(why), "{said}");
    }
    assert_eq!(settings.project()["identity"], first);

    let new = look("👩‍🚀", "#FFEE00", "rgw");
    let project = orchard.tap(&path, &json!({ "identity": new, "was": first }));
    let its = look("👩‍🚀", "#ffee00", "RGW");
    assert_eq!(project["identity"], its);
    assert_eq!(project["earlierKeys"], json!(["BEL"]));
    assert_eq!(orchard.task(&task)["shortName"], "RGW-1");
    for name in ["RGW-1", "rgw-1", "BEL-1"] {
        let found = orchard.get(&format!("/api/task-names/{name}"));
        assert_eq!(found["taskId"], json!(task), "{name}");
    }
    for name in ["RGW-2", "CHI-1", "RGW", "RGW-01"] {
        let (status, said) = orchard.try_get(&format!("/api/task-names/{name}")).unwrap();
        assert_eq!(status, 404, "{name}: {said}");
    }
    // The key it had before belongs to it, and what somebody else had read is no longer so.
    let theirs = json!({ "identity": look("🔔", "#4338ca", "BEL"), "was": other["identity"] });
    let (_, said) = orchard.refused(
        &format!("/api/projects/{}/identity", text(&other["id"])),
        &theirs,
    );
    assert!(said.contains("“Bells” had the key BEL before"), "{said}");
    let late = json!({ "identity": look("🔔", "#4338ca", "BEL"), "was": first });
    assert_eq!(orchard.refused(&path, &late).0, 409);
    let settings = settings.restarted();
    assert_eq!(settings.project()["identity"], its);
}
