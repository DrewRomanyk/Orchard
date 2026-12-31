// Guards rights, leaves, data: a connected tool reads what it may and only leaves a draft, which becomes one task
// Runs with: rights
// In Orchard: no, A local port, and to start a sandbox
//! A tool of the owner's reads over `orchard mcp` what needs them, with the line that the page
//! shows. If they allow it, it also leaves drafts of new tasks for them. It can do nothing else. The
//! real program, its real bridge and stand-ins for agents.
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
const TOOLS: [&str; 3] = ["what_needs_me", "read_plan", "draft_task"];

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
            says.contains("You cannot approve, answer or start anything"),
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
        for tool in tools {
            let reads = tool["name"] != "draft_task";
            assert_eq!(tool["annotations"]["readOnlyHint"], reads, "{tool}");
        }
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
    send(run, name, method, path, &new_id(), &json!({})).0
}

fn send(
    run: &RunFile,
    name: &str,
    method: &str,
    path: &str,
    call: &str,
    body: &Value,
) -> (u16, String) {
    let body = body.to_string();
    let mut stream = TcpStream::connect(run.host).unwrap();
    stream
        .set_read_timeout(Some(Duration::from_secs(30)))
        .unwrap();
    let request = format!(
        "{method} {path} HTTP/1.1\r\nHost: {name}\r\nAuthorization: Bearer {}\r\n\
         X-Orchard-Call: {call}\r\nX-Orchard-Nonce: 0123456789abcdef\r\n\
         Content-Type: application/json\r\nConnection: close\r\n\
         Content-Length: {}\r\n\r\n{body}",
        run.token,
        body.len(),
    );
    stream.write_all(request.as_bytes()).unwrap();
    let mut answer = String::new();
    stream.read_to_string(&mut answer).unwrap();
    let status = answer.split(' ').nth(1).unwrap().parse().unwrap();
    (status, answer.split_once("\r\n\r\n").unwrap().1.into())
}

/// A new task as a tool writes it down.
fn draft(project: &str, title: &str) -> Value {
    json!({ "project": project, "title": title, "outcome": format!("{title} at dawn.") })
}

/// The second tap of the owner on a tool that reads already.
fn let_draft(orchard: &Orchard, reader: &Value, allow: bool) {
    let now = orchard.get("/api/readers");
    let mut now = now.as_array().unwrap().iter();
    let now = now.find(|one| one["id"] == reader["id"]).unwrap();
    let path = format!("/api/readers/{}/drafts", text(&reader["id"]));
    let set = json!({ "allow": allow, "choice": now["choice"] });
    orchard.tap(&path, &set);
}

fn numbers(orchard: &Orchard) -> Vec<i64> {
    let drafts = orchard.get("/api/drafts");
    let drafts = drafts.as_array().unwrap().iter();
    drafts
        .map(|draft| draft["number"].as_i64().unwrap())
        .collect()
}

/// Every row of every table, in a fresh read transaction for each comparison.
fn everything(place: &Place) -> Vec<String> {
    use sqlx::{ConnectOptions, Connection};
    tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .unwrap()
        .block_on(async {
            let mut database = sqlx::sqlite::SqliteConnectOptions::new()
                .filename(place.data().join("private/orchard.db"))
                .read_only(true)
                .connect()
                .await
                .unwrap();
            let mut snapshot = database.begin().await.unwrap();
            let tables: Vec<String> = sqlx::query_scalar(
                "SELECT name FROM sqlite_master WHERE type='table' ORDER BY name",
            )
            .fetch_all(&mut *snapshot)
            .await
            .unwrap();
            assert!(tables.len() > 20, "{tables:?}");
            let mut all = vec![];
            for table in tables {
                let columns: String = sqlx::query_scalar(
                    r#"SELECT coalesce(group_concat(printf('quote("%w")', name), '||'',''||'), quote(''))
                       FROM pragma_table_info(?)"#,
                )
                .bind(&table)
                .fetch_one(&mut *snapshot)
                .await
                .unwrap();
                let name = table.replace('"', "\"\"");
                let question = format!("SELECT {columns} FROM \"{name}\"");
                let rows: Vec<String> = sqlx::query_scalar(&question)
                    .fetch_all(&mut *snapshot)
                    .await
                    .unwrap();
                all.extend(rows.into_iter().map(|row| format!("{table}: {row}")));
            }
            snapshot.commit().await.unwrap();
            database.close().await.unwrap();
            all
        })
}

