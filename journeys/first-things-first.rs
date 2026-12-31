// Guards tap, data: data of an older version keeps its order, and a tap counts once
// Runs with: start
// In Orchard: no, A local port
//! The owner sees first what matters most to them: how important something is, the order that they
//! chose, what an agent does right now, and what the Lead answered until they looked at it. The real
//! program with stand-ins for agents, and one case in the store alone.
#![cfg(unix)]

#[allow(dead_code)]
mod desk;
mod program;

use orchard_core::priority::{Priority, SaidBy, Sorted};
use orchard_store::{Ranks, Refusal, Tapped};
use program::*;
use serde_json::{Value, json};
use std::fs;

const BUILD: &str = "Implement";

const ASKS: &str = r#"
call request_help {"kind": "clarification", "goal": "Test it", "situation": "One file.", "ask": "Where do the cases go?", "blocking": true, "safeDefault": "Wait."}
finish
"#;

const LEAD: &str = r#"
call get_brief {}
call take_messages {}
call answer_question {"requestId": "$id", "version": 1, "note": "Beside the code.", "basis": "Approved design, publication 1, Scope"}
call finish {"note": "Settled where cases live"}
finish
"#;

/// A task whose design waits for the owner.
fn design(orchard: &Orchard, project: &str, title: &str) -> String {
    let task = json!({
        "title": title, "outcome": "It rings.", "workflow": SMALL_CHANGE,
        "fingerprint": orchard.fingerprint(SMALL_CHANGE), "design": DESIGN,
    });
    let task = orchard.tap(&format!("/api/projects/{project}/tasks"), &task);
    text(&task["id"]).into()
}

fn rank(orchard: &Orchard, of: &str, was: Option<&str>, priority: Option<&str>) -> Value {
    let mut set = json!({});
    for (name, value) in [("was", was), ("priority", priority)] {
        if let Some(value) = value {
            set[name] = value.into();
        }
    }
    orchard.tap(&format!("/api/{of}/priority"), &set)["priority"].clone()
}

/// The titles of the tasks that need the owner, as every view has them.
fn first(inbox: &Value) -> Vec<&str> {
    let items = inbox["items"].as_array().unwrap();
    let lines = inbox["lines"].as_array().unwrap().iter();
    let ids = lines.filter(|line| line["of"] == "item");
    ids.map(|line| {
        let item = items.iter().find(|item| item["id"] == line["id"]);
        text(&item.unwrap()["title"])
    })
    .collect()
}

