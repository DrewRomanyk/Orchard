// Guards room, rights, data: no check reaches the next one, also after a crash, and one that was stopped is no pass
// Runs with: room
// In Orchard: no, A local port, and to start a sandbox for a project's checks, and `ps`
//! No check reaches the next one, whatever it leaves behind, and nobody calls it a result when
//! Orchard cannot say how a check ended. All through the real program.

mod program;

use std::{
    fs,
    path::PathBuf,
    process::Command,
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

fn wait_for(what: &str, is: impl Fn() -> bool) {
    let deadline = Instant::now() + Duration::from_secs(20);
    while !is() {
        assert!(Instant::now() < deadline, "waited too long: {what}");
        sleep(Duration::from_millis(30));
    }
}

/// `(process, its parent, command)` of everything that runs and names `what`.
fn running(what: &str) -> Vec<(String, String, String)> {
    let ps = Command::new("/bin/ps")
        .args(["-A", "-ww", "-o", "pid=,ppid=,stat=,command="])
        .output();
    let text = String::from_utf8_lossy(&ps.unwrap().stdout).into_owned();
    let lines = text.lines().filter_map(|line| {
        let mut words = line.split_whitespace();
        let (id, parent, stat) = (words.next()?, words.next()?, words.next()?);
        let found = line.contains(what) && !stat.starts_with('Z');
        found.then(|| (id.into(), parent.into(), line.into()))
    });
    lines.collect()
}

fn kill(id: &str) {
    let killed = Command::new("/bin/kill").args(["-KILL", "--", id]).status();
    assert!(killed.unwrap().success());
}

/// A shell line that does `work` over and over in a session of its own, with all its output
/// closed. Its parent stays until [`Checked::let_go`], however long a look at it takes, and fails
/// if that never comes. Both end by themselves in the end, so a failing case leaves nothing running.
fn away(name: &str, work: &str) -> String {
    format!(
        "/usr/bin/perl -MPOSIX -e 'if (!fork) {{ setsid; close $_ for *STDIN, *STDOUT, *STDERR; \
         exec @ARGV }} for (1..600) {{ exit if -e \"$ENV{{TMPDIR}}/seen\"; \
         select undef, undef, undef, 0.1 }} exit 1' \
         /bin/sh -c 'for n in $(seq 600); do {work}; sleep 0.1; done' {name}"
    )
}

/// The process of [`away`] itself, without the programs around it that also name it. A shell that
/// starts a program has its own command line twice for a moment, and the second one is no process of
/// its own as long as the first one is there.
fn escaped(name: &str) -> Vec<String> {
    let mut all = running(name);
    all.retain(|(_, _, line)| line.contains("/bin/sh -c for n in") && !line.contains("perl"));
    let ids: Vec<_> = all.iter().map(|(id, ..)| id.clone()).collect();
    all.retain(|(_, parent, _)| !ids.contains(parent));
    all.into_iter().map(|(id, ..)| id).collect()
}

struct Checked {
    place: Place,
    host: Option<Orchard>,
    task: String,
}

impl Checked {
    fn new(checks: &Value) -> Self {
        Self::on(checks, Orchard::start)
    }

    /// Its Host waits at `point` from the first check on.
    fn and_hold_at(point: &str, checks: &Value) -> (Self, Hold) {
        let mut hold = None;
        let story = Self::on(checks, |place| {
            let (host, its) = Orchard::start_and_hold_at(place, point);
            its.on();
            hold = Some(its);
            host
        });
        (story, hold.unwrap())
    }

    fn on(checks: &Value, start: impl FnOnce(&Place) -> Orchard) -> Self {
        let place = Place::new();
        place.script("implement", FINISH);
        let host = start(&place);
        let project = host.add_project_with(&place, checks);
        let task = host.add_task(&project, "Quiet hours");
        host.start_phase(&task, BUILD);
        let host = Some(host);
        Self { place, host, task }
    }

    fn host(&self) -> &Orchard {
        self.host.as_ref().unwrap()
    }

    /// The folders of every try that is there now.
    fn attempts(&self) -> Vec<PathBuf> {
        let entries = fs::read_dir(self.place.data().join("checks"));
        let entries = entries.into_iter().flatten();
        entries.map(|entry| entry.unwrap().path()).collect()
    }

    /// Waits until the first check runs and its process got away, and names that one. Both last
    /// until the test lets go or ends them. A check that does not begin says so by itself.
    fn until_away(&self, name: &str) -> String {
        self.host().until(&self.task, BUILD, |phase| {
            phase["checks"][0]["state"] == "running"
        });
        wait_for("it gets away", || !escaped(name).is_empty());
        escaped(name).remove(0)
    }

    /// Waits until the leash has written down this process.
    fn until_noted(&self, id: &str) {
        let noted = |folder: &PathBuf| {
            let record = fs::read_to_string(folder.join("processes"));
            record.is_ok_and(|text| text.contains(&format!("\"id\":{id},")))
        };
        wait_for("the leash notes it", || self.attempts().iter().any(noted));
    }

    /// Lets the check go on that waits in [`away`]. Its own folder is the one place that both
    /// reach, so its room stays as closed as ever.
    fn let_go(&self) {
        let attempts = self.attempts();
        assert_eq!(attempts.len(), 1, "one check runs at a time");
        fs::write(attempts[0].join("scratch/seen"), "").unwrap();
    }
}

fn unique(name: &str) -> String {
    format!("{name}-{}", std::process::id())
}

#[cfg_attr(on_a_mac_too, doc = "Finds and ends in another way what is left")]
#[test]
fn a_check_leaves_nothing_to_the_next_one() {
    let name = unique("poisoner");
    let spoil = "for own in \"$TMPDIR\"/../../*; do for part in copy scratch output; do \
                 echo x > \"$own/$part/poison\"; done; done 2>/dev/null";
    let leave = "mkdir -p \"$CARGO_TARGET_DIR\"; echo x > \"$CARGO_TARGET_DIR/built\"; \
                 echo x > \"$CARGO_TARGET_DIR/../cache.new\"; echo x > \"$TMPDIR/left\"";
    let clean = "test -z \"$(ls -A \"$TMPDIR\" \"$CARGO_TARGET_DIR/..\" | grep -v :)\" \
                 && test ! -e poison";
    let first = format!("{clean} || exit 1; {leave}; {}", away(&name, spoil));
    let second = format!("{clean} && sleep 1 && {clean}");
    let checks = json!([
        { "name": "First", "command": ["sh", "-c", first] },
        { "name": "Second", "command": ["sh", "-c", second] },
    ]);
    let story = Checked::new(&checks);
    for save in 1..=2 {
        story.until_noted(&story.until_away(&name));
        story.let_go();
        let host = story.host();
        // It is gone before anyone hears of a result, and so before the next check.
        host.until(&story.task, BUILD, |phase| {
            let ended = phase["checks"][0]["state"] == "pass";
            assert_ne!(phase["checks"][0]["state"], "fail", "{phase:#}");
            assert!(!ended || escaped(&name).is_empty(), "it outlived its check");
            ended
        });
        host.until_status(&story.task, BUILD, "result");
        let task = host.until_checked(&story.task, BUILD);
        for check in phase(&task, BUILD)["checks"].as_array().unwrap() {
            assert_eq!(check["state"], "pass", "save {save}: {check:#}");
        }
        assert_eq!(story.attempts(), Vec::<PathBuf>::new());
        if save == 1 {
            let (path, mut back) = decide(&task, BUILD, "send_back");
            back["note"] = "Quieter".into();
            host.tap(&path, &back);
            host.until_status(&story.task, BUILD, "continue");
            host.resume(&story.task, BUILD);
        }
    }
}

/// The Host and both halves of the leash end by force. On a Mac only the next Host can clean up.
/// On Linux the kernel ends the check with its leash.
#[cfg_attr(on_a_mac_too, doc = "Finds and ends in another way what is left")]
#[test]
fn a_restarted_host_ends_an_old_check_before_a_new_one_starts() {
    let name = unique("survivor");
    let script = format!("{}; sleep 60", away(&name, ":"));
    let checks = json!([{ "name": "Slow", "command": ["sh", "-c", script] }]);
    let mut story = Checked::new(&checks);
    let old = story.until_away(&name);
    story.until_noted(&old);
    let folder = story.attempts();
    assert_eq!(folder.len(), 1);

    let host = story.host.take().unwrap();
    host.signal("-STOP");
    let leash = running(" around ").into_iter();
    let mut leash = leash.filter(|(_, _, line)| line.contains(folder[0].to_str().unwrap()));
    let (leash, ..) = leash.next().expect("a leash holds the check");
    kill(&format!("-{leash}"));
    host.signal("-KILL");
    host.died();
    if cfg!(target_os = "linux") {
        wait_for("it ends with its leash", || escaped(&name).is_empty());
    } else {
        assert_eq!(escaped(&name), [&*old], "it was not away");
    }

    let host = Orchard::start(&story.place);
    assert!(!escaped(&name).contains(&old), "it outlived the restart");
    assert!(!folder[0].exists());
    host.until(&story.task, BUILD, |phase| {
        let check = &phase["checks"][0];
        check["state"] == "running" && check["attempt"] == 2 && !escaped(&name).is_empty()
    });
    assert!(host.stop().success());
    assert_eq!(escaped(&name), Vec::<String>::new());
    assert_eq!(story.place.processes(&[]), Vec::<String>::new());
}

/// Something ends the half of the leash that could look. What the check says then counts for
/// nothing, and the next check is as good as ever.
#[cfg_attr(on_a_mac_too, doc = "Finds and ends in another way what is left")]
#[test]
fn a_check_nobody_could_look_after_has_no_result() {
    let name = unique("hidden");
    let script = format!("{}; sleep 60", away(&name, ":"));
    let checks = json!([
        { "name": "Odd", "command": ["sh", "-c", script] },
        { "name": "Good", "command": ["test", "-s", "README.md"] },
    ]);
    let story = Checked::new(&checks);
    story.until_noted(&story.until_away(&name));
    let folder = story.attempts();
    let of_ours = |line: &str| line.contains(folder[0].to_str().unwrap());
    let around = running(" around ").into_iter();
    let around: Vec<_> = around.filter(|(_, _, line)| of_ours(line)).collect();
    let inside = running(" inside ").into_iter();
    let inside = inside.filter(|(_, parent, _)| around.iter().any(|(id, ..)| id == parent));
    let inside: Vec<_> = inside
        .filter(|(id, ..)| around.iter().all(|(o, ..)| o != id))
        .collect();
    assert_eq!(inside.len(), 1, "{inside:#?}\n{around:#?}");
    kill(&inside[0].0);

    let host = story.host();
    let task = host.until_checked(&story.task, BUILD);
    let implement = phase(&task, BUILD);
    let (odd, good) = (&implement["checks"][0], &implement["checks"][1]);
    assert_eq!(odd["state"], "unknown", "{odd:#}");
    let said = text(&odd["output"]);
    assert!(said.starts_with("This check has no result."), "{said}");
    assert!(said.contains("may still be running"), "{said}");
    assert_eq!(good["state"], "pass", "{good:#}");
    assert_eq!(story.attempts(), Vec::<PathBuf>::new());

    // Nobody accepts it by mistake.
    let task = host.until_status(&story.task, BUILD, "result");
    let (path, body) = decide(&task, BUILD, "accept");
    assert_ne!(host.refused(&path, &body).0, 200);
    let accepted = host.accept(&story.task, BUILD, true);
    assert_eq!(phase(&accepted, BUILD)["status"], "done");
}

/// What the answer to a save and the skill promise a worker: it finishes while its check runs, a
/// failure after that is for the owner, and nobody starts because of it.
#[test]
fn a_worker_finishes_without_waiting_for_a_check_that_fails_later() {
    let place = Place::new();
    let steps =
        "call take_messages {}\nappend quiet.txt x\ncall save_progress {\"note\": \"Quiet\"}\n";
    place.script("implement", &format!("{steps}{FINISH}"));
    let (host, hold) = Orchard::start_and_hold_at(&place, "check started");
    let checks = json!([{ "name": "Slow", "command": ["false"] }]);
    let project = host.add_project_with(&place, &checks);
    let task = host.add_task(&project, "Quiet hours");
    hold.on();
    host.start_phase(&task, BUILD);
    hold.until_there();
    let proposed = host.until_status(&task, BUILD, "result");
    let implement = phase(&proposed, BUILD);
    assert!(hold.is_there(), "the check still runs");
    assert_ne!(implement["checks"][0]["state"], "fail");
    let said = host.log_text(implement);
    assert!(said.contains("finish_phase needs none"), "{said}");
    hold.go_on();

    host.until_checked(&task, BUILD);
    // Whoever started because of it would be there by then.
    sleep(Duration::from_secs(2));
    let after = host.task(&task);
    let after = phase(&after, BUILD);
    assert_eq!(after["checks"][0]["state"], "fail");
    assert_eq!(after["status"], "result");
    assert_eq!(after["result"], implement["result"]);
    assert_eq!(after["run"]["generation"], 1, "no other worker: {after:#}");
    let (path, mut back) = decide(&host.task(&task), BUILD, "send_back");
    back["note"] = json!("The check fails.");
    host.tap(&path, &back);
}

/// A task without checks gets as far, and nothing waits for one.
#[test]
fn a_worker_finishes_a_task_that_has_no_checks() {
    let story = Checked::new(&json!([]));
    let done = story.host().until_status(&story.task, BUILD, "result");
    assert_eq!(phase(&done, BUILD)["checks"], json!([]));
    let accepted = story.host().accept(&story.task, BUILD, false);
    assert_eq!(phase(&accepted, BUILD)["status"], "done");
}

/// One that hangs does not hold up the others for longer than the owner wants.
#[cfg_attr(on_a_mac_too, doc = "Finds and ends in another way what is left")]
#[test]
fn the_owner_stops_one_check_and_the_others_go_on() {
    let checks = json!([
        { "name": "Hangs", "command": ["sh", "-c", "echo Waiting for the door; sleep 600"] },
        { "name": "Quick", "command": ["true"] },
    ]);
    let (story, hold) = Checked::and_hold_at("check printed|check ended", &checks);
    let host = story.host();
    host.until_status(&story.task, BUILD, "result");
    hold.until_there();
    hold.go_on();
    let task = host.get(&format!("/api/tasks/{}", story.task));
    let implement = phase(&task, BUILD);
    let (hangs, quick) = (&implement["checks"][0], &implement["checks"][1]);
    assert_eq!(
        (&hangs["state"], &quick["state"]),
        (&"running".into(), &"waiting".into())
    );
    let since = hangs["startedAt"].as_str().unwrap();
    assert!(since > implement["save"]["at"].as_str().unwrap(), "{since}");
    assert_eq!(quick.get("startedAt"), None);

    let path = format!(
        "/api/phases/{}/checks/stop",
        implement["id"].as_str().unwrap()
    );
    let tap = |check: &Value| {
        json!({
            "requestId": new_id(), "commit": check["commit"], "name": check["name"],
            "attempt": check["attempt"],
        })
    };
    let (status, why) = host.refused(&path, &tap(quick));
    assert_eq!(status, 409, "it waits: {why}");
    let stop = tap(hangs);
    // The second one comes while it ends.
    hold.on();
    host.tap(&path, &stop);
    hold.until_there();
    host.tap(&path, &stop);
    hold.go_on();
    let task = host.until_checked(&story.task, BUILD);
    let checks = &phase(&task, BUILD)["checks"];
    assert_eq!(checks[0]["state"], "cancelled");
    assert_eq!(checks[0].get("startedAt"), None);
    assert_eq!(
        checks[0]["output"],
        "You stopped it.\nThe end of what it printed until then:\nWaiting for the door\n"
    );
    assert_eq!(checks[1]["state"], "pass", "the others go on");
    assert_eq!(story.attempts(), Vec::<PathBuf>::new());
    // It ended already, so the same tap once more changes nothing.
    host.tap(&path, &stop);

    // It is no pass: only the owner can accept without it.
    let (path, accept) = decide(&task, BUILD, "accept");
    let (status, why) = host.refused(&path, &accept);
    assert!(
        status == 422 && why.contains("Not every check has passed"),
        "{why}"
    );
}

/// It ends between the two looks of Orchard at it. That is what the owner wanted.
#[test]
fn a_stop_that_comes_after_the_end_is_not_refused() {
    let checks = json!([{ "name": "Hangs", "command": ["sh", "-c", "echo Here; sleep 600"] }]);
    let (story, hold) = Checked::and_hold_at("check printed|check to stop read", &checks);
    let host = story.host();
    host.until_status(&story.task, BUILD, "result");
    // One that has not begun yet can end without anybody knowing what it left.
    hold.until_there();
    hold.go_on();
    let task = host.task(&story.task);
    let shown = phase(&task, BUILD);
    let check = &shown["checks"][0];
    let path = format!("/api/phases/{}/checks/stop", text(&shown["id"]));
    let stop = || {
        let body = json!({
            "requestId": new_id(), "commit": check["commit"], "name": check["name"],
            "attempt": check["attempt"],
        });
        host.tap(&path, &body)
    };
    hold.on();
    std::thread::scope(|scope| {
        let late = scope.spawn(stop);
        hold.until_there();
        stop();
        host.until_checked(&story.task, BUILD);
        hold.go_on();
        let told = late.join().unwrap();
        let check = &phase(&told, BUILD)["checks"][0];
        assert_eq!(check["state"], "cancelled", "{check:#}");
    });
}

/// A project runs one check at a time. While another task waits for it, the project names it.
#[test]
fn a_task_can_say_which_check_of_another_one_it_waits_for() {
    let checks = json!([{ "name": "Hangs", "command": ["sh", "-c", "touch printed; sleep 600"] }]);
    let story = Checked::new(&checks);
    let host = story.host();
    host.until_status(&story.task, BUILD, "result");
    let printed = |folder: &PathBuf| folder.join("copy/printed").exists();
    wait_for("it hangs", || story.attempts().iter().any(printed));
    let first = host.task(&story.task);
    let hangs = &phase(&first, BUILD)["checks"][0];

    // Another commit, because one check counts for every task with the same one.
    let steps = "append other.txt x\ncall save_progress {\"note\": \"Other\"}\n";
    story.place.script("implement", &format!("{steps}{FINISH}"));
    let project = first["projectId"].as_str().unwrap();
    let second = host.add_task(project, "Bells");
    host.start_phase(&second, BUILD);
    let waits = host.until_status(&second, BUILD, "result");
    let waits = &phase(&waits, BUILD)["checks"][0];
    assert_eq!(waits["state"], "waiting");
    assert_ne!(waits["commit"], hangs["commit"]);
    let running = || host.get("/api/projects")[0]["runningCheck"].clone();
    let named = json!({
        "name": "Hangs", "taskId": story.task, "title": "Quiet hours",
        "startedAt": hangs["startedAt"],
    });
    assert_eq!(running(), named);

    // Every page of the project is told, not only those of the task whose check it is.
    let told = host.events();
    let stop = |task: &str| {
        let shown = host.task(task);
        let phase = phase(&shown, BUILD);
        let check = &phase["checks"][0];
        host.tap(
            &format!("/api/phases/{}/checks/stop", phase["id"].as_str().unwrap()),
            &json!({
                "requestId": new_id(), "commit": check["commit"], "name": check["name"],
                "attempt": check["attempt"],
            }),
        );
    };
    stop(&story.task);
    wait_for("the next one runs", || {
        running()["taskId"] == second.as_str()
    });
    let told_all = |line: String| {
        let line = line.strip_prefix("data: ").unwrap_or_default();
        let told: Value = serde_json::from_str(line).unwrap_or_default();
        told == json!({ "tasks": [], "projects": [project], "threads": [], "artifacts": [] })
    };
    wait_for("all are told", || told.try_iter().any(told_all));
    stop(&second);
    host.until_checked(&second, BUILD);
    wait_for("none runs", || running().is_null());
}

/// Dropping a task ends no check that runs, and none of its others begins before it is taken up.
#[test]
fn the_checks_of_a_dropped_task_go_on_once_it_is_taken_up() {
    let checks = json!([
        { "name": "Hangs", "command": ["sh", "-c", "touch printed; sleep 600"] },
        { "name": "Quick", "command": ["true"] },
    ]);
    let story = Checked::new(&checks);
    let host = story.host();
    host.until_status(&story.task, BUILD, "result");
    let printed = |folder: &PathBuf| folder.join("copy/printed").exists();
    wait_for("it hangs", || story.attempts().iter().any(printed));
    let look = || phase(&host.get(&format!("/api/tasks/{}", story.task)), BUILD).clone();
    let shown = host.get(&format!("/api/tasks/{}", story.task));
    host.tap(
        &format!("/api/tasks/{}/drop", story.task),
        &dropping(&shown),
    );
    let hangs = look()["checks"][0].clone();
    assert_eq!(hangs["state"], "running");

    // The owner can still stop it.
    let stop = json!({
        "requestId": new_id(), "commit": hangs["commit"], "name": "Hangs", "attempt": hangs["attempt"],
    });
    let id = look()["id"].as_str().unwrap().to_owned();
    host.tap(&format!("/api/phases/{id}/checks/stop"), &stop);
    wait_for("it ended", || look()["checks"][0]["state"] == "cancelled");
    sleep(Duration::from_secs(2));
    assert_eq!(look()["checks"][1]["state"], "waiting");

    let up = json!({ "requestId": new_id(), "publication": 1 });
    host.tap(&format!("/api/tasks/{}/take-up", story.task), &up);
    wait_for("the other one goes on", || {
        look()["checks"][1]["state"] == "pass"
    });
}

#[cfg_attr(on_a_mac_too, doc = "Finds and ends in another way what is left")]
#[test]
fn the_inner_leash_can_still_end_a_detached_check_after_a_crash() {
    let name = unique("detached-check");
    let script = format!(
        "/usr/bin/perl -MPOSIX -e 'exit if fork; setsid; exit if fork; close $_ for *STDIN, *STDOUT, *STDERR; exec @ARGV' /bin/sh -c 'for n in $(seq 600); do :; sleep 0.1; done' {name}; sleep 60"
    );
    let checks = json!([{ "name": "Slow", "command": ["sh", "-c", script] }]);
    let mut story = Checked::new(&checks);
    story.until_away(&name);
    let host = story.host.take().unwrap();
    host.signal("-KILL");
    host.died();
    wait_for("the inner leash ends it", || escaped(&name).is_empty());
}

#[test]
fn a_failed_poll_never_leaves_two_copies_of_the_check() {
    let slow = "test -e other.txt && exit 0; touch began; \
        for i in $(seq 300); do test -e done && exit 0; sleep 0.1; done; exit 1";
    let checks = json!([{ "name": "Slow", "command": ["sh", "-c", slow] }]);
    let story = Checked::on(&checks, |place| {
        Orchard::start_and_fail_at(place, "check status").0
    });
    let host = story.host();
    let first = host.until_status(&story.task, BUILD, "result");
    let running = || {
        story
            .attempts()
            .into_iter()
            .filter(|path| path.join("copy/began").exists())
            .collect::<Vec<_>>()
    };
    wait_for("the first command began", || running().len() == 1);
    story
        .place
        .script("implement", &format!("write other.txt x\n{FINISH}"));
    let second = host.add_task(text(&first["projectId"]), "Other");
    host.start_phase(&second, BUILD);
    let pending = host.until_status(&second, BUILD, "result");
    assert_eq!(phase(&pending, BUILD)["checks"][0]["state"], "waiting");
    let fail = story.place.path("fail");
    fs::write(&fail, "").unwrap();
    wait_for("the status read failed", || !fail.exists());
    wait_for("the first command ended or its retry began", || {
        running().len() != 1
    });
    let copies = running();
    for path in &copies {
        let _ = fs::write(path.join("copy/done"), "");
    }
    assert!(
        copies.is_empty(),
        "{} copies of the same command",
        copies.len()
    );
    host.until(&second, BUILD, |phase| {
        phase["checks"][0]["state"] == "pass"
    });
    let task = host.get(&format!("/api/tasks/{}", story.task));
    let check = &phase(&task, BUILD)["checks"][0];
    assert_eq!(check["state"], "unknown");
    assert_eq!(check["attempt"], 1);
}

#[test]
fn a_failed_completion_write_neither_repeats_the_check_nor_strands_the_next() {
    failed_completion(AfterFailure::Wait);
}

#[test]
fn a_stop_while_the_completion_write_is_failing_still_counts() {
    failed_completion(AfterFailure::Stop);
}

#[test]
fn closing_retries_the_finished_result_before_restart() {
    failed_completion(AfterFailure::Close);
}

#[test]
fn closing_retries_an_accepted_stop_before_restart() {
    failed_completion(AfterFailure::StopAndClose);
}

#[test]
fn new_work_wakes_a_failed_completion_write() {
    failed_completion(AfterFailure::NewWork);
}

enum AfterFailure {
    Wait,
    Stop,
    Close,
    StopAndClose,
    NewWork,
}

fn failed_completion(after: AfterFailure) {
    let stop = matches!(after, AfterFailure::Stop | AfterFailure::StopAndClose);
    let close = matches!(after, AfterFailure::Close | AfterFailure::StopAndClose);
    let checks = json!([
        {"name": "First", "command": ["echo", "Original output"]},
        {"name": "Second", "command": ["true"]},
    ]);
    let place = Place::new();
    place.script("implement", FINISH);
    let (program, log) = place.program_that_writes_down_what_it_says();
    let (at, hold) = Hold::at(&place, "check ended");
    let limits = if matches!(after, AfterFailure::Wait) {
        ""
    } else {
        "retry result=30000"
    };
    let host = Orchard::start_with(
        &program,
        &place,
        &[("ORCHARD_HOLD_AT", &at), ("ORCHARD_LIMITS", limits)],
    );
    let project = host.add_project_with(&place, &checks);
    let task = host.add_task(&project, "Quiet hours");
    hold.on();
    host.start_phase(&task, BUILD);
    hold.until_there();
    host.until_status(&task, BUILD, "result");
    place.rows(
        "CREATE TRIGGER refuse_completion BEFORE UPDATE OF state ON checks
         WHEN old.name='First' AND new.state IN ('pass','cancelled')
         BEGIN SELECT RAISE(ABORT, 'cannot store the finished check'); END",
    );
    hold.go_on();
    wait_for("the completion write failed", || {
        fs::read_to_string(&log)
            .unwrap()
            .contains("cannot store the finished check")
    });
    if !close {
        place.rows("DROP TRIGGER refuse_completion");
    }
    if stop {
        let task = host.get(&format!("/api/tasks/{task}"));
        let shown = phase(&task, BUILD);
        let check = &shown["checks"][0];
        assert!(check["startedAt"].is_string());
        let tap =
            json!({"requestId":new_id(), "commit":check["commit"], "name":"First", "attempt":1});
        host.tap(
            &format!("/api/phases/{}/checks/stop", text(&shown["id"])),
            &tap,
        );
    }
    if matches!(after, AfterFailure::NewWork) {
        place.script("implement", &format!("write other.txt x\n{FINISH}"));
        let second = host.add_task(&project, "Other");
        host.start_phase(&second, BUILD);
    }
    let host = if close {
        if stop {
            wait_for("Stop wakes the retry", || {
                fs::read_to_string(&log)
                    .unwrap()
                    .matches("cannot store the finished check")
                    .count()
                    >= 2
            });
        }
        place.rows("DROP TRIGGER refuse_completion");
        assert!(host.stop().success());
        Orchard::start(&place)
    } else {
        host
    };

    let deadline = Instant::now() + Duration::from_secs(15);
    let done = host.until(&task, BUILD, |phase| {
        let checks = &phase["checks"];
        assert!(
            Instant::now() < deadline,
            "after restoring writes: {checks:#}"
        );
        checks[1]["state"] == "pass"
    });
    let first = &phase(&done, BUILD)["checks"][0];
    assert_eq!(first["attempt"], 1);
    if stop {
        assert_eq!(first["state"], "cancelled");
        assert!(text(&first["output"]).starts_with("You stopped it."));
    } else {
        assert_eq!(first["state"], "pass");
        assert_eq!(text(&first["output"]).trim(), "Original output");
    }
    assert_eq!(
        place.number("SELECT count(*) FROM events WHERE kind='check_changed' AND key='First'"),
        Some(1)
    );
}

#[test]
fn a_failed_command_read_settles_the_attempt_and_runs_the_next_check() {
    let checks = json!([
        {"name":"First","command":["echo","Must not run"]},
        {"name":"Second","command":["true"]},
    ]);
    let story = Checked::on(&checks, |place| {
        let (host, fail) = Orchard::start_and_fail_at(place, "check command");
        fs::write(fail, "").unwrap();
        host
    });
    let host = story.host();
    host.until_status(&story.task, BUILD, "result");
    let deadline = Instant::now() + Duration::from_secs(15);
    let task = host.until(&story.task, BUILD, |phase| {
        let checks = &phase["checks"];
        assert!(
            Instant::now() < deadline,
            "after failed command read: {checks:#}"
        );
        checks[1]["state"] == "pass"
    });
    let first = &phase(&task, BUILD)["checks"][0];
    assert_eq!(first["state"], "unknown");
    assert_eq!(first["attempt"], 1);
}
