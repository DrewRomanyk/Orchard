//! Somebody keeps their own way of working in a private folder and attaches it to an unchanged
//! Orchard. The folder can break or go away. What they began with it stays.

mod program;

use std::{
    fs,
    path::{Path, PathBuf},
    process::Command,
};

use program::*;
use serde_json::{Value, json};

const LOOK_BACK: &str = "example-tools-incidents/look-back";
const FIRST: &str = "Reconstruct";
const SECOND: &str = "Repair the cause";

fn copy(from: &Path, to: &Path) {
    fs::create_dir_all(to).unwrap();
    for entry in fs::read_dir(from).unwrap() {
        let entry = entry.unwrap();
        let to = to.join(entry.file_name());
        if entry.path().is_dir() {
            copy(&entry.path(), &to);
        } else {
            fs::copy(entry.path(), to).unwrap();
        }
    }
}

/// The fictional bundle of the contract. Its programs leave a trace if anything starts one.
fn attach(place: &Place) -> PathBuf {
    let bundle = place.bundles().join("private-tools");
    let example = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../contracts/bundle/example");
    copy(&example, &bundle);
    let trace = json!(place.path("a-program-ran"));
    let program =
        format!("import {{ writeFileSync }} from \"node:fs\";\nwriteFileSync({trace}, \"\");\n");
    for part in ["connectors/incident-desk", "extensions/runbook-check"] {
        fs::write(bundle.join(part).join("main.mjs"), &program).unwrap();
    }
    bundle
}

fn names(host: &Orchard) -> Vec<String> {
    let packs = host.get("/api/packs");
    let packs = packs.as_array().unwrap().iter();
    packs.map(|pack| text(&pack["name"]).to_owned()).collect()
}

