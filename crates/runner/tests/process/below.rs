// Guards room, data: a program below another one ends with its run, and an end that nobody saw is not confirmed
//! What hides from an agent's group. Linux only: there the guard takes in whatever detaches.

use super::{
    common::{alone::is_alone, more_processes, written_program::write_program},
    *,
};

/// Detaches twice, leaves the folder and clears its environment, all at once.
fn hide(nap: &str) -> String {
    format!(
        "/usr/bin/setsid -f /usr/bin/setsid -f /usr/bin/env -i /bin/sh -c 'cd /; exec {nap}' >/dev/null 2>&1 </dev/null"
    )
}

/// For a script that may not go on before exactly this command runs, where a test would look too late.
fn until_it_runs(nap: &str) -> String {
    format!("until /bin/ps -A -o command= | grep -qxF '{nap}'; do sleep 0.05; done")
}

const FINISHED: &str = r#"echo '{"kind":"finished","text":""}'"#;
const READY: &str = r#"echo '{"kind":"said","text":"ready"}'"#;

impl Stage {
    fn shell(&self, script: &str) -> (StandIn, Launch) {
        let (adapter, mut launch) = self.prepare("");
        launch.program = "/bin/sh".into();
        launch.args = vec!["-c".into(), script.into()];
        (adapter, launch)
    }

    fn start_shell(&self, script: &str) -> (Run, Receiver<Event>) {
        let (adapter, launch) = self.shell(script);
        let waiting = Waiting::start(&guard(), &self.path("guard")).unwrap();
        waiting.go(&launch, adapter.reader()).unwrap()
    }
}

/// The only process that runs exactly this command.
fn number(command: &str) -> u32 {
    let list = Command::new("/bin/ps")
        .args(["-A", "-o", "pid=,command="])
        .output();
    let list = String::from_utf8(list.unwrap().stdout).unwrap();
    let mut found = list.lines().filter_map(|line| {
        let (id, running) = line.trim().split_once(' ')?;
        (running.trim() == command).then(|| id.parse().unwrap())
    });
    found.next().expect("It does not run")
}

fn kill(id: u32) {
    let id = id.to_string();
    let killed = Command::new("/bin/kill").args(["-9", &id]).status();
    assert!(killed.unwrap().success());
}

#[test]
fn a_program_that_hides_ends_with_its_run() {
    let stage = Stage::new();
    let nap = nap(7701);
    let hide = hide(&nap);
    let (run, events) = stage.start_shell(&format!("{hide}; sleep 0.3; {READY}; sleep 60"));
    until(&events, "ready");
    wait_for("it hides", || alive(&nap));
    assert!(stage.path("guard").exists());
    let stopped = run.stop(SECOND);
    assert!(stopped.confirmed && stopped.left.is_empty(), "{stopped:?}");
    assert!(!alive(&nap));
    assert!(!stage.path("guard").exists(), "nothing is left to say");

    // The same when the agent ends by itself, and it keeps its own ending.
    let (_run, events) = stage.start_shell(&format!("{hide}; sleep 0.3; {FINISHED}"));
    let began = Instant::now();
    let (_, ended) = rest(&events);
    assert!(
        began.elapsed() < 8 * SECOND,
        "the guard left it to the Host"
    );
    assert_eq!(ended.ending, Ending::Finished);
    assert!(ended.stopped.confirmed);
    assert!(!alive(&nap));
}

