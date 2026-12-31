// Guards rights, tap, data: a full disk ends no work badly, and what waited starts once and only as approved
// Runs with: room, data
// In Orchard: no, A local port, and to start a sandbox for a project's checks
//! Orchard never fills the owner's disk, and never ends work badly because there is no room. The real
//! `orchard` program with real processes. Only the disk is played: a file says how much of it is free.
#![cfg(unix)]

mod program;

use std::{
    cell::Cell,
    fs,
    os::unix::fs::{PermissionsExt, symlink},
    path::{Path, PathBuf},
    process::Command,
    thread::sleep,
    time::{Duration, Instant, SystemTime},
};

use program::*;
use serde_json::{Value, json};

const BUILD: &str = "Implement";
/// How much is free of a disk with 500 GB, in millions of bytes.
const PLENTY: u64 = 200_000;
/// Too little for a start, and enough for what runs.
const LITTLE: u64 = 5_000;
/// Too little for anything.
const NOTHING: u64 = 400;

const FINISH: &str = "call take_messages {}\nwrite quiet.txt Nothing rings.\n\
    call finish_phase {\"summary\": \"Quiet\", \"gaps\": [], \"handled\": \"$ids\"}\nfinish\n";

struct World {
    place: Place,
    host: Option<Orchard>,
    /// How much is free, see [`World::free`].
    now: Cell<u64>,
}

impl World {
    fn new(free: u64) -> Self {
        let world = Self::with(free, &[]);
        world.host().allow_spending();
        world
    }

    fn with(free: u64, more: &[(&str, &str)]) -> Self {
        let place = Place::new();
        place.script("implement", FINISH);
        let until = "while [ ! -e \"$1\" ]; do sleep 0.1; done\n";
        fs::write(place.path("until.sh"), until).unwrap();
        let mut world = Self {
            place,
            host: None,
            now: Cell::new(free),
        };
        world.free(free);
        world.start(more);
        world
    }

    /// Replaced at once, because Orchard can read it at any moment.
    fn free(&self, millions: u64) {
        self.now.set(millions);
        let new = self.place.path("disk.new");
        fs::write(&new, format!("{millions} 500000")).unwrap();
        fs::rename(new, self.place.path("disk")).unwrap();
    }

    fn start(&mut self, more: &[(&str, &str)]) {
        self.host = Some(self.another(more));
    }

    fn another(&self, more: &[(&str, &str)]) -> Orchard {
        let program = own(env!("CARGO_BIN_EXE_orchard"));
        self.with_all(more, |all| Orchard::start_with(&program, &self.place, all))
    }

    /// For something that kills it by itself, also before it says its link.
    fn dies(&self, more: &[(&str, &str)]) {
        self.with_all(more, |all| Orchard::dies_with(&self.place, all));
    }

    fn with_all<T>(&self, more: &[(&str, &str)], start: impl Fn(&[(&str, &str)]) -> T) -> T {
        let disk = self.place.path("disk");
        let limits = format!("{LIMITS}|look for room=100|sweep=500");
        let mut all = vec![
            ("ORCHARD_DISK", disk.to_str().unwrap()),
            ("ORCHARD_LIMITS", &limits),
        ];
        // The last one with a name counts.
        all.extend(more);
        start(&all)
    }

    /// What it writes on standard error. It is closed again once it certainly cleaned up.
    fn says_while_it_starts(&self, more: &[(&str, &str)]) -> String {
        let (program, says) = self.place.program_that_writes_down_what_it_says();
        let limits = at_once();
        let mut all = vec![("ORCHARD_LIMITS", &*limits)];
        all.extend(more);
        let started = self.with_all(&all, |all| Orchard::start_with(&program, &self.place, all));
        cleaned();
        assert!(started.stop().success());
        fs::read_to_string(&says).unwrap()
    }

    fn host(&self) -> &Orchard {
        self.host.as_ref().unwrap()
    }

    fn stop(&mut self) {
        assert!(self.host.take().unwrap().stop().success());
    }

    fn kill(&mut self) {
        let host = self.host.take().unwrap();
        host.signal("-KILL");
        host.died();
    }

    fn data(&self, name: &str) -> PathBuf {
        self.place.data().join(name)
    }

    /// Its first copy needs room too.
    fn project(&self) -> String {
        let now = self.now.get();
        self.free(PLENTY);
        let project = self.host().add_project_with(&self.place, &json!([]));
        self.free(now);
        project
    }

    /// What stands in these folders that runs use.
    fn made(&self) -> Vec<PathBuf> {
        let folders = ["work", "scratch", "readable", "private/runs"];
        folders
            .iter()
            .flat_map(|name| all(&self.data(name)))
            .collect()
    }

    /// A step of a script that ends once [`World::go`] was called.
    fn until_go(&self) -> String {
        let (until, go) = (self.place.path("until.sh"), self.place.path("go"));
        format!("run sh {} {}\n", until.display(), go.display())
    }

    fn go(&self) {
        fs::write(self.place.path("go"), "").unwrap();
    }

    fn runs(&self) -> i64 {
        self.place.number("SELECT count(*) FROM runs").unwrap()
    }
}

fn all(folder: &Path) -> Vec<PathBuf> {
    let entries = fs::read_dir(folder).into_iter().flatten();
    entries.flatten().map(|entry| entry.path()).collect()
}

/// Whether a file with this name is anywhere in this folder.
fn has(folder: &Path, name: &str) -> bool {
    all(folder).iter().any(|one| {
        let is_folder = fs::symlink_metadata(one).is_ok_and(|found| found.is_dir());
        one.ends_with(name) || is_folder && has(one, name)
    })
}

fn until(what: &str, is: impl Fn() -> bool) {
    until_with(what, is, String::new);
}

fn until_with(what: &str, is: impl Fn() -> bool, details: impl Fn() -> String) {
    let began = Instant::now();
    while !is() {
        assert!(began.elapsed().as_secs() < 30, "never: {what}{}", details());
        sleep(Duration::from_millis(40));
    }
}

/// Why this phase waits, where every list of tasks says it.
fn waits(task: &Value) -> Option<&str> {
    let phases = task["phases"].as_array().unwrap().iter();
    let mut found = phases.filter_map(|phase| phase["noRoom"].as_str());
    found.next()
}

/// The state of a check, with all of it among the output of a test that fails.
fn state(check: &Value) -> &str {
    eprintln!("{check}");
    check["state"].as_str().unwrap_or_default()
}

/// The tap on Continue, by an owner who sees this pause.
fn continue_in_the_pause(host: &Orchard, task: &str, number: i64) {
    let shown = host.task(task);
    let (path, mut body) = resume(&shown, BUILD);
    body["pause"] = number.into();
    body["pace"] = shown["pace"].clone();
    host.tap(&path, &body);
}

/// Asked again a few times, because what must not happen would come within one look.
fn stays(what: &str, is: impl Fn() -> bool) {
    for _ in 0..8 {
        assert!(is(), "{what}");
        sleep(Duration::from_millis(80));
    }
}

const SAYS: &str =
    "The disk has 5 GB free, and this needs 10.1 GB, so it starts by itself once there is room.";

#[test]
fn a_tap_waits_for_room_and_starts_by_itself() {
    let world = World::new(LITTLE);
    let host = world.host();
    world
        .place
        .script("implement", &(world.until_go() + FINISH));
    let task = host.add_task(&world.project(), "Quiet hours");
    host.start_phase(&task, BUILD);
    let shown = host.until(&task, BUILD, |phase| phase["status"] == "working");
    until("it says why", || waits(&host.task(&task)) == Some(SAYS));
    assert_eq!(
        world.made(),
        [""; 0].map(PathBuf::from),
        "nothing is made yet"
    );

    // The inbox and the log say it too, and the log once.
    let inbox = host.get("/api/inbox");
    assert_eq!(inbox["items"][0]["detail"], SAYS, "{inbox:#}");
    world.free(LITTLE - 1000);
    until("the numbers are those of now", || {
        waits(&host.task(&task)).is_some_and(|says| says.starts_with("The disk has 4 GB free"))
    });
    let log = host.log_text(phase(&shown, BUILD));
    assert_eq!(
        log.matches("starts by itself once there is room").count(),
        1,
        "{log}"
    );

    world.free(PLENTY);
    until("its agent works", || !all(&world.data("work")).is_empty());
    until("it waits no more", || waits(&host.task(&task)).is_none());
    assert_eq!(phase(&host.task(&task), BUILD)["status"], "working");
    world.go();
    let done = host.until_status(&task, BUILD, "result");
    assert_eq!(
        phase(&done, BUILD)["run"]["generation"],
        1,
        "it cost no try"
    );
    assert_eq!((waits(&done), world.runs()), (None, 1));
    assert!(all(&world.data("private/waits")).is_empty());
}

/// The owner stands in front of it, so it does not wait.
#[test]
fn a_new_project_without_room_is_refused_with_the_numbers() {
    let world = World::new(LITTLE);
    let repo = world.place.repo();
    let project = json!({
        "name": "Bells", "repo": repo, "git": repo.join(".git"), "base": "main", "checks": [],
    });
    let says = "The disk has 5 GB free, and this needs 10.1 GB. Make room, and then try again.";
    let (status, why) = world.host().refused("/api/projects", &project);
    assert_eq!((status, &*why), (422, says));
    assert_eq!(world.host().get("/api/projects"), json!([]));
}

/// There was room at the door, and none when git wrote the files. Nothing ran, so it waits again.
#[test]
fn a_disk_that_fills_up_while_the_folder_is_made_sends_the_run_back_to_wait() {
    let world = World::new(PLENTY);
    let (fills, disk) = (world.place.path("fills"), world.place.path("disk"));
    world.place.before_git(&format!(
        "if [ -e '{fills}' ]; then case \"$*\" in *read-tree*--reset*) /bin/rm '{fills}'; echo \
         '{LITTLE} 500000' > '{disk}.new'; /bin/mv '{disk}.new' '{disk}'; echo 'fatal: write error: \
         No space left on device' >&2; exit 128;; esac; fi",
        fills = fills.display(),
        disk = disk.display(),
    ));
    let host = world.host();
    let task = host.add_task(&world.project(), "Quiet hours");
    fs::write(&fills, "").unwrap();
    host.start_phase(&task, BUILD);
    until("it waits", || waits(&host.task(&task)) == Some(SAYS));
    assert!(!fills.exists());
    world.free(PLENTY);
    let done = host.until_status(&task, BUILD, "result");
    assert_eq!(phase(&done, BUILD)["run"]["generation"], 1);
    assert_eq!(world.runs(), 1);
}

/// Whether the same agent goes on is decided once for each run. So one that fails after that says so,
/// and does not wait to be stopped by its own second try.
#[test]
fn a_start_that_fails_after_its_agent_was_decided_does_not_wait() {
    let mut world = World::new(PLENTY);
    world.stop();
    let (at, hold) = Hold::at(&world.place, "copied");
    let fail = world.place.path("fail");
    let fails = format!("agent decided={}", fail.display());
    world.start(&[("ORCHARD_HOLD_AT", &at), ("ORCHARD_FAIL_AT", &fails)]);
    let host = world.host();
    let task = host.add_task(&world.project(), "Quiet hours");
    fs::write(&fail, "").unwrap();
    hold.on();
    host.start_phase(&task, BUILD);
    hold.until_there();
    world.free(LITTLE);
    hold.go_on();
    let ended = host.until_status(&task, BUILD, "stopped");
    let says = "It could not start. A test wants this to fail.";
    assert_eq!(phase(&ended, BUILD)["run"]["detail"], says);
    assert_eq!(waits(&ended), None);
}

/// The owner need not wait for it, and one that was stopped never starts.
#[test]
fn a_stop_ends_the_wait_and_nothing_of_it_starts() {
    let world = World::new(LITTLE);
    let host = world.host();
    let task = host.add_task(&world.project(), "Quiet hours");
    host.start_phase(&task, BUILD);
    until("it waits", || waits(&host.task(&task)).is_some());
    let shown = host.task(&task);
    let one = phase(&shown, BUILD);
    let stop = json!({ "generation": one["run"]["generation"] });
    host.tap(&format!("/api/phases/{}/stop", text(&one["id"])), &stop);
    let stopped = host.until_status(&task, BUILD, "stopped");
    assert_eq!(waits(&stopped), None);
    world.free(PLENTY);
    stays("it stays stopped", || {
        phase(&host.task(&task), BUILD)["status"] == "stopped" && world.made().is_empty()
    });
    host.resume(&task, BUILD);
    host.until_status(&task, BUILD, "result");
}

/// Neither room nor another Orchard brings back what the owner dropped.
#[test]
fn work_of_a_task_that_is_dropped_while_it_waits_never_starts() {
    let mut world = World::new(LITTLE);
    let host = world.host();
    let task = host.add_task(&world.project(), "Quiet hours");
    host.start_phase(&task, BUILD);
    until("it waits", || waits(&host.task(&task)).is_some());
    let shown = host.task(&task);
    host.tap(&format!("/api/tasks/{task}/drop"), &dropping(&shown));
    until("it does not wait any more", || {
        waits(&host.task(&task)).is_none()
    });
    world.free(PLENTY);
    let nothing = |world: &World| world.made().is_empty() && world.runs() == 1;
    stays("nothing of it starts", || nothing(&world));
    world.stop();
    world.start(&[]);
    stays("nor in the next Orchard", || nothing(&world));
}

