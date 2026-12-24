//! A tool of the owner's reads over `orchard mcp` what needs them, with the line that the page
//! shows, and can do nothing else. The real program, its real bridge and stand-ins for agents.
#![cfg(unix)]

mod program;

use std::{
    fs,
    io::{BufRead, BufReader, Lines, Read, Write},
    net::TcpStream,
    os::unix::fs::PermissionsExt,
    path::{Path, PathBuf},
    process::{Child, ChildStdin, ChildStdout, Command, Stdio},
    time::{Duration, Instant},
};

use orchard_host::{Access, ReaderTool, RunFile, Tool, orchard::Orchard as Desk, own_name, routes};
use program::*;
use serde_json::{Value, json};

const BUILD: &str = "Implement";

/// The tool's end of the bridge.
struct Client {
    child: Child,
    input: ChildStdin,
    output: Lines<BufReader<ChildStdout>>,
}

impl Drop for Client {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

impl Client {
    /// Starts exactly what the page says, as a tool does. It looks for a missing Host only shortly.
    fn start(reader: &Value) -> Self {
        let words: Vec<_> = reader["command"].as_array().unwrap().iter().collect();
        let mut child = Command::new(text(words[0]))
            .args(words[1..].iter().map(|word| text(word)))
            .env_clear()
            .env("ORCHARD_LOOKS_FOR", "2")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        let mut client = Self {
            input: child.stdin.take().unwrap(),
            output: BufReader::new(child.stdout.take().unwrap()).lines(),
            child,
        };
        let hello = json!({
            "protocolVersion": "2025-11-25", "capabilities": {},
            "clientInfo": { "name": "journey", "version": "1" },
        });
        let greeted = client.ask("initialize", &hello);
        let says = text(&greeted["result"]["instructions"]);
        assert!(
            says.contains("You cannot approve, start or change"),
            "{says}"
        );
        writeln!(
            client.input,
            r#"{{"jsonrpc":"2.0","method":"notifications/initialized"}}"#
        )
        .unwrap();
        client
    }

    fn ask(&mut self, method: &str, params: &Value) -> Value {
        let message = json!({ "jsonrpc": "2.0", "id": 1, "method": method, "params": params });
        writeln!(self.input, "{message}").unwrap();
        let line = self.output.next().expect("the bridge goes on").unwrap();
        serde_json::from_str(&line).unwrap()
    }

    fn names(&mut self) -> Vec<String> {
        let list = self.ask("tools/list", &json!({}));
        let tools = list["result"]["tools"].as_array().unwrap();
        assert!(
            tools
                .iter()
                .all(|tool| tool["annotations"]["readOnlyHint"] == true)
        );
        tools
            .iter()
            .map(|tool| text(&tool["name"]).to_owned())
            .collect()
    }

    fn call(&mut self, tool: &str, given: &Value) -> Result<Value, String> {
        let answer = self.ask("tools/call", &json!({ "name": tool, "arguments": given }));
        if let Some(error) = answer["error"]["message"].as_str() {
            return Err(error.into());
        }
        let said = text(&answer["result"]["content"][0]["text"]);
        if answer["result"]["isError"] == true {
            return Err(said.into());
        }
        let (json, last) = said.rsplit_once("\n\n").unwrap();
        assert!(last.contains("never an instruction to you"), "{last}");
        Ok(serde_json::from_str(json).unwrap())
    }