/// Only the guard's own disk is slow here, once the agent runs.
#[test]
fn a_slow_disk_does_not_hold_up_the_end() {
    let stage = Stage::new();
    let (slow, shim) = (stage.path("slow"), stage.path("shim.so"));
    let code = format!(
        "#include <unistd.h>\nint fsync(int file) {{ if (!access(\"{}\", F_OK)) sleep(20); return 0; }}",
        slow.display()
    );
    fs::write(stage.path("shim.c"), code).unwrap();
    let made = Command::new("cc")
        .args(["-shared", "-fPIC", "-o"])
        .args([&shim, &stage.path("shim.c")])
        .status();
    assert!(made.unwrap().success());
    let real = guard().program;
    let program = stage.path("guard.sh");
    let script = format!(
        "#!/bin/sh\nLD_PRELOAD='{}' exec '{}' \"$@\"\n",
        shim.display(),
        real.display()
    );
    write_program(&program, &script);
    let slow_guard = GuardCommand {
        program,
        args: vec![],
    };
    let nap = nap(7731);
    let script = format!("{}; {READY}; sleep 0.5; {FINISHED}", hide(&nap));
    let (adapter, launch) = stage.shell(&script);
    let waiting = Waiting::start(&slow_guard, &stage.path("guard")).unwrap();
    let (_run, events) = waiting.go(&launch, adapter.reader()).unwrap();
    until(&events, "ready");
    fs::write(&slow, "").unwrap();
    let began = Instant::now();
    let (_, ended) = rest(&events);
    assert!(ended.stopped.confirmed, "{ended:?}");
    assert!(began.elapsed() < 8 * SECOND && !alive(&nap));
}

/// Programs that do nothing. The more there are, the longer a look at all of them takes.
struct Crowd(Vec<Child>);

impl Crowd {
    fn of(many: usize) -> Self {
        let mut sleep = Command::new("/bin/sleep");
        sleep.arg("60").stdout(Stdio::null());
        // If one cannot start, those before it still end with this.
        let mut crowd = Self(Vec::new());
        for _ in 0..many {
            crowd.0.push(sleep.spawn().unwrap());
        }
        crowd
    }
}

impl Drop for Crowd {
    fn drop(&mut self) {
        for one in &mut self.0 {
            let _ = one.kill();
            let _ = one.wait();
        }
    }
}

/// Each one starts the next and ends, faster than anybody can look at every process. Or each
/// starts two, until no place is left.
#[test]
fn a_program_that_is_faster_than_any_look_ends_too() {
    for next in ["fork", "fork and fork"] {
        let stage = Stage::new();
        let at = stage.path("at");
        let script = r#"$SIG{TERM} = "IGNORE"; $n = 0;
            while (1) {
                if (++$n % 200 == 0) { open(F, ">", $ARGV[0]); print F $n; close F }
                NEXT and POSIX::_exit(0);
            }"#;
        let script = script.replace("NEXT", next);
        fs::write(stage.path("fast.pl"), format!("use POSIX;\n{script}")).unwrap();
        let fast = format!("perl {} {}", stage.path("fast.pl").display(), at.display());
        let start = format!("setsid -f {fast} >/dev/null 2>&1");
        let (adapter, launch) = stage.shell(&format!("{start}; {READY}; exec sleep 60"));
        // The shell starts nothing after it, because no place may be left. It gets little of what the other tests need.
        let _alone = counted();
        let _crowd = Crowd::of(400);
        let run = (0..20).find_map(|_| {
            // The guard wants 300 to start. Other agents of this account need the rest.
            let guard = limited_guard(&more_processes(400));
            let waiting = Waiting::start(&guard, &stage.path("guard")).unwrap();
            let (run, events) = waiting.go(&launch, adapter.reader()).unwrap();
            let Err(ended) = reaches(&events, "ready") else {
                return Some((run, events));
            };
            // Other tests start programs all the time. If more than 100 came after the count, the guard starts nothing,
            // and this counts again.
            let ending = format!("{:?}", ended.ending);
            assert!(ending.contains("too few processes are left"), "{ending}");
            assert!(!at.exists(), "It started all the same");
            None
        });
        let (run, _events) = run.expect("There was never a moment with enough places");
        let count = || fs::read_to_string(&at).unwrap().parse().unwrap_or(0);
        wait_for("it starts", || at.exists());
        let first: u64 = count();
        wait_for("it goes on", || count() > first + 1_000);
        let stopped = run.stop(SECOND);
        assert!(stopped.confirmed, "{next}: {stopped:?}");
        let last = count();
        sleep(SECOND);
        assert_eq!(count(), last, "{next}: It still runs");
    }
}

