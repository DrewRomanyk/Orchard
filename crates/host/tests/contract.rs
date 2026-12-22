//! The Rust types and `web/src/api/types.ts` describe the same JSON.
//!
//! This writes one file of samples for each type to `target/tmp/contract`, or to the folder in
//! `ORCHARD_SAMPLES`. The client's type check can read them. Without that check, this compares
//! the field names.

use std::{
    collections::{BTreeMap, BTreeSet},
    env, fs,
    path::PathBuf,
};

use orchard_host::types::*;
use serde::{Serialize, de::DeserializeOwned};
use serde_json::{Value, json};

fn s(text: &str) -> String {
    text.into()
}

const AT: &str = "2026-12-21T22:20:00Z";

fn run() -> Run {
    Run {
        generation: 2,
        account_id: s("codex"),
        started_at: s(AT),
        publication: 3,
        revision: 1,
        ended_at: None,
        ending: None,
        detail: None,
        set_aside: None,
    }
}

fn ended(ending: Ending) -> Run {
    Run {
        ended_at: Some(s(AT)),
        ending: Some(ending),
        detail: Some(s("Usage limit reached until 23:08")),
        set_aside: Some(SetAside {
            reference: s("refs/orchard/aside/p/1"),
            files: 2,
        }),
        ..run()
    }
}

fn request() -> HelpRequest {
    HelpRequest {
        id: s("q-1"),
        task_id: s("t-1"),
        phase_id: s("p-1"),
        kind: HelpKind::Decision,
        state: HelpState::Open,
        with: With::Lead,
        version: 1,
        wordings: 1,
        goal: s("Quiet hours"),
        situation: s("The design does not say."),
        ask: s("Wake a snoozed task?"),
        blocking: true,
        safe_default: s("Keep it snoozed."),
        attempts: vec![s("Read the design.")],
        options: vec![HelpOption {
            response_id: s("a"),
            label: s("Keep"),
            consequence: s("Fewer interruptions."),
        }],
        publication: 3,
        revision: 1,
        account: s("Codex"),
        asked_at: s(AT),
        lead_note: None,
        requested_scope: None,
        recommendation: None,
        answer: None,
        corrected: None,
        closed_because: None,
    }
}

fn answered(kind: AnswerKind) -> HelpRequest {
    HelpRequest {
        lead_note: Some(s("I recommend the first.")),
        requested_scope: Some(s("Read the fixture")),
        recommendation: Some(s("Keep")),
        answer: Some(Answered {
            kind,
            label: s("Keep"),
            by: s("Drew"),
            at: s(AT),
            response_id: Some(s("a")),
            note: Some(s("For now.")),
            basis: Some(s("Publication 3, Scope")),
        }),
        corrected: Some(Corrected {
            label: s("Wake"),
            at: s(AT),
            note: Some(s("Wrong section.")),
        }),
        closed_because: Some(s("A newer approval.")),
        ..request()
    }
}

fn phase() -> Phase {
    Phase {
        id: s("p-1"),
        task_id: s("t-1"),
        name: s("Build"),
        purpose: s("Make it work"),
        proof: s("The cases"),
        read_only: false,
        status: PhaseStatus::Ready,
        base_moved: false,
        needs_review: false,
        history: vec![],
        checks: vec![],
        evidence: vec![],
        waiting: vec![],
        blocked_by: None,
        branch: None,
        base_commit: None,
        run: None,
        save: None,
        result: None,
        handoff_blocked: None,
    }
}

fn result(decision: Option<ResultVerdict>) -> PhaseResult {
    PhaseResult {
        id: s("r-1"),
        commit: s("c1"),
        publication: 3,
        revision: 1,
        summary: s("Done."),
        gaps: vec![s("Windows")],
        at: s(AT),
        decision: decision.map(|kind| Decided {
            kind,
            by: s("Drew"),
            at: s(AT),
            note: Some(s("Again, please.")),
        }),
    }
}

fn full_phase() -> Phase {
    Phase {
        history: vec![ended(Ending::Stopped)],
        checks: checks(),
        evidence: vec![Evidence {
            claim: s("It works."),
            method: s("cargo test"),
            observed: s("12 passed"),
            commit: s("c1"),
            current: true,
        }],
        waiting: all(MessageKind::ALL, |kind| Message {
            id: s("m-1"),
            kind,
            text: s("Keep it."),
            at: s(AT),
        }),
        blocked_by: Some(s("Its design is not approved.")),
        branch: Some(s("orchard/task-build")),
        base_commit: Some(s("c0")),
        run: Some(run()),
        save: Some(Save {
            number: 1,
            commit: s("c1"),
            note: s("Half."),
            at: s(AT),
        }),
        result: Some(result(None)),
        handoff_blocked: Some(s("The last worker may still run.")),
        ..phase()
    }
}

