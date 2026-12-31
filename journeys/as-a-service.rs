// Guards data, room: a crash leaves no program behind and loses no work
// Runs with: data
// In Orchard: no, A systemd that runs for you, where it makes units of its own. So checks play it only on GitHub's computers, and you start it by hand. On macOS it is empty.
//! Orchard as systemd runs it on Linux, with the lines of docs/orchard.service. It crashes, stops
//! and starts again while a worker, what that worker left and a check run. Then nothing of them
//! may stay, and a program that the owner started meanwhile may not hold up the next worker.
//!
//! Two shorter ways to write the file fail some of these cases. With `KillMode=mixed` systemd
//! ends the guards too, and then Orchard cannot tell the owner's programs from what a worker left.
//! With `KillMode=process` a git that hangs stays, and so does a worker whose guard is gone.
//!
//! They make units of the person who runs them, so checks play them only on GitHub's computers,
//! which are thrown away afterwards, and nowhere else but by hand. Each unit has a name of its own
//! and goes with its case. Your own `orchard` service is never touched.
#![cfg(target_os = "linux")]

mod program;

use std::{
    env, fs,
    path::{Path, PathBuf},
    process::Command,
    sync::atomic::{AtomicUsize, Ordering},
    thread::sleep,
    time::{Duration, Instant},
};

use program::*;
use serde_json::json;

const BUILD: &str = "Implement";
/// What a guard takes at most for an agent and for what it left: 5 seconds, and 2 to be sure.
const GONE: Duration = Duration::from_secs(7);
const LONG: Duration = Duration::from_secs(60);