#[test]
fn work_that_began_with_a_private_workflow_goes_on_without_it() {
    let place = Place::new();
    let bundle = attach(&place);
    let own = place.path("packs/own");
    fs::create_dir_all(own.join("skills/look")).unwrap();
    let pack = json!({ "format": 1, "name": "own", "version": "1.0.0",
        "description": "Comes with Orchard.", "skills": ["look"], "workflows": [] });
    fs::write(own.join("pack.json"), pack.to_string()).unwrap();
    let skill = "---\nname: look\ndescription: \"Use to look.\"\n---\n\nLook.\n";
    fs::write(own.join("skills/look/SKILL.md"), skill).unwrap();
    let read = "call get_brief {}\ncall save_progress {\"note\": \"Read\"}\n\
                call finish_phase {\"summary\": \"The certificate ran out.\", \"gaps\": []}\nfinish\n";
    place.script("default", "hang\n");
    let host = Orchard::start(&place);

    // The page can show what counts, and that the rest does nothing yet.
    let shown = host.get("/api/bundles");
    assert_eq!(shown["refused"], json!([]));
    let [shown] = &shown["attached"].as_array().unwrap()[..] else {
        panic!("one bundle: {shown}");
    };
    assert_eq!(shown["folder"], json!(bundle));
    assert_eq!(shown["name"], "example-tools");
    assert_eq!(shown["packs"], json!(["example-tools-incidents"]));
    let later = shown["later"].as_array().unwrap().iter();
    let later: Vec<_> = later
        .map(|part| (text(&part["part"]), text(&part["name"])))
        .collect();
    assert_eq!(
        later,
        [
            ("extension", "runbook-check"),
            ("kind", "example-tools/incident"),
            ("connector", "incident-desk"),
        ]
    );

    // Whose words an agent gets, and the words themselves.
    let packs = host.get("/api/packs");
    let whose = packs.as_array().unwrap().iter();
    let whose: Vec<_> = whose
        .map(|pack| (text(&pack["name"]), text(&pack["from"])))
        .collect();
    assert_eq!(
        whose,
        [
            ("engineering", "orchard"),
            ("orchard", "orchard"),
            // It says itself that it comes with Orchard, and only its folder counts.
            ("own", "folder"),
            ("example-tools-incidents", "bundle"),
        ]
    );
    // The texts can be megabytes, and every new task reads this list.
    assert!(!packs.to_string().contains("Mark what you concluded"));
    let told = host.get("/api/packs/example-tools-incidents/skills/write-timeline");
    let told = text(&told["text"]);
    assert!(told.contains("Mark what you concluded"), "{told}");

    let project = host.add_project_with(&place, &json!([]));
    let task = host.add_task_with(&project, "Cards were refused", LOOK_BACK);
    let phases = |task: &Value| -> Vec<(Value, Value)> {
        let phases = task["phaseDetails"].as_array().unwrap().iter();
        phases
            .map(|phase| (phase["name"].clone(), phase["purpose"].clone()))
            .collect()
    };
    let before = phases(&host.task(&task));
    assert_eq!(before.len(), 3);
    assert!(host.stop().success());

    // The folder is gone, and Orchard starts without a word about it.
    fs::remove_dir_all(&bundle).unwrap();
    let host = Orchard::start(&place);
    let nothing = json!({ "refused": [], "attached": [] });
    assert_eq!(host.get("/api/bundles"), nothing);
    assert!(!names(&host).contains(&"example-tools-incidents".to_owned()));
    assert_eq!(phases(&host.task(&task)), before);

    // The workers still get the private skill, and the next phase what the first one found.
    let view = host.start_phase(&task, FIRST);
    let tool = |name, given| call(&place, phase(&view, FIRST), name, &given).unwrap();
    let brief = tool("get_brief", json!({}));
    // Orchard's own words come first, and each skill says whose it is.
    let [own, private] = &brief["skills"].as_array().unwrap()[..] else {
        panic!("two skills: {brief}");
    };
    let from = |skill: &Value| (skill["pack"].clone(), skill["name"].clone());
    assert_eq!(from(own), (json!("orchard"), json!("work-on-orchard")));
    let whose = (json!("example-tools-incidents"), json!("write-timeline"));
    assert_eq!(from(private), whose);
    assert!(text(&private["text"]).contains("Mark what you concluded"));
    tool("save_progress", json!({ "note": "Read" }));
    let found = json!({ "summary": "The certificate ran out.", "gaps": [] });
    tool("finish_phase", found);
    host.until_status(&task, FIRST, "result");
    place.script("default", read);
    host.accept(&task, FIRST, false);
    host.start_phase(&task, SECOND);
    let done = host.until_status(&task, SECOND, "result");
    let told = host.log_text(phase(&done, SECOND));
    assert!(told.contains("The certificate ran out."), "{told}");
    assert!(!place.path("a-program-ran").exists());
}

/// A pack of the owner's own whose workflow leaves the rollout to them.
fn with_a_rollout(place: &Place) {
    let own = place.path("packs/own");
    let workflow = own.join("workflows/ship");
    fs::create_dir_all(&workflow).unwrap();
    let pack = json!({ "format": 1, "name": "own", "version": "1.0.0", "description": "Mine.",
        "skills": [], "workflows": ["ship"] });
    fs::write(own.join("pack.json"), pack.to_string()).unwrap();
    let step = |name: &str, reads: bool| {
        json!({ "name": name, "purpose": format!("Do {name}."), "readOnly": reads,
            "skills": [], "proof": "It names what it rests on." })
    };
    let mut logs = step("Check the logs", true);
    logs["optional"] = "When a mistake would only show in the logs.".into();
    let phases = json!([
        { "name": "Build", "steps": [step("Implement", false)] },
        { "name": "Rollout", "optional": "When members get the change behind a feature flag.",
          "steps": [step("Switch it on", false), logs] },
        { "name": "Report", "steps": [step("Write it down", true)] },
    ]);
    let ship = json!({ "version": "1.0.0", "name": "Ship", "description": "Build it and hand it out.",
        "phases": phases });
    fs::write(workflow.join("workflow.json"), ship.to_string()).unwrap();
    let design = "# Change\n\n## Outcome\n\n## Scope\n\n## Acceptance\n";
    fs::write(workflow.join("design.md"), design).unwrap();
}