fn checks() -> Vec<Check> {
    all(CheckState::ALL, |state| Check {
        name: s("test"),
        state,
        commit: s("c1"),
        output: (state != CheckState::Waiting).then(|| s("ok")),
    })
}

fn design() -> Design {
    Design {
        id: s("d-1"),
        title: s("Inbox"),
        revisions: vec![RevisionLine {
            number: 1,
            author: s("Drew"),
            at: s(AT),
        }],
        latest: revision(),
        publication: None,
        edit: None,
    }
}

fn revision() -> DesignRevision {
    DesignRevision {
        number: 1,
        text: s("# Inbox"),
    }
}

fn full_design() -> Design {
    Design {
        publication: Some(Publication {
            number: 3,
            revision: 1,
            by: s("Drew"),
            at: s(AT),
        }),
        edit: Some(DesignEdit {
            protected_sections: vec![s("Acceptance")],
            other_sections: vec![s("Notes")],
            closes: vec![s("q-1")],
        }),
        ..design()
    }
}

fn summary() -> TaskSummary {
    TaskSummary {
        id: s("t-1"),
        project_id: s("pr-1"),
        title: s("Quiet hours"),
        workflow: s("Build a change"),
        updated_at: s(AT),
        phases: all(PhaseStatus::ALL, |status| PhaseLine {
            id: s("p-1"),
            name: s("Build"),
            status,
        }),
    }
}

fn task(design: Design, phase_details: Vec<Phase>, requests: Vec<HelpRequest>) -> Task {
    Task {
        summary: summary(),
        outcome: s("People sleep."),
        design,
        phase_details,
        requests,
    }
}

fn project(lead: Option<Lead>) -> Project {
    Project {
        id: s("pr-1"),
        name: s("Orchard"),
        repo: s("/code/orchard"),
        base: s("main"),
        checks: vec![CheckCommand {
            name: s("test"),
            command: vec![s("cargo"), s("test")],
        }],
        open_tasks: 1,
        lead,
    }
}

fn lead(status: LeadStatus) -> Lead {
    let working = status == LeadStatus::Working;
    Lead {
        account_id: s("codex"),
        starts_itself: true,
        status,
        left: 9,
        run: working.then(run),
        detail: working.then(|| s("It is busy.")),
    }
}

fn inbox_item(section: Section, kind: InboxKind, full: bool) -> InboxItem {
    InboxItem {
        id: s("i-1"),
        section,
        kind,
        title: s("Wake a snoozed task?"),
        detail: s("Build"),
        task_id: s("t-1"),
        project: s("Orchard"),
        at: s(AT),
        phase_id: full.then(|| s("p-1")),
        request_id: full.then(|| s("q-1")),
    }
}

fn account(kind: AccountKind, budget: Budget, starts: Starts, available: bool) -> Account {
    Account {
        id: s("codex"),
        name: s("Codex"),
        kind,
        available,
        reach: s("Its worktree"),
        pays: s("Your plan"),
        budget,
        starts,
        why: (!available).then(|| s("It is signed out.")),
    }
}

fn pack() -> Pack {
    Pack {
        name: s("engineering"),
        version: s("0.1.0"),
        description: s("Skills"),
        skills: vec![Skill {
            name: s("review"),
            description: s("Use when reviewing."),
        }],
        workflows: vec![Workflow {
            id: s("engineering/build"),
            name: s("Build a change"),
            version: s("0.1.0"),
            description: s("From design to review"),
            design_template: s("# Outcome"),
            phases: vec![WorkflowPhase {
                name: s("Build"),
                purpose: s("Make it work"),
                proof: s("The cases"),
                read_only: false,
                skills: vec![s("review")],
            }],
        }],
    }
}

fn all<T: Copy, U>(words: &[T], make: impl Fn(T) -> U) -> Vec<U> {
    words.iter().map(|word| make(*word)).collect()
}

