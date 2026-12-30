// Guards room, data: a program that hides ends with its run, and what the owner started lives on
//! What hides from an agent's guard on a Mac. Each program here writes down its own number and
//! ends by itself, so a test that fails leaves nothing for long.

use orchard_runner::{Traces, stop_hidden};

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
    let owners = stage.number("owners");
    // The system tells a start only to the second.
    sleep(SECOND + SECOND / 10);
    for finishes in [false, true] {
        let script = [
            // Only a group of its own, and no parent.
            "set -m; (sh -c 'echo $$ > group.new; mv group.new group; exec /bin/sleep 30' &); set +m",
            &hide("marked", "chdir \"/\"", &other()),
            &hide("near", hides_its_mark(), APPLES),
            &hide("away", "chdir \"/\"; %ENV = ()", APPLES),
            "while [ ! -f group ]; do sleep 0.05; done",
            if finishes { FINISHED } else { SAYS },
            if finishes { "" } else { "sleep 60" },
        ];
        let (adapter, launch) = stage.marked(&script.join("\n"));
        let waiting = Waiting::start(&guard(), &stage.path("guard")).unwrap();
        let (run, events) = waiting.go(&launch, adapter.reader()).unwrap();
        if !finishes {
            until(&events, "ready");
            run.stop(SECOND);
        }
        let (lines, ended) = rest(&events);
        let ids = ["group", "marked", "near", "away"].map(|name| stage.number(name));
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
    let (marked, near) = (stage.number("marked"), stage.number("near"));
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
    let (stopped, said) = stop_hidden(&host.recorded, &traces).unwrap();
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
    let ids = ["marked", "in", "was", "busy"].map(|name| stage.number(name));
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
    let (group, agent) = (stage.number("group"), stage.number("agent"));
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
    let (stopped, said) = stop_hidden(&host.recorded, &traces).unwrap();
    let is_there = lives(group);
    end(group);
    assert!(is_there, "nobody knew whose it is");
    assert!(stopped.confirmed, "{stopped:?}");
    let said = said.unwrap();
    assert!(said.contains(&format!(": sleep ({group}). They")), "{said}");
}
