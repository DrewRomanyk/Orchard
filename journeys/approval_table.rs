//! The queued work, the lines a person read, and the receipts after their tap.
use super::*;
use crate::{
    automatic_writes::{BY_ITSELF, ByItself},
    start_paths::{WAYS, Way},
};
use orchard_core::needs_person::Action;
use std::{collections::BTreeSet, thread::sleep, time::Duration};

#[derive(Clone, Copy, Debug, Ord, PartialOrd, Eq, PartialEq)]
enum Case {
    Start,
    Finish,
    Open,
    Resume,
    Comment,
    Flag,
    Merge,
    Ready,
    Earlier,
    Lower,
}

#[test]
fn each_effect_of_an_approval_matches_what_happens() {
    use Case::*;
    let mut rows = BTreeSet::new();
    for (path, way) in WAYS {
        match way {
            Way::Before => {
                assert!(matches!(
                    *path,
                    "host/orchard/beforehand::hand_to" | "store/beforehand::start_approved"
                ));
                rows.insert(Start);
            }
            Way::ByItself(test) | Way::Same(test) => {
                assert!(!test.is_empty());
                // The trigger for each is independent of publishing a design.
                match *path {
                    "host/orchard/beforehand::continue_one"
                    | "store/artifact_links::continue_awaited"
                    | "host/orchard/limits::go_on_one"
                    | "store/limits::go_on_after_limit"
                    | "host/orchard/log_readers::begin_to_read"
                    | "store/log_readers::may_ever"
                    | "store/log_readers::may_begin"
                    | "store/log_readers::begin"
                    | "host/orchard/lead::try_wake_lead"
                    | "store/leads::may_take"
                    | "store/leads::start_lead"
                    | "store/leads::start_or_not"
                    | "host/orchard/interrupts::go_on"
                    | "store/interrupts::begin"
                    | "host/orchard/disk_room::goes_on_waiting" => {}
                    new => panic!("Can an approval release {new}?"),
                }
            }
            Way::Tap | Way::Helps | Way::Demo | Way::Unrelated => {}
        }
    }
    for (right, writers) in BY_ITSELF {
        if let ByItself::No(why) = right {
            assert!(!why.is_empty());
            if writers.contains(&"begin_confirmed") {
                rows.insert(Ready);
                rows.insert(Earlier);
            }
            continue;
        }
        let ByItself::Asks(actions) = right else {
            unreachable!()
        };
        for action in *actions {
            rows.insert(match action {
                Action::Start => Start,
                Action::Accept => Finish,
                Action::Push => Resume,
                Action::Open => Open,
                Action::Answer | Action::Outside => Comment,
                Action::Flag => Flag,
                Action::Merge => Merge,
            });
        }
        for writer in *writers {
            match *writer {
                "send_by_rule" | "send_on_by_rule" | "may_push" | "may_ask" | "begin_by_rule"
                | "prepare_action" | "send_prepared" | "may_still_merge" | "start_approved" => {}
                // Each needs its own trigger: a question, news, a limit, a fresh result or a schedule.
                "start_is_kept" | "continue_awaited" | "go_on_after_limit" | "start_lead"
                | "accept_as_lead" | "accept_by_checks" | "may_still_move" | "move_on" => {}
                new => panic!("Which approval can release {new}?"),
            }
        }
    }
    rows.insert(Lower);
    let mut failures = vec![];
    for row in rows {
        if std::panic::catch_unwind(|| match row {
            Start => waiting(),
            Finish => restored_change(false),
            Open => restored_change(true),
            Resume => resumes(),
            Flag => flag(),
            Merge => returning_request("rule"),
            Ready => returning_request("draft"),
            Earlier => {
                returning_request("previousYes");
                returning_request("afterDraft");
            }
            Comment => comments(),
            Lower => removed_dependency(),
        })
        .is_err()
        {
            failures.push(row);
        }
    }
    assert!(
        failures.is_empty(),
        "approval rows that failed: {failures:?}"
    );
}