/// The first worker leaves a program in a session of its own, and neither of them listens to a
/// polite stop. The second one finishes.
const WORKER: &str = "\
call take_messages {}
append quiet.txt x
call save_progress {\"note\": \"Quiet\"}
run sh LEAVE
ignore-signals
hang
== run 2
call take_messages {}
append quiet.txt y
call finish_phase {\"summary\": \"Quiet\", \"gaps\": [], \"handled\": \"$ids\"}
finish
";
const LEAVE: &str = "setsid sh -c 'trap \"\" TERM INT HUP; while :; do sleep 1; done' left-behind \
    </dev/null >/dev/null 2>&1 &\n";

fn wait_for(what: &str, limit: Duration, is: impl Fn() -> bool) -> Duration {
    let began = Instant::now();
    while !is() {
        assert!(began.elapsed() < limit, "waited too long: {what}");
        sleep(Duration::from_millis(20));
    }
    began.elapsed()
}

fn send(process: &str, signal: &str) {
    let sent = Command::new("/bin/kill").args([signal, process]).status();
    assert!(sent.unwrap().success());
}

/// Whoever starts these wants them played, so without a systemd they fail and say why.
fn runtime() -> String {
    let runtime = env::var("XDG_RUNTIME_DIR");
    let runtime = runtime.expect("Not tried: no systemd runs for you, without XDG_RUNTIME_DIR");
    let ask = ["--user", "show-environment"];
    let asked = Command::new("systemctl").args(ask).output();
    let asked = asked.expect("Not tried: this computer has no systemctl");
    let said = String::from_utf8_lossy(&asked.stderr);
    assert!(
        asked.status.success(),
        "Not tried: no systemd runs for you: {said}"
    );
    runtime
}

/// A name that no other unit has.
fn name(what: &str) -> String {
    static NEXT: AtomicUsize = AtomicUsize::new(0);
    let next = NEXT.fetch_add(1, Ordering::SeqCst);
    format!("orchard-journey-{what}-{}-{next}", std::process::id())
}

/// One unit of the person's own systemd, which goes with this.
struct Unit(String);

impl Unit {
    /// Asks systemd about this unit only.
    fn ask(&self, args: &[&str]) -> (bool, String) {
        let done = Command::new("systemctl")
            .arg("--user")
            .args(args)
            .arg(format!("{}.service", self.0))
            .output()
            .unwrap();
        let said = [done.stdout, done.stderr].concat();
        let said = String::from_utf8_lossy(&said).trim().to_owned();
        (done.status.success(), said)
    }

    fn must(&self, args: &[&str]) {
        let (done, said) = self.ask(args);
        assert!(done, "systemctl {args:?}: {said}");
    }

    fn shows(&self, what: &str) -> String {
        self.ask(&["show", "--value", "--property", what]).1
    }
}

impl Drop for Unit {
    fn drop(&mut self) {
        // The first one also reaches what a failed case left in it.
        self.ask(&["kill", "--signal=KILL"]);
        self.ask(&["stop"]);
        self.ask(&["reset-failed"]);
    }
}

/// The lines of the real file that say how systemd starts and ends Orchard. The others name
/// folders of the owner.
fn lines_of_the_file() -> Vec<String> {
    let file = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../docs/orchard.service");
    let file = fs::read_to_string(file).unwrap();
    let other = [
        "Description",
        "WorkingDirectory",
        "Environment",
        "ExecStart",
        "SyslogIdentifier",
        "WantedBy",
    ];
    let lines = file.lines().filter(|line| {
        let name = line.split_once('=').map(|(name, _)| name);
        name.is_some_and(|name| !line.starts_with('#') && !other.contains(&name))
    });
    let lines: Vec<_> = lines.map(str::to_owned).collect();
    assert!(lines.iter().any(|line| line.starts_with("KillMode=")));
    lines
}

/// A project with a task, and Orchard as a service.
struct Service {
    host: Option<Orchard>,
    unit: Unit,
    task: String,
    /// Where the system lists every process of the service, whatever it calls itself.
    group: PathBuf,
    place: Place,
}

impl Service {
    fn new(what: &str, more: &[&str], variable: Option<(&str, &str)>) -> Self {
        let runtime = runtime();
        let place = Place::new();
        fs::write(place.path("leave.sh"), LEAVE).unwrap();
        let leave = place.path("leave.sh");
        let worker = WORKER.replace("LEAVE", leave.to_str().unwrap());
        place.script("implement", &worker);
        let unit = Unit(name(what));
        let mut lines = lines_of_the_file();
        lines.extend(more.iter().map(|&line| line.to_owned()));
        let log = place.path("service.log");
        for output in ["StandardOutput", "StandardError"] {
            lines.push(format!("{output}=append:{}", log.display()));
        }
        let lines = lines.iter().map(|line| line.replace('\'', r"'\''"));
        let lines: String = lines.map(|l| format!(" --property='{l}'")).collect();
        // The same as every journey gives Orchard, without a value because the starter has it.
        let mut gets = vec!["HOME", "PATH", "USER"];
        gets.extend(env::var_os("TMPDIR").map(|_| "TMPDIR"));
        gets.extend(variable.map(|(name, _)| name));
        let gets: String = gets.iter().map(|g| format!(" --setenv={g}")).collect();
        let script = format!(
            "export XDG_RUNTIME_DIR='{runtime}'\n\
             systemd-run --user --quiet --collect --unit={}{lines}{gets} '{}' \"$@\" || exit\n",
            unit.0,
            own(env!("CARGO_BIN_EXE_orchard")).display(),
        );
        let host = Self::read(&place, &script, 0, variable);
        let group = format!("/sys/fs/cgroup{}/cgroup.procs", unit.shows("ControlGroup"));
        let checks = json!([{ "name": "Slow", "command": ["sh", "-c", "sleep 6171"] }]);
        let project = host.add_project_with(&place, &checks);
        let task = host.add_task(&project, "Quiet hours");
        Self {
            host: Some(host),
            unit,
            task,
            group: group.into(),
            place,
        }
    }

    /// Signs in with the link that comes after `known` lines of what the service printed.
    fn read(place: &Place, script: &str, known: usize, variable: Option<(&str, &str)>) -> Orchard {
        let log = place.path("service.log");
        let starter = place.path("starter");
        let text = format!(
            "#!/bin/sh\n{script}exec tail -n +{} -F '{}'\n",
            known + 1,
            log.display()
        );
        write_program(&starter, &text);
        Orchard::start_build(&starter, place, variable)
    }

    fn host(&self) -> &Orchard {
        self.host.as_ref().unwrap()
    }

    fn printed(&self) -> Vec<String> {
        let log = fs::read_to_string(self.place.path("service.log")).unwrap();
        log.lines().map(str::to_owned).collect()
    }

    fn main(&self) -> String {
        self.unit.shows("MainPID")
    }

    /// `(process, command)` of all that runs in the service.
    fn runs(&self) -> Vec<(String, String)> {
        let ids = fs::read_to_string(&self.group).unwrap_or_default();
        let running = ids.lines().filter_map(|id| {
            let about = fs::read(format!("/proc/{id}/cmdline")).ok()?;
            let about = String::from_utf8_lossy(&about).replace('\0', " ");
            // One that has ended has none.
            (!about.is_empty()).then(|| (id.to_owned(), about))
        });
        running.collect()
    }

    fn has(&self, what: &str) -> bool {
        self.runs().iter().any(|(_, about)| about.contains(what))
    }

    /// A worker, what it left and a check run. All of them, and Orchard itself.
    fn at_work(&self) -> Vec<(String, String)> {
        self.host().start_phase(&self.task, BUILD);
        wait_for("all of it runs", LONG, || {
            let all = [" stand-in ", " guard ", "left-behind", "sleep 6171"];
            all.iter().all(|what| self.has(what))
        });
        // What the check started also has to be noted by its leash.
        sleep(Duration::from_secs(1));
        self.runs()
    }

    fn crash(&self) {
        let only = "--kill-whom=main";
        self.unit.must(&["kill", only, "--signal=KILL"]);
    }

    fn left_of(&self, before: &[(String, String)]) -> Vec<(String, String)> {
        let mut now = self.runs();
        now.retain(|one| before.contains(one));
        now
    }

    /// How long it took until nothing of `before` was left.
    fn until_gone(&self, before: &[(String, String)], limit: Duration) -> Duration {
        let began = Instant::now();
        loop {
            let left = self.left_of(before);
            if left.is_empty() {
                return began.elapsed();
            }
            assert!(began.elapsed() < limit, "still there: {left:#?}");
            sleep(Duration::from_millis(20));
        }
    }

    /// systemd started another Orchard, and the owner signs in there.
    fn again(&mut self, old: &str, known: usize) {
        self.host = None;
        let new = || {
            let printed = self.printed();
            let link = |line: &String| line.starts_with("Sign in: ");
            self.main() != old && printed[known..].iter().any(link)
        };
        wait_for("it starts again", LONG, new);
        self.host = Some(Self::read(&self.place, "", known, None));
    }

    /// The next worker starts, and ends its phase. The check of its save has no end.
    fn next_worker_finishes(&self) {
        let host = self.host();
        host.until_status(&self.task, BUILD, "stopped");
        host.resume(&self.task, BUILD);
        host.until_status(&self.task, BUILD, "result");
    }

    fn stopped(self) {
        self.unit.must(&["stop"]);
        self.nothing_left(Duration::from_secs(1));
    }

    fn nothing_left(&self, limit: Duration) {
        let all = || self.runs().is_empty() && self.place.processes(&[]).is_empty();
        // What only reads the log is of this test.
        let began = Instant::now();
        while !all() && began.elapsed() < limit {
            sleep(Duration::from_millis(20));
        }
        assert_eq!(self.runs(), vec![]);
    }
}

/// A case that failed says how Orchard ended, before what is left of the service goes. Which process
/// systemd has now, or that it has none, fits the kernel, a crash and a clean end alike.
impl Drop for Service {
    fn drop(&mut self) {
        if std::thread::panicking() {
            println!("{}", self.how_it_went());
        }
    }
}

impl Service {
    /// It never fails itself, or the first failure would be lost.
    fn how_it_went(&self) -> String {
        let unit = format!("{}.service", self.unit.0);
        // One that it has forgotten is `not-found`, and then the rest here says nothing.
        let shows = "--property=LoadState,ActiveState,SubState,Result,MainPID,ExecMainPID,ExecMainCode,\
            ExecMainStatus,NRestarts,OOMPolicy";
        let (state, no_state) = says("systemctl", &["--user", "show", shows, &unit]);
        let of_unit = format!("--user-unit={unit}");
        let time = "--output=short-precise";
        let (systemd, no_systemd) =
            says("journalctl", &["--no-pager", "--lines=60", time, &of_unit]);
        let (kernel, no_kernel) = says("journalctl", &["--no-pager", "--dmesg", time]);
        let kernel = of_the_kernel(&kernel, &unit);
        let events = read(&self.group.with_file_name("memory.events"));
        let printed = read(&self.place.path("service.log"));
        // Who has its link can sign in.
        let printed = printed.lines().filter(|line| !line.contains("Sign in: "));
        let printed: Vec<_> = printed.collect();
        let printed = printed[printed.len().saturating_sub(40)..].join("\n");
        let runs = self.runs();
        format!(
            "== The service, as systemd has it now\n{no_state}{state}\n\
             == What systemd did\n{no_systemd}{systemd}\n\
             == Its memory\n{events}\n== Whom the kernel ended\n{no_kernel}{kernel}\n\
             == What Orchard printed last\n{printed}\n== What runs there now\n{runs:#?}"
        )
    }
}

fn read(file: &Path) -> String {
    fs::read_to_string(file).unwrap_or_else(|why| why.to_string())
}

/// What it answers, and apart from that why it cannot. A person who may not read the journal of the
/// system would otherwise look like one whose kernel ended nobody.
fn says(program: &str, args: &[&str]) -> (String, String) {
    let text = |said: Vec<u8>| String::from_utf8_lossy(&said).into_owned();
    match Command::new(program).args(args).output() {
        Ok(done) => (text(done.stdout), text(done.stderr)),
        Err(why) => (String::new(), format!("{program}: {why}\n")),
    }
}

/// Its line that names the service, and the next one with the process. Others can be about
/// something of the owner, so of those it only says how many there are.
fn of_the_kernel(said: &str, unit: &str) -> String {
    let mut about = vec![];
    let mut is_next = false;
    for line in said.lines() {
        let is_about = line.contains("oom-kill:") && line.contains(unit);
        if is_about || is_next && line.contains("Killed process") {
            about.push(line);
        }
        is_next = is_about;
    }
    match about.is_empty() {
        true => format!("None of {} lines is about it", said.lines().count()),
        false => about.join("\n"),
    }
}

/// A program that the owner starts while a worker runs, such as another terminal.
fn of_the_owner() -> Unit {
    let unit = Unit(name("of-the-owner"));
    let started = Command::new("systemd-run")
        .args(["--user", "--quiet", "--collect", "--unit", &unit.0])
        .args(["sleep", "600"])
        .status();
    assert!(started.unwrap().success());
    unit
}

#[test]
#[ignore = "makes units of your own systemd"]
fn after_a_crash_nothing_is_left_and_the_next_worker_starts() {
    let mut service = Service::new("crash", &[], None);
    let before = service.at_work();
    let owner = of_the_owner();
    let (old, known) = (service.main(), service.printed().len());
    service
        .unit
        .must(&["kill", "--kill-whom=main", "--signal=KILL"]);
    let took = service.until_gone(&before, GONE);
    println!("After the crash all of it was gone within {took:?}");
    service.again(&old, known);
    service.next_worker_finishes();
    assert_eq!(owner.shows("ActiveState"), "active");
    service.stopped();
}

#[test]
#[ignore = "makes units of your own systemd"]
fn a_normal_stop_leaves_nothing() {
    let service = Service::new("stop", &[], None);
    let before = service.at_work();
    let began = Instant::now();
    service.unit.must(&["stop"]);
    println!("The stop took {:?}", began.elapsed());
    assert_eq!(service.left_of(&before), vec![]);
    service.nothing_left(Duration::ZERO);
}

#[test]
#[ignore = "makes units of your own systemd"]
fn a_restart_leaves_nothing_and_the_next_worker_starts() {
    let mut service = Service::new("restart", &[], None);
    let before = service.at_work();
    let owner = of_the_owner();
    let (old, known) = (service.main(), service.printed().len());
    service.unit.must(&["restart"]);
    assert_eq!(service.left_of(&before), vec![]);
    service.again(&old, known);
    // Orchard itself ended the worker, before systemd asked anyone else.
    let host = service.host();
    let said = host.log_text(phase(&host.task(&service.task), BUILD));
    assert!(said.contains("because Orchard was closed"), "{said}");
    service.next_worker_finishes();
    assert_eq!(owner.shows("ActiveState"), "active");
    service.stopped();
}

/// A worker takes all the memory that the service may have.
const MEMORY: &[&str] = &["MemoryMax=300M", "MemorySwapMax=0"];
const EATS: &str = "call take_messages {}\nappend quiet.txt x\n\
    call save_progress {\"note\": \"Quiet\"}\nrun sh LEAVE\nignore-signals\n\
    wait 3\nrun tail /dev/zero\nhang\n";

/// The one whose command begins with `what`, or has it as a word of its own. What a check runs is
/// also in the commands of its leash and of its sandbox, so that one has to begin with it.
fn process_of<'a>(all: &'a [(String, String)], what: &str) -> &'a str {
    let is = |about: &str| about.starts_with(what) || what.starts_with(' ') && about.contains(what);
    let mut its = all.iter().filter(|(_, about)| is(about));
    &its.next()
        .unwrap_or_else(|| panic!("no{what}in {all:#?}"))
        .0
}