/// Samples of every type the Host sends, each with and without its optional fields.
fn samples() -> BTreeMap<&'static str, Vec<Value>> {
    let mut samples = BTreeMap::new();
    let mut add = |name, values: Vec<Value>| assert!(samples.insert(name, values).is_none());
    add(
        "Session",
        vec![
            json(&Session {
                signed_in: false,
                owner: None,
                csrf: None,
            }),
            json(&Session {
                signed_in: true,
                owner: Some(s("Drew")),
                csrf: Some(s("c")),
            }),
        ],
    );
    let leads = all(LeadStatus::ALL, |status| project(Some(lead(status))));
    add(
        "Project",
        [vec![project(None)], leads]
            .concat()
            .iter()
            .map(json)
            .collect(),
    );
    add("Lead", all(LeadStatus::ALL, |status| json(&lead(status))));
    add("CheckCommand", vec![json(&project(None).checks[0])]);
    add("TaskSummary", vec![json(&summary())]);
    let full = task(full_design(), vec![phase(), full_phase()], vec![request()]);
    add(
        "Task",
        vec![json(&task(design(), vec![], vec![])), json(&full)],
    );
    add("Design", vec![json(&design()), json(&full_design())]);
    add("Publication", vec![json(&full_design().publication)]);
    add("DesignRevision", vec![json(&revision())]);
    add("DesignEdit", vec![json(&full_design().edit)]);
    add("Phase", vec![json(&phase()), json(&full_phase())]);
    let runs = all(Ending::ALL, |ending| json(&ended(ending)));
    add("Run", [vec![json(&run())], runs].concat());
    add("Save", vec![json(&full_phase().save)]);
    add("Check", checks().iter().map(json).collect());
    add("Evidence", vec![json(&full_phase().evidence[0])]);
    let decided = all(ResultVerdict::ALL, |kind| json(&result(Some(kind))));
    add("PhaseResult", [vec![json(&result(None))], decided].concat());
    add("Message", full_phase().waiting.iter().map(json).collect());
    let mut requests = all(AnswerKind::ALL, answered);
    requests.push(request());
    requests.extend(all(HelpKind::ALL, |kind| HelpRequest { kind, ..request() }));
    requests.extend(all(HelpState::ALL, |state| HelpRequest {
        state,
        ..request()
    }));
    requests.extend(all(With::ALL, |with| HelpRequest { with, ..request() }));
    add("HelpRequest", requests.iter().map(json).collect());
    let mut items = all(Section::ALL, |section| {
        inbox_item(section, InboxKind::Start, false)
    });
    items.extend(all(InboxKind::ALL, |kind| {
        inbox_item(Section::NeedsYou, kind, true)
    }));
    add("InboxItem", items.iter().map(json).collect());
    add("Inbox", vec![json(&Inbox { items })]);
    let mut accounts = all(AccountKind::ALL, |k| {
        account(k, Budget::Left, Starts::Ask, true)
    });
    let codex = AccountKind::Codex;
    accounts.extend(all(Budget::ALL, |b| {
        account(codex, b, Starts::Balanced, false)
    }));
    add("Account", accounts.iter().map(json).collect());
    add("Pack", vec![json(&pack())]);
    add("Workflow", vec![json(&pack().workflows[0])]);
    let line = |kind| LogLine {
        n: 1,
        at: s(AT),
        kind,
        text: s("cargo test"),
    };
    add("LogLine", all(LogKind::ALL, |kind| json(&line(kind))));
    let change = |patch| FileChange {
        path: s("src/lib.rs"),
        added: 1,
        removed: 0,
        patch,
    };
    add(
        "FileChange",
        vec![json(&change(None)), json(&change(Some(s("+x"))))],
    );
    let changes = Changes {
        from: s("c0"),
        to: s("c1"),
        files: vec![change(None), change(Some(s("+x")))],
        more: 3,
    };
    add("Changes", vec![json(&changes)]);
    add(
        "Refusal",
        all(Problem::ALL, |error| json(&Refusal::new(error, "No."))),
    );
    add(
        "Changed",
        vec![json(&Changed {
            tasks: vec![s("t-1")],
            projects: vec![],
        })],
    );
    samples
}

fn json<T: Serialize>(value: &T) -> Value {
    serde_json::to_value(value).unwrap()
}

/// One example of every body, with all of its fields.
fn bodies() -> BTreeMap<&'static str, Value> {
    BTreeMap::from([
        (
            "NewProject",
            json!({"requestId": "1", "name": "n", "repo": "/r", "base": "main",
            "checks": [{"name": "test", "command": ["true"]}]}),
        ),
        (
            "SetLead",
            json!({"requestId": "1", "accountId": "a", "startsItself": true}),
        ),
        (
            "NewTask",
            json!({"requestId": "1", "title": "t", "outcome": "o", "workflow": "w",
            "design": "# d"}),
        ),
        (
            "NewRevision",
            json!({"requestId": "1", "text": "# d", "after": 1}),
        ),
        (
            "Approval",
            json!({"requestId": "1", "revision": 1, "publication": 0, "closes": ["q"]}),
        ),
        (
            "Start",
            json!({"requestId": "1", "accountId": "a", "publication": 1, "generation": 0}),
        ),
        (
            "Continue",
            json!({"requestId": "1", "accountId": "a", "publication": 1,
            "generation": 1, "reviewed": true, "save": 1, "setAside": "refs/x"}),
        ),
        (
            "Reopen",
            json!({"requestId": "1", "resultId": "r", "note": "n"}),
        ),
        (
            "ResultDecision",
            json!({"requestId": "1", "resultId": "r", "commit": "c",
            "publication": 1, "checks": [{"name": "test", "state": "fail"}], "despiteChecks": true, "decision": "send_back", "note": "n"}),
        ),
        (
            "Answer",
            json!({"requestId": "1", "version": 1, "publication": 1, "responseId": "a",
            "note": "n"}),
        ),
    ])
}

