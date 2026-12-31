// Guards room, data: a program that hides ends with its run, and what the owner started lives on
//! What hides from an agent's guard on a Mac. Each program here writes down its own number and
//! ends by itself, so a test that fails leaves nothing for long.

use orchard_runner::{Claude, Traces, remove_short_way, stop_hidden};

use super::{common::protection, *};

/// Detaches twice, into a session of its own. `also` is Perl for what else it does before it becomes
/// the program.
fn hide(name: &str, also: &str, program: &str) -> String {
    format!(
        "perl -MPOSIX -e 'exit if fork; setsid; exit if fork; open F, \">\", \"{name}.new\"; \
         print F $$; close F; rename \"{name}.new\", \"{name}\"; {also}; exec {program}' \
         >/dev/null 2>&1 </dev/null"
    )
}

const APPLES: &str = r#""/bin/sleep", "30""#;

/// What Perl does before it becomes a program of Apple's that has to hide its mark.
fn hides_its_mark() -> &'static str {
    if protection::is_off() {
        "%ENV = ()"
    } else {
        ""
    }
}

/// The run's own folder for temporary files. `ps` and `lsof` have their own way to write such a letter.
const SCRATCH: &str = "scratch of André";
const SAYS: &str = r#"echo '{"kind":"said","text":"ready"}'"#;
const FINISHED: &str = r#"echo '{"kind":"finished","text":""}'"#;

fn other() -> String {
    format!(
        r#""{}", "-e", "setTimeout(() => {{}}, 30000)""#,
        node().display()
    )
}

impl Drop for Stage {
    fn drop(&mut self) {
        let _ = remove_short_way(&self.path("scratch"));
    }
}

impl Stage {
    /// Its own folder for temporary files is the mark.
    fn marked(&self, script: &str) -> (StandIn, Launch) {
        let (adapter, mut launch) = self.prepare("");
        fs::create_dir_all(self.path(SCRATCH)).unwrap();
        let scratch = self.path(SCRATCH).to_str().unwrap().to_owned();
        launch.env.retain(|(name, _)| name != "TMPDIR");
        launch.env.push(("TMPDIR".into(), scratch));
        launch.program = "/bin/sh".into();
        launch.args = vec!["-c".into(), script.into()];
        (adapter, launch)
    }

    // The file appears before exec, while ps can still see Perl or the shell.
    fn running(&self, name: &str, program: &str) -> u32 {
        let id = self.number(name);
        wait_for(&format!("{name} becomes {program}"), || is(id, program));
        id
    }

    fn number(&self, name: &str) -> u32 {
        let file = self.path("work").join(name);
        wait_for("it hides", || file.exists());
        fs::read_to_string(file).unwrap().trim().parse().unwrap()
    }
}

fn lives(id: u32) -> bool {
    let id = id.to_string();
    let output = Command::new("/bin/ps")
        .args(["-p", &id, "-o", "stat="])
        .output();
    let state = String::from_utf8(output.unwrap().stdout).unwrap();
    !state.trim().is_empty() && !state.starts_with('Z')
}

/// Only for a number that such a program wrote down itself.
fn end(id: u32) {
    signal(id, "-TERM");
}

fn signal(id: u32, which: &str) {
    let id = id.to_string();
    let status = Command::new("/bin/kill").args([which, &id]).status();
    assert!(status.unwrap().success());
}