fn sooner(process: &str) -> String {
    format!("/proc/{process}/oom_score_adj")
}

/// The higher, the sooner the kernel ends it.
fn ends_sooner(process: &str) -> i32 {
    let score = fs::read_to_string(sooner(process)).unwrap();
    score.trim().parse().unwrap()
}

/// How often the kernel ended something of the service for its memory.
fn ended_for_memory(service: &Service) -> usize {
    let events = service.group.with_file_name("memory.events");
    let events = fs::read_to_string(events).unwrap_or_default();
    let count = events.lines().find_map(|l| l.strip_prefix("oom_kill "));
    count.map_or(0, |count| count.parse().unwrap())
}

#[test]
#[ignore = "makes units of your own systemd"]
fn a_worker_without_memory_does_not_end_orchard() {
    let service = Service::new("memory", MEMORY, None);
    let leave = service.place.path("leave.sh");
    let eats = EATS.replace("LEAVE", leave.to_str().unwrap());
    service.place.script("implement", &eats);
    let before = service.at_work();
    let main = service.main();
    // The kernel sometimes ends a second one before it has the memory of the first. That may not be
    // Orchard either, so what it would end sooner has to be all that a worker or a check started.
    let its = [" stand-in ", " left-behind ", "sleep 6171 "].map(|what| process_of(&before, what));
    for process in its {
        assert!(ends_sooner(process) > ends_sooner(&main), "{before:#?}");
    }
    // Without these nobody would end what is left of it.
    for of_orchard in [" guard ", " leash around "] {
        let own = process_of(&before, of_orchard);
        assert_eq!(ends_sooner(own), ends_sooner(&main), "{of_orchard}");
    }
    let ended = || ended_for_memory(&service) > 0;
    wait_for("the kernel ends something", LONG, ended);
    sleep(Duration::from_secs(2));
    assert_eq!(service.main(), main);
    assert_eq!(service.unit.shows("ActiveState"), "active");
    service.host().task(&service.task);
    service.unit.must(&["stop"]);
    assert_eq!(service.left_of(&before), vec![]);
    service.nothing_left(Duration::ZERO);
}

