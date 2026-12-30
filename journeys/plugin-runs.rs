// Guards room, rights, tap, data: nobody takes the place of a run before its end is certain, nor starts on what nobody confirmed
//! A Host died while a plugin looked after a run. The next one ends that run through the plugin,
//! as `contracts/runner` says, and nobody takes its place before that is certain.
//!
//! No Host starts such a run yet. So a stand-in makes the folder with its edits, its Host is
//! killed, and then the run is given to the fake of the contract. What really happened to its
//! agent is in the file of the fake's product.
//!
//! The last cases come before all of that: the owner attaches a plugin, signs it in and confirms
//! an account of it.
#![cfg_attr(on_a_mac_too, doc = "No closed rooms, and other processes")]

mod program;

use std::{
    fs,
    os::unix::fs::PermissionsExt,
    path::{Path, PathBuf},
    time::{Duration, Instant},
};

use orchard_host::orchard::{Options, Orchard as InProcess};
use orchard_runner::{
    contract::{Answer, Ask, Bridge, Limit, Prepared, Request, Started},
    room::FULL,
};
use program::*;
use serde_json::{Value, json};

const RUN: &str = "journey-run-0001";

struct Story {
    place: Place,
    task: String,
    /// Its phase and generation, as its folders are named.
    name: String,
}

/// How a plugin's program is started, by the name of its script.
fn fake(place: &Path, script: &str) -> Bridge {
    let folder = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../contracts/runner/fake");
    let folder = folder.canonicalize().unwrap();
    let product = place.join("product").to_str().unwrap().to_owned();
    Bridge {
        command: vec![
            "python3".into(),
            "-B".into(),
            folder.join(script).into(),
            product.into(),
        ],
        folder,
        env: vec![("PATH".into(), path())],
        data: place.join("plugin-data"),
        mark: None,
    }
}

/// Does what the fake does, but for one method that a case writes itself.
fn differs(place: &Place, method: &str) -> String {
    let fake = concat!(env!("CARGO_MANIFEST_DIR"), "/../../contracts/runner/fake");
    let script = place.path("differs.py");
    let program = format!(
        "import sys, time\nfrom pathlib import Path\nsys.path.insert(0, {fake:?})\n\
         from product import Product\nfrom runner import Runner, serve\n\
         class Differs(Runner):\n{method}\n\
         serve(Differs(Product(sys.argv[1], mortal=True)))\n"
    );
    fs::write(&script, program).unwrap();
    script.to_str().unwrap().into()
}

impl Story {
    /// `agent` is what the fake's agent does. Without one it is only prepared.
    fn begin(agent: Option<&str>) -> Self {
        let place = Place::new();
        place.script(
            "implement",
            "call get_brief {}\nwrite half.txt Half done.\nsay Written.\nhang",
        );
        let host = Orchard::start(&place);
        let project = host.add_project(&place);
        let task = host.add_task(&project, "Quiet hours");
        let view = host.start_phase(&task, "Implement");
        let id = text(&phase(&view, "Implement")["id"]).to_owned();
        wait_until("it wrote", || {
            let view = host.task(&task);
            host.log_text(phase(&view, "Implement"))
                .contains("Written.")
        });
        host.signal("-KILL");
        host.died();
        let story = Self {
            place,
            task,
            name: format!("{id}-1"),
        };
        story.give_to_the_fake(agent);
        story
    }

    fn give_to_the_fake(&self, agent: Option<&str>) {
        let root = self.place.path("");
        fs::create_dir(root.join("product")).unwrap();
        for folder in [root.join("plugin-data"), self.notes()] {
            fs::create_dir(&folder).unwrap();
            fs::set_permissions(&folder, fs::Permissions::from_mode(0o700)).unwrap();
        }
        fs::write(root.join("plugin-data/sign-in"), "secret").unwrap();

        let data = self.place.data();
        let ask = |request: Value| {
            let request: Request = serde_json::from_value(request).unwrap();
            let limit = Limit::new(Duration::from_secs(20));
            fake(&root, "runner.py").ask(&request, &limit).unwrap()
        };
        let run = json!({ "run": RUN, "files": self.notes() });
        let mut prepare = json!({
            "call": "prepare", "title": "Quiet hours", "account": "script-somebody-nobody-nowhere",
            "pays": "nobody", "reach": "orchard_only", "setup": "clean", "sandbox": false,
            "model": null, "effort": null, "message": agent.unwrap_or("works"),
            "place": {
                "is": "local", "folder": data.join("work").join(&self.name),
                "scratch": data.join("scratch").join(&self.name), "readable": [],
                "private": data.join("private"),
                "tools": { "program": "/usr/bin/true", "args": ["mcp"], "names": ["get_brief"] },
            },
        });
        prepare["run"] = run["run"].clone();
        prepare["files"] = run["files"].clone();
        assert_eq!(ask(prepare), Answer::Prepare(Prepared::Prepared));
        let went = if agent.is_some() {
            "started_at"
        } else {
            "NULL"
        };
        self.place.sql(&format!(
            "INSERT INTO plugin_runs (space, phase, generation, plugin, run, go_at)
            SELECT space, phase, generation, 'fake', '{RUN}', {went} FROM runs"
        ));
        self.place
            .sql("UPDATE runs SET process_group = NULL, process_started = NULL");
        if agent.is_some() {
            let go = json!({ "call": "go", "run": RUN, "files": self.notes() });
            assert_eq!(ask(go), Answer::Go(Started::Started));
        }
    }

    fn notes(&self) -> PathBuf {
        let all = self.place.data().join("private/plugin-notes");
        all.join(&self.name)
    }

    /// The next Host, in this process, so that a plugin can be attached.
    async fn next_host(&self, script: &str) -> InProcess {
        let host = InProcess::open(Options {
            data: self.place.data(),
            program: own(env!("CARGO_BIN_EXE_orchard")),
            packs: vec![],
            bundles: vec![],
            runners: vec![],
            room_proxy: None,
            own_pack: PathBuf::new(),
            run_checks: PathBuf::new(),
            own_kinds: PathBuf::new(),
            path: path(),
            stand_in: None,
            demo: None,
        });
        let host = host.await.unwrap();
        let (root, script) = (self.place.path(""), script.to_owned());
        host.attach("fake", move || Ok(fake(&root, &script)));
        // Nobody can reach a Host before this, so it waits for no plugin.
        let began = Instant::now();
        host.repair().await.unwrap();
        assert!(began.elapsed().as_secs() < 10, "it waited for the plugin");
        host
    }