#[test]
fn what_surely_belongs_to_a_run_ends_with_it_and_the_rest_is_only_named() {
    let stage = Stage::new();
    // The owner opened something in that folder before.
    fs::create_dir_all(stage.path("work")).unwrap();
    let opens = Command::new("/bin/sh")
        .args(["-c", &hide("owners", "", APPLES)])
        .current_dir(stage.path("work"))
        .status();
    assert!(opens.unwrap().success());
    let owners = stage.running("owners", "sleep");
    // The system tells a start only to the second.
    sleep(SECOND + SECOND / 10);
    for finishes in [false, true] {
        let script = [
            // Only a group of its own, and no parent.
            "set -m; (sh -c 'echo $$ > group.new; mv group.new group; exec /bin/sleep 30' &); set +m",
            &hide("marked", "chdir \"/\"", &other()),
            &hide("near", hides_its_mark(), APPLES),
            &hide("away", "chdir \"/\"; %ENV = ()", APPLES),
            SAYS,
            "while [ ! -f go ]; do sleep 0.05; done",
            FINISHED,
        ];
        let (adapter, launch) = stage.marked(&script.join("\n"));
        let waiting = Waiting::start(&guard(), &stage.path("guard")).unwrap();
        let (run, events) = waiting.go(&launch, adapter.reader()).unwrap();
        until(&events, "ready");
        let ids = [
            stage.running("group", "sleep"),
            stage.running("marked", "node"),
            stage.running("near", "sleep"),
            stage.running("away", "sleep"),
        ];
        if finishes {
            fs::write(stage.path("work/go"), "").unwrap();
        } else {
            run.stop(SECOND);
        }
        let (lines, ended) = rest(&events);
        let alive = ids.map(lives);
        ids[2..].iter().copied().for_each(end);
        assert_eq!(alive, [false, false, true, true], "{finishes}");
        // It found nothing more that surely belongs to the run.
        assert!(ended.stopped.confirmed, "{:?}", ended.stopped);
        let said: Vec<_> = lines
            .iter()
            .filter(|(_, text)| text.contains("Orchard did not end them"))
            .collect();
        let near = format!("from this run: sleep ({}). They began", ids[2]);
        assert!(said.len() == 1 && said[0].1.contains(&near), "{lines:?}");
        for name in ["group", "marked", "near", "away"] {
            fs::remove_file(stage.path("work").join(name)).unwrap();
        }
    }
    let is_there = lives(owners);
    end(owners);
    assert!(is_there, "the owner's own ended");
}

