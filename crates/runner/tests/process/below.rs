//! What hides from an agent's group. Linux only: there the guard takes in whatever detaches.

use super::*;

/// Detaches twice, leaves the folder and clears its environment, all at once.
fn hide(nap: &str) -> String {
    format!(
        "/usr/bin/setsid -f /usr/bin/setsid -f /usr/bin/env -i /bin/sh -c 'cd /; exec {nap}' >/dev/null 2>&1 </dev/null"
    )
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
    assert!(alive(&nap));
    assert!(stage.path("guard").exists());
    let stopped = run.stop(SECOND);
    assert!(stopped.confirmed && stopped.left.is_empty(), "{stopped:?}");
    assert!(!alive(&nap));
    assert!(!stage.path("guard").exists(), "nothing is left to say");

    // The same when the agent ends by itself, and it keeps its own ending.
    let (_run, events) = stage.start_shell(&format!("{hide}; sleep 0.3; {FINISHED}"));
    let (_, ended) = rest(&events);
    assert_eq!(ended.ending, Ending::Finished);
    assert!(ended.stopped.confirmed);
    assert!(!alive(&nap));
}

/// Each one starts the next and ends, faster than anybody can look. Or each starts two, until no
/// place is left.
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
        let (adapter, launch) = stage.shell(&format!("{start}; sleep 1; {READY}; sleep 60"));
        // It fills what it is allowed, so it gets little of what the other tests need.
        let _alone = COUNTED.lock();
        let guard = limited_guard(&more_processes(500));
        let waiting = Waiting::start(&guard, &stage.path("guard")).unwrap();
        let (run, events) = waiting.go(&launch, adapter.reader()).unwrap();
        until(&events, "ready");
        let count = || fs::read_to_string(&at).unwrap().parse().unwrap_or(0);
        let first: u64 = count();
        wait_for("it goes on", || count() > first + 1_000);
        let stopped = run.stop(SECOND);
        assert!(stopped.confirmed, "{next}: {stopped:?}");
        let last = count();
        sleep(SECOND);
        assert_eq!(count(), last, "{next}: It still runs");
    }
}

/// What the guard had taken in goes to somebody else then, so nobody can tell any more.
#[test]
fn a_run_whose_guard_was_killed_is_not_confirmed() {
    let stage = Stage::new();
    let (hidden, open) = (nap(7702), nap(7703));
    let script = format!(
        "{}; {open} & sleep 0.3; kill -9 $PPID; sleep 60",
        hide(&hidden)
    );
    let (run, events) = stage.start_shell(&script);
    let (_, ended) = rest(&events);
    let id = number(&hidden);
    assert!(!ended.stopped.confirmed);
    assert!(ended.stopped.left.contains(&id), "{:?}", ended.stopped);
    assert!(!ended.stopped.known.iter().any(|seen| seen.id == id));
    assert!(!alive(&open), "This one surely belongs to it");
    let again = || {
        let record = stage.path("guard");
        stop_guarded(run.recorded(), &record, &ended.stopped.known, SECOND).unwrap()
    };
    let stopped = again();
    assert!(!stopped.confirmed && stopped.left.contains(&id));
    assert!(alive(&hidden), "It could belong to somebody else");
    kill(id);
    // What other tests hide goes to the same place for a moment.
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
            Event::Ended(ended) => break ended,
        }
    };
    assert_eq!(ended.ending, Ending::Finished, "{lines:?}");
    assert!(ended.stopped.confirmed, "{:?}", ended.stopped);
    assert!(!alive(&nap));
}