/// What waits did not begin, so it is no worker that a pause lets finish. Neither room nor the end of
/// the pause nor another Orchard brings it back. A tap in the pause counts all the same.
#[test]
fn a_pause_ends_what_waits_and_a_tap_in_the_pause_starts_it() {
    let mut world = World::new(LITTLE);
    let project = world.project();
    let task = world.host().add_task(&project, "Quiet hours");
    world.host().start_phase(&task, BUILD);
    let begins_to_wait = |world: &World| {
        until("it waits", || waits(&world.host().task(&task)).is_some());
    };
    begins_to_wait(&world);
    let at = |what: &str| format!("/api/projects/{project}/{what}");
    let shown = world.host().get(&at("pause"));
    assert_eq!(shown["running"][0]["waits"], true, "{shown:#}");

    let pause = |world: &World, newest: i64| {
        let paused = world.host().tap(&at("pause"), &json!({ "newest": newest }));
        assert_eq!(paused["paused"]["number"], newest + 1);
    };
    let is_over = |world: &World| {
        let says = "Stopped because you paused its project.";
        let is_told = |phase: &Value| phase["run"]["detail"] == says;
        let ended = world.host().until(&task, BUILD, is_told);
        assert_eq!(phase(&ended, BUILD)["status"], "stopped");
        assert_eq!(waits(&ended), None);
    };
    let nothing = |world: &World, runs: i64| {
        let now = world.host().task(&task);
        let one = phase(&now, BUILD);
        world.made().is_empty() && one["status"] == "stopped" && one["run"]["generation"] == runs
    };
    pause(&world, 0);
    is_over(&world);
    world.free(PLENTY);
    stays("no room starts it", || nothing(&world, 1));
    let on = json!({ "pause": 1, "starts": [] });
    world.host().tap(&at("go-on"), &on);
    stays("nor does the end of the pause", || nothing(&world, 1));
    world.stop();
    world.start(&[]);
    stays("nor another Orchard", || nothing(&world, 1));

    // In the pause the owner taps for exactly this task. Then it waits and starts as ever, unless they
    // hold it again.
    pause(&world, 1);
    world.free(LITTLE);
    continue_in_the_pause(world.host(), &task, 2);
    begins_to_wait(&world);
    let hold = json!({ "pause": 2, "pace": world.host().task(&task)["pace"] });
    world.host().tap(&format!("/api/tasks/{task}/hold"), &hold);
    is_over(&world);
    world.free(PLENTY);
    stays("held again", || nothing(&world, 2));
    world.free(LITTLE);
    continue_in_the_pause(world.host(), &task, 2);
    begins_to_wait(&world);
    world.free(PLENTY);
    let done = world.host().until_status(&task, BUILD, "result");
    assert_eq!(phase(&done, BUILD)["run"]["generation"], 3);
}

/// At the pause it was still at work on its folder, so nobody knew that it would have to wait. Whoever
/// reads that it stopped reads why in the same moment, also if Orchard dies right then.
#[test]
fn what_has_to_wait_only_after_the_pause_does_not_begin_in_it() {
    for dies in [false, true] {
        let mut world = World::new(PLENTY);
        let [fills, disk, there] = ["fills", "disk", "there"].map(|name| world.place.path(name));
        world.place.before_git(&format!(
            "if [ -e '{fills}' ]; then case \"$*\" in *read-tree*--reset*) /bin/rm '{fills}'; : > \
             '{there}'; while [ ! -e '{go}' ]; do sleep 0.1; done; echo '{LITTLE} 500000' > \
             '{disk}.new'; /bin/mv '{disk}.new' '{disk}'; exit 128;; esac; fi",
            go = world.place.path("go").display(),
            fills = fills.display(),
            disk = disk.display(),
            there = there.display(),
        ));
        world.stop();
        let (at, hold) = Hold::at(&world.place, "ended by the pause");
        hold.on();
        world.start(&[("ORCHARD_HOLD_AT", &at)]);
        let host = world.host();
        let project = world.project();
        let task = host.add_task(&project, "Quiet hours");
        fs::write(&fills, "").unwrap();
        host.start_phase(&task, BUILD);
        until("its folder is being made", || there.exists());
        let path = format!("/api/projects/{project}/pause");
        host.tap(&path, &json!({ "newest": 0 }));
        let now = host.task(&task);
        assert_eq!(phase(&now, BUILD)["status"], "working", "it may finish");
        world.go();
        let says = "Stopped because you paused its project.";
        let is_told = |world: &World| {
            let ended = world.host().until_status(&task, BUILD, "stopped");
            let ended = phase(&ended, BUILD);
            assert_eq!(ended["run"]["detail"], says);
            let log = world.host().log_text(ended);
            assert_eq!(log.matches(says).count(), 1, "{log}");
        };
        hold.until_there();
        is_told(&world);
        if dies {
            world.kill();
            world.start(&[]);
        } else {
            hold.go_on();
        }
        world.free(PLENTY);
        stays("no room starts it", || {
            let now = world.host().task(&task);
            world.runs() == 1 && phase(&now, BUILD)["status"] == "stopped"
        });
        is_told(&world);
        assert!(all(&world.data("private/waits")).is_empty());
    }
}

/// Orchard dies between the pause and the end of what waited.
#[test]
fn a_crash_right_after_the_pause_brings_nothing_back() {
    let mut world = World::new(LITTLE);
    let project = world.project();
    let task = world.host().add_task(&project, "Quiet hours");
    world.stop();
    world.start(&[("ORCHARD_DIE_AT", "pause recorded")]);
    world.host().start_phase(&task, BUILD);
    until("it waits", || waits(&world.host().task(&task)).is_some());
    let path = format!("/api/projects/{project}/pause");
    let _ = world.host().try_tap(&path, &json!({ "newest": 0 }));
    world.host.take().unwrap().died();
    world.free(PLENTY);
    world.start(&[]);
    world.host().until_status(&task, BUILD, "stopped");
    stays("nothing of it starts", || {
        world.made().is_empty() && world.runs() == 1
    });
    assert!(all(&world.data("private/waits")).is_empty());
}

/// Closing Orchard or its death is no reason to end what has not begun.
#[test]
fn what_waits_goes_on_waiting_after_a_restart_and_after_a_crash() {
    let mut world = World::new(LITTLE);
    let host = world.host();
    let task = host.add_task(&world.project(), "Quiet hours");
    host.start_phase(&task, BUILD);
    until("it waits", || waits(&host.task(&task)).is_some());
    for is_crash in [false, true] {
        match is_crash {
            true => world.kill(),
            false => world.stop(),
        }
        world.start(&[]);
        until("it waits again", || {
            waits(&world.host().task(&task)) == Some(SAYS)
        });
        assert!(world.made().is_empty());
    }
    // Also if the room comes while no Orchard runs.
    world.stop();
    world.free(PLENTY);
    world.start(&[]);
    let done = world.host().until_status(&task, BUILD, "result");
    assert_eq!(phase(&done, BUILD)["run"]["generation"], 1);
    let log = world.host().log_text(phase(&done, BUILD));
    assert_eq!(log.matches("once there is room").count(), 1, "{log}");
}

/// Wherever it dies between the wait and the start, the owner can go on, and nothing runs twice.
#[test]
fn a_crash_at_the_door_leaves_nothing_half() {
    for point in ["waits for room", "room found", "copied"] {
        let mut world = World::new(PLENTY);
        let task = world.host().add_task(&world.project(), "Quiet hours");
        world.stop();
        world.free(LITTLE);
        world.start(&[("ORCHARD_DIE_AT", point)]);
        let shown = world.host().task(&task);
        let (path, body) = start(&shown, BUILD);
        let _ = world.host().try_tap(&path, &body);
        if point != "waits for room" {
            until("it waits", || all(&world.data("private/waits")).len() == 1);
            world.free(PLENTY);
        }
        until("it dies", || world.host().try_get("/api/inbox").is_none());
        world.host.take().unwrap().died();
        world.free(PLENTY);
        world.start(&[]);
        let settled = |phase: &Value| {
            ["result", "stopped"].contains(&text(&phase["status"]))
                && phase.get("handoffBlocked").is_none()
        };
        let now = world.host().until(&task, BUILD, settled);
        if phase(&now, BUILD)["status"] == "stopped" {
            assert_ne!(point, "waits for room", "it only waited");
            world.host().resume(&task, BUILD);
            world.host().until_status(&task, BUILD, "result");
        }
        assert!(world.runs() <= 2, "{point}");
        until("its folders go", || world.made().is_empty());
        assert!(all(&world.data("private/waits")).is_empty(), "{point}");
    }
}

/// It keeps its yes, and is no run until it can be one.
#[test]
fn what_was_approved_waits_for_room_and_starts_once() {
    let mut world = World::new(LITTLE);
    let task = world.host().add_task(&world.project(), "Quiet hours");
    let shown = world.host().task(&task);
    let (path, body) = by_itself(world.host(), &shown, STAND_IN, &[BUILD]);
    world.host().tap(&path, &body);
    let stuck = |world: &World| {
        let task = world.host().task(&task);
        task["startsItself"]["stuck"].as_str().map(str::to_owned)
    };
    let says = "The disk has 5 GB free, and this needs 10.1 GB.";
    until("the owner reads why", || {
        stuck(&world).is_some_and(|why| why.contains(says))
    });
    world.stop();
    world.start(&[]);
    until("and after a restart", || {
        stuck(&world).is_some_and(|why| why.contains(says))
    });
    assert_eq!(world.runs(), 0, "nothing is used up");
    assert_eq!(world.host().task(&task)["startsItself"]["holds"], true);

    world.free(PLENTY);
    let done = world.host().until_status(&task, BUILD, "result");
    assert_eq!(phase(&done, BUILD)["run"]["generation"], 1);
    stays("one start", || world.runs() == 1);
}

#[test]
fn a_message_can_end_an_overdue_wait_before_the_regular_pass() {
    let mut world = World::new(LITTLE);
    world.stop();
    let (at, hold) = Hold::at(&world.place, "waits for room");
    world.start(&[
        ("ORCHARD_LIMITS", "look around=120000|look for room=100"),
        ("ORCHARD_HOLD_AT", &at),
    ]);
    let host = world.host();
    hold.on();
    let begin = json!({ "text": "Why?", "accountId": STAND_IN, "signedIn": STAND_IN });
    let thread = host.tap("/api/threads", &begin);
    let path = format!("/api/threads/{}", text(&thread["id"]));
    hold.until_there();
    // Until the agent reads its first message, the deadline is 15 minutes from the start.
    world
        .place
        .sql("UPDATE runs SET started_at=strftime('%Y-%m-%dT%H:%M:%fZ','now','-16 minutes')");
    let mut again = begin;
    again["generation"] = 1.into();
    again["working"] = true.into();
    again["newest"] = host.get(&path)["newest"].clone();
    let (status, _) = host.refused(&format!("{path}/messages"), &again);
    assert_eq!(status, 409);
    assert_eq!(
        world
            .place
            .number("SELECT count(*) FROM workers WHERE state='fenced'"),
        Some(1)
    );
    hold.go_on();
    until("the thread ends", || {
        host.get(&path)["run"]["ending"].is_string()
    });
    let ended = host.get(&path);
    assert_eq!(ended["status"], "stopped");
    assert_eq!(ended["run"]["ending"], "stopped");
    assert!(
        text(&ended["run"]["detail"]).contains("its time was up"),
        "{ended}"
    );
    assert!(world.made().is_empty());
}

/// A thread has half an hour. The wait is no part of it.
#[test]
fn a_thread_waits_without_losing_its_time() {
    let world = World::new(LITTLE);
    let host = world.host();
    world
        .place
        .script("thread", "call take_messages {}\nhang\n");
    let begin = json!({ "text": "Why?", "accountId": STAND_IN, "signedIn": STAND_IN });
    let thread = host.tap("/api/threads", &begin);
    let path = format!("/api/threads/{}", text(&thread["id"]));
    let log = || host.get(&format!("{path}/log")).to_string();
    until("it says why", || log().contains("The disk has 5 GB free"));
    assert_eq!(host.get(&path)["status"], "working");
    // As if it had waited for some minutes.
    let ago = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-8 minutes')";
    world
        .place
        .sql(&format!("UPDATE runs SET started_at={ago}"));
    assert!(world.made().is_empty());
    world.free(PLENTY);
    until("its agent runs", || {
        !all(&world.data("private/runs")).is_empty()
    });
    let took = "SELECT unixepoch()-unixepoch(started_at) FROM runs";
    assert!(world.place.number(took).unwrap() < 60);
    host.tap(&format!("{path}/stop"), &json!({ "generation": 1 }));
}

#[test]
fn a_lead_that_starts_itself_comes_once_there_is_room() {
    let world = World::with(PLENTY, &[]);
    let host = world.host();
    let asks = "call request_help {\"kind\": \"clarification\", \"goal\": \"Test it\", \
        \"situation\": \"One file.\", \"ask\": \"Where?\", \"blocking\": true, \"safeDefault\": \
        \"Wait.\"}\nfinish\n";
    world.place.script("implement", &(world.until_go() + asks));
    world.place.script("lead", "call get_brief {}\nhang\n");
    let project = world.project();
    host.add_lead(&project);
    let task = host.add_task(&project, "Quiet hours");
    host.start_phase(&task, BUILD);
    until("the worker runs", || !all(&world.data("work")).is_empty());
    world.free(LITTLE);
    world.go();
    host.until_status(&task, BUILD, "asks");
    let lead = || host.get("/api/projects")[0]["lead"].clone();
    stays("no Lead starts", || lead()["run"].is_null());
    assert_eq!(world.runs(), 1);
    world.free(PLENTY);
    until("it starts", || lead()["status"] == "working");
    assert_eq!(world.runs(), 2);
}

/// Passes once a file is there. Of what is outside, a check sees only prepared downloads.
fn until_passes() -> Value {
    let script =
        "touch \"$TMPDIR/began\"; while [ ! -e \"$XDG_CACHE_HOME/passes\" ]; do sleep 0.1; done";
    json!([{ "name": "Slow", "command": ["sh", "-c", script] }])
}

/// The one check of a task whose worker has handed something in.
fn with_check(world: &World) -> (String, String, impl Fn() -> Value) {
    let host = world.host();
    let project = host.add_project_with(&world.place, &until_passes());
    let prepared = world.data("prepared").join(&project);
    fs::create_dir_all(prepared).unwrap();
    let task = host.add_task(&project, "Quiet hours");
    host.start_phase(&task, BUILD);
    let of = task.clone();
    let check = move || phase(&host.task(&of), BUILD)["checks"][0].clone();
    (project, task, check)
}

#[test]
fn a_check_waits_for_room_and_costs_no_attempt() {
    let world = World::new(PLENTY);
    world
        .place
        .script("implement", &(world.until_go() + FINISH));
    let (project, _, check) = with_check(&world);
    until("the worker runs", || !all(&world.data("work")).is_empty());
    world.free(LITTLE);
    world.go();
    let says =
        "The disk has 5 GB free, and this needs 10.1 GB, so it runs by itself once there is room.";
    until("it says why", || check()["output"] == says);
    assert_eq!(check()["state"], "waiting");
    assert!(all(&world.data("checks")).is_empty());
    fs::write(world.data("prepared").join(project).join("passes"), "").unwrap();
    world.free(PLENTY);
    until("it runs by itself", || check()["state"] == "pass");
    assert_eq!(check()["attempt"], 1);
}