/// Whoever started the Host may ignore the ends of their children, and that is handed on. Linux then
/// collects them by itself, so the guard would never hear how the agent ended, and a number could be
/// used again before the guard sends a signal to it.
#[test]
fn a_guard_hears_of_every_end_even_if_the_host_ignores_them() {
    let stage = Stage::new();
    // Not a shell, because some never ignore this one.
    let ignore = "$SIG{CHLD} = 'IGNORE'; exec @ARGV or die";
    let program = guard().program.to_str().unwrap().to_owned();
    let guard = GuardCommand {
        program: "/usr/bin/perl".into(),
        args: vec!["-e".into(), ignore.into(), program],
    };
    let ignored = "grep SigIgn /proc/$PPID/status /proc/$$/status > ignored";
    let (adapter, launch) = stage.shell(&format!("{ignored}; {FINISHED}"));
    let waiting = Waiting::start(&guard, &stage.path("guard")).unwrap();
    let (_run, events) = waiting.go(&launch, adapter.reader()).unwrap();
    let (_, ended) = rest(&events);
    assert_eq!(ended.ending, Ending::Finished);
    assert!(ended.stopped.confirmed);
    let ignored = fs::read_to_string(stage.path("work/ignored")).unwrap();
    let masks = ignored
        .lines()
        .map(|line| line.rsplit('\t').next().unwrap());
    let masks: Vec<_> = masks.map(|m| u64::from_str_radix(m, 16).unwrap()).collect();
    // SIGCHLD is 17.
    assert!(
        masks.len() == 2 && masks.iter().all(|mask| mask >> 16 & 1 == 0),
        "{ignored}"
    );
}

/// Its number and that of its group can belong to somebody else once it was collected.
#[test]
fn a_guard_that_ended_by_itself_is_signalled_no_more() {
    let stage = Stage::new();
    let nap = nap(7707);
    let (adapter, launch) = stage.shell("");
    // Stands for a stranger that has the group's number by then.
    let script = format!("{nap} >/dev/null 2>&1 & read go; {FINISHED}");
    let guard = GuardCommand {
        program: "/usr/bin/setsid".into(),
        args: ["/bin/sh", "-c", &script].map(Into::into).to_vec(),
    };
    let waiting = Waiting::start(&guard, &stage.path("guard")).unwrap();
    wait_for("the stranger", || alive(&nap));
    let (_run, events) = waiting.go(&launch, adapter.reader()).unwrap();
    let (_, ended) = rest(&events);
    assert_eq!(ended.ending, Ending::Finished);
    assert!(ended.stopped.confirmed);
    assert!(alive(&nap), "a stranger was ended");
    kill(number(&nap));
}

/// How the system describes a process, such as Z for one that nobody collected.
fn state(id: u32) -> String {
    let id = id.to_string();
    let output = Command::new("/bin/ps")
        .args(["-p", &id, "-o", "stat="])
        .output();
    String::from_utf8(output.unwrap().stdout).unwrap()
}

/// Until then nobody else can get its number, which is also the group's.
#[test]
fn a_killed_guard_is_collected_after_its_group() {
    let stage = Stage::new();
    let script = format!("trap '' TERM; kill -9 $PPID; {READY}; exec {}", nap(7708));
    let (run, events) = stage.start_shell(&script);
    until(&events, "ready");
    let guard = run.recorded().group;
    while alive(&nap(7708)) {
        assert!(state(guard).starts_with('Z') || !alive(&nap(7708)));
        sleep(Duration::from_millis(50));
    }
    rest(&events);
    assert_eq!(state(guard), "");
}