#[test]
fn a_workflow_says_how_many_open_tasks_keep_which_text_of_it() {
    let place = Place::new();
    with_a_rollout(&place);
    let host = Orchard::start(&place);
    let project = host.add_project_with(&place, &json!([]));
    let make = |title: &str| {
        let new = json!({ "title": title, "outcome": "At night nothing rings.", "workflow": "own/ship",
            "fingerprint": host.fingerprint("own/ship"), "design": "## Outcome\n\nQuiet." });
        host.tap(&format!("/api/projects/{project}/tasks"), &new)
    };
    let uses = || host.get("/api/workflow-uses");
    let says = |tasks: i64, earlier: i64| json!([{ "workflow": "own/ship", "tasks": tasks, "earlier": earlier }]);
    assert_eq!(uses(), json!([]));
    make("Quiet hours");
    let bells = make("Quiet bells");
    assert_eq!(uses(), says(2, 0));

    // What is over does not count.
    host.tap(
        &format!("/api/tasks/{}/drop", text(&bells["id"])),
        &dropping(&bells),
    );
    assert_eq!(uses(), says(1, 0));

    // The one from before keeps its text.
    let file = place.path("packs/own/workflows/ship/workflow.json");
    let other = fs::read_to_string(&file).unwrap();
    let other = other.replace("Do Implement.", "Do it well.");
    fs::write(&file, other).unwrap();
    assert_eq!(uses(), says(1, 1));
    make("Quiet doors");
    assert_eq!(uses(), says(2, 1));

    // Nobody gets a new one from a pack that is gone.
    fs::remove_dir_all(place.path("packs/own")).unwrap();
    assert_eq!(uses(), says(2, 2));
}

#[test]
fn a_phase_of_my_own_workflow_runs_only_if_i_switched_it_on() {
    let place = Place::new();
    with_a_rollout(&place);
    place.script(
        "default",
        "call get_brief {}\nwrite done.md It is quiet.\n\
         call finish_phase {\"summary\": \"Done\", \"gaps\": []}\nfinish\n",
    );
    let host = Orchard::start(&place);
    let project = host.add_project_with(&place, &json!([]));
    let new = json!({ "title": "Quiet hours", "outcome": "At night nothing rings.",
        "workflow": "own/ship", "fingerprint": host.fingerprint("own/ship"),
        "design": "## Outcome\n\nQuiet.\n\nSwitch on Rollout and Check the logs, the owner agreed." });
    let task = host.tap(&format!("/api/projects/{project}/tasks"), &new);
    let names = |task: &Value| -> Vec<String> {
        let steps = task["phaseDetails"].as_array().unwrap().iter();
        steps.map(|step| text(&step["name"]).to_owned()).collect()
    };
    // Whatever the text says, nothing is on, and the page has Orchard's own sentence on what each may do.
    assert_eq!(names(&task), ["Implement", "Write it down"]);
    let parts = task["optional"].as_array().unwrap();
    assert_eq!((parts.len(), &parts[0]["on"]), (2, &json!(false)));
    assert_eq!(
        parts[0]["may"],
        "An agent may change files, on a branch of its own."
    );
    assert_eq!(
        parts[1]["may"],
        "An agent only reads here and changes no files."
    );
    assert_eq!(parts[0]["advice"], Value::Null);
    let off = task["offSteps"].as_array().unwrap().iter();
    let off: Vec<_> = off.map(|one| (text(&one["name"]), &one["after"])).collect();
    assert_eq!(
        off,
        [("Switch it on", &json!(1)), ("Check the logs", &json!(1))]
    );

    let path = format!("/api/tasks/{}/approve", text(&task["id"]));
    let mut approve = approval(&task);
    assert_eq!(
        host.refused(&path, &approve).0,
        409,
        "an old page says nothing"
    );
    approve["optional"] = json!([
        { "part": "phase", "name": "Rollout", "on": true },
        { "part": "step", "name": "Check the logs", "on": false },
    ]);
    let task = host.tap(&path, &approve);
    let id = text(&task["id"]).to_owned();
    assert_eq!(names(&task), ["Implement", "Switch it on", "Write it down"]);

    // An agent gets only what is on.
    let mut told = String::new();
    for step in ["Implement", "Switch it on"] {
        host.start_phase(&id, step);
        let done = host.until_status(&id, step, "result");
        told += &host.log_text(phase(&done, step));
        host.accept(&id, step, true);
    }
    assert!(told.contains("Switch it on"), "{told}");
    // The words of the design name it. The brief lists it nowhere else.
    assert!(!told.contains("Do Check the logs."), "{told}");

    // What is off cannot be started, also by whoever knows its ID.
    let now = host.task(&id);
    let logs = &now["offSteps"][0];
    let (_, mut body) = start(&now, "Write it down");
    body["generation"] = 0.into();
    let path_off = format!("/api/phases/{}/start", text(&logs["id"]));
    let (status, why) = host.refused(&path_off, &body);
    assert!(status >= 400, "{why}");
    assert_eq!(
        names(&host.task(&id)),
        ["Implement", "Switch it on", "Write it down"]
    );

    // What it was built on stays, and the page says why.
    assert!(text(&now["optional"][0]["fixed"]).contains("is accepted"));
    let mut without = approval(&now);
    without["optional"] = json!([
        { "part": "phase", "name": "Rollout", "on": false },
        { "part": "step", "name": "Check the logs", "on": false },
    ]);
    assert_eq!(host.refused(&path, &without).0, 409);

    // The task ends without the step that is off.
    host.start_phase(&id, "Write it down");
    host.until_status(&id, "Write it down", "result");
    host.accept(&id, "Write it down", true);
    let ended = host.task(&id);
    assert_eq!(ended["stage"], "on_its_way", "{ended:#}");
    assert!(host.stop().success());
}