#[test]
#[ignore = "makes units of your own systemd"]
fn when_the_kernel_picks_orchard_nothing_is_left() {
    let mut service = Service::new("memory-of-orchard", MEMORY, None);
    let leave = service.place.path("leave.sh");
    let eats = EATS.replace("LEAVE", leave.to_str().unwrap());
    let second = WORKER.split_once("== run 2").unwrap().1;
    let script = format!("{eats}== run 2{second}");
    service.place.script("implement", &script);
    let before = service.at_work();
    let owner = of_the_owner();
    let (old, known) = (service.main(), service.printed().len());
    // The kernel takes this one first, whoever needs the memory. For that the worker has to lose what
    // else would make it the first.
    let worker = process_of(&before, " stand-in ");
    let same = ends_sooner(&old).to_string();
    fs::write(sooner(worker), same).unwrap();
    fs::write(sooner(&old), "1000").unwrap();
    wait_for("the kernel ends Orchard", LONG, || service.main() != old);
    assert!(ended_for_memory(&service) > 0);
    service.until_gone(&before, GONE);
    service.again(&old, known);
    service.next_worker_finishes();
    assert_eq!(owner.shows("ActiveState"), "active");
    service.stopped();
}

/// At each point of a start, from the copy to the running agent. Orchard cannot get further there,
/// so it ends without waiting for that work.
#[test]
#[ignore = "makes units of your own systemd"]
fn a_stop_while_a_worker_starts_leaves_nothing() {
    std::thread::scope(|all| {
        for point in ["copied", "guard waits", "process recorded", "agent runs"] {
            all.spawn(move || {
                let what = format!("start-{}", point.replace(' ', "-"));
                let hold = tempfile::tempdir().unwrap();
                let file = hold.path().join("hold");
                fs::write(&file, "").unwrap();
                let at = format!("{point}={}", file.display());
                let held = Some(("ORCHARD_HOLD_AT", at.as_str()));
                let service = Service::new(&what, &[], held);
                service.host().start_phase(&service.task, BUILD);
                let here = hold.path().join("hold.here");
                wait_for(point, LONG, || here.exists());
                let began = Instant::now();
                service.unit.must(&["stop"]);
                println!("{point}: the stop took {:?}", began.elapsed());
                service.nothing_left(GONE);
            });
        }
    });
}