#[test]
fn a_fresh_snapshot_sees_each_value_in_each_row() {
    let place = Place::new();
    fs::create_dir(place.data()).unwrap();
    let mut schema = String::new();
    for n in 0..21 {
        schema.push_str(&format!("CREATE TABLE t{n}(value);"));
    }
    schema.push_str(
        r#"CREATE TABLE "a'b"("x""y", b, c);
           INSERT INTO "a'b" VALUES ('a,b', NULL, x'AB'), ('a,b', NULL, x'AB');
           INSERT INTO t9 VALUES (13);"#,
    );
    place.new_database(&schema);
    let row = "a'b: 'a,b',NULL,X'AB'";
    assert_eq!(everything(&place), [row, row, "t9: 13"]);
    place.rows("UPDATE t9 SET value = '13'");
    assert_eq!(everything(&place), [row, row, "t9: '13'"]);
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
        "title": "Snooze", "outcome": "It rings later.", "workflow": SMALL_CHANGE,
        "fingerprint": orchard.fingerprint(SMALL_CHANGE), "design": DESIGN,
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

/// Who wrote the pull request can steer what its reviewer says, and this tool is in no sandbox.
#[test]
fn a_connected_tool_hears_nothing_from_the_review_of_a_stranger() {
    let place = Place::new();
    let orchard = Orchard::start(&place);
    let (project, [asks, ends, design]) = waits_for_the_owner(&orchard, &place);
    let reader = connect(&orchard, "Claude Code");
    orchard.stop();
    for (task, whose) in [(&asks, "others_copy"), (&ends, "own_copy")] {
        place.sql(&format!(
            "INSERT INTO reviews(space,task,host,scope,name,version,base,read_at,whose)
            SELECT space,id,'github.com','tide/timer','12','c','b',0,'{whose}' FROM tasks
            WHERE id='{task}'"
        ));
    }
    let _orchard = Orchard::start(&place);
    let mut client = Client::start(&reader);
    let needs = client.needs();
    let all = needs["needsYou"].as_array().unwrap();
    let of = |task: &str| all.iter().find(|need| need["task"]["id"] == task).unwrap();
    assert!(text(&of(&asks)["what"]).starts_with("Answer a question."));
    assert_eq!(of(&asks).get("said"), None, "{needs:#}");
    assert!(!needs.to_string().contains("approve t2"));
    assert_eq!(of(&ends)["said"]["text"], "It rings.");

    // The title of such a task holds the author's, except for a stranger, of whom it has the number.
    let plan = client.call("read_plan", &json!({ "project": project }));
    let plan = plan.unwrap();
    let planned = plan["tasks"].as_array().unwrap();
    for all in [all, planned] {
        let by = |id: &str| {
            let one = all.iter().map(|one| one.get("task").unwrap_or(one));
            let one = one.clone().find(|one| one["id"] == id);
            one.unwrap()["title"]["by"].clone()
        };
        assert_eq!(
            [by(&asks), by(&ends), by(&design)],
            ["owner", "others", "owner"]
        );
    }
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
    assert_eq!(client.names(), TOOLS);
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
        text(&approve["what"]).contains("approve the brief"),
        "{approve}"
    );
    assert!(text(&approve["page"]).ends_with("show=design"), "{approve}");
    // Nothing holds up another task and all are as important, so the oldest is first.
    let since = |one: &Value| text(&one["since"]).to_owned();
    let all = needs["needsYou"].as_array().unwrap();
    assert!(all.is_sorted_by_key(since), "{needs:#}");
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
        "lists",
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
    // The three tools are there for nobody else, and not without a credential.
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
    assert_eq!(second.names(), TOOLS);
    off(&mut second);
    let why = second
        .call("draft_task", &draft("e1", "Sirens"))
        .unwrap_err();
    assert!(why.contains("No draft was left"), "{why}");

    let left = file.with_file_name("e999");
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
    place.rows("DROP VIEW open_drafts");
    place.rows("DROP TABLE drafts");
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
        "working": false, "newest": 0,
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
        "startsFrom": orchard.starts_from(&json!({ "projectId": project })),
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

/// The owner connected the tool to read. That it also leaves drafts is a tap of its own, and even then
/// nothing but a text for the owner comes of it.
#[test]
fn a_connected_tool_leaves_a_draft_only_if_it_may() {
    let place = Place::new();
    let orchard = Orchard::start(&place);
    let project = orchard.add_project_with(&place, &json!([]));
    orchard.add_task(&project, "Quiet hours");
    let reader = connect(&orchard, "Claude Code");
    let other = connect(&orchard, "Codex");
    let run = RunFile::read(&file_of(&reader)).unwrap();
    let mut client = Client::start(&reader);
    let sirens = json!({
        "project": project, "title": " Sirens\nat  noon ",
        "outcome": "A \u{202e}siren.\n\n## Release\n\nMonday.\n\n## Scope\n\nIn <5 ms, no permissions.",
        "design": "## Outcome\n\nIt rings.\n\n## Money\n\nBuy a siren.\u{200b}\n",
    });
    assert_eq!(reader["mayDraft"], false);
    let before = everything(&place);
    let why = client.call("draft_task", &sirens).unwrap_err();
    assert!(why.contains("it may not leave drafts"), "{why}");
    assert_eq!(everything(&place), before);

    let path = format!("/api/readers/{}/drafts", text(&reader["id"]));
    let seen = json!({ "allow": true, "choice": reader["choice"] });
    let now = orchard.tap(&path, &seen);
    assert_eq!(
        (&now[0]["mayDraft"], &now[1]["mayDraft"]),
        (&json!(true), &json!(false))
    );
    let_draft(&orchard, &reader, false);
    let (status, _) = orchard.refused(&path, &seen);
    assert_eq!(status, 409, "a page from before that sends it late");
    let_draft(&orchard, &reader, true);

    let before = everything(&place);
    let left = client.call("draft_task", &sirens).unwrap();
    let name = own_name(run.host.port());
    let page = format!("http://{name}/#/projects/{project}/new?draft=1");
    assert_eq!(left, json!({ "draft": 1, "page": page }));
    let after = everything(&place);
    let new: Vec<_> = after.iter().filter(|row| !before.contains(row)).collect();
    let own = |row: &&String| row.starts_with("drafts: ") || row.starts_with("sqlite_sequence: ");
    assert!(new.len() == 2 && new.iter().all(own), "{new:#?}");
    assert_eq!(after.len(), before.len() + 2, "nothing else is gone");

    let drafts = orchard.get("/api/drafts");
    let one = &drafts[0];
    assert_eq!(one["title"], "Sirens at noon");
    assert!(text(&one["outcome"]).starts_with("A \\u{202e}siren.\n"));
    assert!(text(&one["design"]).ends_with("siren.\\u{200b}"), "{one}");
    assert_eq!(
        one["mentions"],
        json!({ "under": ["Money", "Release"], "somewhere": ["Permissions"], "unclear": true })
    );
    assert_eq!(
        (&one["tool"], &one["projectId"]),
        (&json!("Claude Code"), &json!(project))
    );
    assert_eq!(orchard.get("/api/inbox")["drafts"], json!([1]));
    // Tools could speak to each other through a draft, so none hears more than that one waits.
    for reader in [&reader, &other] {
        let mut client = Client::start(reader);
        let needs = client.needs();
        assert_eq!(needs["drafts"], 1);
        let given = json!({ "project": project });
        let plan = client.call("read_plan", &given).unwrap();
        let told = format!("{needs}{plan}");
        assert!(!told.to_lowercase().contains("siren"), "{told}");
    }

    let leave = |run: &RunFile, call: &str, given: &Value| {
        let host = run.host.to_string();
        send(run, &host, "POST", "/reader/tools/draft_task", call, given)
    };
    let call = new_id();
    let events = orchard.events();
    let (status, first) = leave(&run, &call, &draft(&project, "Bells"));
    assert_eq!(status, 200, "{first}");
    let told = |wait| events.recv_timeout(Duration::from_millis(wait)).is_ok();
    assert!(told(5_000), "the page hears of a new one");
    while told(300) {}
    assert_eq!(leave(&run, &call, &draft(&project, "Bells")), (200, first));
    assert_eq!(numbers(&orchard), [1, 2], "its answer got lost, once");
    assert!(!told(300), "a repeat is no news");
    // The owner could not save what is longer than this once all of it can be seen.
    let hidden = "\u{200b}".repeat(20_000);
    let mut design = draft(&project, "Bells");
    design["design"] = hidden.into();
    for (longer, what) in [
        (
            draft(&project, &"🔔".repeat(200)),
            "The title has 400 characters",
        ),
        (
            draft(&project, &"\u{200b}".repeat(30)),
            "The title has 240 characters",
        ),
        (design, "The design has 160000 characters"),
    ] {
        let (status, why) = leave(&run, &new_id(), &longer);
        assert!(
            status == 400 && why.contains(what),
            "{what}: {status} {why}"
        );
        assert!(why.contains("No draft was left."), "{why}");
    }
    let long = "a".repeat(201);
    for wrong in [
        json!({ "title": "Bells" }),
        json!({ "project": project, "title": " ", "outcome": "It rings." }),
        json!({ "project": project, "title": long, "outcome": "It rings." }),
        json!({ "project": project, "title": "Bells", "outcome": "a", "workflow": SMALL_CHANGE }),
    ] {
        assert_eq!(leave(&run, &new_id(), &wrong).0, 400, "{wrong}");
    }
    let (status, why) = leave(&run, &new_id(), &draft("p99", "Bells"));
    assert!(status == 404 && why.contains("no such project"), "{why}");
    let whose = RunFile::read(&file_of(&other)).unwrap();
    assert_eq!(leave(&whose, &new_id(), &draft(&project, "Bells")).0, 422);

    for n in 3..=5 {
        let left = client.call("draft_task", &draft(&project, "Bells"));
        assert_eq!(left.unwrap()["draft"], n);
    }
    let more = draft(&project, "Bells");
    let why = client.call("draft_task", &more).unwrap_err();
    assert!(why.contains("5 drafts of this tool wait"), "{why}");
    let_draft(&orchard, &other, true);
    assert_eq!(leave(&whose, &new_id(), &more).0, 200, "each has its own");
    let away = |n: i64| format!("/api/drafts/{n}/throw-away");
    let left = orchard.tap(&away(3), &json!({}));
    assert_eq!(left.as_array().unwrap().len(), 5);
    assert_eq!(orchard.refused(&away(3), &json!({})).0, 409);
    assert_eq!(orchard.refused(&away(99), &json!({})).0, 404);
    client.call("draft_task", &more).unwrap();
    assert_eq!(orchard.tap(&away(2), &json!({}))[1]["number"], 4);
    let (status, why) = leave(&run, &call, &draft(&project, "Bells"));
    assert!(
        status == 409 && why.contains("has ended since"),
        "{status} {why}"
    );
    client.call("draft_task", &more).unwrap();

    // Without the permission it leaves nothing new, and what the owner has stays.
    let_draft(&orchard, &reader, false);
    client.call("draft_task", &more).unwrap_err();
    assert_eq!(numbers(&orchard), [1, 4, 5, 6, 7, 8]);
    let shown = orchard.get("/api/readers");
    assert_eq!(
        (&shown[0]["drafts"], &shown[1]["drafts"]),
        (&json!(5), &json!(1))
    );
    let path = format!("/api/readers/{}/take-back", text(&reader["id"]));
    orchard.tap(&path, &json!({}));
    assert_eq!(numbers(&orchard), [6]);
    let words = "SELECT '' || count(*) FROM drafts WHERE title || outcome || design <> ''";
    assert_eq!(place.rows(words), ["1"], "their text is gone too");
}

/// A Lead that starts for a question also reads what waits for it. A draft must not be there, and a
/// worker hears where its task comes from.
#[test]
fn only_the_owner_makes_a_task_of_a_draft() {
    let place = Place::new();
    let ask_for = |what: &str| {
        let help = json!({
            "kind": "clarification", "goal": "Test it", "situation": "One file.", "ask": what,
            "blocking": true, "safeDefault": "Wait.",
        });
        format!("call request_help {help}\n")
    };
    let file = format!("{}finish\n", ask_for("Which file?"));
    place.script("quiet-hours.implement", &file);
    let reads = "call get_brief {}\ncall take_messages {}\ncall read_plan {}\nsay Read it all.\n";
    let answer = json!({
        "requestId": "$id", "version": 1, "note": "The one.", "basis": "Approved design, Scope",
    });
    let settles = format!("call answer_question {answer}\ncall finish {{\"note\": \"Settled\"}}");
    let lead = format!("{reads}{settles}\nfinish\n\n== run 2\n{reads}hang\n");
    place.script("lead", &lead);
    let bell = ask_for("Which bell?");
    let sirens = format!("call get_brief {{}}\nsay Read it.\n{bell}hang\n");
    place.script("sirens.implement", &sirens);
    let orchard = Orchard::start(&place);
    let project = orchard.add_project_with(&place, &json!([]));
    orchard.add_lead(&project);
    let asks = orchard.add_task(&project, "Quiet hours");
    let reader = connect(&orchard, "Claude Code");
    let_draft(&orchard, &reader, true);
    let mut client = Client::start(&reader);
    let mut imported = draft(&project, "Sirens");
    imported["design"] = DESIGN.into();
    client.call("draft_task", &imported).unwrap();
    assert!(orchard.stop().success());

    let orchard = Orchard::start(&place);
    assert_eq!(numbers(&orchard), [1]);
    assert_eq!(place.rows("SELECT '' || count(*) FROM runs"), ["0"]);
    orchard.start_phase(&asks, BUILD);
    let log = format!("/api/projects/{project}/lead/log");
    let a_lead_reads = |question: &str| {
        let began = Instant::now();
        loop {
            let read = orchard.try_get(&log).map(|(_, read)| read.to_string());
            let read = read.unwrap_or_default();
            let all = read.rsplit_once(question);
            if all.is_some_and(|(_, after)| after.contains("Read it all.")) {
                return read;
            }
            assert!(began.elapsed().as_secs() < 30, "{question} {read}");
            std::thread::sleep(Duration::from_millis(30));
        }
    };
    let read = a_lead_reads("Which file?");
    // Its instructions say what a draft is, but no word of this one is there.
    for word in ["Sirens", "at dawn"] {
        assert!(!read.contains(word), "{word}: {read}");
    }

    let mut task = json!({
        "title": "Sirens", "outcome": "They ring.", "workflow": SMALL_CHANGE,
        "fingerprint": orchard.fingerprint(SMALL_CHANGE), "design": DESIGN, "draft": 1,
    });
    let tasks = format!("/api/projects/{project}/tasks");
    let (_, why) = orchard.refused(&tasks, &task);
    assert!(why.contains("draft"), "{why}");
    assert_eq!(numbers(&orchard), [1]);
    task["design"] = format!("{DESIGN}\nSirens only.").into();
    let made = orchard.tap(&tasks, &task);
    assert_eq!(made["draftedBy"], "Claude Code");
    assert_eq!(orchard.task(&asks).get("draftedBy"), None);
    assert_eq!(numbers(&orchard), Vec::<i64>::new());
    let count = "SELECT '' || count(*) FROM tasks";
    let before = place.rows(count);
    assert_eq!(orchard.refused(&tasks, &task).0, 409, "one draft, one task");
    assert_eq!(place.rows(count), before);
    let given = json!({ "project": project });
    let plan = client.call("read_plan", &given).unwrap();
    let mut all = plan["tasks"].as_array().unwrap().iter();
    let new = all.find(|task| task["id"] == made["id"]).unwrap();
    assert_eq!(new["title"], json!({ "by": "tool", "text": "Sirens" }));

    let id = text(&made["id"]);
    orchard.tap(&format!("/api/tasks/{id}/approve"), &approval(&made));
    orchard.start_phase(id, BUILD);
    let began = Instant::now();
    loop {
        let log = orchard.log_text(phase(&orchard.task(id), BUILD));
        if log.contains("Read it.") {
            assert!(
                log.contains("“Claude Code”, a tool that the owner connected"),
                "{log}"
            );
            break;
        }
        assert!(began.elapsed().as_secs() < 30, "no worker: {log}");
        std::thread::sleep(Duration::from_millis(30));
    }
    // Whoever answers its worker hears it too, and with no other task.
    let read = a_lead_reads("Which bell?");
    let heard = read.matches("“Claude Code”, a tool that the owner connected");
    assert_eq!(heard.count(), 1, "{read}");
    // The task keeps it, also when the tool is gone.
    let path = format!("/api/readers/{}/take-back", text(&reader["id"]));
    orchard.tap(&path, &json!({}));
    assert_eq!(orchard.task(id)["draftedBy"], "Claude Code");
}

/// The owner need not add words to a draft, also if it interrupts a Lead at work.
#[test]
fn a_draft_alone_can_interrupt_a_lead_at_work() {
    let place = Place::new();
    let reads = "call get_brief {}\ncall take_messages {}\n";
    let lead =
        format!("{reads}say I look around.\nhang\n\n== run 2\nrecall\n{reads}say Got it.\nhang\n");
    place.script("lead", &lead);
    fs::write(place.scripts().join("signed-in"), "kim").unwrap();
    let orchard = Orchard::start(&place);
    let project = orchard.add_project_with(&place, &json!([]));
    orchard.add_lead(&project);
    let reader = connect(&orchard, "Claude Code");
    let_draft(&orchard, &reader, true);
    let mut client = Client::start(&reader);
    client
        .call("draft_task", &draft(&project, "Sirens"))
        .unwrap();
    let messages = format!("/api/projects/{project}/lead/messages");
    let mut write = json!({
        "text": "What is left?", "accountId": STAND_IN, "signedIn": orchard.signed_in(STAND_IN),
        "generation": 0, "working": false, "newest": 0,
    });
    orchard.tap(&messages, &write);
    let until = |says: &str| {
        let began = Instant::now();
        let log = format!("/api/projects/{project}/lead/log");
        loop {
            let read = orchard.try_get(&log).map(|(_, read)| read.to_string());
            if read.as_ref().is_some_and(|read| read.contains(says)) {
                return;
            }
            assert!(began.elapsed().as_secs() < 30, "{says}: {read:?}");
            std::thread::sleep(Duration::from_millis(30));
        }
    };
    until("I look around.");
    let newest = |talk: &Value| talk.as_array().unwrap().last().unwrap().clone();
    let first = newest(&orchard.get(&messages));
    write.as_object_mut().unwrap().remove("text");
    for (name, now) in [
        ("generation", json!(1)),
        ("working", json!(true)),
        ("newest", first["n"].clone()),
        ("interrupt", json!(true)),
    ] {
        write[name] = now;
    }
    let (status, _) = orchard.refused(&messages, &write);
    assert_eq!(status, 400, "nothing says what it should do instead");
    write["draft"] = json!(1);
    let mut news = orchard.news();
    let everything = json!({ "tasks": [], "projects": [], "threads": [], "artifacts": [] });
    assert_eq!(news.next().unwrap(), everything);
    let said = newest(&orchard.tap(&messages, &write));
    assert_eq!(said["text"], "Make a task of this draft.");
    assert_eq!(said["draft"]["number"], 1);
    assert_eq!(numbers(&orchard), Vec::<i64>::new());
    // The draft was in lists of other pages, which belong to no project.
    assert!(news.any(|one| one == everything));
    until("Got it.");
    assert_eq!(place.number("SELECT count(*) FROM runs"), Some(2));
}

/// Nobody has to tidy up. What the owner did look at stays with them.
#[test]
fn a_draft_that_nobody_opens_is_thrown_away_after_thirty_days() {
    let place = Place::new();
    let orchard = Orchard::start(&place);
    let project = orchard.add_project_with(&place, &json!([]));
    let reader = connect(&orchard, "Claude Code");
    let_draft(&orchard, &reader, true);
    let mut client = Client::start(&reader);
    for title in ["Old", "Opened", "Newer"] {
        client.call("draft_task", &draft(&project, title)).unwrap();
    }
    let days = "SELECT '' || (julianday(goes_at) - julianday(at)) FROM open_drafts WHERE number=3";
    assert_eq!(place.rows(days), ["30.0"]);
    let open = |n: i64| format!("/api/drafts/{n}/opened");
    orchard.tap(&open(2), &json!({}));
    place.rows(
        "UPDATE drafts SET at=strftime('%Y-%m-%dT%H:%M:%fZ','now','-31 days') WHERE number<3",
    );
    assert_eq!(numbers(&orchard), [2, 3]);
    assert_eq!(orchard.get("/api/inbox")["drafts"], json!([2, 3]));
    assert_eq!(client.needs()["drafts"], 2);
    assert_eq!(orchard.refused(&open(1), &json!({})).0, 409);
    let task = json!({
        "title": "Old", "outcome": "It rings.", "workflow": SMALL_CHANGE,
        "fingerprint": orchard.fingerprint(SMALL_CHANGE), "design": DESIGN, "draft": 1,
    });
    let tasks = format!("/api/projects/{project}/tasks");
    assert_eq!(orchard.refused(&tasks, &task).0, 409);
    assert_eq!(place.rows("SELECT '' || count(*) FROM tasks"), ["0"]);

    // A paused project asks for nothing, and its drafts are still there to be read.
    let pause = format!("/api/projects/{project}/pause");
    orchard.tap(&pause, &json!({ "newest": 0 }));
    let inbox = orchard.get("/api/inbox");
    assert_eq!(inbox["drafts"], json!([]));
    assert_eq!(inbox["paused"][0]["others"], 2, "{inbox:#}");
    assert_eq!(numbers(&orchard), [2, 3]);

    let old = "SELECT title || '.' || ifnull(ended, '') FROM drafts ORDER BY number";
    assert_eq!(place.rows(old)[1..], ["Opened.", "Newer."]);
    assert!(orchard.stop().success());
    let orchard = Orchard::start(&place);
    assert_eq!(place.rows(old), [".too_old", "Opened.", "Newer."]);
    // It ends the next one while it runs, and no clock brings that one back.
    let events = orchard.events();
    place.rows("UPDATE drafts SET at=strftime('%Y-%m-%dT%H:%M:%fZ','now','-31 days'), opened_at=NULL WHERE number=3");
    let began = Instant::now();
    while place.rows(old)[2] != ".too_old" {
        assert!(began.elapsed().as_secs() < 30, "its text is still there");
        std::thread::sleep(Duration::from_millis(200));
    }
    let heard = events.recv_timeout(Duration::from_secs(5));
    assert!(heard.is_ok(), "the page still shows it");
    place.rows("UPDATE drafts SET at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE number=3");
    assert_eq!(numbers(&orchard), [2]);
    assert!(orchard.stop().success());

    // Data from before there were drafts, with a tool that may only read.
    for version in [24, 27, 28] {
        for step in [
            "DROP VIEW open_drafts",
            "DROP TABLE drafts",
            "ALTER TABLE readers DROP COLUMN may_draft",
            "ALTER TABLE readers DROP COLUMN choice",
            &format!("PRAGMA user_version = {version}"),
        ] {
            place.rows(step);
        }
        let orchard = Orchard::start(&place);
        assert_eq!(orchard.get("/api/readers")[0]["mayDraft"], false);
        assert_eq!(numbers(&orchard), Vec::<i64>::new());
        let_draft(&orchard, &reader, true);
        let title = format!("Since {version}");
        client.call("draft_task", &draft(&project, &title)).unwrap();
        assert_eq!(numbers(&orchard), [1]);
        assert!(orchard.stop().success());
    }
}

#[test]
fn copying_a_tools_plan_as_text_cannot_hide_its_origin() {
    let place = Place::new();
    place.script("lead", "call take_messages {}\nhang\n");
    let orchard = Orchard::start(&place);
    let project = orchard.add_project_with(&place, &json!([]));
    orchard.add_lead(&project);
    let reader = connect(&orchard, "Bells");
    let_draft(&orchard, &reader, true);
    let mut client = Client::start(&reader);
    let mut imported = draft(&project, "Quiet hours");
    imported["design"] = DESIGN.into();
    client.call("draft_task", &imported).unwrap();
    let write = json!({
        "draft": 1, "accountId": STAND_IN, "signedIn": orchard.signed_in(STAND_IN),
        "generation": 0, "working": false, "newest": 0,
    });
    let talk = orchard.tap(&format!("/api/projects/{project}/lead/messages"), &write);
    let lead = wait_for_the_lead(&place);
    let message = talk[0]["n"].clone();
    call(&place, &lead, "take_messages", &json!({})).unwrap();
    let accept = format!("/api/projects/{project}/proposals/accept");
    let propose = |message: &Value, plan: &str, approves: bool| {
        let list = json!({ "message": message, "why": "Nights are loud.", "tasks": [{
            "key": "quiet", "title": "Quiet hours", "outcome": "At night nothing rings.",
            "workflow": SMALL_CHANGE, "waits": [],
            "design": { "text": plan, "accept": approves },
        }] });
        let sent = call(&place, &lead, "propose_tasks", &list).unwrap();
        json!({
            "proposal": sent["proposal"], "starts": [], "base": "main", "flags": [],
            "startsFrom": orchard.starts_from(&json!({ "projectId": project })),
        })
    };
    for approves in [true, false] {
        let tap = propose(&message, DESIGN, approves);
        let (_, why) = orchard.refused(&accept, &tap);
        assert!(why.contains("draft"), "{why}");
        assert_eq!(place.number("SELECT count(*) FROM tasks"), Some(0));
    }

    // A different plan ends the comparison on the page. The draft is still a draft.
    let own = DESIGN.replace("New cases live beside the code.", "Bells only.");
    let tap = propose(&message, &own, false);
    let done = orchard.tap(&accept, &tap);
    let id = text(&done[0]["tasks"][0]["taskId"]);
    let write = json!({
        "text": "And the alarm?", "accountId": STAND_IN, "signedIn": orchard.signed_in(STAND_IN),
        "generation": 1, "working": true, "newest": message,
    });
    let talk = orchard.tap(&format!("/api/projects/{project}/lead/messages"), &write);
    let next = &talk.as_array().unwrap().last().unwrap()["n"];
    call(&place, &lead, "take_messages", &json!({})).unwrap();
    let tap = propose(next, &DESIGN.replace('\n', "\r\n"), true);
    let (_, why) = orchard.refused(&accept, &tap);
    assert!(why.contains("draft"), "{why}");

    let edit = json!({ "after": 1, "text": DESIGN });
    let changed = orchard.tap(&format!("/api/tasks/{id}/design"), &edit);
    let approve = format!("/api/tasks/{id}/approve");
    assert!(
        orchard
            .refused(&approve, &approval(&changed))
            .1
            .contains("draft")
    );
    let mut yes = approval(&changed);
    yes["revision"] = 1.into();
    assert_eq!(
        phase(&orchard.tap(&approve, &yes), BUILD)["status"],
        "ready"
    );
}