#[test]
fn what_holds_up_others_is_first_and_my_own_order_stays() {
    let place = Place::new();
    let orchard = Orchard::start(&place);
    let project = orchard.add_project_with(&place, &json!([]));
    let titles = ["Old", "Middle", "Base", "Next", "Last"];
    let tasks = titles.map(|title| design(&orchard, &project, title));
    let [old, middle, base, next, last] = &tasks;
    let waits_for = |task: &str, other: &str| {
        let wait = json!({"on": other, "step": "merging", "until": "merged", "why": "It uses it"});
        let plan = json!({"version": 0, "waits": [wait]});
        orchard.tap(&format!("/api/tasks/{task}/waits"), &plan);
    };
    let inbox = || orchard.get("/api/inbox");
    assert_eq!(first(&inbox()), titles, "the oldest first");

    // `Base` holds up two, and one of them the other.
    waits_for(next, base);
    waits_for(last, next);
    let now = inbox();
    assert_eq!(first(&now), ["Base", "Next", "Old", "Middle", "Last"]);
    let held = now["lines"].as_array().unwrap().iter();
    let held: Vec<_> = held.map(|line| line["holdsUp"].as_i64().unwrap()).collect();
    assert_eq!(held, [2, 1, 0, 0, 0]);

    // A task has what stands above it, unless it says its own.
    let normal = json!({"level": "normal", "from": "nobody"});
    assert_eq!(orchard.task(old)["priority"], normal);
    let goal = json!({"name": "Bells", "goal": "They ring.", "reachedWhen": "They rang."});
    let goal = orchard.tap(&format!("/api/projects/{project}/initiatives"), &goal);
    let goal = text(&goal["id"]);
    let moved = json!({ "initiativeId": goal });
    orchard.tap(&format!("/api/tasks/{middle}/initiative"), &moved);
    let own = |level: &str| json!({"level": level, "from": "own"});
    let project_is = rank(&orchard, &format!("projects/{project}"), None, Some("low"));
    assert_eq!(project_is, own("low"));
    let from_project = json!({"level": "low", "from": "project"});
    for task in [old, middle] {
        assert_eq!(orchard.task(task)["priority"], from_project);
    }
    let goal_is = rank(&orchard, &format!("initiatives/{goal}"), None, Some("high"));
    assert_eq!(goal_is, own("high"));
    let from_goal = json!({"level": "high", "from": "initiative"});
    assert_eq!(orchard.task(middle)["priority"], from_goal);
    assert_eq!(orchard.task(old)["priority"], from_project);
    let last_is = rank(&orchard, &format!("tasks/{last}"), None, Some("urgent"));
    assert_eq!(last_is, own("urgent"));
    let blocking = ["Base", "Next", "Last", "Middle", "Old"];
    assert_eq!(first(&inbox()), blocking);

    // The owner chooses, on every device and also after a restart.
    let sort = |by: &str| orchard.tap("/api/inbox/sorted", &json!({ "sorted": by }));
    assert_eq!(first(&sort("oldest")), titles);
    let by_priority = ["Last", "Middle", "Base", "Next", "Old"];
    let sorted = sort("priority");
    assert_eq!(first(&sorted), by_priority);
    assert_eq!(sorted["sorted"], "priority");
    assert!(orchard.stop().success());
    let orchard = Orchard::start(&place);
    assert_eq!(first(&orchard.get("/api/inbox")), by_priority);

    // Only what was on screen counts, and nothing of it started anything.
    let path = format!("/api/tasks/{last}/priority");
    let (status, _) = orchard.refused(&path, &json!({"was": "low", "priority": "high"}));
    assert_eq!(status, 409);
    let back = rank(&orchard, &format!("tasks/{last}"), Some("urgent"), None);
    assert_eq!(back, from_project);
    assert_eq!(place.rows("SELECT '' || count(*) FROM runs"), ["0"]);
}

#[test]
fn i_see_what_an_agent_does_now_and_look_at_an_answer_of_the_lead_once() {
    let place = Place::new();
    place.script("quiet-hours.implement", ASKS);
    // Its words come in two parts, and the first one says what this is about.
    let words = |part: &str| {
        json!({ "type": "stream_event", "parent_tool_use_id": null, "event":
        { "type": "content_block_delta", "delta": { "type": "text_delta", "text": part } } })
    };
    let said = place.path("said.jsonl");
    let more = "They ring twice. ".repeat(20);
    let parts = [
        format!("Looking at the bells.\n{more}\n"),
        format!("{more}\n"),
    ];
    let parts = parts.map(|part| words(&part));
    fs::write(&said, parts.map(|part| format!("{part}\n")).concat()).unwrap();
    let script = format!("repeat claude {}\nhang\n", said.display());
    place.script("alarms.implement", &script);
    place.script("lead", LEAD);
    let orchard = Orchard::start(&place);
    let project = orchard.add_project_with(&place, &json!([]));
    orchard.add_lead(&project);
    let asks = orchard.add_task(&project, "Quiet hours");
    let works = orchard.add_task(&project, "Alarms");
    orchard.start_phase(&asks, BUILD);
    orchard.start_phase(&works, BUILD);
    let task = orchard.until_status(&asks, BUILD, "continue");
    let question = text(&task["requests"][0]["id"]);
    orchard.until(&works, BUILD, |phase| {
        let log = orchard.log(phase);
        log.as_array()
            .unwrap()
            .iter()
            .any(|line| line["goesOn"] == true)
    });

    let item = |inbox: &Value, kind: &str| {
        let mut items = inbox["items"].as_array().unwrap().iter();
        items.find(|item| item["kind"] == kind).cloned()
    };
    let now = orchard.get("/api/inbox");
    let working = item(&now, "working").unwrap();
    assert_eq!(working["taskId"], json!(works));
    assert_eq!(working["step"]["kind"], "said");
    assert_eq!(working["step"]["text"], "Looking at the bells.");
    let answered = item(&now, "lead_answered").unwrap();
    assert_eq!(answered["requestId"], question);
    assert!(answered.get("step").is_none());

    // No other question counts as looked at with it.
    let looked = |questions: &[&str]| json!({ "questions": questions });
    let (status, _) = orchard.refused("/api/inbox/looked-at", &looked(&[question, "r99"]));
    assert_eq!(status, 404);
    assert!(item(&orchard.get("/api/inbox"), "lead_answered").is_some());
    let after = orchard.tap("/api/inbox/looked-at", &looked(&[question]));
    assert_eq!(item(&after, "lead_answered"), None);
    orchard.tap("/api/inbox/looked-at", &looked(&[question]));
    assert!(orchard.stop().success());
    let orchard = Orchard::start(&place);
    assert_eq!(item(&orchard.get("/api/inbox"), "lead_answered"), None);
    // The answer is still where the owner can correct it.
    let task = orchard.task(&asks);
    assert_eq!(task["requests"][0]["answer"]["label"], "Beside the code.");
    assert_eq!(phase(&task, BUILD)["status"], "continue");
}