/// What Claude Code gives its commands, played by the script. The others are not of this run, whatever
/// their folder looks like.
#[test]
fn what_a_command_of_claude_code_left_ends_with_its_run_and_nobody_elses() {
    // As long as a data folder is, wherever this runs.
    let name = "too-long-for-claude-code-as-in-the-data-folder-";
    let dir = tempfile::Builder::new().prefix(name).tempdir().unwrap();
    let stage = Stage { dir };
    let (adapter, launch) = stage.prepare("");
    let scratch = stage.path("scratch").display().to_string();
    // The short way, as the adapter gives it.
    let claude = Claude {
        program: "/usr/bin/true".into(),
        by_use: None,
    };
    let given = claude.prepare(&stage.assignment(1)).unwrap().env;
    let is_named = |(name, _): &(String, String)| name == "CLAUDE_CODE_TMPDIR";
    let short = given.into_iter().find(is_named).unwrap().1;
    assert_ne!(short, scratch);
    let me = rustix::process::getuid().as_raw();
    let with = |name: &str, temporary: &str| {
        // The system has a name like this for its own, and what comes behind is not read.
        let first = match name {
            "cut short" => {
                "delete @ENV{\"TMPDIR\", \"CLAUDE_CODE_TMPDIR\"}; $ENV{main_stack} = 1; "
            }
            _ => "",
        };
        let env = format!(
            "chdir \"/\"; {first}$ENV{{TMPDIR}} = \"{temporary}\"; \
             $ENV{{CLAUDE_CODE_TMPDIR}} = \"{temporary}\""
        );
        // An empty argument moves no variable, and one like the mark is none.
        let more = match name {
            "short, empty" => r#", ("") x 999"#.into(),
            "in both" => format!(r#", "TMPDIR={temporary}", """#),
            "argument" => format!(r#", "TMPDIR={scratch}", """#),
            _ => String::new(),
        };
        hide(name, &env, &(other() + &more))
    };
    let its = [
        ("short", format!("{short}/claude-{me}")),
        ("long", format!("{scratch}/claude-{me}")),
        ("short, empty", format!("{short}/claude-{me}")),
        ("in both", format!("{short}/claude-{me}")),
    ];
    let others = [
        ("next run", format!("{scratch}0/claude-{me}")),
        ("next way", format!("{short}0/claude-{me}")),
        ("session", format!("/tmp/claude-{me}")),
        ("other user", format!("{short}/claude-{}", me + 1)),
        // For `ps` these look like the run's own, so they are named.
        ("spaces", format!("{short}/claude-{me}  ")),
        ("like the next", format!("{scratch} B=2")),
        ("inside", format!("/tmp TMPDIR={scratch}")),
        ("argument", format!("/tmp TMPDIR={scratch}")),
        ("cut short", scratch.clone()),
    ];
    for finishes in [false, true] {
        let mut script: Vec<_> = its.iter().map(|(name, at)| with(name, at)).collect();
        script.push(SAYS.into());
        script.push("while [ ! -f go ]; do sleep 0.05; done".into());
        // More than its log can hold. What Orchard found is in there all the same.
        let long = "a word ".repeat(550);
        let flood = format!(r#"yes '{{"kind":"said","text":"{long}"}}' | head -n 1200"#);
        script.push(flood);
        script.push(FINISHED.into());
        let launch = Launch {
            program: "/bin/sh".into(),
            args: vec!["-c".into(), script.join("\n")],
            ..launch.clone()
        };
        let waiting = Waiting::start(&guard(), &stage.path("guard")).unwrap();
        let (run, events) = waiting.go(&launch, adapter.reader()).unwrap();
        until(&events, "ready");
        for (name, _) in &its {
            stage.running(name, "node");
        }
        for (name, at) in &others {
            let begins = Command::new("/bin/sh")
                .args(["-c", &with(name, at)])
                .current_dir(stage.path("work"))
                .status();
            assert!(begins.unwrap().success());
            stage.running(name, "node");
        }
        match finishes {
            true => fs::write(stage.path("work/go"), "").unwrap(),
            false => drop(run.stop(SECOND)),
        }
        let (lines, ended) = rest(&events);
        let live = |all: &[(&str, String)]| -> Vec<bool> {
            let ids = all.iter().map(|(name, _)| stage.number(name));
            ids.map(lives).collect()
        };
        let (its_live, others_live) = (live(&its), live(&others));
        let said: Vec<_> = lines.iter().map(|(_, text)| &**text).collect();
        let is_full = said
            .iter()
            .any(|text| text.contains("more than its log can hold"));
        assert_eq!(is_full, finishes);
        let named = others.iter().map(|(name, _)| {
            let one = format!("node ({})", stage.number(name));
            said.iter().any(|text| text.contains(&one))
        });
        let named: Vec<_> = named.collect();
        for (name, _) in &others {
            end(stage.number(name));
        }
        assert_eq!(its_live, [false; 4], "{finishes}");
        assert_eq!(
            named,
            [[false; 4].as_slice(), &[true; 5]].concat(),
            "{:?}",
            said.last()
        );
        assert_eq!(others_live, [true; 9], "{finishes}");
        assert!(ended.stopped.confirmed, "{:?}", ended.stopped);
        for (name, _) in its.iter().chain(&others) {
            fs::remove_file(stage.path("work").join(name)).unwrap();
        }
    }
}

/// `ps` shows its folder like the run's, and the system does not. Once `flip` is there it becomes a
/// program of Apple's, and then nothing shows it any more.
const CHANGES: &str = r#"const { existsSync } = require("node:fs");
setInterval(() => existsSync("flip") && process.execve("/bin/sleep", ["sleep", "30"], {}), 5);
setTimeout(() => process.exit(), 30000);"#;

impl Stage {
    /// Runs this text in Node, not in the run's folder.
    fn plays(&self, name: &str, env: &str, text: &str) -> String {
        let at = self.path("dir of its own");
        fs::create_dir_all(&at).unwrap();
        fs::write(at.join(name), text).unwrap();
        let also = format!("chdir \"{}\"; {env}", at.display());
        hide(name, &also, &format!(r#""{}", "{name}""#, node().display()))
    }

    fn changes(&self) -> String {
        let env = format!(
            "delete $ENV{{TMPDIR}}; $ENV{{main_stack}} = 1; $ENV{{TMPDIR}} = \"{}\"",
            self.path(SCRATCH).display()
        );
        self.plays("changes", &env, CHANGES)
    }
}

/// The name of the program that it is now.
fn is(id: u32, name: &str) -> bool {
    let output = Command::new("/bin/ps")
        .args(["-p", &id.to_string(), "-o", "comm="])
        .output();
    let said = String::from_utf8(output.unwrap().stdout).unwrap();
    Path::new(said.trim()).ends_with(name)
}

/// One look sees two programs. While the first one ends, the other one hides what it showed.
#[test]
fn what_an_earlier_look_saw_is_still_named() {
    let stage = Stage::new();
    let ends_late = r#"process.on("SIGTERM", () => {
        require("node:fs").writeFileSync("flip", "");
        setTimeout(() => process.exit(), 700);
    });
    setTimeout(() => {}, 30000);"#;
    let script = [
        &stage.changes(),
        &stage.plays("marked", "", ends_late),
        SAYS,
        "sleep 60",
    ];
    let (adapter, launch) = stage.marked(&script.join("\n"));
    let waiting = Waiting::start(&guard(), &stage.path("guard")).unwrap();
    let (run, events) = waiting.go(&launch, adapter.reader()).unwrap();
    until(&events, "ready");
    let ids = ["marked", "changes"].map(|name| stage.number(name));
    wait_for("both are what they become", || {
        ids.iter().all(|id| is(*id, "node"))
    });
    run.stop(SECOND);
    let (lines, ended) = rest(&events);
    let (alive, changed) = (ids.map(lives), is(ids[1], "sleep"));
    end(ids[1]);
    assert_eq!((alive, changed), ([false, true], true));
    assert!(ended.stopped.confirmed, "{:?}", ended.stopped);
    let named = format!("from this run: sleep ({}). They began", ids[1]);
    assert!(
        lines.iter().any(|(_, text)| text.contains(&named)),
        "{lines:?}"
    );
}

/// When Orchard asks a marked child to end, it stays until its unmarked parent has another ready.
/// Only the next look can find that sibling. The timeouts only clean up after a failed test.
const STARTS: &str = r#"const { fork } = require("node:child_process");
const { writeFileSync } = require("node:fs");
setTimeout(() => process.exit(), 30000);
if (process.send) {
    process.on("SIGTERM", () => process.connected ? process.send("next") : process.exit());
    process.once("message", () => process.exit());
    process.send("ready");
} else {
    function start(previous) {
        const child = fork(__filename, [], {
            cwd: "/", detached: true, stdio: "ignore",
            env: { ...process.env, TMPDIR: process.env.scratch }
        });
        child.once("message", () => {
            child.once("message", () => start(child));
            if (previous) previous.send("end");
            else writeFileSync("ready", "");
        });
    }
    start();
}"#;

/// Two tries run out of looks. The third one no longer sees what the first two saw.
#[test]
fn what_may_be_left_is_named_also_if_something_still_runs() {
    let stage = Stage::new();
    let its = stage.path("dir of its own");
    let script = [
        &stage.changes(),
        &stage.plays("starts", "$ENV{scratch} = delete $ENV{TMPDIR}", STARTS),
        SAYS,
        "sleep 60",
    ];
    let (adapter, launch) = stage.marked(&script.join("\n"));
    let waiting = Waiting::start(&guard(), &stage.path("guard")).unwrap();
    let (run, events) = waiting.go(&launch, adapter.reader()).unwrap();
    let recorded = run.recorded().clone();
    until(&events, "ready");
    let ids = ["starts", "changes"].map(|name| stage.number(name));
    wait_for("the first marked child and the other program", || {
        its.join("ready").exists() && is(ids[1], "node")
    });
    run.stop(SECOND);
    let (lines, ended) = rest(&events);
    // As the Host tries again.
    let traces = Traces {
        folder: stage.path("work"),
        scratch: Some(stage.path(SCRATCH)),
    };
    let mut unsure = vec![];
    let first = stop_hidden(&recorded, &traces, &mut unsure);
    fs::write(its.join("flip"), "").unwrap();
    end(ids[0]);
    wait_for(
        &format!("it changes, and nothing new comes: {lines:?} {ended:?} {first:?}"),
        || is(ids[1], "sleep") && !lives(ids[0]),
    );
    // One of an earlier try that has ended meanwhile is not named.
    unsure.push(Seen {
        id: ids[0],
        started: recorded.started.clone(),
    });
    let second = stop_hidden(&recorded, &traces, &mut unsure);
    let report = format!("{lines:?} {ended:?} first {first:?} second {second:?}");
    assert!(lives(ids[1]), "{report}");
    end(ids[1]);
    assert!(!ended.stopped.confirmed, "{report}");
    let its_name = |name: &str| format!("from this run: {name} ({}). They began", ids[1]);
    assert!(
        lines
            .iter()
            .any(|(_, text)| text.contains(&its_name("node"))),
        "{report}"
    );
    assert!(first.0.is_ok_and(|stop| !stop.confirmed), "{report}");
    assert!(
        first.1.is_some_and(|line| line.contains(&its_name("node"))),
        "{report}"
    );
    assert!(second.0.is_ok_and(|stop| stop.confirmed), "{report}");
    assert!(
        second
            .1
            .is_some_and(|line| line.contains(&its_name("sleep"))),
        "{report}"
    );
}

/// The guard ends what is in its session. The rest is for the next Host.
#[test]
fn a_host_that_started_again_finds_what_hides_too() {
    let stage = Stage::new();
    let script = [
        &hide("marked", "chdir \"/\"", &other()),
        &hide("near", hides_its_mark(), APPLES),
        "sleep 60",
    ];
    let (_, launch) = stage.marked(&script.join("\n"));
    let mut host = Host::start("run", &launch, &stage.path("record"));
    let (marked, near) = (
        stage.running("marked", "node"),
        stage.running("near", "sleep"),
    );
    host.kill();
    let record = stage.path("record.guard");
    wait_for("the guard ends", || {
        stop_guarded(&host.recorded, &record, &[], SECOND).is_ok_and(|stopped| stopped.confirmed)
    });
    assert!(lives(marked));
    // The system knows the folder by another name, as `/tmp` is `/private/tmp`.
    std::os::unix::fs::symlink(stage.path("work"), stage.path("link")).unwrap();
    let traces = Traces {
        folder: stage.path("link"),
        scratch: Some(stage.path(SCRATCH)),
    };
    let (stopped, said) = stop_hidden(&host.recorded, &traces, &mut vec![]);
    let stopped = stopped.unwrap();
    let alive = [marked, near].map(lives);
    end(near);
    assert_eq!(alive, [false, true]);
    assert!(stopped.confirmed, "{stopped:?}");
    assert!(said.unwrap().contains(&format!("sleep ({near})")));
}

/// A shell of the owner's that was in the folder keeps it in these variables, and tells everything
/// that it starts.
#[test]
fn what_the_owner_started_from_the_folder_for_temporary_files_lives_on() {
    let stage = Stage::new();
    let script = [&hide("marked", "chdir \"/\"", &other()), SAYS, "sleep 60"];
    let (adapter, launch) = stage.marked(&script.join("\n"));
    let waiting = Waiting::start(&guard(), &stage.path("guard")).unwrap();
    let (run, events) = waiting.go(&launch, adapter.reader()).unwrap();
    until(&events, "ready");
    // Another title at each look.
    let titles = r#"chdir "/"; $end = time + 30; while (time < $end) { $0 = "title " . $n++;
        select undef, undef, undef, 0.001 } exit"#;
    let shell = [
        "export PWD OLDPWD; unset TMPDIR",
        &format!("cd '{}'", stage.path(SCRATCH).display()),
        &hide("../work/in", "chdir \"/\"", &other()),
        "cd ../work",
        &hide("was", "chdir \"/\"", &other()),
        &hide("busy", titles, APPLES),
    ];
    let opens = Command::new("/bin/sh")
        .args(["-c", &shell.join("\n")])
        .status();
    assert!(opens.unwrap().success());
    let [marked, inside, was] = ["marked", "in", "was"].map(|name| stage.running(name, "node"));
    let ids = [marked, inside, was, stage.number("busy")];
    let has = |id: u32, variable: &str| {
        let output = Command::new("/bin/ps")
            .args(["-E", "-ww", "-o", "command=", "-p", &id.to_string()])
            .env("LC_ALL", "en_US.UTF-8")
            .output();
        let entry = format!(" {variable}={} ", stage.path(SCRATCH).display());
        let said = String::from_utf8_lossy(&output.unwrap().stdout).into_owned();
        (said.trim_end().to_owned() + " ").contains(&entry)
    };
    wait_for("each has only its own", || {
        has(ids[0], "TMPDIR") && has(ids[1], "PWD") && has(ids[2], "OLDPWD")
    });
    let title = || {
        let command = ["-o", "command=", "-p", &ids[3].to_string()];
        Command::new("/bin/ps")
            .args(command)
            .output()
            .unwrap()
            .stdout
    };
    wait_for("it changes its title", || title() != title());
    run.stop(SECOND);
    let (_, ended) = rest(&events);
    let alive = ids.map(lives);
    ids[1..].iter().copied().for_each(end);
    assert_eq!(alive, [false, true, true, true]);
    assert!(ended.stopped.confirmed, "{:?}", ended.stopped);
}

/// Nothing holds the number of a dead guard for this Host. So what is in its session can be of a
/// later program.
#[test]
fn what_is_left_in_the_session_of_a_dead_guard_is_only_named() {
    let stage = Stage::new();
    let bare = if protection::is_off() { "env -i" } else { "" };
    let group = format!(
        "set -m; (cd /; sh -c 'echo $$ > \"$0\"; exec {bare} /bin/sleep 30' \"$OLDPWD/group\" &); set +m"
    );
    let script = [group.as_str(), "echo $$ > agent", "exec sleep 60"];
    let (_, launch) = stage.marked(&script.join("\n"));
    let mut host = Host::start("run", &launch, &stage.path("record"));
    wait_for("both have a number", || {
        ["group", "agent"].iter().all(|name| {
            let text = fs::read_to_string(stage.path("work").join(name));
            text.is_ok_and(|text| text.ends_with('\n'))
        })
    });
    let (group, agent) = (
        stage.running("group", "sleep"),
        stage.running("agent", "sleep"),
    );
    // It stands still, so that it does not notice that the Host died before it dies too.
    let guard = host.recorded.group;
    signal(guard, "-STOP");
    host.kill();
    signal(guard, "-KILL");
    signal(agent, "-KILL");
    let record = stage.path("record.guard");
    wait_for("the guard is gone", || {
        stop_guarded(&host.recorded, &record, &[], SECOND).is_ok_and(|stopped| stopped.confirmed)
    });
    let traces = Traces {
        folder: stage.path("work"),
        scratch: Some(stage.path(SCRATCH)),
    };
    let (stopped, said) = stop_hidden(&host.recorded, &traces, &mut vec![]);
    let stopped = stopped.unwrap();
    let is_there = lives(group);
    end(group);
    assert!(is_there, "nobody knew whose it is");
    assert!(stopped.confirmed, "{stopped:?}");
    let said = said.unwrap();
    assert!(said.contains(&format!(": sleep ({group}). They")), "{said}");
}