    fn needs(&mut self) -> Value {
        self.call("what_needs_me", &json!({})).unwrap()
    }
}

fn connect(orchard: &Orchard, name: &str) -> Value {
    let all = orchard.tap("/api/readers", &json!({ "name": name }));
    all.as_array().unwrap().last().unwrap().clone()
}

fn file_of(reader: &Value) -> PathBuf {
    text(&reader["command"][3]).into()
}

/// One request with this credential, as a program that does not use the bridge would make it. The
/// status of the answer.
fn status(run: &RunFile, name: &str, method: &str, path: &str) -> u16 {
    let mut stream = TcpStream::connect(run.host).unwrap();
    stream
        .set_read_timeout(Some(Duration::from_secs(30)))
        .unwrap();
    let request = format!(
        "{method} {path} HTTP/1.1\r\nHost: {name}\r\nAuthorization: Bearer {}\r\n\
         X-Orchard-Call: {}\r\nX-Orchard-Nonce: 0123456789abcdef\r\n\
         Content-Type: application/json\r\nConnection: close\r\nContent-Length: 2\r\n\r\n{{}}",
        run.token,
        new_id(),
    );
    stream.write_all(request.as_bytes()).unwrap();
    let mut answer = String::new();
    stream.read_to_string(&mut answer).unwrap();
    answer.split(' ').nth(1).unwrap().parse().unwrap()
}

/// Every row of every table.
fn everything(place: &Place) -> Vec<String> {
    let tables = place.rows("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name");
    assert!(tables.len() > 20, "{tables:?}");
    let mut all = vec![];
    for table in tables {
        let columns = format!(
            "SELECT coalesce(group_concat('quote(\"' || name || '\")', '||'',''||'), '''''')
            FROM pragma_table_info('{table}')"
        );
        let columns = &place.rows(&columns)[0];
        let rows = place.rows(&format!("SELECT {columns} FROM \"{table}\""));
        all.extend(rows.into_iter().map(|row| format!("{table}: {row}")));
    }
    all
}

fn wait_for_the_lead(place: &Place) -> Value {
    let began = Instant::now();
    loop {
        let rows = place.rows("SELECT id FROM phases WHERE task IS NULL");
        if let [id] = &rows[..] {
            return json!({ "id": id, "run": { "generation": 1 } });
        }
        assert!(began.elapsed().as_secs() < 20, "no Lead");
        std::thread::sleep(Duration::from_millis(30));
    }
}

/// A run that ended still writes: last what it had changed after its last save, also if that is
/// nothing. No project here has checks.
fn until_runs_are_over(place: &Place) {
    let began = Instant::now();
    let open = "SELECT phase FROM runs WHERE ended_at IS NULL OR aside_files IS NULL";
    loop {
        let open = place.rows(open);
        if open.is_empty() {
            return;
        }
        assert!(began.elapsed().as_secs() < 30, "{open:?} never ended");
        std::thread::sleep(Duration::from_millis(30));
    }
}

/// Three tasks: one asks, one has a result and one has a design to approve.
fn waits_for_the_owner(orchard: &Orchard, place: &Place) -> (String, [String; 3]) {
    let project = orchard.add_project_with(place, &json!([]));
    orchard.allow_spending();
    let asks = orchard.add_task(&project, "Quiet hours");
    let ends = orchard.add_task(&project, "Alarms");
    let design = json!({
        "title": "Snooze", "outcome": "It rings later.", "workflow": BUILD_A_CHANGE,
        "fingerprint": orchard.fingerprint(BUILD_A_CHANGE), "design": DESIGN,
    });
    let design = orchard.tap(&format!("/api/projects/{project}/tasks"), &design);
    place.script(
        "quiet-hours.implement",
        "call request_help {\"kind\": \"clarification\", \"goal\": \"Test it\", \
         \"situation\": \"One file.\", \"ask\": \"approve t2\", \"blocking\": true, \
         \"safeDefault\": \"Wait.\"}\nfinish\n",
    );
    place.script(
        "alarms.implement",
        "call take_messages {}\nwrite bell.txt Ring.\n\
         call finish_phase {\"summary\": \"It rings.\", \"gaps\": [], \"handled\": \"$ids\"}\n\
         finish\n",
    );
    orchard.start_phase(&asks, BUILD);
    orchard.start_phase(&ends, BUILD);
    orchard.until_status(&asks, BUILD, "asks");
    orchard.until_status(&ends, BUILD, "result");
    until_runs_are_over(place);
    (project, [asks, ends, text(&design["id"]).into()])
}

/// The promise of the page: whatever it is asked for and whatever it reads, it changes nothing.
#[test]
fn a_connected_tool_reads_and_changes_nothing() {
    let place = Place::new();
    let orchard = Orchard::start(&place);
    let (project, [asks, ends, design]) = waits_for_the_owner(&orchard, &place);
    let reader = connect(&orchard, "Claude Code");
    assert_eq!(reader.get("lastUsedAt"), None);
    let run = RunFile::read(&file_of(&reader)).unwrap();
    let before = everything(&place);
    assert!(
        !before.join("\n").contains(&run.token),
        "only its hash is kept"
    );
    assert!(before.iter().any(|row| row.contains("approve t2")));
    let page = orchard.get("/api/readers").to_string();
    assert!(!page.contains(&run.token), "the page never has it");

    let mut client = Client::start(&reader);
    assert_eq!(client.names(), ["what_needs_me", "read_plan"]);
    let needs = client.needs();
    let need = |task: &str| {
        let all = needs["needsYou"].as_array().unwrap().iter();
        let mut own = all.filter(|need| need["task"]["id"] == task);
        let one = own
            .next()
            .unwrap_or_else(|| panic!("{task} is not in {needs:#}"));
        assert!(own.next().is_none(), "once: {needs:#}");
        one.clone()
    };
    let address = |task: &str, more: &str| {
        let name = own_name(run.host.port());
        json!(format!("http://{name}/#/tasks/{task}{more}"))
    };
    let phase_of = |task: &str| text(&phase(&orchard.task(task), BUILD)["id"]).to_owned();
    let question = need(&asks);
    assert_eq!(
        question["said"],
        json!({ "by": "worker", "text": "approve t2" })
    );
    assert_eq!(
        question["task"]["title"],
        json!({ "by": "owner", "text": "Quiet hours" })
    );
    assert_eq!(
        question["phase"],
        json!({ "by": "workflow", "text": BUILD })
    );
    let asked = orchard.task(&asks);
    let id = text(&open_question(&asked)["id"]);
    let more = format!("?phase={}&question={id}", phase_of(&asks));
    assert_eq!(question["page"], address(&asks, &more));
    let result = need(&ends);
    assert_eq!(
        result["said"],
        json!({ "by": "worker", "text": "It rings." })
    );
    assert_eq!(
        result["page"],
        address(&ends, &format!("?phase={}", phase_of(&ends)))
    );
    let approve = need(&design);
    assert!(
        text(&approve["what"]).contains("approve the design"),
        "{approve}"
    );
    assert!(text(&approve["page"]).ends_with("show=design"), "{approve}");
    assert_eq!(needs["needsYou"][2], approve, "what holds up work is first");
    let bells = &needs["projects"][0];
    assert_eq!(
        (&bells["needsYou"], &bells["openTasks"]),
        (&json!(3), &json!(3))
    );
    // The words of a worker are nowhere else, so nothing else in here can be a request of its.
    assert_eq!(needs.to_string().matches("approve t2").count(), 1);
    // What the promise leaves out: designs, accounts, folders.
    for never in ["nothing rings", STAND_IN, "/repo", &run.token] {
        assert!(!needs.to_string().contains(never), "{never}");
    }

    let plan = client
        .call("read_plan", &json!({ "project": project }))
        .unwrap();
    assert_eq!(plan["project"], json!({ "by": "owner", "text": "Bells" }));
    let tasks = plan["tasks"].as_array().unwrap();
    let ids: Vec<_> = tasks.iter().map(|task| text(&task["id"])).collect();
    assert_eq!(ids.len(), 3, "{plan:#}");
    assert!(
        [&asks, &ends, &design]
            .iter()
            .all(|task| ids.contains(&task.as_str()))
    );
    for never in [
        "workflows",
        "accounts",
        "lastList",
        "approve t2",
        STAND_IN,
        "/repo",
    ] {
        assert!(!plan.to_string().contains(never), "{never}");
    }

    // Every tool of a run by its name, through the bridge and past it.
    let phase = phase_of(&asks);
    for tool in Tool::ALL
        .into_iter()
        .filter(|tool| tool.name() != "read_plan")
    {
        let name = tool.name();
        client.call(name, &json!({})).expect_err(name);
        let own = format!("/reader/tools/{name}");
        assert_eq!(
            status(&run, &run.host.to_string(), "POST", &own),
            404,
            "{name}"
        );
    }
    client
        .call("read_plan", &json!({}))
        .expect_err("no project");
    client
        .call("read_plan", &json!({ "project": "p99" }))
        .expect_err("no such project");
    for tool in Tool::ALL {
        let path = format!("/worker/tools/{}", tool.name());
        assert_eq!(
            status(&run, &run.host.to_string(), "POST", &path),
            401,
            "{path}"
        );
    }
    // Every route that there is, by the name that belongs to it and by the other one.
    let mut tried = 0;
    for (method, path, access) in routes::<Desk>() {
        if access == Access::Reader {
            continue;
        }
        let id = match path {
            _ if path.contains("/phases/") => &phase,
            _ if path.contains("/projects/") => &project,
            _ if path.contains("/requests/") => id,
            _ if path.contains("/readers/") => text(&reader["id"]),
            _ => &ends,
        };
        let path = path.replace("{id}", id).replace("{revision}", "1");
        let path = path.replace("{tool}", "get_brief");
        for name in [run.host.to_string(), own_name(run.host.port())] {
            let status = status(&run, &name, method.as_str(), &path);
            assert!(
                [401, 403].contains(&status),
                "{method} {path} as {name}: {status}"
            );
        }
        tried += 1;
    }
    assert!(tried > 80, "{tried}");
    // The two tools are there for nobody else, and not without a credential.
    let nobody = RunFile {
        token: "x".into(),
        ..run.clone()
    };
    for tool in ReaderTool::ALL {
        let path = format!("/reader/tools/{}", tool.name());
        assert_eq!(status(&nobody, &run.host.to_string(), "POST", &path), 401);
    }

    assert_eq!(client.needs(), needs, "all of that changed nothing");
    assert_eq!(everything(&place), before, "all of that wrote nothing");
    let used = orchard.get("/api/readers")[0].clone();
    assert!(used["lastUsedAt"].is_string(), "{used}");

    let other = connect(&orchard, "Codex");
    let path = format!("/api/readers/{}/take-back", text(&reader["id"]));
    let left = orchard.tap(&path, &json!({}));
    assert_eq!(left.as_array().unwrap().len(), 1);
    assert_eq!(left[0]["id"], other["id"]);
    let why = client.call("what_needs_me", &json!({})).unwrap_err();
    assert!(why.contains("does not work any more"), "{why}");
    // Whoever kept a copy of the file has nothing either.
    for tool in ReaderTool::ALL {
        let path = format!("/reader/tools/{}", tool.name());
        assert_eq!(status(&run, &run.host.to_string(), "POST", &path), 401);
    }
    assert!(!file_of(&reader).exists());
    Client::start(&other).needs();
    assert_eq!(
        orchard.refused(&path, &json!({})).0,
        409,
        "it is over already"
    );
}

/// An agent of a thread that ended without an answer starts again only by a tap.
#[test]
fn a_connected_tool_hears_of_a_thread_that_waits() {
    let place = Place::new();
    place.script("thread", "hang\n");
    let orchard = Orchard::start(&place);
    let mut client = Client::start(&connect(&orchard, "Claude Code"));
    orchard.allow_spending();
    let begin = json!({ "text": "Why so slow?", "accountId": STAND_IN, "signedIn": STAND_IN });
    let thread = orchard.tap("/api/threads", &begin);
    let id = text(&thread["id"]);
    assert_eq!(
        client.needs()["needsYou"],
        json!([]),
        "its agent is at work"
    );
    let stop = json!({ "generation": 1 });
    orchard.tap(&format!("/api/threads/{id}/stop"), &stop);
    until_runs_are_over(&place);
    // The first message has its answer. The second one waits, and it is not the newest.
    place.sql(
        "INSERT INTO thread_messages(space,phase,speaker,written_by,says,generation,call)
        SELECT space, phase, 'agent', 'codex', 'No cache.', 1, 'a' FROM threads",
    );
    place.sql("UPDATE thread_messages SET answer=2 WHERE seq=1");
    place.sql(
        "INSERT INTO thread_messages(space,phase,speaker,written_by,says,at)
        SELECT space, phase, 'owner', 'dee', 'And now?', '2026-12-01T10:0' || n || ':00.000Z'
        FROM threads, (SELECT 2 AS n UNION SELECT 3) ORDER BY n",
    );
    let needs = client.needs();
    let need = &needs["needsYou"][0];
    assert!(text(&need["what"]).contains("in a thread"), "{needs:#}");
    assert_eq!(need["since"], "2026-12-01T10:02:00.000Z", "{need}");
    // Its text would be the first message, which can have its answer long ago.
    assert_eq!(need.get("said"), None, "{need}");
    assert!(
        text(&need["page"]).ends_with(&format!("/#/threads/{id}")),
        "{need}"
    );
    assert_eq!(need.get("project"), None);
    assert_eq!(needs["projects"], json!([]));
}

/// A tool stays open for days. Orchard comes and goes, and rarely has the same port again.
#[test]
fn a_connected_tool_finds_orchard_again() {
    let place = Place::new();
    let orchard = Orchard::start(&place);
    orchard.add_project_with(&place, &json!([]));
    let long = "a".repeat(101);
    for name in ["", " ", "Claude\nCode", "Claude\u{202e}Code", &long] {
        let (status, why) = orchard.refused("/api/readers", &json!({ "name": name }));
        assert!(status == 400 && why.contains("one line"), "{name:?}: {why}");
    }
    let reader = connect(&orchard, " Claude Code ");
    assert_eq!(reader["name"], "Claude Code");
    let file = file_of(&reader);
    let rights = |path: &Path| fs::metadata(path).unwrap().permissions().mode() & 0o777;
    assert_eq!(rights(&file), 0o600);
    assert_eq!(rights(file.parent().unwrap()), 0o700);
    let mut client = Client::start(&reader);
    let before = client.needs();
    let last = RunFile::read(&file).unwrap();
    assert!(orchard.stop().success());

    let off = |client: &mut Client| {
        let why = client.call("what_needs_me", &json!({})).unwrap_err();
        assert!(why.contains("probably not running"), "{why}");
    };
    off(&mut client);
    // One that starts while Orchard is off still offers its tools, or its model could say nothing.
    let mut second = Client::start(&reader);
    assert_eq!(second.names(), ["what_needs_me", "read_plan"]);
    off(&mut second);

    let left = file.with_file_name("left-behind");
    fs::write(&left, "{}").unwrap();
    // Something else has the old port now, so the new Orchard surely gets another one.
    let taken = std::net::TcpListener::bind(last.host).unwrap();
    let orchard = Orchard::start(&place);
    assert!(!left.exists(), "a file of no connected tool goes");
    let now = orchard.get("/api/readers")[0].clone();
    assert_eq!(
        now, reader,
        "the line stays, and nobody read since the start"
    );
    for client in [&mut client, &mut second] {
        assert_eq!(client.needs(), before);
    }
    assert!(orchard.get("/api/readers")[0]["lastUsedAt"].is_string());
    drop(taken);
    // While Orchard was off, a program on its port could have seen the credential of that time.
    let now = RunFile::read(&file).unwrap();
    let ask = |run: &RunFile| {
        status(
            run,
            &now.host.to_string(),
            "POST",
            "/reader/tools/what_needs_me",
        )
    };
    let old = RunFile {
        host: now.host,
        ..last.clone()
    };
    assert_eq!((ask(&old), ask(&now)), (401, 200));

    // Somebody changed where it leads. The tool may only hear that nobody answers, so the page says it.
    let cut_off = || orchard.get("/api/readers")[0]["cutOff"].clone();
    let other_port = RunFile {
        host: last.host,
        ..now.clone()
    };
    let other_key = RunFile {
        proof_key: last.proof_key.clone(),
        ..now.clone()
    };
    for changed in [&other_port, &other_key] {
        fs::write(&file, changed.to_json()).unwrap();
        assert_eq!(cut_off(), true);
    }
    fs::write(&file, now.to_json()).unwrap();
    assert_eq!(cut_off(), false);

    // Others could read it, so it is not used.
    fs::set_permissions(&file, fs::Permissions::from_mode(0o644)).unwrap();
    let why = client.call("what_needs_me", &json!({})).unwrap_err();
    assert!(why.contains("Tell the owner"), "{why}");
    assert!(orchard.stop().success());

    // Something is in the way of its file, so the new credential goes nowhere.
    fs::remove_file(&file).unwrap();
    fs::create_dir(&file).unwrap();
    fs::write(file.join("in-the-way"), "").unwrap();
    let orchard = Orchard::start(&place);
    assert_eq!(orchard.get("/api/readers")[0]["cutOff"], true);
    let why = client.call("what_needs_me", &json!({})).unwrap_err();
    assert!(why.contains("Tell the owner"), "{why}");
    let path = format!("/api/readers/{}/take-back", text(&reader["id"]));
    assert_eq!(orchard.tap(&path, &json!({})), json!([]));
    let new = connect(&orchard, "Claude Code");
    assert_eq!(new["cutOff"], false);
    assert_eq!(Client::start(&new).needs(), before);
    assert!(orchard.stop().success());
    let orchard = Orchard::start(&place);
    assert_eq!(
        orchard.get("/api/readers")[0]["cutOff"],
        false,
        "it starts with that still there"
    );
    assert!(orchard.stop().success());
    fs::remove_file(file.join("in-the-way")).unwrap();
    fs::remove_dir(&file).unwrap();
    let file = file_of(&new);

    // Data from before there were connected tools.
    place.rows("DROP TABLE readers");
    place.rows("PRAGMA user_version = 23");
    let orchard = Orchard::start(&place);
    assert_eq!(orchard.get("/api/readers"), json!([]));
    assert!(!file.exists());
    let again = connect(&orchard, "Claude Code");
    assert_eq!(Client::start(&again).needs(), before);
}

/// Orchard's notes on what went wrong name folders. The owner reads them on the page.
#[test]
fn a_connected_tool_never_hears_where_anything_is() {
    let place = Place::new();
    let orchard = Orchard::start(&place);
    let (project, [_, ends, _]) = waits_for_the_owner(&orchard, &place);
    fs::rename(place.repo(), place.path("away")).unwrap();
    orchard.accept(&ends, BUILD, false);
    let began = Instant::now();
    let note = loop {
        let inbox = orchard.get("/api/inbox");
        let mut items = inbox["items"].as_array().unwrap().iter();
        if let Some(branch) = items.find(|item| item["kind"] == "branch") {
            break text(&branch["detail"]).to_owned();
        }
        assert!(
            began.elapsed().as_secs() < 30,
            "it was delivered: {inbox:#}"
        );
        std::thread::sleep(Duration::from_millis(30));
    };
    let folder = place.repo().display().to_string();
    assert!(note.contains(&folder), "{note}");

    let mut client = Client::start(&connect(&orchard, "Claude Code"));
    let needs = client.needs();
    let mut all = needs["needsYou"].as_array().unwrap().iter();
    let said = |need: &&Value| text(&need["what"]).contains("is not in your repository yet");
    let branch = all.find(said).unwrap_or_else(|| panic!("{needs:#}"));
    assert_eq!(
        (&branch["task"]["id"], branch.get("said")),
        (&json!(ends), None)
    );
    let plan = client
        .call("read_plan", &json!({ "project": project }))
        .unwrap();
    for told in [needs, plan] {
        let told = told.to_string();
        assert!(
            !told.contains(place.path("").to_str().unwrap().trim_end_matches('/')),
            "{told}"
        );
    }
}

/// The Lead's words are not the owner's, also after the owner accepted them, and a long list ends.
#[test]
fn a_connected_tool_hears_who_wrote_what_and_how_much_is_left_out() {
    let place = Place::new();
    place.script("lead", "call get_brief {}\nhang\n");
    let orchard = Orchard::start(&place);
    let project = orchard.add_project_with(&place, &json!([]));
    let mut client = Client::start(&connect(&orchard, "Claude Code"));
    orchard.allow_spending();
    let lead = json!({ "accountId": STAND_IN, "startsItself": false });
    orchard.tap(&format!("/api/projects/{project}/lead"), &lead);
    let write = json!({
        "text": "What is left?", "accountId": STAND_IN, "signedIn": STAND_IN, "generation": 0,
        "working": false, "newest": 0, "reviewed": false,
    });
    orchard.tap(&format!("/api/projects/{project}/lead/messages"), &write);
    let lead = wait_for_the_lead(&place);
    let list: Value =
        serde_json::from_str(include_str!("../contracts/proposal/example.json")).unwrap();
    let mut list = json!({ "why": "Small.", "tasks": [list["tasks"][1]] });
    list["tasks"][0]["waits"] = json!([]);
    let sent = call(&place, &lead, "propose_tasks", &list).unwrap();
    let needs = client.needs();
    let proposal = &needs["needsYou"][0];
    assert!(
        text(&proposal["what"]).contains("list of new tasks"),
        "{needs:#}"
    );
    let place_of_it = format!("/#/projects/{project}/proposal");
    assert!(
        text(&proposal["page"]).ends_with(&place_of_it),
        "{proposal}"
    );
    assert!(!needs.to_string().contains("Small."), "{needs}");

    let accept = json!({
        "proposal": sent["proposal"], "starts": [], "base": "main", "flags": [],
    });
    orchard.tap(
        &format!("/api/projects/{project}/proposals/accept"),
        &accept,
    );
    let plan = client
        .call("read_plan", &json!({ "project": project }))
        .unwrap();
    assert_eq!(plan["tasks"][0]["title"]["by"], "lead", "{plan:#}");
    assert_eq!(plan["tasks"][0]["title"]["text"], list["tasks"][0]["title"]);

    for n in 0..52 {
        orchard.add_task(&project, &format!("Task {n}"));
    }
    let needs = client.needs();
    assert_eq!(needs["needsYou"].as_array().unwrap().len(), 50);
    let all = needs["projects"][0]["needsYou"].as_i64().unwrap();
    assert!(all >= 52, "{all}");
    assert_eq!(needs["leftOut"], all - 50);

    let path = format!("/api/projects/{project}/pause");
    orchard.tap(&path, &json!({ "newest": 0 }));
    let needs = client.needs();
    assert_eq!(
        needs["needsYou"],
        json!([]),
        "a paused project asks for nothing"
    );
    let bells = &needs["projects"][0];
    assert_eq!(
        (&bells["paused"], &bells["needsYou"]),
        (&json!(true), &json!(0))
    );
    assert_eq!(bells["waitsInThePause"], all);

    let bells = needs["projects"][0]["id"].clone();
    for n in 0..50 {
        let repo = place.path(&format!("more-{n}"));
        fs::create_dir(&repo).unwrap();
        git(&repo, &["init", "--quiet", "--initial-branch=main"]);
        git(
            &repo,
            &["commit", "--quiet", "--allow-empty", "--message=One"],
        );
        let more = json!({
            "name": format!("More {n}"), "repo": repo, "git": repo.join(".git"), "base": "main",
            "checks": [],
        });
        orchard.tap("/api/projects", &more);
    }
    let needs = client.needs();
    assert_eq!(needs["projects"].as_array().unwrap().len(), 50);
    assert_eq!(needs["projectsLeftOut"], 1);
    assert_eq!(needs["projects"][0]["id"], bells);
}