/// Getting a Lead ready can take hours. The owner keeps starts of this one initiative for a person meanwhile, so
/// the question comes to them, and the Lead still starts by itself for others.
#[test]
fn a_lead_that_gets_ready_does_not_begin_for_what_is_kept_since() {
    let place = Place::new();
    place.script("implement", ASKS);
    place.script("lead", LEAD);
    let (orchard, hold) = Orchard::start_and_hold_at(&place, "copied");
    let project = orchard.add_project_with(&place, &json!([]));
    orchard.add_lead(&project);
    let goal = json!({"name": "Bells", "goal": "They ring.", "reachedWhen": "They rang."});
    let goal = orchard.tap(&format!("/api/projects/{project}/initiatives"), &goal);
    let goal = text(&goal["id"]);
    let strict = orchard.add_task(&project, "Quiet hours");
    let moved = json!({ "initiativeId": goal });
    orchard.tap(&format!("/api/tasks/{strict}/initiative"), &moved);
    hold.on();
    orchard.start_phase(&strict, BUILD);
    hold.until_there();
    // The next one there is the Lead.
    hold.on();
    hold.go_on();
    hold.until_there();
    let start = json!({ "action": "start" });
    orchard.tap(&format!("/api/initiatives/{goal}/needs-person"), &start);
    hold.go_on();
    let because = || orchard.task(&strict)["requests"][0]["ownerBecause"].clone();
    orchard.until(&strict, BUILD, |_| because().is_string());
    let why = because();
    let why = text(&why);
    let kept = "Starting an agent always needs a person in the initiative “Bells”.";
    assert!(why.contains(kept), "{why}");

    let other = orchard.add_task(&project, "Alarms");
    orchard.start_phase(&other, BUILD);
    let answered = orchard.until_status(&other, BUILD, "continue");
    let answer = &answered["requests"][0]["answer"]["label"];
    assert_eq!(answer, "Beside the code.");

    // Nor does it begin if the owner takes over the only question that it was started for.
    let last = orchard.add_task(&project, "Doors");
    hold.on();
    orchard.start_phase(&last, BUILD);
    hold.until_there();
    hold.on();
    hold.go_on();
    hold.until_there();
    let question = orchard.task(&last)["requests"][0].clone();
    let take = json!({ "version": question["version"] });
    let path = format!("/api/requests/{}/take", text(&question["id"]));
    orchard.tap(&path, &take);
    hold.go_on();
    let ends = || {
        let ends = "SELECT detail FROM runs WHERE ending='finished' AND reason='not_started'
            ORDER BY ended_at";
        place.rows(ends)
    };
    orchard.until(&last, BUILD, |_| ends().len() == 2);
    let nothing = "It did not begin. Nothing waits for it any more.";
    assert_eq!(
        ends(),
        [format!("It did not begin. {kept}"), nothing.into()]
    );
    assert!(orchard.stop().success());
}