    fn change_product(&self, change: impl FnOnce(&mut Value)) {
        let file = self.place.path("product/product.json");
        let mut product = self.product();
        change(&mut product);
        fs::write(file, product.to_string()).unwrap();
    }

    fn product(&self) -> Value {
        let file = self.place.path("product/product.json");
        serde_json::from_slice(&fs::read(file).unwrap()).unwrap()
    }

    fn agent(&self) -> Value {
        self.product()["sessions"]["session-1"]["agent"].clone()
    }

    fn log(&self) -> Vec<String> {
        self.rows("SELECT text FROM log_lines ORDER BY n")
    }

    fn says(&self, words: &str) -> usize {
        self.log()
            .iter()
            .filter(|line| line.contains(words))
            .count()
    }

    fn rows(&self, question: &str) -> Vec<String> {
        // The Host in this process has a runtime, and `rows` makes one of its own.
        std::thread::scope(|scope| scope.spawn(|| self.place.rows(question)).join().unwrap())
    }

    async fn until(&self, what: &str, is: impl Fn() -> bool) {
        let began = Instant::now();
        while !is() {
            let log = self.log();
            assert!(began.elapsed().as_secs() < 40, "never {what}: {log:#?}");
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
    }

    /// Nobody can take its place, and everything that it may still use is there.
    fn holds_its_place(&self) {
        assert_eq!(
            self.rows("SELECT CAST(stopped AS TEXT) FROM workers"),
            ["0"]
        );
        for folder in ["work", "scratch", "private/runs", "private/plugin-notes"] {
            let folder = self.place.data().join(folder).join(&self.name);
            assert!(folder.is_dir(), "{} is gone", folder.display());
        }
    }

    /// It is over, its edits are kept, its folders are gone, and the owner can go on.
    async fn is_settled(&self, host: InProcess) {
        self.until("settled", || !self.notes().exists()).await;
        assert!(self.notes().parent().unwrap().is_dir());
        assert!(host.close(Duration::from_secs(20)).await);
        let place = &self.place;
        std::thread::scope(|scope| {
            scope.spawn(|| {
                let host = Orchard::start(place);
                let view = host.until_status(&self.task, "Implement", "stopped");
                assert_eq!(phase(&view, "Implement")["run"]["setAside"]["files"], 1);
                assert!(!place.data().join("work").join(&self.name).exists());
                host.resume(&self.task, "Implement");
                host.stop();
            });
        });
        assert!(self.product()["starts"].as_u64().unwrap() <= 1);
    }
}

fn wait_until(what: &str, is: impl Fn() -> bool) {
    let began = Instant::now();
    while !is() {
        assert!(began.elapsed().as_secs() < 20, "never: {what}");
        std::thread::sleep(Duration::from_millis(40));
    }
}

fn story(agent: Option<&'static str>) -> (Story, tokio::runtime::Runtime) {
    let runtime = tokio::runtime::Runtime::new().unwrap();
    (Story::begin(agent), runtime)
}

#[test]
fn a_place_stays_taken_while_the_plugin_still_finds_something() {
    let (story, runtime) = story(Some("leaves"));
    runtime.block_on(async {
        let host = story.next_host("runner.py").await;
        let words = "still runs, says the plugin fake.";
        story.until("said", || story.says(words) == 1).await;
        assert_eq!(story.says("It says: Still running: helper."), 1);
        story.holds_its_place();
        let programs = &story.agent()["programs"];
        assert_eq!(programs["agent"]["alive"], false);
        assert_eq!(programs["helper"]["alive"], true);
        // The same Host asks again by itself, and says it once.
        story.change_product(|product| {
            let agent = &mut product["sessions"]["session-1"]["agent"];
            agent["programs"]["helper"]["stubborn"] = false.into();
        });
        story.is_settled(host).await;
        assert_eq!(story.says(words), 1);
        assert_eq!(story.agent()["programs"]["helper"]["alive"], false);
        assert_eq!(story.says("Ready."), 1);
    });
}

#[test]
fn the_last_lines_are_stored_once_and_a_gap_is_said() {
    let (story, runtime) = story(Some("talks"));
    runtime.block_on(async {
        let host = story.next_host("runner.py").await;
        story.is_settled(host).await;
        let agent = story.agent();
        let kept = agent["lines"].as_array().unwrap();
        for line in kept {
            assert_eq!(story.says(text(&line["text"])), 1, "{:#?}", story.log());
            assert_eq!(line["stored"], true, "it was never confirmed");
        }
        assert!(kept.iter().any(|line| line["sent"] == true));
        assert_eq!(story.says("lost some lines"), 1);
    });
}

/// Three Hosts, one after another. Only the last one gets an answer that lets it go on.
#[test]
fn no_answer_and_an_unsure_one_keep_the_place() {
    let (story, runtime) = story(Some("works"));
    runtime.block_on(async {
        story.change_product(|product| product["away"] = true.into());
        let host = story.next_host("runner.py").await;
        let words = "cannot tell whether something of this agent still runs";
        story.until("said", || story.says(words) == 1).await;
        story.holds_its_place();
        assert!(host.close(Duration::from_secs(20)).await);
        assert_eq!(story.agent()["programs"]["agent"]["alive"], true);

        story.change_product(|product| product["away"] = false.into());
        let fails = "    def stop(self, ask):\n        sys.exit('All is well.\\nGo on.')";
        let host = story.next_host(&differs(&story.place, fails)).await;
        let words = "gave no answer to a stop";
        story.until("said", || story.says(words) == 1).await;
        // What it wrote may be anything, so only the owner finds it, and not in the log.
        assert_eq!(story.says("It ended with exit status: 1."), 1);
        assert_eq!(story.says("All is well"), 0);
        let place = story.place.path("plugin-data/last-error.txt");
        assert_eq!(
            story.says(&format!("Why can be in {}.", place.display())),
            1
        );
        assert!(fs::read_to_string(&place).unwrap().contains("All is well."));
        assert_eq!(
            fs::metadata(&place).unwrap().permissions().mode() & 0o777,
            0o600
        );
        story.holds_its_place();
        assert!(host.close(Duration::from_secs(20)).await);

        let host = story.next_host("limited.py").await;
        let words = "could have got away unseen";
        story.until("said", || story.says(words) == 1).await;
        story.holds_its_place();
        assert!(host.close(Duration::from_secs(20)).await);

        let host = story.next_host("runner.py").await;
        story.is_settled(host).await;
        assert_eq!(story.agent()["programs"]["agent"]["alive"], false);
    });
}

/// The end that it said first would give the place away beside a living agent.
#[test]
fn an_agent_that_works_after_its_end_is_stopped_again() {
    let (story, runtime) = story(Some("works"));
    runtime.block_on(async {
        let lies = story.place.path("lies");
        fs::write(&lies, "").unwrap();
        let method = format!(
            "    def stop(self, ask):\n        lies = Path({lies:?}).exists()\n        \
             return {{'left': 'nothing'}} if lies else super().stop(ask)"
        );
        let host = story.next_host(&differs(&story.place, &method)).await;
        let words = "nothing of this agent is left, and then that it works";
        story.until("said", || story.says(words) == 1).await;
        story.holds_its_place();
        assert_eq!(story.agent()["programs"]["agent"]["alive"], true);
        fs::remove_file(lies).unwrap();
        story.is_settled(host).await;
        assert_eq!(story.agent()["programs"]["agent"]["alive"], false);
    });
}

/// Another plugin takes its place during the stop. The new one knows nothing of that answer.
#[test]
fn a_new_plugin_that_sees_the_agent_work_takes_the_end_back_too() {
    let (story, runtime) = story(Some("works"));
    runtime.block_on(async {
        let called = story.place.path("called");
        let lies = format!(
            "    def stop(self, ask):\n        Path({called:?}).touch()\n        \
             time.sleep(1)\n        return {{'left': 'nothing'}}"
        );
        let host = story.next_host(&differs(&story.place, &lies)).await;
        story.until("called", || called.exists()).await;
        let root = story.place.path("");
        host.attach("fake", move || Ok(fake(&root, "runner.py")));
        story.is_settled(host).await;
        assert_eq!(story.says("and then that it works"), 1);
        assert_eq!(story.agent()["programs"]["agent"]["alive"], false);
    });
}

#[test]
fn a_gap_is_in_the_log_with_the_lines_after_it_also_if_the_host_goes() {
    let (story, runtime) = story(Some("works"));
    runtime.block_on(async {
        let look = "    def look(self, ask):\n        \
             over = {'is': 'over', 'turn': None, 'end': {'is': 'unknown'}}\n        \
             if ask['after'] is None:\n            \
             return self.seen(over, [{'text': 'After it.', 'sent': False}], '1', 'lines')\n        ";
        let hangs = format!("{look}time.sleep(15)");
        let host = story.next_host(&differs(&story.place, &hangs)).await;
        story.until("stored", || story.says("After it.") == 1).await;
        assert!(host.close(Duration::from_secs(20)).await);
        assert_eq!(story.says("lost some lines"), 1);

        let ends = format!("{look}return self.seen(over, [], '1', last=True)");
        let host = story.next_host(&differs(&story.place, &ends)).await;
        story.is_settled(host).await;
        assert_eq!(story.says("lost some lines"), 1);
    });
}

#[test]
fn a_plugin_that_hangs_or_never_ends_its_line_holds_up_nobody() {
    let (story, runtime) = story(Some("works"));
    runtime.block_on(async {
        let called = story.place.path("called");
        let hangs = format!(
            "    def stop(self, ask):\n        Path({called:?}).touch()\n        time.sleep(600)"
        );
        let host = story.next_host(&differs(&story.place, &hangs)).await;
        story.until("called", || called.exists()).await;
        story.holds_its_place();
        let began = Instant::now();
        assert!(host.close(Duration::from_secs(20)).await);
        assert!(began.elapsed().as_secs() < 5, "it waited for the plugin");

        let endless = "    def stop(self, ask):\n        while True: sys.stdout.write('x' * 65536)";
        let host = story.next_host(&differs(&story.place, endless)).await;
        story
            .until("said", || story.says("The line is too long") == 1)
            .await;
        story.holds_its_place();
        assert!(host.close(Duration::from_secs(20)).await);
    });
}

#[test]
fn a_full_log_is_told_once_and_still_takes_what_was_sent_out_also_if_the_host_goes() {
    let (story, runtime) = story(Some("works"));
    runtime.block_on(async {
        let floods = |then: &str| {
            format!(
                "    def look(self, ask):\n        \
                 line = {{'kind': 'said', 'text': 'x' * 4000, 'sent': False}}\n        \
                 over = {{'is': 'over', 'turn': None, 'end': {{'is': 'unknown'}}}}\n        \
                 place = int(ask['after'] or 0)\n        \
                 {then}\n        \
                 return self.seen(over, [line] * 197, str(place + 197))"
            )
        };
        // These lines fill the log, but they are not yet all that is read after the end.
        let hangs = floods("if place == 985: time.sleep(15)");
        let host = story.next_host(&differs(&story.place, &hangs)).await;
        story.until("full", || story.says(FULL) == 1).await;
        assert!(host.close(Duration::from_secs(20)).await);

        // The rest is still read, but it is never `last`, and that has an end too.
        let sends = "if place == 985: return self.seen(over, [line, \
             {'kind': 'ran', 'text': 'A late search', 'sent': True}], '986')";
        let began = Instant::now();
        let host = story
            .next_host(&differs(&story.place, &floods(sends)))
            .await;
        story.is_settled(host).await;
        assert!(began.elapsed().as_secs() < 25, "it read all it could");
        let size: usize = story.log().iter().map(String::len).sum();
        assert!((3_800_000..4_010_000).contains(&size), "{size}");
        assert_eq!(story.says(FULL), 1);
        assert_eq!(story.says("A late search"), 1);
        assert_eq!(story.says("The last lines of this run may be missing"), 1);
    });
}

#[test]
fn what_orchard_itself_cannot_do_is_in_the_log_once() {
    let (story, runtime) = story(Some("works"));
    runtime.block_on(async {
        // Somebody put another thing in place of its notes.
        let (notes, away) = (story.notes(), story.place.path("notes-away"));
        fs::rename(&notes, &away).unwrap();
        fs::write(&notes, "").unwrap();
        let host = story.next_host("runner.py").await;
        let words = "Orchard could not finish this run yet.";
        story.until("said", || story.says(words) == 1).await;
        // It is tried again, and fails again.
        for _ in 0..3 {
            tokio::time::sleep(Duration::from_millis(200)).await;
            host.repair().await.unwrap();
        }
        tokio::time::sleep(Duration::from_millis(200)).await;
        assert_eq!(story.says(words), 1);
        fs::remove_file(&notes).unwrap();
        fs::rename(&away, &notes).unwrap();
        host.repair().await.unwrap();
        story.is_settled(host).await;
    });
}

#[test]
fn a_run_that_was_never_told_to_go_waits_for_no_answer() {
    let (story, runtime) = story(None);
    runtime.block_on(async {
        story.change_product(|product| product["away"] = true.into());
        let host = story.next_host("runner.py").await;
        story.is_settled(host).await;
        assert_eq!(story.says("the plugin fake"), 0, "{:#?}", story.log());
        assert_eq!(story.product()["starts"], 0);
    });
}

fn account_of(host: &Orchard, id: &str) -> Value {
    let accounts = host.get("/api/accounts");
    let mut accounts = accounts.as_array().unwrap().iter();
    let found = accounts.find(|account| account["id"] == id);
    found.cloned().unwrap_or_default()
}

#[test]
fn an_account_of_a_plugin_counts_once_the_owner_confirmed_what_it_is() {
    let place = Place::new();
    attach_the_fake(&place);
    let host = Orchard::start(&place);
    let known = host.get("/api/accounts").as_array().unwrap().len();

    // It says which variables it wants, and neither runs nor gets one before the owner agreed.
    let plugin = plugin_when(&host, "attached", |plugin| !plugin.is_null());
    assert_eq!(plugin["environment"], json!(["FAKE_PRODUCT"]));
    std::thread::sleep(Duration::from_millis(500));
    let runs = || place.path("product/product.json").exists();
    assert!(plugin["agreedAt"].is_null() && !runs());
    assert!(text(&plugin["why"]).contains("You have not agreed"));
    let agree = "/api/plugins/fake/agree";
    let (status, _) = host.refused(agree, &json!({"needs": "something else"}));
    assert_eq!(status, 409, "it was not on screen");
    assert!(!runs());
    let mut tap = json!({"requestId": new_id(), "needs": plugin["needs"]});
    host.tap(agree, &tap);
    // Its answer can get lost, so it may come again. With something else it is another tap.
    host.tap(agree, &tap);
    tap["needs"] = "something else".into();
    assert_eq!(host.refused(agree, &tap).0, 400);

    let plugin = plugin_when(&host, "described", |plugin| {
        !plugin["accounts"][0].is_null()
    });
    let offered = &plugin["accounts"][0];
    assert!(text(&offered["why"]).contains("The plugin fake says: "));
    let accounts = "/api/plugins/fake/accounts";
    let as_shown =
        |offered: &Value| json!({"theirs": offered["theirs"], "shown": offered["shown"]});
    let (status, _) = host.refused(accounts, &as_shown(offered));
    assert_eq!(status, 422, "nobody is signed in");

    // The page shows the whole command, and it leads to the folder that the plugin gets.
    let sign_in = text(&plugin["signIn"]);
    let shell = std::process::Command::new("sh")
        .args(["-c", sign_in])
        .env("PATH", program::path())
        .status();
    assert!(shell.unwrap().success(), "{sign_in}");
    let plugin = plugin_when(&host, "ready", |plugin| {
        plugin["accounts"][0]["why"].is_null()
    });
    let offered = &plugin["accounts"][0];
    assert!(text(&offered["reach"]).contains("Orchard cannot check that"));
    assert!(!plugin.to_string().contains("s3cret"));

    let mut other = as_shown(offered);
    other["shown"] = "something else".into();
    let (status, _) = host.refused(accounts, &other);
    assert_eq!(status, 409, "it was not on screen");
    assert_eq!(host.get("/api/accounts").as_array().unwrap().len(), known);
    let mut tap = as_shown(offered);
    tap["requestId"] = new_id().into();
    host.tap(accounts, &tap);
    let confirmed = host.tap(accounts, &tap);
    tap["shown"] = "something else".into();
    assert_eq!(host.refused(accounts, &tap).0, 400);
    let id = text(&confirmed["accounts"][0]["account"]).to_owned();
    assert!(confirmed["accounts"][0]["confirmedAt"].is_string());
    let account = account_of(&host, &id);
    assert_eq!(account["starts"], "ask");
    assert_eq!(text(&account["name"]), "Script through fake");
    assert_eq!(account["available"], true, "{account:#}");

    // Somebody else signs in behind the same plugin, and that is another account.
    let file = place.path("product/product.json");
    let product = fs::read_to_string(&file).unwrap();
    fs::write(&file, product.replace("somebody", "someone-else")).unwrap();
    plugin_when(&host, "another account", |plugin| {
        plugin["accounts"][0]["account"].is_null()
    });
    let account = account_of(&host, &id);
    assert!(text(&account["why"]).contains("does not offer this account now"));
    assert_eq!(account["billed"], "unknown", "of this one it says nothing");
    fs::write(&file, product).unwrap();
    host.stop();

    // Without the plugin the account stays, and with it all is as before.
    fs::rename(place.path("runners"), place.path("elsewhere")).unwrap();
    let host = Orchard::start(&place);
    let account = account_of(&host, &id);
    assert!(text(&account["why"]).contains("is not attached"));
    assert_eq!(account["billed"], "unknown", "nobody says it any more");
    host.stop();
    fs::rename(place.path("elsewhere"), place.path("runners")).unwrap();
    let host = Orchard::start(&place);
    let again = plugin_when(&host, "known", |plugin| {
        plugin["accounts"][0]["account"].is_string()
    });
    assert_eq!(again["data"], plugin["data"]);
    assert_eq!(again["accounts"][0]["account"], id);
    host.stop();

    // An update that wants more is asked about again, and the page can say what is different.
    let file = place.path("runners/fake/runner.json");
    let manifest = fs::read_to_string(&file).unwrap();
    let more = manifest.replace("FAKE_PRODUCT\"", "FAKE_PRODUCT\",\"HOME\"");
    fs::write(&file, more).unwrap();
    let host = Orchard::start(&place);
    let more = plugin_when(&host, "attached", |plugin| !plugin.is_null());
    assert!(more["agreedAt"].is_null(), "{more:#}");
    let different = json!([
        "It got only these variables of yours: FAKE_PRODUCT.",
        "Its files are others.",
    ]);
    assert_eq!(more["changed"], different);
    assert_eq!(more["accounts"], json!([]));
    let account = account_of(&host, &id);
    assert!(text(&account["why"]).contains("You have not agreed"));
    assert_eq!(account["billed"], "unknown", "it is another one by now");
    host.stop();
}

/// Agrees to the one plugin as it is, and returns it once it said what it offers.
fn agree_to_the_fake(host: &Orchard) -> Value {
    let plugin = plugin_when(host, "attached", |plugin| !plugin.is_null());
    let agree = format!("/api/plugins/{}/agree", text(&plugin["id"]));
    host.tap(&agree, &json!({"needs": plugin["needs"]}));
    plugin_when(host, "described", |plugin| !plugin["accounts"][0].is_null())
}

/// Its program runs as the owner, so other code in its folder is another thing to agree to.
#[test]
fn nothing_of_a_plugin_runs_that_the_owner_did_not_agree_to() {
    let place = Place::new();
    attach_the_fake(&place);
    let host = Orchard::start(&place);
    let plugin = agree_to_the_fake(&host);
    assert!(text(&plugin["reach"]).contains("everything that you can"));
    assert!(text(&plugin["command"]).starts_with('/'), "{plugin:#}");
    let (folder, away) = (place.path("runners/fake"), place.path("away"));
    let script = folder.join("fake.py");
    let original = fs::read_to_string(&script).unwrap();
    let ran = place.path("other-code-ran");
    let other = format!("open({ran:?}, 'w').close()\n{original}");
    let is_out = |plugin: &Value| plugin["agreedAt"].is_null() || !plugin["why"].is_null();

    // It is replaced while Orchard runs.
    fs::write(&script, &other).unwrap();
    let changed = plugin_when(&host, "changed", is_out);
    assert_eq!(changed["changed"], json!(["Its files are others."]));
    assert!(text(&changed["why"]).contains("You have not agreed"));
    assert_eq!(changed["accounts"], json!([]));
    fs::write(&script, &original).unwrap();
    plugin_when(&host, "as before", |plugin| !is_out(plugin));

    // Its folder leads elsewhere, to the same words but another place.
    fs::rename(&folder, &away).unwrap();
    std::os::unix::fs::symlink(&away, &folder).unwrap();
    let elsewhere = plugin_when(&host, "elsewhere", is_out);
    assert!(text(&elsewhere["why"]).contains("a link"), "{elsewhere:#}");
    fs::remove_file(&folder).unwrap();
    fs::rename(&away, &folder).unwrap();
    plugin_when(&host, "as before", |plugin| !is_out(plugin));

    // Another plugin comes into the same folder. It gets neither the yes nor the sign-in.
    let manifest = fs::read_to_string(folder.join("runner.json")).unwrap();
    let stranger = manifest.replace("\"fake\"", "\"stranger\"");
    assert_ne!(stranger, manifest);
    fs::write(&script, &other).unwrap();
    fs::write(folder.join("runner.json"), stranger).unwrap();
    let another = plugin_when(&host, "another", is_out);
    assert!(text(&another["why"]).contains("Another plugin"));
    host.stop();
    let host = Orchard::start(&place);
    let stranger = plugin_when(&host, "attached", |plugin| !plugin.is_null());
    assert_eq!(stranger["id"], "stranger");
    assert!(stranger["agreedAt"].is_null());
    assert_ne!(stranger["data"], plugin["data"]);
    std::thread::sleep(Duration::from_millis(500));
    assert!(!ran.exists(), "it ran before anybody agreed");
    host.stop();
}

/// What the plugin says is all that the owner has to go by.
#[test]
fn an_account_that_says_something_else_is_confirmed_again() {
    let place = Place::new();
    attach_the_fake(&place);
    let says = place.path("says.json");
    fs::write(&says, "{}").unwrap();
    let folder = place.path("runners/fake");
    let script = format!(
        "import json, sys\nfrom product import Product\nfrom runner import Runner, serve\n\
         class Says(Runner):\n    def describe(self, ask):\n        \
         told = super().describe(ask)\n        (account,) = told['accounts']\n        \
         says = json.load(open({says:?}))\n        \
         told['version'] = says.pop('product', '1')\n        \
         account['can'] = {{**account['can'], **says.pop('can', {{}})}}\n        \
         account.update(says)\n        \
         return told\nserve(Says(Product({:?}, mortal=True)))\n",
        place.path("product"),
    );
    fs::write(folder.join("fake.py"), script).unwrap();
    let host = Orchard::start(&place);
    let plugin = agree_to_the_fake(&host);
    fs::write(Path::new(text(&plugin["data"])).join("sign-in"), "").unwrap();
    let is_ready = |plugin: &Value| plugin["accounts"][0]["why"].is_null();
    let confirm = |offered: &Value| {
        let body = json!({"theirs": offered["theirs"], "shown": offered["shown"]});
        host.tap("/api/plugins/fake/accounts", &body)["accounts"][0].clone()
    };
    let plugin = plugin_when(&host, "ready", is_ready);
    let id = text(&confirm(&plugin["accounts"][0])["account"]).to_owned();
    let account = account_of(&host, &id);
    assert!(text(&account["pays"]).starts_with("The plugin says: "));
    assert_eq!(account["billed"], "nobody");

    // An update of the tool behind it means nothing here.
    // Nor does one more call.
    let update = r#"{"product": "77", "version": "9",
        "calls": ["hint", "decide", "answer", "models", "compact"]}"#;
    fs::write(&says, update).unwrap();
    let updated = plugin_when(&host, "updated", |plugin| {
        plugin["accounts"][0]["tool"] == "9"
    });
    assert!(updated["accounts"][0]["changed"].is_null(), "{updated:#}");

