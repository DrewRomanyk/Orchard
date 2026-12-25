//! What hides from an agent's guard on a Mac. Each program here writes down its own number and
//! ends by itself, so a test that fails leaves nothing for long.

use orchard_runner::{Traces, stop_hidden};

use super::*;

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
        let scratch = self.path("scratch").to_str().unwrap().to_owned();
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
    let id = id.to_string();
    Command::new("/bin/kill").arg(&id).status().unwrap();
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
            &hide("near", "", APPLES),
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
        let near = format!(": sleep ({}). They can be yours,", ids[2]);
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
        &hide("near", "", APPLES),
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
    let traces = Traces {
        folder: stage.path("work"),
        scratch: Some(stage.path("scratch")),
    };
    let (stopped, said) = stop_hidden(&host.recorded, &traces).unwrap();
    let alive = [marked, near].map(lives);
    end(near);
    assert_eq!(alive, [false, true]);
    assert!(stopped.confirmed, "{stopped:?}");
    assert!(said.unwrap().contains(&format!("sleep ({near})")));
}
