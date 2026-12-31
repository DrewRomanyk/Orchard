// Guards room, rights, leaves, data: only a plain file of the worker is shown, as it was first, and only the owner takes over how to try
// Runs with: rights
// In Orchard: no, A local port, and to start a sandbox for a project's checks, and Node
//! A worker shows that its result works, and the owner sees what it showed. All through the real
//! program, with a stand-in that brings its pictures along.

mod program;

use std::fs;

use program::*;
use serde_json::{Value, json};

const BUILD: &str = "Implement";
const BEFORE: &[u8] = include_bytes!("../crates/host/demo/agents/free-places-before.webp");
const NOW: &[u8] = include_bytes!("../crates/host/demo/agents/free-places-now.webp");
/// Everything before there is something to show.
const SAVED: &str = "\
call get_brief {}
append quiet.txt Nothing rings.
call save_progress {\"note\": \"Quiet\"}
";
const FINISH: &str = "\
call finish_phase {\"summary\": \"Quiet\", \"gaps\": []}
finish
";

struct Shown {
    place: Place,
    orchard: Orchard,
    project: String,
    task: String,
}

impl Shown {
    /// What stands in the project once the worker did these steps and proposed its result.
    fn after(steps: &str, finish: &str) -> Self {
        Self::prepared(steps, finish, |_| {})
    }

    fn prepared(steps: &str, finish: &str, prepare: impl FnOnce(&Place)) -> Self {
        let place = Place::new();
        place.script("implement", &format!("{SAVED}{steps}{finish}"));
        fs::write(place.scripts().join("before.webp"), BEFORE).unwrap();
        fs::write(place.scripts().join("now.webp"), NOW).unwrap();
        let orchard = Orchard::start(&place);
        let project = orchard.add_project_with(&place, &json!([]));
        let task = orchard.add_task(&project, "Quiet hours");
        prepare(&place);
        orchard.start_phase(&task, BUILD);
        orchard.until_status(&task, BUILD, "result");
        Self {
            place,
            orchard,
            project,
            task,
        }
    }

    fn phase(&self) -> Value {
        phase(&self.orchard.task(&self.task), BUILD).clone()
    }

    fn project(&self) -> Value {
        let all = self.orchard.get("/api/projects");
        let all = all.as_array().unwrap();
        all.iter()
            .find(|one| one["id"] == *self.project)
            .unwrap()
            .clone()
    }

    fn kept(&self) -> usize {
        let folder = self.place.data().join("private/evidence");
        fs::read_dir(folder).map_or(0, Iterator::count)
    }

    fn file(&self, file: &Value) -> (String, Vec<u8>) {
        self.orchard.bytes(&format!("/api/evidence/{}", file["id"]))
    }
}

#[test]
fn the_owner_sees_what_was_shown_and_nothing_changes_it_later() {
    let steps = "\
bring before.webp .orchard-proof/before.webp
bring now.webp .orchard-proof/now.webp
call attach_evidence {\"claim\": \"It is quiet\", \"file\": \".orchard-proof/now.webp\", \"before\": \".orchard-proof/before.webp\", \"point\": 1}
write .orchard-proof/rings.csv night,before,now
append .orchard-proof/rings.csv Monday,4,0
call attach_evidence {\"claim\": \"Rings each night\", \"method\": \"Counted\", \"observed\": \"None\", \"file\": \".orchard-proof/rings.csv\", \"chart\": {\"kind\": \"bar\", \"x\": \"night\", \"y\": [\"before\", \"now\"], \"before\": \"before\"}}
write .orchard-proof/page.html <h1>Quiet</h1><script>document.title = 'Ran'</script>
call attach_evidence {\"claim\": \"A page\", \"file\": \".orchard-proof/page.html\"}
bring before.webp .orchard-proof/now.webp
write .orchard-proof/rings.csv night,before,now
remove .orchard-proof/page.html
";
    let shown = Shown::after(steps, FINISH);
    let phase = shown.phase();
    let evidence = &phase["evidence"];
    let commit = &phase["result"]["commit"];
    let seen = |n: usize| (&evidence[n]["commit"], &evidence[n]["current"]);
    for n in 0..3 {
        assert_eq!(
            seen(n),
            (commit, &json!(true)),
            "a picture of it is no change of it"
        );
    }
    assert_eq!(evidence[0]["point"], "Between 22 and 7 nothing rings.");
    assert_eq!(evidence[0]["file"]["sort"], "picture");
    assert_eq!(evidence[0]["file"]["width"], 720);
    let (head, bytes) = shown.file(&evidence[0]["file"]);
    assert!(bytes == NOW, "the bytes of the moment it was attached");
    assert!(head.contains("content-type: image/webp\r\n"), "{head}");
    assert!(head.contains("x-content-type-options: nosniff"), "{head}");
    assert!(head.contains("default-src 'none'"), "{head}");
    assert!(shown.file(&evidence[0]["before"]).1 == BEFORE);

    let (head, table) = shown.file(&evidence[1]["file"]);
    assert_eq!(table, b"night,before,now\nMonday,4,0\n");
    assert!(
        head.contains("content-type: text/plain; charset=utf-8"),
        "{head}"
    );
    assert_eq!(evidence[1]["chart"]["y"], json!(["before", "now"]));

    // A page comes only into its closed frame.
    let page = &evidence[2]["file"];
    let (head, _) = shown.file(page);
    assert!(head.starts_with("HTTP/1.1 404"), "{head}");
    let (head, body) = shown.orchard.bytes(text(&page["address"]));
    assert!(
        head.contains("connect-src 'none'") || head.contains("default-src 'none'"),
        "{head}"
    );
    assert!(head.contains("sandbox allow-scripts"), "{head}");
    let body = String::from_utf8(body).unwrap();
    assert!(body.contains("<h1>Quiet</h1>"), "{body}");
    let (head, _) = shown.orchard.bytes("/panels/evidence:3");
    assert!(head.starts_with("HTTP/1.1 404"), "{head}");

    // The project never gets what was only there to be looked at.
    shown.orchard.accept(&shown.task, BUILD, true);
    let branch = shown.phase()["branch"].clone();
    let files = shown
        .place
        .git(&["ls-tree", "-r", "--name-only", text(&branch)]);
    assert!(
        files.contains("quiet.txt") && !files.contains("orchard-proof"),
        "{files}"
    );

    // Whatever happens to Orchard's own copy, the owner is not shown something else.
    let folder = shown.place.data().join("private/evidence");
    for kept in fs::read_dir(folder).unwrap() {
        fs::write(kept.unwrap().path(), "Something else").unwrap();
    }
    let (head, _) = shown.file(&evidence[0]["file"]);
    assert!(head.starts_with("HTTP/1.1 500"), "{head}");
}

/// Each line is a call that is refused, and a part of why.
const REFUSED: &[(&str, &str)] = &[
    (r#""file": "../../outside.md""#, "inside your folder"),
    (r#""file": "/etc/outside.md""#, "inside your folder"),
    (r#""file": ".git/notes.md""#, "inside your folder"),
    (r#""file": "link.md""#, "link"),
    (r#""file": "twice.md""#, "link"),
    (r#""file": "linked/HEAD.md""#, "no such file"),
    (r#""file": "folder.md""#, "not a file"),
    (r#""file": "nothing.md""#, "no such file"),
    (r#""file": "picture.svg""#, "has to end like"),
    (r#""file": "page.png""#, "holds nothing"),
    (r#""file": "cut.webp""#, "holds nothing"),
    (r#""file": "large.md""#, "larger"),
    (r#""file": "a.csv", "before": "now.webp""#, "pictures"),
    (
        r#""file": "a.csv", "chart": {"kind": "bar", "x": "a", "y": ["c"]}"#,
        "no column",
    ),
    (
        r#""file": "now.webp", "chart": {"kind": "bar", "x": "a", "y": ["b"]}"#,
        "CSV",
    ),
    (
        r#""file": "long.csv", "chart": {"kind": "bar", "x": "a", "y": ["b"]}"#,
        "at most 2000 rows",
    ),
    (r#""file": "now.webp", "point": 9"#, "has 2 cases"),
    (
        r#""method": "Looked", "observed": "Quiet", "chart": {"kind": "bar", "x": "a", "y": ["b"]}"#,
        "file",
    ),
    (r#""observed": "Quiet""#, "method"),
];

#[test]
fn nothing_but_a_plain_file_of_the_worker_is_shown() {
    let calls = REFUSED.iter().enumerate().map(|(n, (what, _))| {
        format!("say Call {n}.\ncall attach_evidence {{\"claim\": \"Claim {n}\", {what}}}\n")
    });
    let steps = "\
write a.csv a,b
append a.csv x,1
write whole.md Words
run ln -s /etc/hostname link.md
run ln whole.md twice.md
run ln -s . linked
run mkdir folder.md
write HEAD.md Words
write picture.svg <svg xmlns=\"http://www.w3.org/2000/svg\"><script>alert(1)</script></svg>
write page.png <script>alert(1)</script>
bring now.webp now.webp
run node -e fs.writeFileSync('cut.webp',fs.readFileSync('now.webp').subarray(0,20))
run node -e fs.writeFileSync('large.md','x'.repeat(6e6))
run node -e fs.writeFileSync('long.csv','a,b\\n'+'1,1\\n'.repeat(2001))
"
    .to_owned()
        + &calls.collect::<String>();
    let shown = Shown::after(&steps, FINISH);
    let phase = shown.phase();
    let log = shown.orchard.log_text(&phase);
    for (n, (what, why)) in REFUSED.iter().enumerate() {
        let (_, said) = log
            .split_once(&format!("Call {n}.\n"))
            .unwrap_or_else(|| panic!("{log}"));
        let said = said.lines().next().unwrap();
        assert!(
            said.contains(why),
            "{what} should be refused with {why:?}: {said}"
        );
    }
    assert_eq!(phase.get("evidence"), Some(&json!([])));
    assert_eq!(shown.kept(), 0, "and Orchard keeps nothing of it");
}

/// The disk or the database can fail once the bytes are written.
#[test]
fn a_file_of_evidence_that_did_not_come_about_goes_again() {
    let steps = "\
bring now.webp now.webp
call attach_evidence {\"claim\": \"It is quiet\", \"file\": \"now.webp\"}
";
    let shown = Shown::prepared(steps, FINISH, |place| {
        let no = "CREATE TRIGGER no_more BEFORE INSERT ON evidence_files
            BEGIN SELECT raise(ABORT, 'no more'); END";
        place.rows(no);
    });
    assert_eq!(shown.phase().get("evidence"), Some(&json!([])));
    assert_eq!(shown.kept(), 0);
}

#[test]
fn a_claim_keeps_what_it_showed_first() {
    let show = |file: &str| {
        format!("call attach_evidence {{\"claim\": \"It is quiet\", \"file\": \"{file}\"}}\n")
    };
    let steps =
        "bring now.webp .orchard-proof/now.webp\nbring before.webp .orchard-proof/other.webp\n"
            .to_owned()
            + &show(".orchard-proof/now.webp")
            + &show(".orchard-proof/now.webp")
            + &show(".orchard-proof/other.webp");
    let shown = Shown::after(&steps, FINISH);
    let phase = shown.phase();
    assert_eq!(phase["evidence"].as_array().unwrap().len(), 1);
    assert!(shown.file(&phase["evidence"][0]["file"]).1 == NOW);
    let log = shown.orchard.log_text(&phase);
    assert!(log.contains("shows something else already"), "{log}");
    assert_eq!(shown.kept(), 1);
}

#[test]
fn a_worker_proposes_how_to_try_and_only_the_owner_takes_it_over() {
    let how = json!({ "command": ["node", "serve.js"], "opens": "/night" });
    let finish = |how: &Value| {
        format!(
            "call finish_phase {{\"summary\": \"Quiet\", \"gaps\": [], \"howToTry\": {how}}}\nfinish\n"
        )
    };
    let shown = Shown::after("", &finish(&how));
    let project = shown.project();
    assert_eq!(project["proposedToTry"]["howToTry"], how);
    assert_eq!(project["proposedToTry"]["taskId"], *shown.task);
    assert_eq!(project.get("howToTry"), None, "a proposal is no permission");
    let result = shown.phase()["result"].clone();
    let body = json!({
        "resultId": result["id"], "commit": result["commit"], "howToTry": how,
    });
    let path = format!("/api/phases/{}/preview", text(&shown.phase()["id"]));
    let (status, _) = shown.orchard.refused(&path, &body);
    assert_eq!(status, 409, "nothing runs before the owner took it over");

    let path = format!("/api/projects/{}/how-to-try", shown.project);
    shown.orchard.tap(&path, &json!({ "howToTry": how }));
    let project = shown.project();
    assert_eq!(project["howToTry"], how);
    assert_eq!(project.get("proposedToTry"), None);

    // What could never work is refused at once, while the worker can still say it right.
    let wrong = json!({ "command": ["node", "serve.js"], "opens": "night" });
    let right = "call finish_phase {\"summary\": \"Quiet\", \"gaps\": []}\n";
    let shown = Shown::after(
        &finish(&wrong).replace("finish\n", ""),
        &format!("{right}finish\n"),
    );
    let log = shown.orchard.log_text(&shown.phase());
    assert!(log.contains("starts with one"), "{log}");
    assert_eq!(shown.project().get("proposedToTry"), None);
}