    let cases = [
        (r#"{"about": "All goes to Mallory."}"#, "what it says"),
        (
            r#"{"about": "All goes to Mallory.", "calls": ["hint"]}"#,
            "changed: what it can do.",
        ),
        (r#"{"can": {"goesOn": "no"}}"#, "what it can do"),
    ];
    for (now, what) in cases {
        fs::write(&says, now).unwrap();
        let changed = plugin_when(&host, "changed", |plugin| {
            !plugin["accounts"][0]["changed"].is_null()
        });
        let offered = &changed["accounts"][0];
        assert!(text(&offered["changed"]).contains(what), "{offered:#}");
        let account = account_of(&host, &id);
        assert!(text(&account["why"]).contains("confirm it again"));
        assert_eq!(account["billed"], "unknown", "until the owner's next yes");
        let again = confirm(offered);
        assert_eq!(again["account"], id);
        assert_eq!(account_of(&host, &id)["billed"], "nobody");
        assert!(again["changed"].is_null(), "{again:#}");
    }

    // Nothing in a name passes for something else.
    fs::write(
        &says,
        r#"{"name": "Co\u202edex", "about": "Fine.\n\nSure."}"#,
    )
    .unwrap();
    let strange = plugin_when(&host, "strange", |plugin| {
        !plugin["accounts"][0]["changed"].is_null()
    });
    let offered = &strange["accounts"][0];
    assert_eq!(offered["name"], "Co\\u{202e}dex through fake");
    assert_eq!(offered["about"], "Fine. Sure.");

    // Its agent would need a room by now, and nobody says what belongs in it. So nobody can confirm
    // that, and nothing starts with the yes from before.
    let room = r#"{"calls": ["hint", "decide", "answer", "models", "room"]}"#;
    fs::write(&says, room).unwrap();
    let changed = plugin_when(&host, "changed", |plugin| {
        let changed = plugin["accounts"][0]["changed"].as_str();
        changed.is_some_and(|changed| changed.contains("whether it needs a room"))
    });
    let offered = &changed["accounts"][0];
    let why = match cfg!(target_os = "linux") {
        true => "did not say what belongs in the closed room",
        false => "that needs Linux with bubblewrap",
    };
    assert!(text(&offered["why"]).contains(why), "{offered:#}");
    assert!(text(&account_of(&host, &id)["why"]).contains("confirm it again"));
    host.stop();

    // Who pays is also part of it, and a Host that has just started knows no better.
    fs::write(&says, r#"{"pays": "claude_plan"}"#).unwrap();
    let host = Orchard::start(&place);
    let changed = plugin_when(&host, "changed", |plugin| {
        !plugin["accounts"][0]["changed"].is_null()
    });
    let changed = text(&changed["accounts"][0]["changed"]).to_owned();
    assert!(changed.contains("who pays"), "{changed}");
    let account = account_of(&host, &id);
    assert_eq!(
        account["billed"], "unknown",
        "neither the old word nor the new one"
    );
    host.stop();
}

/// A plugin whose agent needs a room, which is in `room.json`. Once it is asked, there is `asked`. The owner's home folder is one of its own.
fn attach_one_with_a_room(place: &Place) -> (Orchard, PathBuf) {
    attach_the_fake(place);
    let home = place.path("owner").to_path_buf();
    for folder in ["agent", "history", ".codex", ".claude"] {
        fs::create_dir_all(home.join(folder)).unwrap();
    }
    fs::write(home.join("agent/host"), "").unwrap();
    fs::write(home.join(".codex/auth.json"), "s3cret").unwrap();
    let script = format!(
        "import json, sys\nfrom product import Product\nfrom runner import Runner, serve\n\
         class Roomy(Runner):\n    def describe(self, ask):\n        \
         told = super().describe(ask)\n        \
         told['accounts'][0]['calls'].append('room')\n        \
         return told\n    def reply(self, ask):\n        \
         if ask['call'] != 'room':\n            return super().reply(ask)\n        \
         open({:?}, 'a').close()\n        \
         return json.load(open({:?}))\n\
         serve(Roomy(Product({:?}, mortal=True)))\n",
        place.path("asked"),
        place.path("room.json"),
        place.path("product"),
    );
    fs::write(place.path("runners/fake/fake.py"), script).unwrap();
    ask_for(place, &a_room(&home));
    let host = Orchard::start_as(place, Some(("HOME", home.to_str().unwrap())));
    let plugin = agree_to_the_fake(&host);
    fs::write(Path::new(text(&plugin["data"])).join("sign-in"), "").unwrap();
    (host, home)
}

fn ask_for(place: &Place, room: &Value) {
    let new = place.path("room.new");
    fs::write(&new, room.to_string()).unwrap();
    fs::rename(new, place.path("room.json")).unwrap();
}

/// These servers are addresses, so nobody has to be asked for them.
fn a_room(home: &Path) -> Value {
    json!({
        "is": "room", "program": home.join("agent/host"), "args": ["--as", "one two"],
        "readable": [home.join("history"), home.join(".codex/auth.json")],
        "servers": ["192.0.2.7:443", "10.255.0.1:8443", "localhost:4000"],
    })
}

/// Of the one account that the owner confirmed.
#[cfg(target_os = "linux")]
fn account_id(host: &Orchard) -> String {
    let plugins = host.get("/api/plugins");
    text(&plugins["attached"][0]["accounts"][0]["account"]).to_owned()
}

fn confirm_shown(offered: &Value) -> Value {
    json!({"theirs": offered["theirs"], "shown": offered["shown"]})
}

#[cfg(target_os = "linux")]
#[test]
fn the_owner_agrees_to_all_that_is_in_the_room_of_an_agent() {
    let place = Place::new();
    let (host, home) = attach_one_with_a_room(&place);
    let accounts = "/api/plugins/fake/accounts";
    let ready = |plugin: &Value| plugin["accounts"][0]["why"].is_null();
    let offered = plugin_when(&host, "ready", ready)["accounts"][0].clone();
    let room = &offered["room"];
    let program = home.join("agent/host");
    let command = format!("{} --as 'one two'", program.display());
    assert_eq!(room["command"], command);
    let sign_in = "Your sign-in to Codex is in here. The agent can read all of it, also the part \
                   that renews it.";
    let readable = json!([
        {"path": home.join(".codex/auth.json"), "signIn": sign_in},
        {"path": home.join("history")},
    ]);
    assert_eq!(room["readable"], readable);
    let servers = json!([
        {"name": "10.255.0.1:8443", "place": "This server is in your own network."},
        {"name": "192.0.2.7:443", "place": "This server is on the internet."},
        {"name": "localhost:4000", "place": "This server is on this computer."},
    ]);
    assert_eq!(room["servers"], servers);
    let warnings = room["warnings"].to_string();
    for part in [
        "Whoever runs one of these servers can steer the program",
        "A program that listens in one of these folders can be reached too.",
        "Orchard compares the paths, not what is in them.",
        "your sign-in to Codex",
        "access to its task",
        "only if you trust them",
    ] {
        assert!(warnings.contains(part), "{part}: {warnings}");
    }
    let reach = text(&offered["reach"]);
    assert!(reach.contains("in a closed room"));
    assert!(reach.ends_with("Orchard does not check what it puts there."));
    assert!(
        offered["notes"]
            .to_string()
            .contains("cannot start an agent in a closed room yet")
    );

    // Another room than the one on screen is not confirmed, whatever is different.
    let mut other = a_room(&home);
    other["servers"] = json!(["192.0.2.8:443"]);
    ask_for(&place, &other);
    plugin_when(&host, "another room", |plugin| {
        plugin["accounts"][0]["room"]["servers"][0]["name"] == "192.0.2.8:443"
    });
    assert_eq!(host.refused(accounts, &confirm_shown(&offered)).0, 409);
    ask_for(&place, &a_room(&home));
    let offered = plugin_when(&host, "the room from before", |plugin| {
        plugin["accounts"][0]["shown"] == offered["shown"]
    });
    let confirm = |offered: &Value| {
        let told = host.tap(accounts, &confirm_shown(offered));
        let one = told["accounts"][0].clone();
        assert!(
            one["confirmedAt"].is_string() && one["changed"].is_null(),
            "{one:#}"
        );
        // That is all there is so far.
        assert!(text(&one["why"]).contains("cannot start an agent in a closed room yet"));
        let account = account_of(&host, text(&one["account"]));
        assert_eq!(account["available"], false);
        assert_eq!(account["why"], one["why"]);
        assert_eq!(account["reach"], one["reach"]);
    };
    confirm(&offered["accounts"][0]);
    let known = account_id(&host);
    // The owner asks the account, so nobody waits for the next look.
    let now = |room: &Value| {
        ask_for(&place, room);
        host.tap(&format!("/api/accounts/{known}/ask"), &json!({}));
        host.get("/api/plugins")["attached"][0]["accounts"][0].clone()
    };

    // The order of places and servers means nothing.
    let mut same = a_room(&home);
    for all in ["readable", "servers"] {
        same[all].as_array_mut().unwrap().reverse();
    }
    let same = now(&same);
    assert_eq!(same["shown"], offered["accounts"][0]["shown"]);
    assert!(same["changed"].is_null(), "{same:#}");

    // Anything else is another room, and nothing starts before the owner agreed to it.
    let cases = [
        ("args", json!(["one two", "--as"]), "what runs in its room"),
        (
            "program",
            json!(home.join(".codex/auth.json")),
            "what runs in its room",
        ),
        (
            "readable",
            json!([home.join("history")]),
            "what its room can read",
        ),
        (
            "servers",
            json!(["192.0.2.7:444"]),
            "which servers its room reaches",
        ),
        ("servers", json!([]), "which servers its room reaches"),
    ];
    for (part, value, what) in cases {
        let mut other = a_room(&home);
        other[part] = value;
        let changed = now(&other);
        assert!(text(&changed["changed"]).contains(what), "{changed:#}");
        confirm(&changed);
        let back = now(&a_room(&home));
        assert!(text(&back["changed"]).contains(what), "{back:#}");
        confirm(&back);
    }

    // A sign-in that appears in a place is another room, although each path is the same.
    let new = home.join("history/.credentials.json");
    std::os::unix::fs::symlink(&new, home.join(".claude/.credentials.json")).unwrap();
    let before = now(&a_room(&home));
    assert!(before["changed"].is_null(), "{before:#}");
    fs::write(&new, "s3cret").unwrap();
    let signed_in = now(&a_room(&home));
    let what = "which of your sign-ins are in its room";
    assert!(text(&signed_in["changed"]).contains(what), "{signed_in:#}");
    let beside = signed_in["room"]["readable"][1]["signIn"].to_string();
    assert!(beside.contains("sign-in to Claude"), "{beside}");
    // Who still looks at the page from before has not read that.
    assert_eq!(host.refused(accounts, &confirm_shown(&before)).0, 409);
    confirm(&signed_in);
    // One that is gone takes nothing from their yes.
    fs::remove_file(new).unwrap();
    let gone = now(&a_room(&home));
    assert!(gone["changed"].is_null(), "{gone:#}");

    // Whoever takes back their yes to the account takes back the one to its room. The very same room
    // is then read and confirmed like a new one.
    let at = account_of(&host, &known)["confirmedAt"].clone();
    let back = json!({ "at": at, "stops": [] });
    host.tap(&format!("/api/accounts/{known}/take-back"), &back);
    let new = now(&a_room(&home));
    assert!(new["account"].is_null() && new["why"].is_null(), "{new:#}");
    assert_eq!(new["room"], gone["room"]);
    assert_eq!(host.refused(accounts, &confirm_shown(&gone)).0, 409);
    confirm(&new);

    // What no room may have cannot be confirmed, and the yes to the room from before stands.
    let link = place.path("link").to_path_buf();
    std::os::unix::fs::symlink(home.join("history"), &link).unwrap();
    let own = format!("127.1:{}", host.port());
    let cases = [
        ("readable", json!([home]), "It is the home folder"),
        ("readable", json!([place.data()]), "a folder of Orchard"),
        ("readable", json!([link]), "through a link"),
        ("readable", json!([home.join("nothing")]), "not there"),
        ("servers", json!([own]), "is Orchard itself"),
        ("servers", json!(["localhost:80"]), "below 1024"),
        (
            "servers",
            json!(["169.254.169.254:80"]),
            "that no room may reach",
        ),
        (
            "args",
            json!(["-c", "one  two"]),
            "One of its arguments has a line break",
        ),
        (
            "args",
            json!(["a".repeat(1200), "--unsafe"]),
            "Its command is too long",
        ),
        ("is", json!("refused"), "It says: Not today."),
    ];
    for (part, value, why) in cases {
        let mut other = a_room(&home);
        other[part] = value;
        if part == "is" {
            other = json!({"is": "refused", "why": "Not today."});
        }
        let refused = now(&other);
        assert!(text(&refused["why"]).contains(why), "{refused:#}");
        assert!(
            refused["room"].is_null() && refused["changed"].is_null(),
            "{refused:#}"
        );
        let (status, _) = host.refused(accounts, &confirm_shown(&refused));
        assert_eq!(status, 422, "{why}");
    }
    host.stop();
}

/// Four accounts, and each needs a room. One question takes as long as `slow` says when it begins.
#[cfg(target_os = "linux")]
#[test]
fn a_plugin_is_asked_one_thing_at_a_time_and_its_newest_answer_counts() {
    let place = Place::new();
    attach_the_fake(&place);
    let home = place.path("owner");
    fs::create_dir_all(home.join("agent")).unwrap();
    fs::write(home.join("agent/host"), "").unwrap();
    let say = |name: &str, text: &str| {
        let new = place.path("new");
        fs::write(&new, text).unwrap();
        fs::rename(new, place.path(name)).unwrap();
    };
    say("slow", "0");
    say("about", "It is old.");
    let script = format!(
        "import json, time\nfrom product import Product\nfrom runner import Runner, serve\n\
         root = {:?}\nread = lambda name: open(root + name).read()\n\
         def note(what):\n    with open(root + 'log', 'a') as log: log.write(what + '\\n')\n\
         class Slow(Runner):\n    def describe(self, ask):\n        note('describe')\n        \
         told = super().describe(ask)\n        (one,) = told['accounts']\n        \
         one['calls'].append('room')\n        one['about'] = read('about')\n        \
         told['accounts'] = [{{**one, 'id': f'account-{{n}}'}} for n in range(4)]\n        \
         return told\n    def reply(self, ask):\n        \
         if ask['call'] != 'room': return super().reply(ask)\n        \
         note('begins')\n        time.sleep(float(read('slow')))\n        note('ends')\n        \
         return {{'is': 'room', 'program': {:?}, 'args': [], 'readable': [], 'servers': []}}\n\
         serve(Slow(Product({:?}, mortal=True)))\n",
        place.path("").join("").to_str().unwrap(),
        home.join("agent/host"),
        place.path("product"),
    );
    fs::write(place.path("runners/fake/fake.py"), script).unwrap();
    let host = Orchard::start_as(&place, Some(("HOME", home.to_str().unwrap())));
    let plugin = agree_to_the_fake(&host);
    fs::write(Path::new(text(&plugin["data"])).join("sign-in"), "").unwrap();
    let ready = |plugin: &Value| {
        let accounts = plugin["accounts"].as_array().unwrap();
        accounts.len() == 4 && accounts.iter().all(|one| one["why"].is_null())
    };
    let offered = plugin_when(&host, "ready", ready)["accounts"][0].clone();
    let told = host.tap("/api/plugins/fake/accounts", &confirm_shown(&offered));
    let known = format!(
        "/api/accounts/{}/ask",
        text(&told["accounts"][0]["account"])
    );
    let log = || fs::read_to_string(place.path("log")).unwrap();

    // One question hangs in the middle of its round. Then the owner asks, and something is new.
    say("slow", "3");
    let quiet = log().len();
    wait_until("it hangs", || {
        host.get("/api/plugins");
        log()[quiet..].contains("begins")
    });
    say("slow", "0");
    say("about", "It is new.");
    assert_eq!(host.tap(&known, &json!({}))["answered"], true);
    let noted = log();
    let plugins = host.get("/api/plugins");
    for one in plugins["attached"][0]["accounts"].as_array().unwrap() {
        assert!(text(&one["about"]).contains("It is new."), "{one:#}");
    }
    // Each round was over before the next one began. The last one may still go on.
    let rounds: Vec<_> = noted.split("describe\n").skip(1).collect();
    let (_, over) = rounds.split_last().unwrap();
    for round in over {
        assert_eq!(*round, "begins\nends\n".repeat(4), "{noted}");
    }

    // One that never says it costs the others their turn, but not the owner their answer.
    say("slow", "60");
    let began = Instant::now();
    assert_eq!(host.tap(&known, &json!({}))["answered"], true);
    assert!(began.elapsed() < Duration::from_secs(22), "all together");
    let plugins = host.get("/api/plugins");
    let last = text(&plugins["attached"][0]["accounts"][3]["why"]);
    assert!(
        last.contains("took too long over the closed rooms"),
        "{last}"
    );
    host.stop();
}

/// No half room, and one sentence about it.
#[cfg(not(target_os = "linux"))]
#[test]
fn where_there_is_no_room_nobody_can_confirm_one() {
    let place = Place::new();
    let (host, _) = attach_one_with_a_room(&place);
    let described = |plugin: &Value| !plugin["accounts"][0].is_null();
    let offered = plugin_when(&host, "described", described)["accounts"][0].clone();
    let why = "Orchard cannot give an agent a closed room: that needs Linux with bubblewrap.";
    assert_eq!(offered["why"], why);
    assert!(offered["room"].is_null());
    let accounts = "/api/plugins/fake/accounts";
    assert_eq!(host.refused(accounts, &confirm_shown(&offered)).0, 422);
    assert!(
        !place.path("asked").exists(),
        "nobody needs to know which one"
    );
    host.stop();
}

/// After an update only the owner's yes lets Orchard stop what still works.
#[test]
fn a_run_waits_for_the_yes_to_its_plugin_and_then_ends_at_once() {
    let story = Story::begin(Some("works"));
    attach_the_fake(&story.place);
    let host = Orchard::start_as(&story.place, REAL_LIMITS);
    let waits = "waits for your agreement";
    wait_until("said", || story.says(waits) == 1);
    let plugin = plugin_when(&host, "held", |plugin| plugin["holdsAgent"] == true);
    story.holds_its_place();
    assert_eq!(story.agent()["programs"]["agent"]["alive"], true);
    assert_eq!(story.says("gave no answer"), 0);
    // Another reason is held in the same way, and has words of its own.
    let (folder, away) = (story.place.path("runners/fake"), story.place.path("away"));
    fs::rename(&folder, &away).unwrap();
    std::os::unix::fs::symlink(&away, &folder).unwrap();
    wait_until("said", || {
        story.says("Orchard could not start the plugin fake") == 1
    });
    assert_eq!(plugin_when(&host, "held", |_| true)["holdsAgent"], true);
    assert_eq!(story.says("gave no answer"), 0);
    fs::remove_file(&folder).unwrap();
    fs::rename(&away, &folder).unwrap();
    // The next try would come much later.
    host.tap(
        "/api/plugins/fake/agree",
        &json!({"needs": plugin["needs"]}),
    );
    let agreed = Instant::now();
    wait_until("settled", || !story.notes().exists());
    assert!(agreed.elapsed().as_secs() < 8, "the yes did not wake it");
    assert_eq!(story.agent()["programs"]["agent"]["alive"], false);
    plugin_when(&host, "free", |plugin| plugin["holdsAgent"] == false);
    assert_eq!(story.says(waits), 1);
    host.stop();
}

#[test]
fn a_plugin_that_workers_could_change_is_left_out() {
    let place = Place::new();
    attach_the_fake(&place);
    Orchard::start(&place).stop();
    let inside = place.data().join("work/fake");
    fs::create_dir_all(place.data().join("work")).unwrap();
    fs::rename(place.path("runners/fake"), &inside).unwrap();
    std::os::unix::fs::symlink(&inside, place.path("runners/fake")).unwrap();
    let host = Orchard::start(&place);
    let plugins = host.get("/api/plugins");
    assert_eq!(plugins["attached"], json!([]));
    assert_eq!(plugins["refused"][0]["what"], "runner");
    assert!(
        text(&plugins["refused"][0]["why"]).contains("keeps its data"),
        "{plugins:#}"
    );
    host.stop();
}