/// The Host has to take the body with all fields and with only the required ones.
fn reads<T: DeserializeOwned>(name: &str, full: &Value, required: &BTreeSet<String>) {
    let mut least = full.clone();
    least
        .as_object_mut()
        .unwrap()
        .retain(|key, _| required.contains(key));
    for body in [full, &least] {
        let read = serde_json::from_value::<T>(body.clone());
        read.unwrap_or_else(|error| panic!("{name} {body}: {error}"));
    }
    for key in required {
        let mut short = full.clone();
        short.as_object_mut().unwrap().remove(key);
        assert!(
            serde_json::from_value::<T>(short).is_err(),
            "{name} works without {key}"
        );
    }
}

/// The names of an interface's fields: all, and the required ones.
type Fields = (BTreeSet<String>, BTreeSet<String>);

/// Reads the interfaces of `types.ts`, whose format is simple enough for this.
fn interfaces() -> BTreeMap<String, Fields> {
    let text = include_str!("../../../web/src/api/types.ts");
    let mut found: BTreeMap<String, Fields> = BTreeMap::new();
    let mut open: Option<(String, Fields)> = None;
    for line in text.lines() {
        if let Some(rest) = line.strip_prefix("export interface ") {
            let mut words = rest.split_whitespace();
            let name = words.next().unwrap();
            let base = words.nth(1).filter(|_| rest.contains(" extends "));
            let fields = base.map(|base| found[base].clone()).unwrap_or_default();
            open = Some((name.into(), fields));
        } else if line == "}" {
            found.extend(open.take());
        } else if let Some((_, (all, required))) = &mut open
            && let Some((name, _)) = line.strip_prefix("  ").and_then(|l| l.split_once(':'))
            && name.starts_with(|c: char| c.is_ascii_lowercase())
        {
            let optional = name.strip_suffix('?');
            all.insert(optional.unwrap_or(name).into());
            if optional.is_none() {
                required.insert(name.into());
            }
        }
    }
    found
}

fn keys(value: &Value) -> BTreeSet<String> {
    value.as_object().unwrap().keys().cloned().collect()
}

#[test]
fn the_host_sends_what_the_client_expects() {
    let place = env::var_os("ORCHARD_SAMPLES").map_or_else(
        || PathBuf::from(env!("CARGO_TARGET_TMPDIR")).join("contract"),
        PathBuf::from,
    );
    fs::create_dir_all(&place).unwrap();
    let interfaces = interfaces();
    let mut covered: BTreeSet<&str> = bodies().into_keys().collect();
    for (name, values) in samples() {
        let (all, required) = &interfaces[name];
        let seen: Vec<_> = values.iter().map(keys).collect();
        let always = seen.iter().skip(1).fold(seen[0].clone(), |a, b| &a & b);
        let ever: BTreeSet<_> = seen.iter().flatten().cloned().collect();
        assert_eq!(&ever, all, "{name}: all fields");
        assert_eq!(&always, required, "{name}: fields that are always there");
        assert!(
            !Value::from(values.clone()).to_string().contains("null"),
            "{name}"
        );
        let text = serde_json::to_string_pretty(&values).unwrap();
        fs::write(place.join(format!("{name}.json")), text).unwrap();
        covered.insert(name);
    }
    let missing: Vec<_> = interfaces
        .keys()
        .filter(|n| !covered.contains(n.as_str()))
        .collect();
    assert_eq!(missing, ["Command"], "Add samples for these");
}

#[test]
fn the_host_reads_what_the_client_sends() {
    let interfaces = interfaces();
    for (name, body) in bodies() {
        let (all, required) = &interfaces[name];
        assert_eq!(&keys(&body), all, "{name}");
        match name {
            "NewProject" => reads::<NewProject>(name, &body, required),
            "SetLead" => reads::<SetLead>(name, &body, required),
            "NewTask" => reads::<NewTask>(name, &body, required),
            "NewRevision" => reads::<NewRevision>(name, &body, required),
            "Approval" => reads::<Approval>(name, &body, required),
            "Start" => reads::<Start>(name, &body, required),
            "Continue" => reads::<Continue>(name, &body, required),
            "Reopen" => reads::<Reopen>(name, &body, required),
            "ResultDecision" => reads::<ResultDecision>(name, &body, required),
            "Answer" => reads::<Answer>(name, &body, required),
            other => panic!("{other} is not read"),
        }
    }
}