/// The whole program over data that it wrote before anything had a priority.
#[test]
fn data_of_number_44_arrives_with_priorities_that_work() {
    let place = Place::new();
    std::fs::create_dir_all(place.data()).unwrap();
    let private = std::os::unix::fs::PermissionsExt::from_mode(0o700);
    std::fs::set_permissions(place.data(), private).unwrap();
    place.new_database(include_str!("from-44.sql"));
    let orchard = Orchard::start(&place);
    let tasks = orchard.get("/api/tasks");
    let old = &tasks[0];
    let nobody = json!({"level": "normal", "from": "nobody"});
    assert_eq!(old["priority"], nobody);
    assert_eq!(orchard.get("/api/inbox")["sorted"], "blocking");

    // What was there before gets the priority of its project, and what is new stands in the order.
    let project = text(&old["projectId"]);
    let high = json!({"level": "high", "from": "own"});
    let of_project = format!("projects/{project}");
    assert_eq!(rank(&orchard, &of_project, None, Some("high")), high);
    let oldest = design(&orchard, project, "Oldest");
    design(&orchard, project, "Newest");
    let mine = |orchard: &Orchard| {
        let inbox = orchard.get("/api/inbox");
        let titles = first(&inbox).into_iter().map(str::to_owned);
        titles.collect::<Vec<_>>()
    };
    // Its work was accepted and nothing of it was sent, so it waits for its owner too.
    assert_eq!(mine(&orchard), ["Quiet at noon", "Oldest", "Newest"]);
    rank(&orchard, &format!("tasks/{oldest}"), None, Some("low"));
    let sorted = ["Quiet at noon", "Newest", "Oldest"];
    assert_eq!(mine(&orchard), sorted);
    orchard.stop();
    let orchard = Orchard::start(&place);
    assert_eq!(mine(&orchard), sorted);
    let of_old = orchard.task(text(&old["id"]))["priority"].clone();
    assert_eq!(of_old, json!({"level": "high", "from": "project"}));
}

/// Before 50 nothing had a priority.
#[tokio::test]
async fn data_of_number_46_gets_priorities_and_a_tap_counts_once() -> sqlx::Result<()> {
    let mut desk = desk::Desk::open().await?;
    let task = desk.task("Bells").await?;
    let before = "DROP TABLE priorities; DROP TABLE homes; DROP TABLE looked_at;
        PRAGMA user_version = 46;";
    sqlx::raw_sql(before).execute(&desk.raw).await?;
    desk.restart().await?;
    let store = &desk.store;
    let ranked = async || -> sqlx::Result<_> {
        let ranked = store.task("home", &task).await?.unwrap().summary.ranked;
        Ok((ranked.priority, ranked.by))
    };
    assert_eq!(ranked().await?, (Priority::Normal, SaidBy::Nobody));
    assert_eq!(store.inbox("home").await?.sorted, Sorted::Blocking);
    let set = async |tap, of, new, was| store.set_priority(tap, of, new, was).await;
    let (high, low) = (Some(Priority::High), Some(Priority::Low));
    let once = desk::named("once");
    desk::done(set(once, Ranks::Task(&task), high, None).await?);
    // Its answer was lost, and meanwhile the owner chose something else.
    desk::done(set(desk::tap(), Ranks::Task(&task), low, high).await?);
    let again = set(once, Ranks::Task(&task), high, None).await?;
    assert!(matches!(again, Tapped::Repeat(_)), "{again:?}");
    assert_eq!(ranked().await?, (Priority::Low, SaidBy::Own));
    for nobody in [
        Ranks::Project("p9"),
        Ranks::Initiative(&task),
        Ranks::Task("t9"),
    ] {
        let missing = set(desk::tap(), nobody, high, None).await?;
        assert_eq!(missing, Tapped::Refused(Refusal::Missing));
    }
    Ok(())
}
