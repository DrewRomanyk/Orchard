// Guards room, tap, data: a page that is tried has one port and ends, and opens only for a result that still counts
// Runs with: room
// In Orchard: no, A local port, and to start a sandbox for a project's checks, and `ps`. On macOS also `nettop`.
//! The owner opens the page of a result before accepting it. All through the real program, with the
//! sandbox and the leash of real checks and one port that leads there. Only the last case has Orchard's own page.

mod program;

#[cfg(any(target_os = "macos", target_os = "linux"))]
mod tries {
    use std::{
        env,
        fs::{self, File},
        io::{Read, Write},
        net::{TcpListener, TcpStream},
        path::Path,
        process::Command,
        thread::sleep,
        time::{Duration, Instant},
    };

    use super::program::*;
    use serde_json::{Value, json};

    const BUILD: &str = "Implement";
    const FINISH: &str = "\
call take_messages {}
append quiet.txt Nothing rings.
call finish_phase {\"summary\": \"Quiet\", \"gaps\": [], \"handled\": \"$ids\"}
finish
";
    const ASK: &str = "\
call take_messages {}
call request_help {\"kind\": \"clarification\", \"goal\": \"Test it\", \"situation\": \"One file.\", \"ask\": \"Where?\", \"blocking\": true, \"safeDefault\": \"Wait.\"}
finish
";
    /// Shows a file of the result, and prints what was asked for. `/leave` ends it. The second word is the address, the third another port.
    const SERVE: &str = "const [at, port] = process.argv.slice(1);\
        require('node:http').createServer((ask, answer) => { if (ask.url === '/leave') process.exit(3); \
        console.log(ask.url); answer.end(\
        require('node:fs').readFileSync('quiet.txt')); }).listen(+(port ?? process.env.PORT), at, \
        () => console.log('Ready.'))";

    fn serve(words: &[&str]) -> Value {
        let command = ["node", "-e", SERVE].iter().chain(words);
        json!({ "command": command.collect::<Vec<_>>(), "opens": "/needs" })
    }

    struct Shown {
        place: Place,
        orchard: Orchard,
        task: Value,
        how: Value,
        /// Several Orchards of tests would choose the same port now and then, and each is a stranger
        /// for the others. The owner has one.
        turn: File,
    }

    impl Shown {
        /// A result that waits, in a project with this way to try it.
        fn new(how: Value) -> Self {
            let place = Place::new();
            place.script("implement", FINISH);
            let orchard = Orchard::start(&place);
            Self::on(place, orchard, how)
        }

        /// The same, and Orchard waits at these points once it is told to.
        fn held(points: &str) -> (Self, Hold) {
            let place = Place::new();
            place.script("implement", FINISH);
            let (orchard, hold) = Orchard::start_and_hold_at(&place, points);
            (Self::on(place, orchard, serve(&["127.0.0.1"])), hold)
        }

        fn on(place: Place, orchard: Orchard, how: Value) -> Self {
            let project = orchard.add_project_with(&place, &json!([]));
            Self::of(place, orchard, &project, how)
        }

        fn of(place: Place, orchard: Orchard, project: &str, how: Value) -> Self {
            let path = format!("/api/projects/{project}/how-to-try");
            orchard.tap(&path, &json!({ "howToTry": how }));
            let id = orchard.add_task(project, "Quiet hours");
            orchard.start_phase(&id, BUILD);
            orchard.until_status(&id, BUILD, "result");
            let task = orchard.task(&id);
            let turn = File::create(env::temp_dir().join("orchard-tries-a-result.lock"));
            Self {
                place,
                orchard,
                task,
                how,
                turn: turn.unwrap(),
            }
        }

        fn start(&self) -> (String, Value) {
            let phase = phase(&self.task, BUILD);
            let mut body = json!({
                "requestId": new_id(), "resultId": phase["result"]["id"],
                "commit": phase["result"]["commit"], "howToTry": self.how,
            });
            if let Some(newest) = self.orchard.get("/api/previews").get(0) {
                body["newest"] = newest["id"].clone();
            }
            let path = format!("/api/phases/{}/preview", text(&phase["id"]));
            (path, body)
        }

        fn tap(&self) -> Value {
            self.turn.lock().unwrap();
            let (path, body) = self.start();
            self.orchard.tap(&path, &body)[0].clone()
        }

        fn stop(&self) {
            let id = self.orchard.get("/api/previews")[0]["id"].clone();
            let stop = json!({ "previewId": id });
            self.orchard.tap("/api/previews/stop", &stop);
        }

        fn until(&self, state: &str, seconds: u64) -> Value {
            let began = Instant::now();
            loop {
                let now = self.orchard.get("/api/previews")[0].clone();
                let link = now.get("address").is_some();
                assert_eq!(link, now["state"] == "open", "{now:#}");
                if now["state"] == state {
                    return now;
                }
                assert!(now["state"] != "ended", "{now:#}");
                assert!(began.elapsed().as_secs() < seconds, "{now:#}");
                sleep(Duration::from_millis(50));
            }
        }

        fn until_printed(&self, words: &str) -> Value {
            let began = Instant::now();
            loop {
                let now = self.orchard.get("/api/previews")[0].clone();
                if now["output"] == words {
                    return now;
                }
                assert!(began.elapsed().as_secs() < 30, "{now:#}");
                sleep(Duration::from_millis(50));
            }
        }

        fn why(&self) -> String {
            let ended = self.until("ended", 30);
            // Nothing of it is left once the page says so.
            let tries = fs::read_dir(self.place.data().join("checks")).unwrap();
            assert_eq!(tries.count(), 0);
            text(&ended["why"]).into()
        }

        /// The same for one that never gets a link. A link stays for two seconds at least.
        fn why_no_link(&self) -> String {
            let began = Instant::now();
            loop {
                let now = self.orchard.get("/api/previews")[0].clone();
                assert!(now["state"] != "open", "{now:#}");
                assert!(now.get("address").is_none(), "{now:#}");
                if now["state"] == "ended" {
                    return self.why();
                }
                assert!(began.elapsed().as_secs() < 30, "{now:#}");
                sleep(Duration::from_millis(20));
            }
        }

        fn task_path(&self, what: &str) -> String {
            format!("/api/tasks/{}/{what}", text(&self.task["id"]))
        }

        fn accept(&self) {
            self.orchard.accept(text(&self.task["id"]), BUILD, false);
        }
    }

    /// The name and the port of a link.
    fn parts(open: &Value) -> (String, u16) {
        let address = text(&open["address"]).strip_prefix("http://").unwrap();
        let (host, _) = address.split_once('/').unwrap();
        let (_, port) = host.split_once(':').unwrap();
        (host.to_owned(), port.parse().unwrap())
    }

    /// What a browser gets there.
    fn page(open: &Value, path: &str) -> String {
        let (host, port) = parts(open);
        let mut there = TcpStream::connect(("127.0.0.1", port)).unwrap();
        let limit = Some(Duration::from_secs(20));
        there.set_read_timeout(limit).unwrap();
        let ask = format!("GET {path} HTTP/1.1\r\nHost: {host}\r\nConnection: close\r\n\r\n");
        there.write_all(ask.as_bytes()).unwrap();
        let mut said = Vec::new();
        there.read_to_end(&mut said).unwrap();
        String::from_utf8_lossy(&said).into_owned()
    }

    fn archive(shown: &Shown) -> (Value, Value) {
        let project = text(&shown.task["projectId"]);
        let path = format!("/api/projects/{project}/archive");
        let card = shown.orchard.get(&path);
        let seen = json!({ "requestId": new_id(), "newest": card["newest"], "openTasks": card["openTasks"],
            "stops": [], "pullRequests": [], "waitedForBy": [] });
        (shown.orchard.tap(&path, &seen)[0].clone(), seen)
    }

    #[cfg_attr(on_a_mac_too, doc = "Another sandbox and leash, and who has a port")]
    #[test]
    fn archiving_a_stopped_preview_allows_a_fresh_try_elsewhere() {
        let shown = Shown::new(serve(&["127.0.0.1"]));
        let old = shown.tap();
        shown.until("open", 30);
        shown.stop();
        assert_eq!(shown.why(), "You stopped it.");
        archive(&shown);

        let other = Place::new();
        let project = shown.orchard.add_project_with(&other, &json!([]));
        drop(shown.turn);
        let next = Shown::of(shown.place, shown.orchard, &project, shown.how);
        assert_eq!(next.orchard.get("/api/previews"), json!([]));
        let (path, mut stale) = next.start();
        stale["newest"] = old["id"].clone();
        assert_eq!(next.orchard.refused(&path, &stale).0, 409);
        assert_eq!(next.tap()["projectId"], project);
        next.until("open", 30);
        next.stop();
        assert_eq!(next.why(), "You stopped it.");
    }

    #[test]
    fn an_archived_preview_keeps_its_slot_until_cleanup_and_then_disappears() {
        let (shown, hold) = Shown::held("preview over");
        shown.tap();
        let open = shown.until("open", 30);
        let (_, port) = parts(&open);
        hold.on();
        let (gone, _) = archive(&shown);
        hold.until_there();
        let other = Place::new();
        let project = shown.orchard.add_project_with(&other, &json!([]));
        let next = Shown::of(shown.place, shown.orchard, &project, shown.how);
        let orchard = &next.orchard;
        let stop = json!({ "previewId": open["id"] });
        assert_eq!(orchard.tap("/api/previews/stop", &stop), json!([]));
        let (path, body) = next.start();
        let (_, why) = orchard.refused(&path, &body);
        assert!(why.contains("still stopping"), "{why}");
        let delete = format!("/api/projects/{}/delete", text(&gone["id"]));
        let confirm =
            json!({ "pause": gone["pause"], "name": gone["name"], "onlyHere": gone["onlyHere"] });
        assert!(
            orchard
                .refused(&delete, &confirm)
                .1
                .contains("still stopping")
        );
        hold.go_on();
        let began = Instant::now();
        loop {
            let (status, said) = orchard.try_tap(&delete, &confirm).unwrap();
            if status == 200 {
                break;
            }
            assert!(
                began.elapsed().as_secs() < 30 && text(&said["message"]).contains("still stopping"),
                "{said}"
            );
            sleep(Duration::from_millis(50));
        }
        assert!(TcpListener::bind(("127.0.0.1", port)).is_ok());
        assert_eq!(orchard.get("/api/previews"), json!([]));
        assert_eq!(orchard.tap(&path, &body)[0]["projectId"], project);
        next.until("open", 30);
        next.stop();
        assert_eq!(next.why(), "You stopped it.");
    }

    #[test]
    fn restoring_a_project_does_not_replay_its_start_or_archive() {
        let shown = Shown::new(serve(&["127.0.0.1"]));
        let orchard = &shown.orchard;
        let (path, start) = shown.start();
        shown.turn.lock().unwrap();
        orchard.tap(&path, &start);
        shown.until("open", 30);
        shown.stop();
        shown.why();
        let (gone, seen) = archive(&shown);
        let project = text(&gone["id"]);
        orchard.tap(
            &format!("/api/projects/{project}/bring-back"),
            &json!({ "pause": gone["pause"] }),
        );
        assert_eq!(orchard.refused(&path, &start).0, 409);
        assert_eq!(orchard.get("/api/previews"), json!([]));
        let (_, fresh) = shown.start();
        orchard.tap(&path, &fresh);
        let open = shown.until("open", 30);
        orchard.tap(&format!("/api/projects/{project}/archive"), &seen);
        assert_eq!(orchard.get("/api/previews")[0]["address"], open["address"]);
        shown.stop();
        assert_eq!(shown.why(), "You stopped it.");
    }

    #[cfg_attr(on_a_mac_too, doc = "Another sandbox and leash, and who has a port")]
    #[test]
    fn the_owner_opens_the_page_of_a_result_and_stops_it() {
        let shown = Shown::new(serve(&["127.0.0.1"]));
        let orchard = &shown.orchard;
        assert_eq!(orchard.get("/api/previews"), json!([]));
        let (path, body) = shown.start();
        for (field, wrong) in [
            ("commit", json!("0".repeat(40))),
            ("resultId", json!("x")),
            ("howToTry", serve(&["::1"])),
            ("newest", json!("x")),
        ] {
            let mut stale = body.clone();
            stale[field] = wrong;
            assert_eq!(orchard.refused(&path, &stale).0, 409, "{field}");
        }
        assert_eq!(orchard.get("/api/previews"), json!([]), "nothing started");

        shown.turn.lock().unwrap();
        let first = orchard.tap(&path, &body)[0].clone();
        assert_eq!(first["state"], "starting");
        assert_eq!(first["title"], "Quiet hours");
        let open = shown.until("open", 30);
        let (host, port) = parts(&open);
        assert!(host.starts_with("try-") && host.contains(".localhost:"));
        assert!((21800..=21899).contains(&port), "{port}");
        assert!(text(&open["address"]).ends_with("/needs"));
        assert!(page(&open, "/needs").ends_with("Nothing rings.\n"));
        // What the program prints comes while it is open. The owner has no terminal of it.
        let open = shown.until_printed("Ready.\n/needs\n");
        assert_eq!(open["state"], "open", "{open:#}");

        // The same tap finds it, and no other tap starts a second one.
        assert_eq!(orchard.tap(&path, &body)[0], open);
        let mut other = body.clone();
        other["commit"] = json!("0".repeat(40));
        let (_, why) = orchard.refused(&path, &other);
        assert!(why.contains("already sent with something else"), "{why}");
        let (_, why) = orchard.refused(&path, &shown.start().1);
        assert!(why.contains("\"Quiet hours\" in Bells is open"), "{why}");

        shown.stop();
        assert_eq!(shown.why(), "You stopped it.");
        let ended = orchard.get("/api/previews")[0].clone();
        assert_eq!(ended["output"], "Ready.\n/needs\n");
        assert!(TcpStream::connect(("127.0.0.1", port)).is_err());

        // It is no evidence, and the next one has another name.
        let now = orchard.task(text(&shown.task["id"]));
        for field in ["status", "result", "checks", "evidence"] {
            let of = |task| phase(task, BUILD)[field].clone();
            assert_eq!(of(&now), of(&shown.task), "{field}");
        }
        shown.tap();
        assert_ne!(parts(&shown.until("open", 30)).0, host);
        let Shown { place, orchard, .. } = shown;
        assert!(orchard.stop().success());
        assert_eq!(place.processes(&[]), Vec::<String>::new());
        let orchard = Orchard::start(&place);
        assert_eq!(orchard.get("/api/previews"), json!([]));
    }

    /// The disk is played by a file, in millions of bytes.
    #[test]
    fn it_waits_for_room_and_ends_when_there_is_none_left() {
        let place = Place::new();
        place.script("implement", FINISH);
        let disk = place.path("disk");
        let free = |millions: u64| {
            let new = disk.with_extension("new");
            fs::write(&new, format!("{millions} 500000")).unwrap();
            fs::rename(new, &disk).unwrap();
        };
        free(200_000);
        let limits = format!("{LIMITS}|look for room=100");
        let more = [
            ("ORCHARD_DISK", disk.to_str().unwrap()),
            ("ORCHARD_LIMITS", &limits),
        ];
        let program = own(env!("CARGO_BIN_EXE_orchard"));
        let orchard = Orchard::start_with(&program, &place, &more);
        let shown = Shown::on(place, orchard, serve(&["127.0.0.1"]));
        free(5_000);
        shown.tap();
        let says = "The disk has 5 GB free, and this needs 10.1 GB, so it runs by itself once there \
                    is room.";
        shown.until_printed(says);
        shown.stop();
        assert_eq!(shown.until("ended", 30)["why"], "You stopped it.");
        assert!(
            !shown.place.data().join("checks").exists(),
            "nothing of it was made"
        );

        shown.tap();
        shown.until_printed(says);
        free(400);
        shown.until_printed(&says.replace("has 5 GB", "has 0.4 GB"));
        free(200_000);
        let open = shown.until("open", 60);
        assert!(!open.to_string().contains("GB free"), "{open:#}");
        assert!(page(&open, "/").contains("Nothing rings."));
        free(400);
        let why = shown.why();
        assert!(
            why.starts_with("Orchard stopped it, because the disk"),
            "{why}"
        );
    }

    #[cfg_attr(on_a_mac_too, doc = "Another sandbox and leash, and who has a port")]
    #[test]
    fn an_orchard_that_is_killed_leaves_nothing_of_it() {
        let shown = Shown::new(serve(&["127.0.0.1"]));
        shown.tap();
        let (_, port) = parts(&shown.until("open", 30));
        let Shown { place, orchard, .. } = shown;
        orchard.signal("-KILL");
        orchard.died();
        let began = Instant::now();
        let left = || (place.processes(&[]), TcpListener::bind(("127.0.0.1", port)));
        while !matches!(left(), (all, Ok(_)) if all.is_empty()) {
            assert!(began.elapsed().as_secs() < 30, "{:?}", left());
            sleep(Duration::from_millis(50));
        }
        let orchard = Orchard::start(&place);
        assert_eq!(orchard.get("/api/previews"), json!([]));
        let tries = fs::read_dir(place.data().join("checks")).unwrap();
        assert_eq!(tries.count(), 0);
    }

    /// Orchard has the port, so nobody else gets it. If somebody has it before, Orchard takes another.
    #[cfg(target_os = "linux")]
    #[test]
    fn no_other_program_can_have_its_port() {
        let shown = Shown::new(serve(&["127.0.0.1"]));
        shown.tap();
        let (_, port) = parts(&shown.until("open", 30));
        for at in ["127.0.0.1", "0.0.0.0", "::1", "::"] {
            assert!(TcpListener::bind((at, port)).is_err(), "{at}");
        }
        shown.stop();
        assert_eq!(shown.why(), "You stopped it.");
        // At `::1` a browser would meet it instead. If neither works, another program was faster.
        let stranger = ["::1", "127.0.0.1"].map(|at| TcpListener::bind((at, port)));
        shown.tap();
        let open = shown.until("open", 30);
        assert_ne!(parts(&open).1, port);
        assert!(page(&open, "/needs").ends_with("Nothing rings.\n"));
        drop(stranger);
    }

    /// Whoever got its number while the link is still there would be taken for the result.
    #[cfg(target_os = "linux")]
    #[test]
    fn a_program_that_ends_by_itself_leaves_its_port_only_after_the_link() {
        let (shown, hold) = Shown::held("preview over");
        shown.tap();
        let open = shown.until("open", 30);
        let (_, port) = parts(&open);
        hold.on();
        let mut leaves = TcpStream::connect(("127.0.0.1", port)).unwrap();
        leaves
            .write_all(b"GET /leave HTTP/1.1\r\nHost: x\r\n\r\n")
            .unwrap();
        hold.until_there();
        let now = shown.orchard.get("/api/previews")[0].clone();
        assert_eq!(now["address"], open["address"], "{now:#}");
        let is_free = || TcpListener::bind(("127.0.0.1", port)).is_ok();
        assert!(!is_free());
        hold.go_on();
        let why = shown.why();
        assert_eq!(why, "The program ended by itself with exit code 3.");
        assert!(is_free());
    }

    #[cfg(target_os = "macos")]
    #[cfg_attr(on_a_mac_too, doc = "Only a Mac shares its ports with the sandbox")]
    #[test]
    fn another_program_on_its_port_ends_it() {
        let shown = Shown::new(serve(&["127.0.0.1"]));
        shown.tap();
        let (_, port) = parts(&shown.until("open", 30));
        let _stranger = TcpListener::bind(("::1", port)).unwrap();
        let why = shown.why();
        assert!(why.contains("something else listens on its port"), "{why}");
    }

    #[test]
    fn a_decided_result_is_not_shown_any_more() {
        let shown = Shown::new(serve(&["127.0.0.1"]));
        shown.tap();
        shown.until("open", 30);
        shown.orchard.accept(text(&shown.task["id"]), BUILD, false);
        let why = shown.why();
        assert!(why.contains("is decided"), "{why}");
        let (path, body) = shown.start();
        assert_eq!(shown.orchard.refused(&path, &body).0, 409);
    }

    #[test]
    fn a_result_of_a_dropped_task_is_not_shown() {
        let shown = Shown::new(serve(&["127.0.0.1"]));
        shown.tap();
        shown.until("open", 30);
        let drop = dropping(&shown.task);
        shown.orchard.tap(&shown.task_path("drop"), &drop);
        let why = shown.why();
        assert!(why.contains("is decided"), "{why}");
        let (path, body) = shown.start();
        assert_eq!(shown.orchard.refused(&path, &body).0, 409);
    }

    /// The question comes from the worker for the new design. Nobody can decide the old result.
    #[test]
    fn a_result_for_an_older_design_is_not_shown() {
        let shown = Shown::new(serve(&["127.0.0.1"]));
        let orchard = &shown.orchard;
        let asks = format!("{FINISH}\n== run 2\n{ASK}");
        shown.place.script("implement", &asks);
        let id = text(&shown.task["id"]);
        let edit = json!({ "text": DESIGN.replace("New cases live beside the code.", "Bells."), "after": 1 });
        orchard.tap(&shown.task_path("design"), &edit);
        let approve = approval(&orchard.task(id));
        orchard.tap(&shown.task_path("approve"), &approve);
        let (path, body) = shown.start();
        assert_eq!(orchard.refused(&path, &body).0, 409);
        orchard.until(id, BUILD, |phase| {
            phase["status"] == "continue" && phase.get("handoffBlocked").is_none()
        });
        orchard.resume(id, BUILD);
        orchard.until_status(id, BUILD, "asks");
        let now = phase(&orchard.task(id), BUILD)["result"]["id"].clone();
        assert_eq!(now, body["resultId"], "it is still on screen");
        assert_eq!(orchard.refused(&path, &body).0, 409);
    }

    /// Orchard looked who listens, and the owner taps before it says so.
    #[test]
    fn no_link_comes_after_a_stop_or_a_decision() {
        for stops in [true, false] {
            let (shown, hold) = Shown::held("preview answers");
            hold.on();
            shown.tap();
            hold.until_there();
            let told = shown.orchard.events();
            match stops {
                true => shown.stop(),
                false => shown.accept(),
            }
            // Other pages hear of a stop at once, and not only when its program is gone.
            let project = text(&shown.task["projectId"]);
            let is_told = |line: &str| line.starts_with("data:") && line.contains(project);
            while !is_told(&told.recv_timeout(Duration::from_secs(10)).unwrap()) {}
            hold.go_on();
            let why = shown.why_no_link();
            let known = if stops {
                "You stopped it."
            } else {
                "This result is decided"
            };
            assert!(why.starts_with(known), "{why}");
        }
    }

    #[test]
    fn nothing_starts_once_nobody_wants_it_any_more() {
        for stops in [true, false] {
            let (shown, hold) = Shown::held("preview prepared|preview started");
            hold.on();
            shown.tap();
            hold.until_there();
            match stops {
                true => shown.stop(),
                false => shown.accept(),
            }
            // Orchard would wait again after it started the program.
            hold.on();
            hold.go_on();
            shown.why_no_link();
            assert!(!hold.is_there());
        }
    }

    /// The owner's own server answers on that port, and would be taken for the result. In its own
    /// network the program can have the same number, so Orchard waits for two minutes. Here the
    /// owner stops it before.
    #[cfg(target_os = "linux")]
    #[test]
    fn a_program_that_ignores_its_port_gets_no_link() {
        let own = TcpListener::bind("127.0.0.1:0").unwrap();
        own.set_nonblocking(true).unwrap();
        let port = own.local_addr().unwrap().port().to_string();
        let shown = Shown::new(serve(&["127.0.0.1", &port]));
        shown.tap();
        shown.until_printed("Ready.\n");
        let began = Instant::now();
        while began.elapsed() < Duration::from_secs(3) {
            let now = shown.orchard.get("/api/previews")[0].clone();
            assert_eq!(now["state"], "starting", "{now:#}");
            assert!(now.get("address").is_none(), "{now:#}");
            sleep(Duration::from_millis(50));
        }
        assert!(own.accept().is_err(), "nobody asked the owner's server");
        shown.stop();
        assert_eq!(shown.why_no_link(), "You stopped it.");
    }

    /// The same where the program shares the network of the computer.
    #[cfg(target_os = "macos")]
    #[cfg_attr(on_a_mac_too, doc = "Only a Mac shares its ports with the sandbox")]
    #[test]
    fn a_program_that_ignores_its_port_gets_no_link() {
        let own = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = own.local_addr().unwrap().port().to_string();
        let shown = Shown::new(serve(&["127.0.0.1", &port]));
        shown.tap();
        let why = shown.why_no_link();
        assert_eq!(why, "The program ended by itself with exit code 1.");
        let ended = shown.orchard.get("/api/previews")[0].clone();
        assert!(text(&ended["output"]).contains("EPERM"), "{ended:#}");
    }

    /// Nobody else is in its network, so no other computer can open it.
    #[cfg(target_os = "linux")]
    #[test]
    fn a_program_that_listens_on_all_addresses_is_open_for_this_computer_only() {
        let shown = Shown::new(serve(&["0.0.0.0"]));
        shown.tap();
        let open = shown.until("open", 30);
        assert!(page(&open, "/needs").ends_with("Nothing rings.\n"));
        let (_, port) = parts(&open);
        // Every address of 127 is this computer. A server on all addresses would answer here too.
        assert!(TcpStream::connect(("127.0.0.2", port)).is_err());
    }

    #[cfg(target_os = "macos")]
    #[cfg_attr(on_a_mac_too, doc = "Only a Mac shares its ports with the sandbox")]
    #[test]
    fn a_program_for_the_whole_network_gets_no_link() {
        let shown = Shown::new(serve(&["0.0.0.0"]));
        shown.tap();
        let why = shown.why_no_link();
        assert!(why.contains("listens on all addresses"), "{why}");
    }

    /// Everything together, from the last commit of this checkout. It downloads the page's packages
    /// first, so it is started by hand:
    ///
    /// ```sh
    /// mise exec -- cargo test -p orchard-host --test try-a-result own_page -- --ignored
    /// ```
    #[test]
    #[ignore = "needs the network"]
    fn orchards_own_page_opens_from_a_result() {
        let place = Place::new();
        place.script("implement", FINISH);
        let own = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
        // A copy of its own, so nothing here ever reaches the real one.
        fs::remove_dir_all(place.repo()).unwrap();
        let prepared = place.data().join("prepared");
        let run = |program: &str, args: &[&str], folder: &Path| {
            let mut command = Command::new(program);
            command.args(args).current_dir(folder);
            command.env("MISE_TRUSTED_CONFIG_PATHS", folder);
            command.env("XDG_CACHE_HOME", &prepared);
            assert!(command.status().unwrap().success(), "{program} {args:?}");
        };
        let repo = place.repo().to_str().unwrap().to_owned();
        run("git", &["clone", "--quiet", ".", &repo], &own);
        run("git", &["checkout", "--quiet", "-B", "main"], &place.repo());
        let orchard = Orchard::start(&place);
        let project = orchard.add_project_with(&place, &json!([]));
        // The name of the project is known only now.
        let of_project = prepared.join(&project);
        let store = of_project.join("pnpm-store");
        let store = store.to_str().unwrap();
        let fetch = ["--dir", "web", "fetch", "--store-dir", store];
        run("pnpm", &fetch, &place.repo());
        fs::rename(prepared.join("pnpm"), of_project.join("pnpm")).unwrap();

        let start = "node web/scripts/offline.mjs && cd web \
                     && exec node_modules/.bin/vite --mode mock";
        let how = json!({
            "command": ["sh", "-c", start], "opens": "/needs#code=orchard-demo",
            "note": "This shows sample data.",
        });
        let shown = Shown::of(place, orchard, &project, how);
        shown.tap();
        let open = shown.until("open", 120);
        let address = text(&open["address"]);
        assert!(address.ends_with("/needs#code=orchard-demo"), "{address}");
        assert!(page(&open, "/needs").contains("<title>Orchard"));
        assert!(page(&open, "/src/main.tsx").contains("200 OK"));
        assert!(page(&open, "/api/session").contains("\"signedIn\":false"));
        shown.stop();
        assert_eq!(shown.why(), "You stopped it.");
    }
}