/// Prepared downloads are copied into a check, so they need room too. A Mac copies none.
#[cfg_attr(on_a_mac_too, doc = "A check copies no downloads there")]
#[test]
fn a_check_needs_room_for_the_downloads_that_it_copies() {
    let world = World::new(PLENTY);
    world
        .place
        .script("implement", &(world.until_go() + FINISH));
    let (project, _, check) = with_check(&world);
    let large = world.data("prepared").join(project).join("large");
    fs::write(large, vec![1; 200_000_000]).unwrap();
    until("the worker runs", || !all(&world.data("work")).is_empty());
    world.free(LITTLE);
    world.go();
    let needs = if cfg!(target_os = "macos") {
        "10.1 GB"
    } else {
        "10.3 GB"
    };
    let says = format!(
        "The disk has 5 GB free, and this needs {needs}, so it runs by itself once there is room."
    );
    until("it says why", || check()["output"] == says);
}

/// What the disk did says nothing about the work. The second time the owner has to know.
#[cfg_attr(on_a_mac_too, doc = "Its leash ends a check in another way")]
#[test]
fn a_check_that_the_disk_ended_runs_again_and_never_fails_for_that() {
    let world = World::new(PLENTY);
    let (_, _, check) = with_check(&world);
    // One that is stopped before its guard listens says that nobody knows what is left of it.
    let runs = || state(&check()) == "running" && has(&world.data("checks"), "began");
    until("it runs", runs);
    world.free(NOTHING);
    until("it ends and waits", || {
        state(&check()) == "waiting" && all(&world.data("checks")).is_empty()
    });
    assert!(text(&check()["output"]).starts_with("The disk has 0.4 GB free"));
    world.free(PLENTY);
    until("it runs again", runs);
    world.free(NOTHING);
    until("the owner has it", || state(&check()) == "unknown");
    let told = check()["output"].clone();
    assert!(
        text(&told).contains("That says nothing about the work. It ran twice"),
        "{told}"
    );
    until("its folders go", || all(&world.data("checks")).is_empty());
}

/// A stop comes while a check that the disk ended goes back to wait. Nobody would read it any more, so it
/// is refused instead of being taken and forgotten.
#[test]
fn a_stop_of_a_check_that_goes_back_to_wait_is_not_lost() {
    let mut world = World::new(PLENTY);
    let (at, hold) = Hold::at(&world.place, "check runs again");
    world.stop();
    world.start(&[("ORCHARD_HOLD_AT", &at)]);
    let (_, task, check) = with_check(&world);
    until("it runs", || {
        state(&check()) == "running" && has(&world.data("checks"), "began")
    });
    hold.on();
    world.free(NOTHING);
    hold.until_there();
    let shown = check();
    let stop = json!({
        "requestId": new_id(), "commit": shown["commit"], "name": "Slow", "attempt": shown["attempt"],
    });
    let id = text(&phase(&world.host().task(&task), BUILD)["id"]).to_owned();
    let (status, why) = (world.host()).refused(&format!("/api/phases/{id}/checks/stop"), &stop);
    assert_eq!(
        (status, &*why),
        (
            409,
            "This check does not run at this moment. Look at it again."
        )
    );
    hold.go_on();
    until("it waits", || state(&check()) == "waiting");
}

/// It is stopped after room was found and before its command began. So the command never begins.
#[test]
fn a_trial_that_is_stopped_before_it_begins_never_runs() {
    let mut world = World::new(PLENTY);
    let (at, hold) = Hold::at(&world.place, "check begins");
    world.stop();
    // Or it would be ended before it says that it began.
    let limits = format!("{LIMITS}|look at a check=5000");
    world.start(&[("ORCHARD_HOLD_AT", &at), ("ORCHARD_LIMITS", &limits)]);
    let host = world.host();
    let path = format!("/api/projects/{}/trials", world.project());
    hold.on();
    let check = json!({ "name": "Trial", "command": ["sh", "-c", "echo Began; sleep 60"] });
    host.tap(&path, &json!({ "check": check, "base": "main" }));
    hold.until_there();
    let trial = || host.get(&path)[0].clone();
    host.tap(
        &format!("{path}/stop"),
        &json!({ "trialId": trial()["id"] }),
    );
    hold.go_on();
    until("it ends", || trial()["state"] == "cancelled");
    assert_eq!(trial()["output"], "You stopped it.");
}

#[cfg_attr(on_a_mac_too, doc = "Its leash ends a check in another way")]
#[test]
fn a_trial_waits_and_a_stop_ends_that_too() {
    let world = World::new(LITTLE);
    let host = world.host();
    let path = format!("/api/projects/{}/trials", world.project());
    let check = json!({ "name": "Trial", "command": ["sh", "-c", "echo Fine"] });
    let newest = || host.get(&path)[0].clone();
    let tap = |before: Option<Value>| {
        let mut body = json!({ "check": check, "base": "main" });
        if let Some(before) = before {
            body["newest"] = before["id"].clone();
        }
        host.tap(&path, &body);
    };
    let waits = || {
        newest()["output"]
            .as_str()
            .is_some_and(|says| says.contains("runs by itself"))
    };
    tap(None);
    until("it says why", waits);
    host.tap(
        &format!("{path}/stop"),
        &json!({ "trialId": newest()["id"] }),
    );
    until("it ends", || newest()["state"] != "running");
    tap(Some(newest()));
    until("it waits", waits);
    world.free(PLENTY);
    until("it passes", || newest()["state"] == "pass");

    // Nobody runs it again, so it says nothing of a second time.
    let body = json!({ "check": until_passes()[0], "base": "main", "newest": newest()["id"] });
    host.tap(&path, &body);
    until("it runs", || has(&world.data("checks"), "began"));
    world.free(NOTHING);
    until("the full disk ends it", || newest()["state"] == "unknown");
    let says = "This has no result, because the disk of this computer was full while it ran. Make room, \
        and then try it again.";
    assert_eq!(newest()["output"], says);
}

/// The agent could not work, and nobody says that it was the agent's fault. What it had saved is there.
#[test]
fn a_full_disk_while_an_agent_works_loses_no_save_and_says_what_happened() {
    let world = World::new(PLENTY);
    let host = world.host();
    let saves = "call take_messages {}\nwrite quiet.txt Saved.\n\
        call save_progress {\"note\": \"Half of it\"}\n";
    let script = format!(
        "== run 1\n{saves}{}crash 3\n== run 2\n{FINISH}",
        world.until_go()
    );
    world.place.script("implement", &script);
    let project = world.project();
    let task = host.tap(
        &format!("/api/projects/{project}/tasks"),
        &json!({
            "title": "Quiet hours", "outcome": "At night nothing rings.",
            "workflow": SMALL_CHANGE, "fingerprint": host.fingerprint(SMALL_CHANGE),
            "design": DESIGN,
        }),
    );
    // Orchard may try again by itself twice, but not for this.
    let mut yes = approval(&task);
    yes["startsItself"] = json!({
        "accountId": STAND_IN, "signedIn": STAND_IN, "phases": seen_phases(&task, &[BUILD]),
        "startsFrom": host.starts_from(&task), "before": before(&task), "tries": 2,
    });
    let id = text(&task["id"]).to_owned();
    host.tap(&format!("/api/tasks/{id}/approve"), &yes);
    host.until(&id, BUILD, |phase| phase["save"]["number"] == 1);
    world.free(NOTHING);
    world.go();
    let ended = host.until_status(&id, BUILD, "stopped");
    let run = phase(&ended, BUILD)["run"].clone();
    let why = text(&run["detail"]);
    let says = "The disk had only 0.4 GB free when it ended, so it may not have been able to work or \
        to save. What it had saved is kept. Make room, and then continue it.";
    assert!(why.starts_with(says), "{why}");
    assert_eq!(phase(&ended, BUILD)["save"]["number"], 1);
    world.free(PLENTY);
    stays("nothing tries again by itself", || world.runs() == 1);
    host.resume(&id, BUILD);
    host.until_status(&id, BUILD, "result");
}

/// Git says that the disk is full when the edits of a run should be kept, or only that something went
/// wrong while it is. They wait in their folder, and are not moved to where the owner has to look
/// after them.
#[test]
fn edits_that_find_no_room_are_kept_a_little_later() {
    for (free, says) in [
        (PLENTY, "write error: No space left on device"),
        (
            PLENTY,
            "sha1 file 'index.lock' write error. Out of diskspace",
        ),
        (NOTHING, "it went wrong"),
    ] {
        let world = World::new(PLENTY);
        let full = world.place.path("full");
        let hold = world.place.path("hold");
        world.place.before_git(&format!(
            "if [ -e '{full}' ]; then for one in \"$@\"; do case $one in read-tree|add|hash-object|\
             write-tree|commit-tree) echo \"fatal: {says}\" >&2
             if [ -e '{hold}' ]; then : > '{hold}.here'; while [ -e '{hold}' ]; do sleep 0.05; done; fi
             exit 128;; esac; done; fi",
            full = full.display(),
            hold = hold.display(),
        ));
        let host = world.host();
        let leaves = "write only-here.txt Valuable.\nfinish\n";
        let script = format!("call get_brief {{}}\n{}{leaves}", world.until_go());
        world.place.script("implement", &script);
        let project = world.project();
        let task = host.add_task(&project, "Quiet hours");
        host.start_phase(&task, BUILD);
        until("it works", || !all(&world.data("private/runs")).is_empty());
        host.until(&task, BUILD, |phase| !host.log_text(phase).is_empty());
        fs::write(&full, "").unwrap();
        world.free(free);
        world.go();
        let one = || phase(&host.task(&task), BUILD).clone();
        let details = || {
            let log = host.log_text(&one());
            let mut lines = log.lines().rev().take(8).collect::<Vec<_>>();
            lines.reverse();
            format!(" after {says}\n{}", lines.join("\n"))
        };
        let wait = |what: &str, is: &dyn Fn() -> bool| until_with(what, is, details);
        wait("the log says so", &|| {
            host.log_text(&one()).contains("nearly full")
        });
        sleep(Duration::from_secs(2));
        let log = host.log_text(&one());
        assert_eq!(log.matches("nearly full").count(), 1, "{}", details());
        let work = all(&world.data("work"));
        assert!(work[0].join("only-here.txt").is_file(), "{says}");
        assert!(all(&world.data("kept")).is_empty(), "{says}");

        // Git has already failed on a retry, but the Host hears about it only after room returns.
        fs::write(&hold, "").unwrap();
        wait("Git fails again", &|| hold.with_extension("here").exists());
        fs::remove_file(&full).unwrap();
        world.free(PLENTY);
        fs::remove_file(hold).unwrap();
        wait("they are kept", &|| {
            let phase = one();
            assert!(phase["run"]["kept"].is_null(), "folder moved{}", details());
            phase["run"]["setAside"]["files"] == 1
        });
        wait("the folder goes", &|| world.made().is_empty());
        assert!(all(&world.data("kept")).is_empty(), "{says}");
        let copy = world.data(&format!("private/projects/{project}.git"));
        let file = format!("refs/orchard/aside/{}/1:only-here.txt", text(&one()["id"]));
        assert_eq!(git(&copy, &["show", &file]), "Valuable.", "{says}");
        assert_eq!(
            host.log_text(&one()).matches("nearly full").count(),
            1,
            "{}",
            details()
        );
    }
}