/// Git belongs to no worker and has no guard. Here it hangs, as with a disk that does not answer.
fn while_git_hangs(what: &str, end: impl Fn(&Service)) {
    let service = Service::new(what, &[], None);
    let hang = service.place.path("git-hangs");
    let line = format!("[ -e '{}' ] && exec sleep 6172", hang.display());
    service.place.before_git(&line);
    fs::write(&hang, "").unwrap();
    let host = service.host();
    let (path, body) = start(&host.task(&service.task), BUILD);
    std::thread::scope(|all| {
        // Whether it gets an answer is not the question here.
        all.spawn(|| host.try_tap(&path, &body));
        wait_for("git hangs", LONG, || service.has("sleep 6172"));
        fs::remove_file(&hang).unwrap();
        let before = service.runs();
        end(&service);
        service.until_gone(&before, GONE);
    });
}

#[test]
#[ignore = "makes units of your own systemd"]
fn a_stop_ends_a_git_that_hangs() {
    while_git_hangs("git-stop", |service| service.unit.must(&["stop"]));
}

#[test]
#[ignore = "makes units of your own systemd"]
fn after_a_crash_no_git_hangs() {
    while_git_hangs("git-crash", Service::crash);
}

/// Nobody is left who knows what the worker started. Then systemd ends it by force, before
/// Orchard starts again.
#[test]
#[ignore = "makes units of your own systemd"]
fn nothing_is_left_if_the_guard_goes_with_orchard() {
    let mut service = Service::new("guard", &[], None);
    let before = service.at_work();
    let (old, known) = (service.main(), service.printed().len());
    let mut guard = before.iter().filter(|(_, about)| about.contains(" guard "));
    let guard = &guard.next().unwrap().0;
    // Otherwise Orchard sees the end of the guard and acts.
    send(&old, "-STOP");
    send(guard, "-KILL");
    service.crash();
    println!("Without a guard: {:?}", service.until_gone(&before, LONG));
    service.again(&old, known);
    service.next_worker_finishes();
    service.stopped();
}