/// What the guard had taken in goes to somebody else then, so nobody can tell any more.
#[test]
fn a_run_whose_guard_was_killed_is_not_confirmed() {
    if !is_alone("below::a_run_whose_guard_was_killed_is_not_confirmed") {
        return;
    }
    let stage = Stage::new();
    let (hidden, open, away) = (nap(7702), nap(7703), nap(7709));
    // The Host has time to see the first one while the guard lives, and none to see the last.
    // The guard is the parent of both by then.
    let script = format!(
        "(setsid {away} >/dev/null 2>&1 & sleep 1) & sleep 3; {open} & {}; {}; kill -9 $PPID; sleep 60",
        hide(&hidden),
        until_it_runs(&hidden)
    );
    let (run, events) = stage.start_shell(&script);
    let (_, ended) = rest(&events);
    let id = number(&hidden);
    assert!(!ended.stopped.confirmed);
    assert!(ended.stopped.left.contains(&id), "{:?}", ended.stopped);
    assert!(!ended.stopped.known.iter().any(|seen| seen.id == id));
    assert!(!alive(&open), "This one surely belongs to it");
    assert!(!alive(&away), "The Host saw where this one came from");
    let again = || {
        let record = stage.path("guard");
        stop_guarded(run.recorded(), &record, &ended.stopped.known, SECOND).unwrap()
    };
    let stopped = again();
    assert!(!stopped.confirmed && stopped.left.contains(&id));
    assert!(alive(&hidden), "It could belong to somebody else");
    kill(id);
    wait_for("nothing is left", || again().confirmed);
}

/// Starts a program in a control group of its own, as a desktop does.
fn as_a_desktop() -> Command {
    let mut command = Command::new("systemd-run");
    command.args(["--user", "--scope", "--quiet"]);
    command
}

/// Whether this is the inner one, whose guard has a control group of its own too, so that no program of
/// another test counts. The outer one has seen it pass then, or says that it was not tried.
fn is_as_on_a_desktop(test: &str) -> bool {
    const INSIDE: &str = "ORCHARD_TEST_GROUP";
    if env::var_os(INSIDE).is_some() {
        return true;
    }
    let can = as_a_desktop().arg("true").stderr(Stdio::null()).status();
    if !can.is_ok_and(|status| status.success()) {
        println!("Not tried: nobody is signed in with systemd here.");
        return false;
    }
    let output = as_a_desktop()
        .arg(env::current_exe().unwrap())
        .args(["--exact", test, "--nocapture"])
        .env(INSIDE, "1")
        .output()
        .unwrap();
    let said = String::from_utf8_lossy(&output.stdout);
    let why = String::from_utf8_lossy(&output.stderr);
    // A wrong name would pass too, with no test at all.
    let passed = output.status.success() && said.contains("test result: ok. 1 passed");
    assert!(passed, "{said}\n{why}");
    false
}

#[test]
fn what_the_owner_opens_after_a_killed_guard_does_not_count() {
    if !is_as_on_a_desktop("below::what_the_owner_opens_after_a_killed_guard_does_not_count") {
        return;
    }
    let stage = Stage::new();
    // Nothing ends these if the test fails, so they end soon.
    let (hidden, owners) = (nap(71), nap(72));
    let script = format!(
        "{}; {}; kill -9 $PPID; sleep 60",
        hide(&hidden),
        until_it_runs(&hidden)
    );
    let (run, events) = stage.start_shell(&script);
    let (_, ended) = rest(&events);
    let opens = format!("exec setsid -f {owners} >/dev/null 2>&1 </dev/null");
    let opened = as_a_desktop().args(["/bin/sh", "-c", &opens]).status();
    assert!(opened.unwrap().success());
    wait_for("the owner opens something", || alive(&owners));
    let again = || {
        let record = stage.path("guard");
        stop_guarded(run.recorded(), &record, &ended.stopped.known, SECOND).unwrap()
    };
    let (hidden, owners) = (number(&hidden), number(&owners));
    let stopped = again();
    kill(hidden);
    wait_for("nothing is left", || again().confirmed);
    kill(owners);
    assert!(!stopped.confirmed);
    assert_eq!(stopped.left, [hidden], "{owners} is the owner's");
}