#[test]
fn an_unexplained_failure_to_keep_edits_gets_one_retry_with_room() {
    let world = World::new(PLENTY);
    let [go, disk, tries] = ["go", "disk", "tries"].map(|name| world.place.path(name));
    world.place.before_git(&format!(
        "if [ -e '{go}' ] && [ \"$1\" = commit-tree ]; then
             echo x >> '{tries}'
             free={PLENTY}
             if [ \"$(wc -l < '{tries}')\" -eq 2 ]; then free={NOTHING}; fi
             echo \"$free 500000\" > '{disk}.new'; /bin/mv '{disk}.new' '{disk}'
             echo 'fatal: it went wrong' >&2; exit 128
         fi",
        go = go.display(),
        disk = disk.display(),
        tries = tries.display(),
    ));
    let host = world.host();
    let script = format!(
        "call get_brief {{}}\n{}write only-here.txt Valuable.\nfinish\n",
        world.until_go()
    );
    world.place.script("implement", &script);
    let task = host.add_task(&world.project(), "Quiet hours");
    host.start_phase(&task, BUILD);
    host.until(&task, BUILD, |phase| !host.log_text(phase).is_empty());
    world.go();
    let log = || host.log_text(phase(&host.task(&task), BUILD));
    until("the owner hears why the folder stays", || {
        log().contains("fatal: it went wrong")
    });
    // The first retry fills the disk. Room returns during the next attempt.
    // Only two failures in a row with room throughout hand the folder to the owner.
    assert_eq!(
        fs::read_to_string(tries).unwrap().lines().count(),
        5,
        "{}",
        log()
    );
    assert_eq!(log().matches("nearly full").count(), 1);
    let kept = all(&world.data("kept")).remove(0);
    assert_eq!(
        fs::read_to_string(kept.join("only-here.txt"))
            .unwrap()
            .trim(),
        "Valuable."
    );
}

/// What the agent built took the last room. Nobody has to clear anything: that goes, and then its edits
/// have room.
#[test]
fn a_run_that_filled_the_disk_frees_it_by_itself() {
    let world = World::new(PLENTY);
    let host = world.host();
    // Nothing can be written as long as what was built is there.
    world.place.before_git(&format!(
        "if [ -n \"$(ls '{}'/*/built/large 2>/dev/null)\" ]; then for one in \"$@\"; do case $one in \
         read-tree|add|hash-object|write-tree|commit-tree) echo 'fatal: write error: No space left on \
         device' >&2; exit 128;; esac; done; fi",
        world.data("work").display()
    ));
    let script = "call get_brief {}\nwrite .gitignore built/\nwrite only-here.txt Valuable.\n\
        write built/large Compiled.\nfinish\n";
    world.place.script("implement", script);
    let task = host.add_task(&world.project(), "Quiet hours");
    host.start_phase(&task, BUILD);
    let one = || phase(&host.task(&task), BUILD).clone();
    until("its edits are kept", || {
        one()["run"]["setAside"]["files"] == 2
    });
    until("the folder goes", || world.made().is_empty());
    assert!(all(&world.data("kept")).is_empty());
}

/// Its folder stays, because no save can hold the repository in it. What was built there does not.
#[cfg_attr(on_a_mac_too, doc = "It has its own git")]
#[test]
fn a_kept_folder_has_nothing_that_was_only_built() {
    let world = World::new(PLENTY);
    let host = world.host();
    let script = "call get_brief {}\nwrite .gitignore built/\nrun git init --quiet inner\n\
        write inner/only-here.txt Valuable.\nwrite built/large Compiled.\nfinish\n";
    world.place.script("implement", script);
    let task = host.add_task(&world.project(), "Quiet hours");
    host.start_phase(&task, BUILD);
    until("it is kept", || !all(&world.data("kept")).is_empty());
    let kept = all(&world.data("kept")).remove(0);
    assert!(kept.join("inner/only-here.txt").is_file());
    assert!(!kept.join("built/large").exists());
    let log = || host.log_text(phase(&host.task(&task), BUILD));
    until("the log says so", || {
        log().contains("Files that the project ignores can be missing there.")
    });
}

/// Room would not change what a rule says no to, so the owner hears the reason and where the folder is.
#[test]
fn edits_that_a_rule_refuses_do_not_wait_for_room() {
    let world = World::new(PLENTY);
    let host = world.host();
    let script = format!("call get_brief {{}}\n{}finish\n", world.until_go());
    world.place.script("implement", &script);
    let task = host.add_task(&world.project(), "Quiet hours");
    host.start_phase(&task, BUILD);
    let work = || all(&world.data("work"));
    until("it works", || {
        !host.log_text(phase(&host.task(&task), BUILD)).is_empty()
    });
    // They take no room, but git would have to keep all of them.
    for number in 0..5 {
        let built = fs::File::create(work()[0].join(format!("built-{number}"))).unwrap();
        built.set_len(45 * 1024 * 1024).unwrap();
    }
    world.free(NOTHING);
    world.go();
    until("the folder is kept", || {
        !all(&world.data("kept")).is_empty()
    });
    let log = || host.log_text(phase(&host.task(&task), BUILD));
    until("the log says why", || {
        log().contains("The files are more than 200 MB larger than the last save")
    });
    assert!(
        !log().contains("Orchard tries again every minute"),
        "{}",
        log()
    );
    assert!(all(&world.data("kept"))[0].join("built-4").is_file());
}

/// The database or a folder can refuse for a moment. Orchard comes back to it by itself, and still
/// knows how the run ended.
#[test]
fn what_failed_at_the_end_of_a_run_is_done_later_with_the_same_words() {
    for point in ["end recorded", "folders gone"] {
        let mut world = World::new(PLENTY);
        world.stop();
        let fail = world.place.path("fail");
        let at = format!("{point}={}", fail.display());
        world.start(&[("ORCHARD_FAIL_AT", &at)]);
        let host = world.host();
        world
            .place
            .script("implement", "write only-here.txt Valuable.\ncrash 3\n");
        let task = host.add_task(&world.project(), "Quiet hours");
        fs::write(&fail, "").unwrap();
        host.start_phase(&task, BUILD);
        let ended = host.until_status(&task, BUILD, "stopped");
        until("it failed once", || !fail.exists());
        let run = &phase(&ended, BUILD)["run"];
        let words = (&run["ending"], &run["detail"]);
        let says = json!("It ended with code 3 without a result.");
        assert_eq!(words, (&json!("failed"), &says), "{point}");
        until("its folders go", || world.made().is_empty());
        let now = host.task(&task);
        assert_eq!(phase(&now, BUILD)["run"]["setAside"]["files"], 1, "{point}");
    }
}

/// Ages count at once, so that everything goes that may.
const AT_ONCE: &str = "downloads=0|read copies=0|just asked=0|half packs=0|clean up=300";

fn at_once() -> String {
    format!("{LIMITS}|sweep=500|look for room=100|{AT_ONCE}")
}

/// So often that it certainly came by.
fn cleaned() {
    sleep(Duration::from_millis(1500));
}

fn read_a_folder(world: &World) -> Value {
    let commit = world.place.git(&["rev-parse", "HEAD"]);
    let repo = world.place.repo();
    let begin = json!({
        "text": "What is this?", "accountId": STAND_IN, "signedIn": STAND_IN, "folder": repo,
        "git": repo.join(".git"), "commit": commit.trim(),
    });
    let thread = world.host().tap("/api/threads", &begin);
    let path = format!("/api/threads/{}", text(&thread["id"]));
    until("its agent ends", || {
        let now = world.host().get(&path);
        now["status"] != "working" && now["isEnding"] == false
    });
    thread
}

const ANSWERS: &str = "call take_messages {}\n\
    call reply_to_owner {\"answers\": 1, \"text\": \"Bells.\"}\n\
    call finish {\"note\": \"Said it\"}\nfinish\n";

#[cfg_attr(on_a_mac_too, doc = "A check copies no downloads there")]
#[test]
fn what_only_makes_orchard_faster_goes_and_comes_back() {
    let mut world = World::new(PLENTY);
    world.place.script("thread", ANSWERS);
    let thread = read_a_folder(&world);
    let project = world.project();
    let copies = world.data("private/folders");
    assert_eq!(all(&copies).len(), 1);
    let prepared = world.data("prepared").join(&project);
    let prepare = || {
        fs::create_dir_all(prepared.join("orchard")).unwrap();
        fs::write(prepared.join("orchard/bun.lock"), "0".repeat(40)).unwrap();
        fs::create_dir_all(prepared.join("bun")).unwrap();
        fs::write(prepared.join("bun/large"), "Downloads").unwrap();
    };
    prepare();
    // Within their limits everything stays.
    world.stop();
    world.start(&[]);
    cleaned();
    assert_eq!(
        (all(&copies).len(), prepared.join("bun/large").exists()),
        (1, true)
    );

    // A crash right after they were moved away, and the next Orchard finishes that.
    for (point, folder) in [
        ("downloads moved away", world.data("prepared")),
        ("read copy moved away", copies.clone()),
    ] {
        world.stop();
        world.dies(&[("ORCHARD_LIMITS", &*at_once()), ("ORCHARD_DIE_AT", point)]);
        let halves = all(&folder).into_iter();
        let halves = halves.filter(|one| one.extension().is_some_and(|end| end == "old"));
        assert_eq!(halves.count(), 1, "{point}");
        world.start(&[]);
        until("the rest goes", || {
            all(&folder)
                .iter()
                .all(|one| one.extension().is_none_or(|end| end != "old"))
        });
    }
    assert!(all(&copies).is_empty(), "{:?}", all(&copies));
    assert!(!prepared.join("bun/large").exists());

    // The thread gets its copy again, and a check says why it may miss something.
    let path = format!("/api/threads/{}", text(&thread["id"]));
    let now = world.host().get(&path);
    let asks = json!({
        "accountId": STAND_IN, "signedIn": STAND_IN, "generation": 1, "working": false,
        "newest": now["newest"], "text": "And now?",
    });
    world.host().tap(&format!("{path}/messages"), &asks);
    until("it answers", || {
        world.host().get(&path)["status"] != "working"
    });
    assert_eq!(all(&copies).len(), 1);
    world.stop();
    prepare();
    let limits = at_once();
    world.start(&[("ORCHARD_LIMITS", &limits)]);
    until("they are cleared", || !prepared.join("bun/large").exists());
    let trials = format!("/api/projects/{project}/trials");
    let check = json!({ "name": "Trial", "command": ["sh", "-c", "exit 1"] });
    world
        .host()
        .tap(&trials, &json!({ "check": check, "base": "main" }));
    let trial = || world.host().get(&trials)[0].clone();
    until("it fails", || trial()["state"] == "fail");
    let says = trial()["output"].clone();
    assert!(
        text(&says).contains("Orchard cleared the downloads of this project"),
        "{says}"
    );
}

/// Everything here stands in a project that did real work. All limits are over, and it all stays.
#[test]
fn nothing_goes_that_could_be_the_only_copy() {
    let mut world = World::new(PLENTY);
    world.place.script("thread", ANSWERS);
    let project = world.project();
    // A kept folder: git cannot save another repository in it.
    let holds = "call get_brief {}\nrun git init --quiet inner\nwrite inner/only-here.txt Valuable.\n\
        write aside.txt Unsaved.\nfinish\n";
    world.place.script("implement", holds);
    let host = world.host();
    let task = host.add_task(&project, "Quiet hours");
    host.start_phase(&task, BUILD);
    host.until_status(&task, BUILD, "stopped");
    until("it is kept", || !all(&world.data("kept")).is_empty());
    // A commit that no branch of the owner has any more. It still lies there, until the next `git gc`.
    world
        .place
        .git(&["commit", "--quiet", "--no-verify", "--message=Lost"]);
    read_a_folder(&world);
    world.place.git(&["reset", "--quiet", "--soft", "HEAD~1"]);
    world.stop();

    // Downloads without a note of Orchard's command, and some with more beside them: nobody knows how
    // that came here.
    let own = world.data("prepared").join(&project);
    fs::create_dir_all(&own).unwrap();
    // And what no part of this version writes in this test.
    let mut stays_there = vec![
        world.data("prepared/without-a-note/large"),
        own.join("orchard/bun.lock"),
        own.join("bun/large"),
        own.join("by-hand"),
        world.data("private/before/55/orchard.db"),
        world.data("private/before/55/projects/p1.git/HEAD"),
        world.data("private/notes/p1.git/notes.md"),
        world.data("private/plugins/t3-code/sign-in"),
        world.data("private/plugin-notes/p99-1/notes.json"),
        world.data("private/evidence").join("a".repeat(64)),
        world.data("kept/p99-1/only-here.txt"),
        world.data("kept/.p99-2.12-0.old/only-here.txt"),
        world.data("private/projects/.p9.git.12-0.old/HEAD"),
        // Where going back to older data put what runs left.
        world.data("private/newer-2026-12-26-120000/kept/p99-1/only-here.txt"),
        world.data("private/newer-2026-12-26-120000/work/.p99-2.12-0.old/only-here.txt"),
        world.data("something/of-the-owner.txt"),
        world.data("work/notes-of-the-owner"),
    ];
    for file in &stays_there {
        fs::create_dir_all(file.parent().unwrap()).unwrap();
        fs::write(file, "Valuable").unwrap();
    }
    stays_there.extend(all(&world.data("kept")));
    stays_there.extend(all(&world.data("private/projects")));
    stays_there.extend(all(&world.data("private/folders")));
    stays_there.push(world.data("private/threads.git/HEAD"));
    stays_there.push(world.data("private/orchard.db"));
    let limits = at_once();
    for _ in 0..2 {
        world.start(&[("ORCHARD_LIMITS", &limits)]);
        cleaned();
        world.stop();
    }
    for one in &stays_there {
        assert!(one.exists(), "{} is gone", one.display());
    }
    let copy = world
        .data("private/projects")
        .join(format!("{project}.git"));
    let refs = git(&copy, &["for-each-ref", "--format=%(refname)"]);
    assert!(refs.contains("refs/orchard/"), "{refs}");
    git(&copy, &["fsck", "--full", "--strict"]);
}

/// The first message of a thread is refused after its copy was made, so no thread knows that copy.
#[test]
fn a_copy_that_no_thread_knows_goes_like_the_others() {
    let mut world = World::new(PLENTY);
    world.project();
    let repo = world.place.repo();
    let refused = |world: &World| {
        let begin = json!({
            "text": "What is this?", "accountId": STAND_IN, "signedIn": STAND_IN, "folder": repo,
            "git": repo.join(".git"), "commit": "0".repeat(40),
        });
        let (_, why) = world.host().refused("/api/threads", &begin);
        assert!(why.contains("another last commit now"), "{why}");
    };
    refused(&world);
    let copies = world.data("private/folders");
    assert_eq!(all(&copies).len(), 1);
    assert_eq!(world.host().get("/api/threads"), json!([]));
    world.stop();
    let limits = at_once();
    world.start(&[("ORCHARD_LIMITS", &limits)]);
    until("it goes", || all(&copies).is_empty());

    // Its last commit is on no branch of the owner any more, or it does not say what it is a copy of.
    world
        .place
        .git(&["commit", "--quiet", "--no-verify", "--message=Lost"]);
    world.stop();
    world.start(&[]);
    refused(&world);
    world.place.git(&["reset", "--quiet", "--soft", "HEAD~1"]);
    world.stop();
    let one = all(&copies).remove(0);
    let (moved, silent) = (copies.join("moved.git"), copies.join("silent.git"));
    for (other, forgets) in [(&moved, false), (&silent, true)] {
        let copied = Command::new("cp").arg("-R").args([&one, other]).status();
        assert!(copied.unwrap().success());
        if forgets {
            fs::remove_file(other.join("orchard-copy-of")).unwrap();
        }
    }
    world.start(&[("ORCHARD_LIMITS", &limits)]);
    cleaned();
    assert_eq!(all(&copies).len(), 3, "{:?}", all(&copies));
    // Whoever has every commit again needs none of them, and only the one in its own place goes.
    world.place.git(&["branch", "back", "ORIG_HEAD"]);
    until("it goes too", || !one.exists());
    cleaned();
    assert!(moved.exists() && silent.exists());
}

/// Orchard ends while the first message waits for its copy. The copy says already what it is.
#[test]
fn a_copy_that_a_crash_left_goes_like_the_others() {
    let mut world = World::new(PLENTY);
    world.stop();
    world.start(&[("ORCHARD_DIE_AT", "folder read")]);
    let commit = world.place.git(&["rev-parse", "HEAD"]);
    let repo = world.place.repo();
    let begin = json!({
        "text": "What is this?", "accountId": STAND_IN, "signedIn": STAND_IN, "folder": repo,
        "git": repo.join(".git"), "commit": commit.trim(),
    });
    let host = world.host.take().unwrap();
    assert!(host.try_tap("/api/threads", &begin).is_none());
    host.died();
    let copies = world.data("private/folders");
    assert_eq!(all(&copies).len(), 1);
    let limits = at_once();
    world.start(&[("ORCHARD_LIMITS", &limits)]);
    assert_eq!(world.host().get("/api/threads"), json!([]));
    until("it goes", || all(&copies).is_empty());
}

/// The agent forgot what it had put aside. Its folder is the only place that has it, and the log says so.
/// One that only commits leaves nothing that is not saved, so its folder goes as always.
#[test]
fn what_an_agent_left_in_the_git_of_its_folder_is_kept_and_said() {
    let world = World::new(PLENTY);
    let host = world.host();
    let project = world.project();
    let run = "run git -c user.name=Agent -c user.email=agent@localhost";
    let puts_aside = format!(
        "== run 1\ncall get_brief {{}}\nwrite only-here.txt Valuable.\n\
         {run} stash push --include-untracked\ncrash 3\n\
         == run 2\ncall get_brief {{}}\nwrite work.txt Saved.\n{run} add work.txt\n\
         {run} commit --quiet -m Work\ncrash 3\n"
    );
    world.place.script("implement", &puts_aside);
    let task = host.add_task(&project, "Quiet hours");
    host.start_phase(&task, BUILD);
    host.until_status(&task, BUILD, "stopped");
    let kept = || all(&world.data("kept"));
    until("its folder is kept", || {
        kept().len() == 1 && world.made().is_empty()
    });
    let one = || phase(&host.task(&task), BUILD).clone();
    until("the page says where", || {
        one()["run"]["kept"] == kept()[0].to_str().unwrap()
    });
    let says =
        "No save can hold the stash of its git: edits that the agent put aside are still in there.";
    let log = host.log_text(&one());
    assert_eq!(log.matches(says).count(), 1, "{log}");
    let show = ["show", "stash@{0}^3:only-here.txt"];
    assert_eq!(git(&kept()[0], &show).trim(), "Valuable.");

    host.resume(&task, BUILD);
    until("the second one ends", || {
        let run = one()["run"].clone();
        run["generation"] == 2 && run["setAside"]["files"] == 1
    });
    until("its folder goes", || world.made().is_empty());
    assert_eq!(kept().len(), 1);
}

/// The owner puts a file beside prepared downloads after the look that let them go. Once more it does
/// not matter when: before they are moved, or after that where they stood.
#[test]
fn a_file_that_comes_beside_the_downloads_at_the_last_moment_stays() {
    for also_there in [false, true] {
        let mut world = World::new(PLENTY);
        let project = world.project();
        world.stop();
        let prepared = world.data("prepared");
        let own = prepared.join(&project);
        fs::create_dir_all(own.join("orchard")).unwrap();
        fs::write(own.join("orchard/bun.lock"), "0".repeat(40)).unwrap();
        fs::create_dir_all(own.join("bun")).unwrap();
        let points = "downloads looked at|downloads set aside";
        let (at, hold) = Hold::at(&world.place, points);
        let limits = at_once();
        hold.on();
        world.start(&[("ORCHARD_LIMITS", &limits), ("ORCHARD_HOLD_AT", &at)]);
        hold.until_there();
        fs::write(own.join("by-hand"), "Valuable").unwrap();
        if also_there {
            let here = || all(&world.place.path("hold.here"));
            let first = here().remove(0);
            hold.on();
            fs::remove_file(&first).unwrap();
            until("they are set aside", || !hold.is_wanted());
            fs::create_dir(&own).unwrap();
            fs::write(own.join("another"), "Valuable").unwrap();
        }
        hold.go_on();
        cleaned();
        let whole = || {
            let places = all(&prepared).into_iter();
            let mut places = places.filter(|one| one.join("by-hand").is_file());
            places.any(|one| one.join("orchard/bun.lock").is_file())
        };
        assert!(whole(), "{:?}", all(&prepared));
        assert_eq!(own.join("by-hand").is_file(), !also_there);
        assert_eq!(own.join("another").is_file(), also_there);
        // Also the next Orchard takes it for nothing to remove.
        world.stop();
        world.start(&[("ORCHARD_LIMITS", &limits)]);
        cleaned();
        assert!(whole(), "{:?}", all(&prepared));
    }
}

/// Between the two looks the downloads have a name that no check knows.
#[test]
fn downloads_that_a_crash_left_set_aside_come_back_to_their_project() {
    let mut world = World::new(PLENTY);
    let project = world.project();
    world.stop();
    let own = world.data("prepared").join(&project);
    fs::create_dir_all(own.join("orchard")).unwrap();
    fs::write(own.join("orchard/bun.lock"), "0".repeat(40)).unwrap();
    fs::create_dir_all(own.join("bun")).unwrap();
    fs::write(own.join("bun/large"), "Downloads").unwrap();
    world.dies(&[
        ("ORCHARD_LIMITS", &*at_once()),
        ("ORCHARD_DIE_AT", "downloads set aside"),
    ]);
    assert!(!own.exists());
    world.start(&[]);
    cleaned();
    let left = all(&world.data("prepared"));
    assert_eq!(left, std::slice::from_ref(&own));
    assert!(own.join("bun/large").is_file() && own.join("orchard/bun.lock").is_file());
}

/// What the page shows, once all of it was read.
fn storage(world: &World) -> Value {
    let now = || world.host().get("/api/storage");
    until("it is measured", || {
        let now = now();
        now["isMeasuring"] == false && now["isClearing"] == false && now["measured"].is_object()
    });
    now()
}

/// As the page sends what it shows.
fn all_of(shown: &Value) -> Value {
    let all = shown["measured"]["clearable"].as_array().unwrap().iter();
    let all = all.map(|one| json!({ "is": one["is"], "id": one["id"], "version": one["version"] }));
    json!({ "of": all.collect::<Vec<_>>() })
}

fn bytes_of(shown: &Value, is: &str) -> i64 {
    let mut uses = shown["measured"]["uses"].as_array().unwrap().iter();
    let found = uses.find(|one| one["is"] == is).unwrap();
    found["bytes"].as_i64().unwrap()
}

const CLEAR: &str = "/api/storage/clear";

/// The owner taps on what can be made again. Everything else stays, also what they put beside it.
#[cfg_attr(on_a_mac_too, doc = "What files take on its disk")]
#[test]
fn a_tap_clears_what_can_be_made_again_and_nothing_else() {
    let mut world = World::new(PLENTY);
    world.place.script("thread", ANSWERS);
    let project = world.project();
    read_a_folder(&world);
    let copy = all(&world.data("private/folders")).remove(0);
    let prepared = world.data("prepared").join(&project);
    let large = vec![7; 3_000_000];
    for (file, text) in [
        ("orchard/bun.lock", "0".repeat(40).as_bytes()),
        ("bun/large", &large),
    ] {
        fs::create_dir_all(prepared.join(file).parent().unwrap()).unwrap();
        fs::write(prepared.join(file), text).unwrap();
    }
    // As pnpm can do it. This one stays there, so clearing makes no room of it.
    let elsewhere = world.place.path("elsewhere");
    fs::write(&elsewhere, vec![7; 5_000_000]).unwrap();
    fs::hard_link(&elsewhere, prepared.join("bun/linked")).unwrap();
    let stays_there = [
        "prepared/by-hand/large",
        "kept/p99-1/only-here.txt",
        "photos/2026.txt",
        "private/before/55/orchard.db",
    ];
    for file in stays_there.map(|name| world.data(name)) {
        fs::create_dir_all(file.parent().unwrap()).unwrap();
        fs::write(file, &large).unwrap();
    }
    // Somebody asked for the copy within this hour, so it is none of what can go.
    let shown = storage(&world);
    let clearable = |shown: &Value| -> Vec<String> {
        let all = shown["measured"]["clearable"].as_array().unwrap().iter();
        all.map(|one| format!("{} {}", text(&one["is"]), text(&one["of"])))
            .collect()
    };
    let name = world.host().get("/api/projects")[0]["name"].clone();
    let downloads = format!("downloads {}", text(&name));
    assert_eq!(clearable(&shown), [&*downloads]);

    world.stop();
    let limits = format!("{LIMITS}|just asked=0");
    world.start(&[("ORCHARD_LIMITS", &limits)]);
    let shown = storage(&world);
    let repo = format!("copy {}", world.place.repo().display());
    assert_eq!(clearable(&shown), [&*downloads, &*repo]);
    assert_eq!(shown["disk"]["free"], 200_000_000_000_i64);
    let said = shown["measured"]["clearable"][0]["bytes"].as_i64().unwrap();
    assert!((3_000_000..5_000_000).contains(&said), "{shown}");
    for (is, least) in [
        ("downloads", 6_000_000),
        ("kept", 3_000_000),
        ("before", 3_000_000),
        ("other", 3_000_000),
        ("copies", 1),
        ("projects", 1),
        ("record", 1),
    ] {
        assert!(bytes_of(&shown, is) >= least, "{is}: {shown}");
    }

    // One of them is another one by now, so nothing goes, and the page gets the present list.
    fs::write(prepared.join("bun/new"), "One more").unwrap();
    let (status, why) = world.host().refused(CLEAR, &all_of(&shown));
    assert_eq!(status, 409, "{why}");
    let old = shown;
    let shown = storage(&world);
    assert!(all_of(&shown) != all_of(&old), "{shown}");
    assert!(copy.exists() && prepared.join("bun/large").exists());

    let mut once = all_of(&shown);
    once["requestId"] = new_id().into();
    let now = world.host().tap(CLEAR, &once);
    assert_eq!(now["isClearing"], true);
    let shown = storage(&world);
    assert!(!copy.exists() && !prepared.join("bun").exists());
    assert_eq!(shown["cleared"]["stayed"], 0);
    let freed = shown["cleared"]["bytes"].as_i64().unwrap();
    assert!((3_000_000..5_000_000).contains(&freed), "{freed}");
    assert_eq!(clearable(&shown), Vec::<String>::new());
    for name in stays_there {
        assert!(world.data(name).exists(), "{name} is gone");
    }
    // The same tap after a lost answer clears nothing that came since.
    let again = world.host().tap(CLEAR, &once);
    assert_eq!(
        (&again["isClearing"], &again["cleared"]),
        (&json!(false), &shown["cleared"])
    );
    // One tap is for one list.
    once["of"][0]["version"] = json!(once["of"][0]["version"].as_i64().unwrap() ^ 1);
    let (_, why) = world.host().refused(CLEAR, &once);
    assert!(why.to_string().contains("already sent"), "{why}");
}

/// The list can have a copy whose last commit is nowhere else, because only comparing all of it shows
/// that. And the owner puts something beside downloads after their tap.
#[test]
fn what_a_tap_must_not_clear_stays_and_is_counted() {
    let mut world = World::new(PLENTY);
    world.place.script("thread", ANSWERS);
    let project = world.project();
    world
        .place
        .git(&["commit", "--quiet", "--no-verify", "--message=Lost"]);
    read_a_folder(&world);
    world.place.git(&["reset", "--quiet", "--soft", "HEAD~1"]);
    world.stop();
    let own = world.data("prepared").join(&project);
    fs::create_dir_all(own.join("orchard")).unwrap();
    fs::write(own.join("orchard/bun.lock"), "0".repeat(40)).unwrap();
    fs::create_dir_all(own.join("bun")).unwrap();
    let (at, hold) = Hold::at(&world.place, "downloads looked at");
    let limits = format!("{LIMITS}|just asked=0");
    world.start(&[("ORCHARD_LIMITS", &limits), ("ORCHARD_HOLD_AT", &at)]);
    let shown = storage(&world);
    let all_of_it = all_of(&shown);
    assert_eq!(all_of_it["of"].as_array().unwrap().len(), 2);
    hold.on();
    world.host().tap(CLEAR, &all_of_it);
    hold.until_there();
    let (status, why) = world.host().refused(CLEAR, &all_of_it);
    assert_eq!(status, 503, "{why}");
    assert_eq!(world.host().get("/api/storage")["isClearing"], true);
    fs::write(own.join("by-hand"), "Valuable").unwrap();
    hold.go_on();
    let shown = storage(&world);
    assert_eq!(shown["cleared"]["stayed"], 2);
    assert_eq!(shown["cleared"]["bytes"], 0);
    assert!(own.join("by-hand").exists() && own.join("bun").exists());
    assert_eq!(all(&world.data("private/folders")).len(), 1);
}

/// Downloads that a command of Orchard's brings back.
fn prepare(world: &World, project: &str) -> PathBuf {
    let own = world.data("prepared").join(project);
    fs::create_dir_all(own.join("orchard")).unwrap();
    fs::write(own.join("orchard/bun.lock"), "0".repeat(40)).unwrap();
    fs::create_dir_all(own.join("bun")).unwrap();
    fs::write(own.join("bun/large"), vec![7; 3_000_000]).unwrap();
    own
}

/// The owner's yes is for what was on screen, also in the moment between it and the clearing.
#[test]
fn what_changes_after_the_tap_stays_and_the_same_tap_counts_once() {
    let mut world = World::new(PLENTY);
    world.place.script("thread", ANSWERS);
    let project = world.project();
    read_a_folder(&world);
    world.stop();
    let own = prepare(&world, &project);
    let copy = all(&world.data("private/folders")).remove(0);
    let (at, hold) = Hold::at(&world.place, "clearing began");
    let limits = format!("{LIMITS}|just asked=0");
    world.start(&[("ORCHARD_LIMITS", &limits), ("ORCHARD_HOLD_AT", &at)]);
    let shown = storage(&world);
    let mut once = all_of(&shown);
    assert_eq!(once["of"].as_array().unwrap().len(), 2);
    once["requestId"] = new_id().into();
    hold.on();
    world.host().tap(CLEAR, &once);
    hold.until_there();
    assert_eq!(world.host().tap(CLEAR, &once)["isClearing"], true);
    fs::write(own.join("bun/new"), "One more").unwrap();
    fs::write(copy.join("new"), "One more").unwrap();
    hold.go_on();
    let cleared = &storage(&world)["cleared"];
    assert_eq!(
        (&cleared["stayed"], &cleared["bytes"]),
        (&json!(2), &json!(0))
    );
    assert!(own.join("bun/large").exists() && copy.join("HEAD").exists());
}

/// Two pages of the owner, each with a yes for the same list.
#[test]
fn of_two_taps_at_the_same_moment_only_one_counts() {
    let mut world = World::new(PLENTY);
    let project = world.project();
    prepare(&world, &project);
    world.stop();
    let (at, hold) = Hold::at(&world.place, "tap compared");
    world.start(&[("ORCHARD_HOLD_AT", &at)]);
    let shown = all_of(&storage(&world));
    let host = world.host();
    let tap = || host.try_tap(CLEAR, &shown).unwrap().0;
    hold.on();
    let both = std::thread::scope(|scope| {
        let first = scope.spawn(tap);
        hold.until_there();
        let second = scope.spawn(tap);
        sleep(Duration::from_millis(1000));
        let is_early = second.is_finished();
        hold.go_on();
        assert!(!is_early, "it did not wait for the first one");
        [first, second].map(|one| one.join().unwrap())
    });
    assert_eq!(both[0], 200);
    assert_ne!(both[1], 200);
}

/// Reading all of it can take minutes. What began before a tap knows less than what comes after it.
#[test]
fn a_list_from_before_a_tap_never_comes_back() {
    let mut world = World::new(PLENTY);
    let project = world.project();
    let own = prepare(&world, &project);
    world.stop();
    let (at, hold) = Hold::at(&world.place, "storage measured");
    let limits = format!("{LIMITS}|storage measured=1000");
    world.start(&[("ORCHARD_LIMITS", &limits), ("ORCHARD_HOLD_AT", &at)]);
    let now = || world.host().get("/api/storage");
    let is_read_again = || {
        hold.on();
        until("it is read again", || {
            now();
            hold.is_there()
        });
    };

    // It changes while it is read, and the tap finds that out.
    let old = storage(&world);
    is_read_again();
    fs::write(own.join("bun/new"), "One more").unwrap();
    assert_eq!(world.host().refused(CLEAR, &all_of(&old)).0, 409);
    assert!(now()["measured"].is_null());
    hold.go_on();
    until("there is a list again", || now()["measured"].is_object());
    let shown = now();
    assert!(all_of(&shown) != all_of(&old), "{shown}");

    // It goes while it is read.
    is_read_again();
    world.host().tap(CLEAR, &all_of(&shown));
    until("it is gone", || !own.join("bun").exists());
    stays(
        "the older reading is not done, so nothing is said yet",
        || now()["isClearing"] == true && now()["cleared"].is_null(),
    );
    hold.go_on();
    until("it is said", || now()["cleared"].is_object());
    assert_eq!(all_of(&now()), json!({ "of": [] }));
}

#[test]
fn what_cannot_be_read_is_said_and_tried_again_only_later() {
    let mut world = World::new(PLENTY);
    world.stop();
    let fail = world.place.path("fail");
    let at = format!("measure storage={}", fail.display());
    fs::write(&fail, "").unwrap();
    let limits = format!("{LIMITS}|storage measured=2000");
    world.start(&[("ORCHARD_LIMITS", &limits), ("ORCHARD_FAIL_AT", &at)]);
    let now = || world.host().get("/api/storage");
    until("it is said", || now()["couldNotMeasure"] == true);
    stays("it began again at once", || {
        now()["couldNotMeasure"] == true && now()["isMeasuring"] == false
    });
    assert!(now()["disk"].is_object() && now()["measured"].is_null());
    let read = storage(&world);
    assert_eq!(read["couldNotMeasure"], false);
}

/// The room is not there yet, so the page does not say so, and nobody has to ask for it again.
#[test]
fn what_the_system_does_not_remove_at_once_goes_later_and_is_counted() {
    let mut world = World::new(PLENTY);
    world.place.script("thread", ANSWERS);
    let project = world.project();
    read_a_folder(&world);
    world.stop();
    let own = prepare(&world, &project);
    let fail = world.place.path("fail");
    let at = format!("old removed={}", fail.display());
    let limits = format!("{LIMITS}|just asked=0");
    let (point, hold) = Hold::at(&world.place, "clean-up begins");
    hold.on();
    world.start(&[
        ("ORCHARD_LIMITS", &limits),
        ("ORCHARD_FAIL_AT", &at),
        ("ORCHARD_HOLD_AT", &point),
    ]);
    hold.until_there();
    let shown = storage(&world);
    let of = shown["measured"]["clearable"].as_array().unwrap();
    let mut taps = vec![];
    for is in ["downloads", "copy"] {
        let one = of.iter().find(|one| one["is"] == is).unwrap();
        fs::write(&fail, "").unwrap();
        let this = json!({ "is": is, "id": one["id"], "version": one["version"] });
        taps.push(json!({ "of": [this], "requestId": new_id() }));
        world.host().tap(CLEAR, &taps[taps.len() - 1]);
        let cleared = &storage(&world)["cleared"];
        let counts = ["gone", "bytes", "later", "stayed"];
        let counts = counts.map(|name| cleared[name].as_i64().unwrap());
        assert_eq!(counts, [0, 0, 1, 0], "{is}");
    }
    // The first one comes once more, after another.
    let before = storage(&world)["cleared"].clone();
    assert_eq!(world.host().tap(CLEAR, &taps[0])["cleared"], before);
    assert!(!own.join("bun").exists());
    let halves = |world: &World| {
        let both = [world.data("prepared"), world.data("private/folders")];
        let all = both.iter().flat_map(|folder| all(folder));
        all.filter(|one| one.to_string_lossy().ends_with(".old"))
            .count()
    };
    assert_eq!(halves(&world), 2);
    // Leave both folders for the next Host. Releasing the startup clean-up here could remove them.
    world.kill();
    let limits = format!("{LIMITS}|clean up=300");
    world.start(&[("ORCHARD_LIMITS", &limits)]);
    until("the rest is removed", || halves(&world) == 0);
    world.stop();
}

/// The page does not go on saying that it takes room, and hears when it is gone.
#[test]
fn what_was_left_counts_as_cleared_once_a_clean_up_removed_it() {
    let mut world = World::new(PLENTY);
    let project = world.project();
    prepare(&world, &project);
    world.stop();
    let fail = world.place.path("fail");
    let fails = format!("old removed={}", fail.display());
    let (at, hold) = Hold::at(&world.place, "clean-up begins");
    hold.on();
    world.start(&[("ORCHARD_HOLD_AT", &at), ("ORCHARD_FAIL_AT", &fails)]);
    hold.until_there();
    let shown = storage(&world);
    let size = shown["measured"]["clearable"][0]["bytes"].as_i64().unwrap();
    assert!(size > 0);
    fs::write(&fail, "").unwrap();
    world.host().tap(CLEAR, &all_of(&shown));
    let counts = |of: &Value| ["bytes", "later", "stayed"].map(|name| of[name].as_i64().unwrap());
    assert_eq!(counts(&storage(&world)["cleared"]), [0, 1, 0]);

    let told = world.host().events();
    cleaned();
    told.try_iter().for_each(drop);
    hold.go_on();
    let now = || counts(&world.host().get("/api/storage")["cleared"]);
    until("it is gone", || now() == [size, 0, 0]);
    let hears = Duration::from_secs(5);
    let news = std::iter::from_fn(|| told.recv_timeout(hears).ok());
    assert!(news.take(20).any(|line| line.starts_with("data: ")));
}

/// Only one of them clears at a time. Whoever comes second makes nothing again and says what became of
/// everything that the other one cleared.
#[test]
fn a_tap_and_a_clean_up_can_be_about_the_same_things() {
    let mut world = World::new(PLENTY);
    world.place.script("thread", ANSWERS);
    let project = world.project();
    let copies = world.data("private/folders");
    let here = |world: &World| all(&world.place.path("hold.here"));
    let fail = world.place.path("fail");
    let fails = format!("old removed={}", fail.display());
    // The one at the start is the only clean-up here.
    let limits = format!("{LIMITS}|downloads=0|read copies=0|just asked=0");
    // Between its tap and its turn, or while the clean-up is at the copy, or it cannot remove the downloads.
    for (point, is_left) in [
        ("clean-up begins", false),
        ("read copy is to go", false),
        ("clean-up begins", true),
    ] {
        read_a_folder(&world);
        world.stop();
        let own = prepare(&world, &project);
        let (at, hold) = Hold::at(&world.place, &format!("{point}|clearing began"));
        hold.on();
        world.start(&[
            ("ORCHARD_LIMITS", &limits),
            ("ORCHARD_HOLD_AT", &at),
            ("ORCHARD_FAIL_AT", &fails),
        ]);
        hold.until_there();
        let cleans = here(&world).remove(0);
        let shown = storage(&world);
        let of = shown["measured"]["clearable"].as_array().unwrap();
        let bytes = |is: &str| {
            let found = of.iter().find(|one| one["is"] == is);
            found.map_or(0, |one| one["bytes"].as_i64().unwrap())
        };
        assert!(bytes("copy") > 0, "{shown}");
        hold.on();
        world.host().tap(CLEAR, &all_of(&shown));
        until("the tap is there", || here(&world).len() == 2);
        if is_left {
            fs::write(&fail, "").unwrap();
        }
        if point == "read copy is to go" {
            // The clean-up is in the middle of it, so the tap waits.
            let taps = here(&world).into_iter().find(|one| *one != cleans);
            fs::remove_file(taps.unwrap()).unwrap();
            stays("both clear at once", || {
                all(&copies).len() == 1 && world.host().get("/api/storage")["isClearing"] == true
            });
            fs::remove_file(&cleans).unwrap();
        } else {
            fs::remove_file(&cleans).unwrap();
            until("the clean-up was first", || {
                all(&copies).is_empty() && !own.join("bun").exists()
            });
            hold.go_on();
        }
        let cleared = &storage(&world)["cleared"];
        let counts = ["bytes", "later", "stayed"].map(|name| cleared[name].as_i64().unwrap());
        let expected = match is_left {
            true => [bytes("copy"), 1, 0],
            false => [bytes("copy") + bytes("downloads"), 0, 0],
        };
        assert_eq!(counts, expected, "{point}");
        assert!(all(&copies).is_empty(), "it was made again");
    }
}

/// They are set aside first, so they must come back from there.
#[test]
fn downloads_that_cannot_be_moved_away_stay_where_they_are() {
    let mut world = World::new(PLENTY);
    let project = world.project();
    world.stop();
    let own = prepare(&world, &project);
    let fail = world.place.path("fail");
    let fails = format!("downloads moved={}", fail.display());
    world.start(&[("ORCHARD_FAIL_AT", &fails)]);
    let shown = all_of(&storage(&world));
    fs::write(&fail, "").unwrap();
    world.host().tap(CLEAR, &shown);
    let now = storage(&world);
    assert_eq!(now["cleared"]["stayed"], 1);
    assert!(own.join("bun/large").exists());
    assert_eq!(all_of(&now)["of"].as_array().unwrap().len(), 1);
}

/// The owner moves a folder to another place and leaves a link, while Orchard looks at it or at something
/// in it. Nothing in it changed, but it is not Orchard's to remove any more.
#[cfg_attr(on_a_mac_too, doc = "Links, and what changes in a folder that moves")]
#[test]
fn nothing_goes_behind_a_link_that_came_after_the_last_look() {
    let mut world = World::new(PLENTY);
    world.place.script("thread", ANSWERS);
    let project = world.project();
    read_a_folder(&world);
    world.stop();
    let own = prepare(&world, &project);
    let copy = all(&world.data("private/folders")).remove(0);
    let (at, hold) = Hold::at(&world.place, "downloads looked at|read copy compared");
    let limits = format!("{LIMITS}|just asked=0");
    world.start(&[("ORCHARD_LIMITS", &limits), ("ORCHARD_HOLD_AT", &at)]);
    // The two kinds in turn, because the list after one of them was read while the link was there.
    for (is, folder) in [
        ("downloads", world.data("prepared")),
        ("copy", world.data("private/folders")),
        ("downloads", own.clone()),
        ("copy", copy.clone()),
    ] {
        let shown = storage(&world);
        let of = shown["measured"]["clearable"].as_array().unwrap();
        let one = of.iter().find(|one| one["is"] == is).unwrap();
        let this = json!({ "is": is, "id": one["id"], "version": one["version"] });
        hold.on();
        world.host().tap(CLEAR, &json!({ "of": [this] }));
        hold.until_there();
        let moved = world.place.path("moved");
        fs::rename(&folder, &moved).unwrap();
        std::os::unix::fs::symlink(&moved, &folder).unwrap();
        hold.go_on();
        let cleared = &storage(&world)["cleared"];
        let counts = ["gone", "later", "stayed"].map(|name| cleared[name].as_i64().unwrap());
        assert_eq!(counts, [0, 0, 1], "{}", folder.display());
        assert!(own.join("bun/large").exists() && copy.join("HEAD").exists());
        fs::remove_file(&folder).unwrap();
        fs::rename(&moved, &folder).unwrap();
    }
}

/// Opening a copy makes one where none is, and an empty one could never go again.
#[test]
fn a_copy_that_somebody_removed_first_does_not_come_back() {
    let mut world = World::new(PLENTY);
    world.place.script("thread", ANSWERS);
    world.project();
    read_a_folder(&world);
    world.stop();
    let (at, hold) = Hold::at(&world.place, "read copy is to go");
    let limits = at_once();
    hold.on();
    world.start(&[("ORCHARD_LIMITS", &limits), ("ORCHARD_HOLD_AT", &at)]);
    hold.until_there();
    let copy = all(&world.data("private/folders")).remove(0);
    fs::remove_dir_all(&copy).unwrap();
    hold.go_on();
    cleaned();
    assert!(!copy.exists());
}

/// Somebody else has the copies just as one was compared. If Orchard waited for its turn, the owner could
/// delete the branch meanwhile.
#[test]
fn a_copy_that_was_compared_goes_at_once_or_not_at_all() {
    let mut world = World::new(PLENTY);
    world.place.script("thread", ANSWERS);
    let project = world.project();
    world
        .place
        .git(&["commit", "--quiet", "--no-verify", "--message=Lost"]);
    read_a_folder(&world);
    world.stop();
    let (at, hold) = Hold::at(&world.place, "read copy compared|copies held");
    let limits = at_once();
    hold.on();
    world.start(&[("ORCHARD_LIMITS", &limits), ("ORCHARD_HOLD_AT", &at)]);
    let here = || all(&world.place.path("hold.here"));
    until("the copy is opened to compare it", || here().len() == 1);
    let opens = here().remove(0);
    hold.on();
    fs::remove_file(&opens).unwrap();
    until("it is compared", || here().iter().any(|one| *one != opens));
    let compared = here().remove(0);

    hold.on();
    let check = json!({ "name": "Trial", "command": ["sh", "-c", "exit 0"] });
    let path = format!("/api/projects/{project}/trials");
    (world.host()).tap(&path, &json!({ "check": check, "base": "main" }));
    until("another one has the copies", || here().len() == 2);
    fs::remove_file(&compared).unwrap();
    sleep(Duration::from_millis(500));
    world.place.git(&["reset", "--quiet", "--soft", "HEAD~1"]);
    hold.go_on();
    cleaned();
    assert_eq!(all(&world.data("private/folders")).len(), 1);
}

/// While a thread uses its copy, and while its worker works in its folder, neither goes.
#[test]
fn nothing_goes_that_is_in_use() {
    let limits = at_once();
    let mut world = World::new(PLENTY);
    world.stop();
    // Nothing is cleared before both work. Between the copy and its thread only the hour would guard it.
    let (at, hold) = Hold::at(&world.place, "halves swept");
    hold.on();
    world.start(&[("ORCHARD_LIMITS", &limits), ("ORCHARD_HOLD_AT", &at)]);
    let host = world.host();
    world
        .place
        .script("thread", "call take_messages {}\nhang\n");
    world.place.script(
        "implement",
        "call take_messages {}\nwrite unsaved.txt Work.\nhang\n",
    );
    let commit = world.place.git(&["rev-parse", "HEAD"]);
    let repo = world.place.repo();
    let begin = json!({
        "text": "What is this?", "accountId": STAND_IN, "signedIn": STAND_IN, "folder": repo,
        "git": repo.join(".git"), "commit": commit.trim(),
    });
    host.tap("/api/threads", &begin);
    let task = host.add_task(&world.project(), "Quiet hours");
    host.start_phase(&task, BUILD);
    until("both work", || {
        let work = all(&world.data("work"));
        work.len() == 2 && work.iter().any(|one| one.join("unsaved.txt").is_file())
    });
    let before = (world.made(), all(&world.data("private/folders")));
    assert_eq!(before.1.len(), 1);
    hold.until_there();
    hold.go_on();
    // Of halves only those go that somebody moved away. The others can be in the making.
    let halves = [
        ".18a5b6c7d8e9f012-345-0.12-0.old",
        ".18a5b6c7d8e9f012-345-1.12-3.new",
    ]
    .map(|half| world.data("checks").join(half));
    for half in &halves {
        fs::create_dir_all(half).unwrap();
    }
    cleaned();
    assert_eq!(halves.map(|half| half.exists()), [false, true]);
    assert_eq!((world.made(), all(&world.data("private/folders"))), before);
}

/// Only what Orchard made there goes by itself. The rest can be the only copy, whatever its name looks like.
#[cfg_attr(on_a_mac_too, doc = "Rights and links of what is removed")]
#[test]
fn what_the_owner_puts_into_orchards_own_folders_stays_and_is_named() {
    let mut world = World::new(PLENTY);
    let host = world.host();
    let task = host.add_task(&world.project(), "Quiet hours");
    host.start_phase(&task, BUILD);
    let done = host.until_status(&task, BUILD, "result");
    let run = format!("{}-1", text(&phase(&done, BUILD)["id"]));
    until("its folders go", || world.made().is_empty());
    world.stop();

    let owners = [
        "work/photos-2026",
        "work/.photos-2026.12-0.old",
        "work/.p7-0.12-0.new",
        "scratch/.p07-1.12-0.old",
        "readable/.p7-1.012-0.old",
        "checks/.p7-1.12-0.old",
        "checks/.18a5b6c7d8e9f012-345-01.12-0.old",
        "prepared/.p7-1.12-0.old",
        "prepared/.j1.notes.aside.12-0.old",
        "prepared/j1.notes.aside",
        "private/folders/.p7-1.12-0.old",
        "private/conversations/.photos.12-0.new",
        "private/plugin-notes/.photos.12-0.new",
        "private/runs/.photos.12-0.old",
        "private/tool-logs/.photos.12-0.old",
        "private/tool-logs/.photos-1.log.12-0.old",
        "private/tool-logs/.p9999-1.log.12-0.old",
        "private/tool-logs/p1-0.new",
        "private/tool-logs/p1-0.log",
        "scratch/photos-2026",
        "scratch/p1-01",
        "scratch/p1-+1",
        "readable/papers-2025",
        "readable/p9999-1",
        "private/runs/tax-2023",
        "checks/by-hand",
        // All of these are numbers with a dash too, like the name of a check.
        "checks/2024-05-01",
        "checks/18a5b6c7d8e9f012-notes",
        "private/projects/trial-by-hand",
        "private/projects/trial-07.git",
        "private/projects/photos.git",
        "private/projects/.photos.git.12-0.old",
        "private/tool-logs/tax-2023.log",
        "private/tool-logs/p1-01.log",
        "private/tool-logs/notes.txt",
        "private/readers/mine.txt",
        "kinds-copied/.new-holiday",
    ]
    .map(|name| world.data(name));
    let ours = [
        format!("scratch/{run}"),
        format!("readable/{run}"),
        format!("private/runs/{run}"),
        "scratch/.p7-1.12-0.old".into(),
        "checks/18a5b6c7d8e9f012-345-0".into(),
        "private/projects/trial-0123456789abcdef.git".into(),
        "private/projects/.trial-0123456789abcdef.git.12-0.old".into(),
        format!("private/tool-logs/{run}.log"),
        "kinds-copied/.new-0123456789abcdef".into(),
        "private/readers/e9999".into(),
        "private/readers/e9999.new".into(),
    ]
    .map(|name| world.data(&name));
    fs::create_dir_all(world.data("private/tool-logs")).unwrap();
    let closed = fs::Permissions::from_mode(0o700);
    fs::set_permissions(world.data("private/tool-logs"), closed).unwrap();
    let long_ago = SystemTime::now() - Duration::from_secs(8 * 24 * 60 * 60);
    for one in owners.iter().chain(&ours) {
        let parent = one.parent().unwrap();
        match parent.ends_with("readers") || parent.ends_with("tool-logs") {
            true => {
                fs::write(one, "Valuable").unwrap();
                let file = fs::File::options().write(true).open(one).unwrap();
                file.set_modified(long_ago).unwrap();
            }
            false => {
                fs::create_dir_all(one.join("inside")).unwrap();
                fs::write(one.join("inside/file"), "Valuable").unwrap();
            }
        }
    }

    // Beside Orchard's copies too, whatever the names in there look like.
    let looks_like_ours = ["projects", "notes", "folders"].map(|name| {
        let photos = world.data("private").join(name).join("photos.git");
        let file = photos.join("orchard-stage-999999999-1/file");
        fs::create_dir_all(file.parent().unwrap()).unwrap();
        fs::write(&file, "Valuable").unwrap();
        file
    });

    // A Mac makes one wherever somebody looks, so nobody is told of it.
    let of_the_finder = world.data("work/.DS_Store");
    fs::write(&of_the_finder, "").unwrap();
    for _ in 0..2 {
        let says = world.says_while_it_starts(&[]);
        assert!(of_the_finder.exists());
        assert!(looks_like_ours.iter().all(|one| one.exists()));
        for one in &ours {
            assert!(!one.exists(), "{} is still there", one.display());
        }
        let gone: Vec<_> = owners.iter().filter(|one| !one.exists()).collect();
        assert!(gone.is_empty(), "{gone:?}");
        for one in &owners {
            let named = format!("Orchard does not know {}, so it stays.", one.display());
            assert_eq!(says.matches(&named).count(), 1, "{named}\n{says}");
        }
        // And nothing that is Orchard's own.
        let named = says.matches("Orchard does not know").count();
        assert_eq!(named, owners.len(), "{says}");
    }
}

/// To name what is strange is only a word to the owner, so what goes wrong there stops nothing and names nothing.
#[cfg_attr(on_a_mac_too, doc = "Rights of files and closed folders")]
#[test]
fn a_log_that_nobody_can_look_up_is_not_taken_for_the_owners() {
    let mut world = World::new(PLENTY);
    let host = world.host();
    let task = host.add_task(&world.project(), "Quiet hours");
    host.start_phase(&task, BUILD);
    let done = host.until_status(&task, BUILD, "result");
    let phase = text(&phase(&done, BUILD)["id"]).to_owned();
    until("its folders go", || world.made().is_empty());
    world.stop();
    let folder = world.data("private/tool-logs");
    let log = folder.join(format!("{phase}-1.log"));
    fs::create_dir_all(&folder).unwrap();
    fs::write(&log, "Why").unwrap();

    // Others can open it, such as after a backup was put back.
    fs::set_permissions(&folder, fs::Permissions::from_mode(0o755)).unwrap();
    let says = world.says_while_it_starts(&[]);
    assert!(says.contains("Old logs of tools stay"), "{says}");
    assert!(!says.contains("does not know"), "{says}");

    fs::set_permissions(&folder, fs::Permissions::from_mode(0o700)).unwrap();
    world.place.sql(&format!(
        "UPDATE runs SET asked_effort=CAST(x'ff' AS TEXT) WHERE phase='{phase}'"
    ));
    let says = world.says_while_it_starts(&[]);
    let not_known = format!("Nobody can tell whose {} is", log.display());
    assert!(says.contains(&not_known), "{says}");
    assert!(!says.contains("does not know"), "{says}");
    assert!(log.exists());
}

/// Its runs are in no table any more, only in the note of what still has to go. So they are not the owner's.
#[test]
fn what_is_left_of_a_deleted_project_is_not_taken_for_the_owners() {
    let mut world = World::new(PLENTY);
    world.stop();
    let fail = world.place.path("fail");
    // The second is as a Host leaves it that dies while it deletes.
    let left = [
        "scratch/p77-1",
        "private/projects/.p77.git.12-0.old",
        "private/tool-logs/p77-1.log",
        "private/tool-logs/p77-1.new",
    ]
    .map(|name| world.data(name));
    for one in &left {
        fs::create_dir_all(one).unwrap();
    }
    let closed = fs::Permissions::from_mode(0o700);
    fs::set_permissions(world.data("private/tool-logs"), closed).unwrap();
    let all_there = || left.iter().all(|one| one.exists());

    // Nobody can read that note, so nobody can tell whose this is.
    world.place.sql(
        "INSERT INTO deletions(space,project,runs,conversations)
        VALUES ('home', 'p77', '[1]', '[]')",
    );
    let says = world.says_while_it_starts(&[]);
    assert!(all_there(), "{says}");
    assert!(
        says.contains("Folders of deleted projects can still be there"),
        "{says}"
    );
    assert!(!says.contains("does not know"), "{says}");

    fs::write(&fail, "").unwrap();
    world
        .place
        .sql("UPDATE deletions SET runs='[[\"p77\",1]]' WHERE project='p77'");
    let at = format!("deleted folders removed={}", fail.display());
    let says = world.says_while_it_starts(&[("ORCHARD_FAIL_AT", &at)]);
    assert!(all_there() && !fail.exists(), "{says}");
    assert!(
        says.contains("Some folders of the deleted project p77 are still there"),
        "{says}"
    );
    assert!(!says.contains("does not know"), "{says}");
    let says = world.says_while_it_starts(&[]);
    assert!(left.iter().all(|one| !one.exists()), "{says}");
    assert!(!says.contains("does not know"), "{says}");
}

/// Leftovers have exact names, and only the data folder itself counts, whatever a link says.
#[cfg_attr(on_a_mac_too, doc = "Rights and links of what is removed")]
#[test]
fn a_new_orchard_finishes_what_a_crash_left_and_follows_no_link() {
    let mut world = World::new(PLENTY);
    let project = world.project();
    world.stop();
    let mut goes: Vec<_> = [
        "work",
        "scratch",
        "readable",
        "private/runs",
        "private/plugin-notes",
        "private/conversations",
    ]
    .iter()
    .flat_map(|name| [".p7-1.12-0.old", ".p7-2.12-3.new"].map(|half| world.data(name).join(half)))
    .collect();
    let copy = format!("{}.git", "a".repeat(64));
    for (folder, name) in [
        ("checks", "18a5b6c7d8e9f012-345-0"),
        ("prepared", "j7"),
        ("prepared", "j7.123.aside"),
        ("private/folders", &copy),
    ] {
        for end in ["old", "new"] {
            goes.push(world.data(folder).join(format!(".{name}.12-0.{end}")));
        }
    }
    goes.push(world.data("private/projects/trial-0123456789abcdef.git"));
    goes.push(world.data("private/projects/.trial-0123456789abcdef.git.12-0.old"));
    for folder in &goes {
        fs::create_dir_all(folder.join("inside")).unwrap();
        fs::write(folder.join("inside/file"), "Half").unwrap();
    }
    let evidence = world
        .data("private/evidence")
        .join(format!("{}.new", "a".repeat(64)));
    fs::write(&evidence, "Half").unwrap();
    goes.push(evidence);
    let copy = world
        .data("private/projects")
        .join(format!("{project}.git"));
    let half = copy.join("objects/pack/tmp_pack_abc");
    fs::create_dir_all(half.parent().unwrap()).unwrap();
    fs::write(&half, "Half").unwrap();
    let old = Command::new("touch")
        .args(["-t", "202601010000"])
        .arg(&half)
        .status();
    assert!(old.unwrap().success());
    goes.push(half);
    // Of a look at a pull request, in the copy of a project that nobody opens. No process has this number.
    let archived = world.data("private/projects/p99.git");
    let look = archived.join("orchard-incoming-999999999-0");
    fs::create_dir_all(look.join("objects")).unwrap();
    goes.push(look);

    // Another Orchard, and folders of the owner that a link here leads to.
    let outside = world.place.path("outside");
    let other = [
        "work/p1-1",
        "work/.p1-1.12-0.old",
        "checks/p1-1",
        "scratch/.p1-1.12-0.new",
    ];
    for one in other {
        fs::create_dir_all(outside.join(one)).unwrap();
        fs::write(outside.join(one).join("file"), "Not yours").unwrap();
    }
    symlink(outside.join("work"), world.data("work/p8-1")).unwrap();
    symlink(outside.join("work"), world.data("scratch/.p8-1.12-0.old")).unwrap();
    let theirs = outside.join("copy/orchard-incoming-999999999-0");
    fs::create_dir_all(&theirs).unwrap();
    symlink(outside.join("copy"), world.data("private/projects/p98.git")).unwrap();
    world.start(&[]);
    until("all of it is gone", || {
        goes.iter().all(|one| fs::symlink_metadata(one).is_err())
    });
    let whole = |outside: &Path| {
        other
            .iter()
            .all(|one| outside.join(one).join("file").is_file())
    };
    assert!(whole(&outside) && theirs.exists());

    // A whole folder of Orchard's own can be a link too. Then nothing behind it is Orchard's.
    world.stop();
    for name in ["work", "scratch"] {
        fs::rename(world.data(name), world.place.path(&format!("own-{name}"))).unwrap();
        symlink(outside.join(name), world.data(name)).unwrap();
    }
    let limits = at_once();
    world.start(&[("ORCHARD_LIMITS", &limits)]);
    cleaned();
    // By now each copy was certainly swept once.
    assert!(whole(&outside) && theirs.exists());
    world.stop();
}

#[test]
fn a_failed_comparison_does_not_admit_a_paused_worker() {
    let mut world = World::new(PLENTY);
    world.stop();
    let (at, hold) = Hold::at(&world.place, "back for room");
    let fail = world.place.path("fail");
    let fails = format!("compare pause={}", fail.display());
    world.start(&[("ORCHARD_HOLD_AT", &at), ("ORCHARD_FAIL_AT", &fails)]);
    let (fills, disk) = (world.place.path("fills"), world.place.path("disk"));
    world.place.before_git(&format!(
        "if [ -e '{fills}' ]; then case \"$*\" in *read-tree*--reset*) /bin/rm '{fills}'; \
         echo '{LITTLE} 500000' > '{disk}.new'; /bin/mv '{disk}.new' '{disk}'; exit 128;; esac; fi",
        fills = fills.display(),
        disk = disk.display(),
    ));
    let host = world.host();
    let project = world.project();
    let task = host.add_task(&project, "Quiet hours");
    hold.on();
    fs::write(fills, "").unwrap();
    host.start_phase(&task, BUILD);
    hold.until_there();
    host.tap(
        &format!("/api/projects/{project}/pause"),
        &json!({ "newest": 0 }),
    );
    world.free(PLENTY);
    fs::write(&fail, "").unwrap();
    hold.go_on();
    let ended = host.until(&task, BUILD, |one| one["status"] != "working");
    assert!(!fail.exists());
    assert_eq!(
        phase(&ended, BUILD)["run"]["detail"],
        "Stopped because you paused its project.",
        "{}",
        phase(&ended, BUILD)["status"]
    );
}

#[test]
fn a_wait_written_before_a_pause_stays_over_after_resume_and_restart() {
    let mut world = World::new(LITTLE);
    world.stop();
    let (at, hold) = Hold::at(&world.place, "before publishing the wait");
    world.start(&[("ORCHARD_HOLD_AT", &at)]);
    let host = world.host();
    let project = world.project();
    let task = host.add_task(&project, "Quiet hours");
    hold.on();
    host.start_phase(&task, BUILD);
    hold.until_there();
    assert_eq!(all(&world.data("private/waits")).len(), 1);
    let path = format!("/api/projects/{project}");
    host.tap(&format!("{path}/pause"), &json!({ "newest": 0 }));
    host.tap(
        &format!("{path}/go-on"),
        &json!({ "pause": 1, "starts": [] }),
    );
    world.kill();
    world.free(PLENTY);
    world.start(&[]);
    let ended = world.host().until_status(&task, BUILD, "stopped");
    assert_eq!(
        phase(&ended, BUILD)["run"]["detail"],
        "Stopped because you paused its project."
    );
    assert!(all(&world.data("private/waits")).is_empty());
    world.host().resume(&task, BUILD);
    let done = world.host().until_status(&task, BUILD, "result");
    assert_eq!(phase(&done, BUILD)["run"]["generation"], 2);
}

#[test]
fn a_wait_keeps_the_reason_between_recording_the_pause_and_telling_the_worker() {
    let mut world = World::new(LITTLE);
    world.stop();
    let (at, hold) = Hold::at(&world.place, "pause recorded");
    world.start(&[("ORCHARD_HOLD_AT", &at)]);
    let host = world.host();
    let project = world.project();
    let task = host.add_task(&project, "Quiet hours");
    host.start_phase(&task, BUILD);
    until("it waits", || waits(&host.task(&task)).is_some());
    hold.on();
    std::thread::scope(|scope| {
        let pause = scope.spawn(|| {
            host.tap(
                &format!("/api/projects/{project}/pause"),
                &json!({ "newest": 0 }),
            )
        });
        hold.until_there();
        world.free(PLENTY);
        stays("the run still awaits the reason", || {
            world
                .place
                .number("SELECT count(*) FROM runs WHERE ending IS NULL")
                == Some(1)
        });
        hold.go_on();
        pause.join().unwrap();
    });
    // The fence changes the phase before the worker records the end of its run.
    let ended = host.until(&task, BUILD, |one| one["run"]["ending"].is_string());
    assert_eq!(phase(&ended, BUILD)["status"], "stopped");
    assert_eq!(phase(&ended, BUILD)["run"]["ending"], "stopped");
    assert_eq!(
        phase(&ended, BUILD)["run"]["detail"],
        "Stopped because you paused its project."
    );
}

#[test]
fn pause_refuses_if_a_waiter_on_screen_has_begun() {
    for hold in [false, true] {
        let world = World::new(LITTLE);
        let host = world.host();
        let project = world.project();
        let task = host.add_task(&project, "Quiet hours");
        let path = format!("/api/projects/{project}/pause");
        world.place.script(
            "implement",
            &format!("write began yes\n{}{FINISH}", world.until_go()),
        );
        if hold {
            host.tap(&path, &json!({ "newest": 0 }));
            let shown = host.task(&task);
            let (start, mut body) = start(&shown, BUILD);
            body["pause"] = 1.into();
            body["pace"] = shown["pace"].clone();
            host.tap(&start, &body);
        } else {
            host.start_phase(&task, BUILD);
        }
        until("it waits", || waits(&host.task(&task)).is_some());
        let shown = host.get(&path);
        let one = &shown["running"][0];
        assert_eq!(one["waits"], true);
        let seen = json!([{ "phaseId": one["phaseId"], "generation": one["generation"] }]);
        let (path, body) = if hold {
            (
                format!("/api/tasks/{task}/hold"),
                json!({ "pause": 1, "pace": host.task(&task)["pace"], "waits": seen }),
            )
        } else {
            (path, json!({ "newest": shown["newest"], "waits": seen }))
        };
        world.free(PLENTY);
        until("the agent has begun", || has(&world.data("work"), "began"));
        let (status, _) = host.try_tap(&path, &body).unwrap();
        let active = phase(&host.task(&task), BUILD)["status"].clone();
        world.go();
        assert_eq!((status, active), (409, json!("working")));
        host.until_status(&task, BUILD, "result");
        host.tap(&path, &body);
    }
}

#[test]
fn cleanup_keeps_dated_albums_beside_interrupted_work() {
    let mut world = World::new(PLENTY);
    world.stop();
    let limits = at_once();
    world.start(&[("ORCHARD_LIMITS", &limits)]);
    let work = world.data("work");
    let albums = ["old", "new"].map(|end| work.join(format!(".photos.2026-12.{end}")));
    let halves = ["old", "new"].map(|end| work.join(format!(".p7-1.12-0.{end}")));
    fs::create_dir_all(&work).unwrap();
    for folder in albums.iter().chain(&halves) {
        let staging = world.place.path("ready");
        fs::create_dir(&staging).unwrap();
        fs::write(staging.join("file"), "Original").unwrap();
        fs::rename(staging, folder).unwrap();
    }
    until("a sweep removes the old work", || !halves[0].exists());
    world.stop();
    assert!(halves[1].exists());
    let intact = || {
        albums
            .each_ref()
            .map(|one| fs::read_to_string(one.join("file")).ok())
    };
    let swept = intact();
    let says = world.says_while_it_starts(&[]);
    assert!(!halves[1].exists());
    let both = [Some("Original".into()), Some("Original".into())];
    assert_eq!([swept, intact()], [both.clone(), both]);
    for album in albums {
        assert!(says.contains(&album.display().to_string()), "{says}");
    }
}

#[test]
fn a_thread_copy_keeps_the_last_readable_bytes_of_an_older_file() {
    let mut world = World::new(PLENTY);
    world.place.script("thread", ANSWERS);
    let place = &world.place;
    place.git(&["commit", "-qm", "Keep the staged file"]);
    let blob = place.git(&["rev-parse", "HEAD:staged.md"]);
    place.git(&["rm", "-q", "staged.md"]);
    place.git(&["commit", "-qm", "Remove it"]);
    read_a_folder(&world);
    world.stop();
    let copies = world.data("private/folders");
    let [copy] = <[_; 1]>::try_from(all(&copies)).unwrap();
    let read = || git(&copy, &["cat-file", "blob", &blob]);
    let object = world
        .place
        .repo()
        .join(".git/objects")
        .join(&blob[..2])
        .join(&blob[2..]);
    let away = world.place.path("missing");
    fs::rename(&object, &away).unwrap();
    assert_eq!(read(), "Staged");
    let limits = at_once();
    world.start(&[("ORCHARD_LIMITS", &limits)]);
    cleaned();
    world.stop();
    assert!(copy.exists(), "the only copy of the file was removed");
    assert_eq!(read(), "Staged");
    let manual = format!("{LIMITS}|just asked=0");
    world.start(&[("ORCHARD_LIMITS", &manual)]);
    let shown = storage(&world);
    assert_eq!(shown["measured"]["clearable"][0]["is"], "copy");
    world.host().tap(CLEAR, &all_of(&shown));
    assert_eq!(storage(&world)["cleared"]["stayed"], 1);
    world.stop();
    assert_eq!(read(), "Staged");

    fs::rename(away, object).unwrap();
    assert_eq!(world.place.git(&["show", "HEAD^:staged.md"]), "Staged");
    world.start(&[("ORCHARD_LIMITS", &limits)]);
    until("the copy can be made again", || all(&copies).is_empty());
}

#[test]
fn a_slow_history_check_keeps_the_copy_and_releases_the_clear_button() {
    let mut world = World::new(PLENTY);
    world.place.script("thread", ANSWERS);
    read_a_folder(&world);
    world.stop();
    let marker = world.place.path("checking");
    world.place.before_git(&format!(
        "if [ \"$1\" = fsck ]; then : > '{}'; sleep 20; fi",
        marker.display()
    ));
    let limits = format!("{LIMITS}|just asked=0|compare copy=2000");
    world.start(&[("ORCHARD_LIMITS", &limits)]);
    let shown = storage(&world);
    world.host().tap(CLEAR, &all_of(&shown));
    let cleared = &storage(&world)["cleared"];
    assert!(marker.exists());
    assert_eq!(cleared["stayed"], 1);
    assert_eq!(all(&world.data("private/folders")).len(), 1);
}

#[test]
fn cleanup_recovers_only_downloads_that_orchard_set_aside() {
    let mut world = World::new(PLENTY);
    world.stop();
    let root = world.data("prepared");
    let keep = [
        "j7.notes.aside",
        "j8.1.2.aside",
        "other.123.aside",
        "j09.123.aside",
        "j11.123.aside",
        "j12.012.aside",
        "j9.123.aside",
        "j9",
    ];
    fs::create_dir_all(root.join("j11")).unwrap();
    for name in keep.into_iter().chain(["j10.123.aside"]) {
        fs::create_dir_all(root.join(name)).unwrap();
        fs::write(root.join(name).join("file"), name).unwrap();
    }
    world.start(&[("ORCHARD_LIMITS", &at_once())]);
    until("the interrupted move is undone", || {
        root.join("j10/file").exists()
    });
    world.stop();
    assert_eq!(
        fs::read_to_string(root.join("j10/file")).unwrap(),
        "j10.123.aside"
    );
    let found = keep.map(|name| fs::read_to_string(root.join(name).join("file")).ok());
    assert_eq!(found, keep.map(|name| Some(name.to_owned())));
}

#[test]
fn noted_downloads_left_aside_can_go_without_touching_their_replacement() {
    let mut world = World::new(PLENTY);
    let id = world.project();
    world.stop();
    let own = world.data("prepared").join(&id);
    let aside = own.with_file_name(format!("{id}.123.aside"));
    fs::create_dir_all(aside.join("orchard")).unwrap();
    fs::write(aside.join("orchard/bun.lock"), "0".repeat(40)).unwrap();
    fs::create_dir_all(aside.join("bun")).unwrap();
    fs::write(aside.join("bun/large"), "Downloads").unwrap();
    fs::create_dir_all(own.join("orchard")).unwrap();
    let file = own.join("orchard/cleared");
    fs::write(&file, "Original").unwrap();
    world.start(&[("ORCHARD_LIMITS", &at_once())]);
    until("the old downloads go", || {
        all(&world.data("prepared")) == std::slice::from_ref(&own)
    });
    world.stop();
    assert_eq!(fs::read_to_string(file).unwrap(), "Original");
}

#[test]
fn cleanup_after_a_success_keeps_logs_of_no_run() {
    let world = World::new(PLENTY);
    let host = world.host();
    let task = host.add_task(&world.project(), "Quiet hours");
    let task_now = host.task(&task);
    let id = text(&phase(&task_now, BUILD)["id"]);
    let folder = world.data("private/tool-logs");
    fs::create_dir_all(&folder).unwrap();
    fs::set_permissions(&folder, fs::Permissions::from_mode(0o700)).unwrap();
    let logs = ["log", "new"].map(|end| folder.join(format!("{id}-0.{end}")));
    for log in &logs {
        fs::write(log, "Original").unwrap();
    }
    host.start_phase(&task, BUILD);
    host.until_status(&task, BUILD, "result");
    until("the run is cleaned up", || world.made().is_empty());
    assert_eq!(
        logs.map(|log| fs::read_to_string(log).ok()),
        [Some("Original".into()), Some("Original".into())]
    );
}

#[test]
fn cleanup_after_a_success_checks_each_earlier_run_before_removing_its_logs() {
    let mut world = World::new(PLENTY);
    let host = world.host();
    world.place.script("implement", "crash 3\n");
    let task = host.add_task(&world.project(), "Quiet hours");
    host.start_phase(&task, BUILD);
    let stopped = host.until_status(&task, BUILD, "stopped");
    let id = text(&phase(&stopped, BUILD)["id"]);
    until("the first run is cleaned up", || world.made().is_empty());
    host.resume(&task, BUILD);
    host.until_status(&task, BUILD, "stopped");
    until("the second run is cleaned up", || world.made().is_empty());
    world.place.script("implement", FINISH);
    host.resume(&task, BUILD);
    let done = host.until_status(&task, BUILD, "result");
    assert_eq!(phase(&done, BUILD)["run"]["generation"], 3);
    until("the third run is cleaned up", || world.made().is_empty());
    world.stop();
    // A restart with scratch still there finishes cleanup for this successful run.
    let scratch = world.data("scratch").join(format!("{id}-3"));
    fs::create_dir_all(&scratch).unwrap();
    let folder = world.data("private/tool-logs");
    fs::create_dir_all(&folder).unwrap();
    fs::set_permissions(&folder, fs::Permissions::from_mode(0o700)).unwrap();
    let logs =
        |generation| ["log", "new"].map(|end| folder.join(format!("{id}-{generation}.{end}")));
    for log in logs(1).into_iter().chain(logs(2)) {
        fs::write(log, "Original").unwrap();
    }
    world.place.sql(&format!(
        "UPDATE runs SET asked_effort=CAST(x'ff' AS TEXT) WHERE phase='{id}' AND generation=1"
    ));
    let says = world.says_while_it_starts(&[]);
    assert!(!scratch.exists(), "{says}");
    assert!(logs(2).iter().all(|log| !log.exists()));
    assert_eq!(
        logs(1).map(|log| fs::read_to_string(log).ok()),
        [Some("Original".into()), Some("Original".into())]
    );
}