fn receipts(place: &Place) -> Vec<String> {
    place.rows("SELECT action FROM artifact_actions
        UNION ALL SELECT CASE WHEN onto IS NOT NULL THEN 'add' WHEN draft THEN 'draft' ELSE 'open' END
        FROM sendings WHERE state='opened'
        UNION ALL SELECT 'start' FROM workers
        UNION ALL SELECT 'rollout' FROM rollout_moves")
}

pub(super) fn compare(
    place: &Place,
    host: &Orchard,
    task: &str,
    page: &Value,
    expected: &[&str],
    wait: impl FnOnce(),
) -> Value {
    let before = receipts(place);
    let lines = returned::plan(host, task, page);
    let mut names = vec![];
    for line in &lines {
        let fact = &line["fact"];
        let kind = text(&fact["kind"]);
        if !matches!(kind, "action" | "merge" | "finish" | "exposure") {
            names.push(kind);
        }
        for then in fact["then"].as_array().unwrap() {
            names.push(text(&then["action"]));
        }
        assert!(!text(&line["says"]).is_empty());
    }
    names.sort();
    assert_eq!(names, expected, "card: {lines:?}");
    let path = format!("/api/tasks/{task}/approve");
    let mut yes = returned::yes(page);
    let facts: Vec<_> = lines.iter().map(|line| line["fact"].clone()).collect();
    for i in 0..facts.len() {
        let mut missing = facts.clone();
        missing.remove(i);
        yes["effects"] = missing.into();
        assert_eq!(host.refused(&path, &yes).0, 409);
    }
    assert_eq!(receipts(place), before);
    yes["effects"] = facts.into();
    let published = host.tap(&path, &yes);
    wait();
    sleep(Duration::from_millis(1200));
    let mut actual = receipts(place);
    for old in before {
        actual.remove(actual.iter().position(|one| one == &old).unwrap());
    }
    actual.sort();
    assert_eq!(actual, names, "card: {lines:?}");
    published
}

fn resumes() {
    let (desk, host, project, hold) = held_by_right("create opens");
    let task = host.draft_task(&project, "Two", SMALL_CHANGE, TWO_CHANGES);
    returned::finish_data(&host, &task, || hold.on());
    hold.until_there();
    pause(&host, &project);
    hold.go_on();
    until("interrupted", || {
        host.task(&task)["changes"][0]["pullRequest"]["state"] == "half"
    });
    returned::leave_out(&host, &task);
    go_on(&host, &project);
    let page = returned::back(&host, &task, TWO_CHANGES);
    assert!(desk.asked("create").is_empty());
    let after = &page["changes"][1]["afterApproval"]["accept"];
    assert!(
        text(&after[0]["says"]).contains("resume sending"),
        "{after}"
    );
    compare(&desk.place, &host, &task, &page, &["open"], || {
        until("resumed once", || desk.asked("create").len() == 1);
    });
    host.stop();
}

fn comments() {
    let (desk, host, project) = begun(None);
    works(&desk, "", None);
    allow(&host, &project, ("by_itself", false, false));
    let task = host.draft_task(&project, "Two", SMALL_CHANGE, TWO_CHANGES);
    returned::finish_data(&host, &task, || {});
    until("linked", || {
        host.task(&task)["changes"][0]["pullRequest"]["artifactId"].is_string()
    });
    let artifact = text(&host.task(&task)["changes"][0]["pullRequest"]["artifactId"]).to_owned();
    returned::leave_out(&host, &task);
    let mut rule = rule_by_itself(&host, "comment");
    rule["input"] = json!([{"name":"text","is":"Ready to read"}]);
    host.tap(&format!("/api/projects/{project}/rules"), &rule);
    let path = format!("/api/artifacts/{artifact}");
    host.tap(&format!("{path}/look"), &json!({}));
    let page = returned::back(&host, &task, TWO_CHANGES);
    assert_eq!(host.get(&path)["actions"], json!([]));
    assert_eq!(
        page["changes"][1]["afterApproval"]["accept"][0]["fact"]["then"][0]["action"],
        "comment"
    );
    compare(&desk.place, &host, &task, &page, &["comment"], || {
        until("a comment", || {
            host.get(&path)["actions"][0]["action"] == "comment"
        });
    });
    host.stop();
}

fn flag() {
    linked_flag(false);
}

#[test]
fn a_resting_rule_can_move_the_same_flag_the_design_names() {
    linked_flag(true);
}

fn linked_flag(bound: bool) {
    use crate::{
        places::PLACE,
        shop::{self, FLAG, Shop},
    };
    let shop = Shop::new();
    shop.place.script(
        "implement",
        "write bells.txt Loud\ncall finish_phase {\"summary\":\"Built\",\"gaps\":[]}\nfinish\n",
    );
    shop.place.script("verify","call take_messages {}\ncall finish_phase {\"summary\":\"Read\",\"gaps\":[],\"handled\":\"$ids\"}\nfinish\n");
    shop.place.script("review", CLEAR);
    let host = shop.host();
    for kind in [FLAG, PLACE] {
        shop::agree(&host, kind);
    }
    let project = host.add_project_with(&shop.place, &json!([]));
    let task = host.draft_task(&project, "Menu", SMALL_CHANGE, TWO_CHANGES);
    shop.link(&host, PLACE, "shop.json", &task);
    returned::finish_data(&host, &task, || {});
    let step = phase(&of(&host.task(&task), 0), "Review")["id"].clone();
    let name = shop
        .path("flags.json#menu")
        .display()
        .to_string()
        .replace('#', "%23");
    let found = host.get(&format!("/api/artifacts/find?text={name}"));
    host.tap("/api/artifacts", &json!({"kindId":FLAG,"theirs":found["found"][0]["theirs"],"taskId":task,"phaseId":step,"role":"Its flag","wants":[]}));
    let flag = shop
        .place
        .rows("SELECT id FROM artifacts WHERE kind='orchard/flag-file'")
        .remove(0);
    let link = &host.get(&format!("/api/artifacts/{flag}"))["links"][0];
    if link["access"]["change"] != true {
        host.tap(&format!("/api/links/{}/access", text(&link["id"])), &json!({"number":link["number"],"shown":link["access"]["shown"],"action":"change","allow":true}));
    }
    returned::leave_out(&host, &task);
    let kinds = host.get("/api/kinds");
    let kind = kinds["attached"]
        .as_array()
        .unwrap()
        .iter()
        .find(|k| k["id"] == FLAG)
        .unwrap();
    let action = kind["actions"]
        .as_array()
        .unwrap()
        .iter()
        .find(|a| a["name"] == "switch")
        .unwrap();
    let rule = json!({"kindId":FLAG,"artifactId":flag,"action":"switch","who":"by_itself","input":[{"name":"state","is":"on"}],"conditions":[{"field":"state","is":"off"}],"shown":action["shown"],"number":0});
    host.tap(&format!("/api/projects/{project}/rules"), &rule);
    host.tap(&format!("/api/artifacts/{flag}/look"), &json!({}));
    let design = if bound {
        format!(
            "{TWO_CHANGES}\n```behind\nchange: data\nflag: {}#menu\nvariant: new\nruns in: {}\n```",
            shop.path("flags.json").display(),
            shop.path("shop.json").display()
        )
    } else {
        TWO_CHANGES.into()
    };
    let page = returned::back(&host, &task, &design);
    if bound {
        let lines = returned::plan(&host, &task, &page);
        let exposure = lines
            .iter()
            .find(|line| line["fact"]["kind"] == "exposure")
            .unwrap();
        assert!(
            text(&exposure["says"]).contains("may change who gets it"),
            "{exposure}"
        );
        assert!(!text(&exposure["says"]).contains("Off for everyone"));
    }
    assert!(!shop.flag().0);
    assert_eq!(
        page["changes"][1]["afterApproval"]["accept"][0]["fact"]["then"][0]["action"],
        "switch"
    );
    compare(&shop.place, &host, &task, &page, &["switch"], || {
        until("switched", || shop.flag().0)
    });
    host.stop();
}

fn waiting() {
    let (desk, host, project) = begun(None);
    works(&desk, "", None);
    let task = host.draft_task(&project, "Two", SMALL_CHANGE, TWO_CHANGES);
    returned::leave_data_out(&host, &task, || {});
    let next = host.add_task(&project, "Next");
    let waiting = host.tap(
        &format!("/api/tasks/{next}/waits"),
        &json!({
            "version":host.task(&next)["plan"]["version"],
            "waits":[{"on":task,"step":"phase","phase":"Implement","until":"accepted"}]
        }),
    );
    host.allow_spending();
    let (path, body) = by_itself(&host, &waiting, STAND_IN, &["Implement"]);
    host.tap(&path, &body);
    let only = TWO_CHANGES.split("```change\nname: page").next().unwrap();
    let page = returned::back(&host, &task, only);
    assert_eq!(phase(&host.task(&next), "Implement")["status"], "blocked");
    compare(&desk.place, &host, &task, &page, &["start"], || {
        host.until_status(&next, "Implement", "result");
    });
    host.stop();
}

fn removed_dependency() {
    let (desk, host, project) = begun(None);
    works(&desk, "", None);
    allow(&host, &project, ("by_itself", false, false));
    let task = host.draft_task(&project, "Two", SMALL_CHANGE, TWO_CHANGES);
    returned::finish_data(&host, &task, || {});
    until("linked", || {
        host.task(&task)["changes"][0]["pullRequest"]["artifactId"].is_string()
    });
    let artifact = text(&host.task(&task)["changes"][0]["pullRequest"]["artifactId"]).to_owned();
    returned::leave_out(&host, &task);
    merges_by_itself(&host, &project);
    let at = format!("/api/artifacts/{artifact}/look");
    host.tap(&at, &json!({}));
    let design = TWO_CHANGES.replace("```change\nname: data", "```change\nname: first\ntitle: A new base\nstands on: nothing\n```\n\n```change\nname: data")
        .replace("in the data\nstands on: nothing", "in the data\nstands on: first");
    let page = returned::back(&host, &task, &design);
    host.tap(
        &format!("/api/tasks/{task}/approve"),
        &returned::checked(&host, &task, &page, "lower"),
    );
    host.tap(&at, &json!({}));
    let page = host.tap(
        &format!("/api/tasks/{task}/design"),
        &json!({"after":3,"text":TWO_CHANGES}),
    );
    assert_eq!(desk.merges(), 0);
    compare(&desk.place, &host, &task, &page, &["merge"], || {
        host.tap(&at, &json!({}));
        until("one merge", || desk.merges() == 1);
    });
    host.stop();
}

/// The only automatic later commit is a repair of a draft. Its grant belongs
/// to the old design, so this interrupted push must stay interrupted.
#[test]
fn returning_does_not_resume_a_later_commit_of_an_earlier_design() {
    let desk = Desk::new();
    follows_its_branch(&desk.there, &desk.github);
    works(&desk, "", None);
    let (host, hold) = Orchard::start_and_hold_at(&desk.place, "create pushes");
    agree(&host);
    let project = project(&host, &desk, PASSES);
    let task = host.draft_task(&project, "Two", SMALL_CHANGE, TWO_CHANGES);
    let mut yes = returned::yes(&host.task(&task));
    let may = host.get(&format!("/api/tasks/{task}/may-draft"));
    yes["drafts"] = json!({"says":may["says"],"shown":may["shown"]});
    host.tap(&format!("/api/tasks/{task}/approve"), &yes);
    let data = || of(&host.task(&task), 0);
    let (path, body) = start(&data(), "Implement");
    host.tap(&path, &body);
    until("the draft", || {
        let now = data();
        let work = phase(&now, "Implement");
        now["changes"][0]["pullRequest"]["state"] == "opened"
            && checks_ended(work)
            && work.get("handoffBlocked").is_none()
    });
    let first = data()["changes"][0]["pullRequest"].clone();
    let (path, mut body) = decide(&data(), "Implement", "send_back");
    body["note"] = "Quieter.".into();
    host.tap(&path, &body);
    hold.on();
    let (path, body) = resume(&data(), "Implement");
    host.tap(&path, &body);
    hold.until_there();
    pause(&host, &project);
    hold.go_on();
    until("interrupted draft update", || {
        data()["changes"][0]["pullRequest"]["state"] == "half"
    });
    assert_eq!(data()["changes"][0]["pullRequest"]["onto"], true);
    returned::leave_out(&host, &task);
    go_on(&host, &project);
    let page = host.tap(
        &format!("/api/tasks/{task}/design"),
        &json!({"after":2,"text":TWO_CHANGES}),
    );
    compare(&desk.place, &host, &task, &page, &[], || {});
    assert_eq!(desk.head(text(&first["branch"])), first["commit"]);
    assert_eq!(desk.asked("create").len(), 1);
    host.stop();
}