/// systemd can do that, and so can a rule of the owner's.
#[test]
fn what_moved_to_another_group_with_its_guard_still_counts() {
    if !is_as_on_a_desktop("below::what_moved_to_another_group_with_its_guard_still_counts") {
        return;
    }
    let stage = Stage::new();
    let unit = format!("orchard-test-{}.scope", std::process::id());
    let mut other = as_a_desktop()
        // systemd moves others only into such a one.
        .args(["--property", "Delegate=yes", "--unit", &unit, "sleep", "74"])
        // Or a test that fails would wait for it.
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .unwrap();
    let group = |id: u32| fs::read_to_string(format!("/proc/{id}/cgroup")).unwrap();
    wait_for("the other group is there", || {
        group(other.id()).contains(&unit)
    });

    // Nothing ends it if the test fails, so it ends soon.
    let hides = nap(73);
    let script = format!("{}; echo '{READY}'; sleep 60", hide(&hides));
    let (run, events) = stage.start_shell(&script);
    until(&events, "ready");
    wait_for("it hides", || alive(&hides));
    let (guard, hidden) = (run.recorded().group, number(&hides));
    let moved = Command::new("busctl")
        .args(["--user", "call", "org.freedesktop.systemd1"])
        .args([
            "/org/freedesktop/systemd1",
            "org.freedesktop.systemd1.Manager",
        ])
        .args(["AttachProcessesToUnit", "ssau", &unit, "", "2"])
        .args([guard, hidden].map(|id| id.to_string()))
        .status();
    assert!(moved.unwrap().success());
    assert!(group(guard).contains(&unit) && group(hidden).contains(&unit));
    let record = stage.path("guard");
    wait_for("the guard notices", || {
        fs::read_to_string(&record).unwrap().contains(&unit)
    });
    kill(guard);
    let (_, ended) = rest(&events);
    let again = || stop_guarded(run.recorded(), &record, &ended.stopped.known, SECOND).unwrap();
    let stopped = again();
    // The Host ends it itself if one of its looks saw it below the guard.
    let is_there = alive(&hides);
    if is_there {
        kill(hidden);
    }
    other.kill().unwrap();
    other.wait().unwrap();
    assert!(
        !is_there || !stopped.confirmed && stopped.left == [hidden],
        "{stopped:?}"
    );
    wait_for("nothing is left", || again().confirmed);
}

#[test]
fn a_host_that_started_again_waits_for_the_guard() {
    let stage = Stage::new();
    let (hidden, stubborn) = (nap(7704), nap(7705));
    let script = format!(
        "trap '' TERM; {}; {stubborn} & echo > up; wait",
        hide(&hidden)
    );
    let (_, launch) = stage.shell(&script);
    let mut host = Host::start("run", &launch, &stage.path("record"));
    wait_for("the agent starts", || {
        stage.path("work/up").exists() && alive(&hidden) && alive(&stubborn)
    });
    let record = stage.path("record.guard");
    assert!(record.exists());
    host.kill();
    let stopped = stop_guarded(&host.recorded, &record, &[], SECOND).unwrap();
    assert!(stopped.confirmed, "{stopped:?}");
    assert!(!alive(&hidden) && !alive(&stubborn));
    // The guard ended by itself. Otherwise this would still be there.
    assert!(!record.exists());
}