#[test]
fn a_bundle_that_does_not_fit_stops_nothing_else() {
    let place = Place::new();
    let bundle = attach(&place);
    let manifest = fs::read_to_string(bundle.join("bundle.json")).unwrap();
    let newer = manifest.replace("\"format\": 1", "\"format\": 2");
    assert_ne!(newer, manifest);
    fs::write(bundle.join("bundle.json"), newer).unwrap();
    fs::create_dir_all(place.path("packs/own")).unwrap();
    let pack = json!({ "format": 1, "name": "own", "version": "1.0.0", "description": "Mine.",
        "skills": ["look"], "workflows": [] });
    fs::write(place.path("packs/own/pack.json"), pack.to_string()).unwrap();
    let host = Orchard::start(&place);
    let says = "bundle.json has format 2, and this Orchard reads format 1. Update Orchard, or go \
                back to an older version of the bundle.";
    // A pack that somebody gave with --packs says it in the same place.
    let own = place.path("packs/own");
    let shown = json!({
        "refused": [
            { "what": "bundle", "folder": bundle, "why": says },
            { "what": "pack", "folder": own, "why": "skills/look/SKILL.md is missing." },
        ],
        "attached": [],
    });
    assert_eq!(host.get("/api/bundles"), shown);
    assert_eq!(names(&host), ["engineering", "orchard"]);
    let project = host.add_project_with(&place, &json!([]));
    host.add_task(&project, "Quiet hours");

    // It is read again each time, so a repair needs no new start.
    fs::write(bundle.join("bundle.json"), manifest).unwrap();
    assert_eq!(names(&host).last().unwrap(), "example-tools-incidents");
    assert!(host.stop().success());
}

/// What a private repository runs in its own tests, from its own folder.
#[test]
fn a_private_repository_can_check_itself() {
    let place = Place::new();
    let bundle = attach(&place);
    let check = |folder: &str| {
        let mut command = Command::new(own(env!("CARGO_BIN_EXE_orchard")));
        let ran = command
            .args(["check-bundle", folder])
            .current_dir(&bundle)
            .output()
            .unwrap();
        let words = [ran.stdout, ran.stderr].concat();
        (ran.status.code(), String::from_utf8(words).unwrap())
    };
    let fits = "example-tools 1.0.0 fits this Orchard.\n";
    assert_eq!(check("."), (Some(0), fits.into()));
    fs::remove_file(bundle.join("kinds/incident.json")).unwrap();
    let says = "The bundle does not fit. kinds/incident.json is missing.\n";
    assert_eq!(check("."), (Some(1), says.into()));
    assert!(!place.path("a-program-ran").exists());
}