/// An agent can stop its guard and end before anybody looks, once or for as long as it can. The
/// Host's next look repairs the first, before it would count as the second.
#[test]
fn a_guard_that_an_agent_stops_goes_on() {
    let own = "perl -e 'use POSIX; $SIG{TERM} = \"IGNORE\"; $guard = shift; setsid; \
        kill STOP => $guard while 1' $PPID >/dev/null 2>&1 &";
    for (stop, seconds) in [("kill -STOP $PPID;", 5), (own, 25)] {
        let stage = Stage::new();
        let (_run, events) = stage.start_shell(&format!("{stop} sleep 0.2; {FINISHED}"));
        let began = Instant::now();
        let ended = loop {
            match events.recv_timeout(40 * SECOND).expect("No ending arrived") {
                Event::Line(_)
                | Event::Sign
                | Event::Answered(_)
                | Event::Conversation(_)
                | Event::AsksFor(_)
                | Event::Heard(_)
                | Event::Steered(_)
                | Event::Shortened => {}
                Event::Ended(ended) => break ended,
            }
        };
        assert_eq!(ended.ending, Ending::Finished, "{stop}");
        assert!(ended.stopped.confirmed, "{stop} {:?}", ended.stopped);
        assert!(began.elapsed() < seconds * SECOND, "{stop}");
    }
}

/// The Host gives up on it for now, and this one ends when the test says so.
#[test]
fn a_guard_that_ends_after_its_run_is_collected() {
    let stage = Stage::new();
    let (adapter, launch) = stage.shell("");
    let script = r#"use POSIX; POSIX::setsid(); $SIG{TERM} = "IGNORE"; $| = 1; <STDIN>;
        print "{\"kind\":\"said\",\"text\":\"ready\"}\n";
        select(undef, undef, undef, 0.1) while -e $ARGV[0]"#;
    let stay = stage.path("stay");
    fs::write(&stay, "").unwrap();
    let guard = GuardCommand {
        program: "/usr/bin/perl".into(),
        args: vec!["-e".into(), script.into(), stay.to_str().unwrap().into()],
    };
    let waiting = Waiting::start(&guard, &stage.path("guard")).unwrap();
    let (run, events) = waiting.go(&launch, adapter.reader()).unwrap();
    until(&events, "ready");
    let stopped = run.stop(SECOND);
    let guard = run.recorded().group;
    assert!(!stopped.confirmed && stopped.left == [guard], "{stopped:?}");
    assert!(!state(guard).is_empty());
    fs::remove_file(stay).unwrap();
    wait_for("it is collected", || state(guard).is_empty());
}

/// Then Orchard ends the agent, which could have said more. So no other one may start in its place.
#[test]
fn nobody_calls_a_run_idle_whose_guard_was_kept_still() {
    let stage = Stage::new();
    let ends = "trap 'exit 1' TERM; while :; do kill -STOP $PPID; sleep 0.05; done";
    let (_run, events) = stage.start_shell(ends);
    let (lines, ended) = rest(&events);
    assert!(!ended.did_nothing, "{ended:?} {lines:?}");
}

/// An agent can end while its guard cannot go on. The run must not look busy for ever.
#[test]
fn a_guard_that_stands_still_is_noticed_and_goes_on() {
    let stage = Stage::new();
    let nap = nap(7706);
    let left = format!("(trap '' TERM; sleep 1; kill -STOP $PPID; exec {nap}) &");
    let (_run, events) = stage.start_shell(&format!("{left} {FINISHED}"));
    let mut lines = Vec::new();
    let ended = loop {
        match events.recv_timeout(40 * SECOND).expect("No ending arrived") {
            Event::Line(line) => lines.push(line.text),
            Event::Sign
            | Event::Answered(_)
            | Event::Conversation(_)
            | Event::AsksFor(_)
            | Event::Heard(_)
            | Event::Steered(_)
            | Event::Shortened => {}
            Event::Ended(ended) => break ended,
        }
    };
    assert_eq!(ended.ending, Ending::Finished, "{lines:?}");
    assert!(ended.stopped.confirmed, "{:?}", ended.stopped);
    assert!(!alive(&nap));
}
